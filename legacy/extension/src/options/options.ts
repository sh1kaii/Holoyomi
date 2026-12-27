import {
  exportVocabToAnkiCsv,
  loadVocabDeck,
  markVocabReviewed,
  removeVocabItem,
  type SavedVocabItem,
} from '../learning/vocab-store.ts';
import { loadSettings, saveSettings } from '../storage.ts';
import type {
  CaptureMode,
  DeepgramModel,
  Direction,
  DisplayMode,
  HoloyomiSettings,
  RuntimeMessage,
  SttProvider,
  TranslatorProvider,
} from '../types.ts';

function $<T extends HTMLElement>(id: string): T {
  const el = document.getElementById(id);
  if (!el) throw new Error(`Missing element #${id}`);
  return el as T;
}

// Vocab & flashcards
const deckCountEl = $('deck-count');
const vocabListEl = $('vocab-list');
const startQuizBtn = $<HTMLButtonElement>('start-quiz-btn');
const exportCsvBtn = $<HTMLButtonElement>('export-csv-btn');
const flashcardPanel = $('flashcard-panel');
const flashcardEl = $('flashcard');
const fcFront = $('fc-front');
const fcBack = $('fc-back');
const fcProgress = $('fc-progress');
const fcFlipBtn = $<HTMLButtonElement>('fc-flip-btn');
const fcNextBtn = $<HTMLButtonElement>('fc-next-btn');
const fcCloseBtn = $<HTMLButtonElement>('fc-close-btn');

// Learning / auto mode
const captureMode = $<HTMLSelectElement>('capture-mode');
const autoTranslateEnabled = $<HTMLInputElement>('auto-translate-enabled');
const autoEnableCc = $<HTMLInputElement>('auto-enable-cc');
const hideNativeCc = $<HTMLInputElement>('hide-native-cc');
const highlightSlang = $<HTMLInputElement>('highlight-slang');
const showSlangTips = $<HTMLInputElement>('show-slang-tips');
const autoPauseInspect = $<HTMLInputElement>('auto-pause-inspect');

// Appearance
const defaultDirection = $<HTMLSelectElement>('default-direction');
const defaultDisplayMode = $<HTMLSelectElement>('default-display-mode');
const fontSize = $<HTMLInputElement>('font-size');
const textOpacity = $<HTMLInputElement>('text-opacity');
const bgOpacity = $<HTMLInputElement>('bg-opacity');
const maxWidth = $<HTMLInputElement>('max-width');
const bottomOffset = $<HTMLInputElement>('bottom-offset');
const swapOrder = $<HTMLInputElement>('swap-order');
const showChip = $<HTMLInputElement>('show-chip');

const fontSizeVal = $('font-size-val');
const textOpacityVal = $('text-opacity-val');
const bgOpacityVal = $('bg-opacity-val');
const maxWidthVal = $('max-width-val');
const bottomOffsetVal = $('bottom-offset-val');

const previewOverlay = $('preview-overlay');
const previewChip = $('preview-chip');
const previewPill = $('preview-pill');
const previewLineA = $('preview-line-a');
const previewLineB = $('preview-line-b');

// Optional BYOK advanced fields
const translatorProvider = $<HTMLSelectElement>('translator-provider');
const deeplFields = $('tr-deepl-fields');
const geminiFields = $('tr-gemini-fields');
const openaiTrFields = $('tr-openai-fields');
const deeplKey = $<HTMLInputElement>('deepl-key');
const geminiKey = $<HTMLInputElement>('gemini-key');
const geminiModel = $<HTMLInputElement>('gemini-model');
const openaiTrKey = $<HTMLInputElement>('openai-tr-key');
const openaiTrBase = $<HTMLInputElement>('openai-tr-base');
const openaiTrModel = $<HTMLInputElement>('openai-tr-model');
const vtuberHint = $<HTMLTextAreaElement>('vtuber-hint');

const sttProvider = $<HTMLSelectElement>('stt-provider');
const deepgramFields = $('stt-deepgram-fields');
const openaiSttFields = $('stt-openai-fields');
const deepgramKey = $<HTMLInputElement>('deepgram-key');
const deepgramModel = $<HTMLSelectElement>('deepgram-model');
const translateInterim = $<HTMLInputElement>('translate-interim');
const openaiSttKey = $<HTMLInputElement>('openai-stt-key');
const openaiSttBase = $<HTMLInputElement>('openai-stt-base');
const openaiSttModel = $<HTMLInputElement>('openai-stt-model');
const openaiSttChunk = $<HTMLInputElement>('openai-stt-chunk');

