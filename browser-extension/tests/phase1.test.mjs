import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import zlib from 'node:zlib';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const extRoot = path.resolve(__dirname, '..');

function decodePngPixels(buffer) {
  assert.equal(buffer.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10])), true, 'Valid PNG signature');
  let offset = 8;
  let width = 0;
  let height = 0;
  let colorType = 0;
  const idatParts = [];
  while (offset < buffer.length) {
    const len = buffer.readUInt32BE(offset);
    const type = buffer.subarray(offset + 4, offset + 8).toString('ascii');
    const data = buffer.subarray(offset + 8, offset + 8 + len);
    if (type === 'IHDR') {
      width = data.readUInt32BE(0);
      height = data.readUInt32BE(4);
      colorType = data[9];
    } else if (type === 'IDAT') {
      idatParts.push(data);
    } else if (type === 'IEND') {
      break;
    }
    offset += 12 + len;
  }
  const inflated = zlib.inflateSync(Buffer.concat(idatParts));
  const bpp = colorType === 6 ? 4 : 3;
  const stride = width * bpp;
  const rgba = Buffer.alloc(width * height * bpp);
  for (let y = 0; y < height; y++) {
    const filter = inflated[y * (stride + 1)];
    const rowIn = y * (stride + 1) + 1;
    const rowOut = y * stride;
    for (let x = 0; x < stride; x++) {
      const raw = inflated[rowIn + x];
      const a = x >= bpp ? rgba[rowOut + x - bpp] : 0;
      const b = y > 0 ? rgba[rowOut - stride + x] : 0;
      const c = (x >= bpp && y > 0) ? rgba[rowOut - stride + x - bpp] : 0;
      let val = raw;
      if (filter === 1) val = (raw + a) & 255;
      else if (filter === 2) val = (raw + b) & 255;
      else if (filter === 3) val = (raw + ((a + b) >> 1)) & 255;
      else if (filter === 4) {
        const p = a + b - c;
        const pa = Math.abs(p - a), pb = Math.abs(p - b), pc = Math.abs(p - c);
        val = (raw + (pa <= pb && pa <= pc ? a : (pb <= pc ? b : c))) & 255;
      }
      rgba[rowOut + x] = val;
    }
  }
  return { width, height, bpp, pixels: rgba };
}

test('manifest.json is valid MV3 and all referenced files & monochrome PNG icons exist', () => {
  const manifest = JSON.parse(fs.readFileSync(path.join(extRoot, 'manifest.json'), 'utf8'));
  assert.equal(manifest.manifest_version, 3);

  const filesToCheck = [
    manifest.background.service_worker,
    manifest.action.default_popup,
    ...Object.values(manifest.icons),
    ...Object.values(manifest.action.default_icon),
    ...manifest.content_scripts.flatMap((cs) => [...(cs.js || []), ...(cs.css || [])])
  ];

  for (const rel of filesToCheck) {
    assert.ok(fs.existsSync(path.join(extRoot, rel)), `Missing referenced file: ${rel}`);
  }

  assert.equal(manifest.commands['translate-reply-draft'].suggested_key.default, 'Ctrl+Shift+Space');
  assert.equal(manifest.commands['translate-reply-draft'].suggested_key.mac, 'Command+Shift+Space');

  for (const [sizeKey, rel] of Object.entries(manifest.icons)) {
    assert.equal(manifest.action.default_icon[sizeKey], rel);
    const decoded = decodePngPixels(fs.readFileSync(path.join(extRoot, rel)));
    const expected = Number(sizeKey);
    assert.equal(decoded.width, expected, `Icon ${rel} width mismatch`);
    assert.equal(decoded.height, expected, `Icon ${rel} height mismatch`);
    let hasVisibleChalk = false;
    let filledPixels = 0;
    const totalPixels = expected * expected;
    for (let i = 0; i < decoded.pixels.length; i += decoded.bpp) {
      const r = decoded.pixels[i];
      const g = decoded.pixels[i + 1];
      const b = decoded.pixels[i + 2];
      const a = decoded.bpp === 4 ? decoded.pixels[i + 3] : 255;
      if (a > 20) {
        filledPixels++;
        assert.equal((b - r) > 15 || (g - r) > 15, false, `Unexpected blue/cyan pixel rgb(${r},${g},${b}) in ${rel}`);
        if (r > 200 && g > 200 && b > 200) hasVisibleChalk = true;
      }
    }
    const coverage = filledPixels / totalPixels;
    assert.ok(coverage >= 0.85, `Expected full-bleed icon ${rel} >= 85% coverage, got ${(coverage * 100).toFixed(1)}%`);
    assert.equal(hasVisibleChalk, true, `Expected Chalk White emblem pixels in ${rel}`);
  }
});

