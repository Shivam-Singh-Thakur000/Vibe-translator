import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  checkKeyHealth,
  classifyKeyError,
  detectProvider,
  clearAiRouterMemory,
  fetchProviderModels,
  INCOMING_SYSTEM_PROMPT,
  maxOutputTokensForLength,
  MAX_MODEL_ATTEMPTS,
  OUTGOING_SYSTEM_PROMPT,
  orderModelsForKey,
  parseAiTranslation,
  rankModels,
  resolveKeyDetails,
  sanitizeApiKey,
  splitTranslationText,
  stitchTranslationChunks,
  translateWithFailover,
  translateWithModel
} from '../background/ai-router.js';

const extRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

test('long text is chunked at clean boundaries and stitched without losing separators', () => {
  const text = `${'First sentence. '.repeat(100)}\n\n${'Second sentence. '.repeat(111)}ending end.`;
  assert.equal(text.length, 3500);
  const chunks = splitTranslationText(text);
  assert.equal(chunks.length, 2);
  assert.ok(chunks.every((chunk) => chunk.text.length <= 1900));
  assert.equal(stitchTranslationChunks(chunks, chunks.map((chunk) => chunk.text)), text);
  assert.equal(stitchTranslationChunks(chunks, ['part one', 'part two']), 'part one\n\npart two');
});

test('output token budget stays small for chat and scales up for longer chunks', () => {
  assert.equal(maxOutputTokensForLength(300), 200);
  assert.ok(maxOutputTokensForLength(301) > 200);
  assert.equal(maxOutputTokensForLength(1900), 2048);
  assert.equal(maxOutputTokensForLength(10000), 2048);
});

test('known key prefixes map to providers and unknown keys are never probed', async () => {
  const geminiKey = `AIzaSy${'A'.repeat(33)}`;
  assert.equal(geminiKey.length, 39);
  assert.equal(detectProvider(geminiKey), 'gemini');
  assert.equal(detectProvider(`\n  "${geminiKey}" \r\n`), 'gemini');
  assert.equal(sanitizeApiKey(`\n  "${geminiKey}" \r\n`), geminiKey);
  const aqKey = `AQ.${'A'.repeat(37)}`;
  assert.equal(detectProvider(aqKey), 'gemini');
  assert.deepEqual(resolveKeyDetails(aqKey, '', '', []), {
    apiKey: aqKey,
    provider: 'gemini',
    name: 'Gemini'
  });
  assert.equal(detectProvider(`" ${aqKey} "\n`), 'gemini');
  assert.equal(detectProvider('gsk_example'), 'groq');
  assert.equal(detectProvider('sk-or-v1-example'), 'openrouter');
  assert.equal(detectProvider('sk-ant-example'), 'anthropic');
  assert.equal(detectProvider('sk-proj-example'), 'openai');
  assert.equal(detectProvider('sk-example'), 'openai');
  assert.equal(detectProvider('custom-example'), null);

  const originalFetch = globalThis.fetch;
  let fetchCount = 0;
  let probedUrl = '';
  let authorization = '';
  globalThis.fetch = async (url, options) => {
    fetchCount++;
    probedUrl = String(url);
    authorization = options.headers.Authorization;
    return {
      ok: true,
      json: async () => ({ data: [{ id: 'llama-fast' }, { id: 'text-embedding-3-small' }] })
    };
  };
  try {
    await assert.rejects(fetchProviderModels(undefined, 'custom-example'), /Unsupported provider/);
    assert.deepEqual(await fetchProviderModels('groq', 'gsk_test-key'), [
      { id: 'llama-fast', name: 'llama-fast', rank: 140 }
    ]);
    assert.equal(fetchCount, 1);
    assert.equal(probedUrl, 'https://api.groq.com/openai/v1/models');
    assert.equal(authorization, 'Bearer gsk_test-key');
  } finally {
    globalThis.fetch = originalFetch;
  }

  const popup = fs.readFileSync(path.join(extRoot, 'popup/popup.html'), 'utf8');
  assert.doesNotMatch(popup, /base\s*url|provider\s*select/i);
  assert.match(popup, /id="manual-key-fields"[^>]*hidden/);
});