const saveBtn = $<HTMLButtonElement>('save-btn');
const saveToast = $('save-toast');
const testSttBtn = $<HTMLButtonElement>('test-stt-btn');
const testSttResult = $('test-stt-result');
const testTrBtn = $<HTMLButtonElement>('test-tr-btn');
const testTrResult = $('test-tr-result');

let loadedSettings: HoloyomiSettings;
let deck: SavedVocabItem[] = [];
let quizIdx = 0;
let quizFlipped = false;

function renderDeck(): void {
  deckCountEl.textContent = String(deck.length);
  vocabListEl.textContent = '';

  if (deck.length === 0) {
    const empty = document.createElement('div');
    empty.className = 'vocab-empty';
    empty.textContent = 'No saved words yet! Watch any YouTube video with captions and click a Japanese word to learn and save it.';
    vocabListEl.appendChild(empty);
    return;
  }

  for (const item of deck) {
    const card = document.createElement('article');
    card.className = 'vocab-card';

    const head = document.createElement('div');
    head.className = 'vocab-head';

    const left = document.createElement('div');
    const wordEl = document.createElement('div');
    wordEl.className = 'vocab-word';
    wordEl.textContent = item.word;
    left.appendChild(wordEl);

    const reading = [item.reading, item.romaji ? `(${item.romaji})` : '']
      .filter(Boolean)
      .join(' ');
    if (reading) {
      const readEl = document.createElement('div');
      readEl.className = 'vocab-reading';
      readEl.textContent = reading;
      left.appendChild(readEl);
    }

    const delBtn = document.createElement('button');
    delBtn.className = 'vocab-del-btn';
    delBtn.title = 'Remove word';
    delBtn.textContent = '×';
    delBtn.addEventListener('click', async () => {
      deck = await removeVocabItem(item.id);
      renderDeck();
    });

    head.append(left, delBtn);

    const meaning = document.createElement('div');
    meaning.className = 'vocab-meaning';
    meaning.textContent = item.meaning;

    card.append(head, meaning);

    if (item.note) {
      const note = document.createElement('div');
      note.className = 'vocab-note';
      note.textContent = item.note;
      card.appendChild(note);
    }

    if (item.exampleSentence) {
      const ex = document.createElement('div');
      ex.className = 'vocab-example';
      ex.textContent = item.exampleSentence;
      card.appendChild(ex);
    }

    vocabListEl.appendChild(card);
  }
}

function renderFlashcard(): void {
  if (deck.length === 0) {
    flashcardPanel.classList.add('hidden');
    return;
  }
  const item = deck[quizIdx % deck.length];
  fcProgress.textContent = `${(quizIdx % deck.length) + 1} / ${deck.length}`;
  fcFront.textContent = item.word;

  const reading = [item.reading, item.romaji ? `(${item.romaji})` : ''].filter(Boolean).join(' ');
  fcBack.textContent = '';
  if (reading) {
    const r = document.createElement('strong');
    r.textContent = reading;
    fcBack.appendChild(r);
  }
  const m = document.createElement('span');
  m.style.color = '#fff';
  m.style.fontWeight = '700';
  m.textContent = item.meaning;
  fcBack.appendChild(m);
  if (item.note) {
    const n = document.createElement('span');
    n.style.color = '#98a6d6';
    n.style.fontSize = '12.5px';
    n.textContent = item.note;
    fcBack.appendChild(n);
  }
  fcBack.classList.toggle('hidden', !quizFlipped);
}

function updateProviderVisibility(): void {
  const stt = sttProvider.value as SttProvider;
  deepgramFields.classList.toggle('hidden', stt !== 'deepgram');
  openaiSttFields.classList.toggle('hidden', stt !== 'openai');

  const tr = translatorProvider.value as TranslatorProvider;
  deeplFields.classList.toggle('hidden', tr !== 'deepl');
  geminiFields.classList.toggle('hidden', tr !== 'gemini');
  openaiTrFields.classList.toggle('hidden', tr !== 'openai');
}

