import type { LexiconEntry } from '../learning/dictionary.ts';
import {
  extractSlangHighlights,
  tokenizeSentence,
} from '../learning/tokenizer.ts';
import { loadVocabDeck, saveVocabItem } from '../learning/vocab-store.ts';
import type { HoloyomiSettings, RuntimeMessage, SubtitlePayload } from '../types.ts';

const ROOT_ID = 'holoyomi-overlay-root';
const AUTO_HIDE_MS = 10000;

export class HoloyomiOverlay {
  private root: HTMLDivElement;
  private card: HTMLDivElement;
  private statusChip: HTMLDivElement;
  private pill: HTMLDivElement;
  private lineA: HTMLParagraphElement;
  private lineB: HTMLParagraphElement;
  private errorEl: HTMLDivElement;
  private slangBar: HTMLDivElement;

  private settings: HoloyomiSettings;
  private currentSubtitle: SubtitlePayload | null = null;
  private hideTimer: ReturnType<typeof setTimeout> | null = null;
  private dragging = false;
  private dragMoved = false;
  private dragOffsetX = 0;
  private dragOffsetY = 0;
  private hasCustomPos = false;
  private container: HTMLElement | null = null;
  private savedWords = new Set<string>();
  private pausedByHoloyomi = false;
  private activeWord: string | null = null;

  constructor(settings: HoloyomiSettings) {
    this.settings = settings;

    this.root = document.createElement('div');
    this.root.id = ROOT_ID;

    this.card = document.createElement('div');
    this.card.className = 'holoyomi-card holoyomi-hidden';

    this.statusChip = document.createElement('div');
    this.statusChip.className = 'holoyomi-status-chip';

    this.pill = document.createElement('div');
    this.pill.className = 'holoyomi-pill holoyomi-empty';
    this.pill.title = 'Click any word to learn • Drag to move • Double-click to reset';

    this.lineA = document.createElement('p');
    this.lineA.className = 'holoyomi-line holoyomi-line-primary';

    this.lineB = document.createElement('p');
    this.lineB.className = 'holoyomi-line holoyomi-line-secondary';

    this.errorEl = document.createElement('div');
    this.errorEl.className = 'holoyomi-error';

    this.slangBar = document.createElement('div');
    this.slangBar.className = 'holoyomi-slang-bar';

    this.pill.append(this.lineA, this.lineB, this.errorEl);
    this.root.append(this.card, this.statusChip, this.pill, this.slangBar);

    this.bindDragEvents();
    this.applySettings(settings);
    void this.refreshSavedWords();
  }

  private async refreshSavedWords(): Promise<void> {
    try {
      const deck = await loadVocabDeck();
      this.savedWords = new Set(deck.map((d) => d.id));
    } catch {
      // Ignore storage errors during unload
    }
  }

  mount(playerElement: HTMLElement): void {
    if (this.container === playerElement && this.root.parentElement === playerElement) {
      return;
    }
    this.container = playerElement;
    const computed = window.getComputedStyle(playerElement);
    if (computed.position === 'static') {
      playerElement.style.position = 'relative';
    }
    playerElement.appendChild(this.root);
    this.applySettings(this.settings);
  }

  unmount(): void {
    this.closeCard();
    if (this.hideTimer) {
      clearTimeout(this.hideTimer);
      this.hideTimer = null;
    }
    this.root.remove();
    this.container = null;
  }

  applySettings(settings: HoloyomiSettings): void {
    this.settings = settings;
    const { style } = settings;

    this.root.classList.toggle('holoyomi-hidden', !settings.overlayVisible);
    this.root.style.maxWidth = `${style.maxWidthPercent}%`;
    this.root.style.setProperty('--holoyomi-font-size', `${style.fontSize}px`);

    if (!this.hasCustomPos) {
      this.root.style.bottom = `${style.bottomOffsetPercent}%`;
      this.root.style.left = '50%';
      this.root.style.top = '';
      this.root.classList.remove('holoyomi-custom-pos');
    }

    this.pill.style.background = `rgba(14, 18, 36, ${style.bgOpacity})`;
    this.pill.style.borderColor =
      style.bgOpacity > 0.08 ? 'rgba(255, 255, 255, 0.14)' : 'transparent';
    this.pill.style.boxShadow =
      style.bgOpacity > 0.08 ? '0 8px 24px rgba(0, 0, 0, 0.42)' : 'none';
    this.pill.style.backdropFilter = style.bgOpacity > 0.08 ? 'blur(6px)' : 'none';

    this.lineA.style.color = `rgba(255, 255, 255, ${style.textOpacity})`;
    this.lineB.style.color = `rgba(255, 255, 255, ${Math.max(0.2, style.textOpacity * 0.92)})`;

    this.statusChip.style.display = style.showSpeakerStatus ? 'inline-block' : 'none';
    const modeLabel = settings.captureMode === 'auto-captions' ? 'AUTO LEARN' : 'LIVE AUDIO';
    const dirLabel = settings.direction === 'ja-en' ? 'JP → EN' : 'EN → JA';
    this.statusChip.textContent = `HOLOYOMI • ${modeLabel} • ${dirLabel}`;

    this.renderSubtitle();
  }

