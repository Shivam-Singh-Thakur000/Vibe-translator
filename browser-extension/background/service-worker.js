import '../shared/constants.js';
import '../shared/storage.js';
import { makeCacheKey, getCached, setCached, clearCache } from './cache.js';
import { translateWithGoogle } from './engines/google.js';
import { translateWithBing } from './engines/bing.js';
import {
  activeKeySettingsAfterDeletion,
  checkKeyHealth,
  clearAiRouterMemory,
  MAX_TRANSLATION_CHARS,
  sanitizeErrorMessage,
  TEXT_TOO_LONG_ERROR,
  fetchProviderModels,
  resolveKeyDetails,
  splitTranslationText,
  stitchTranslationChunks,
  translateWithFailover
} from './ai-router.js';

const VT = globalThis.VT;
const api = VT.EXT_API;
let aiKeyAddQueue = Promise.resolve();
let bridgeNextAttemptAt = 0;
let bridgeFailCount = 0;
let bridgeActiveTabId = null;
let bridgeLastSentActive = null;

function sendDesktopHeartbeat(active, tabId = null, force = false) {
  const now = Date.now();
  if (!force && now < bridgeNextAttemptAt) return;
  if (typeof fetch !== 'function') return;
  const payload = {
    active: Boolean(active),
    enabled: Boolean(active),
    tabId: typeof tabId === 'number' ? tabId : null,
    ts: now
  };
  bridgeLastSentActive = Boolean(active);
  // Extension-only users never have the desktop bridge listening; fail completely silently.
  fetch(VT.DESKTOP_BRIDGE_URL, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'X-VT-Client': 'browser-extension'
    },
    body: JSON.stringify(payload)
  })
    .then((res) => {
      if (res && res.ok) {
        bridgeFailCount = 0;
        bridgeNextAttemptAt = 0;
      } else {
        throw new Error('bridge unavailable');
      }
    })
    .catch(() => {
      bridgeFailCount = Math.min(bridgeFailCount + 1, 3);
      const backoffMs = bridgeFailCount === 1 ? 5000 : bridgeFailCount === 2 ? 10000 : 15000;
      bridgeNextAttemptAt = Date.now() + backoffMs;
    });
}

function handleContentHeartbeat(message, sender) {
  const tabId = typeof sender?.tab?.id === 'number' ? sender.tab.id : null;
  const isActive = Boolean(message?.active && message?.enabled);
  if (isActive && tabId !== null) bridgeActiveTabId = tabId;
  else if (!isActive && tabId !== null && bridgeActiveTabId === tabId) bridgeActiveTabId = null;
  if (!isActive && bridgeLastSentActive !== true) return;
  const stateChanged = bridgeLastSentActive !== isActive;
  sendDesktopHeartbeat(isActive, tabId, stateChanged && message?.urgent === true);
}

if (api.tabs?.onActivated) {
  api.tabs.onActivated.addListener((info) => {
    if (bridgeActiveTabId !== null && info?.tabId !== bridgeActiveTabId) {
      bridgeActiveTabId = null;
      sendDesktopHeartbeat(false, info?.tabId ?? null, true);
    }
  });
}

if (api.tabs?.onRemoved) {
  api.tabs.onRemoved.addListener((tabId) => {
    if (tabId === bridgeActiveTabId) {
      bridgeActiveTabId = null;
      sendDesktopHeartbeat(false, null, true);
    }
  });
}

if (api.windows?.onFocusChanged) {
  const noneId = api.windows.WINDOW_ID_NONE ?? -1;
  api.windows.onFocusChanged.addListener((windowId) => {
    if (windowId === noneId && bridgeActiveTabId !== null) {
      sendDesktopHeartbeat(false, null, true);
    }
  });
}

if (api.storage?.onChanged) {
  api.storage.onChanged.addListener((changes, areaName) => {
    if (areaName !== 'local' || !changes.settings) return;
    const enabled = changes.settings.newValue?.enabled !== false;
    if (!enabled && bridgeLastSentActive === true) {
      bridgeActiveTabId = null;
      sendDesktopHeartbeat(false, null, true);
    }
  });
}