test('unknown keys require an explicit provider and a unique custom name', () => {
  const key = resolveKeyDetails('"custom-example"', 'openrouter', 'Work AI', []);
  assert.deepEqual(key, {
    apiKey: 'custom-example',
    provider: 'openrouter',
    name: 'Work AI'
  });
  assert.throws(
    () => resolveKeyDetails('custom-example', 'openrouter', '  work ai ', [{ name: 'Work AI' }]),
    { message: 'This name is already used. Choose a different name.' }
  );
  assert.throws(
    () => resolveKeyDetails('custom-example', '', 'Other key', []),
    /Choose a provider/
  );
});

test('duplicate sanitized API keys are rejected while distinct same-provider keys remain valid', () => {
  const savedKeys = [{
    provider: 'gemini',
    name: 'Gemini',
    apiKey: 'AIzaSyFirstKey_123456789012345'
  }];
  assert.throws(
    () => resolveKeyDetails(' \n "AIzaSyFirstKey_123456789012345" \r\n', '', '', savedKeys),
    { message: 'This API key is already added.' }
  );
  assert.deepEqual(
    resolveKeyDetails('AIzaSySecondKey_123456789012345', '', '', savedKeys),
    {
      apiKey: 'AIzaSySecondKey_123456789012345',
      provider: 'gemini',
      name: 'Gemini'
    }
  );
});

test('model ranking prefers fast chat models and manual selection is attempted first', () => {
  const models = rankModels([
    { id: 'gpt-4o' },
    { id: 'gpt-4o-mini' },
    { id: 'text-embedding-3-small' },
    { id: 'o3' }
  ]);
  assert.equal(models[0].id, 'gpt-4o-mini');
  assert.equal(models.some((model) => model.id.includes('embedding')), false);

  const ordered = orderModelsForKey({
    selectedModel: 'gpt-4o',
    models: [{ id: 'gpt-4o-mini' }, { id: 'gpt-4o' }]
  });
  assert.deepEqual(ordered.map((model) => model.id), ['gpt-4o', 'gpt-4o-mini']);
  assert.deepEqual(
    orderModelsForKey({ selectedModel: 'auto', models: [{ id: 'gpt-4o' }, { id: 'gpt-4o-mini' }] })
      .map((model) => model.id),
    ['gpt-4o-mini', 'gpt-4o']
  );

  const geminiModels = rankModels([
    { id: 'gemini-2.5-pro' },
    { id: 'gemini-2.0-flash' },
    { id: 'gemini-2.5-flash' },
    { id: 'gemini-2.0-flash-lite' },
    { id: 'gemini-2.5-flash-lite' },
    { id: 'gemini-2.5-thinking-exp' }
  ], 'gemini');
  assert.deepEqual(geminiModels.slice(0, 4).map((model) => model.id), [
    'gemini-2.5-flash-lite',
    'gemini-2.0-flash-lite',
    'gemini-2.5-flash',
    'gemini-2.0-flash'
  ]);
  assert.ok(geminiModels.findIndex((model) => model.id === 'gemini-2.5-pro') > 3);

  assert.deepEqual(rankModels([
    { id: 'llama-3.3-70b-versatile' },
    { id: 'llama-3.1-8b-instant' }
  ], 'groq').map((model) => model.id), [
    'llama-3.1-8b-instant',
    'llama-3.3-70b-versatile'
  ]);
  assert.deepEqual(rankModels([
    { id: 'gpt-4o-mini' },
    { id: 'gpt-4.1-mini' },
    { id: 'gpt-4o' }
  ], 'openai').slice(0, 2).map((model) => model.id), [
    'gpt-4.1-mini',
    'gpt-4o-mini'
  ]);
});

