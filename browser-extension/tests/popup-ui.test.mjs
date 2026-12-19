import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';

const extRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

class FakeClassList {
  constructor() {
    this.values = new Set();
  }

  toggle(name, force) {
    const add = force === undefined ? !this.values.has(name) : force;
    if (add) this.values.add(name);
    else this.values.delete(name);
    return add;
  }

  add(...names) {
    names.forEach((name) => this.values.add(name));
  }

  remove(...names) {
    names.forEach((name) => this.values.delete(name));
  }

  contains(name) {
    return this.values.has(name);
  }
}

class FakeElement {
  constructor(tagName = 'div') {
    this.tagName = tagName.toUpperCase();
    this.children = [];
    this.attributes = {};
    this.listeners = new Map();
    this.classList = new FakeClassList();
    this.hidden = false;
    this.value = '';
    this.checked = false;
    this._textContent = '';
  }

  set textContent(value) {
    this._textContent = String(value);
    if (value === '') this.children = [];
  }

  get textContent() {
    return this._textContent;
  }

  set className(value) {
    this._className = value;
    this.classList.values = new Set(value.split(/\s+/).filter(Boolean));
  }

  get className() {
    return this._className || '';
  }

  setAttribute(name, value) {
    this.attributes[name] = String(value);
  }

  getAttribute(name) {
    return Object.prototype.hasOwnProperty.call(this.attributes, name) ? this.attributes[name] : null;
  }

  contains(target) {
    if (target === this) return true;
    return this.children.some((child) => child && typeof child.contains === 'function' && child.contains(target));
  }

  appendChild(child) {
    this.children.push(child);
    return child;
  }

  append(...children) {
    children.forEach((child) => this.appendChild(child));
  }

  addEventListener(type, listener) {
    const listeners = this.listeners.get(type) || [];
    listeners.push(listener);
    this.listeners.set(type, listeners);
  }

  async dispatch(type, event = {}) {
    const payload = {
      target: this,
      preventDefault() { this.defaultPrevented = true; },
      stopPropagation() { this.propagationStopped = true; },
      ...event
    };
    for (const listener of this.listeners.get(type) || []) {
      await listener(payload);
    }
    return payload;
  }

  focus() {}
}

function createPopup(initialSettings = {}, options = {}) {
  const ids = [
    'master-toggle', 'brand-mark', 'status-dot', 'status-badge',
    'my-lang', 'my-lang-list', 'reply-lang', 'reply-lang-list',
    'mode-free', 'mode-ai', 'ai-panel', 'ai-keys',
    'add-key-toggle', 'add-key-row', 'api-key-input', 'toggle-key-visibility',
    'manual-key-fields', 'manual-provider', 'custom-key-name', 'add-key', 'ai-error',
    'footer-prev', 'footer-tip', 'footer-next'
  ];
  const elements = new Map(ids.map((id) => [id, new FakeElement(id === 'footer-tip' ? 'span' : 'div')]));
  const keys = [];
  let settings = {
    enabled: true,
    aiMode: true,
    myLang: 'en',
    replyLang: 'es',
    activeAiKeyId: '',
    ...initialSettings
  };
  const chrome = {
    runtime: {
      sendMessage: async (message) => {
        if (message.action === 'GET_AI_KEYS') return { ok: true, keys };
        if (message.action === 'ADD_AI_KEY') {
          const key = {
            id: `key-${keys.length + 1}`,
            provider: message.provider,
            name: message.name || 'Gemini',
            maskedKey: '••••Test',
            models: [],
            selectedModel: 'auto'
          };
          keys.push(key);
          settings.activeAiKeyId = key.id;
          return { ok: true, key };
        }
        return { ok: true };
      }
    }
  };
  const windowListeners = new Map();
  const documentListeners = new Map();
  let nextIntervalId = 1;
  const activeIntervals = new Map();
  let nextTimerId = 1;
  const trackedTimeouts = new Map();
  const useTrackedTimeouts = Boolean(options.trackTimeouts);
  const sandbox = {
    globalThis: null,
    chrome,
    document: {
      getElementById: (id) => elements.get(id),
      createElement: (tagName) => new FakeElement(tagName),
      createElementNS: (_ns, tagName) => new FakeElement(tagName),
      addEventListener(type, fn) {
        const list = documentListeners.get(type) || [];
        list.push(fn);
        documentListeners.set(type, list);
      }
    },
    addEventListener(type, fn) {
      const list = windowListeners.get(type) || [];
      list.push(fn);
      windowListeners.set(type, list);
    },
    matchMedia: () => ({ matches: Boolean(options.reducedMotion) }),
    setInterval(fn, ms) {
      const id = nextIntervalId++;
      activeIntervals.set(id, { fn, ms });
      return id;
    },
    clearInterval(id) {
      activeIntervals.delete(id);
    },
    setTimeout: useTrackedTimeouts
      ? (fn, ms) => {
        const id = nextTimerId++;
        trackedTimeouts.set(id, { fn, ms });
        return id;
      }
      : setTimeout,
    clearTimeout: useTrackedTimeouts
      ? (id) => {
        trackedTimeouts.delete(id);
      }
      : clearTimeout
  };
  sandbox.globalThis = sandbox;

  for (const file of ['shared/constants.js', 'shared/ai-key-utils.js']) {
    vm.runInNewContext(fs.readFileSync(path.join(extRoot, file), 'utf8'), sandbox);
  }
  sandbox.VT.storage = {
    getSettings: async () => ({ ...settings }),
    saveSettings: async (patch) => {
      settings = { ...settings, ...patch };
      return { ...settings };
    }
  };
  vm.runInNewContext(fs.readFileSync(path.join(extRoot, 'popup/popup.js'), 'utf8'), sandbox);

  return {
    sandbox,
    elements,
    keys,
    windowListeners,
    documentListeners,
    activeIntervals,
    trackedTimeouts,
    get settings() { return settings; }
  };
}

