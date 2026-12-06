# Vibe-Translator

Real-time in-page translation and tone-aware reply drafting for Manifest V3 extensions.  
A Monochrome Carbon & Chalk White UI pairs with tactile Verlet cloth drag physics and an 8x magnetic-sand wave loader.

**Supported browsers** — **Chromium:** Google Chrome, Brave, Microsoft Edge, Opera, Arc (Windows, macOS, Linux) · **Gecko:** Mozilla Firefox, Zen Browser (Windows, macOS, Linux)

## Features

- **Instant highlight translation** — select text and use `V ↓` to translate it in place.
- **In-place reply drafting** — translate a selected draft with `V ↗` or `Ctrl/⌘ + Shift + Space`.
- **Free Mode and Multi-Provider AI Mode** — AI Mode supports `Auto` model failover and live API key health monitoring.
- **Detected language footer** — see the source-to-target pair, such as `Korean → Hinglish`.
- **Isolated, safe UI** — MV3 content UI uses a closed Shadow DOM and avoids `innerHTML`.

## Step 1 — Get the Extension Files

Choose either option:

- **Clone the repository:** open a terminal and run `git clone https://github.com/Shivam-Singh-Thakur000/Vibe-translator.git`.
- **Download a ZIP:** on the GitHub repository page, click **Code → Download ZIP**, then extract the ZIP file.

Keep the project folder together. You’ll use the `browser-extension/` folder for Chromium browsers, or the project root for Firefox and Zen.

## Option A — Install on Chromium Browsers (Chrome, Brave, Edge, Opera, Arc)

1. Open your browser’s extensions page: `chrome://extensions` for Chrome, `brave://extensions` for Brave, or `edge://extensions` for Edge. In Opera or Arc, open the browser’s extensions manager.
2. Turn **Developer mode** ON using the toggle at the top-right of the page.
3. Click **Load unpacked** and select the `browser-extension/` folder inside the project folder you cloned or extracted.
4. Pin **Vibe-Translator** from the toolbar puzzle icon (`🧩`). Click the extension to choose a target language (for example, `Hinglish` or `Hindi`) and a mode (`Free` or `AI`). Then highlight text on a webpage to translate (`V ↓`) or draft a reply (`V ↗` / `Ctrl+Shift+Space`).

## Option B — Install on Firefox & Zen Browser

1. Open a terminal in the project folder (the folder containing `scripts/`) and build the Gecko package:

   ```sh
   node scripts/build-extension.mjs
   ```

   This generates a clean `dist/firefox/` folder.
2. Open `about:debugging#/runtime/this-firefox` in Firefox or Zen Browser.
3. Click **Load Temporary Add-on…** and select `dist/firefox/manifest.json` inside the project folder.
4. Open the Extensions (`🧩`) menu. In Zen Browser, check the bottom of the left sidebar. Click the gear icon (`⚙️`) next to **Vibe-Translator**, choose **Pin to Toolbar**, then open the extension to choose your language and mode.

**Note:** Temporary add-ons in Firefox and Zen Browser stay active only until the browser restarts. Load the add-on again after restarting.

## Project Structure & Privacy

- `browser-extension/` — Manifest V3 extension source: background translation and AI routing, content UI, popup, shared utilities, icons, and tests.
- `PRIVACY.md` — describes local API-key storage, text sent for translation, provider failover, and the absence of analytics or background chat scraping.
- `LICENSE` — MIT License.

API keys are stored in the browser's local storage and are sent only to the AI provider used for a request. Translation sends only text you select or a draft you submit; Free Mode uses Google Translate with Bing Translate fallback. See [PRIVACY.md](PRIVACY.md) for details.

## Running Tests

```sh
node --test browser-extension/tests/*.test.mjs
```

## License

MIT — see [LICENSE](LICENSE).
