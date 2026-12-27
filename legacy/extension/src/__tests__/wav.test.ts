import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { computeRmsEnergy, concatInt16Chunks, encodePcm16ToWav } from '../stt/wav.ts';

describe('WAV helpers', () => {
  it('encodes mono 16kHz PCM samples with a valid RIFF/WAVE header', () => {
    const pcm = new Int16Array([0, 1000, -1000, 32767]);
    const wav = encodePcm16ToWav(pcm, 16000);
    const view = new DataView(wav);
    const ascii = (offset: number, len: number) =>
      String.fromCharCode(...new Uint8Array(wav, offset, len));

    assert.equal(ascii(0, 4), 'RIFF');
    assert.equal(ascii(8, 4), 'WAVE');
    assert.equal(ascii(12, 4), 'fmt ');
    assert.equal(ascii(36, 4), 'data');
    assert.equal(view.getUint16(22, true), 1); // mono
    assert.equal(view.getUint32(24, true), 16000); // sampleRate
    assert.equal(view.getUint16(34, true), 16); // bitsPerSample
    assert.equal(view.getUint32(40, true), pcm.byteLength);
    assert.equal(wav.byteLength, 44 + pcm.byteLength);
  });

  it('concatenates chunks and computes RMS energy', () => {
    const merged = concatInt16Chunks([new Int16Array([100, 200]), new Int16Array([-300])]);
    assert.deepEqual(Array.from(merged), [100, 200, -300]);
    assert.equal(computeRmsEnergy(new Int16Array([0, 0, 0])), 0);
    assert.ok(computeRmsEnergy(new Int16Array([16384, -16384])) > 0.49);
  });
});
