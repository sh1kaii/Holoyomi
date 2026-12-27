import { loadVocabDeck } from '../learning/vocab-store.ts';
import {
  hasRequiredSttKey,
  hasRequiredTranslatorKey,
  loadSettings,
  updateSettings,
} from '../storage.ts';
import type {
  Direction,
  DisplayMode,
  HoloyomiSettings,
  RuntimeMessage,
  SessionStatus,
} from '../types.ts';

const statusDot = document.getElementById('status-dot')!;
const statusLabel = document.getElementById('status-label')!;
const statusDetail = document.getElementById('status-detail')!;
const warningBanner = document.getElementById('warning-banner')!;
const toggleMainBtn = document.getElementById('toggle-main-btn') as HTMLButtonElement;
const toggleOverlayBtn = document.getElementById('toggle-overlay-btn') as HTMLButtonElement;
const resetPosBtn = document.getElementById('reset-pos-btn') as HTMLButtonElement;
const openOptionsBtn = document.getElementById('open-options-btn') as HTMLButtonElement;
const openDeckBtn = document.getElementById('open-deck-btn') as HTMLButtonElement;
const vocabCountEl = document.getElementById('vocab-count')!;
const slangToggle = document.getElementById('slang-toggle') as HTMLInputElement;
const autoPauseToggle = document.getElementById('autopause-toggle') as HTMLInputElement;
const directionButtons = Array.from(
  document.querySelectorAll<HTMLButtonElement>('#direction-group .seg-btn'),
);
const displayButtons = Array.from(
  document.querySelectorAll<HTMLButtonElement>('#display-mode-group .seg-btn'),
);

let settings: HoloyomiSettings;
let status: SessionStatus;

function isCapturing(phase: SessionStatus['phase']): boolean {
  return phase === 'live' || phase === 'connecting' || phase === 'starting';
}

function renderStatus(): void {
  if (settings.captureMode === 'auto-captions') {
    const on = settings.learning.autoTranslateEnabled;
    statusDot.className = `status-dot ${on ? 'live' : 'idle'}`;
    statusLabel.textContent = on ? 'Auto Learn Active' : 'Auto Learn Paused';
    statusDetail.textContent = on
      ? 'Zero-setup mode • Click any word to learn slang!'
      : 'Turn ON to auto-translate YouTube captions';
    toggleMainBtn.textContent = on ? 'Auto-Translate: ON' : 'Auto-Translate: OFF';
    toggleMainBtn.classList.toggle('off', !on);
    toggleMainBtn.classList.remove('stop');
    return;
  }

  statusDot.className = `status-dot ${status.phase}`;
  const labels: Record<SessionStatus['phase'], string> = {
    idle: 'Live Audio Ready',
    starting: 'Starting...',
    connecting: 'Connecting...',
    live: 'Live Audio On',
    error: 'Error',
  };
  statusLabel.textContent = labels[status.phase];
  statusDetail.textContent =
    status.message ?? `${status.sttProvider.toUpperCase()} • ${status.translatorProvider.toUpperCase()}`;

  toggleMainBtn.classList.remove('off');
  if (isCapturing(status.phase)) {
    toggleMainBtn.textContent = 'Stop Live Audio';
    toggleMainBtn.classList.add('stop');
  } else {
    toggleMainBtn.textContent = 'Start Live Audio';
    toggleMainBtn.classList.remove('stop');
  }
}

function renderSettings(): void {
  for (const btn of directionButtons) {
    btn.classList.toggle('active', btn.dataset.value === settings.direction);
  }
  for (const btn of displayButtons) {
    btn.classList.toggle('active', btn.dataset.value === settings.displayMode);
  }
  slangToggle.checked = settings.learning.highlightSlang;
  autoPauseToggle.checked = settings.learning.autoPauseOnInspect;
  toggleOverlayBtn.textContent = settings.overlayVisible ? 'Hide Overlay' : 'Show Overlay';

  const missing: string[] = [];
  if (settings.captureMode === 'live-audio' && !hasRequiredSttKey(settings)) {
    missing.push(settings.sttProvider === 'deepgram' ? 'Deepgram' : 'OpenAI STT');
  }
  if (settings.displayMode !== 'original' && !hasRequiredTranslatorKey(settings)) {
    missing.push(settings.translatorProvider.toUpperCase());
  }

  if (missing.length > 0) {
    warningBanner.classList.remove('hidden');
    warningBanner.innerHTML = `Optional key missing: <strong>${missing.join(', ')}</strong>. <a id="setup-link">Open Settings</a>`;
    document.getElementById('setup-link')?.addEventListener('click', () => {
      void chrome.runtime.openOptionsPage();
    });
  } else {
    warningBanner.classList.add('hidden');
  }
}

