(function (root) {
  'use strict';

  const VT = root.VT;
  const api = VT.EXT_API;

  async function getSettings() {
    const stored = await api.storage.local.get('settings');
    return { ...VT.DEFAULT_SETTINGS, ...(stored && stored.settings ? stored.settings : {}) };
  }

  async function saveSettings(patch) {
    const current = await getSettings();
    const next = { ...current, ...patch };
    await api.storage.local.set({ settings: next });
    return next;
  }

  function onSettingsChanged(callback) {
    const listener = (changes, areaName) => {
      if (areaName !== 'local' || !changes.settings) return;
      const next = { ...VT.DEFAULT_SETTINGS, ...(changes.settings.newValue || {}) };
      callback(next);
    };
    api.storage.onChanged.addListener(listener);
    return () => api.storage.onChanged.removeListener(listener);
  }

  VT.storage = {
    getSettings,
    saveSettings,
    onSettingsChanged
  };
})(globalThis);
