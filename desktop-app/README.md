# Vibe-Translator for Windows (Desktop Overlay App)

System-wide frameless translation overlay for Windows 10 & 11 built with Electron. It shares the exact translation engine, 33 languages (including **Hinglish / Roman Hindi**), Free Mode (Google → Bing fallback), and Multi-AI Mode failover from `../browser-extension/` with zero duplicated engine code.

## Features

- **Monochrome Carbon & Chalk White UI** — custom frameless dark title bar, custom accessible dark dropdowns (no raw OS `<select>` menus), smooth floating translation card, and click-through status pills.
- **Persistent System Tray** — closing the window (`X`) hides the app to the Windows System Tray instead of quitting. Click the tray icon to toggle the Settings window; right-click for:
  1. Live status (`Active` / `Paused` / `Yielding to Browser Extension`)
  2. `Open Vibe-Translator`
  3. `Pause / Resume Translation`
  4. `Start with Windows`
  5. `Quit Vibe-Translator` (cleanly unregisters hotkeys, closes the loopback bridge, and stops the Win32 helper)
- **Launch at Windows Startup (ON by default)** — packaged builds register `openAtLogin: true` with `--hidden` so Vibe-Translator starts silently in the System Tray. Dev mode safely guards against registering broken `electron.exe` paths.
- **Single-Instance Lock** — launching the app a second time reveals the existing Settings window instead of creating duplicate tray icons.
- **Zero-Conflict Browser Extension Coordination (3 Layers):**
  1. **Layer 1 — Event-Driven Foreground Detection:** A single persistent Win32 helper (`src/main/win-helper.ps1`) hooks `EVENT_SYSTEM_FOREGROUND` via `SetWinEventHook` (~0% idle CPU, zero polling spawns).
  2. **Layer 2 — Loopback Heartbeat Bridge (`127.0.0.1:47821`):** Accepts heartbeats strictly from valid extension origins (`chrome-extension://`, `moz-extension://`, `extension://`) with `X-VT-Client: browser-extension`. In **Smart Auto (Recommended)** mode, the Desktop App yields silently when an active browser tab already runs the extension, and takes over automatically for Incognito, restricted pages (`chrome://`, built-in PDFs), disabled extensions, or non-browser desktop apps. Switch to **Always Desktop App** anytime in Settings.
  3. **Layer 3 — Dynamic Hotkey Arbitration:** `Ctrl+Shift+Space` is registered globally only when the Desktop App owns focus, and temporarily unregistered while yielding to the Browser Extension.
- **Built-in WinRT OCR (`Ctrl+Shift+O`)** — captures a screen region on physical DPI-aware pixels and extracts text locally via `Windows.Media.Ocr` (zero heavy model downloads). If no OCR language pack is installed, add one in **Windows Settings → Time & language → Language & region**.

## Hotkeys

| Hotkey | Action |
| --- | --- |
| `Ctrl+Shift+T` | Instant translate selected text into a floating card near the cursor |
| `Ctrl+Shift+Space` | In-place reply draft translation (safely backs up and restores clipboard) |
| `Ctrl+Shift+O` | Screen region OCR quick translate |

## Development & Packaging

```sh
cd desktop-app
npm install
npm start            # Run locally in Electron
npm test             # Run unit tests (coordinator, bridge, clipboard, settings)
npm run icons        # Regenerate crisp vector ICO + tray PNG assets
npm run build        # Build Windows NSIS installer + Portable .exe into release/
```

Build outputs are written to `desktop-app/release/` (excluded from Git via `.gitignore`).

## Architecture

```
desktop-app/
├── assets/                 # Multi-size icon.ico, icon.png, tray*.png
├── scripts/
│   └── generate-icons.mjs  # Pure Node SDF vector icon generator
├── src/
│   ├── main/
│   │   ├── main.js         # Single-instance lock, tray, startup, hotkeys, IPC
│   │   ├── coordinator.js  # 3-layer conflict resolver & hotkey arbitration
│   │   ├── bridge-server.js# Loopback 127.0.0.1:47821 heartbeat server
│   │   ├── win-helper.js   # Persistent Win32 helper IPC wrapper
│   │   ├── win-helper.ps1  # SetWinEventHook + SendInput + WinRT OCR
│   │   ├── clipboard-flow.js # Safe clipboard backup/restore round-trip
│   │   ├── settings-store.js # Atomic JSON store + safeStorage encryption
│   │   ├── translator.js   # Reuses browser-extension engines & AI router
│   │   └── preload.js      # Context-isolated renderer IPC bridge
│   └── renderer/
│       ├── shared.css      # Monochrome Carbon & Chalk White design system
│       ├── settings.html/js# Frameless Settings dashboard
│       ├── overlay.html/js # Floating translation card
│       ├── pill.html/js    # Click-through status/toast pill
│       └── ocr-select.html/js # Translucent drag-to-select OCR overlay
└── tests/                  # Unit tests for core modules
```
