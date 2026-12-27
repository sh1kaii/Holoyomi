use futures_util::StreamExt;
use serde::{Deserialize, Serialize};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Arc;
use tauri::{AppHandle, Emitter};
use tokio::io::AsyncWriteExt;

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct WhisperModelSpec {
    pub id: String,
    pub label: String,
    pub size_mb: u64,
    pub url: String,
    pub filename: String,
    pub downloaded: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ModelDownloadProgress {
    pub model_id: String,
    pub downloaded_bytes: u64,
    pub total_bytes: Option<u64>,
    pub percent: Option<f32>,
    pub status: String, // "downloading" | "done" | "paused" | "error"
    pub message: Option<String>,
}

pub struct ModelManager {
    models_dir: PathBuf,
    cancel_flag: Arc<AtomicBool>,
}

impl ModelManager {
    pub fn new(models_dir: PathBuf) -> Self {
        Self {
            models_dir,
            cancel_flag: Arc::new(AtomicBool::new(false)),
        }
    }

    pub fn catalog(&self) -> Vec<WhisperModelSpec> {
        let defs = [
            (
                "tiny",
                "Whisper Tiny (Fastest — low RAM)",
                75u64,
                "ggml-tiny.bin",
                "https://huggingface.co/ggerganov/whisper.cpp/resolve/main/ggml-tiny.bin",
            ),
            (
                "base",
                "Whisper Base (Balanced — recommended)",
                142u64,
                "ggml-base.bin",
                "https://huggingface.co/ggerganov/whisper.cpp/resolve/main/ggml-base.bin",
            ),
            (
                "small",
                "Whisper Small (Higher JP accuracy)",
                466u64,
                "ggml-small.bin",
                "https://huggingface.co/ggerganov/whisper.cpp/resolve/main/ggml-small.bin",
            ),
        ];

        defs.into_iter()
            .map(|(id, label, size_mb, filename, url)| WhisperModelSpec {
                id: id.to_string(),
                label: label.to_string(),
                size_mb,
                url: url.to_string(),
                filename: filename.to_string(),
                downloaded: self.models_dir.join(filename).exists(),
            })
            .collect()
    }

    pub fn cancel_download(&self) {
        self.cancel_flag.store(true, Ordering::SeqCst);
    }

    /// Downloads a GGML model lazily to `<filename>.download` with Range resume support,
    /// emitting `holoyomi://model-progress` events and atomically renaming on completion.
    pub async fn download_model(
        &self,
        app: AppHandle,
        http: &reqwest::Client,
        model_id: &str,
    ) -> Result<PathBuf, String> {
        let spec = self
            .catalog()
            .into_iter()
            .find(|m| m.id == model_id)
            .ok_or_else(|| format!("Unknown model id: {model_id}"))?;

        std::fs::create_dir_all(&self.models_dir)
            .map_err(|e| format!("Failed to create models folder: {e}"))?;

        let final_path = self.models_dir.join(&spec.filename);
        if final_path.exists() {
            let _ = app.emit(
                "holoyomi://model-progress",
                ModelDownloadProgress {
                    model_id: spec.id,
                    downloaded_bytes: spec.size_mb * 1024 * 1024,
                    total_bytes: Some(spec.size_mb * 1024 * 1024),
                    percent: Some(100.0),
                    status: "done".to_string(),
                    message: Some("Model already downloaded.".to_string()),
                },
            );
            return Ok(final_path);
        }

        let temp_path = self.models_dir.join(format!("{}.download", spec.filename));
        let existing_bytes = existing_size(&temp_path);

        self.cancel_flag.store(false, Ordering::SeqCst);

        let mut req = http.get(&spec.url);
        if existing_bytes > 0 {
            req = req.header("Range", format!("bytes={existing_bytes}-"));
        }

        let resp = req
            .send()
            .await
            .map_err(|e| format!("Model download failed: {e}"))?;

        if !resp.status().is_success() && resp.status() != reqwest::StatusCode::PARTIAL_CONTENT {
            return Err(format!("Server returned HTTP {} for model download.", resp.status()));
        }

        let resumed = resp.status() == reqwest::StatusCode::PARTIAL_CONTENT;
        let total_bytes = resp.content_length().map(|len| {
            if resumed {
                existing_bytes + len
            } else {
                len
            }
        });

        let mut file = tokio::fs::OpenOptions::new()
            .create(true)
            .write(true)
            .append(resumed)
            .truncate(!resumed)
            .open(&temp_path)
            .await
            .map_err(|e| format!("Failed to open temp file: {e}"))?;

        let mut downloaded = if resumed { existing_bytes } else { 0 };
        let mut stream = resp.bytes_stream();
        let mut last_emit = std::time::Instant::now();

        while let Some(chunk_res) = stream.next().await {
            if self.cancel_flag.load(Ordering::SeqCst) {
                let _ = file.flush().await;
                let _ = app.emit(
                    "holoyomi://model-progress",
                    ModelDownloadProgress {
                        model_id: spec.id,
                        downloaded_bytes: downloaded,
                        total_bytes,
                        percent: total_bytes.map(|t| (downloaded as f32 / t as f32) * 100.0),
                        status: "paused".to_string(),
                        message: Some("Download paused — click Download again to resume.".to_string()),
                    },
                );
                return Err("Download paused by user.".to_string());
            }

            let chunk = chunk_res.map_err(|e| format!("Stream read error: {e}"))?;
            file.write_all(&chunk)
                .await
                .map_err(|e| format!("Disk write error: {e}"))?;
            downloaded += chunk.len() as u64;

            if last_emit.elapsed().as_millis() >= 150 {
                last_emit = std::time::Instant::now();
                let _ = app.emit(
                    "holoyomi://model-progress",
                    ModelDownloadProgress {
                        model_id: spec.id.clone(),
                        downloaded_bytes: downloaded,
                        total_bytes,
                        percent: total_bytes.map(|t| (downloaded as f32 / t as f32) * 100.0),
                        status: "downloading".to_string(),
                        message: None,
                    },
                );
            }
        }

        file.flush().await.map_err(|e| format!("Flush error: {e}"))?;
        drop(file);

        tokio::fs::rename(&temp_path, &final_path)
            .await
            .map_err(|e| format!("Failed to finalize model file: {e}"))?;

        let _ = app.emit(
            "holoyomi://model-progress",
            ModelDownloadProgress {
                model_id: spec.id,
                downloaded_bytes: downloaded,
                total_bytes: Some(downloaded),
                percent: Some(100.0),
                status: "done".to_string(),
                message: Some("Model ready for offline transcription.".to_string()),
            },
        );

        Ok(final_path)
    }
}

fn existing_size(path: &Path) -> u64 {
    std::fs::metadata(path).map(|m| m.len()).unwrap_or(0)
}
