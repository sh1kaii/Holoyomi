use crate::vault::Vault;
use serde::{Deserialize, Serialize};
use std::collections::HashMap;

const EMBEDDED_DICT_JSON: &str = include_str!("../assets/vtuber_dictionary.json");

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LexiconEntry {
    pub surface: String,
    pub reading: String,
    pub romaji: String,
    pub meaning: String,
    pub category: String,
    #[serde(default)]
    pub note: Option<String>,
    #[serde(default)]
    pub jlpt: Option<String>,
    #[serde(default)]
    pub aliases: Option<Vec<String>>,
}

pub struct Lexicon {
    entries: Vec<LexiconEntry>,
    lookup: HashMap<String, LexiconEntry>,
}

impl Lexicon {
    pub fn load_embedded() -> Self {
        let entries: Vec<LexiconEntry> =
            serde_json::from_str(EMBEDDED_DICT_JSON).unwrap_or_default();
        let mut lookup = HashMap::new();
        for entry in &entries {
            lookup.insert(entry.surface.clone(), entry.clone());
            if let Some(aliases) = &entry.aliases {
                for alias in aliases {
                    lookup.insert(alias.clone(), entry.clone());
                }
            }
        }
        Self { entries, lookup }
    }

    pub fn all_entries(&self) -> &[LexiconEntry] {
        &self.entries
    }

    pub fn lookup_local(&self, word: &str) -> Option<LexiconEntry> {
        self.lookup.get(word.trim()).cloned()
    }
}

#[derive(Debug, Deserialize)]
struct JishoResponse {
    data: Vec<JishoDatum>,
}

#[derive(Debug, Deserialize)]
struct JishoDatum {
    #[serde(default)]
    jlpt: Vec<String>,
    #[serde(default)]
    japanese: Vec<JishoJapanese>,
    #[serde(default)]
    senses: Vec<JishoSense>,
}

#[derive(Debug, Deserialize)]
struct JishoJapanese {
    #[serde(default)]
    word: Option<String>,
    #[serde(default)]
    reading: Option<String>,
}

#[derive(Debug, Deserialize)]
struct JishoSense {
    #[serde(default)]
    english_definitions: Vec<String>,
    #[serde(default)]
    parts_of_speech: Vec<String>,
}

/// Looks up a word in the offline VTuber lexicon first, then checks SQLite cache,
/// then queries Jisho.org asynchronously via reqwest (no WebView CORS issues!).
pub async fn lookup_word_with_fallback(
    word: &str,
    lexicon: &Lexicon,
    vault: &Vault,
    http: &reqwest::Client,
) -> Result<Option<LexiconEntry>, String> {
    let key = word.trim();
    if key.is_empty() {
        return Ok(None);
    }

    if let Some(local) = lexicon.lookup_local(key) {
        return Ok(Some(local));
    }

    if let Ok(Some(cached)) = vault.get_cached_lookup(key) {
        return Ok(Some(cached));
    }

    let url = format!(
        "https://jisho.org/api/v1/search/words?keyword={}",
        urlencoding::encode(key)
    );
    let resp = http
        .get(url)
        .header("User-Agent", "HoloyomiDesktop/0.3")
        .send()
        .await
        .map_err(|e| format!("Jisho request failed: {e}"))?;

    if !resp.status().is_success() {
        return Ok(None);
    }

    let parsed: JishoResponse = resp
        .json()
        .await
        .map_err(|e| format!("Invalid Jisho response: {e}"))?;

    let Some(top) = parsed.data.first() else {
        return Ok(None);
    };

    let jp = top.japanese.first();
    let sense = top.senses.first();
    let meaning = sense
        .map(|s| {
            s.english_definitions
                .iter()
                .take(4)
                .cloned()
                .collect::<Vec<_>>()
                .join(", ")
        })
        .unwrap_or_default();

    if meaning.is_empty() {
        return Ok(None);
    }

    let jlpt = top
        .jlpt
        .first()
        .map(|j| j.replace("jlpt-", "").to_uppercase());
    let note = sense
        .map(|s| {
            let pos = s
                .parts_of_speech
                .iter()
                .take(2)
                .cloned()
                .collect::<Vec<_>>()
                .join(", ");
            if pos.is_empty() {
                String::new()
            } else {
                format!("Part of speech: {pos}")
            }
        })
        .filter(|s| !s.is_empty());

    let entry = LexiconEntry {
        surface: jp.and_then(|j| j.word.clone()).unwrap_or_else(|| key.to_string()),
        reading: jp.and_then(|j| j.reading.clone()).unwrap_or_default(),
        romaji: String::new(),
        meaning,
        category: "vocab".to_string(),
        note,
        jlpt,
        aliases: None,
    };

    let _ = vault.set_cached_lookup(key, &entry);
    Ok(Some(entry))
}
