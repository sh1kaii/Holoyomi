use regex::Regex;
use serde::{Deserialize, Serialize};
use serde_json::Value;

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CaptionCue {
    pub index: usize,
    pub start_sec: f64,
    pub duration_sec: f64,
    pub text: String,
    pub translated: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ArchiveTranscript {
    pub video_id: String,
    pub source_url: String,
    pub language_code: String,
    pub source_kind: String, // "youtube-manual" | "youtube-auto" | "whisper-local"
    pub cues: Vec<CaptionCue>,
}

/// Extracts an 11-character YouTube video ID from watch, live, youtu.be, or shorts URLs.
pub fn extract_youtube_video_id(input: &str) -> Option<String> {
    let trimmed = input.trim();
    if trimmed.len() == 11 && trimmed.chars().all(|c| c.is_ascii_alphanumeric() || c == '-' || c == '_') {
        return Some(trimmed.to_string());
    }
    let re = Regex::new(r"(?:v=|youtu\.be/|/live/|/shorts/|/embed/)([A-Za-z0-9_-]{11})").ok()?;
    re.captures(trimmed)
        .and_then(|caps| caps.get(1))
        .map(|m| m.as_str().to_string())
}

/// Archive / VOD Mode: checks YouTube for existing Japanese (or English fallback) captions first
/// before falling back to local Whisper transcription.
pub async fn fetch_youtube_archive_captions(
    http: &reqwest::Client,
    url_or_id: &str,
    prefer_lang: &str,
) -> Result<ArchiveTranscript, String> {
    let video_id = extract_youtube_video_id(url_or_id)
        .ok_or_else(|| "Could not find a valid YouTube video ID in that URL.".to_string())?;
    let watch_url = format!("https://www.youtube.com/watch?v={video_id}");

    let html = http
        .get(&watch_url)
        .header(
            "User-Agent",
            "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/131.0.0.0 Safari/537.36",
        )
        .header("Accept-Language", "ja,en;q=0.8")
        .send()
        .await
        .map_err(|e| format!("Failed to reach YouTube: {e}"))?
        .text()
        .await
        .map_err(|e| format!("Failed to read YouTube response: {e}"))?;

    let tracks = extract_caption_tracks(&html)?;
    if tracks.is_empty() {
        return Err(
            "No YouTube captions found on this video. Download a local Whisper model in Settings to transcribe it offline."
                .to_string(),
        );
    }

    // Prefer manual preferred language -> auto preferred language -> Japanese -> first available
    let chosen = tracks
        .iter()
        .find(|t| t.language_code.starts_with(prefer_lang) && t.kind != "asr")
        .or_else(|| tracks.iter().find(|t| t.language_code.starts_with(prefer_lang)))
        .or_else(|| tracks.iter().find(|t| t.language_code.starts_with("ja")))
        .unwrap_or(&tracks[0]);

    let json3_url = if chosen.base_url.contains("fmt=") {
        chosen.base_url.clone()
    } else {
        format!("{}&fmt=json3", chosen.base_url)
    };

    let body = http
        .get(&json3_url)
        .header("User-Agent", "Mozilla/5.0")
        .send()
        .await
        .map_err(|e| format!("Failed to download caption track: {e}"))?
        .text()
        .await
        .map_err(|e| format!("Failed to read caption track: {e}"))?;

    let cues = parse_json3_captions(&body);
    if cues.is_empty() {
        return Err("Caption track was empty or protected. Try local Whisper fallback.".to_string());
    }

    Ok(ArchiveTranscript {
        video_id,
        source_url: watch_url,
        language_code: chosen.language_code.clone(),
        source_kind: if chosen.kind == "asr" {
            "youtube-auto".to_string()
        } else {
            "youtube-manual".to_string()
        },
        cues,
    })
}

#[derive(Debug, Clone)]
struct RawCaptionTrack {
    base_url: String,
    language_code: String,
    kind: String,
}

fn extract_caption_tracks(html: &str) -> Result<Vec<RawCaptionTrack>, String> {
    let re = Regex::new(r#""captionTracks":(\[.*?\])"#).map_err(|e| e.to_string())?;
    let Some(caps) = re.captures(html) else {
        return Ok(Vec::new());
    };
    let json_str = &caps[1];
    let values: Vec<Value> = serde_json::from_str(json_str).unwrap_or_default();

    let mut tracks = Vec::new();
    for v in values {
        let Some(base_url) = v.get("baseUrl").and_then(|x| x.as_str()) else {
            continue;
        };
        let language_code = v
            .get("languageCode")
            .and_then(|x| x.as_str())
            .unwrap_or("ja")
            .to_string();
        let kind = v
            .get("kind")
            .and_then(|x| x.as_str())
            .unwrap_or("manual")
            .to_string();
        tracks.push(RawCaptionTrack {
            base_url: base_url.replace("\\u0026", "&"),
            language_code,
            kind,
        });
    }
    Ok(tracks)
}

pub fn parse_json3_captions(body: &str) -> Vec<CaptionCue> {
    let Ok(data) = serde_json::from_str::<Value>(body) else {
        return Vec::new();
    };
    let Some(events) = data.get("events").and_then(|v| v.as_array()) else {
        return Vec::new();
    };

    let mut cues = Vec::new();
    for ev in events {
        let Some(segs) = ev.get("segs").and_then(|v| v.as_array()) else {
            continue;
        };
        let text: String = segs
            .iter()
            .filter_map(|s| s.get("utf8").and_then(|u| u.as_str()))
            .collect::<Vec<_>>()
            .join("")
            .replace('\n', " ")
            .trim()
            .to_string();
        if text.is_empty() {
            continue;
        }
        let start_ms = ev.get("tStartMs").and_then(|v| v.as_f64()).unwrap_or(0.0);
        let dur_ms = ev.get("dDurationMs").and_then(|v| v.as_f64()).unwrap_or(2500.0);
        cues.push(CaptionCue {
            index: cues.len(),
            start_sec: start_ms / 1000.0,
            duration_sec: dur_ms / 1000.0,
            text,
            translated: None,
        });
    }
    cues
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn extracts_video_ids_across_youtube_urls() {
        assert_eq!(
            extract_youtube_video_id("https://www.youtube.com/watch?v=dQw4w9WgXcQ"),
            Some("dQw4w9WgXcQ".to_string())
        );
        assert_eq!(
            extract_youtube_video_id("https://youtu.be/dQw4w9WgXcQ?t=42"),
            Some("dQw4w9WgXcQ".to_string())
        );
        assert_eq!(
            extract_youtube_video_id("https://www.youtube.com/live/dQw4w9WgXcQ"),
            Some("dQw4w9WgXcQ".to_string())
        );
    }

    #[test]
    fn parses_json3_cues() {
        let raw = r#"{"events":[{"tStartMs":1500,"dDurationMs":2000,"segs":[{"utf8":"みんな"},{"utf8":"こんにちは！"}]}]}"#;
        let cues = parse_json3_captions(raw);
        assert_eq!(cues.len(), 1);
        assert_eq!(cues[0].text, "みんなこんにちは！");
        assert!((cues[0].start_sec - 1.5).abs() < 0.001);
    }
}