function readForm(): HoloyomiSettings {
  return {
    ...loadedSettings,
    captureMode: captureMode.value as CaptureMode,
    direction: defaultDirection.value as Direction,
    displayMode: defaultDisplayMode.value as DisplayMode,
    sttProvider: sttProvider.value as SttProvider,
    translatorProvider: translatorProvider.value as TranslatorProvider,

    deepgramApiKey: deepgramKey.value.trim(),
    deepgramModel: deepgramModel.value as DeepgramModel,
    translateInterim: translateInterim.checked,

    openaiSttApiKey: openaiSttKey.value.trim(),
    openaiSttBaseUrl: openaiSttBase.value.trim() || 'https://api.openai.com/v1',
    openaiSttModel: openaiSttModel.value.trim() || 'whisper-1',
    openaiSttChunkSeconds: Math.max(2, Math.min(8, Number(openaiSttChunk.value) || 3)),

    deeplApiKey: deeplKey.value.trim(),
    geminiApiKey: geminiKey.value.trim(),
    geminiModel: geminiModel.value.trim() || 'gemini-2.5-flash',
    openaiTranslatorApiKey: openaiTrKey.value.trim(),
    openaiTranslatorBaseUrl: openaiTrBase.value.trim() || 'https://api.openai.com/v1',
    openaiTranslatorModel: openaiTrModel.value.trim() || 'gpt-4o-mini',
    vtuberGlossaryHint: vtuberHint.value.trim(),

    learning: {
      autoTranslateEnabled: autoTranslateEnabled.checked,
      autoEnableCaptions: autoEnableCc.checked,
      hideNativeCaptions: hideNativeCc.checked,
      highlightSlang: highlightSlang.checked,
      showSlangTips: showSlangTips.checked,
      autoPauseOnInspect: autoPauseInspect.checked,
    },

    style: {
      fontSize: Number(fontSize.value),
      textOpacity: Number(textOpacity.value) / 100,
      bgOpacity: Number(bgOpacity.value) / 100,
      maxWidthPercent: Number(maxWidth.value),
      bottomOffsetPercent: Number(bottomOffset.value),
      showSpeakerStatus: showChip.checked,
      swapOrder: swapOrder.checked,
    },
  };
}

function writeForm(s: HoloyomiSettings): void {
  captureMode.value = s.captureMode;
  autoTranslateEnabled.checked = s.learning.autoTranslateEnabled;
  autoEnableCc.checked = s.learning.autoEnableCaptions;
  hideNativeCc.checked = s.learning.hideNativeCaptions;
  highlightSlang.checked = s.learning.highlightSlang;
  showSlangTips.checked = s.learning.showSlangTips;
  autoPauseInspect.checked = s.learning.autoPauseOnInspect;

  defaultDirection.value = s.direction;
  defaultDisplayMode.value = s.displayMode;
  fontSize.value = String(s.style.fontSize);
  textOpacity.value = String(Math.round(s.style.textOpacity * 100));
  bgOpacity.value = String(Math.round(s.style.bgOpacity * 100));
  maxWidth.value = String(s.style.maxWidthPercent);
  bottomOffset.value = String(s.style.bottomOffsetPercent);
  swapOrder.checked = s.style.swapOrder;
  showChip.checked = s.style.showSpeakerStatus;

  translatorProvider.value = s.translatorProvider;
  deeplKey.value = s.deeplApiKey;
  geminiKey.value = s.geminiApiKey;
  geminiModel.value = s.geminiModel;
  openaiTrKey.value = s.openaiTranslatorApiKey;
  openaiTrBase.value = s.openaiTranslatorBaseUrl;
  openaiTrModel.value = s.openaiTranslatorModel;
  vtuberHint.value = s.vtuberGlossaryHint;

  sttProvider.value = s.sttProvider;
  deepgramKey.value = s.deepgramApiKey;
  deepgramModel.value = s.deepgramModel;
  translateInterim.checked = s.translateInterim;
  openaiSttKey.value = s.openaiSttApiKey;
  openaiSttBase.value = s.openaiSttBaseUrl;
  openaiSttModel.value = s.openaiSttModel;
  openaiSttChunk.value = String(s.openaiSttChunkSeconds);

  updateProviderVisibility();
  renderPreview();
}

function renderPreview(): void {
  const s = readForm();
  fontSizeVal.textContent = `${s.style.fontSize}px`;
  textOpacityVal.textContent = `${Math.round(s.style.textOpacity * 100)}%`;
  bgOpacityVal.textContent = `${Math.round(s.style.bgOpacity * 100)}%`;
  maxWidthVal.textContent = `${s.style.maxWidthPercent}%`;
  bottomOffsetVal.textContent = `${s.style.bottomOffsetPercent}%`;

  previewOverlay.style.maxWidth = `${s.style.maxWidthPercent}%`;
  previewOverlay.style.bottom = `${s.style.bottomOffsetPercent}%`;
  previewChip.style.display = s.style.showSpeakerStatus ? 'inline-block' : 'none';
  previewChip.textContent = `HOLOYOMI • ${s.captureMode === 'auto-captions' ? 'AUTO LEARN' : 'LIVE AUDIO'} • ${s.direction === 'ja-en' ? 'JP → EN' : 'EN → JA'}`;

  previewPill.style.background = `rgba(14, 18, 36, ${s.style.bgOpacity})`;
  previewPill.style.borderColor =
    s.style.bgOpacity > 0.08 ? 'rgba(255, 255, 255, 0.14)' : 'transparent';

  previewLineA.style.fontSize = `${s.style.fontSize}px`;
  previewLineB.style.fontSize = `${Math.round(s.style.fontSize * 0.8)}px`;
  previewLineA.style.color = `rgba(255, 255, 255, ${s.style.textOpacity})`;
  previewLineB.style.color = `rgba(255, 255, 255, ${Math.max(0.2, s.style.textOpacity * 0.92)})`;

  const jaHtml = s.learning.highlightSlang
    ? '今の<span class="slang-demo">てぇてぇ</span>すぎた<span class="slang-demo">草</span>'
    : '今のてぇてぇすぎた草';
  const enText = 'That moment was so wholesome LOL!';

  if (s.displayMode === 'original') {
    previewLineA.innerHTML = s.direction === 'ja-en' ? jaHtml : enText;
    previewLineB.style.display = 'none';
  } else if (s.displayMode === 'translated') {
    previewLineA.innerHTML = s.direction === 'ja-en' ? enText : jaHtml;
    previewLineB.style.display = 'none';
  } else {
    previewLineA.innerHTML = s.style.swapOrder ? enText : jaHtml;
    previewLineB.innerHTML = s.style.swapOrder ? jaHtml : enText;
    previewLineB.style.display = 'block';
  }
}

