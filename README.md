# Holoyomi

A free Windows desktop app to help you follow Japanese VTuber streams and learn Japanese while you watch. An unofficial fan project, not affiliated with hololive or COVER Corporation.

> **Status: work in progress.** Live captions and translation are not working yet. There is no release to download.

## Goal

- Japanese and English captions over your stream, processed on your own PC
- No required API keys or paid services
- A Study Vault for saving words, with Anki export
- A click-through overlay that stays out of the way

Speaker colors are planned for after the first alpha.

## What’s in this repo

| Folder | Contents |
| --- | --- |
| `app/` | The new desktop app (Tauri v2, Rust, React, TypeScript). Unfinished. |
| `legacy/` | Earlier Python and browser extension prototypes, kept for reference. |

## Running it (developers)

To preview the interface only, with [Node.js](https://nodejs.org) installed:

```
cd app
npm install
npm run dev
```

The native app also needs Rust, Visual Studio C++ Build Tools and CMake. The native build has not been verified yet.

## Known limitations

- Windows only
- Exclusive fullscreen will not show the overlay; use borderless or windowed mode
- Local speech recognition can make mistakes or invent text

## Credits

The feel of the planned overlay is inspired by [Overlayrical](https://github.com/procht-dev/overlayrical). No code or designs from it are intended to be used.
