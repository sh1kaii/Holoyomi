import { getDirectionLangs, type Direction } from '../types.ts';
import type { SttClient, TranscriptEvent } from './deepgram.ts';
import { computeRmsEnergy, concatInt16Chunks, encodePcm16ToWav } from './wav.ts';

export interface OpenAIWhisperOptions {
  apiKey: string;
  baseUrl: string;
  model: string;
  direction: Direction;
  chunkSeconds: number;
  onTranscript: (event: TranscriptEvent) => void;
  onStateChange: (state: 'connecting' | 'live' | 'error', message?: string) => void;
}

const SAMPLE_RATE = 16000;
const SILENCE_RMS_THRESHOLD = 0.008;

function normalizeTranscribeEndpoint(baseUrl: string): string {
  const trimmed = baseUrl.trim().replace(/\/+$/, '') || 'https://api.openai.com/v1';
  if (trimmed.endsWith('/audio/transcriptions')) {
    return trimmed;
  }
  return `${trimmed}/audio/transcriptions`;
}

export class OpenAIWhisperClient implements SttClient {
  private readonly options: OpenAIWhisperOptions;
  private chunks: Int16Array[] = [];
  private accumulatedSamples = 0;
  private targetSamples: number;
  private active = false;
  private inFlight = false;

  constructor(options: OpenAIWhisperOptions) {
    this.options = options;
    const secs = Math.max(2, Math.min(8, options.chunkSeconds || 3));
    this.targetSamples = Math.round(SAMPLE_RATE * secs);
  }

  async start(): Promise<void> {
    if (!this.options.apiKey.trim()) {
      throw new Error('OpenAI STT API key is missing. Add it in Holoyomi Settings.');
    }
    this.active = true;
    this.chunks = [];
    this.accumulatedSamples = 0;
    this.options.onStateChange('live', `Whisper chunked (${Math.round(this.targetSamples / SAMPLE_RATE)}s)`);
  }

  sendAudio(pcm16Buffer: ArrayBuffer): void {
    if (!this.active) return;
    const chunk = new Int16Array(pcm16Buffer);
    this.chunks.push(chunk);
    this.accumulatedSamples += chunk.length;

    if (this.accumulatedSamples >= this.targetSamples && !this.inFlight) {
      const merged = concatInt16Chunks(this.chunks);
      this.chunks = [];
      this.accumulatedSamples = 0;
      void this.transcribeBuffer(merged);
    }
  }

  stop(): void {
    this.active = false;
    this.chunks = [];
    this.accumulatedSamples = 0;
  }

  private async transcribeBuffer(samples: Int16Array): Promise<void> {
    // Skip near-silent windows to save cost and prevent Whisper hallucinations
    if (computeRmsEnergy(samples) < SILENCE_RMS_THRESHOLD) {
      return;
    }

    this.inFlight = true;
    try {
      const wavBuffer = encodePcm16ToWav(samples, SAMPLE_RATE);
      const blob = new Blob([wavBuffer], { type: 'audio/wav' });
      const { sourceCode } = getDirectionLangs(this.options.direction);

      const form = new FormData();
      form.append('file', blob, 'chunk.wav');
      form.append('model', this.options.model.trim() || 'whisper-1');
      form.append('language', sourceCode);

      const response = await fetch(normalizeTranscribeEndpoint(this.options.baseUrl), {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${this.options.apiKey.trim()}`,
        },
        body: form,
      });

      if (!response.ok) {
        if (response.status === 401 || response.status === 403) {
          this.options.onStateChange('error', `Whisper STT: invalid API key (${response.status}).`);
        } else {
          this.options.onStateChange('error', `Whisper STT HTTP error ${response.status}.`);
        }
        return;
      }

      const data = (await response.json()) as { text?: string };
      const text = data.text?.trim() ?? '';
      if (text && this.active) {
        this.options.onTranscript({ text, isFinal: true });
      }
    } catch (err) {
      if (this.active) {
        const message = err instanceof Error ? err.message : 'Whisper transcription failed.';
        this.options.onStateChange('error', message);
      }
    } finally {
      this.inFlight = false;
    }
  }
}

export async function testOpenAISttKey(apiKey: string, baseUrl: string): Promise<string> {
  const key = apiKey.trim();
  if (!key) throw new Error('Enter an OpenAI STT API key first.');
  const trimmed = baseUrl.trim().replace(/\/+$/, '') || 'https://api.openai.com/v1';
  const response = await fetch(`${trimmed}/models`, {
    headers: { Authorization: `Bearer ${key}` },
  });
  if (!response.ok) {
    throw new Error(`OpenAI STT check failed (${response.status}).`);
  }
  return 'OpenAI STT API key verified.';
}
