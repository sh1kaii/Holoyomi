// AudioWorkletProcessor that downsamples incoming tab audio to 16 kHz mono Int16 PCM
// and posts chunks (~100 ms / 1600 samples) to the offscreen document.
class PcmDownsampleProcessor extends AudioWorkletProcessor {
  constructor(options) {
    super();
    const opts = options?.processorOptions ?? {};
    this.targetSampleRate = opts.targetSampleRate ?? 16000;
    this.chunkSamples = opts.chunkSamples ?? 1600;
    this.inputSampleRate = sampleRate;
    this.ratio = this.inputSampleRate / this.targetSampleRate;
    this.buffer = [];
    this.residual = 0;
  }

  process(inputs) {
    const input = inputs[0];
    if (!input || input.length === 0) return true;

    const channels = input.length;
    const frameCount = input[0].length;
    if (frameCount === 0) return true;

    // Mix down to mono float32
    const mono = new Float32Array(frameCount);
    for (let ch = 0; ch < channels; ch++) {
      const channelData = input[ch];
      for (let i = 0; i < frameCount; i++) {
        mono[i] += channelData[i];
      }
    }
    if (channels > 1) {
      const scale = 1 / channels;
      for (let i = 0; i < frameCount; i++) {
        mono[i] *= scale;
      }
    }

    // Simple box-averaged / linear resampling to targetSampleRate
    let pos = this.residual;
    while (pos < frameCount) {
      const idx = Math.floor(pos);
      const frac = pos - idx;
      const s0 = mono[idx] ?? 0;
      const s1 = mono[idx + 1] ?? s0;
      const sample = s0 + (s1 - s0) * frac;
      const clamped = Math.max(-1, Math.min(1, sample));
      this.buffer.push(clamped < 0 ? Math.round(clamped * 0x8000) : Math.round(clamped * 0x7fff));
      pos += this.ratio;
    }
    this.residual = pos - frameCount;

    while (this.buffer.length >= this.chunkSamples) {
      const chunk = new Int16Array(this.buffer.splice(0, this.chunkSamples));
      this.port.postMessage(chunk.buffer, [chunk.buffer]);
    }

    return true;
  }
}

registerProcessor('pcm-downsample-processor', PcmDownsampleProcessor);
