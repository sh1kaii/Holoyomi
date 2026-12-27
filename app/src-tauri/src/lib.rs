pub mod audio;
pub mod learning;
pub mod models;
pub mod state;
pub mod stt;
pub mod translate;
pub mod vault;

use crate::audio::{AudioCaptureStatus, LoopbackAudioEngine, ReplayClipResult};
use crate::learning::{lookup_word_with_fallback, Lexicon, LexiconEntry};
use crate::models::{ModelManager, WhisperModelSpec};
use crate::state::{AppSettings, AppState, Direction, SubtitleEvent, UiMode};
use crate::stt::{fetch_youtube_archive_captions, ArchiveTranscript};
use crate::translate::translate_text;
use crate::vault::{NewSavedWord, SavedWord, Vault, VaultStats};
use std::sync::Arc;
use tauri::{AppHandle, Emitter, Manager, State};
use tauri_plugin_global_shortcut::{Code, GlobalShortcutExt, Modifiers, Shortcut, ShortcutState};
use tokio::sync::RwLock;

#[tauri::command]
async fn get_settings(state: State<'_, AppState>) -> Result<AppSettings, String> {
    Ok(state.settings.read().await.clone())
}

#[tauri::command]
async fn update_settings(
    app: AppHandle,
    state: State<'_, AppState>,
    settings: AppSettings,
) -> Result<AppSettings, String> {
    {
        let mut guard = state.settings.write().await;
        *guard = settings.clone();
    }
    let _ = app.emit("holoyomi://settings-changed", &settings);
    Ok(settings)
}

#[tauri::command]
async fn toggle_mode(app: AppHandle, state: State<'_, AppState>) -> Result<AppSettings, String> {
    let next = {
        let mut guard = state.settings.write().await;
        guard.mode = match guard.mode {
            UiMode::Translate => UiMode::Learn,
            UiMode::Learn => UiMode::Translate,
        };
        guard.clone()
    };
    let _ = app.emit("holoyomi://settings-changed", &next);
    Ok(next)
}

#[tauri::command]
async fn set_click_through(
    app: AppHandle,
    state: State<'_, AppState>,
    enabled: bool,
) -> Result<bool, String> {
    if let Some(win) = app.get_webview_window("overlay") {
        win.set_ignore_cursor_events(enabled)
            .map_err(|e| e.to_string())?;
    }
    let next = {
        let mut guard = state.settings.write().await;
        guard.click_through = enabled;
        guard.clone()
    };
    let _ = app.emit("holoyomi://settings-changed", &next);
    Ok(enabled)
}

#[tauri::command]
async fn show_companion_window(app: AppHandle) -> Result<(), String> {
    if let Some(win) = app.get_webview_window("companion") {
        win.show().map_err(|e| e.to_string())?;
        win.set_focus().map_err(|e| e.to_string())?;
    }
    Ok(())
}

#[tauri::command]
async fn publish_subtitle(
    app: AppHandle,
    state: State<'_, AppState>,
    subtitle: SubtitleEvent,
) -> Result<(), String> {
    {
        let mut guard = state.latest_subtitle.write().await;
        *guard = Some(subtitle.clone());
    }
    let _ = app.emit("holoyomi://subtitle", &subtitle);
    Ok(())
}

#[tauri::command]
async fn get_latest_subtitle(state: State<'_, AppState>) -> Result<Option<SubtitleEvent>, String> {
    Ok(state.latest_subtitle.read().await.clone())
}

#[tauri::command]
async fn get_lexicon(state: State<'_, AppState>) -> Result<Vec<LexiconEntry>, String> {
    Ok(state.lexicon.all_entries().to_vec())
}

#[tauri::command]
async fn lookup_word(
    state: State<'_, AppState>,
    word: String,
) -> Result<Option<LexiconEntry>, String> {
    lookup_word_with_fallback(&word, &state.lexicon, &state.vault, &state.http).await
}

#[tauri::command]
async fn translate(
    state: State<'_, AppState>,
    text: String,
    direction: Option<Direction>,
) -> Result<String, String> {
    let settings = state.settings.read().await.clone();
    translate_text(&state.http, &text, &settings, direction).await
}

