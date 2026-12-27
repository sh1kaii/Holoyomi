use crate::state::{AppSettings, Direction, TranslatorProvider};
use serde_json::{json, Value};

pub async fn translate_text(
    http: &reqwest::Client,
    text: &str,
    settings: &AppSettings,
    override_direction: Option<Direction>,
) -> Result<String, String> {
    let trimmed = text.trim();
    if trimmed.is_empty() {
        return Ok(String::new());
    }
    let direction = override_direction.unwrap_or(settings.direction);

    match settings.translator_provider {
        TranslatorProvider::Free => translate_free_google(http, trimmed, direction).await,
        TranslatorProvider::Deepl => {
            translate_deepl(http, trimmed, direction, &settings.deepl_api_key).await
        }
        TranslatorProvider::Gemini => {
            translate_gemini(
                http,
                trimmed,
                direction,
                &settings.gemini_api_key,
                &settings.gemini_model,
                &settings.vtuber_glossary_hint,
            )
            .await
        }
        TranslatorProvider::Openai => {
            translate_openai(
                http,
                trimmed,
                direction,
                &settings.openai_api_key,
                &settings.openai_base_url,
                &settings.openai_model,
                &settings.vtuber_glossary_hint,
            )
            .await
        }
    }
}

fn direction_codes(direction: Direction) -> (&'static str, &'static str, &'static str, &'static str) {
    match direction {
        Direction::JaEn => ("ja", "en", "JA", "EN-US"),
        Direction::EnJa => ("en", "ja", "EN", "JA"),
    }
}

async fn translate_free_google(
    http: &reqwest::Client,
    text: &str,
    direction: Direction,
) -> Result<String, String> {
    let (sl, tl, _, _) = direction_codes(direction);
    let url = format!(
        "https://translate.googleapis.com/translate_a/single?client=gtx&sl={sl}&tl={tl}&dt=t&q={}",
        urlencoding::encode(text)
    );
    let resp = http
        .get(url)
        .header("User-Agent", "HoloyomiDesktop/0.3")
        .send()
        .await
        .map_err(|e| format!("Free translation failed: {e}"))?;

    if !resp.status().is_success() {
        return Err(format!("Free translator returned HTTP {}.", resp.status()));
    }

    let data: Value = resp
        .json()
        .await
        .map_err(|e| format!("Invalid translation payload: {e}"))?;

    let mut out = String::new();
    if let Some(segments) = data.get(0).and_then(|v| v.as_array()) {
        for seg in segments {
            if let Some(part) = seg.get(0).and_then(|v| v.as_str()) {
                out.push_str(part);
            }
        }
    }
    let final_text = out.trim().to_string();
    if final_text.is_empty() {
        return Err("Free translator returned an empty result.".to_string());
    }
    Ok(final_text)
}

async fn translate_deepl(
    http: &reqwest::Client,
    text: &str,
    direction: Direction,
    api_key: &str,
) -> Result<String, String> {
    let key = api_key.trim();
    if key.is_empty() {
        return Err("DeepL API key is empty.".to_string());
    }
    let (_, _, src, dst) = direction_codes(direction);
    let endpoint = if key.ends_with(":fx") {
        "https://api-free.deepl.com/v2/translate"
    } else {
        "https://api.deepl.com/v2/translate"
    };

    let resp = http
        .post(endpoint)
        .header("Authorization", format!("DeepL-Auth-Key {key}"))
        .json(&json!({
            "text": [text],
            "source_lang": src,
            "target_lang": dst,
        }))
        .send()
        .await
        .map_err(|e| format!("DeepL request failed: {e}"))?;

    if !resp.status().is_success() {
        return Err(format!("DeepL HTTP {}.", resp.status()));
    }
    let data: Value = resp
        .json()
        .await
        .map_err(|e| format!("DeepL JSON parse error: {e}"))?;

    data.pointer("/translations/0/text")
        .and_then(|v| v.as_str())
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty())
        .ok_or_else(|| "DeepL returned empty translation.".to_string())
}

fn system_prompt(direction: Direction, hint: &str) -> String {
    let (src_name, dst_name) = match direction {
        Direction::JaEn => ("Japanese", "English"),
        Direction::EnJa => ("English", "Japanese"),
    };
    let extra = if hint.trim().is_empty() {
        String::new()
    } else {
        format!(" Context: {}", hint.trim())
    };
    format!(
        "Translate live VTuber stream speech from {src_name} to natural {dst_name}. Output ONLY the translation with no quotes, notes, or romaji.{extra}"
    )
}

async fn translate_gemini(
    http: &reqwest::Client,
    text: &str,
    direction: Direction,
    api_key: &str,
    model: &str,
    hint: &str,
) -> Result<String, String> {
    let key = api_key.trim();
    if key.is_empty() {
        return Err("Gemini API key is empty.".to_string());
    }
    let model_id = if model.trim().is_empty() {
        "gemini-2.5-flash"
    } else {
        model.trim()
    };
    let url = format!(
        "https://generativelanguage.googleapis.com/v1beta/models/{}:generateContent",
        urlencoding::encode(model_id)
    );
    let resp = http
        .post(url)
        .header("x-goog-api-key", key)
        .json(&json!({
            "system_instruction": { "parts": [{ "text": system_prompt(direction, hint) }] },
            "contents": [{ "role": "user", "parts": [{ "text": text }] }],
            "generationConfig": { "temperature": 0.2, "maxOutputTokens": 256 }
        }))
        .send()
        .await
        .map_err(|e| format!("Gemini request failed: {e}"))?;

    if !resp.status().is_success() {
        return Err(format!("Gemini HTTP {}.", resp.status()));
    }
    let data: Value = resp
        .json()
        .await
        .map_err(|e| format!("Gemini JSON parse error: {e}"))?;

    data.pointer("/candidates/0/content/parts/0/text")
        .and_then(|v| v.as_str())
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty())
        .ok_or_else(|| "Gemini returned empty translation.".to_string())
}

async fn translate_openai(
    http: &reqwest::Client,
    text: &str,
    direction: Direction,
    api_key: &str,
    base_url: &str,
    model: &str,
    hint: &str,
) -> Result<String, String> {
    let key = api_key.trim();
    if key.is_empty() {
        return Err("OpenAI-compatible API key is empty.".to_string());
    }
    let trimmed_base = base_url.trim().trim_end_matches('/');
    let base = if trimmed_base.is_empty() {
        "https://api.openai.com/v1"
    } else {
        trimmed_base
    };
    let endpoint = if base.ends_with("/chat/completions") {
        base.to_string()
    } else {
        format!("{base}/chat/completions")
    };
    let model_id = if model.trim().is_empty() {
        "gpt-4o-mini"
    } else {
        model.trim()
    };

    let resp = http
        .post(endpoint)
        .bearer_auth(key)
        .json(&json!({
            "model": model_id,
            "temperature": 0.2,
            "max_tokens": 256,
            "messages": [
                { "role": "system", "content": system_prompt(direction, hint) },
                { "role": "user", "content": text }
            ]
        }))
        .send()
        .await
        .map_err(|e| format!("OpenAI request failed: {e}"))?;

    if !resp.status().is_success() {
        return Err(format!("OpenAI translator HTTP {}.", resp.status()));
    }
    let data: Value = resp
        .json()
        .await
        .map_err(|e| format!("OpenAI JSON parse error: {e}"))?;

    data.pointer("/choices/0/message/content")
        .and_then(|v| v.as_str())
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty())
        .ok_or_else(|| "OpenAI translator returned empty translation.".to_string())
}