test('AI failover tries models, then keys, then Free Mode', async () => {
  const attempts = [];
  const result = await translateWithFailover({
    keys: [
      { id: 'first', provider: 'openai', selectedModel: 'manual', models: [{ id: 'manual' }, { id: 'auto-fast' }] },
      { id: 'second', provider: 'groq', selectedModel: 'auto', models: [{ id: 'backup' }] }
    ],
    request: { text: 'hola', targetLang: 'en' },
    translateModel: async (key, model) => {
      attempts.push(`${key.id}:${model.id}`);
      if (key.id === 'second') return { translation: 'hello', engine: 'groq' };
      throw new Error('429 quota or model error');
    },
    freeTranslate: async () => {
      throw new Error('Free mode should not be needed after a successful key');
    }
  });
  assert.deepEqual(attempts, ['first:manual', 'first:auto-fast', 'second:backup']);
  assert.equal(result.translation, 'hello');
  assert.equal(result.fallbackUsed, false);

  const fallback = await translateWithFailover({
    keys: [{ id: 'one', models: [{ id: 'only' }], selectedModel: 'auto' }],
    request: {},
    translateModel: async () => { throw new Error('429'); },
    freeTranslate: async () => ({ translation: 'free translation', engine: 'google' })
  });
  assert.equal(fallback.translation, 'free translation');
  assert.equal(fallback.modelTag, 'Free · Backup');
  assert.equal(fallback.fallbackUsed, true);

  const noKeyFallback = await translateWithFailover({
    keys: [],
    request: {},
    translateModel: async () => assert.fail('No model should be attempted without keys'),
    freeTranslate: async () => ({ translation: 'free translation', engine: 'google' })
  });
  assert.equal(noKeyFallback.modelTag, 'Free · No key');
  assert.equal(noKeyFallback.fallbackUsed, true);
});

test('AI failover stops after the configured total model-attempt cap', async () => {
  clearAiRouterMemory();
  let attempts = 0;
  let freeFallbacks = 0;
  const result = await translateWithFailover({
    keys: [{
      id: 'capped-key',
      provider: 'openai',
      selectedModel: 'auto',
      models: Array.from({ length: 8 }, (_value, index) => ({ id: `test-model-${index}` }))
    }],
    request: { text: 'hello', targetLang: 'es' },
    translateModel: async () => {
      attempts++;
      throw new Error('model unavailable');
    },
    freeTranslate: async () => {
      freeFallbacks++;
      return { translation: 'hola', engine: 'google' };
    }
  });
  assert.equal(MAX_MODEL_ATTEMPTS, 4);
  assert.equal(attempts, MAX_MODEL_ATTEMPTS);
  assert.equal(freeFallbacks, 1);
  assert.equal(result.translation, 'hola');
  assert.equal(result.modelTag, 'Free · Backup');
  clearAiRouterMemory();
});

test('auto mode remembers a working model and cools down rate-limited models', async () => {
  clearAiRouterMemory();
  const attempts = [];
  const key = {
    id: 'fast-key',
    provider: 'gemini',
    selectedModel: 'auto',
    models: [
      { id: 'gemini-2.5-flash-lite' },
      { id: 'gemini-2.0-flash-lite' },
      { id: 'gemini-2.5-flash' }
    ]
  };
  const run = (text) => translateWithFailover({
    keys: [key],
    request: { text, targetLang: 'es', direction: 'incoming' },
    translateModel: async (_key, model) => {
      attempts.push(model.id);
      if (text === 'first' && model.id === 'gemini-2.5-flash-lite') {
        throw Object.assign(new Error('rate limited'), { status: 429 });
      }
      return { translation: 'hola', model: model.id };
    },
    freeTranslate: async () => ({ translation: 'free' })
  });

  await run('first');
  await run('second');
  assert.deepEqual(attempts, [
    'gemini-2.5-flash-lite',
    'gemini-2.0-flash-lite',
    'gemini-2.0-flash-lite'
  ]);
  clearAiRouterMemory();
});

