import { lookupJisho } from '../learning/jisho.ts';
import { testDeepgramKey } from '../stt/deepgram.ts';
import { testOpenAISttKey } from '../stt/openai-whisper.ts';
import {
  DEFAULT_SETTINGS,
  hasRequiredSttKey,
  hasRequiredTranslatorKey,
  loadSettings,
  saveSettings,
} from '../storage.ts';
import { translateText } from '../translation/index.ts';
import type { HoloyomiSettings, RuntimeMessage, SessionStatus } from '../types.ts';

let currentStatus: SessionStatus = {
  phase: 'idle',
  tabId: null,
  direction: DEFAULT_SETTINGS.direction,
  sttProvider: DEFAULT_SETTINGS.sttProvider,
  translatorProvider: DEFAULT_SETTINGS.translatorProvider,
};

async function ensureOffscreenDocument(): Promise<void> {
  const existing = await chrome.runtime.getContexts({
    contextTypes: [chrome.runtime.ContextType.OFFSCREEN_DOCUMENT],
  });
  if (existing.length > 0) return;

  await chrome.offscreen.createDocument({
    url: 'offscreen.html',
    reasons: [chrome.offscreen.Reason.USER_MEDIA],
    justification: 'Capture YouTube tab audio and stream it to speech-to-text APIs.',
  });
}

async function ensureContentScript(tabId: number): Promise<void> {
  try {
    await chrome.tabs.sendMessage(tabId, {
      type: 'holoyomi:overlay-settings',
      settings: await loadSettings(),
    } satisfies RuntimeMessage);
  } catch {
    // Tab may have been open before extension install/reload — inject dynamically
    await chrome.scripting.insertCSS({ target: { tabId }, files: ['content.css'] });
    await chrome.scripting.executeScript({ target: { tabId }, files: ['content.js'] });
    await chrome.tabs.sendMessage(tabId, {
      type: 'holoyomi:overlay-settings',
      settings: await loadSettings(),
    } satisfies RuntimeMessage);
  }
}

async function sendToTab(tabId: number, msg: RuntimeMessage): Promise<void> {
  try {
    await chrome.tabs.sendMessage(tabId, msg);
  } catch {
    // Tab closed or navigated off YouTube
  }
}

async function broadcastSettingsToYouTubeTabs(settings: HoloyomiSettings): Promise<void> {
  const tabs = await chrome.tabs.query({ url: 'https://www.youtube.com/*' });
  await Promise.all(
    tabs.map((tab) =>
      tab.id !== undefined
        ? sendToTab(tab.id, { type: 'holoyomi:overlay-settings', settings })
        : Promise.resolve(),
    ),
  );
}

function updateBadge(status: SessionStatus): void {
  if (status.phase === 'live') {
    void chrome.action.setBadgeText({ text: 'ON' });
    void chrome.action.setBadgeBackgroundColor({ color: '#00c896' });
  } else if (status.phase === 'starting' || status.phase === 'connecting') {
    void chrome.action.setBadgeText({ text: '...' });
    void chrome.action.setBadgeBackgroundColor({ color: '#2196f3' });
  } else if (status.phase === 'error') {
    void chrome.action.setBadgeText({ text: '!' });
    void chrome.action.setBadgeBackgroundColor({ color: '#e53935' });
  } else {
    void chrome.action.setBadgeText({ text: '' });
  }
}

async function startCaptureOnTab(tabId: number): Promise<{ ok: boolean; error?: string }> {
  const settings = await loadSettings();

  if (!hasRequiredSttKey(settings)) {
    const providerLabel = settings.sttProvider === 'deepgram' ? 'Deepgram' : 'OpenAI STT';
    const error = `Add your ${providerLabel} API key in Holoyomi Settings first.`;
    currentStatus = {
      phase: 'error',
      tabId: null,
      direction: settings.direction,
      message: error,
      sttProvider: settings.sttProvider,
      translatorProvider: settings.translatorProvider,
    };
    updateBadge(currentStatus);
    return { ok: false, error };
  }

  if (settings.displayMode !== 'original' && !hasRequiredTranslatorKey(settings)) {
    const error = `Add your ${settings.translatorProvider.toUpperCase()} API key in Holoyomi Settings (or switch Display Mode to "Original").`;
    currentStatus = {
      phase: 'error',
      tabId: null,
      direction: settings.direction,
      message: error,
      sttProvider: settings.sttProvider,
      translatorProvider: settings.translatorProvider,
    };
    updateBadge(currentStatus);
    return { ok: false, error };
  }

  const tab = await chrome.tabs.get(tabId);
  if (!tab.url || !tab.url.startsWith('https://www.youtube.com/')) {
    return { ok: false, error: 'Open a YouTube video or live stream tab first.' };
  }

  try {
    currentStatus = {
      phase: 'starting',
      tabId,
      direction: settings.direction,
      message: 'Preparing overlay & audio...',
      sttProvider: settings.sttProvider,
      translatorProvider: settings.translatorProvider,
    };
    updateBadge(currentStatus);

    await ensureContentScript(tabId);
    await ensureOffscreenDocument();

    const streamId = await new Promise<string>((resolve, reject) => {
      chrome.tabCapture.getMediaStreamId({ targetTabId: tabId }, (id) => {
        const lastError = chrome.runtime.lastError;
        if (lastError || !id) {
          reject(new Error(lastError?.message ?? 'Could not get tab audio stream ID.'));
          return;
        }
        resolve(id);
      });
    });

    const response = (await chrome.runtime.sendMessage({
      type: 'holoyomi:offscreen-start',
      streamId,
      tabId,
      settings,
    } satisfies RuntimeMessage)) as { ok?: boolean; error?: string } | undefined;

    if (!response?.ok) {
      throw new Error(response?.error ?? 'Offscreen worker failed to start.');
    }

    await sendToTab(tabId, {
      type: 'holoyomi:overlay-visibility',
      visible: settings.overlayVisible,
    });

    return { ok: true };
  } catch (err) {
    const error = err instanceof Error ? err.message : 'Unable to start capture.';
    currentStatus = {
      phase: 'error',
      tabId: null,
      direction: settings.direction,
      message: error,
      sttProvider: settings.sttProvider,
      translatorProvider: settings.translatorProvider,
    };
    updateBadge(currentStatus);
    return { ok: false, error };
  }
}