function clearTranslationCaches() {
  clearAiRouterMemory();
  clearCache();
}

function queuePersistKeyHealth(healthUpdates) {
  if (!healthUpdates || !healthUpdates.size) return;
  aiKeyAddQueue = aiKeyAddQueue
    .then(async () => {
      const stored = await api.storage.local.get(['aiKeys']);
      const keys = Array.isArray(stored.aiKeys) ? stored.aiKeys : [];
      if (!keys.length) return;
      let changed = false;
      const next = keys.map((entry) => {
        const nextHealth = healthUpdates.get(entry.id);
        if (!nextHealth) return entry;
        if (entry.health?.status === nextHealth.status && entry.health?.reason === nextHealth.reason) {
          return entry;
        }
        changed = true;
        return { ...entry, health: nextHealth };
      });
      if (changed) await api.storage.local.set({ aiKeys: next });
    })
    .catch(() => undefined);
}

function queueAddAiKey(message) {
  const result = aiKeyAddQueue.then(() => addAiKey(message));
  aiKeyAddQueue = result.then(() => undefined, () => undefined);
  return result;
}

function ensureContextMenu() {
  if (!api.contextMenus) return;
  api.contextMenus.removeAll(() => {
    void api.runtime.lastError;
    api.contextMenus.create(
      {
        id: VT.CONTEXT_MENU_ID,
        title: 'Translate with Vibe-Translator',
        contexts: ['selection']
      },
      () => {
        void api.runtime.lastError;
      }
    );
  });
}

async function translateFreeChain({ text, sourceLang = 'auto', targetLang }) {
  const isHinglish = targetLang === 'hinglish';
  const resolvedSource = sourceLang === 'hinglish' ? 'hi' : sourceLang;
  const resolvedTarget = isHinglish ? 'hi' : targetLang;

  try {
    const res = await translateWithGoogle({
      text,
      sourceLang: resolvedSource,
      targetLang: resolvedTarget,
      romanize: isHinglish
    });
    return { ...res, fallbackUsed: false };
  } catch {
    const res = await translateWithBing({
      text,
      sourceLang: resolvedSource,
      targetLang: resolvedTarget
    });
    return { ...res, fallbackUsed: true };
  }
}