  setVisible(visible: boolean): void {
    this.settings = { ...this.settings, overlayVisible: visible };
    this.root.classList.toggle('holoyomi-hidden', !visible);
    if (!visible) this.closeCard();
  }

  resetPosition(): void {
    this.hasCustomPos = false;
    this.root.classList.remove('holoyomi-custom-pos');
    this.root.style.left = '50%';
    this.root.style.top = '';
    this.root.style.bottom = `${this.settings.style.bottomOffsetPercent}%`;
  }

  showSubtitle(payload: SubtitlePayload): void {
    if (this.currentSubtitle && payload.seq < this.currentSubtitle.seq) {
      return;
    }
    this.currentSubtitle = payload;
    this.renderSubtitle();

    // Keep subtitle visible while the learner is inspecting a word card
    if (this.hideTimer) {
      clearTimeout(this.hideTimer);
    }
    if (!this.activeWord) {
      this.hideTimer = setTimeout(() => {
        if (!this.activeWord) {
          this.currentSubtitle = null;
          this.renderSubtitle();
        }
      }, AUTO_HIDE_MS);
    }
  }

  private renderTokenizedLine(el: HTMLElement, text: string, interactive: boolean): void {
    el.textContent = '';
    if (!text) return;

    if (!interactive) {
      el.textContent = text;
      return;
    }

    const tokens = tokenizeSentence(text);
    for (const token of tokens) {
      if (!token.isWord) {
        el.appendChild(document.createTextNode(token.text));
        continue;
      }

      const span = document.createElement('span');
      span.className = 'holoyomi-token';
      span.textContent = token.text;

      const isSlang =
        token.entry &&
        (token.entry.category === 'slang' ||
          token.entry.category === 'vtuber' ||
          token.entry.category === 'stream');

      if (isSlang && this.settings.learning.highlightSlang) {
        span.classList.add('holoyomi-slang');
        span.title = `${token.entry!.surface} (${token.entry!.romaji}): ${token.entry!.meaning}`;
      }

      if (this.activeWord === token.text) {
        span.classList.add('holoyomi-active');
      }

      span.addEventListener('click', (e) => {
        if (this.dragMoved) return;
        e.preventDefault();
        e.stopPropagation();
        void this.inspectWord(token.text, token.entry, text);
      });

      el.appendChild(span);
    }
  }

  private renderSubtitle(): void {
    const sub = this.currentSubtitle;
    if (!sub || (!sub.original && !sub.translated && !sub.error)) {
      this.pill.classList.add('holoyomi-empty');
      this.lineA.textContent = '';
      this.lineB.textContent = '';
      this.errorEl.textContent = '';
      this.slangBar.textContent = '';
      return;
    }

    this.pill.classList.remove('holoyomi-empty');
    this.pill.classList.toggle('holoyomi-interim', !sub.isFinal);

    const mode = this.settings.displayMode;
    const swap = this.settings.style.swapOrder;

    if (mode === 'original') {
      this.renderTokenizedLine(this.lineA, sub.original, true);
      this.lineB.textContent = '';
      this.lineB.style.display = 'none';
    } else if (mode === 'translated') {
      const display = sub.translated || (sub.isFinal ? sub.original : '...');
      this.renderTokenizedLine(this.lineA, display, !sub.translated);
      this.lineB.textContent = '';
      this.lineB.style.display = 'none';
    } else if (swap && sub.translated) {
      this.renderTokenizedLine(this.lineA, sub.translated, false);
      this.renderTokenizedLine(this.lineB, sub.original, true);
      this.lineB.style.display = 'block';
    } else {
      this.renderTokenizedLine(this.lineA, sub.original, true);
      this.renderTokenizedLine(this.lineB, sub.translated, false);
      this.lineB.style.display = sub.translated ? 'block' : 'none';
    }

    this.errorEl.textContent = sub.error ?? '';
    this.errorEl.style.display = sub.error ? 'block' : 'none';

    // Show clickable inline slang tip chips under the subtitle
    this.slangBar.textContent = '';
    if (this.settings.learning.showSlangTips) {
      const slangList = extractSlangHighlights(sub.original).slice(0, 3);
      for (const entry of slangList) {
        const chip = document.createElement('button');
        chip.type = 'button';
        chip.className = 'holoyomi-slang-chip';
        chip.textContent = `${entry.surface} `;
        const meaningSpan = document.createElement('span');
        meaningSpan.textContent = `= ${entry.meaning}`;
        chip.appendChild(meaningSpan);
        chip.addEventListener('click', (e) => {
          e.preventDefault();
          e.stopPropagation();
          void this.inspectWord(entry.surface, entry, sub.original);
        });
        this.slangBar.appendChild(chip);
      }
    }
  }