async function getActiveTab(): Promise<chrome.tabs.Tab | undefined> {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  return tab;
}

async function init(): Promise<void> {
  const [loaded, sessionStatus, deck] = await Promise.all([
    loadSettings(),
    chrome.runtime.sendMessage({ type: 'holoyomi:get-status' } satisfies RuntimeMessage),
    loadVocabDeck(),
  ]);

  settings = loaded;
  status = sessionStatus as SessionStatus;
  vocabCountEl.textContent = String(deck.length);

  renderSettings();
  renderStatus();

  openOptionsBtn.addEventListener('click', () => void chrome.runtime.openOptionsPage());
  openDeckBtn.addEventListener('click', () => void chrome.runtime.openOptionsPage());

  toggleMainBtn.addEventListener('click', async () => {
    if (settings.captureMode === 'auto-captions') {
      settings = await updateSettings({
        learning: {
          ...settings.learning,
          autoTranslateEnabled: !settings.learning.autoTranslateEnabled,
        },
      });
      renderStatus();
      return;
    }

    toggleMainBtn.disabled = true;
    try {
      if (isCapturing(status.phase)) {
        await chrome.runtime.sendMessage({ type: 'holoyomi:stop-capture' } satisfies RuntimeMessage);
      } else {
        const tab = await getActiveTab();
        if (!tab?.id) {
          status = { ...status, phase: 'error', message: 'No active tab found.' };
          renderStatus();
          return;
        }
        const res = (await chrome.runtime.sendMessage({
          type: 'holoyomi:start-capture',
          tabId: tab.id,
        } satisfies RuntimeMessage)) as { ok?: boolean; error?: string };

        if (!res?.ok) {
          status = { ...status, phase: 'error', message: res?.error ?? 'Could not start.' };
          renderStatus();
          return;
        }
      }

      status = (await chrome.runtime.sendMessage({
        type: 'holoyomi:get-status',
      } satisfies RuntimeMessage)) as SessionStatus;
      renderStatus();
    } finally {
      toggleMainBtn.disabled = false;
    }
  });

  for (const btn of directionButtons) {
    btn.addEventListener('click', async () => {
      settings = await updateSettings({ direction: btn.dataset.value as Direction });
      renderSettings();
    });
  }

  for (const btn of displayButtons) {
    btn.addEventListener('click', async () => {
      settings = await updateSettings({ displayMode: btn.dataset.value as DisplayMode });
      renderSettings();
    });
  }

  slangToggle.addEventListener('change', async () => {
    settings = await updateSettings({
      learning: {
        ...settings.learning,
        highlightSlang: slangToggle.checked,
        showSlangTips: slangToggle.checked,
      },
    });
  });

  autoPauseToggle.addEventListener('change', async () => {
    settings = await updateSettings({
      learning: {
        ...settings.learning,
        autoPauseOnInspect: autoPauseToggle.checked,
      },
    });
  });

  toggleOverlayBtn.addEventListener('click', async () => {
    settings = await updateSettings({ overlayVisible: !settings.overlayVisible });
    renderSettings();
    const tab = await getActiveTab();
    if (tab?.id) {
      await chrome.tabs
        .sendMessage(tab.id, {
          type: 'holoyomi:overlay-visibility',
          visible: settings.overlayVisible,
        } satisfies RuntimeMessage)
        .catch(() => {});
    }
  });

  resetPosBtn.addEventListener('click', async () => {
    const tab = await getActiveTab();
    if (tab?.id) {
      await chrome.tabs
        .sendMessage(tab.id, {
          type: 'holoyomi:reset-position',
        } satisfies RuntimeMessage)
        .catch(() => {});
    }
  });

  chrome.runtime.onMessage.addListener((msg: RuntimeMessage) => {
    if (msg.type === 'holoyomi:status-update') {
      status = msg.status;
      renderStatus();
    }
  });
}

void init();
