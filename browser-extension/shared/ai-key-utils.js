(function (root) {
  'use strict';

  const VT = root.VT || (root.VT = {});
  const PREFIXES = [
    ['gemini', /^AIza[0-9A-Za-z_-]{20,}$/],
    ['gemini', /^AQ\./],
    ['groq', /^gsk_/],
    ['openrouter', /^sk-or-/],
    ['anthropic', /^sk-ant-/],
    ['openai', /^sk-(?:proj-)?/]
  ];

  function sanitizeApiKey(rawKey) {
    if (typeof rawKey !== 'string') return '';
    return rawKey.trim().replace(/^["']|["']$/g, '').trim();
  }

  function detectProvider(rawKey) {
    const apiKey = sanitizeApiKey(rawKey);
    if (!apiKey) return null;
    return PREFIXES.find(([, prefix]) => prefix.test(apiKey))?.[0] || null;
  }

  function validateUniqueCustomName(rawName, savedKeys = []) {
    const name = typeof rawName === 'string' ? rawName.trim() : '';
    if (!name) throw new Error('Enter a custom name.');
    const normalizedName = name.toLowerCase();
    if (savedKeys.some((key) => typeof key.name === 'string' && key.name.trim().toLowerCase() === normalizedName)) {
      throw new Error('This name is already used. Choose a different name.');
    }
    return name;
  }

  VT.aiKeyUtils = { sanitizeApiKey, detectProvider, validateUniqueCustomName };
})(globalThis);