test('AI Mode with no keys shows orange/red warning state, then green active state after adding a key', async () => {
  const popup = createPopup();
  const dot = popup.elements.get('status-dot');
  const status = popup.elements.get('status-badge');
  await new Promise((resolve) => setTimeout(resolve, 0));

  assert.equal(status.textContent, 'AI Mode · No API key (Free fallback)');
  assert.equal(dot.classList.contains('is-warning'), true);
  assert.equal(dot.classList.contains('is-active'), false);
  assert.equal(status.classList.contains('is-warning'), true);
  assert.equal(status.classList.contains('is-active'), false);
  assert.equal(popup.elements.get('ai-panel').hidden, false);

  const emptyPill = popup.elements.get('ai-keys').children[0];
  assert.equal(emptyPill.className, 'vt-empty-keys');
  assert.equal(
    emptyPill.children.find((c) => c.tagName === 'SPAN').textContent,
    'No API key — using Free Mode fallback'
  );

  popup.elements.get('add-key-toggle').dispatch('click');
  popup.elements.get('api-key-input').value = `AIzaSy${'A'.repeat(33)}`;
  await popup.elements.get('add-key').dispatch('click');

  assert.equal(popup.keys.length, 1);
  assert.equal(status.textContent, 'Active · AI Mode');
  assert.equal(dot.classList.contains('is-warning'), false);
  assert.equal(dot.classList.contains('is-active'), true);
  assert.equal(status.classList.contains('is-warning'), false);
  assert.equal(status.classList.contains('is-active'), true);
});

test('Free Mode shows green active state and disabling extension switches to paused state', async () => {
  const popup = createPopup({ aiMode: false, enabled: true });
  const dot = popup.elements.get('status-dot');
  const status = popup.elements.get('status-badge');
  await new Promise((resolve) => setTimeout(resolve, 0));

  assert.equal(status.textContent, 'Active · Free Mode');
  assert.equal(dot.classList.contains('is-active'), true);
  assert.equal(dot.classList.contains('is-warning'), false);
  assert.equal(status.classList.contains('is-active'), true);

  popup.elements.get('master-toggle').checked = false;
  await popup.elements.get('master-toggle').dispatch('change');

  assert.equal(status.textContent, 'Paused');
  assert.equal(dot.classList.contains('is-paused'), true);
  assert.equal(dot.classList.contains('is-active'), false);
  assert.equal(status.classList.contains('is-paused'), true);
});

