import { getDirectionLangs, type DeepgramModel, type Direction } from '../types.ts';

export interface TranscriptEvent {
  text: string;
  isFinal: boolean;
}

export interface SttClient {
  start(): Promise<void>;
  sendAudio(pcm16Buffer: ArrayBuffer): void;
  stop(): void;
}

export interface DeepgramClientOptions {
  apiKey: string;
  model: DeepgramModel;
  direction: Direction;
  onTranscript: (event: TranscriptEvent) => void;
  onStateChange: (state: 'connecting' | 'live' | 'error', message?: string) => void;
}

interface DeepgramMessage {
  type?: string;
  is_final?: boolean;
  speech_final?: boolean;
  channel?: {
    alternatives?: Array<{
      transcript?: string;
    }>;
  };
}

export function buildDeepgramUrl(model: DeepgramModel, direction: Direction): string {
  const { sourceCode } = getDirectionLangs(direction);
  const params = new URLSearchParams({
    model,
    language: sourceCode,
    encoding: 'linear16',
    sample_rate: '16000',
    channels: '1',
    interim_results: 'true',
    smart_format: 'true',
    punctuate: 'true',
    endpointing: '350',
  });
  return `wss://api.deepgram.com/v1/listen?${params.toString()}`;
}

export class DeepgramStreamingClient implements SttClient {
  private readonly options: DeepgramClientOptions;
  private socket: WebSocket | null = null;
  private keepAliveTimer: ReturnType<typeof setInterval> | null = null;
  private closedByUser = false;
  private finalizedSegments: string[] = [];

  constructor(options: DeepgramClientOptions) {
    this.options = options;
  }

  async start(): Promise<void> {
    const key = this.options.apiKey.trim();
    if (!key) {
      throw new Error('Deepgram API key is missing. Add it in Holoyomi Settings.');
    }

    this.closedByUser = false;
    this.finalizedSegments = [];
    this.options.onStateChange('connecting', 'Connecting to Deepgram...');

    const url = buildDeepgramUrl(this.options.model, this.options.direction);

    return new Promise<void>((resolve, reject) => {
      let settled = false;
      const ws = new WebSocket(url, ['token', key]);
      ws.binaryType = 'arraybuffer';
      this.socket = ws;

      const openTimeout = setTimeout(() => {
        if (!settled) {
          settled = true;
          ws.close();
          reject(new Error('Deepgram WebSocket connection timed out.'));
        }
      }, 10000);

      ws.onopen = () => {
        clearTimeout(openTimeout);
        this.options.onStateChange('live', `Deepgram ${this.options.model} live`);
        this.startKeepAlive();
        if (!settled) {
          settled = true;
          resolve();
        }
      };

      ws.onmessage = (event) => {
        if (typeof event.data !== 'string') return;
        this.handleMessage(event.data);
      };

      ws.onerror = () => {
        clearTimeout(openTimeout);
        const message = 'Deepgram connection error. Verify your API key and network.';
        if (!settled) {
          settled = true;
          reject(new Error(message));
        } else if (!this.closedByUser) {
          this.options.onStateChange('error', message);
        }
      };

      ws.onclose = (event) => {
        clearTimeout(openTimeout);
        this.stopKeepAlive();
        if (!settled) {
          settled = true;
          reject(new Error(`Deepgram closed connection (code ${event.code}).`));
          return;
        }
        if (!this.closedByUser && event.code !== 1000) {
          this.options.onStateChange('error', `Deepgram disconnected (code ${event.code}).`);
        }
      };
    });
  }

  sendAudio(pcm16Buffer: ArrayBuffer): void {
    if (this.socket && this.socket.readyState === WebSocket.OPEN) {
      this.socket.send(pcm16Buffer);
    }
  }

  stop(): void {
    this.closedByUser = true;
    this.stopKeepAlive();
    if (this.socket) {
      try {
        if (this.socket.readyState === WebSocket.OPEN) {
          this.socket.send(JSON.stringify({ type: 'CloseStream' }));
        }
        this.socket.close(1000, 'Stopped by user');
      } catch {
        // Ignore close errors during teardown
      }
      this.socket = null;
    }
  }

  private handleMessage(raw: string): void {
    let data: DeepgramMessage;
    try {
      data = JSON.parse(raw) as DeepgramMessage;
    } catch {
      return;
    }

    if (data.type && data.type !== 'Results') return;
    const alt = data.channel?.alternatives?.[0]?.transcript?.trim() ?? '';
    if (!alt) {
      // Flush buffered segments on speech_final silence marker
      if (data.speech_final && this.finalizedSegments.length > 0) {
        const joined = this.joinSegments(this.finalizedSegments);
        this.finalizedSegments = [];
        this.options.onTranscript({ text: joined, isFinal: true });
      }
      return;
    }

    if (data.is_final) {
      this.finalizedSegments.push(alt);
      const joined = this.joinSegments(this.finalizedSegments);
      // Emit finalized chunk right away so subtitles stay snappy even during long monologues
      if (data.speech_final || joined.length >= 24) {
        this.finalizedSegments = [];
        this.options.onTranscript({ text: joined, isFinal: true });
      } else {
        this.options.onTranscript({ text: joined, isFinal: false });
      }
    } else {
      const preview = this.joinSegments([...this.finalizedSegments, alt]);
      this.options.onTranscript({ text: preview, isFinal: false });
    }
  }

  private joinSegments(segments: string[]): string {
    const separator = this.options.direction === 'ja-en' ? '' : ' ';
    return segments.join(separator).trim();
  }

  private startKeepAlive(): void {
    this.stopKeepAlive();
    this.keepAliveTimer = setInterval(() => {
      if (this.socket && this.socket.readyState === WebSocket.OPEN) {
        this.socket.send(JSON.stringify({ type: 'KeepAlive' }));
      }
    }, 8000);
  }

  private stopKeepAlive(): void {
    if (this.keepAliveTimer) {
      clearInterval(this.keepAliveTimer);
      this.keepAliveTimer = null;
    }
  }
}

export async function testDeepgramKey(apiKey: string): Promise<string> {
  const key = apiKey.trim();
  if (!key) throw new Error('Enter a Deepgram API key first.');
  const response = await fetch('https://api.deepgram.com/v1/projects', {
    headers: { Authorization: `Token ${key}` },
  });
  if (!response.ok) {
    if (response.status === 401 || response.status === 403) {
      throw new Error(`Invalid Deepgram API key (${response.status}).`);
    }
    throw new Error(`Deepgram test failed (${response.status}).`);
  }
  return 'Deepgram API key verified.';
}