  private async inspectWord(
    word: string,
    localEntry: LexiconEntry | undefined,
    sentence: string,
  ): Promise<void> {
    this.activeWord = word;
    if (this.hideTimer) {
      clearTimeout(this.hideTimer);
      this.hideTimer = null;
    }

    if (this.settings.learning.autoPauseOnInspect) {
      const video = this.container?.querySelector<HTMLVideoElement>('video');
      if (video && !video.paused) {
        video.pause();
        this.pausedByHoloyomi = true;
      }
    }

    this.renderSubtitle();

    if (localEntry) {
      this.renderCard(localEntry, sentence);
      return;
    }

    // Show instant loading card while querying Jisho (zero API key!)
    this.card.classList.remove('holoyomi-hidden');
    this.card.innerHTML = '';
    const head = document.createElement('div');
    head.className = 'holoyomi-card-head';
    const title = document.createElement('div');
    title.className = 'holoyomi-card-word';
    title.textContent = word;
    const closeBtn = this.makeCloseButton();
    head.append(title, closeBtn);
    const loading = document.createElement('p');
    loading.className = 'holoyomi-card-meaning';
    loading.textContent = 'Looking up word...';
    this.card.append(head, loading);

    try {
      const res = (await chrome.runtime.sendMessage({
        type: 'holoyomi:jisho-lookup',
        word,
      } satisfies RuntimeMessage)) as { ok?: boolean; entry?: LexiconEntry | null };

      if (this.activeWord !== word) return;

      if (res?.entry) {
        this.renderCard(res.entry, sentence);
        return;
      }

      // Fallback: quick direct translation of the clicked token
      const tr = (await chrome.runtime.sendMessage({
        type: 'holoyomi:translate-request',
        text: word,
        direction: 'ja-en',
      } satisfies RuntimeMessage)) as { ok?: boolean; translated?: string };

      if (this.activeWord !== word) return;

      this.renderCard(
        {
          surface: word,
          reading: '',
          romaji: '',
          meaning: tr?.translated || 'No dictionary match found.',
          category: 'vocab',
          note: 'Quick translation fallback.',
        },
        sentence,
      );
    } catch {
      if (this.activeWord !== word) return;
      loading.textContent = 'Could not look up word right now.';
    }
  }