test('Auto mode never sends "auto", prioritizes live models over preview aliases, and cycles on 404/429 before Free fallback', async () => {
  clearAiRouterMemory();
  const originalFetch = globalThis.fetch;
  const originalWarn = console.warn;
  const warnings = [];
  const calledUrls = [];
  const secret = 'AIzaSyAutoModeTestSecret00000000';
  console.warn = (...args) => warnings.push(args.join(' '));

  const geminiKey = {
    id: 'gemini-auto-key',
    provider: 'gemini',
    apiKey: secret,
    name: 'Gemini',
    selectedModel: 'Auto',
    models: [
      { id: 'auto' },
      { id: 'gemini-2.5-flash-lite-preview-06-17' },
      { id: 'gemini-2.5-flash-lite' },
      { id: 'gemini-2.0-flash-lite-001' },
      { id: 'gemini-2.0-flash-lite' },
      { id: 'gemini-2.5-flash' },
      { id: 'gemini-2.0-flash' }
    ]
  };

  const ordered = orderModelsForKey(geminiKey);
  assert.equal(ordered.some((m) => m.id.toLowerCase() === 'auto'), false);
  assert.deepEqual(ordered.slice(0, 4).map((m) => m.id), [
    'gemini-2.5-flash-lite',
    'gemini-2.0-flash-lite',
    'gemini-2.5-flash',
    'gemini-2.0-flash'
  ]);

  await assert.rejects(
    translateWithModel(geminiKey, { id: 'auto' }, { text: 'hi', targetLang: 'es' }),
    /unresolved "auto"/
  );

  globalThis.fetch = async (url) => {
    const strUrl = String(url);
    calledUrls.push(strUrl);
    if (strUrl.includes('gemini-2.5-flash-lite')) {
      return { ok: false, status: 404, text: async () => 'Not found' };
    }
    if (strUrl.includes('gemini-2.0-flash-lite')) {
      return { ok: false, status: 429, text: async () => 'Quota exceeded' };
    }
    return {
      ok: true,
      json: async () => ({
        candidates: [{ content: { parts: [{ text: '{"translation":"hola","tone":"neutral"}' }] } }]
      })
    };
  };

  try {
    const res = await translateWithFailover({
      keys: [geminiKey],
      request: { text: 'hello', targetLang: 'es' },
      freeTranslate: async () => assert.fail('Should not fall back to Free Mode when gemini-2.5-flash succeeds')
    });
    assert.equal(res.fallbackUsed, false);
    assert.equal(res.translation, 'hola');
    assert.equal(calledUrls.some((u) => /\/auto:/i.test(u)), false);
    assert.equal(calledUrls.length, 3);
    assert.match(calledUrls[2], /gemini-2\.5-flash:generateContent/);
    assert.equal(warnings.length, 2);
    assert.match(warnings[0], /gemini-2\.5-flash-lite.*HTTP 404/);
    assert.match(warnings[1], /gemini-2\.0-flash-lite.*HTTP 429/);
    assert.equal(warnings.join('\n').includes(secret), false);

    // Next call remembers gemini-2.5-flash directly
    calledUrls.length = 0;
    const second = await translateWithFailover({
      keys: [geminiKey],
      request: { text: 'world', targetLang: 'es' },
      freeTranslate: async () => assert.fail('Should use remembered working model')
    });
    assert.equal(second.fallbackUsed, false);
    assert.equal(calledUrls.length, 1);
    assert.match(calledUrls[0], /gemini-2\.5-flash:generateContent/);

    // Only falls back to Free Mode if ALL valid models fail
    clearAiRouterMemory();
    globalThis.fetch = async () => ({ ok: false, status: 503, text: async () => 'Unavailable' });
    const fallback = await translateWithFailover({
      keys: [geminiKey],
      request: { text: 'bye', targetLang: 'es' },
      freeTranslate: async () => ({ translation: 'adios', engine: 'google' })
    });
    assert.equal(fallback.fallbackUsed, true);
    assert.equal(fallback.modelTag, 'Free · Backup');
  } finally {
    globalThis.fetch = originalFetch;
    console.warn = originalWarn;
    clearAiRouterMemory();
  }
});

test('AI JSON parser validates translation and extracts detectedSourceLang when present', () => {
  assert.deepEqual(
    parseAiTranslation('{"translation":" Hello ","tone":"playful","vibeNote":"Sarcastic slang"}'),
    { translation: 'Hello', tone: 'playful', vibe_note: 'Sarcastic slang' }
  );
  assert.deepEqual(
    parseAiTranslation('{"translation":"Hi","tone":"warm"}'),
    { translation: 'Hi', tone: 'warm', vibe_note: '' }
  );
  assert.deepEqual(
    parseAiTranslation('{"translation":"Namaste","detectedSourceLang":"Korean","tone":"polite"}'),
    { translation: 'Namaste', tone: 'polite', vibe_note: '', detectedSourceLang: 'Korean' }
  );
  assert.throws(() => parseAiTranslation('not json'), /valid JSON/);
  assert.throws(() => parseAiTranslation('{"tone":"warm"}'), /translation/);
});

