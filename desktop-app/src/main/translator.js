'use strict';

const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const crypto = require('node:crypto');
const { pathToFileURL } = require('node:url');

function resolveExtSharedRoot() {
  const candidates = [
    process.resourcesPath ? path.join(process.resourcesPath, 'ext-shared') : '',
    path.resolve(__dirname, '..', '..', '..', 'browser-extension')
  ].filter(Boolean);

  for (const dir of candidates) {
    if (fs.existsSync(path.join(dir, 'shared', 'constants.js'))) return dir;
  }
  throw new Error('Could not locate shared Vibe-Translator extension engine files.');
}

function loadGlobalScript(filePath) {
  const code = fs.readFileSync(filePath, 'utf8');
  vm.runInThisContext(code, { filename: filePath });
}

async function createTranslator({ settingsStore }) {
  const extRoot = resolveExtSharedRoot();
  loadGlobalScript(path.join(extRoot, 'shared', 'constants.js'));
  loadGlobalScript(path.join(extRoot, 'shared', 'ai-key-utils.js'));

  const VT = globalThis.VT;
  const cacheMod = await import(pathToFileURL(path.join(extRoot, 'background', 'cache.js')).href);
  const googleMod = await import(pathToFileURL(path.join(extRoot, 'background', 'engines', 'google.js')).href);
  const bingMod = await import(pathToFileURL(path.join(extRoot, 'background', 'engines', 'bing.js')).href);
  const aiMod = await import(pathToFileURL(path.join(extRoot, 'background', 'ai-router.js')).href);

  function clearCaches() {
    aiMod.clearAiRouterMemory();
    cacheMod.clearCache();
  }

  async function translateFreeChain({ text, sourceLang = 'auto', targetLang }) {
    const isHinglish = targetLang === 'hinglish';
    const resolvedSource = sourceLang === 'hinglish' ? 'hi' : sourceLang;
    const resolvedTarget = isHinglish ? 'hi' : targetLang;
    try {
      const res = await googleMod.translateWithGoogle({
        text,
        sourceLang: resolvedSource,
        targetLang: resolvedTarget,
        romanize: isHinglish
      });
      return { ...res, fallbackUsed: false };
    } catch {
      const res = await bingMod.translateWithBing({
        text,
        sourceLang: resolvedSource,
        targetLang: resolvedTarget
      });
      return { ...res, fallbackUsed: true };
    }
  }

  async function translateText(payload = {}) {
    const rawText = typeof payload.text === 'string' ? payload.text.trim() : '';
    if (!rawText) return { ok: false, error: 'No text to translate.' };
    if (rawText.length > aiMod.MAX_TRANSLATION_CHARS) {
      return { ok: false, error: aiMod.TEXT_TOO_LONG_ERROR };
    }

    const settings = settingsStore.getSettings();
    const sourceLang = payload.sourceLang || 'auto';
    const targetLang = payload.targetLang || settings.myLang || 'en';
    const formality = payload.formality || settings.formality || 'casual';
    const direction = payload.direction === 'outgoing' ? 'outgoing' : 'incoming';
    const aiMode = payload.useAI === true || (payload.useAI !== false && settings.aiMode);

    const cacheKey = cacheMod.makeCacheKey({
      text: rawText,
      sourceLang,
      targetLang,
      formality,
      mode: 'free'
    });

    if (!aiMode) {
      const cached = cacheMod.getCached(cacheKey);
      if (cached) return { ...cached, cached: true };
    }

    let orderedKeys = [];
    if (aiMode) {
      const keys = settingsStore.getRawAiKeys();
      const activeId = settings.activeAiKeyId || keys[0]?.id;
      orderedKeys = [
        ...keys.filter((key) => key.id === activeId),
        ...keys.filter((key) => key.id !== activeId)
      ];
    }

    const chunks = aiMod.splitTranslationText(rawText);
    const results = [];
    try {
      for (const chunk of chunks) {
        if (aiMode) {
          results.push(await aiMod.translateWithFailover({
            mode: 'ai',
            keys: orderedKeys,
            request: { text: chunk.text, sourceLang, targetLang, formality, direction },
            freeTranslate: () => translateFreeChain({ text: chunk.text, sourceLang, targetLang }),
            onKeyHealthChange: (updates) => settingsStore.applyHealthUpdates(updates)
          }));
        } else {
          results.push(await translateFreeChain({ text: chunk.text, sourceLang, targetLang }));
        }
      }

      const fallbackResult = aiMode ? results.find((r) => r.fallbackUsed) : null;
      const rawDetected = results[0].detectedSourceLang || results[0].detectedLang;
      const resolvedDetected = (rawDetected && String(rawDetected).toLowerCase() !== 'auto')
        ? rawDetected
        : (VT.detectLanguageByScript?.(rawText) || 'auto');
      const translated = aiMod.stitchTranslationChunks(chunks, results.map((r) => r.translation));

      const response = {
        ok: true,
        ...results[0],
        translation: translated,
        translatedText: translated,
        detectedLang: resolvedDetected,
        sourceLangLabel: VT.resolveSourceLanguage(resolvedDetected, rawText),
        targetLangLabel: VT.getLanguageName(targetLang),
        engine: fallbackResult?.engine || results[0].engine,
        provider: fallbackResult?.engine || results[0].provider || results[0].engine,
        fallbackUsed: results.some((r) => Boolean(r.fallbackUsed))
      };

      if (aiMode) {
        response.detectedSourceLang = results[0].detectedSourceLang || '';
        response.modelTag = fallbackResult?.modelTag || results[0].modelTag;
        response.cached = results.every((r) => r.cached === true);
      } else {
        response.cached = false;
        cacheMod.setCached(cacheKey, response);
      }
      return response;
    } catch {
      return {
        ok: false,
        error: aiMode
          ? 'AI and Free Mode translation are unavailable.'
          : 'Translation failed on both Google and Bing.'
      };
    }
  }

  async function addAiKey(payload = {}) {
    const existing = settingsStore.getRawAiKeys();
    const { apiKey, provider, name } = aiMod.resolveKeyDetails(
      payload.apiKey,
      payload.provider,
      payload.name,
      existing
    );
    const models = await aiMod.fetchProviderModels(provider, apiKey);
    const health = { status: 'ok', reason: '', checkedAt: Date.now() };
    const entry = {
      id: crypto.randomUUID(),
      provider,
      name,
      apiKey,
      models,
      selectedModel: 'auto',
      health
    };
    return settingsStore.addRawAiKey(entry);
  }

  async function checkAiKeyHealth(id) {
    const keys = settingsStore.getRawAiKeys();
    if (!keys.length) return { ok: true, id: '', health: null };
    const settings = settingsStore.getSettings();
    const targetId = id || settings.activeAiKeyId || keys[0].id;
    const targetKey = keys.find((entry) => entry.id === targetId) || keys[0];
    const health = await aiMod.checkKeyHealth(targetKey, 4000);
    settingsStore.updateAiKey(targetKey.id, { health });
    if (health.status !== 'ok') aiMod.clearAiRouterMemory();
    return { ok: true, id: targetKey.id, health };
  }

  function setAiKeyModel(id, model) {
    const keys = settingsStore.getRawAiKeys();
    const key = keys.find((entry) => entry.id === id);
    if (!key) throw new Error('Saved key not found.');
    const normalized = String(model || 'auto').trim().toLowerCase() === 'auto'
      ? 'auto'
      : String(model).trim();
    if (normalized !== 'auto' && !key.models.some((m) => m.id === normalized)) {
      throw new Error('That model is not available for this key.');
    }
    settingsStore.updateAiKey(id, { selectedModel: normalized });
    return { ok: true };
  }

  function deleteAiKey(id) {
    const deleted = settingsStore.deleteAiKey(id, aiMod.activeKeySettingsAfterDeletion);
    if (!deleted) throw new Error('Saved key not found.');
    clearCaches();
    return { ok: true };
  }

  return {
    languages: VT.LANGUAGES,
    aiKeyUtils: VT.aiKeyUtils,
    sanitizeErrorMessage: aiMod.sanitizeErrorMessage,
    getLanguageName: VT.getLanguageName,
    resolveSourceLanguage: VT.resolveSourceLanguage,
    translateText,
    addAiKey,
    checkAiKeyHealth,
    setAiKeyModel,
    deleteAiKey,
    clearCaches
  };
}

module.exports = {
  resolveExtSharedRoot,
  createTranslator
};
