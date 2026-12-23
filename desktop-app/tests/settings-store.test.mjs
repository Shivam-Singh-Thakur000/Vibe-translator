import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { createSettingsStore } = require('../src/main/settings-store.js');

test('settings store defaults to startup ON, smart browser mode, persists atomically, and encrypts AI keys', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'vt-desktop-test-'));
  const filePath = path.join(tmpDir, 'settings.json');
  const fakeSafeStorage = {
    isEncryptionAvailable: () => true,
    encryptString: (s) => Buffer.from(`ENC:${s}`, 'utf8'),
    decryptString: (b) => b.toString('utf8').replace(/^ENC:/, '')
  };

  try {
    const store = createSettingsStore({ filePath, safeStorage: fakeSafeStorage });
    const defaults = store.load();
    assert.equal(defaults.enabled, true);
    assert.equal(defaults.startWithWindows, true);
    assert.equal(defaults.browserMode, 'smart');
    assert.equal(defaults.myLang, 'en');
    assert.equal(defaults.replyLang, 'es');

    store.saveSettings({ myLang: 'hinglish', browserMode: 'invalid-value', startWithWindows: false });
    const saved = store.getSettings();
    assert.equal(saved.myLang, 'hinglish');
    assert.equal(saved.browserMode, 'smart'); // invalid value normalized safely
    assert.equal(saved.startWithWindows, false);

    const secret = 'AIzaSyTestSecretKeyValue1234567890';
    const masked = store.addRawAiKey({
      id: 'k1',
      provider: 'gemini',
      name: 'Gemini',
      apiKey: secret,
      models: [{ id: 'gemini-2.5-flash-lite', name: 'Flash Lite' }],
      selectedModel: 'auto'
    });
    assert.equal(masked.maskedKey, '••••7890');
    assert.equal(JSON.stringify(masked).includes(secret), false);

    // On-disk JSON must not contain raw plaintext key when safeStorage is enabled.
    const rawDisk = fs.readFileSync(filePath, 'utf8');
    assert.equal(rawDisk.includes(secret), false);

    // Reload from disk verifies persistence + decryption round-trip.
    const reloaded = createSettingsStore({ filePath, safeStorage: fakeSafeStorage });
    const loadedSettings = reloaded.load();
    assert.equal(loadedSettings.myLang, 'hinglish');
    assert.equal(loadedSettings.startWithWindows, false);
    assert.equal(loadedSettings.activeAiKeyId, 'k1');
    assert.equal(reloaded.getRawAiKeys()[0].apiKey, secret);
    assert.equal(reloaded.getMaskedAiKeys()[0].maskedKey, '••••7890');

    // Deletion promotes next or disables aiMode.
    reloaded.saveSettings({ aiMode: true });
    assert.equal(reloaded.deleteAiKey('k1'), true);
    assert.equal(reloaded.getSettings().aiMode, false);
    assert.equal(reloaded.getSettings().activeAiKeyId, '');
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});
