import type { LexiconEntry } from '../types.ts';

export type GlanceCue = 'none' | 'slang' | 'unfamiliar';

/**
 * Determines how a word should appear in Learn Mode Layer 1 (Glance):
 * - Known ("Got it") words fade completely to plain clean text.
 * - Slang / VTuber terms get a soft amber underline.
 * - Other unfamiliar dictionary words get a faint dotted underline.
 */
export function getGlanceCue(
  surface: string,
  entry: LexiconEntry | undefined,
  knownWords: ReadonlySet<string>,
): GlanceCue {
  const canonical = entry?.surface ?? surface;
  if (knownWords.has(surface) || knownWords.has(canonical)) {
    return 'none';
  }
  if (!entry) return 'none';
  if (entry.category === 'slang' || entry.category === 'vtuber') {
    return 'slang';
  }
  return 'unfamiliar';
}

export function shouldShowFurigana(
  surface: string,
  entry: LexiconEntry | undefined,
  knownWords: ReadonlySet<string>,
  showFurigana: boolean,
  hideFuriganaForKnown: boolean,
): boolean {
  if (!showFurigana || !entry?.reading || entry.reading === surface) {
    return false;
  }
  const canonical = entry.surface;
  const isKnown = knownWords.has(surface) || knownWords.has(canonical);
  if (isKnown && hideFuriganaForKnown) {
    return false;
  }
  return true;
}

/**
 * Pure-TS ring buffer slice helper mirroring `src-tauri/src/audio::PcmRingBuffer`.
 * Returns the latest `seconds` of samples in chronological order across wraparound.
 */
export function sliceRingBufferSeconds(
  ring: ArrayLike<number>,
  writePos: number,
  filled: number,
  sampleRate: number,
  seconds: number,
): number[] {
  const capacity = ring.length;
  if (capacity === 0 || filled <= 0 || sampleRate <= 0 || seconds <= 0) {
    return [];
  }
  const safeFilled = Math.min(filled, capacity);
  const requested = Math.round(seconds * sampleRate);
  const count = Math.min(requested, safeFilled);
  const start = (writePos + capacity - count) % capacity;
  const out: number[] = new Array(count);
  for (let i = 0; i < count; i++) {
    out[i] = ring[(start + i) % capacity];
  }
  return out;
}

/**
 * Plays a base64 WAV replay clip at the requested playback speed (1.0x or 0.75x).
 */
export async function playBase64Wav(wavBase64: string, playbackRate: number): Promise<void> {
  const binary = atob(wavBase64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  const blob = new Blob([bytes], { type: 'audio/wav' });
  const url = URL.createObjectURL(blob);
  const audio = new Audio(url);
  audio.playbackRate = playbackRate <= 0.85 ? 0.75 : 1.0;
  audio.preservesPitch = true;
  audio.onended = () => URL.revokeObjectURL(url);
  audio.onerror = () => URL.revokeObjectURL(url);
  await audio.play();
}