#[tauri::command]
async fn fetch_archive_captions(
    state: State<'_, AppState>,
    url: String,
    prefer_lang: Option<String>,
) -> Result<ArchiveTranscript, String> {
    let lang = prefer_lang.unwrap_or_else(|| "ja".to_string());
    fetch_youtube_archive_captions(&state.http, &url, &lang).await
}

#[tauri::command]
async fn vault_list_words(state: State<'_, AppState>) -> Result<Vec<SavedWord>, String> {
    let vault = state.vault.clone();
    tokio::task::spawn_blocking(move || vault.list_words())
        .await
        .map_err(|e| e.to_string())?
}

#[tauri::command]
async fn vault_save_word(
    app: AppHandle,
    state: State<'_, AppState>,
    word: NewSavedWord,
) -> Result<Vec<SavedWord>, String> {
    let vault = state.vault.clone();
    let list = tokio::task::spawn_blocking(move || vault.save_word(word))
        .await
        .map_err(|e| e.to_string())??;
    let _ = app.emit("holoyomi://vault-updated", &list);
    Ok(list)
}

#[tauri::command]
async fn vault_update_note(
    app: AppHandle,
    state: State<'_, AppState>,
    id: String,
    note: String,
) -> Result<Vec<SavedWord>, String> {
    let vault = state.vault.clone();
    let list = tokio::task::spawn_blocking(move || vault.update_personal_note(&id, &note))
        .await
        .map_err(|e| e.to_string())??;
    let _ = app.emit("holoyomi://vault-updated", &list);
    Ok(list)
}

#[tauri::command]
async fn vault_delete_word(
    app: AppHandle,
    state: State<'_, AppState>,
    id: String,
) -> Result<Vec<SavedWord>, String> {
    let vault = state.vault.clone();
    let list = tokio::task::spawn_blocking(move || vault.delete_word(&id))
        .await
        .map_err(|e| e.to_string())??;
    let _ = app.emit("holoyomi://vault-updated", &list);
    Ok(list)
}

#[tauri::command]
async fn vault_mark_reviewed(state: State<'_, AppState>, id: String) -> Result<VaultStats, String> {
    let vault = state.vault.clone();
    tokio::task::spawn_blocking(move || vault.mark_reviewed(&id))
        .await
        .map_err(|e| e.to_string())?
}

#[tauri::command]
async fn vault_stats(state: State<'_, AppState>) -> Result<VaultStats, String> {
    let vault = state.vault.clone();
    tokio::task::spawn_blocking(move || vault.stats())
        .await
        .map_err(|e| e.to_string())?
}

#[tauri::command]
async fn vault_export_anki_csv(state: State<'_, AppState>) -> Result<String, String> {
    let vault = state.vault.clone();
    tokio::task::spawn_blocking(move || vault.export_anki_csv())
        .await
        .map_err(|e| e.to_string())?
}

#[tauri::command]
async fn vault_list_known_words(state: State<'_, AppState>) -> Result<Vec<String>, String> {
    let vault = state.vault.clone();
    tokio::task::spawn_blocking(move || vault.list_known_words())
        .await
        .map_err(|e| e.to_string())?
}

#[tauri::command]
async fn vault_mark_known(
    app: AppHandle,
    state: State<'_, AppState>,
    word: String,
) -> Result<Vec<String>, String> {
    let vault = state.vault.clone();
    let list = tokio::task::spawn_blocking(move || vault.mark_known(&word))
        .await
        .map_err(|e| e.to_string())??;
    let _ = app.emit("holoyomi://known-updated", &list);
    Ok(list)
}

#[tauri::command]
async fn vault_unmark_known(
    app: AppHandle,
    state: State<'_, AppState>,
    word: String,
) -> Result<Vec<String>, String> {
    let vault = state.vault.clone();
    let list = tokio::task::spawn_blocking(move || vault.unmark_known(&word))
        .await
        .map_err(|e| e.to_string())??;
    let _ = app.emit("holoyomi://known-updated", &list);
    Ok(list)
}

#[tauri::command]
async fn audio_replay_last_seconds(
    state: State<'_, AppState>,
    seconds: Option<f32>,
    playback_rate: Option<f32>,
) -> Result<ReplayClipResult, String> {
    let secs = seconds.unwrap_or(5.0);
    let rate = playback_rate.unwrap_or(1.0);
    Ok(state
        .audio_engine
        .lock()
        .await
        .replay_last_seconds(secs, rate))
}

