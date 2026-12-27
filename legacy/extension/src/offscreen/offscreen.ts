import { DeepgramStreamingClient, type SttClient } from '../stt/deepgram.ts';
import { OpenAIWhisperClient } from '../stt/openai-whisper.ts';
import { translateText } from '../translation/index.ts';
import type {
  HoloyomiSettings,
  RuntimeMessage,
  SessionPhase,
  SubtitlePayload,
} from '../types.ts';

let activeTabId: number | null = null;
let activeSettings: HoloyomiSettings | null = null;
let mediaStream: MediaStream | null = null;
let audioContext: AudioContext | null = null;
let sourceNode: MediaStreamAudioSourceNode | null = null;
let workletNode: AudioWorkletNode | null = null;
let sttClient: SttClient | null = null;

let utteranceSeq = 0;
let latestAppliedSeq = 0;
let interimTimer: ReturnType<typeof setTimeout> | null = null;

function sendStatus(phase: SessionPhase, message?: string): void {
  if (!activeSettings) return;
  void chrome.runtime.sendMessage({
    type: 'holoyomi:status-update',
    status: {
      phase,
      tabId: activeTabId,
      direction: activeSettings.direction,
      message,
      sttProvider: activeSettings.sttProvider,
      translatorProvider: activeSettings.translatorProvider,
    },
  } satisfies RuntimeMessage);
}

function sendSubtitle(payload: SubtitlePayload): void {
  if (activeTabId === null) return;
  void chrome.runtime.sendMessage({
    type: 'holoyomi:subtitle',
    tabId: activeTabId,
    payload,
  } satisfies RuntimeMessage);
}

function handleTranscript(text: string, isFinal: boolean): void {
  const settings = activeSettings;
  if (!settings || activeTabId === null) return;

  const trimmed = text.trim();
  if (!trimmed) return;

  const seq = ++utteranceSeq;
  latestAppliedSeq = seq;

  // Show recognized source text immediately for lowest perceived latency
  sendSubtitle({
    seq,
    original: trimmed,
    translated: '',
    isFinal,
    direction: settings.direction,
    timestamp: Date.now(),
  });

  // Skip translation API calls when user only wants original captions
  if (settings.displayMode === 'original') {
    return;
  }

  const runTranslation = async () => {
    try {
      const translated = await translateText(trimmed, settings, {
        direction: settings.direction,
      });
      // Ignore stale responses if a newer utterance has already arrived
      if (seq < latestAppliedSeq) return;
      sendSubtitle({
        seq,
        original: trimmed,
        translated,
        isFinal,
        direction: settings.direction,
        timestamp: Date.now(),
      });
    } catch (err) {
      if (seq < latestAppliedSeq) return;
      const errorMessage = err instanceof Error ? err.message : 'Translation failed.';
      sendSubtitle({
        seq,
        original: trimmed,
        translated: '',
        isFinal,
        direction: settings.direction,
        timestamp: Date.now(),
        error: errorMessage,
      });
    }
  };

  if (isFinal) {
    if (interimTimer) {
      clearTimeout(interimTimer);
      interimTimer = null;
    }
    void runTranslation();
  } else if (settings.translateInterim) {
    if (interimTimer) clearTimeout(interimTimer);
    interimTimer = setTimeout(() => {
      interimTimer = null;
      void runTranslation();
    }, 350);
  }
}

async function createSttClient(settings: HoloyomiSettings): Promise<SttClient> {
  if (settings.sttProvider === 'openai') {
    return new OpenAIWhisperClient({
      apiKey: settings.openaiSttApiKey,
      baseUrl: settings.openaiSttBaseUrl,
      model: settings.openaiSttModel,
      direction: settings.direction,
      chunkSeconds: settings.openaiSttChunkSeconds,
      onTranscript: ({ text, isFinal }) => handleTranscript(text, isFinal),
      onStateChange: (phase, message) => sendStatus(phase, message),
    });
  }

  return new DeepgramStreamingClient({
    apiKey: settings.deepgramApiKey,
    model: settings.deepgramModel,
    direction: settings.direction,
    onTranscript: ({ text, isFinal }) => handleTranscript(text, isFinal),
    onStateChange: (phase, message) => sendStatus(phase, message),
  });
}

