# Privacy

Vibe-Translator stores API keys locally only — in `chrome.storage.local` for the browser extension, and encrypted at rest via Windows DPAPI (`safeStorage`) inside Electron's local user data folder for the Windows Desktop App. Keys are sent only to the AI provider selected for a translation request (or another saved key if AI failover is needed). Keys are never sent to an app-owned server.

Only text you explicitly select for translation, a reply draft you submit with `Ctrl+Shift+Space`, or text extracted locally from a region you drag with `Ctrl+Shift+O` is sent for translation. Free Mode uses Google Translate and may fall back to Microsoft Bing Translate if Google is unavailable. Screen region OCR runs locally on your device using Windows built-in WinRT OCR (`Windows.Media.Ocr`) — screenshots never leave your computer.

When both the Browser Extension and Windows Desktop App are installed, the extension sends minimal active/inactive state pings strictly to `http://127.0.0.1:47821/heartbeat` (loopback only, verified against extension origins) solely to prevent hotkey and overlay conflicts. No page content, URLs, or browsing history are sent.

Translation results are cached in memory for performance and cleared when a saved key is deleted. Vibe-Translator does not run analytics, tracking, or background chat scraping.
