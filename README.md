# Vibe-Translator

Real-time translation and tone-aware reply drafting across browsers and Windows — zero server cost, privacy-first, built with a **Monochrome Carbon & Chalk White** design system.

## Vibe-Translator Ecosystem

| Platform | Status | Install |
| --- | --- | --- |
| **Browser Extension** (Edge, Chrome, Brave, Opera, Arc, Firefox, Zen) | Available (`v1.0.1`) | [Edge Add-ons Store](https://microsoftedge.microsoft.com/addons/detail/vibetranslator/gbgcafgalpidmjfnpbicjcknejdgnlkg) · [GitHub Releases](https://github.com/Shivam-Singh-Thakur000/Vibe-translator/releases) |
| **Windows Desktop Overlay App** (Windows 10 / 11) | Available (`v1.0.0`) | Run from `desktop-app/` or build `.exe` (NSIS + Portable) |
| **Android Screen Overlay** | Planned | Coming next |
| **Website & Docs Portal** | Planned | Coming next |

---

## 1. Windows Desktop Overlay App (`desktop-app/`)

System-wide translation overlay for WhatsApp Desktop, Discord, Telegram, Slack, VS Code, Notepad, games, PDFs, and browsers — reusing the exact same translation engines, 33 languages (including **Hinglish / Roman Hindi**), Free Mode, and Multi-AI Mode failover as the browser extension.

### Highlights

- **Persistent Windows System Tray** — clicking `X` hides the window to the tray instead of quitting. Right-click the tray icon for live status, Open, Pause/Resume, **Start with Windows**, and **Quit Vibe-Translator**.
- **Auto-Startup (ON by Default)** — launches silently in the tray (`--hidden`) on Windows sign-in for packaged builds; toggle anytime from Settings or the tray menu.
- **Zero-Conflict 3-Layer Browser Handoff** — detects focused Windows apps via a single persistent event-driven Win32 helper (~0% idle CPU), coordinates with the browser extension over a strictly validated `127.0.0.1:47821` loopback bridge, and dynamically unregisters `Ctrl+Shift+Space` whenever an active browser tab already has the extension running (in **Smart Auto** mode).
- **Windows Built-in WinRT OCR** — lightweight screen-region OCR with zero heavy downloads (uses `Windows.Media.Ocr`).
- **Flagship Native-Feeling UI** — frameless dark custom title bar, custom accessible dark dropdowns, smooth floating translation card with copy/info/tone badges, and click-through status pills.

### Global Hotkeys

| Hotkey | Action |
| --- | --- |
| `Ctrl+Shift+T` | Translate selected text in any Windows app into a floating card |
| `Ctrl+Shift+Space` | Tone-aware in-place reply draft translation (safely backs up & restores clipboard) |
| `Ctrl+Shift+O` | Drag a screen region to extract & translate unselectable text via Windows OCR |

### Run & Build (Windows)

```sh
cd desktop-app
npm install
npm start          # Launch desktop overlay app
npm test           # Run desktop unit tests
npm run build      # Generate icons + build NSIS installer & Portable .exe
```

See [desktop-app/README.md](desktop-app/README.md) for full details.

---

## 2. Browser Extension (`browser-extension/`)

Manifest V3 extension with instant highlight translation (`V ↓`), in-place reply drafting (`V ↗` / `Ctrl/⌘ + Shift + Space`), Free Mode (Google Translate with Bing fallback), Multi-Provider AI Mode with `Auto` model failover, and live API key health monitoring.

**What's new in `v1.0.1`:**
- Language selector dropdown now stays open cleanly while choosing a language (pauses footer tip rotation, closes on select, outside click, Escape, or inactivity).
- Single-press `Ctrl+Shift+Space` reply shortcut reliability fix (no longer cancels mid-flight when keys release).
- Silent localhost heartbeat client (`127.0.0.1:47821`) for zero-conflict coordination with the Windows Desktop App (no extra store permissions, fails silently for extension-only users).

### Install

- **Microsoft Edge (Recommended):** [Install from Microsoft Edge Add-ons Store](https://microsoftedge.microsoft.com/addons/detail/vibetranslator/gbgcafgalpidmjfnpbicjcknejdgnlkg)
- **Chrome, Brave, Opera, Arc:** Download the Chromium package from [GitHub Releases](https://github.com/Shivam-Singh-Thakur000/Vibe-translator/releases) or clone this repo, enable **Developer mode** at `chrome://extensions` (`brave://extensions`, etc.), click **Load unpacked**, and select `browser-extension/`.
- **Firefox & Zen Browser:** Run `node scripts/build-extension.mjs` to generate `dist/firefox/`, open `about:debugging#/runtime/this-firefox`, click **Load Temporary Add-on…**, and select `dist/firefox/manifest.json` (or grab the package from GitHub Releases).

---

## Roadmap

- **Android Screen Overlay** — floating bubble & on-screen translation across mobile apps.
- **Official Website** — landing page, interactive previews, and direct downloads.

## Project Structure

- `browser-extension/` — Manifest V3 extension source, shared translation engines, popup, content UI, icons, and tests.
- `desktop-app/` — Electron Windows Desktop Overlay app, persistent Win32/WinRT OCR helper, loopback bridge, tray/startup manager, frameless UI, icon generator, and tests.
- `scripts/build-extension.mjs` — builds clean `dist/chromium/` and `dist/firefox/` extension packages.
- [PRIVACY.md](PRIVACY.md) — local API-key storage, OCR locality, loopback bridge privacy, and zero analytics guarantee.
- [LICENSE](LICENSE) — MIT License.

## Running Tests

```sh
node --test browser-extension/tests/*.test.mjs
node --test desktop-app/tests/*.test.mjs
```

## License

MIT — see [LICENSE](LICENSE).
