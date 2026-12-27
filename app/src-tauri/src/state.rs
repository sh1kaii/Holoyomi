use serde::{Deserialize, Serialize};
use std::sync::Arc;
use tokio::sync::RwLock;

#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "lowercase")]
pub enum UiMode {
    Translate,
    Learn,
}

impl Default for UiMode {
    fn default() -> Self {
        Self::Learn
    }
}

#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq, Eq)]
pub enum Direction {
    #[serde(rename = "ja-en")]
    JaEn,
    #[serde(rename = "en-ja")]
    EnJa,
}

impl Default for Direction {
    fn default() -> Self {
        Self::JaEn
    }
}

#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "lowercase")]
pub enum TranslatorProvider {
    Free,
    Deepl,
    Gemini,
    Openai,
}

impl Default for TranslatorProvider {
    fn default() -> Self {
        Self::Free
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AppSettings {
    pub mode: UiMode,
    pub direction: Direction,
    pub show_furigana: bool,
    pub hide_furigana_for_known: bool,
    pub auto_pause_on_inspect: bool,
    pub click_through: bool,
    pub font_size: u32,
    pub bg_opacity: f32,
    pub replay_speed: f32,
    pub translator_provider: TranslatorProvider,
    pub deepl_api_key: String,
    pub gemini_api_key: String,
    pub gemini_model: String,
    pub openai_api_key: String,
    pub openai_base_url: String,
    pub openai_model: String,
    pub vtuber_glossary_hint: String,
}

impl Default for AppSettings {
    fn default() -> Self {
        Self {
            mode: UiMode::Learn,
            direction: Direction::JaEn,
            show_furigana: true,
            hide_furigana_for_known: true,
            auto_pause_on_inspect: true,
            click_through: false,
            font_size: 22,
            bg_opacity: 0.55,
            replay_speed: 1.0,
            translator_provider: TranslatorProvider::Free,
            deepl_api_key: String::new(),
            gemini_api_key: String::new(),
            gemini_model: "gemini-2.5-flash".to_string(),
            openai_api_key: String::new(),
            openai_base_url: "https://api.openai.com/v1".to_string(),
            openai_model: "gpt-4o-mini".to_string(),
            vtuber_glossary_hint:
                "Preserve VTuber names, casual stream tone, slang, and Japanese honorifics naturally."
                    .to_string(),
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SubtitleEvent {
    pub seq: u64,
    pub original: String,
    pub translated: String,
    pub direction: Direction,
    pub source_url: Option<String>,
    pub timestamp_sec: Option<f64>,
}

pub struct AppState {
    pub settings: Arc<RwLock<AppSettings>>,
    pub latest_subtitle: Arc<RwLock<Option<SubtitleEvent>>>,
    pub http: reqwest::Client,
    pub vault: Arc<crate::vault::Vault>,
    pub lexicon: Arc<crate::learning::Lexicon>,
    pub audio_engine: Arc<tokio::sync::Mutex<crate::audio::LoopbackAudioEngine>>,
    pub model_manager: Arc<crate::models::ModelManager>,
}
