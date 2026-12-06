const MAX_ENTRIES = 500;
const store = new Map();

export function makeCacheKey({ text, sourceLang = 'auto', targetLang, formality = 'casual', mode = 'free' }) {
  return `${mode}::${targetLang}::${sourceLang}::${formality}::${text}`;
}

export function getCached(key) {
  if (!store.has(key)) return null;
  const value = store.get(key);
  // Refresh LRU order on read.
  store.delete(key);
  store.set(key, value);
  return value;
}

export function setCached(key, value) {
  if (store.has(key)) {
    store.delete(key);
  } else if (store.size >= MAX_ENTRIES) {
    const oldestKey = store.keys().next().value;
    store.delete(oldestKey);
  }
  store.set(key, value);
}

export function clearCache() {
  store.clear();
}