#[tauri::command]
async fn audio_status(state: State<'_, AppState>) -> Result<AudioCaptureStatus, String> {
    Ok(state.audio_engine.lock().await.status())
}

#[tauri::command]
async fn audio_start(state: State<'_, AppState>) -> Result<AudioCaptureStatus, String> {
    state.audio_engine.lock().await.start()
}

#[tauri::command]
async fn audio_stop(state: State<'_, AppState>) -> Result<AudioCaptureStatus, String> {
    Ok(state.audio_engine.lock().await.stop())
}

#[tauri::command]
async fn list_whisper_models(state: State<'_, AppState>) -> Result<Vec<WhisperModelSpec>, String> {
    Ok(state.model_manager.catalog())
}

#[tauri::command]
async fn download_whisper_model(
    app: AppHandle,
    state: State<'_, AppState>,
    model_id: String,
) -> Result<String, String> {
    let path = state
        .model_manager
        .download_model(app, &state.http, &model_id)
        .await?;
    Ok(path.to_string_lossy().to_string())
}

#[tauri::command]
async fn cancel_whisper_download(state: State<'_, AppState>) -> Result<(), String> {
    state.model_manager.cancel_download();
    Ok(())
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let toggle_mode_shortcut =
        Shortcut::new(Some(Modifiers::ALT | Modifiers::SHIFT), Code::KeyM);

    tauri::Builder::default()
        .plugin(tauri_plugin_opener::init())
        .plugin(
            tauri_plugin_global_shortcut::Builder::new()
                .with_handler(move |app, shortcut, event| {
                    if shortcut == &toggle_mode_shortcut && event.state() == ShortcutState::Pressed {
                        let app_handle = app.clone();
                        tauri::async_runtime::spawn(async move {
                            let state = app_handle.state::<AppState>();
                            let next = {
                                let mut guard = state.settings.write().await;
                                guard.mode = match guard.mode {
                                    UiMode::Translate => UiMode::Learn,
                                    UiMode::Learn => UiMode::Translate,
                                };
                                guard.clone()
                            };
                            let _ = app_handle.emit("holoyomi://settings-changed", &next);
                        });
                    }
                })
                .build(),
        )
        .setup(move |app| {
            let data_dir = app
                .path()
                .app_data_dir()
                .unwrap_or_else(|_| std::env::temp_dir().join("holoyomi"));
            let vault_path = data_dir.join("holoyomi_vault.db");
            let models_dir = data_dir.join("models");

            let vault = Arc::new(Vault::open(&vault_path).expect("failed to open Study Vault DB"));
            let lexicon = Arc::new(Lexicon::load_embedded());
            let http = reqwest::Client::builder()
                .timeout(std::time::Duration::from_secs(15))
                .build()
                .expect("failed to create HTTP client");

            app.manage(AppState {
                settings: Arc::new(RwLock::new(AppSettings::default())),
                latest_subtitle: Arc::new(RwLock::new(None)),
                http,
                vault,
                lexicon,
                audio_engine: Arc::new(tokio::sync::Mutex::new(LoopbackAudioEngine::new())),
                model_manager: Arc::new(ModelManager::new(models_dir)),
            });

            let _ = app.global_shortcut().register(toggle_mode_shortcut);
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            get_settings,
            update_settings,
            toggle_mode,
            set_click_through,
            show_companion_window,
            publish_subtitle,
            get_latest_subtitle,
            get_lexicon,
            lookup_word,
            translate,
            fetch_archive_captions,
            vault_list_words,
            vault_save_word,
            vault_update_note,
            vault_delete_word,
            vault_mark_reviewed,
            vault_stats,
            vault_export_anki_csv,
            vault_list_known_words,
            vault_mark_known,
            vault_unmark_known,
            audio_status,
            audio_start,
            audio_stop,
            audio_replay_last_seconds,
            list_whisper_models,
            download_whisper_model,
            cancel_whisper_download,
        ])
        .run(tauri::generate_context!())
        .expect("error while running Holoyomi Desktop");
}
