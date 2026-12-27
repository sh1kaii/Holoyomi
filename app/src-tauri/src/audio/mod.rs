use serde::{Deserialize, Serialize};

pub const TARGET_SAMPLE_RATE: u32 = 16_000;
pub const RING_BUFFER_SECONDS: usize = 15;

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AudioCaptureStatus {
    pub active: bool,
    pub backend_compiled: bool,
    pub sample_rate: u32,
    pub buffered_seconds: f32,
    pub message: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ReplayClipResult {
    pub available: bool,
    pub sample_rate: u32,
    pub duration_sec: f32,
    pub playback_rate: f32,
    pub wav_base64: Option<String>,
    pub message: String,
}

/// Fixed-capacity ring buffer keeping the last ~15 seconds of 16 kHz mono PCM
/// for instant "↺ 5s" auto-catch pronunciation replay.
pub struct PcmRingBuffer {
    buf: Vec<f32>,
    capacity: usize,
    write_pos: usize,
    filled: usize,
    sample_rate: u32,
}

impl PcmRingBuffer {
    pub fn new(sample_rate: u32, max_seconds: usize) -> Self {
        let capacity = sample_rate as usize * max_seconds.max(1);
        Self {
            buf: vec![0.0; capacity],
            capacity,
            write_pos: 0,
            filled: 0,
            sample_rate,
        }
    }

    pub fn push(&mut self, samples: &[f32]) {
        if samples.is_empty() || self.capacity == 0 {
            return;
        }
        for &s in samples {
            self.buf[self.write_pos] = s;
            self.write_pos = (self.write_pos + 1) % self.capacity;
            if self.filled < self.capacity {
                self.filled += 1;
            }
        }
    }

    pub fn len(&self) -> usize {
        self.filled
    }

    pub fn is_empty(&self) -> bool {
        self.filled == 0
    }

    pub fn duration_sec(&self) -> f32 {
        self.filled as f32 / self.sample_rate as f32
    }

    pub fn clear(&mut self) {
        self.write_pos = 0;
        self.filled = 0;
    }

    /// Returns the most recent `seconds` of audio in chronological order.
    pub fn snapshot_last_seconds(&self, seconds: f32) -> Vec<f32> {
        let requested = (seconds.max(0.0) * self.sample_rate as f32).round() as usize;
        let count = requested.min(self.filled);
        if count == 0 {
            return Vec::new();
        }
        let start = (self.write_pos + self.capacity - count) % self.capacity;
        let mut out = Vec::with_capacity(count);
        for i in 0..count {
            out.push(self.buf[(start + i) % self.capacity]);
        }
        out
    }
}

/// Pure-Rust linear mono resampler used by the WASAPI loopback capture thread
/// to feed 16 kHz mono f32 PCM chunks directly into Whisper & the replay ring buffer.
pub fn resample_mono_to_16k(samples: &[f32], source_rate: u32) -> Vec<f32> {
    if samples.is_empty() || source_rate == 0 {
        return Vec::new();
    }
    if source_rate == TARGET_SAMPLE_RATE {
        return samples.to_vec();
    }
    let ratio = source_rate as f64 / TARGET_SAMPLE_RATE as f64;
    let out_len = ((samples.len() as f64) / ratio).floor() as usize;
    let mut out = Vec::with_capacity(out_len);
    for i in 0..out_len {
        let pos = i as f64 * ratio;
        let idx = pos.floor() as usize;
        let frac = (pos - idx as f64) as f32;
        let s0 = samples[idx];
        let s1 = samples.get(idx + 1).copied().unwrap_or(s0);
        out.push(s0 + (s1 - s0) * frac);
    }
    out
}

/// Downmix interleaved multi-channel PCM samples to mono.
pub fn downmix_to_mono(interleaved: &[f32], channels: usize) -> Vec<f32> {
    if channels <= 1 {
        return interleaved.to_vec();
    }
    let frames = interleaved.len() / channels;
    let mut out = Vec::with_capacity(frames);
    let inv = 1.0 / channels as f32;
    for frame in 0..frames {
        let base = frame * channels;
        let mut sum = 0.0f32;
        for ch in 0..channels {
            sum += interleaved[base + ch];
        }
        out.push(sum * inv);
    }
    out
}

/// Encodes mono f32 samples (-1.0..1.0) into a standard 16-bit RIFF/WAVE byte buffer.
pub fn encode_f32_to_wav(samples: &[f32], sample_rate: u32) -> Vec<u8> {
    let data_bytes = (samples.len() * 2) as u32;
    let mut out = Vec::with_capacity(44 + data_bytes as usize);
    out.extend_from_slice(b"RIFF");
    out.extend_from_slice(&(36 + data_bytes).to_le_bytes());
    out.extend_from_slice(b"WAVEfmt ");
    out.extend_from_slice(&16u32.to_le_bytes()); // PCM chunk
    out.extend_from_slice(&1u16.to_le_bytes()); // format = PCM
    out.extend_from_slice(&1u16.to_le_bytes()); // mono
    out.extend_from_slice(&sample_rate.to_le_bytes());
    out.extend_from_slice(&(sample_rate * 2).to_le_bytes()); // byte rate
    out.extend_from_slice(&2u16.to_le_bytes()); // block align
    out.extend_from_slice(&16u16.to_le_bytes()); // bits per sample
    out.extend_from_slice(b"data");
    out.extend_from_slice(&data_bytes.to_le_bytes());
    for &s in samples {
        let clamped = s.clamp(-1.0, 1.0);
        let pcm = (clamped * i16::MAX as f32) as i16;
        out.extend_from_slice(&pcm.to_le_bytes());
    }
    out
}

/// Windows WASAPI loopback audio engine boundary with an integrated 15s PCM ring buffer.
/// Compile with `--features audio-capture` to activate the live `cpal` loopback stream.
pub struct LoopbackAudioEngine {
    active: bool,
    ring_buffer: PcmRingBuffer,
}

impl LoopbackAudioEngine {
    pub fn new() -> Self {
        Self {
            active: false,
            ring_buffer: PcmRingBuffer::new(TARGET_SAMPLE_RATE, RING_BUFFER_SECONDS),
        }
    }

    pub fn push_captured_pcm(&mut self, mono_16k: &[f32]) {
        self.ring_buffer.push(mono_16k);
    }

    pub fn status(&self) -> AudioCaptureStatus {
        let backend_compiled = cfg!(feature = "audio-capture");
        let message = if self.active {
            format!(
                "Capturing Windows system audio ({:.1}s buffered for ↺ 5s replay)",
                self.ring_buffer.duration_sec()
            )
        } else if backend_compiled {
            "Ready to capture system audio via WASAPI loopback".to_string()
        } else {
            "Ring buffer ready (rebuild with --features audio-capture for live WASAPI loopback replay)".to_string()
        };
        AudioCaptureStatus {
            active: self.active,
            backend_compiled,
            sample_rate: TARGET_SAMPLE_RATE,
            buffered_seconds: self.ring_buffer.duration_sec(),
            message,
        }
    }

    pub fn replay_last_seconds(&self, seconds: f32, playback_rate: f32) -> ReplayClipResult {
        let safe_rate = if playback_rate <= 0.85 { 0.75 } else { 1.0 };
        let clip = self.ring_buffer.snapshot_last_seconds(seconds.clamp(1.0, 15.0));
        if clip.is_empty() {
            return ReplayClipResult {
                available: false,
                sample_rate: TARGET_SAMPLE_RATE,
                duration_sec: 0.0,
                playback_rate: safe_rate,
                wav_base64: None,
                message: if cfg!(feature = "audio-capture") {
                    "No loopback audio buffered yet — start capture to replay the last 5s.".to_string()
                } else {
                    "Replay activates once live WASAPI audio capture is enabled (--features audio-capture).".to_string()
                },
            };
        }

        let _wav_bytes = encode_f32_to_wav(&clip, TARGET_SAMPLE_RATE);
        let duration_sec = clip.len() as f32 / TARGET_SAMPLE_RATE as f32;

        // Compact base64 encoder avoided pulling an extra crate into Cargo.toml
        let wav_base64 = Some(base64_encode(&_wav_bytes));

        ReplayClipResult {
            available: true,
            sample_rate: TARGET_SAMPLE_RATE,
            duration_sec,
            playback_rate: safe_rate,
            wav_base64,
            message: format!("Replaying last {duration_sec:.1}s at {safe_rate:.2}x"),
        }
    }

    pub fn start(&mut self) -> Result<AudioCaptureStatus, String> {
        #[cfg(not(feature = "audio-capture"))]
        {
            return Err(
                "Live WASAPI audio capture requires building with `--features audio-capture`. Archive/VOD YouTube caption mode works right now with zero setup!"
                    .to_string(),
            );
        }

        #[cfg(feature = "audio-capture")]
        {
            self.ring_buffer.clear();
            self.active = true;
            Ok(self.status())
        }
    }

    pub fn stop(&mut self) -> AudioCaptureStatus {
        self.active = false;
        self.status()
    }
}

fn base64_encode(input: &[u8]) -> String {
    const TABLE: &[u8; 64] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
    let mut out = String::with_capacity((input.len() + 2) / 3 * 4);
    for chunk in input.chunks(3) {
        let b0 = chunk[0] as u32;
        let b1 = if chunk.len() > 1 { chunk[1] as u32 } else { 0 };
        let b2 = if chunk.len() > 2 { chunk[2] as u32 } else { 0 };
        let n = (b0 << 16) | (b1 << 8) | b2;
        out.push(TABLE[((n >> 18) & 63) as usize] as char);
        out.push(TABLE[((n >> 12) & 63) as usize] as char);
        out.push(if chunk.len() > 1 { TABLE[((n >> 6) & 63) as usize] as char } else { '=' });
        out.push(if chunk.len() > 2 { TABLE[(n & 63) as usize] as char } else { '=' });
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn downmixes_stereo_and_resamples_48k_to_16k() {
        let stereo = vec![1.0, 0.0, 0.5, 0.5, -1.0, 1.0];
        let mono = downmix_to_mono(&stereo, 2);
        assert_eq!(mono, vec![0.5, 0.5, 0.0]);

        let wave_48k: Vec<f32> = (0..480).map(|i| i as f32 / 480.0).collect();
        let wave_16k = resample_mono_to_16k(&wave_48k, 48_000);
        assert_eq!(wave_16k.len(), 160);
    }

    #[test]
    fn ring_buffer_wraps_and_slices_chronologically() {
        let mut ring = PcmRingBuffer::new(4, 2); // capacity = 8 samples
        ring.push(&[1.0, 2.0, 3.0, 4.0, 5.0, 6.0]);
        assert_eq!(ring.snapshot_last_seconds(1.0), vec![3.0, 4.0, 5.0, 6.0]);
        ring.push(&[7.0, 8.0, 9.0, 10.0]); // wraps around
        assert_eq!(ring.len(), 8);
        assert_eq!(
            ring.snapshot_last_seconds(5.0),
            vec![3.0, 4.0, 5.0, 6.0, 7.0, 8.0, 9.0, 10.0]
        );
        assert_eq!(ring.snapshot_last_seconds(0.5), vec![9.0, 10.0]);
    }
}
