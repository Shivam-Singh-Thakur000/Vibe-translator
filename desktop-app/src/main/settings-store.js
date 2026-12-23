'use strict';

const fs = require('node:fs');
const path = require('node:path');

const DEFAULT_DESKTOP_SETTINGS = Object.freeze({
  enabled: true,
  myLang: 'en',
  replyLang: 'es',
  formality: 'casual',
  aiMode: false,
  activeAiKeyId: '',
  browserMode: 'smart', // 'smart' | 'desktop'
  startWithWindows: true,
  firstRunComplete: false
});

function createSettingsStore({ filePath, safeStorage = null }) {
  const dir = path.dirname(filePath);
  let state = {
    settings: { ...DEFAULT_DESKTOP_SETTINGS },
    aiKeys: []
  };

  function encryptSecret(plain) {
    const raw = String(plain || '');
    if (!raw) return '';
    if (safeStorage && typeof safeStorage.isEncryptionAvailable === 'function' && safeStorage.isEncryptionAvailable()) {
      return `enc:${safeStorage.encryptString(raw).toString('base64')}`;
    }
    return raw;
  }

  function decryptSecret(stored) {
    const raw = String(stored || '');
    if (!raw) return '';
    if (raw.startsWith('enc:')) {
      if (safeStorage && typeof safeStorage.isEncryptionAvailable === 'function' && safeStorage.isEncryptionAvailable()) {
        try {
          return safeStorage.decryptString(Buffer.from(raw.slice(4), 'base64'));
        } catch {
          return '';
        }
      }
      return '';
    }
    return raw;
  }

  function normalizeSettings(input) {
    const merged = { ...DEFAULT_DESKTOP_SETTINGS, ...(input && typeof input === 'object' ? input : {}) };
    merged.enabled = Boolean(merged.enabled);
    merged.aiMode = Boolean(merged.aiMode);
    merged.startWithWindows = merged.startWithWindows !== false;
    merged.firstRunComplete = Boolean(merged.firstRunComplete);
    merged.browserMode = merged.browserMode === 'desktop' ? 'desktop' : 'smart';
    merged.myLang = typeof merged.myLang === 'string' && merged.myLang ? merged.myLang : 'en';
    merged.replyLang = typeof merged.replyLang === 'string' && merged.replyLang ? merged.replyLang : 'es';
    merged.formality = typeof merged.formality === 'string' && merged.formality ? merged.formality : 'casual';
    merged.activeAiKeyId = typeof merged.activeAiKeyId === 'string' ? merged.activeAiKeyId : '';
    return merged;
  }

  function load() {
    try {
      if (!fs.existsSync(filePath)) return getSettings();
      const parsed = JSON.parse(fs.readFileSync(filePath, 'utf8'));
      state.settings = normalizeSettings(parsed.settings);
      state.aiKeys = Array.isArray(parsed.aiKeys)
        ? parsed.aiKeys
            .filter((entry) => entry && typeof entry.id === 'string' && typeof entry.provider === 'string')
            .map((entry) => ({
              id: entry.id,
              provider: entry.provider,
              name: typeof entry.name === 'string' ? entry.name : entry.provider,
              apiKey: typeof entry.apiKey === 'string' ? entry.apiKey : '',
              models: Array.isArray(entry.models) ? entry.models : [],
              selectedModel: typeof entry.selectedModel === 'string' ? entry.selectedModel : 'auto',
              ...(entry.health ? { health: entry.health } : {})
            }))
        : [];
    } catch {
      state = { settings: { ...DEFAULT_DESKTOP_SETTINGS }, aiKeys: [] };
    }
    return getSettings();
  }

  function persist() {
    fs.mkdirSync(dir, { recursive: true });
    const tmpPath = `${filePath}.tmp`;
    const payload = JSON.stringify({
      settings: state.settings,
      aiKeys: state.aiKeys
    }, null, 2);
    fs.writeFileSync(tmpPath, payload, 'utf8');
    fs.renameSync(tmpPath, filePath);
  }

  function getSettings() {
    return { ...state.settings };
  }

  function saveSettings(patch) {
    state.settings = normalizeSettings({ ...state.settings, ...(patch || {}) });
    persist();
    return getSettings();
  }

  function getRawAiKeys() {
    return state.aiKeys
      .map((entry) => ({
        ...entry,
        apiKey: decryptSecret(entry.apiKey)
      }))
      .filter((entry) => Boolean(entry.apiKey));
  }

  function getMaskedAiKeys() {
    return state.aiKeys.map((entry) => {
      const plain = decryptSecret(entry.apiKey);
      return {
        id: entry.id,
        provider: entry.provider,
        name: entry.name,
        maskedKey: `••••${plain.slice(-4)}`,
        models: entry.models,
        selectedModel: entry.selectedModel,
        ...(entry.health ? { health: entry.health } : {})
      };
    });
  }

  function addRawAiKey(entry) {
    const storedEntry = {
      ...entry,
      apiKey: encryptSecret(entry.apiKey)
    };
    state.aiKeys = [...state.aiKeys, storedEntry];
    if (!state.settings.activeAiKeyId) {
      state.settings.activeAiKeyId = storedEntry.id;
    }
    persist();
    return getMaskedAiKeys().find((k) => k.id === storedEntry.id);
  }

  function updateAiKey(id, patch) {
    let updated = false;
    state.aiKeys = state.aiKeys.map((entry) => {
      if (entry.id !== id) return entry;
      updated = true;
      return { ...entry, ...patch };
    });
    if (updated) persist();
    return updated;
  }

  function applyHealthUpdates(healthUpdates) {
    if (!healthUpdates || !healthUpdates.size) return false;
    let changed = false;
    state.aiKeys = state.aiKeys.map((entry) => {
      const nextHealth = healthUpdates.get(entry.id);
      if (!nextHealth) return entry;
      if (entry.health?.status === nextHealth.status && entry.health?.reason === nextHealth.reason) {
        return entry;
      }
      changed = true;
      return { ...entry, health: nextHealth };
    });
    if (changed) persist();
    return changed;
  }

  function deleteAiKey(id, activeKeySettingsAfterDeletion) {
    const remaining = state.aiKeys.filter((entry) => entry.id !== id);
    if (remaining.length === state.aiKeys.length) return false;
    state.aiKeys = remaining;
    if (state.settings.activeAiKeyId === id) {
      const patch = activeKeySettingsAfterDeletion
        ? activeKeySettingsAfterDeletion(state.settings, remaining)
        : { activeAiKeyId: remaining[0]?.id || '', ...(remaining.length ? {} : { aiMode: false }) };
      state.settings = normalizeSettings({ ...state.settings, ...patch });
    }
    persist();
    return true;
  }

  return {
    DEFAULT_DESKTOP_SETTINGS,
    load,
    getSettings,
    saveSettings,
    getRawAiKeys,
    getMaskedAiKeys,
    addRawAiKey,
    updateAiKey,
    applyHealthUpdates,
    deleteAiKey
  };
}

module.exports = {
  DEFAULT_DESKTOP_SETTINGS,
  createSettingsStore
};
