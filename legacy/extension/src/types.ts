export type Direction = 'ja-en' | 'en-ja';
export type DisplayMode = 'bilingual' | 'translated' | 'original';
export type CaptureMode = 'auto-captions' | 'live-audio';
export type SttProvider = 'deepgram' | 'openai';
export type TranslatorProvider = 'free' | 'deepl' | 'gemini' | 'openai';
export type DeepgramModel = 'nova-3' | 'nova-2';

export interface OverlayStyleSettings {
  fontSize: number;
  textOpacity: number;
  bgOpacity: number;
  maxWidthPercent: number;
  bottomOffsetPercent: number;
  showSpeakerStatus: boolean;
  swapOrder: boolean; // true = translated on top, original below
}

export interface LearningSettings {
  highlightSlang: boolean;
  showSlangTips: boolean;
  autoPauseOnInspect: boolean;
  hideNativeCaptions: boolean;
  autoEnableCaptions: boolean;
  autoTranslateEnabled: boolean;
}

export interface HoloyomiSettings {
  captureMode: CaptureMode;
  direction: Direction;
  displayMode: DisplayMode;
  overlayVisible: boolean;
  sttProvider: SttProvider;
  translatorProvider: TranslatorProvider;

  // Deepgram STT (optional advanced live-audio mode)
  deepgramApiKey: string;
  deepgramModel: DeepgramModel;
  translateInterim: boolean;

  // OpenAI Whisper STT (optional advanced live-audio mode)
  openaiSttApiKey: string;
  openaiSttBaseUrl: string;
  openaiSttModel: string;
  openaiSttChunkSeconds: number;

  // DeepL Translator (optional)
  deeplApiKey: string;

  // Gemini Translator (optional)
  geminiApiKey: string;
  geminiModel: string;

  // OpenAI-compatible Translator (optional)
  openaiTranslatorApiKey: string;
  openaiTranslatorBaseUrl: string;
  openaiTranslatorModel: string;

  // Shared VTuber prompt tuning for LLM translators
  vtuberGlossaryHint: string;

  // Learning & zero-setup experience
  learning: LearningSettings;

  // Overlay presentation
  style: OverlayStyleSettings;
}

export interface SubtitlePayload {
  seq: number;
  original: string;
  translated: string;
  isFinal: boolean;
  direction: Direction;
  timestamp: number;
  source?: 'captions' | 'audio';
  error?: string;
}

export type SessionPhase = 'idle' | 'starting' | 'connecting' | 'live' | 'error';

export interface SessionStatus {
  phase: SessionPhase;
  tabId: number | null;
  direction: Direction;
  message?: string;
  sttProvider: SttProvider;
  translatorProvider: TranslatorProvider;
  captureMode?: CaptureMode;
}

export interface DirectionLangs {
  sourceCode: 'ja' | 'en';
  targetCode: 'ja' | 'en';
  sourceLabel: string;
  targetLabel: string;
  deeplSource: 'JA' | 'EN';
  deeplTarget: 'EN-US' | 'JA';
}

export function getDirectionLangs(direction: Direction): DirectionLangs {
  if (direction === 'ja-en') {
    return {
      sourceCode: 'ja',
      targetCode: 'en',
      sourceLabel: 'Japanese',
      targetLabel: 'English',
      deeplSource: 'JA',
      deeplTarget: 'EN-US',
    };
  }
  return {
    sourceCode: 'en',
    targetCode: 'ja',
    sourceLabel: 'English',
    targetLabel: 'Japanese',
    deeplSource: 'EN',
    deeplTarget: 'JA',
  };
}

// Runtime messages exchanged between popup, options, background, offscreen, and content script.
export type RuntimeMessage =
  | { type: 'holoyomi:get-status' }
  | { type: 'holoyomi:start-capture'; tabId: number }
  | { type: 'holoyomi:stop-capture' }
  | { type: 'holoyomi:offscreen-start'; streamId: string; tabId: number; settings: HoloyomiSettings }
  | { type: 'holoyomi:offscreen-stop' }
  | { type: 'holoyomi:offscreen-update-settings'; settings: HoloyomiSettings }
  | { type: 'holoyomi:subtitle'; tabId: number; payload: SubtitlePayload }
  | { type: 'holoyomi:status-update'; status: SessionStatus }
  | { type: 'holoyomi:overlay-subtitle'; payload: SubtitlePayload }
  | { type: 'holoyomi:overlay-visibility'; visible: boolean }
  | { type: 'holoyomi:overlay-settings'; settings: HoloyomiSettings }
  | { type: 'holoyomi:reset-position' }
  | { type: 'holoyomi:translate-request'; text: string; direction?: Direction }
  | { type: 'holoyomi:jisho-lookup'; word: string }
  | { type: 'holoyomi:test-translation'; settings: HoloyomiSettings; sampleText?: string }
  | { type: 'holoyomi:test-stt'; settings: HoloyomiSettings };