test('constants define defaults, expanded languages, ISO mapping, and script fallback', () => {
  const code = fs.readFileSync(path.join(extRoot, 'shared/constants.js'), 'utf8');
  const sandbox = { globalThis: {} };
  sandbox.globalThis = sandbox;
  vm.runInNewContext(code, sandbox);
  assert.equal(sandbox.VT.DEFAULT_SETTINGS.myLang, 'en');
  assert.equal(sandbox.VT.DEFAULT_SETTINGS.replyLang, 'es');
  assert.ok(sandbox.VT.LANGUAGES.length >= 25);
  assert.equal(sandbox.VT.getLanguageName('hinglish'), 'Hinglish');
  assert.equal(sandbox.VT.getLanguageName('ta'), 'Tamil');
  assert.equal(sandbox.VT.resolveSourceLanguage('ko', ''), 'Korean');
  assert.equal(sandbox.VT.resolveSourceLanguage('zh-CN', ''), 'Chinese');
  assert.equal(sandbox.VT.resolveSourceLanguage('zh', ''), 'Chinese');
  assert.equal(sandbox.VT.resolveSourceLanguage('Korean', ''), 'Korean');
  assert.equal(sandbox.VT.resolveSourceLanguage('auto', '안녕하세요'), 'Korean');
  assert.equal(sandbox.VT.resolveSourceLanguage('auto', 'こんにちは'), 'Japanese');
  assert.equal(sandbox.VT.resolveSourceLanguage('', 'नमस्ते'), 'Hindi');
  assert.equal(sandbox.VT.resolveSourceLanguage('auto', '你好世界'), 'Chinese');
  assert.equal(sandbox.VT.resolveSourceLanguage('auto', 'Привет'), 'Russian');
  assert.equal(sandbox.VT.resolveSourceLanguage('auto', 'Hello friend'), 'English');
});

test('selection helpers preserve whitespace and replace editable input cleanly', () => {
  const constantsCode = fs.readFileSync(path.join(extRoot, 'shared/constants.js'), 'utf8');
  const selectionCode = fs.readFileSync(path.join(extRoot, 'content/selection.js'), 'utf8');

  const events = [];
  const fakeInput = {
    tagName: 'TEXTAREA',
    isConnected: true,
    disabled: false,
    readOnly: false,
    value: 'Say hola amigo!',
    selectionStart: 4,
    selectionEnd: 9,
    focus() {},
    setSelectionRange(s, e) {
      this.selectionStart = s;
      this.selectionEnd = e;
    },
    dispatchEvent(evt) {
      events.push(evt.type);
    }
  };

  const noop = () => {};
  const sandbox = {
    globalThis: null,
    chrome: {
      storage: { local: { get: async () => ({}), set: async () => {} }, onChanged: { addListener: noop, removeListener: noop } },
      runtime: { onMessage: { addListener: noop }, sendMessage: async () => ({ ok: true }) }
    },
    document: {
      activeElement: fakeInput,
      addEventListener: noop,
      execCommand: () => false
    },
    window: {
      addEventListener: noop,
      getSelection: () => null
    },
    Event: class { constructor(type) { this.type = type; } },
    InputEvent: class { constructor(type, init) { this.type = type; Object.assign(this, init); } },
    Node: { ELEMENT_NODE: 1 }
  };
  sandbox.globalThis = sandbox;

  vm.runInNewContext(constantsCode, sandbox);
  sandbox.VT.storage = {
    getSettings: async () => ({ ...sandbox.VT.DEFAULT_SETTINGS }),
    onSettingsChanged: noop
  };
  sandbox.VT.ui = {
    isInsideExtensionUI: () => false,
    hideSelectionButton: noop,
    hideTooltip: noop
  };
  vm.runInNewContext(selectionCode, sandbox);

  const { preserveWhitespace, replaceEditableSelection, isTextInputElement, getDraftSnapshot } = sandbox.VT.selectionHelpers;
  assert.equal(isTextInputElement(fakeInput), true);
  assert.equal(preserveWhitespace('  hola ', 'hello'), '  hello ');
  assert.deepEqual(
    { ...getDraftSnapshot() },
    {
      isEditable: true,
      kind: 'input',
      el: fakeInput,
      start: 0,
      end: fakeInput.value.length,
      rawSlice: fakeInput.value,
      text: fakeInput.value,
      originalValue: fakeInput.value
    }
  );

  const ok = replaceEditableSelection(
    { isEditable: true, kind: 'input', el: fakeInput, start: 4, end: 9, rawSlice: 'hola ' },
    'hello'
  );
  assert.equal(ok, true);
  assert.equal(fakeInput.value, 'Say hello amigo!');
  assert.equal(fakeInput.selectionStart, 10);
  assert.deepEqual(events, ['input', 'change']);
  assert.equal(replaceEditableSelection({ isEditable: false }, 'hello'), false);
});