  private renderCard(entry: LexiconEntry, sentence: string): void {
    this.card.classList.remove('holoyomi-hidden');
    this.card.textContent = '';

    const head = document.createElement('div');
    head.className = 'holoyomi-card-head';

    const left = document.createElement('div');
    const wordEl = document.createElement('div');
    wordEl.className = 'holoyomi-card-word';
    wordEl.textContent = entry.surface;
    left.appendChild(wordEl);

    const readingParts = [entry.reading, entry.romaji ? `(${entry.romaji})` : '']
      .filter(Boolean)
      .join(' ');
    if (readingParts) {
      const readingEl = document.createElement('div');
      readingEl.className = 'holoyomi-card-reading';
      readingEl.textContent = readingParts;
      left.appendChild(readingEl);
    }

    const badges = document.createElement('div');
    badges.className = 'holoyomi-card-badges';

    const catBadge = document.createElement('span');
    catBadge.className = `holoyomi-badge ${entry.category}`;
    catBadge.textContent = entry.category;
    badges.appendChild(catBadge);

    if (entry.jlpt) {
      const jlptBadge = document.createElement('span');
      jlptBadge.className = 'holoyomi-badge';
      jlptBadge.textContent = entry.jlpt;
      badges.appendChild(jlptBadge);
    }

    badges.appendChild(this.makeCloseButton());
    head.append(left, badges);

    const meaningEl = document.createElement('p');
    meaningEl.className = 'holoyomi-card-meaning';
    meaningEl.textContent = entry.meaning;

    this.card.append(head, meaningEl);

    if (entry.note) {
      const noteEl = document.createElement('p');
      noteEl.className = 'holoyomi-card-note';
      noteEl.textContent = entry.note;
      this.card.appendChild(noteEl);
    }

    const actions = document.createElement('div');
    actions.className = 'holoyomi-card-actions';

    const isSaved = this.savedWords.has(entry.surface);
    const saveBtn = document.createElement('button');
    saveBtn.type = 'button';
    saveBtn.className = `holoyomi-save-btn${isSaved ? ' saved' : ''}`;
    saveBtn.textContent = isSaved ? '★ Saved to Deck' : '☆ Save Word';
    saveBtn.addEventListener('click', async (e) => {
      e.preventDefault();
      e.stopPropagation();
      await saveVocabItem({
        word: entry.surface,
        reading: entry.reading,
        romaji: entry.romaji,
        meaning: entry.meaning,
        category: entry.category,
        note: entry.note,
        jlpt: entry.jlpt,
        exampleSentence: sentence,
        sourceUrl: location.href,
      });
      this.savedWords.add(entry.surface);
      saveBtn.classList.add('saved');
      saveBtn.textContent = '★ Saved to Deck';
    });

    const hint = document.createElement('span');
    hint.className = 'holoyomi-card-hint';
    hint.textContent = this.pausedByHoloyomi ? 'Paused while learning' : 'Click × to close';

    actions.append(saveBtn, hint);
    this.card.appendChild(actions);
  }

  private makeCloseButton(): HTMLButtonElement {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'holoyomi-close-btn';
    btn.textContent = '×';
    btn.title = 'Close (Esc)';
    btn.addEventListener('click', (e) => {
      e.preventDefault();
      e.stopPropagation();
      this.closeCard();
    });
    return btn;
  }

  closeCard(): void {
    this.activeWord = null;
    this.card.classList.add('holoyomi-hidden');
    if (this.pausedByHoloyomi) {
      this.pausedByHoloyomi = false;
      const video = this.container?.querySelector<HTMLVideoElement>('video');
      if (video && video.paused) {
        void video.play().catch(() => {});
      }
    }
    this.renderSubtitle();
  }

  private bindDragEvents(): void {
    document.addEventListener('keydown', (e) => {
      if (e.key === 'Escape' && this.activeWord) {
        this.closeCard();
      }
    });

    this.pill.addEventListener('pointerdown', (e) => {
      if (e.button !== 0 || !this.container) return;
      // Allow clicks on individual word tokens without blocking drag if mouse moves
      const rootRect = this.root.getBoundingClientRect();
      this.dragging = true;
      this.dragMoved = false;
      this.dragOffsetX = e.clientX - rootRect.left;
      this.dragOffsetY = e.clientY - rootRect.top;
    });

    window.addEventListener('pointermove', (e) => {
      if (!this.dragging || !this.container) return;
      const parentRect = this.container.getBoundingClientRect();
      const rootRect = this.root.getBoundingClientRect();
      const nextLeft = e.clientX - parentRect.left - this.dragOffsetX;
      const nextTop = e.clientY - parentRect.top - this.dragOffsetY;

      if (!this.dragMoved) {
        const delta = Math.abs(nextLeft - (rootRect.left - parentRect.left)) + Math.abs(nextTop - (rootRect.top - parentRect.top));
        if (delta < 5) return;
        this.dragMoved = true;
      }

      const maxLeft = Math.max(0, parentRect.width - rootRect.width);
      const maxTop = Math.max(0, parentRect.height - rootRect.height);

      const left = Math.max(0, Math.min(nextLeft, maxLeft));
      const top = Math.max(0, Math.min(nextTop, maxTop));

      this.hasCustomPos = true;
      this.root.classList.add('holoyomi-custom-pos');
      this.root.style.left = `${left}px`;
      this.root.style.top = `${top}px`;
      this.root.style.bottom = '';
    });

    const endDrag = () => {
      if (!this.dragging) return;
      this.dragging = false;
      if (this.dragMoved) {
        setTimeout(() => {
          this.dragMoved = false;
        }, 50);
      }
    };

    window.addEventListener('pointerup', endDrag);
    window.addEventListener('pointercancel', endDrag);

    this.pill.addEventListener('dblclick', (e) => {
      e.stopPropagation();
      this.resetPosition();
    });
  }
}