test('swap button is removed and no innerHTML/outerHTML sinks exist across extension files', () => {
  const popupHtml = fs.readFileSync(path.join(extRoot, 'popup/popup.html'), 'utf8');
  const popupJs = fs.readFileSync(path.join(extRoot, 'popup/popup.js'), 'utf8');
  assert.doesNotMatch(popupHtml, /swap-languages|⇄/);
  assert.doesNotMatch(popupJs, /swap-languages|swapLanguages/);

  const readExtensionSources = (dir) => fs.readdirSync(dir, { withFileTypes: true })
    .flatMap((entry) => {
      if (entry.isDirectory() && entry.name === 'tests') return [];
      const fullPath = path.join(dir, entry.name);
      return entry.isDirectory()
        ? readExtensionSources(fullPath)
        : (/\.(?:js|html)$/i.test(entry.name) ? [{ fullPath, content: fs.readFileSync(fullPath, 'utf8') }] : []);
    });

  for (const file of readExtensionSources(extRoot)) {
    assert.doesNotMatch(
      file.content,
      /\.innerHTML\b|\.outerHTML\b|insertAdjacentHTML\b/,
      `Unsafe HTML sink found in ${file.fullPath}`
    );
  }
});

test('popup uses monochrome carbon + chalk-white palette, neutral connected key border, and Signal Green dot after name', () => {
  const popupCss = fs.readFileSync(path.join(extRoot, 'popup/popup.css'), 'utf8');
  assert.match(popupCss, /--vt-bg:\s*#09090B/);
  assert.match(popupCss, /--vt-surface:\s*#111113/);
  assert.match(popupCss, /--vt-surface-raised:\s*#18181B/);
  assert.match(popupCss, /--vt-chalk:\s*#F4F4F5/);
  assert.match(popupCss, /--vt-green:\s*#22C55E/);
  assert.match(popupCss, /--vt-warn:\s*#EA580C/);
  assert.doesNotMatch(popupCss, /#6366F1|#818CF8|#8B5CF6|#E5A93C|#F0B94E/i);
  assert.doesNotMatch(popupCss, /\.vt-key-row\.is-active[\s\S]*34,\s*197,\s*94/);
  assert.match(popupCss, /\.vt-key-active input:checked[\s\S]*var\(--vt-chalk\)/);
  assert.match(popupCss, /\.vt-provider-row[\s\S]*gap:\s*8px/);
  assert.match(popupCss, /\.vt-key-dot[\s\S]*background:\s*var\(--vt-green\)/);
  assert.match(popupCss, /\.vt-logo\s*\{[\s\S]*border:\s*0;[\s\S]*background:\s*transparent;/);

  const popup = createPopup({ aiMode: true });
  return new Promise((resolve) => setTimeout(resolve, 0)).then(async () => {
    popup.elements.get('api-key-input').value = `AIzaSy${'B'.repeat(33)}`;
    await popup.elements.get('add-key').dispatch('click');
    const keyRow = popup.elements.get('ai-keys').children[0];
    const details = keyRow.children[1];
    const providerRow = details.children[0];
    assert.equal(providerRow.children[0].className, 'vt-provider-badge');
    assert.equal(providerRow.children[1].className, 'vt-key-dot');
    popup.sandbox.VT.popupFooter.stopFooterRotation();
  });
});

test('Add API Key sits above saved keys without box styling and 2-tip footer with badges, < > switcher & localization works cleanly', async () => {
  const popupHtml = fs.readFileSync(path.join(extRoot, 'popup/popup.html'), 'utf8');
  const popupCss = fs.readFileSync(path.join(extRoot, 'popup/popup.css'), 'utf8');
  const addKeyIdx = popupHtml.indexOf('id="add-key-toggle"');
  const addRowIdx = popupHtml.indexOf('id="add-key-row"');
  const aiKeysIdx = popupHtml.indexOf('id="ai-keys"');
  const prevIdx = popupHtml.indexOf('id="footer-prev"');
  const tipIdx = popupHtml.indexOf('id="footer-tip"');
  const nextIdx = popupHtml.indexOf('id="footer-next"');
  assert.ok(addKeyIdx > 0 && addRowIdx > addKeyIdx && aiKeysIdx > addRowIdx);
  assert.ok(prevIdx > 0 && tipIdx > prevIdx && nextIdx > tipIdx);
  assert.match(popupHtml, /aria-label="Previous tip"/);
  assert.match(popupHtml, /aria-label="Next tip"/);
  assert.match(popupCss, /\.vt-add-key\s*\{[\s\S]*border:\s*0;[\s\S]*background:\s*transparent;/);
  assert.match(popupCss, /\.vt-mini-badge\.is-read/);
  assert.match(popupCss, /\.vt-mini-badge\.is-replace/);

  const popup = createPopup({ myLang: 'en' });
  await new Promise((resolve) => setTimeout(resolve, 0));

  const { VT } = popup.sandbox;
  for (const lang of VT.LANGUAGES) {
    const tips = VT.getFooterTips(lang.code);
    assert.equal(tips.length, 2, `Expected 2 footer tips for ${lang.code}`);
    assert.match(tips[0], /\{read\}/, `Expected {read} badge token in tip 1 for ${lang.code}`);
    assert.match(tips[1], /\{replace\}/, `Expected {replace} badge token in tip 2 for ${lang.code}`);
    assert.match(tips[1], /\{keys\}/, `Expected {keys} shortcut token in tip 2 for ${lang.code}`);
  }

  const footerTip = popup.elements.get('footer-tip');
  assert.equal(footerTip.children[0].textContent, 'Highlight text & click ');
  assert.equal(footerTip.children[1].className, 'vt-mini-badge is-read');
  assert.equal(footerTip.children[1].children[0].textContent, 'V');
  assert.equal(footerTip.children[1].children[1].tagName, 'SVG');
  assert.equal(footerTip.children[2].textContent, ' to translate');
  assert.equal(popup.activeIntervals.size, 1);
  assert.equal(Array.from(popup.activeIntervals.values())[0].ms, 4500);

  // Changing My Language via custom dropdown updates footer immediately without reopening popup
  await popup.elements.get('my-lang').dispatch('click');
  assert.equal(popup.elements.get('my-lang-list').hidden, false);
  const hinglishOpt = popup.elements.get('my-lang-list').children.find((c) => c.getAttribute('data-value') === 'hinglish');
  assert.ok(hinglishOpt);
  await hinglishOpt.dispatch('click');
  await new Promise((resolve) => setTimeout(resolve, 0));
  assert.equal(popup.elements.get('my-lang-list').hidden, true);
  assert.equal(footerTip.children[0].textContent, 'Text select karke ');
  assert.equal(footerTip.children[1].className, 'vt-mini-badge is-read');
  assert.equal(footerTip.children[2].textContent, ' par click karo');

  // Next arrow switches immediately to tip 2 and resets interval
  const firstIntervalId = Array.from(popup.activeIntervals.keys())[0];
  await popup.elements.get('footer-next').dispatch('click');
  assert.equal(popup.activeIntervals.has(firstIntervalId), false);
  assert.equal(popup.activeIntervals.size, 1);
  assert.equal(footerTip.children[0].textContent, 'Reply select karke ');
  assert.equal(footerTip.children[1].className, 'vt-mini-badge is-replace');
  assert.equal(footerTip.children[2].textContent, ' ya ');
  const keysWrap = footerTip.children[3];
  assert.equal(keysWrap.className, 'vt-footer-keys');
  const kbdTexts = keysWrap.children.filter((c) => c.tagName === 'KBD').map((k) => k.textContent);
  assert.deepEqual(kbdTexts, ['Ctrl', '\u2318', 'Shift', 'Space']);

  // Prev arrow switches cleanly back to tip 1
  await popup.elements.get('footer-prev').dispatch('click');
  assert.equal(footerTip.children[0].textContent, 'Text select karke ');
  assert.equal(footerTip.children[1].className, 'vt-mini-badge is-read');

  // Auto-rotation cycles cleanly between the 2 tips
  const [{ fn: rotateTick }] = Array.from(popup.activeIntervals.values());
  rotateTick();
  await new Promise((resolve) => setTimeout(resolve, 210));
  assert.equal(footerTip.children[1].className, 'vt-mini-badge is-replace');

  rotateTick();
  await new Promise((resolve) => setTimeout(resolve, 210));
  assert.equal(footerTip.children[1].className, 'vt-mini-badge is-read');

  // Unload clears interval cleanly
  for (const handler of popup.windowListeners.get('unload') || []) {
    handler();
  }
  assert.equal(popup.activeIntervals.size, 0);

  // prefers-reduced-motion skips auto-rotation interval while keeping < > manual switcher working
  const reduced = createPopup({ myLang: 'en' }, { reducedMotion: true });
  await new Promise((resolve) => setTimeout(resolve, 0));
  assert.equal(reduced.activeIntervals.size, 0);
  await reduced.elements.get('footer-next').dispatch('click');
  assert.equal(reduced.elements.get('footer-tip').children[1].className, 'vt-mini-badge is-replace');
  assert.equal(reduced.activeIntervals.size, 0);
});

test('popup reflects revoked/invalid and quota-exhausted key health in red and orange semantic states', async () => {
  const popup = createPopup({ aiMode: true, enabled: true });
  await new Promise((resolve) => setTimeout(resolve, 0));

  popup.elements.get('api-key-input').value = `AIzaSy${'C'.repeat(33)}`;
  await popup.elements.get('add-key').dispatch('click');
  const key = popup.keys[0];
  const dot = popup.elements.get('status-dot');
  const badge = popup.elements.get('status-badge');

  assert.equal(badge.textContent, 'Active · AI Mode');
  assert.equal(dot.classList.contains('is-active'), true);

  // Live health check detects deleted/revoked key
  popup.sandbox.chrome.runtime.sendMessage = async (message) => {
    if (message.action === 'CHECK_AI_KEY_HEALTH') {
      return {
        ok: true,
        id: key.id,
        health: { status: 'invalid', reason: 'API key invalid or deleted', checkedAt: Date.now() }
      };
    }
    return { ok: true };
  };
  await popup.elements.get('mode-ai').dispatch('click');
  await new Promise((resolve) => setTimeout(resolve, 0));

  assert.equal(badge.textContent, 'AI Mode · Invalid key (Free fallback)');
  assert.equal(dot.classList.contains('is-danger'), true);
  assert.equal(badge.classList.contains('is-danger'), true);
  const keyRow = popup.elements.get('ai-keys').children[0];
  const details = keyRow.children[1];
  assert.equal(details.children[0].children[1].classList.contains('is-danger'), true);
  assert.equal(details.children[2].textContent, 'Invalid / Deleted');

  // Quota exhaustion flips to orange semantic state
  popup.sandbox.chrome.runtime.sendMessage = async (message) => {
    if (message.action === 'CHECK_AI_KEY_HEALTH') {
      return {
        ok: true,
        id: key.id,
        health: { status: 'quota_exceeded', reason: 'Quota exceeded', checkedAt: Date.now() }
      };
    }
    return { ok: true };
  };
  await popup.elements.get('mode-ai').dispatch('click');
  await new Promise((resolve) => setTimeout(resolve, 0));

  assert.equal(badge.textContent, 'AI Mode · Limit reached (Free fallback)');
  assert.equal(dot.classList.contains('is-quota'), true);
  assert.equal(badge.classList.contains('is-quota'), true);
  const updatedDetails = popup.elements.get('ai-keys').children[0].children[1];
  assert.equal(updatedDetails.children[0].children[1].classList.contains('is-quota'), true);
  assert.equal(updatedDetails.children[2].textContent, 'Limit reached');
  popup.sandbox.VT.popupFooter.stopFooterRotation();
});

test('language dropdown stays open with paused footer rotation, resets 50s inactivity timer on interaction, and closes on outside click/Escape/idle', async () => {
  const popup = createPopup({ aiMode: false, myLang: 'en' }, { trackTimeouts: true });
  await new Promise((resolve) => setTimeout(resolve, 0));

  const trigger = popup.elements.get('my-lang');
  const menu = popup.elements.get('my-lang-list');
  assert.equal(menu.hidden, true);
  assert.equal(popup.activeIntervals.size, 1);

  await trigger.dispatch('click');
  assert.equal(menu.hidden, false);
  assert.equal(trigger.getAttribute('aria-expanded'), 'true');
  assert.equal(popup.activeIntervals.size, 0, 'footer rotation pauses while dropdown is open');
  assert.equal(popup.trackedTimeouts.size, 1);
  const firstTimerEntry = Array.from(popup.trackedTimeouts.entries())[0];
  assert.equal(firstTimerEntry[1].ms, 50000);

  // Scroll resets the 50s inactivity timer
  await menu.dispatch('scroll');
  assert.equal(popup.trackedTimeouts.has(firstTimerEntry[0]), false);
  assert.equal(popup.trackedTimeouts.size, 1);
  const secondTimerEntry = Array.from(popup.trackedTimeouts.entries())[0];
  assert.equal(secondTimerEntry[1].ms, 50000);

  // Mousemove resets the 50s inactivity timer
  await menu.dispatch('mousemove');
  assert.equal(popup.trackedTimeouts.has(secondTimerEntry[0]), false);
  const thirdTimerEntry = Array.from(popup.trackedTimeouts.entries())[0];
  assert.equal(thirdTimerEntry[1].ms, 50000);

  // ArrowDown moves active highlight and resets timer
  await trigger.dispatch('keydown', { key: 'ArrowDown' });
  assert.equal(popup.trackedTimeouts.has(thirdTimerEntry[0]), false);
  assert.equal(menu.hidden, false);

  // 50s inactivity timeout closes dropdown and resumes footer rotation
  const [{ fn: idleClose }] = Array.from(popup.trackedTimeouts.values());
  idleClose();
  assert.equal(menu.hidden, true);
  assert.equal(trigger.getAttribute('aria-expanded'), 'false');
  assert.equal(popup.activeIntervals.size, 1);

  // Escape closes dropdown cleanly
  await trigger.dispatch('click');
  assert.equal(menu.hidden, false);
  for (const fn of popup.documentListeners.get('keydown') || []) {
    fn({ key: 'Escape', preventDefault() {}, stopPropagation() {} });
  }
  assert.equal(menu.hidden, true);

  // Outside click closes dropdown cleanly
  await trigger.dispatch('click');
  assert.equal(menu.hidden, false);
  for (const fn of popup.documentListeners.get('click') || []) {
    fn({ target: new FakeElement('div') });
  }
  assert.equal(menu.hidden, true);

  popup.sandbox.VT.popupFooter.stopFooterRotation();
  popup.sandbox.VT.popupDropdowns.closeAll();
});

test('verifyActiveKeyHealth skips redundant ai-keys re-render when health is unchanged', async () => {
  const popup = createPopup({ aiMode: true, enabled: true });
  await new Promise((resolve) => setTimeout(resolve, 0));

  popup.elements.get('api-key-input').value = `AIzaSy${'D'.repeat(33)}`;
  await popup.elements.get('add-key').dispatch('click');
  const aiKeys = popup.elements.get('ai-keys');
  const initialRowRef = aiKeys.children[0];
  const key = popup.keys[0];

  popup.sandbox.chrome.runtime.sendMessage = async (message) => {
    if (message.action === 'CHECK_AI_KEY_HEALTH') {
      return {
        ok: true,
        id: key.id,
        health: { status: 'ok', reason: '', checkedAt: Date.now() }
      };
    }
    return { ok: true };
  };
  await popup.elements.get('mode-ai').dispatch('click');
  await new Promise((resolve) => setTimeout(resolve, 0));

  assert.equal(aiKeys.children[0], initialRowRef, 'unchanged health must not rebuild ai-keys DOM');
  popup.sandbox.VT.popupFooter.stopFooterRotation();
});