async function stopCapture(): Promise<void> {
  const existing = await chrome.runtime.getContexts({
    contextTypes: [chrome.runtime.ContextType.OFFSCREEN_DOCUMENT],
  });
  if (existing.length > 0) {
    try {
      await chrome.runtime.sendMessage({
        type: 'holoyomi:offscreen-stop',
      } satisfies RuntimeMessage);
    } catch {
      // Ignore if offscreen already closed
    }
  }
  const settings = await loadSettings();
  currentStatus = {
    phase: 'idle',
    tabId: null,
    direction: settings.direction,
    message: 'Stopped',
    sttProvider: settings.sttProvider,
    translatorProvider: settings.translatorProvider,
  };
  updateBadge(currentStatus);
}

chrome.runtime.onMessage.addListener((msg: RuntimeMessage, _sender, sendResponse) => {
  if (msg.type === 'holoyomi:get-status') {
    sendResponse(currentStatus);
    return false;
  }

  if (msg.type === 'holoyomi:start-capture') {
    void startCaptureOnTab(msg.tabId).then((result) => sendResponse(result));
    return true;
  }

  if (msg.type === 'holoyomi:stop-capture') {
    void stopCapture().then(() => sendResponse({ ok: true }));
    return true;
  }

  if (msg.type === 'holoyomi:status-update') {
    currentStatus = msg.status;
    updateBadge(currentStatus);
    return false;
  }

  if (msg.type === 'holoyomi:subtitle') {
    void sendToTab(msg.tabId, {
      type: 'holoyomi:overlay-subtitle',
      payload: msg.payload,
    });
    return false;
  }

  if (msg.type === 'holoyomi:translate-request') {
    void loadSettings()
      .then((settings) => translateText(msg.text, settings, { direction: msg.direction }))
      .then((translated) => sendResponse({ ok: true, translated }))
      .catch((err) =>
        sendResponse({ ok: false, error: err instanceof Error ? err.message : String(err) }),
      );
    return true;
  }

  if (msg.type === 'holoyomi:jisho-lookup') {
    void lookupJisho(msg.word)
      .then((entry) => sendResponse({ ok: true, entry }))
      .catch(() => sendResponse({ ok: false, entry: null }));
    return true;
  }

  if (msg.type === 'holoyomi:test-translation') {
    const sample =
      msg.sampleText?.trim() ||
      (msg.settings.direction === 'ja-en'
        ? 'みんなこんにちは！今日も配信を見に来てくれてありがとう！'
        : 'Hey everyone! Thanks for coming to the stream today!');
    void translateText(sample, msg.settings, { skipCache: true, timeoutMs: 12000 })
      .then((translated) => sendResponse({ ok: true, sample, translated }))
      .catch((err) =>
        sendResponse({ ok: false, error: err instanceof Error ? err.message : String(err) }),
      );
    return true;
  }

  if (msg.type === 'holoyomi:test-stt') {
    const runner =
      msg.settings.sttProvider === 'deepgram'
        ? testDeepgramKey(msg.settings.deepgramApiKey)
        : testOpenAISttKey(msg.settings.openaiSttApiKey, msg.settings.openaiSttBaseUrl);
    void runner
      .then((message) => sendResponse({ ok: true, message }))
      .catch((err) =>
        sendResponse({ ok: false, error: err instanceof Error ? err.message : String(err) }),
      );
    return true;
  }

  return false;
});

chrome.storage.onChanged.addListener(() => {
  void (async () => {
    const settings = await loadSettings();
    await broadcastSettingsToYouTubeTabs(settings);

    const existing = await chrome.runtime.getContexts({
      contextTypes: [chrome.runtime.ContextType.OFFSCREEN_DOCUMENT],
    });
    if (existing.length > 0 && currentStatus.phase !== 'idle') {
      try {
        await chrome.runtime.sendMessage({
          type: 'holoyomi:offscreen-update-settings',
          settings,
        } satisfies RuntimeMessage);
      } catch {
        // Ignore if offscreen closed
      }
    }
  })();
});

chrome.tabs.onRemoved.addListener((tabId) => {
  if (currentStatus.tabId === tabId) {
    void stopCapture();
  }
});

chrome.commands.onCommand.addListener((command) => {
  void (async () => {
    const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
    if (!tab?.id) return;

    if (command === 'toggle-capture') {
      if (currentStatus.phase !== 'idle' && currentStatus.phase !== 'error') {
        await stopCapture();
      } else {
        await startCaptureOnTab(tab.id);
      }
      return;
    }

    const settings = await loadSettings();
    if (command === 'toggle-overlay') {
      settings.overlayVisible = !settings.overlayVisible;
      await saveSettings(settings);
      await sendToTab(tab.id, {
        type: 'holoyomi:overlay-visibility',
        visible: settings.overlayVisible,
      });
      return;
    }

    if (command === 'swap-direction') {
      settings.direction = settings.direction === 'ja-en' ? 'en-ja' : 'ja-en';
      await saveSettings(settings);
    }
  })();
});
