import { containsJapanese } from '../learning/tokenizer.ts';
import type { Direction, HoloyomiSettings, RuntimeMessage, SubtitlePayload } from '../types.ts';

export interface CaptionWatcherCallbacks {
  onSubtitle: (payload: SubtitlePayload) => void;
}

/**
 * Watches YouTube's built-in live/VOD caption DOM (.ytp-caption-segment)
 * with zero API keys required.
 */
export class YouTubeCaptionWatcher {
  private settings: HoloyomiSettings;
  private readonly callbacks: CaptionWatcherCallbacks;
  private observer: MutationObserver | null = null;
  private debounceTimer: ReturnType<typeof setTimeout> | null = null;
  private observedPlayer: HTMLElement | null = null;
  private lastRawCaption = '';
  private seq = 0;
  private latestSeq = 0;
  private autoEnabledForUrl = '';

  constructor(settings: HoloyomiSettings, callbacks: CaptionWatcherCallbacks) {
    this.settings = settings;
    this.callbacks = callbacks;
  }

  updateSettings(settings: HoloyomiSettings): void {
    this.settings = settings;
    this.syncNativeCaptionVisibility();
    if (this.shouldRun()) {
      this.tryAutoEnableCaptions();
    }
  }

  attach(player: HTMLElement): void {
    if (this.observedPlayer === player && this.observer) {
      this.syncNativeCaptionVisibility();
      this.tryAutoEnableCaptions();
      return;
    }

    this.detach();
    this.observedPlayer = player;
    this.lastRawCaption = '';
    this.syncNativeCaptionVisibility();

    if (this.shouldRun()) {
      this.tryAutoEnableCaptions();
    }

    this.observer = new MutationObserver(() => {
      if (!this.shouldRun()) return;
      if (this.debounceTimer) clearTimeout(this.debounceTimer);
      this.debounceTimer = setTimeout(() => {
        this.readCurrentCaption();
      }, 140);
    });

    this.observer.observe(player, {
      childList: true,
      subtree: true,
      characterData: true,
    });
  }

  detach(): void {
    if (this.debounceTimer) {
      clearTimeout(this.debounceTimer);
      this.debounceTimer = null;
    }
    if (this.observer) {
      this.observer.disconnect();
      this.observer = null;
    }
    if (this.observedPlayer) {
      this.observedPlayer.classList.remove('holoyomi-hide-native-cc');
      this.observedPlayer = null;
    }
  }

  onNavigate(): void {
    this.lastRawCaption = '';
    this.autoEnabledForUrl = '';
    if (this.shouldRun()) {
      // Allow YouTube's player controls to settle after SPA navigation
      setTimeout(() => this.tryAutoEnableCaptions(), 900);
    }
  }

  private shouldRun(): boolean {
    return (
      this.settings.captureMode === 'auto-captions' &&
      this.settings.learning.autoTranslateEnabled &&
      this.settings.overlayVisible
    );
  }

  private syncNativeCaptionVisibility(): void {
    if (!this.observedPlayer) return;
    const hide =
      this.shouldRun() &&
      this.settings.learning.hideNativeCaptions;
    this.observedPlayer.classList.toggle('holoyomi-hide-native-cc', hide);
  }

  private tryAutoEnableCaptions(): void {
    if (!this.settings.learning.autoEnableCaptions || !this.observedPlayer) return;
    const currentUrl = location.href;
    if (!currentUrl.includes('/watch')) return;
    if (this.autoEnabledForUrl === currentUrl) return;

    const ccBtn = this.observedPlayer.querySelector<HTMLButtonElement>('.ytp-subtitles-button');
    if (!ccBtn) return;

    // Only click if YouTube offers captions (button isn't hidden/unavailable) and CC is currently off
    const isPressed = ccBtn.getAttribute('aria-pressed');
    const isVisible = ccBtn.offsetParent !== null && !ccBtn.hasAttribute('disabled');
    if (isVisible && isPressed === 'false') {
      this.autoEnabledForUrl = currentUrl;
      ccBtn.click();
    } else if (isPressed === 'true') {
      this.autoEnabledForUrl = currentUrl;
    }
  }

  private readCurrentCaption(): void {
    if (!this.observedPlayer) return;
    const segments = this.observedPlayer.querySelectorAll<HTMLElement>('.ytp-caption-segment');
    if (segments.length === 0) return;

    const lines: string[] = [];
    for (const seg of segments) {
      const txt = seg.textContent?.replace(/\s+/g, ' ').trim();
      if (txt) lines.push(txt);
    }
    const raw = lines.join(' ').trim();
    if (!raw || raw === this.lastRawCaption) return;
    this.lastRawCaption = raw;

    // Auto-pick direction if caption clearly matches Japanese vs English
    const hasJa = containsJapanese(raw);
    const direction: Direction = hasJa ? 'ja-en' : this.settings.direction;

    const seq = ++this.seq;
    this.latestSeq = seq;

    // Render original words immediately so learners can click words with 0 latency
    this.callbacks.onSubtitle({
      seq,
      original: raw,
      translated: '',
      isFinal: true,
      direction,
      source: 'captions',
      timestamp: Date.now(),
    });

    if (this.settings.displayMode === 'original') {
      return;
    }

    // If user picked JP -> EN but the caption is already English, don't waste a request
    if (direction === 'ja-en' && !hasJa) {
      return;
    }

    void chrome.runtime
      .sendMessage({
        type: 'holoyomi:translate-request',
        text: raw,
        direction,
      } satisfies RuntimeMessage)
      .then((res: { ok?: boolean; translated?: string; error?: string } | undefined) => {
        if (seq < this.latestSeq) return;
        if (res?.ok && res.translated) {
          this.callbacks.onSubtitle({
            seq,
            original: raw,
            translated: res.translated,
            isFinal: true,
            direction,
            source: 'captions',
            timestamp: Date.now(),
          });
        } else if (res?.error) {
          this.callbacks.onSubtitle({
            seq,
            original: raw,
            translated: '',
            isFinal: true,
            direction,
            source: 'captions',
            timestamp: Date.now(),
            error: res.error,
          });
        }
      })
      .catch(() => {
        // Ignore extension context invalidation during reloads
      });
  }
}