async function stopCapture(emitIdle = true): Promise<void> {
  if (interimTimer) {
    clearTimeout(interimTimer);
    interimTimer = null;
  }
  if (sttClient) {
    sttClient.stop();
    sttClient = null;
  }
  if (workletNode) {
    workletNode.port.onmessage = null;
    workletNode.disconnect();
    workletNode = null;
  }
  if (sourceNode) {
    sourceNode.disconnect();
    sourceNode = null;
  }
  if (audioContext) {
    try {
      await audioContext.close();
    } catch {
      // Ignore close error
    }
    audioContext = null;
  }
  if (mediaStream) {
    for (const track of mediaStream.getTracks()) {
      track.stop();
    }
    mediaStream = null;
  }
  if (emitIdle && activeSettings) {
    sendStatus('idle', 'Stopped');
  }
  activeTabId = null;
}

async function startCapture(
  streamId: string,
  tabId: number,
  settings: HoloyomiSettings,
): Promise<void> {
  await stopCapture(false);
  activeTabId = tabId;
  activeSettings = settings;
  utteranceSeq = 0;
  latestAppliedSeq = 0;

  sendStatus('starting', 'Capturing tab audio...');

  try {
    // Chrome tabCapture stream constraints
    const constraints = {
      audio: {
        mandatory: {
          chromeMediaSource: 'tab',
          chromeMediaSourceId: streamId,
        },
      },
      video: false,
    } as unknown as MediaStreamConstraints;

    mediaStream = await navigator.mediaDevices.getUserMedia(constraints);

    audioContext = new AudioContext();
    await audioContext.audioWorklet.addModule(chrome.runtime.getURL('pcm-processor.js'));

    sourceNode = audioContext.createMediaStreamSource(mediaStream);

    // Crucial: route captured tab audio back to speakers so YouTube isn't muted!
    sourceNode.connect(audioContext.destination);

    workletNode = new AudioWorkletNode(audioContext, 'pcm-downsample-processor', {
      processorOptions: {
        targetSampleRate: 16000,
        chunkSamples: 1600,
      },
    });

    sttClient = await createSttClient(settings);
    await sttClient.start();

    workletNode.port.onmessage = (event: MessageEvent<ArrayBuffer>) => {
      sttClient?.sendAudio(event.data);
    };

    // Do NOT connect workletNode to destination to prevent echo/feedback.
    sourceNode.connect(workletNode);
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Failed to start audio capture.';
    sendStatus('error', message);
    await stopCapture(false);
    throw err;
  }
}

async function applyUpdatedSettings(nextSettings: HoloyomiSettings): Promise<void> {
  const prev = activeSettings;
  activeSettings = nextSettings;

  // If STT-affecting settings changed mid-session, restart the STT client cleanly
  const needsSttRestart =
    prev &&
    sttClient &&
    (prev.direction !== nextSettings.direction ||
      prev.sttProvider !== nextSettings.sttProvider ||
      prev.deepgramModel !== nextSettings.deepgramModel ||
      prev.deepgramApiKey !== nextSettings.deepgramApiKey ||
      prev.openaiSttApiKey !== nextSettings.openaiSttApiKey ||
      prev.openaiSttModel !== nextSettings.openaiSttModel);

  if (needsSttRestart) {
    sttClient?.stop();
    sttClient = null;
    try {
      sttClient = await createSttClient(nextSettings);
      await sttClient.start();
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Failed to restart STT.';
      sendStatus('error', message);
    }
  }
}

chrome.runtime.onMessage.addListener((msg: RuntimeMessage, _sender, sendResponse) => {
  if (msg.type === 'holoyomi:offscreen-start') {
    void startCapture(msg.streamId, msg.tabId, msg.settings)
      .then(() => sendResponse({ ok: true }))
      .catch((err) =>
        sendResponse({ ok: false, error: err instanceof Error ? err.message : String(err) }),
      );
    return true;
  }

  if (msg.type === 'holoyomi:offscreen-stop') {
    void stopCapture(true).then(() => sendResponse({ ok: true }));
    return true;
  }

  if (msg.type === 'holoyomi:offscreen-update-settings') {
    void applyUpdatedSettings(msg.settings).then(() => sendResponse({ ok: true }));
    return true;
  }

  return false;
});
