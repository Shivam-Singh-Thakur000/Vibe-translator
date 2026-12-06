const AUTH_URL = 'https://edge.microsoft.com/translate/auth';
const TRANSLATE_URL = 'https://api-edge.cognitive.microsofttranslator.com/translate';
const TIMEOUT_MS = 8000;

let cachedToken = '';
let tokenExpiryMs = 0;

export function toBingLang(code) {
  if (!code || code === 'auto') return '';
  if (code === 'hinglish') return 'hi';
  if (code === 'zh-CN') return 'zh-Hans';
  if (code === 'zh-TW') return 'zh-Hant';
  return code;
}

export function fromBingLang(code) {
  if (code === 'zh-Hans') return 'zh-CN';
  if (code === 'zh-Hant') return 'zh-TW';
  return code;
}

function parseJwtExpiryMs(token) {
  try {
    const payload = token.split('.')[1];
    if (!payload) return 0;
    const padded = payload.replace(/-/g, '+').replace(/_/g, '/');
    const json = JSON.parse(atob(padded));
    return typeof json.exp === 'number' ? json.exp * 1000 - 60000 : 0;
  } catch {
    return 0;
  }
}

async function getAuthToken(forceRefresh = false) {
  if (!forceRefresh && cachedToken && Date.now() < tokenExpiryMs) {
    return cachedToken;
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
  try {
    const res = await fetch(AUTH_URL, { method: 'GET', signal: controller.signal });
    if (!res.ok) {
      throw new Error(`Bing auth HTTP ${res.status}`);
    }
    const token = (await res.text()).trim();
    if (!token) {
      throw new Error('Empty Bing auth token');
    }
    cachedToken = token;
    tokenExpiryMs = parseJwtExpiryMs(token) || Date.now() + 7 * 60 * 1000;
    return token;
  } finally {
    clearTimeout(timer);
  }
}

export function parseBingResponse(data, fallbackSourceLang = 'auto') {
  const entry = Array.isArray(data) ? data[0] : null;
  const translation = entry?.translations?.[0]?.text?.trim();
  if (!translation) {
    throw new Error('Empty Bing Translate result');
  }
  const rawDetected = entry?.detectedLanguage?.language;
  const detectedLang = rawDetected ? fromBingLang(rawDetected) : fallbackSourceLang;
  return { translation, detectedLang };
}

async function requestBingTranslate(text, sourceLang, targetLang, token) {
  const to = toBingLang(targetLang);
  const from = toBingLang(sourceLang);
  const query = `api-version=3.0&to=${encodeURIComponent(to)}${from ? `&from=${encodeURIComponent(from)}` : ''}`;

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
  try {
    return await fetch(`${TRANSLATE_URL}?${query}`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${token}`,
        'Content-Type': 'application/json'
      },
      body: JSON.stringify([{ Text: text }]),
      signal: controller.signal
    });
  } finally {
    clearTimeout(timer);
  }
}

export async function translateWithBing({ text, sourceLang = 'auto', targetLang }) {
  let token = await getAuthToken(false);
  let res = await requestBingTranslate(text, sourceLang, targetLang, token);

  if (res.status === 401 || res.status === 403) {
    cachedToken = '';
    tokenExpiryMs = 0;
    token = await getAuthToken(true);
    res = await requestBingTranslate(text, sourceLang, targetLang, token);
  }

  if (!res.ok) {
    throw new Error(`Bing Translate HTTP ${res.status}`);
  }

  const data = await res.json();
  const { translation, detectedLang } = parseBingResponse(data, sourceLang);
  return { translation, detectedLang, engine: 'bing' };
}
