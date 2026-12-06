import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';

const extRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

test('background service worker boots cleanly in a worker-like context without window/document and answers TRANSLATE_TEXT', () => {
  const manifest = JSON.parse(fs.readFileSync(path.join(extRoot, 'manifest.json'), 'utf8'));
  const workerPath = path.join(extRoot, manifest.background.service_worker);
  assert.equal(manifest.background.type, 'module');
  assert.equal(fs.existsSync(workerPath), true);

  for (const script of manifest.content_scripts.flatMap((entry) => entry.js)) {
    assert.equal(fs.existsSync(path.join(extRoot, script)), true, `Missing content script: ${script}`);
  }

  const workerUrl = pathToFileURL(workerPath).href;
  const script = `
    import assert from 'node:assert/strict';
    let onMessageListener = null;
    let onInstalledListener = null;
    let onCommandListener = null;
    const sentTabMessages = [];
    globalThis.chrome = {
      runtime: {
        id: 'worker-test-id',
        lastError: null,
        onInstalled: { addListener(fn) { onInstalledListener = fn; } },
        onMessage: { addListener(fn) { onMessageListener = fn; } }
      },
      commands: {
        onCommand: { addListener(fn) { onCommandListener = fn; } }
      },
      tabs: {
        query: async () => [{ id: 42 }],
        sendMessage: async (tabId, msg) => { sentTabMessages.push({ tabId, msg }); }
      },
      storage: {
        local: {
          get: async () => ({ settings: { myLang: 'es', aiMode: false } }),
          set: async () => {}
        },
        onChanged: { addListener() {}, removeListener() {} }
      },
      contextMenus: {
        removeAll(cb) { cb?.(); },
        create(_opts, cb) { cb?.(); }
      }
    };
    globalThis.fetch = async () => ({
      ok: true,
      json: async () => [[['Hola', 'Hello']], null, 'en']
    });
    assert.equal(typeof window, 'undefined');
    assert.equal(typeof document, 'undefined');
    await import(${JSON.stringify(workerUrl)});
    assert.equal(typeof onInstalledListener, 'function');
    assert.equal(typeof onMessageListener, 'function');
    assert.equal(typeof onCommandListener, 'function');
    await onCommandListener('translate-reply-draft');
    assert.deepEqual(sentTabMessages, [{ tabId: 42, msg: { action: 'TRANSLATE_ACTIVE_DRAFT' } }]);
    const response = await new Promise((resolve) => {
      const keepOpen = onMessageListener(
        { action: 'TRANSLATE_TEXT', text: 'Hello', sourceLang: 'auto', targetLang: 'es' },
        { id: 'worker-test-id' },
        resolve
      );
      assert.equal(keepOpen, true);
    });
    assert.equal(response.ok, true);
    assert.equal(response.translation, 'Hola');
    assert.equal(response.detectedLang, 'en');
    assert.equal(response.engine, 'google');
  `;

  execFileSync(process.execPath, ['--input-type=module', '-e', script], {
    stdio: 'pipe',
    encoding: 'utf8'
  });
});