test('ui helpers clamp tooltip position and resize bounds within viewport', () => {
  const constantsCode = fs.readFileSync(path.join(extRoot, 'shared/constants.js'), 'utf8');
  const uiCode = fs.readFileSync(path.join(extRoot, 'content/ui.js'), 'utf8');

  const sandbox = {
    globalThis: null,
    window: { innerWidth: 800, innerHeight: 600, matchMedia: () => ({ matches: false }) },
    document: { documentElement: { appendChild: () => {} } }
  };
  sandbox.globalThis = sandbox;
  vm.runInNewContext(constantsCode, sandbox);
  vm.runInNewContext(uiCode, sandbox);

  const { clampPosition, clampTooltipSize } = sandbox.VT.uiHelpers;
  assert.deepEqual({ ...clampPosition(-20, 999, 240, 120) }, { left: 8, top: 472 });
  assert.deepEqual({ ...clampTooltipSize(100, 50, 100, 100) }, { width: 220, height: 110 });
  assert.deepEqual({ ...clampTooltipSize(900, 900, 500, 350) }, { width: 292, height: 242 });
  assert.deepEqual({ ...clampTooltipSize(900, 900, 20, 20) }, { width: 640, height: 520 });
});

test('Google parser joins segments, extracts detected language, and supports Hinglish transliteration', async () => {
  const { parseGoogleResponse } = await import('../background/engines/google.js');
  const parsed = parseGoogleResponse(
    [
      [
        ['Hello ', 'Hola ', null, null, 1],
        ['world', 'mundo', null, null, 1]
      ],
      null,
      'es'
    ],
    'auto'
  );
  assert.deepEqual(parsed, { translation: 'Hello world', detectedLang: 'es' });

  const hinglish = parseGoogleResponse(
    [
      [
        ['आप कैसे हैं?', 'How are you?', null, null, 10],
        [null, null, 'aap kaise hain?', 'How are you?']
      ],
      null,
      'en'
    ],
    'auto',
    { romanize: true }
  );
  assert.deepEqual(hinglish, { translation: 'aap kaise hain?', detectedLang: 'en' });

  // Clean fallback to Hindi script if transliteration segment is absent
  const missingRm = parseGoogleResponse(
    [[['नमस्ते', 'Hello', null, null, 10]], null, 'en'],
    'auto',
    { romanize: true }
  );
  assert.deepEqual(missingRm, { translation: 'नमस्ते', detectedLang: 'en' });

  assert.throws(() => parseGoogleResponse({}), /Malformed/);
});

test('Bing helpers map Chinese and Hinglish codes and parse responses', async () => {
  const { toBingLang, fromBingLang, parseBingResponse } = await import('../background/engines/bing.js');
  assert.equal(toBingLang('auto'), '');
  assert.equal(toBingLang('hinglish'), 'hi');
  assert.equal(toBingLang('zh-CN'), 'zh-Hans');
  assert.equal(fromBingLang('zh-Hant'), 'zh-TW');

  const parsed = parseBingResponse([
    {
      detectedLanguage: { language: 'zh-Hans', score: 1.0 },
      translations: [{ text: 'Good morning', to: 'en' }]
    }
  ]);
  assert.deepEqual(parsed, { translation: 'Good morning', detectedLang: 'zh-CN' });
});