let toastTimer: ReturnType<typeof setTimeout> | null = null;
function showSavedToast(): void {
  saveToast.classList.add('visible');
  if (toastTimer) clearTimeout(toastTimer);
  toastTimer = setTimeout(() => saveToast.classList.remove('visible'), 1800);
}

async function init(): Promise<void> {
  [loadedSettings, deck] = await Promise.all([loadSettings(), loadVocabDeck()]);
  writeForm(loadedSettings);
  renderDeck();

  sttProvider.addEventListener('change', updateProviderVisibility);
  translatorProvider.addEventListener('change', updateProviderVisibility);

  for (const el of [
    captureMode,
    highlightSlang,
    defaultDirection,
    defaultDisplayMode,
    fontSize,
    textOpacity,
    bgOpacity,
    maxWidth,
    bottomOffset,
    swapOrder,
    showChip,
  ]) {
    el.addEventListener('input', renderPreview);
    el.addEventListener('change', renderPreview);
  }

  saveBtn.addEventListener('click', async () => {
    loadedSettings = await saveSettings(readForm());
    showSavedToast();
  });

  startQuizBtn.addEventListener('click', () => {
    if (deck.length === 0) return;
    quizIdx = 0;
    quizFlipped = false;
    flashcardPanel.classList.remove('hidden');
    renderFlashcard();
  });

  const flip = () => {
    quizFlipped = !quizFlipped;
    renderFlashcard();
  };
  flashcardEl.addEventListener('click', flip);
  fcFlipBtn.addEventListener('click', flip);

  fcNextBtn.addEventListener('click', async () => {
    const item = deck[quizIdx % deck.length];
    if (item) {
      deck = await markVocabReviewed(item.id);
    }
    quizIdx = (quizIdx + 1) % Math.max(1, deck.length);
    quizFlipped = false;
    renderFlashcard();
  });

  fcCloseBtn.addEventListener('click', () => {
    flashcardPanel.classList.add('hidden');
  });

  exportCsvBtn.addEventListener('click', () => {
    const csv = exportVocabToAnkiCsv(deck);
    const blob = new Blob([`\uFEFF${csv}`], { type: 'text/csv;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'holoyomi-vocab-anki.csv';
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  });

  testSttBtn.addEventListener('click', async () => {
    testSttBtn.disabled = true;
    testSttResult.className = 'test-result';
    testSttResult.textContent = 'Testing...';
    try {
      const res = (await chrome.runtime.sendMessage({
        type: 'holoyomi:test-stt',
        settings: readForm(),
      } satisfies RuntimeMessage)) as { ok?: boolean; message?: string; error?: string };

      testSttResult.classList.add(res?.ok ? 'ok' : 'err');
      testSttResult.textContent = res?.ok ? res.message ?? 'Connected!' : res?.error ?? 'Failed.';
    } finally {
      testSttBtn.disabled = false;
    }
  });

  testTrBtn.addEventListener('click', async () => {
    testTrBtn.disabled = true;
    testTrResult.className = 'test-result';
    testTrResult.textContent = 'Translating sample...';
    try {
      const res = (await chrome.runtime.sendMessage({
        type: 'holoyomi:test-translation',
        settings: readForm(),
      } satisfies RuntimeMessage)) as { ok?: boolean; translated?: string; error?: string };

      testTrResult.classList.add(res?.ok ? 'ok' : 'err');
      testTrResult.textContent = res?.ok ? `✓ "${res.translated}"` : res?.error ?? 'Failed.';
    } finally {
      testTrBtn.disabled = false;
    }
  });
}

void init();