export async function handleTranslateText(payload = {}) {
  const rawText = typeof payload.text === 'string' ? payload.text.trim() : '';
  if (!rawText) {
    return { ok: false, error: 'No text to translate.' };
  }
  if (rawText.length > MAX_TRANSLATION_CHARS) {
    return { ok: false, error: TEXT_TOO_LONG_ERROR };
  }

  const settings = await VT.storage.getSettings();
  const sourceLang = payload.sourceLang || 'auto';
  const targetLang = payload.targetLang || settings.myLang || 'en';
  const formality = payload.formality || settings.formality || 'casual';
  const direction = payload.direction === 'outgoing' ? 'outgoing' : 'incoming';
  const aiMode = payload.useAI === true || (payload.useAI !== false && settings.aiMode);
  const cacheKey = makeCacheKey({
    text: rawText,
    sourceLang,
    targetLang,
    formality,
    mode: 'free'
  });

  if (!aiMode) {
    const cached = getCached(cacheKey);
    if (cached) return { ...cached, cached: true };
  }

  let orderedKeys = [];
  if (aiMode) {
    try {
      const stored = await api.storage.local.get(['aiKeys']);
      const keys = Array.isArray(stored.aiKeys) ? stored.aiKeys : [];
      const activeId = settings.activeAiKeyId || keys[0]?.id;
      orderedKeys = [
        ...keys.filter((key) => key.id === activeId),
        ...keys.filter((key) => key.id !== activeId)
      ];
    } catch {
      return { ok: false, error: 'AI and Free Mode translation are unavailable.' };
    }
  }

  const chunks = splitTranslationText(rawText);
  const results = [];
  try {
    for (const chunk of chunks) {
      if (aiMode) {
        results.push(await translateWithFailover({
          mode: 'ai',
          keys: orderedKeys,
          request: { text: chunk.text, sourceLang, targetLang, formality, direction },
          freeTranslate: () => translateFreeChain({ text: chunk.text, sourceLang, targetLang }),
          onKeyHealthChange: queuePersistKeyHealth
        }));
      } else {
        results.push(await translateFreeChain({ text: chunk.text, sourceLang, targetLang }));
      }
    }

    const fallbackResult = aiMode ? results.find((result) => result.fallbackUsed) : null;
    const rawDetected = results[0].detectedSourceLang || results[0].detectedLang;
    const resolvedDetected = (rawDetected && String(rawDetected).toLowerCase() !== 'auto')
      ? rawDetected
      : (VT.detectLanguageByScript?.(rawText) || 'auto');
    const translated = stitchTranslationChunks(chunks, results.map((result) => result.translation));
    const response = {
      ok: true,
      ...results[0],
      translation: translated,
      translatedText: translated,
      detectedLang: resolvedDetected,
      engine: fallbackResult?.engine || results[0].engine,
      provider: fallbackResult?.engine || results[0].provider || results[0].engine,
      fallbackUsed: results.some((result) => Boolean(result.fallbackUsed))
    };

    if (aiMode) {
      response.detectedSourceLang = results[0].detectedSourceLang || '';
      response.modelTag = fallbackResult?.modelTag || results[0].modelTag;
      response.cached = results.every((result) => result.cached === true);
    } else {
      response.cached = false;
      setCached(cacheKey, response);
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

api.runtime.onInstalled.addListener(() => {
  ensureContextMenu();
});

if (api.contextMenus?.onClicked) {
  api.contextMenus.onClicked.addListener(async (info, tab) => {
    if (info.menuItemId !== VT.CONTEXT_MENU_ID) return;
    const text = typeof info.selectionText === 'string' ? info.selectionText.trim() : '';
    if (!text || !tab?.id) return;

    const result = await handleTranslateText({ text, sourceLang: 'auto' });
    try {
      await api.tabs.sendMessage(tab.id, {
        action: VT.ACTIONS.SHOW_SELECTION_TRANSLATION,
        originalText: text,
        result
      });
    } catch {
      // Restricted pages (e.g., chrome://, Web Store) do not host content scripts.
    }
  });
}

if (api.commands?.onCommand) {
  api.commands.onCommand.addListener(async (command) => {
    if (command !== 'translate-reply-draft') return;
    try {
      const tabs = await api.tabs.query({ active: true, lastFocusedWindow: true });
      const tabId = tabs?.[0]?.id;
      if (!tabId) return;
      await api.tabs.sendMessage(tabId, { action: VT.ACTIONS.TRANSLATE_ACTIVE_DRAFT });
    } catch {
      // Restricted pages without content scripts ignore shortcut commands cleanly.
    }
  });
}

async function addAiKey(message) {
  const stored = await api.storage.local.get(['aiKeys', 'settings']);
  const keys = Array.isArray(stored.aiKeys) ? stored.aiKeys : [];
  const { apiKey, provider, name } = resolveKeyDetails(
    message.apiKey,
    message.provider,
    message.name,
    keys
  );
  const models = await fetchProviderModels(provider, apiKey);
  const health = { status: 'ok', reason: '', checkedAt: Date.now() };
  const key = {
    id: crypto.randomUUID(),
    provider,
    name,
    apiKey,
    models,
    selectedModel: 'auto',
    health
  };
  await api.storage.local.set({ aiKeys: [...keys, key] });
  if (!(stored.settings || {}).activeAiKeyId) {
    await VT.storage.saveSettings({ activeAiKeyId: key.id });
  }
  return { id: key.id, provider, name: key.name, models, selectedModel: 'auto', health };
}

async function getAiKeys() {
  const stored = await api.storage.local.get(['aiKeys']);
  const keys = Array.isArray(stored.aiKeys) ? stored.aiKeys : [];
  return keys.map((key) => ({
    id: key.id,
    provider: key.provider,
    name: key.name,
    maskedKey: `••••${String(key.apiKey || '').slice(-4)}`,
    models: key.models,
    selectedModel: key.selectedModel,
    ...(key.health ? { health: key.health } : {})
  }));
}

async function checkAiKeyHealth(message) {
  const stored = await api.storage.local.get(['aiKeys', 'settings']);
  const keys = Array.isArray(stored.aiKeys) ? stored.aiKeys : [];
  if (!keys.length) return { ok: true, id: '', health: null };
  const targetId = message.id || stored.settings?.activeAiKeyId || keys[0]?.id;
  const targetKey = keys.find((entry) => entry.id === targetId) || keys[0];
  const health = await checkKeyHealth(targetKey, 4000);
  const next = keys.map((entry) => entry.id === targetKey.id ? { ...entry, health } : entry);
  await api.storage.local.set({ aiKeys: next });
  if (health.status !== 'ok') clearAiRouterMemory();
  return { ok: true, id: targetKey.id, health };
}

async function updateAiKey(message) {
  const stored = await api.storage.local.get(['aiKeys']);
  const keys = Array.isArray(stored.aiKeys) ? stored.aiKeys : [];
  const key = keys.find((entry) => entry.id === message.id);
  if (!key) throw new Error('Saved key not found.');
  if (message.action === 'DELETE_AI_KEY') {
    const remaining = keys.filter((entry) => entry.id !== message.id);
    await api.storage.local.set({ aiKeys: remaining });
    clearTranslationCaches();
    const settings = await VT.storage.getSettings();
    if (settings.activeAiKeyId === message.id) {
      await VT.storage.saveSettings(activeKeySettingsAfterDeletion(settings, remaining));
    }
    return { ok: true };
  }
  const normalizedModel = String(message.model || 'auto').trim().toLowerCase() === 'auto'
    ? 'auto'
    : String(message.model).trim();
  if (normalizedModel !== 'auto' && !key.models.some((model) => model.id === normalizedModel)) {
    throw new Error('That model is not available for this key.');
  }
  const next = keys.map((entry) => entry.id === message.id
    ? { ...entry, selectedModel: normalizedModel }
    : entry);
  await api.storage.local.set({ aiKeys: next });
  return { ok: true };
}

function safeReply(sendResponse, payload) {
  try {
    sendResponse(payload);
  } catch {
    // Caller tab may close or navigate away before async translation completes.
  }
}

function replyAsync(sendResponse, promise, mapOk = (res) => res, secrets = []) {
  promise.then(
    (res) => safeReply(sendResponse, mapOk(res)),
    (error) => safeReply(sendResponse, { ok: false, error: sanitizeErrorMessage(error, secrets) })
  );
  return true;
}

api.runtime.onMessage.addListener((message, sender, sendResponse) => {
  if (sender?.id !== api.runtime.id) {
    safeReply(sendResponse, { ok: false, error: 'Unauthorized message sender.' });
    return false;
  }
  const action = message?.action;
  if (action === 'GET_AI_KEYS') {
    return replyAsync(sendResponse, getAiKeys(), (keys) => ({ ok: true, keys }));
  }
  if (action === 'ADD_AI_KEY') {
    return replyAsync(sendResponse, queueAddAiKey(message), (key) => ({ ok: true, key }), [message.apiKey]);
  }
  if (action === VT.ACTIONS.CHECK_AI_KEY_HEALTH) {
    return replyAsync(sendResponse, checkAiKeyHealth(message));
  }
  if (action === 'DELETE_AI_KEY' || action === 'SET_AI_KEY_MODEL') {
    return replyAsync(sendResponse, updateAiKey(message));
  }
  if (action === VT.ACTIONS.DESKTOP_HEARTBEAT) {
    handleContentHeartbeat(message, sender);
    safeReply(sendResponse, { ok: true });
    return false;
  }
  if (action !== VT.ACTIONS.TRANSLATE_TEXT) return false;
  return replyAsync(sendResponse, handleTranslateText(message));
});
