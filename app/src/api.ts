import { invoke } from '@tauri-apps/api/core';
import { listen, type UnlistenFn } from '@tauri-apps/api/event';
import dictData from '../src-tauri/assets/vtuber_dictionary.json';
import type {
  AppSettings,
  ArchiveTranscript,
  AudioCaptureStatus,
  Direction,
  LexiconEntry,
  ModelDownloadProgress,
  NewSavedWord,
  ReplayClipResult,
  SavedWord,
  SubtitleEvent,
  VaultStats,
  WhisperModelSpec,
} from './types.ts';

export const isTauriRuntime = (): boolean =>
  typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window;

export const DEFAULT_SETTINGS: AppSettings = {
  mode: 'learn',
  direction: 'ja-en',
  showFurigana: true,
  hideFuriganaForKnown: true,
  autoPauseOnInspect: true,
  clickThrough: false,
  fontSize: 22,
  bgOpacity: 0.55,
  replaySpeed: 1.0,
  translatorProvider: 'free',
  deeplApiKey: '',
  geminiApiKey: '',
  geminiModel: 'gemini-2.5-flash',
  openaiApiKey: '',
  openaiBaseUrl: 'https://api.openai.com/v1',
  openaiModel: 'gpt-4o-mini',
  vtuberGlossaryHint:
    'Preserve VTuber names, casual stream tone, slang, and Japanese honorifics naturally.',
};

export const DEMO_SUBTITLE: SubtitleEvent = {
  seq: 1,
  original: '今のてぇてぇすぎて草！みんな初見さんありがとうね',
  translated: 'That moment was way too wholesome, LOL! Thanks for stopping by, first-timers!',
  direction: 'ja-en',
  timestampSec: 125,
};

// Local browser fallback state (allows UI preview via `npm run dev` before Rust is installed)
let mockSettings: AppSettings = { ...DEFAULT_SETTINGS };
let mockKnownWords: string[] = ['みんな', 'ありがとう'];
let mockVault: SavedWord[] = [
  {
    id: 'てぇてぇ',
    word: 'てぇてぇ',
    reading: 'てぇてぇ',
    romaji: 'teetee',
    meaning: 'Precious / wholesome / cute pairing',
    category: 'vtuber',
    note: 'Slang pronunciation of 尊い (toutoi).',
    personalNote: 'Heard during collab stream!',
    jlpt: '',
    exampleSentence: '今のてぇてぇすぎて草！',
    sourceUrl: '',
    timestampSec: 125,
    savedAt: Date.now() - 3600_000,
    reviewCount: 1,
  },
  {
    id: '草',
    word: '草',
    reading: 'くさ',
    romaji: 'kusa',
    meaning: 'LOL / hilarious ("grass")',
    category: 'slang',
    note: 'From www looking like grass.',
    personalNote: '',
    jlpt: '',
    exampleSentence: '今のてぇてぇすぎて草！',
    sourceUrl: '',
    timestampSec: 125,
    savedAt: Date.now() - 7200_000,
    reviewCount: 0,
  },
  {
    id: '助かる',
    word: '助かる',
    reading: 'たすかる',
    romaji: 'tasukaru',
    meaning: 'Bless / saved my life / thank goodness',
    category: 'vtuber',
    note: 'TSKR meme in chat.',
    personalNote: '',
    jlpt: 'N3',
    exampleSentence: 'かわいい声助かる！',
    sourceUrl: '',
    timestampSec: 210,
    savedAt: Date.now() - 86_400_000,
    reviewCount: 2,
  },
];

const listeners = new Map<string, Set<(payload: unknown) => void>>();
function emitMock(event: string, payload: unknown): void {
  listeners.get(event)?.forEach((cb) => cb(payload));
}

export async function subscribeEvent<T>(
  event: string,
  handler: (payload: T) => void,
): Promise<UnlistenFn> {
  if (isTauriRuntime()) {
    return listen<T>(event, (ev) => handler(ev.payload));
  }
  if (!listeners.has(event)) listeners.set(event, new Set());
  const wrapped = (p: unknown) => handler(p as T);
  listeners.get(event)!.add(wrapped);
  return () => {
    listeners.get(event)?.delete(wrapped);
  };
}