test('AI router uses distinct incoming and outgoing system prompts', async () => {
  const originalFetch = globalThis.fetch;
  const requestBodies = [];
  globalThis.fetch = async (_url, options) => {
    requestBodies.push(JSON.parse(options.body));
    return {
      ok: true,
      json: async () => ({
        choices: [{ message: { content: '{"translation":"hola","tone":"warm","vibeNote":""}' } }]
      })
    };
  };
  try {
    const key = { provider: 'openai', apiKey: 'sk-test', name: 'OpenAI' };
    const model = { id: 'gpt-4o-mini', name: 'GPT-4o mini' };
    await translateWithModel(key, model, {
      text: 'Hello',
      targetLang: 'es',
      formality: 'polite',
      direction: 'incoming'
    });
    await translateWithModel(key, model, {
      text: 'See you soon',
      targetLang: 'es',
      formality: 'casual',
      direction: 'outgoing'
    });
    assert.equal(requestBodies[0].messages[0].content, INCOMING_SYSTEM_PROMPT);
    assert.match(INCOMING_SYSTEM_PROMPT, /detectedSourceLang/);
    assert.equal(requestBodies[1].messages[0].content, OUTGOING_SYSTEM_PROMPT);
    assert.match(requestBodies[1].messages[1].content, /Formality: casual/);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('Gemini 2.5 requests disable thinking and remember when that config is rejected', async () => {
  clearAiRouterMemory();
  const originalFetch = globalThis.fetch;
  const requestBodies = [];
  let fetchCount = 0;
  globalThis.fetch = async (_url, options) => {
    fetchCount++;
    requestBodies.push(JSON.parse(options.body));
    if (fetchCount === 1) {
      return {
        ok: false,
        status: 400,
        text: async () => '{"error":{"message":"Unknown field thinkingConfig"}}'
      };
    }
    return {
      ok: true,
      json: async () => ({
        candidates: [{ content: { parts: [{ text: '{"translation":"hola","tone":"warm","vibeNote":""}' }] } }]
      })
    };
  };
  try {
    const key = { provider: 'gemini', apiKey: 'AIza-test', name: 'Gemini' };
    const model = { id: 'gemini-2.5-flash-lite', name: 'Gemini 2.5 Flash Lite' };
    const request = { text: 'Hello', targetLang: 'es', direction: 'incoming' };
    await translateWithModel(key, model, request);
    assert.deepEqual(requestBodies[0].generationConfig.thinkingConfig, { thinkingBudget: 0 });
    assert.equal(requestBodies[0].generationConfig.maxOutputTokens, 200);
    assert.equal(requestBodies[0].generationConfig.temperature, 0.2);
    assert.equal(requestBodies[0].generationConfig.responseMimeType, 'application/json');
    assert.equal(requestBodies[1].generationConfig.thinkingConfig, undefined);

    await translateWithModel(key, model, request);
    assert.equal(fetchCount, 3);
    assert.equal(requestBodies[2].generationConfig.thinkingConfig, undefined);

    await translateWithModel(key, model, { ...request, text: 'x'.repeat(1900) });
    assert.equal(requestBodies[3].generationConfig.maxOutputTokens, 2048);
  } finally {
    globalThis.fetch = originalFetch;
    clearAiRouterMemory();
  }
});

test('parseAiTranslation handles markdown code fences, trailing prose, and missing optional fields', () => {
  assert.deepEqual(
    parseAiTranslation('```json\n{"translation":"Hola amigo","tone":"warm"}\n```\nHope that helps!'),
    { translation: 'Hola amigo', tone: 'warm', vibe_note: '' }
  );
  assert.deepEqual(
    parseAiTranslation('Here is your JSON: {"translatedText":"Namaste","tone":"casual"} end.'),
    { translation: 'Namaste', tone: 'casual', vibe_note: '' }
  );
});

test('key health detection stops on revoked keys, tracks quota limits, and persists health on failover', async () => {
  clearAiRouterMemory();
  const originalFetch = globalThis.fetch;
  try {
    globalThis.fetch = async () => ({
      ok: false,
      status: 400,
      text: async () => '{"error":{"status":"INVALID_ARGUMENT","message":"API_KEY_INVALID"}}'
    });
    const invalidHealth = await checkKeyHealth({ provider: 'gemini', apiKey: 'AIza-revoked' });
    assert.equal(invalidHealth.status, 'invalid');

    let calls = 0;
    let recordedUpdates = null;
    const failoverInvalid = await translateWithFailover({
      mode: 'ai',
      keys: [{
        id: 'revoked-key',
        provider: 'gemini',
        apiKey: 'AIza-revoked',
        name: 'Gemini',
        models: [{ id: 'gemini-2.5-flash' }, { id: 'gemini-2.0-flash' }],
        selectedModel: 'auto'
      }],
      request: { text: 'hello', targetLang: 'es' },
      translateModel: async () => {
        calls++;
        const err = new Error('Provider HTTP 400: API_KEY_INVALID');
        err.status = 400;
        throw err;
      },
      freeTranslate: async () => ({ translation: 'hola', engine: 'google', detectedLang: 'en' }),
      onKeyHealthChange: (updates) => { recordedUpdates = updates; }
    });
    assert.equal(calls, 1, 'Must stop immediately on invalid key instead of looping remaining models');
    assert.equal(recordedUpdates.get('revoked-key').status, 'invalid');
    assert.equal(failoverInvalid.modelTag, 'Free · Backup (API key invalid)');

    globalThis.fetch = async () => ({
      ok: false,
      status: 429,
      text: async () => '{"error":{"status":"RESOURCE_EXHAUSTED","message":"Quota exceeded"}}'
    });
    const quotaHealth = await checkKeyHealth({ provider: 'gemini', apiKey: 'AIza-quota' });
    assert.equal(quotaHealth.status, 'quota_exceeded');
    assert.equal(classifyKeyError({ status: 403, message: 'Forbidden' }).status, 'invalid');

    const failoverQuota = await translateWithFailover({
      mode: 'ai',
      keys: [{
        id: 'quota-key',
        provider: 'gemini',
        apiKey: 'AIza-quota',
        name: 'Gemini',
        models: [{ id: 'gemini-2.5-flash' }],
        selectedModel: 'auto'
      }],
      request: { text: 'hello', targetLang: 'es' },
      translateModel: async () => {
        const err = new Error('Provider HTTP 429: RESOURCE_EXHAUSTED');
        err.status = 429;
        throw err;
      },
      freeTranslate: async () => ({ translation: 'hola', engine: 'google', detectedLang: 'en' }),
      onKeyHealthChange: (updates) => { recordedUpdates = updates; }
    });
    assert.equal(recordedUpdates.get('quota-key').status, 'quota_exceeded');
    assert.equal(failoverQuota.modelTag, 'Free · Backup (Limit reached)');
  } finally {
    globalThis.fetch = originalFetch;
    clearAiRouterMemory();
  }
});

test('identical AI translations are served from the in-memory cache', async () => {
  clearAiRouterMemory();
  const originalFetch = globalThis.fetch;
  let fetchCount = 0;
  globalThis.fetch = async (url) => {
    fetchCount++;
    assert.match(String(url), /\/chat\/completions$/);
    return {
      ok: true,
      json: async () => ({
        choices: [{ message: { content: '{"translation":"hola","tone":"warm","vibeNote":""}' } }]
      })
    };
  };
  try {
    const options = {
      mode: 'ai',
      keys: [{
        id: 'cache-key',
        provider: 'openai',
        apiKey: 'sk-test',
        name: 'OpenAI',
        models: [{ id: 'gpt-4o-mini' }],
        selectedModel: 'auto'
      }],
      request: { text: 'Hello', sourceLang: 'en', targetLang: 'es', direction: 'incoming' },
      freeTranslate: async () => ({ translation: 'free', engine: 'google' })
    };
    const first = await translateWithFailover(options);
    const repeated = await translateWithFailover(options);
    assert.equal(first.cached, false);
    assert.equal(repeated.cached, true);
    assert.equal(repeated.translation, 'hola');
    assert.equal(fetchCount, 1);
  } finally {
    globalThis.fetch = originalFetch;
    clearAiRouterMemory();
  }
});
