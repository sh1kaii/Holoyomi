use crate::learning::LexiconEntry;
use chrono::{Duration, Local, NaiveDate};
use rusqlite::{params, Connection};
use serde::{Deserialize, Serialize};
use std::path::Path;
use std::sync::Mutex;

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SavedWord {
    pub id: String,
    pub word: String,
    pub reading: String,
    pub romaji: String,
    pub meaning: String,
    pub category: String,
    pub note: String,
    pub personal_note: String,
    pub jlpt: String,
    pub example_sentence: String,
    pub source_url: String,
    pub timestamp_sec: Option<f64>,
    pub saved_at: i64,
    pub review_count: i64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct NewSavedWord {
    pub word: String,
    pub reading: String,
    pub romaji: String,
    pub meaning: String,
    pub category: String,
    #[serde(default)]
    pub note: String,
    #[serde(default)]
    pub personal_note: String,
    #[serde(default)]
    pub jlpt: String,
    #[serde(default)]
    pub example_sentence: String,
    #[serde(default)]
    pub source_url: String,
    #[serde(default)]
    pub timestamp_sec: Option<f64>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct VaultStats {
    pub total_words: i64,
    pub saved_today: i64,
    pub streak_days: i64,
    pub reviewed_total: i64,
}

pub struct Vault {
    conn: Mutex<Connection>,
}

impl Vault {
    pub fn open(db_path: &Path) -> Result<Self, String> {
        if let Some(parent) = db_path.parent() {
            std::fs::create_dir_all(parent)
                .map_err(|e| format!("Failed to create vault directory: {e}"))?;
        }
        let conn = Connection::open(db_path)
            .map_err(|e| format!("Failed to open SQLite vault: {e}"))?;
        let vault = Self {
            conn: Mutex::new(conn),
        };
        vault.init_schema()?;
        Ok(vault)
    }

    fn init_schema(&self) -> Result<(), String> {
        let conn = self.conn.lock().map_err(|_| "Vault lock poisoned".to_string())?;
        conn.execute_batch(
            r#"
            CREATE TABLE IF NOT EXISTS saved_words (
                id TEXT PRIMARY KEY,
                word TEXT NOT NULL,
                reading TEXT NOT NULL DEFAULT '',
                romaji TEXT NOT NULL DEFAULT '',
                meaning TEXT NOT NULL,
                category TEXT NOT NULL DEFAULT 'vocab',
                note TEXT NOT NULL DEFAULT '',
                personal_note TEXT NOT NULL DEFAULT '',
                jlpt TEXT NOT NULL DEFAULT '',
                example_sentence TEXT NOT NULL DEFAULT '',
                source_url TEXT NOT NULL DEFAULT '',
                timestamp_sec REAL,
                saved_at INTEGER NOT NULL,
                review_count INTEGER NOT NULL DEFAULT 0
            );
            CREATE TABLE IF NOT EXISTS study_days (
                day TEXT PRIMARY KEY,
                actions INTEGER NOT NULL DEFAULT 0
            );
            CREATE TABLE IF NOT EXISTS jisho_cache (
                query TEXT PRIMARY KEY,
                payload TEXT NOT NULL,
                cached_at INTEGER NOT NULL
            );
            CREATE TABLE IF NOT EXISTS known_words (
                word TEXT PRIMARY KEY,
                marked_at INTEGER NOT NULL
            );
            "#,
        )
        .map_err(|e| format!("Failed to initialize vault schema: {e}"))?;
        Ok(())
    }

    fn record_study_day_inner(conn: &Connection) -> Result<(), String> {
        let today = Local::now().format("%Y-%m-%d").to_string();
        conn.execute(
            "INSERT INTO study_days (day, actions) VALUES (?1, 1)
             ON CONFLICT(day) DO UPDATE SET actions = actions + 1",
            params![today],
        )
        .map_err(|e| format!("Failed to update study day: {e}"))?;
        Ok(())
    }

    pub fn list_words(&self) -> Result<Vec<SavedWord>, String> {
        let conn = self.conn.lock().map_err(|_| "Vault lock poisoned".to_string())?;
        let mut stmt = conn
            .prepare(
                "SELECT id, word, reading, romaji, meaning, category, note, personal_note,
                        jlpt, example_sentence, source_url, timestamp_sec, saved_at, review_count
                 FROM saved_words
                 ORDER BY saved_at DESC",
            )
            .map_err(|e| format!("Query failed: {e}"))?;

        let rows = stmt
            .query_map([], |row| {
                Ok(SavedWord {
                    id: row.get(0)?,
                    word: row.get(1)?,
                    reading: row.get(2)?,
                    romaji: row.get(3)?,
                    meaning: row.get(4)?,
                    category: row.get(5)?,
                    note: row.get(6)?,
                    personal_note: row.get(7)?,
                    jlpt: row.get(8)?,
                    example_sentence: row.get(9)?,
                    source_url: row.get(10)?,
                    timestamp_sec: row.get(11)?,
                    saved_at: row.get(12)?,
                    review_count: row.get(13)?,
                })
            })
            .map_err(|e| format!("Row read failed: {e}"))?;

        let mut list = Vec::new();
        for row in rows {
            list.push(row.map_err(|e| format!("Row decode failed: {e}"))?);
        }
        Ok(list)
    }

    pub fn save_word(&self, input: NewSavedWord) -> Result<Vec<SavedWord>, String> {
        let id = input.word.trim().to_string();
        if id.is_empty() {
            return Err("Word cannot be empty.".to_string());
        }
        let now_ms = Local::now().timestamp_millis();
        {
            let conn = self.conn.lock().map_err(|_| "Vault lock poisoned".to_string())?;
            conn.execute(
                "INSERT INTO saved_words (
                    id, word, reading, romaji, meaning, category, note, personal_note,
                    jlpt, example_sentence, source_url, timestamp_sec, saved_at, review_count
                ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, 0)
                ON CONFLICT(id) DO UPDATE SET
                    reading = excluded.reading,
                    romaji = excluded.romaji,
                    meaning = excluded.meaning,
                    category = excluded.category,
                    note = excluded.note,
                    jlpt = excluded.jlpt,
                    example_sentence = CASE WHEN excluded.example_sentence != '' THEN excluded.example_sentence ELSE saved_words.example_sentence END,
                    source_url = CASE WHEN excluded.source_url != '' THEN excluded.source_url ELSE saved_words.source_url END,
                    timestamp_sec = COALESCE(excluded.timestamp_sec, saved_words.timestamp_sec),
                    saved_at = excluded.saved_at",
                params![
                    id,
                    input.word.trim(),
                    input.reading.trim(),
                    input.romaji.trim(),
                    input.meaning.trim(),
                    input.category.trim(),
                    input.note.trim(),
                    input.personal_note.trim(),
                    input.jlpt.trim(),
                    input.example_sentence.trim(),
                    input.source_url.trim(),
                    input.timestamp_sec,
                    now_ms,
                ],
            )
            .map_err(|e| format!("Failed to save word: {e}"))?;
            Self::record_study_day_inner(&conn)?;
        }
        self.list_words()
    }

    pub fn update_personal_note(&self, id: &str, note: &str) -> Result<Vec<SavedWord>, String> {
        {
            let conn = self.conn.lock().map_err(|_| "Vault lock poisoned".to_string())?;
            conn.execute(
                "UPDATE saved_words SET personal_note = ?1 WHERE id = ?2",
                params![note.trim(), id.trim()],
            )
            .map_err(|e| format!("Failed to update note: {e}"))?;
        }
        self.list_words()
    }

    pub fn delete_word(&self, id: &str) -> Result<Vec<SavedWord>, String> {
        {
            let conn = self.conn.lock().map_err(|_| "Vault lock poisoned".to_string())?;
            conn.execute("DELETE FROM saved_words WHERE id = ?1", params![id.trim()])
                .map_err(|e| format!("Failed to delete word: {e}"))?;
        }
        self.list_words()
    }

    pub fn mark_reviewed(&self, id: &str) -> Result<VaultStats, String> {
        {
            let conn = self.conn.lock().map_err(|_| "Vault lock poisoned".to_string())?;
            conn.execute(
                "UPDATE saved_words SET review_count = review_count + 1 WHERE id = ?1",
                params![id.trim()],
            )
            .map_err(|e| format!("Failed to increment review count: {e}"))?;
            Self::record_study_day_inner(&conn)?;
        }
        self.stats()
    }

    pub fn stats(&self) -> Result<VaultStats, String> {
        let conn = self.conn.lock().map_err(|_| "Vault lock poisoned".to_string())?;
        let total_words: i64 = conn
            .query_row("SELECT COUNT(*) FROM saved_words", [], |r| r.get(0))
            .unwrap_or(0);
        let reviewed_total: i64 = conn
            .query_row(
                "SELECT COALESCE(SUM(review_count), 0) FROM saved_words",
                [],
                |r| r.get(0),
            )
            .unwrap_or(0);

        let start_of_day_ms = Local::now()
            .date_naive()
            .and_hms_opt(0, 0, 0)
            .and_then(|dt| dt.and_local_timezone(Local).single())
            .map(|dt| dt.timestamp_millis())
            .unwrap_or(0);

        let saved_today: i64 = conn
            .query_row(
                "SELECT COUNT(*) FROM saved_words WHERE saved_at >= ?1",
                params![start_of_day_ms],
                |r| r.get(0),
            )
            .unwrap_or(0);

        let mut stmt = conn
            .prepare("SELECT day FROM study_days ORDER BY day DESC")
            .map_err(|e| format!("Failed to query study days: {e}"))?;
        let days: Vec<String> = stmt
            .query_map([], |r| r.get(0))
            .map_err(|e| format!("Failed to map study days: {e}"))?
            .filter_map(Result::ok)
            .collect();

        let streak_days = compute_streak(&days, Local::now().date_naive());

        Ok(VaultStats {
            total_words,
            saved_today,
            streak_days,
            reviewed_total,
        })
    }

    pub fn export_anki_csv(&self) -> Result<String, String> {
        let words = self.list_words()?;
        let mut lines = Vec::with_capacity(words.len() + 1);
        lines.push("Word,Reading,Meaning,CategoryNote,PersonalNote,Example,SourceURL".to_string());
        for w in words {
            let reading = if w.romaji.is_empty() {
                w.reading
            } else {
                format!("{} ({})", w.reading, w.romaji)
            };
            let cat_note = [w.jlpt, w.category, w.note]
                .into_iter()
                .filter(|s| !s.is_empty())
                .collect::<Vec<_>>()
                .join(" · ");
            lines.push(
                [
                    escape_csv(&w.word),
                    escape_csv(&reading),
                    escape_csv(&w.meaning),
                    escape_csv(&cat_note),
                    escape_csv(&w.personal_note),
                    escape_csv(&w.example_sentence),
                    escape_csv(&w.source_url),
                ]
                .join(","),
            );
        }
        Ok(lines.join("\n"))
    }

    pub fn get_cached_lookup(&self, query: &str) -> Result<Option<LexiconEntry>, String> {
        let conn = self.conn.lock().map_err(|_| "Vault lock poisoned".to_string())?;
        let result = conn.query_row(
            "SELECT payload FROM jisho_cache WHERE query = ?1",
            params![query],
            |r| r.get::<_, String>(0),
        );
        match result {
            Ok(json) => Ok(serde_json::from_str(&json).ok()),
            Err(rusqlite::Error::QueryReturnedNoRows) => Ok(None),
            Err(e) => Err(format!("Cache read failed: {e}")),
        }
    }

    pub fn set_cached_lookup(&self, query: &str, entry: &LexiconEntry) -> Result<(), String> {
        let payload = serde_json::to_string(entry).map_err(|e| e.to_string())?;
        let now_ms = Local::now().timestamp_millis();
        let conn = self.conn.lock().map_err(|_| "Vault lock poisoned".to_string())?;
        conn.execute(
            "INSERT INTO jisho_cache (query, payload, cached_at) VALUES (?1, ?2, ?3)
             ON CONFLICT(query) DO UPDATE SET payload = excluded.payload, cached_at = excluded.cached_at",
            params![query, payload, now_ms],
        )
        .map_err(|e| format!("Cache write failed: {e}"))?;
        Ok(())
    }

    pub fn list_known_words(&self) -> Result<Vec<String>, String> {
        let conn = self.conn.lock().map_err(|_| "Vault lock poisoned".to_string())?;
        let mut stmt = conn
            .prepare("SELECT word FROM known_words ORDER BY marked_at DESC")
            .map_err(|e| format!("Failed to query known words: {e}"))?;
        let rows = stmt
            .query_map([], |row| row.get::<_, String>(0))
            .map_err(|e| format!("Failed to map known words: {e}"))?;
        let mut words = Vec::new();
        for row in rows {
            words.push(row.map_err(|e| format!("Failed to decode known word: {e}"))?);
        }
        Ok(words)
    }

    pub fn mark_known(&self, word: &str) -> Result<Vec<String>, String> {
        let key = word.trim();
        if key.is_empty() {
            return self.list_known_words();
        }
        let now_ms = Local::now().timestamp_millis();
        {
            let conn = self.conn.lock().map_err(|_| "Vault lock poisoned".to_string())?;
            conn.execute(
                "INSERT INTO known_words (word, marked_at) VALUES (?1, ?2)
                 ON CONFLICT(word) DO UPDATE SET marked_at = excluded.marked_at",
                params![key, now_ms],
            )
            .map_err(|e| format!("Failed to mark word known: {e}"))?;
            Self::record_study_day_inner(&conn)?;
        }
        self.list_known_words()
    }

    pub fn unmark_known(&self, word: &str) -> Result<Vec<String>, String> {
        {
            let conn = self.conn.lock().map_err(|_| "Vault lock poisoned".to_string())?;
            conn.execute("DELETE FROM known_words WHERE word = ?1", params![word.trim()])
                .map_err(|e| format!("Failed to unmark known word: {e}"))?;
        }
        self.list_known_words()
    }
}

fn escape_csv(val: &str) -> String {
    let clean = val.replace(['\r', '\n'], " ");
    if clean.contains(',') || clean.contains('"') {
        format!("\"{}\"", clean.replace('"', "\"\""))
    } else {
        clean
    }
}

fn compute_streak(desc_days: &[String], today: NaiveDate) -> i64 {
    let mut streak = 0i64;
    let mut expected = today;
    for day_str in desc_days {
        let Ok(parsed) = NaiveDate::parse_from_str(day_str, "%Y-%m-%d") else {
            continue;
        };
        if parsed == expected {
            streak += 1;
            expected -= Duration::days(1);
        } else if streak == 0 && parsed == today - Duration::days(1) {
            streak += 1;
            expected = parsed - Duration::days(1);
        } else if parsed < expected {
            break;
        }
    }
    streak
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn computes_daily_streak_correctly() {
        let today = NaiveDate::from_ymd_opt(2026, 12, 27).unwrap();
        let days = vec![
            "2026-12-27".to_string(),
            "2026-12-26".to_string(),
            "2026-12-25".to_string(),
            "2026-12-20".to_string(),
        ];
        assert_eq!(compute_streak(&days, today), 3);
    }

    #[test]
    fn escapes_csv_cells() {
        assert_eq!(escape_csv("simple"), "simple");
        assert_eq!(escape_csv("a, \"b\""), "\"a, \"\"b\"\"\"");
    }
}