export const api = {
  async getSettings(): Promise<AppSettings> {
    if (!isTauriRuntime()) return mockSettings;
    return invoke<AppSettings>('get_settings');
  },
  async updateSettings(settings: AppSettings): Promise<AppSettings> {
    if (!isTauriRuntime()) {
      mockSettings = settings;
      emitMock('holoyomi://settings-changed', settings);
      return settings;
    }
    return invoke<AppSettings>('update_settings', { settings });
  },
  async toggleMode(): Promise<AppSettings> {
    if (!isTauriRuntime()) {
      mockSettings = {
        ...mockSettings,
        mode: mockSettings.mode === 'translate' ? 'learn' : 'translate',
      };
      emitMock('holoyomi://settings-changed', mockSettings);
      return mockSettings;
    }
    return invoke<AppSettings>('toggle_mode');
  },
  async setClickThrough(enabled: boolean): Promise<boolean> {
    if (!isTauriRuntime()) {
      mockSettings = { ...mockSettings, clickThrough: enabled };
      emitMock('holoyomi://settings-changed', mockSettings);
      return enabled;
    }
    return invoke<boolean>('set_click_through', { enabled });
  },
  async showCompanionWindow(): Promise<void> {
    if (!isTauriRuntime()) return;
    await invoke('show_companion_window');
  },
  async publishSubtitle(subtitle: SubtitleEvent): Promise<void> {
    if (!isTauriRuntime()) {
      emitMock('holoyomi://subtitle', subtitle);
      return;
    }
    await invoke('publish_subtitle', { subtitle });
  },
  async getLatestSubtitle(): Promise<SubtitleEvent | null> {
    if (!isTauriRuntime()) return DEMO_SUBTITLE;
    return invoke<SubtitleEvent | null>('get_latest_subtitle');
  },
  async getLexicon(): Promise<LexiconEntry[]> {
    if (!isTauriRuntime()) return dictData as LexiconEntry[];
    return invoke<LexiconEntry[]>('get_lexicon');
  },
  async lookupWord(word: string): Promise<LexiconEntry | null> {
    if (!isTauriRuntime()) {
      const found = (dictData as LexiconEntry[]).find(
        (e) => e.surface === word || e.aliases?.includes(word),
      );
      return found ?? null;
    }
    return invoke<LexiconEntry | null>('lookup_word', { word });
  },
  async translate(text: string, direction?: Direction): Promise<string> {
    if (!isTauriRuntime()) return `[Preview translation] ${text}`;
    return invoke<string>('translate', { text, direction });
  },
  async fetchArchiveCaptions(url: string, preferLang = 'ja'): Promise<ArchiveTranscript> {
    if (!isTauriRuntime()) {
      return {
        videoId: 'preview-demo',
        sourceUrl: url || 'https://www.youtube.com/watch?v=demo',
        languageCode: 'ja',
        sourceKind: 'preview-mock',
        cues: [
          {
            index: 0,
            startSec: 12,
            durationSec: 3.5,
            text: 'みんなこんにちは！今日も配信を見に来てくれてありがとう！',
            translated: "Hi everyone! Thanks for coming to watch today's stream!",
          },
          {
            index: 1,
            startSec: 18,
            durationSec: 3.2,
            text: '今のてぇてぇすぎて草！マジで最高だね',
            translated: 'That was way too wholesome, LOL! Seriously the best!',
          },
          {
            index: 2,
            startSec: 25,
            durationSec: 3.0,
            text: '初見さんもわこつ！今日は歌枠だよ',
            translated: 'Welcome first-timers too! Today is a singing stream!',
          },
        ],
      };
    }
    return invoke<ArchiveTranscript>('fetch_archive_captions', { url, preferLang });
  },
  async vaultListWords(): Promise<SavedWord[]> {
    if (!isTauriRuntime()) return [...mockVault];
    return invoke<SavedWord[]>('vault_list_words');
  },
  async vaultSaveWord(word: NewSavedWord): Promise<SavedWord[]> {
    if (!isTauriRuntime()) {
      const next: SavedWord = {
        id: word.word.trim(),
        word: word.word.trim(),
        reading: word.reading,
        romaji: word.romaji,
        meaning: word.meaning,
        category: word.category,
        note: word.note ?? '',
        personalNote: word.personalNote ?? '',
        jlpt: word.jlpt ?? '',
        exampleSentence: word.exampleSentence ?? '',
        sourceUrl: word.sourceUrl ?? '',
        timestampSec: word.timestampSec ?? null,
        savedAt: Date.now(),
        reviewCount: 0,
      };
      mockVault = [next, ...mockVault.filter((w) => w.id !== next.id)];
      emitMock('holoyomi://vault-updated', mockVault);
      return [...mockVault];
    }
    return invoke<SavedWord[]>('vault_save_word', { word });
  },
  async vaultUpdateNote(id: string, note: string): Promise<SavedWord[]> {
    if (!isTauriRuntime()) {
      mockVault = mockVault.map((w) => (w.id === id ? { ...w, personalNote: note } : w));
      emitMock('holoyomi://vault-updated', mockVault);
      return [...mockVault];
    }
    return invoke<SavedWord[]>('vault_update_note', { id, note });
  },
  async vaultDeleteWord(id: string): Promise<SavedWord[]> {
    if (!isTauriRuntime()) {
      mockVault = mockVault.filter((w) => w.id !== id);
      emitMock('holoyomi://vault-updated', mockVault);
      return [...mockVault];
    }
    return invoke<SavedWord[]>('vault_delete_word', { id });
  },
  async vaultMarkReviewed(id: string): Promise<VaultStats> {
    if (!isTauriRuntime()) {
      mockVault = mockVault.map((w) =>
        w.id === id ? { ...w, reviewCount: w.reviewCount + 1 } : w,
      );
      return this.vaultStats();
    }
    return invoke<VaultStats>('vault_mark_reviewed', { id });
  },
  async vaultStats(): Promise<VaultStats> {
    if (!isTauriRuntime()) {
      return {
        totalWords: mockVault.length,
        savedToday: mockVault.filter((w) => Date.now() - w.savedAt < 86_400_000).length,
        streakDays: mockVault.length > 0 ? 1 : 0,
        reviewedTotal: mockVault.reduce((sum, w) => sum + w.reviewCount, 0),
      };
    }
    return invoke<VaultStats>('vault_stats');
  },
  async vaultExportAnkiCsv(): Promise<string> {
    if (!isTauriRuntime()) {
      const header = 'Word,Reading,Meaning,CategoryNote,PersonalNote,Example,SourceURL';
      const rows = mockVault.map(
        (w) =>
          `"${w.word}","${w.reading} (${w.romaji})","${w.meaning.replace(/"/g, '""')}","${w.category}","${w.personalNote.replace(/"/g, '""')}","${w.exampleSentence.replace(/"/g, '""')}","${w.sourceUrl}"`,
      );
      return [header, ...rows].join('\n');
    }
    return invoke<string>('vault_export_anki_csv');
  },
  async vaultListKnownWords(): Promise<string[]> {
    if (!isTauriRuntime()) return [...mockKnownWords];
    return invoke<string[]>('vault_list_known_words');
  },
  async vaultMarkKnown(word: string): Promise<string[]> {
    const clean = word.trim();
    if (!isTauriRuntime()) {
      mockKnownWords = [clean, ...mockKnownWords.filter((w) => w !== clean)];
      emitMock('holoyomi://known-updated', mockKnownWords);
      return [...mockKnownWords];
    }
    return invoke<string[]>('vault_mark_known', { word: clean });
  },
  async vaultUnmarkKnown(word: string): Promise<string[]> {
    const clean = word.trim();
    if (!isTauriRuntime()) {
      mockKnownWords = mockKnownWords.filter((w) => w !== clean);
      emitMock('holoyomi://known-updated', mockKnownWords);
      return [...mockKnownWords];
    }
    return invoke<string[]>('vault_unmark_known', { word: clean });
  },
  async audioStatus(): Promise<AudioCaptureStatus> {
    if (!isTauriRuntime()) {
      return {
        active: false,
        backendCompiled: false,
        sampleRate: 16000,
        bufferedSeconds: 0,
        message: 'Browser preview mode — WASAPI loopback runs inside the Tauri desktop app.',
      };
    }
    return invoke<AudioCaptureStatus>('audio_status');
  },
  async audioReplayLastSeconds(
    seconds = 5,
    playbackRate = 1.0,
  ): Promise<ReplayClipResult> {
    if (!isTauriRuntime()) {
      return {
        available: false,
        sampleRate: 16000,
        durationSec: 0,
        playbackRate,
        wavBase64: null,
        message: `↺ ${seconds}s replay (${playbackRate.toFixed(2)}×) activates inside the Tauri desktop app with --features audio-capture.`,
      };
    }
    return invoke<ReplayClipResult>('audio_replay_last_seconds', {
      seconds,
      playbackRate,
    });
  },
  async audioStart(): Promise<AudioCaptureStatus> {
    return invoke<AudioCaptureStatus>('audio_start');
  },
  async audioStop(): Promise<AudioCaptureStatus> {
    return invoke<AudioCaptureStatus>('audio_stop');
  },
  async listWhisperModels(): Promise<WhisperModelSpec[]> {
    if (!isTauriRuntime()) {
      return [
        { id: 'tiny', label: 'Whisper Tiny (Fastest — low RAM)', sizeMb: 75, url: '', filename: 'ggml-tiny.bin', downloaded: false },
        { id: 'base', label: 'Whisper Base (Balanced — recommended)', sizeMb: 142, url: '', filename: 'ggml-base.bin', downloaded: false },
        { id: 'small', label: 'Whisper Small (Higher JP accuracy)', sizeMb: 466, url: '', filename: 'ggml-small.bin', downloaded: false },
      ];
    }
    return invoke<WhisperModelSpec[]>('list_whisper_models');
  },
  async downloadWhisperModel(modelId: string): Promise<string> {
    return invoke<string>('download_whisper_model', { modelId });
  },
  async cancelWhisperDownload(): Promise<void> {
    await invoke('cancel_whisper_download');
  },
  async onModelProgress(handler: (p: ModelDownloadProgress) => void): Promise<UnlistenFn> {
    return subscribeEvent<ModelDownloadProgress>('holoyomi://model-progress', handler);
  },
};
