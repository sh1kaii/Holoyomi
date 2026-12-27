import { loadSettings } from '../storage.ts';
import type { RuntimeMessage } from '../types.ts';
import { YouTubeCaptionWatcher } from './caption-watcher.ts';
import { HoloyomiOverlay } from './overlay.ts';

declare global {
  interface Window {
    __holoyomiInitialized?: boolean;
  }
}

function findYouTubePlayer(): HTMLElement | null {
  return (
    document.querySelector<HTMLElement>('.html5-video-player') ??
    document.querySelector<HTMLElement>('#movie_player')
  );
}

async function init(): Promise<void> {
  if (window.__holoyomiInitialized) return;
  window.__holoyomiInitialized = true;

  let currentSettings = await loadSettings();
  const overlay = new HoloyomiOverlay(currentSettings);
  const watcher = new YouTubeCaptionWatcher(currentSettings, {
    onSubtitle: (payload) => overlay.showSubtitle(payload),
  });

  const attachToPlayer = () => {
    const player = findYouTubePlayer();
    if (player) {
      overlay.mount(player);
      watcher.attach(player);
    }
  };

  attachToPlayer();

  // Re-attach seamlessly across YouTube SPA navigation & player rebuilds
  window.addEventListener('yt-navigate-finish', () => {
    attachToPlayer();
    watcher.onNavigate();
  });

  const observer = new MutationObserver(() => {
    const player = findYouTubePlayer();
    if (player && !player.querySelector('#holoyomi-overlay-root')) {
      overlay.mount(player);
      watcher.attach(player);
    }
  });
  observer.observe(document.documentElement, { childList: true, subtree: true });

  chrome.runtime.onMessage.addListener((msg: RuntimeMessage) => {
    if (msg.type === 'holoyomi:overlay-subtitle') {
      attachToPlayer();
      overlay.showSubtitle(msg.payload);
      return;
    }

    if (msg.type === 'holoyomi:overlay-settings') {
      currentSettings = msg.settings;
      overlay.applySettings(currentSettings);
      watcher.updateSettings(currentSettings);
      return;
    }

    if (msg.type === 'holoyomi:overlay-visibility') {
      currentSettings = { ...currentSettings, overlayVisible: msg.visible };
      overlay.setVisible(msg.visible);
      watcher.updateSettings(currentSettings);
      return;
    }

    if (msg.type === 'holoyomi:reset-position') {
      overlay.resetPosition();
    }
  });
}

void init();
