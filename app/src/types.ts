export type UiMode = 'translate' | 'learn';
export type Direction = 'ja-en' | 'en-ja';
export type TranslatorProvider = 'free' | 'deepl' | 'gemini' | 'openai';

export interface AppSettings {
  mode: UiMode;
  direction: Direction;
  showFurigana: boolean;
  hideFuriganaForKnown: boolean;
  autoPauseOnInspect: boolean;
  clickThrough: boolean;
  fontSize: number;
  bgOpacity: number;
  replaySpeed: number;
  translatorProvider: TranslatorProvider;
  deeplApiKey: string;
  geminiApiKey: string;
  geminiModel: string;
  openaiApiKey: string;
  openaiBaseUrl: string;
  openaiModel: string;
  vtuberGlossaryHint: string;
}

export interface LexiconEntry {
  surface: string;
  reading: string;
  romaji: string;
  meaning: string;
  category: string;
  note?: string;
  jlpt?: string;
  aliases?: string[];
}

export interface SubtitleEvent {
  seq: number;
  original: string;
  translated: string;
  direction: Direction;
  sourceUrl?: string;
  timestampSec?: number;
}

export interface SavedWord {
  id: string;
  word: string;
  reading: string;
  romaji: string;
  meaning: string;
  category: string;
  note: string;
  personalNote: string;
  jlpt: string;
  exampleSentence: string;
  sourceUrl: string;
  timestampSec: number | null;
  savedAt: number;
  reviewCount: number;
}

export interface NewSavedWord {
  word: string;
  reading: string;
  romaji: string;
  meaning: string;
  category: string;
  note?: string;
  personalNote?: string;
  jlpt?: string;
  exampleSentence?: string;
  sourceUrl?: string;
  timestampSec?: number | null;
}

export interface VaultStats {
  totalWords: number;
  savedToday: number;
  streakDays: number;
  reviewedTotal: number;
}

export interface CaptionCue {
  index: number;
  startSec: number;
  durationSec: number;
  text: string;
  translated?: string;
}

export interface ArchiveTranscript {
  videoId: string;
  sourceUrl: string;
  languageCode: string;
  sourceKind: string;
  cues: CaptionCue[];
}

export interface WhisperModelSpec {
  id: string;
  label: string;
  sizeMb: number;
  url: string;
  filename: string;
  downloaded: boolean;
}

export interface ModelDownloadProgress {
  modelId: string;
  downloadedBytes: number;
  totalBytes: number | null;
  percent: number | null;
  status: 'downloading' | 'done' | 'paused' | 'error';
  message?: string;
}

export interface AudioCaptureStatus {
  active: boolean;
  backendCompiled: boolean;
  sampleRate: number;
  bufferedSeconds: number;
  message: string;
}

export interface ReplayClipResult {
  available: boolean;
  sampleRate: number;
  durationSec: number;
  playbackRate: number;
  wavBase64: string | null;
  message: string;
}
