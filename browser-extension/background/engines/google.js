const GTX_BASE = 'https://translate.googleapis.com/translate_a/single';
const TIMEOUT_MS = 8000;

export function parseGoogleResponse(data, fallbackSourceLang = 'auto', options = {}) {
  if (!Array.isArray(data) || !Array.isArray(data[0])) {
    throw new Error('Malformed Google Translate response');
  }

  const translation = data[0]
    .filter((seg) => Array.isArray(seg) && typeof seg[0] === 'string')
    .map((seg) => seg[0])
    .join('')
    .trim();

  if (!translation) {
    throw new Error('Empty Google Translate result');
  }

  let outputText = translation;
  if (options.romanize) {
    const romanized = data[0]
      .filter((seg) => Array.isArray(seg) && seg[0] === null && typeof seg[2] === 'string')
      .map((seg) => seg[2].trim())
      .filter(Boolean)
      .join(' ')
      .trim();
    if (romanized) {
      outputText = romanized;
    }
  }

  const detectedLang =
    (typeof data[2] === 'string' && data[2]) ||
    (Array.isArray(data[8]) && Array.isArray(data[8][0]) && typeof data[8][0][0] === 'string' && data[8][0][0]) ||
    fallbackSourceLang;

  return { translation: outputText, detectedLang };
}

export async function translateWithGoogle({ text, sourceLang = 'auto', targetLang, romanize = false }) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);

  try {
    const dtParams = romanize ? '&dt=t&dt=rm' : '&dt=t';
    const baseParams = `client=gtx&sl=${encodeURIComponent(sourceLang)}&tl=${encodeURIComponent(targetLang)}${dtParams}`;
    let response;

    if (text.length <= 1200) {
      const url = `${GTX_BASE}?${baseParams}&q=${encodeURIComponent(text)}`;
      response = await fetch(url, { method: 'GET', signal: controller.signal });
    } else {
      const url = `${GTX_BASE}?${baseParams}`;
      response = await fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded;charset=UTF-8' },
        body: new URLSearchParams({ q: text }).toString(),
        signal: controller.signal
      });
    }

    if (!response.ok) {
      throw new Error(`Google Translate HTTP ${response.status}`);
    }

    const data = await response.json();
    const { translation, detectedLang } = parseGoogleResponse(data, sourceLang, { romanize });
    return { translation, detectedLang, engine: 'google' };
  } finally {
    clearTimeout(timer);
  }
}
