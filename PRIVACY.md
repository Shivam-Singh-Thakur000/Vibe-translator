# Privacy

Vibe-Translator stores API keys only in the browser's local `chrome.storage.local` storage. Keys are sent only to the AI provider selected for translation; if AI failover is needed, the selected text may also be sent to another provider whose key you saved. Keys are not sent to an app-owned server.

The extension sends only text you explicitly select for translation or a draft you submit with `Ctrl+Shift+Space`. Free Mode uses Google Translate and may fall back to Microsoft Bing Translate if Google is unavailable. Translation results are cached in memory for performance and are cleared when a saved key is deleted.

Vibe-Translator does not run analytics, tracking, or background chat scraping.