test('cache evicts oldest entry beyond max capacity', async () => {
  const { makeCacheKey, getCached, setCached, clearCache } = await import('../background/cache.js');
  clearCache();
  for (let i = 0; i < 501; i++) {
    setCached(makeCacheKey({ text: `msg-${i}`, targetLang: 'en' }), { translation: `t-${i}` });
  }
  assert.equal(getCached(makeCacheKey({ text: 'msg-0', targetLang: 'en' })), null);
  assert.deepEqual(getCached(makeCacheKey({ text: 'msg-500', targetLang: 'en' })), { translation: 't-500' });
  clearCache();
});

test('service-worker routes Google -> Bing fallback and uses session cache', async () => {
  globalThis.chrome = {
    storage: {
      local: {
        get: async () => ({ settings: { enabled: true, myLang: 'en', replyLang: 'es' } }),
        set: async () => {}
      },
      onChanged: { addListener: () => {}, removeListener: () => {} }
    },
    runtime: {
      onInstalled: { addListener: () => {} },
      onMessage: { addListener: () => {} },
      lastError: null
    },
    contextMenus: {
      removeAll: (cb) => cb && cb(),
      create: (_opts, cb) => cb && cb(),
      onClicked: { addListener: () => {} }
    },
    tabs: { sendMessage: async () => {} }
  };

  let fetchCalls = [];
  let failGoogle = false;
  let failBing = false;

  globalThis.fetch = async (url) => {
    fetchCalls.push(String(url));
    if (String(url).includes('translate.googleapis.com')) {
      if (failGoogle) return { ok: false, status: 429 };
      if (String(url).includes('dt=rm')) {
        const isKorean = String(url).includes('%EC%95%88%EB%85%95');
        return {
          ok: true,
          status: 200,
          json: async () => [
            [
              ['शुभ प्रभात', 'Good morning'],
              [null, null, 'shubh prabhaat', 'Good morning']
            ],
            null,
            isKorean ? 'auto' : 'en'
          ]
        };
      }
      return {
        ok: true,
        status: 200,
        json: async () => [[['Hello', 'Hola']], null, 'es']
      };
    }
    if (String(url).includes('edge.microsoft.com/translate/auth')) {
      if (failBing) return { ok: false, status: 500 };
      return { ok: true, status: 200, text: async () => 'header.eyJleHAiOjk5OTk5OTk5OTl9.sig' };
    }
    if (String(url).includes('cognitive.microsofttranslator.com')) {
      if (failBing) return { ok: false, status: 503 };
      return {
        ok: true,
        status: 200,
        json: async () => [{ detectedLanguage: { language: 'fr' }, translations: [{ text: 'Hi' }] }]
      };
    }
    throw new Error(`Unexpected URL: ${url}`);
  };

  const { handleTranslateText } = await import('../background/service-worker.js');

  const emptyRes = await handleTranslateText({ text: '   ' });
  assert.equal(emptyRes.ok, false);
  assert.equal(fetchCalls.length, 0);

  const first = await handleTranslateText({ text: 'Hola', targetLang: 'en' });
  assert.equal(first.ok, true);
  assert.equal(first.engine, 'google');
  assert.equal(first.fallbackUsed, false);
  assert.equal(first.cached, false);

  const second = await handleTranslateText({ text: 'Hola', targetLang: 'en' });
  assert.equal(second.cached, true);
  assert.equal(fetchCalls.length, 1);

  const hinglishRes = await handleTranslateText({ text: 'Good morning', targetLang: 'hinglish' });
  assert.equal(hinglishRes.ok, true);
  assert.equal(hinglishRes.translation, 'shubh prabhaat');
  assert.ok(fetchCalls.some((u) => u.includes('tl=hi') && u.includes('dt=rm')));

  const autoScriptRes = await handleTranslateText({ text: '안녕하세요', targetLang: 'hinglish' });
  assert.equal(autoScriptRes.ok, true);
  assert.equal(autoScriptRes.detectedLang, 'ko');

  failGoogle = true;
  fetchCalls = [];
  const fallback = await handleTranslateText({ text: 'Bonjour', targetLang: 'en' });
  assert.equal(fallback.ok, true);
  assert.equal(fallback.engine, 'bing');
  assert.equal(fallback.fallbackUsed, true);
  assert.equal(fallback.translation, 'Hi');

  failBing = true;
  const bothFail = await handleTranslateText({ text: 'Ciao', targetLang: 'en' });
  assert.equal(bothFail.ok, false);
});
