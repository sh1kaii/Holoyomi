# Holoyomi Desktop — Rust + Tauri v2 (Windows)

**Holoyomi Desktop** is a lightweight, zero-setup Windows desktop app for real-time **Japanese ↔ English** VTuber translation and interactive Japanese learning — built with **Rust + Tauri v2 + React**.

## Repository Structure

```text
Holoyomi/
├── app/                     # Active Tauri v2 desktop app (Rust + Vite React/TS)
│   ├── src/                 # Dual-window UI (Overlay + Study Vault Companion)
│   └── src-tauri/           # Native Rust backend (SQLite vault, lexicon, Jisho, captions, WASAPI/Whisper)
├── legacy/
│   ├── extension/           # Archived MV3 browser extension prototype
│   └── ...                  # Archived 2025 PyQt5 + VLC + Vosk prototype
└── README.md
```

## Key Features

- **Dual-Window UX with `Translate ↔ Learn` Mode Toggle** (`Alt+Shift+M` global hotkey):
  - **Translate Mode (YouTube-Native):** Translucent dark glass (`rgba(15, 15, 15, 0.85)` + blur), crisp white EN text + subtle JP line, auto-hides toolbar & drag grip unless hovered.
  - **Learn Mode (Duolingo-Inspired):** Clickable Japanese words with **furigana** and color-coded tappable chips (**slang**, **vtuber**, **stream**, **grammar**, **vocab**) + tactile Word Explainer Card.
- **Zero-Setup & Lightweight:**
  - Embedded 91-entry offline VTuber slang & grammar dictionary (`app/src-tauri/assets/vtuber_dictionary.json`).
  - Jisho.org lookup fallback cached locally in SQLite.
  - Free zero-key translation routed through Rust `reqwest` (no WebView CORS errors).
  - Lazy first-use Whisper GGML model downloader (writes `.download` temp file with Range resume + progress events — never bloats the installer).
- **Study Vault (SQLite):**
  - Save words with stream context sentences, personal notes, source URLs & timestamps.
  - Daily streak counter (`🔥`) & saved-today pill.
  - Built-in **Stream Recap** quiz & **Anki-friendly CSV export**.
- **Archive / VOD Scanner:**
  - Paste any YouTube video/live/clip URL → fetches Japanese captions via Rust first, lets you click any word to learn/save or send any cue straight to the floating overlay.
- **Native Audio & Local Whisper Module Boundaries:**
  - `audio/`: Windows WASAPI loopback interface + pure-Rust stereo-to-mono & 16 kHz resampler (feature-gated behind `--features audio-capture`).
  - `stt/`: Caption fetcher + clean `whisper-rs` boundary (feature-gated behind `--features local-whisper`).

## Windows Prerequisites (First-Time Setup)

1. **Node.js** (already installed: `v24.20.0`) + **WebView2** (built into Windows 10/11).
2. **Rust toolchain (`rustup`):**
   ```powershell
   winget install Rustlang.Rustup
   ```
3. **Visual Studio C++ Build Tools (MSVC linker required for Rust/Tauri on Windows):**
   ```powershell
   winget install Microsoft.VisualStudio.2022.BuildTools --override "--quiet --wait --add Microsoft.VisualStudio.Workload.VCTools --includeRecommended"
   ```
   *(Restart your terminal after installing so `cargo` and `cl.exe` are on `PATH`.)*

## Run & Build

Note: All `npm` scripts invoke `node ./node_modules/...` directly so builds work cleanly even inside folders containing `&` (`E:\Game & Projects\Holoyomi`).

```powershell
cd "E:\Game & Projects\Holoyomi\app"
npm install

# Frontend unit tests & production build (works even before Rust is installed)
npm test
npm run build

# Native Rust unit tests & desktop app launch (requires Rust + MSVC Build Tools)
cargo test --manifest-path src-tauri\Cargo.toml
npm run tauri -- dev

# Build compact Windows installer (NSIS / MSI)
npm run tauri -- build
```
