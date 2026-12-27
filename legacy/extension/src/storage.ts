import type { HoloyomiSettings } from './types';

export const DEFAULT_SETTINGS: HoloyomiSettings = {
  // Zero-setup default: automatic YouTube captions + free built-in translation + slang coach!
  captureMode: 'auto-captions',
  direction: 'ja-en',
  displayMode: 'bilingual',
  overlayVisible: true,
  sttProvider: 'deepgram',
  translatorProvider: 'free',

  deepgramApiKey: '',
  deepgramModel: 'nova-3',
  translateInterim: false,

  openaiSttApiKey: '',
  openaiSttBaseUrl: 'https://api.openai.com/v1',
  openaiSttModel: 'whisper-1',
  openaiSttChunkSeconds: 3,

  deeplApiKey: '',

  geminiApiKey: '',
  geminiModel: 'gemini-2.5-flash',

  openaiTranslatorApiKey: '',
  openaiTranslatorBaseUrl: 'https://api.openai.com/v1',
  openaiTranslatorModel: 'gpt-4o-mini',

  vtuberGlossaryHint: 'Preserve VTuber names, casual stream tone, slang, and Japanese honorifics naturally.',

  learning: {
    highlightSlang: true,
    showSlangTips: true,
    autoPauseOnInspect: true,
    hideNativeCaptions: true,
    autoEnableCaptions: true,
    autoTranslateEnabled: true,
  },

  style: {
    fontSize: 22,
    textOpacity: 1,
    bgOpacity: 0.68,
    maxWidthPercent: 86,
    bottomOffsetPercent: 8,
    showSpeakerStatus: true,
    swapOrder: true,
  },
};

const STORAGE_KEY = 'holoyomiSettings';

const SECRET_KEYS = [
  'deepgramApiKey',
  'openaiSttApiKey',
  'deeplApiKey',
  'geminiApiKey',
  'openaiTranslatorApiKey',
] as const;

type SecretKey = (typeof SECRET_KEYS)[number];

export function mergeSettings(
  partial: Partial<HoloyomiSettings> | undefined,
): HoloyomiSettings {
  return {
    ...DEFAULT_SETTINGS,
    ...partial,
    learning: {
      ...DEFAULT_SETTINGS.learning,
      ...(partial?.learning ?? {}),
    },
    style: {
      ...DEFAULT_SETTINGS.style,
      ...(partial?.style ?? {}),
    },
  };
}

export async function loadSettings(): Promise<HoloyomiSettings> {
  const [syncData, localData] = await Promise.all([
    chrome.storage.sync.get(STORAGE_KEY),
    chrome.storage.local.get(STORAGE_KEY),
  ]);

  const synced = (syncData[STORAGE_KEY] ?? {}) as Partial<HoloyomiSettings>;
  const local = (localData[STORAGE_KEY] ?? {}) as Partial<HoloyomiSettings>;

  const merged = mergeSettings(synced);

  for (const key of SECRET_KEYS) {
    if (typeof local[key] === 'string') {
      merged[key] = local[key];
    }
  }

  return merged;
}

export async function saveSettings(
  settings: HoloyomiSettings,
): Promise<HoloyomiSettings> {
  const normalized = mergeSettings(settings);
  const secrets: Partial<Record<SecretKey, string>> = {};
  const publicSettings: Record<string, unknown> = {};

  for (const [key, value] of Object.entries(normalized)) {
    if ((SECRET_KEYS as readonly string[]).includes(key)) {
      secrets[key as SecretKey] = String(value ?? '').trim();
    } else {
      publicSettings[key] = value;
    }
  }

  await Promise.all([
    chrome.storage.sync.set({ [STORAGE_KEY]: publicSettings }),
    chrome.storage.local.set({ [STORAGE_KEY]: secrets }),
  ]);

  return mergeSettings({ ...publicSettings, ...secrets } as Partial<HoloyomiSettings>);
}

export async function updateSettings(
  patch: Partial<HoloyomiSettings>,
): Promise<HoloyomiSettings> {
  const current = await loadSettings();
  const next = mergeSettings({
    ...current,
    ...patch,
    learning: patch.learning ? { ...current.learning, ...patch.learning } : current.learning,
    style: patch.style ? { ...current.style, ...patch.style } : current.style,
  });
  return saveSettings(next);
}

export function hasRequiredSttKey(settings: HoloyomiSettings): boolean {
  if (settings.captureMode === 'auto-captions') return true;
  if (settings.sttProvider === 'deepgram') {
    return settings.deepgramApiKey.trim().length > 0;
  }
  return settings.openaiSttApiKey.trim().length > 0;
}

export function hasRequiredTranslatorKey(settings: HoloyomiSettings): boolean {
  if (settings.translatorProvider === 'free') return true;
  if (settings.translatorProvider === 'deepl') {
    return settings.deeplApiKey.trim().length > 0;
  }
  if (settings.translatorProvider === 'gemini') {
    return settings.geminiApiKey.trim().length > 0;
  }
  return settings.openaiTranslatorApiKey.trim().length > 0;
}
