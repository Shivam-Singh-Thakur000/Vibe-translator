import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';

const extRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

class FakeClassList {
  constructor(element) {
    this.element = element;
    this.values = new Set();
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

  toggle(name, force) {
    const shouldAdd = force === undefined ? !this.values.has(name) : force;
    if (shouldAdd) this.values.add(name);
    else this.values.delete(name);
    return shouldAdd;
  }
}

class FakeElement {
  constructor(tagName, namespaceUri = '') {
    this.tagName = tagName.toUpperCase();
    this.namespaceUri = namespaceUri;
    this.children = [];
    this.attributes = {};
    this.style = {
      cssText: '',
      left: '',
      top: '',
      visibility: '',
      props: {},
      setProperty(k, v) { this.props[k] = String(v); }
    };
    this.listeners = new Map();
    this.classList = new FakeClassList(this);
    this._className = '';
    this.isConnected = true;
  }

  getBoundingClientRect() {
    if (this.classList.contains('vt-cloth-overlay')) {
      // Simulate a 15px Windows vertical scrollbar making canvas narrower than window.innerWidth (900)
      return { left: 0, top: 0, right: 885, bottom: 700, width: 885, height: 700 };
    }
    if (this.classList.contains('vt-tooltip-header')) {
      const left = parseFloat(this.parentNode?.style?.left) || 120;
      const top = parseFloat(this.parentNode?.style?.top) || 140;
      return { left, top, right: left + 280, bottom: top + 40, width: 280, height: 40 };
    }
    const left = parseFloat(this.style?.left) || 0;
    const top = parseFloat(this.style?.top) || 0;
    return { left, top, right: left + 280, bottom: top + 110, width: 280, height: 110 };
  }

  get textContent() {
    return this._textContent || '';
  }

  set textContent(value) {
    this._textContent = String(value);
    if (value === '') this.children = [];
  }

  get className() {
    if (this.namespaceUri === 'http://www.w3.org/2000/svg') {
      return { baseVal: this._className, animVal: this._className };
    }
    return this._className;
  }

  set className(value) {
    if (this.namespaceUri === 'http://www.w3.org/2000/svg') {
      throw new TypeError('Cannot set property className of #<SVGElement> which has only a getter');
    }
    this._className = value;
    this.classList.values = new Set(value.split(/\s+/).filter(Boolean));
  }

  setAttribute(name, value) {
    this.attributes[name] = value;
  }

  appendChild(child) {
    child.parentNode = this;
    this.children.push(child);
    return child;
  }

  attachShadow() {
    this.shadowRoot = new FakeElement('shadow-root');
    return this.shadowRoot;
  }

  contains(target) {
    return this === target || this.children.some((child) => child.contains(target));
  }

  addEventListener(type, listener) {
    const listeners = this.listeners.get(type) || [];
    listeners.push(listener);
    this.listeners.set(type, listeners);
  }

  removeEventListener(type, listener) {
    const listeners = this.listeners.get(type) || [];
    this.listeners.set(type, listeners.filter((fn) => fn !== listener));
  }

  remove() {
    this.isConnected = false;
    if (!this.parentNode) return;
    this.parentNode.children = this.parentNode.children.filter((child) => child !== this);
    this.parentNode = null;
  }
}

function createContentContext(loadSelection = true, options = {}) {
  const documentListeners = new Map();
  const selectionRect = { left: 125, top: 140, right: 225, bottom: 160, width: 100, height: 20 };
  const range = { getBoundingClientRect: () => selectionRect };
  const selection = {
    rangeCount: 1,
    anchorNode: null,
    focusNode: null,
    getRangeAt: () => range,
    toString: () => 'selected text'
  };
  const document = {
    activeElement: null,
    documentElement: new FakeElement('html'),
    addEventListener(type, listener) {
      const listeners = documentListeners.get(type) || [];
      listeners.push(listener);
      documentListeners.set(type, listeners);
    },
    removeEventListener(type, listener) {
      const listeners = documentListeners.get(type) || [];
      documentListeners.set(type, listeners.filter((fn) => fn !== listener));
    },
    createElement: (tagName) => new FakeElement(tagName),
    createElementNS: (namespace, tagName) => new FakeElement(tagName, namespace)
  };
  let messageCount = 0;
  let nextRafId = 1;
  const activeRafs = new Map();
  const cancelledRafs = [];
  const windowListeners = new Map();
  const runtimeOnMessageListeners = [];
  const sandbox = {
    globalThis: null,
    document,
    window: {
      innerWidth: 900,
      innerHeight: 700,
      matchMedia: () => ({ matches: Boolean(options.reducedMotion) }),
      addEventListener(type, listener) {
        const list = windowListeners.get(type) || [];
        list.push(listener);
        windowListeners.set(type, list);
      },
      removeEventListener(type, listener) {
        const list = windowListeners.get(type) || [];
        windowListeners.set(type, list.filter((fn) => fn !== listener));
      },
      getSelection: () => selection
    },
    PointerEvent: class {},
    Event: class { constructor(type, init = {}) { this.type = type; Object.assign(this, init); } },
    InputEvent: class { constructor(type, init = {}) { this.type = type; Object.assign(this, init); } },
    Node: { ELEMENT_NODE: 1 },
    requestAnimationFrame: (cb) => {
      const id = nextRafId++;
      activeRafs.set(id, cb);
      return id;
    },
    cancelAnimationFrame: (id) => {
      if (activeRafs.has(id)) {
        activeRafs.delete(id);
        cancelledRafs.push(id);
      }
    },
    chrome: {
      runtime: {
        onMessage: { addListener(fn) { runtimeOnMessageListeners.push(fn); } },
        sendMessage: async () => {
          messageCount++;
          return { ok: true, translation: 'translated text', detectedLang: 'en' };
        }
      },
      storage: {
        local: { get: async () => ({}), set: async () => {} },
        onChanged: { addListener() {}, removeListener() {} }
      }
    },
    navigator: { clipboard: { writeText: async () => {} } },
    setTimeout,
    clearTimeout,
    Date: { now: () => 10000 }
  };
  sandbox.globalThis = sandbox;

  for (const filename of [
    'shared/constants.js',
    'content/theme.js',
    'content/cloth-mesh.js',
    'content/ui.js'
  ]) {
    vm.runInNewContext(fs.readFileSync(path.join(extRoot, filename), 'utf8'), sandbox);
  }

  if (loadSelection) {
    sandbox.VT.storage = {
      getSettings: async () => ({ ...sandbox.VT.DEFAULT_SETTINGS }),
      onSettingsChanged() {}
    };
    vm.runInNewContext(
      fs.readFileSync(path.join(extRoot, 'content/selection.js'), 'utf8'),
      sandbox
    );
  }

  return {
    sandbox,
    document,
    documentListeners,
    windowListeners,
    runtimeOnMessageListeners,
    activeRafs,
    cancelledRafs,
    get messageCount() { return messageCount; }
  };
}

const toolbarOptions = {
  isEditable: false,
  myLang: 'en',
  replyLang: 'es',
  onRead() {},
  onReplace() {}
};

test('Shadow Root receives monochrome carbon + chalk-white theme and single-layer pill buttons', () => {
  const { sandbox, document } = createContentContext(false);
  sandbox.VT.ui.showSelectionButtons(
    { left: 125, top: 140, right: 225, bottom: 160 },
    toolbarOptions
  );

  const host = document.documentElement.children[0];
  const style = host.shadowRoot.children[0];
  const dock = host.shadowRoot.children.find((child) => child.classList.contains('vt-selection-dock'));
  const readSvg = dock.children[0].children[0].children[1];

  assert.equal(style.tagName, 'STYLE');
  assert.match(style.textContent, /\.vt-selection-dock/);
  assert.match(style.textContent, /\.vt-tooltip/);
  assert.match(style.textContent, /#09090B/);
  assert.match(style.textContent, /#111113/);
  assert.match(style.textContent, /#F4F4F5/);
  assert.doesNotMatch(style.textContent, /#6366F1|#818CF8|#8B5CF6|#E5A93C/i);
  assert.match(style.textContent, /max-height: 280px/);
  assert.match(style.textContent, /overflow-y: auto/);
  assert.match(style.textContent, /\.vt-wave-stage/);
  assert.match(style.textContent, /\.vt-draft-wave-overlay/);
  assert.match(style.textContent, /\.vt-cloth-overlay/);
  assert.match(style.textContent, /\.vt-tooltip-body\.vt-is-revealing/);
  assert.match(style.textContent, /\.vt-tone-badge\.vt-tone-sarcastic/);
  assert.match(style.textContent, /\.vt-vibe-row[\s\S]*border-left/);
  assert.match(host.style.cssText, /position:fixed;top:0;left:0;width:0;height:0/);
  assert.equal(readSvg.children.some((child) => child.tagName === 'RECT'), false);
});

test('tooltip uses borderless particle-wave loading, 160ms reveal, contextual tone styling, copy feedback, and a draft toast', async () => {
  const { sandbox, document } = createContentContext(false);
  const anchor = { left: 120, top: 140, bottom: 160, width: 160, height: 22 };
  sandbox.VT.ui.showTooltip(anchor, { status: 'loading', sourceText: 'Hola amigo' });

  const shadowRoot = document.documentElement.children[0].shadowRoot;
  let tooltip = shadowRoot.children.find((child) => child.classList.contains('vt-tooltip'));
  let body = tooltip.children.find((child) => child.classList.contains('vt-tooltip-body'));
  assert.equal(body.children[0].className, 'vt-wave-stage');
  assert.equal(body.children[0].children[0].className, 'vt-wave-canvas');

  sandbox.VT.ui.showTooltip(anchor, {
    status: 'ready',
    translation: 'translated',
    sourceText: '안녕하세요',
    detectedSourceLang: 'Korean',
    detectedLang: 'ko',
    targetLang: 'hinglish',
    engine: 'Gemini',
    tone: 'Sarcastic',
    vibe_note: 'Dry humor'
  });
  tooltip = shadowRoot.children.find((child) => child.classList.contains('vt-tooltip'));
  body = tooltip.children.find((child) => child.classList.contains('vt-tooltip-body'));
  assert.equal(body.classList.contains('vt-is-revealing'), true);

  const header = tooltip.children.find((child) => child.classList.contains('vt-tooltip-header'));
  const enginePill = header.children[0].children.find((child) => child.classList.contains('vt-engine-pill'));
  const headerLangPair = header.children[0].children.find((child) => child.classList.contains('vt-lang-pair'));
  assert.equal(enginePill, undefined);
  assert.equal(headerLangPair, undefined);
  const tone = header.children[0].children.find((child) => child.classList.contains('vt-tone-badge'));
  assert.equal(tone.classList.contains('vt-tone-sarcastic'), true);
  assert.equal(tooltip.children.find((child) => child.classList.contains('vt-vibe-row')).textContent, 'Dry humor');

  const cardFooter = tooltip.children.find((child) => child.classList.contains('vt-card-footer'));
  assert.ok(cardFooter);
  assert.equal(cardFooter.children[0].className, 'vt-lang-pair');
  assert.equal(cardFooter.children[0].textContent, 'Korean → Hinglish');

  // Script detection fallback when provider returns 'auto'
  sandbox.VT.ui.showTooltip(anchor, {
    status: 'ready',
    translation: 'Namaste',
    sourceText: 'こんにちは',
    detectedLang: 'auto',
    targetLang: 'hinglish',
    engine: 'google'
  });
  const cardFooterFallback = tooltip.children.find((child) => child.classList.contains('vt-card-footer'));
  assert.equal(cardFooterFallback.children[0].textContent, 'Japanese → Hinglish');

  const actions = header.children.find((child) => child.classList.contains('vt-tooltip-actions'));
  await actions.children[0].listeners.get('click')[0]();
  assert.equal(actions.children[0].textContent, '✓ Copied');

  sandbox.VT.ui.showToast(anchor, '✓ Draft translated');
  const toast = shadowRoot.children.find((child) => child.classList.contains('vt-toast'));
  assert.equal(toast.textContent, '✓ Draft translated');
  assert.equal(toast.style.left, '120px');

  sandbox.VT.ui.hideTooltip();
  await new Promise((resolve) => setTimeout(resolve, 140));
});

test('VerletClothMesh keeps row 0 welded 1:1, produces expressive sway/z-ripples, prevents inversion, and settles cleanly', () => {
  const ctx = createContentContext(false);
  const { sandbox, document, windowListeners, activeRafs } = ctx;
  const {
    VerletClothMesh,
    CLOTH_COLS,
    CLOTH_ROWS,
    MAX_LAG_X,
    MIN_STRETCH_Y,
    MAX_STRETCH_Y,
    MAX_RIPPLE_Z,
    SETTLE_MAX_ERROR_PX
  } = sandbox.VT.clothMesh;

  assert.equal(CLOTH_COLS, 12);
  assert.equal(CLOTH_ROWS, 8);
  const mesh = new VerletClothMesh({ left: 100, top: 120, width: 280, height: 112 });
  assert.equal(mesh.vertices.length, 96);

  // Fast horizontal drag produces expressive lower-hem sway well beyond old 28px cap + visible 3D z wave
  mesh.pinTopEdge(100, 120);
  for (let i = 1; i <= 16; i++) {
    mesh.setTopEdgePosition(100 + i * 24, 120);
    mesh.step(0.016, 1300, 0, i * 0.016);
  }
  const bottomLeftCorner = mesh.vertices[(CLOTH_ROWS - 1) * CLOTH_COLS];
  const hemSwing = Math.abs(bottomLeftCorner.x - (mesh.topLeft + bottomLeftCorner.localX));
  assert.ok(hemSwing > 36, `Expected expressive bottom-hem swing > 36px, got ${hemSwing}`);
  const maxZ = mesh.vertices.reduce((m, v) => Math.max(m, Math.abs(v.z)), 0);
  assert.ok(maxZ > 8, `Expected visible 3D z wave > 8px, got ${maxZ}`);

  // Extreme downward drag jumps & velocity must never invert rows or cross above headerBottom
  for (let i = 1; i <= 20; i++) {
    const headerBottom = 120 + i * 24;
    mesh.setTopEdgePosition(484 + i * 18, headerBottom);
    mesh.step(0.016, 4500, 8000, i * 0.016);

    for (let c = 0; c < CLOTH_COLS; c++) {
      const topV = mesh.vertices[c];
      assert.equal(topV.x, mesh.topLeft + topV.localX);
      assert.equal(topV.y, headerBottom);
      assert.equal(topV.z, 0);
    }
    for (let r = 1; r < CLOTH_ROWS; r++) {
      const weight = r / (CLOTH_ROWS - 1);
      for (let c = 0; c < CLOTH_COLS; c++) {
        const v = mesh.vertices[r * CLOTH_COLS + c];
        const above = mesh.vertices[(r - 1) * CLOTH_COLS + c];
        assert.ok(v.y > above.y, `Row ${r} inverted above row ${r - 1}`);
        assert.ok(v.y > headerBottom, `Row ${r} crossed above headerBottom`);
        assert.ok(Math.abs(v.x - (mesh.topLeft + v.localX)) <= MAX_LAG_X * weight + 0.01);
        assert.ok(v.y - (mesh.topTop + v.localY) >= MIN_STRETCH_Y * weight - 0.01);
        assert.ok(v.y - (mesh.topTop + v.localY) <= MAX_STRETCH_Y * weight + 0.01);
        assert.ok(Math.abs(v.z) <= MAX_RIPPLE_Z * weight + 0.01);
      }
    }
  }

  // Settling must not terminate prematurely while displaced and must converge < 0.75px
  mesh.releaseGrab(mesh.topLeft, mesh.topTop);
  for (let i = 0; i < 6; i++) {
    mesh.step(0.016, 0, 0, 0.4 + i * 0.016);
  }
  const earlyMetrics = mesh.getSettleMetrics();
  assert.ok(earlyMetrics.maxXYError >= SETTLE_MAX_ERROR_PX || earlyMetrics.maxZError >= SETTLE_MAX_ERROR_PX || earlyMetrics.maxSpeed >= 0.12);
  assert.equal(mesh.isSettled(), false, 'Settling terminated prematurely while still displaced');

  let steps = 6;
  while (!mesh.isSettled() && steps < 140) {
    mesh.step(0.016, 0, 0, 0.4 + steps * 0.016);
    steps++;
  }
  assert.equal(mesh.isSettled(), true);
  assert.ok(mesh.settleElapsed >= 0.4, `Expected graceful settle duration, got ${mesh.settleElapsed}s`);
  const finalMetrics = mesh.getSettleMetrics();
  assert.ok(finalMetrics.maxXYError < SETTLE_MAX_ERROR_PX);
  assert.ok(finalMetrics.maxZError < SETTLE_MAX_ERROR_PX);

  // Projection strictly uses canvasRect (ignoring 15px Windows scrollbar diff from window.innerWidth=900)
  const { projectPointToCanvasNdc } = sandbox.VT.clothMesh;
  const canvasRect = { left: 0, top: 0, width: 885, height: 700 };
  const pLeft = projectPointToCanvasNdc(0, 0, 0, canvasRect);
  const pRight = projectPointToCanvasNdc(885, 700, 0, canvasRect);
  assert.equal(pLeft.ndcX, -1);
  assert.equal(pLeft.ndcY, 1);
  assert.equal(pRight.ndcX, 1);
  assert.equal(pRight.ndcY, -1);
  const pMid = projectPointToCanvasNdc(280, 350, 0, canvasRect);
  assert.ok(Math.abs(pMid.ndcX - ((280 / 885) * 2 - 1)) < 1e-6);
  assert.equal(pMid.ndcY, 0);

  // Single-frame synchronized DOM header + cloth update (zero horizontal lag on pointermove before rAF)
  sandbox.VT.ui.showTooltip({ left: 120, top: 140, bottom: 160, width: 160, height: 22 }, {
    status: 'ready',
    translation: 'hello cloth',
    detectedLang: 'es',
    targetLang: 'en'
  });
  const shadowRoot = document.documentElement.children[0].shadowRoot;
  const tooltip = shadowRoot.children.find((child) => child.classList.contains('vt-tooltip'));
  const header = tooltip.children.find((child) => child.classList.contains('vt-tooltip-header'));
  tooltip.listeners.get('pointerdown')[0]({
    button: 0,
    target: header,
    clientX: 150,
    clientY: 175,
    preventDefault() {},
    stopPropagation() {}
  });
  const initialLeft = tooltip.style.left;
  windowListeners.get('pointermove')[0]({ clientX: 280, clientY: 260, preventDefault() {} });
  // Header stays synced to rAF tick (not jumping ahead of cloth in pointermove)
  assert.equal(tooltip.style.left, initialLeft);

  const [[firstId, firstCb]] = Array.from(activeRafs.entries());
  activeRafs.delete(firstId);
  firstCb(16);
  assert.notEqual(tooltip.style.left, initialLeft);

  const overlay = shadowRoot.children.find((child) => child.classList.contains('vt-cloth-overlay'));
  // Overlay backing store uses canvasRect.width (885) instead of window.innerWidth (900)
  assert.equal(overlay.width, 885);
  windowListeners.get('pointerup')[0]({ preventDefault() {}, stopPropagation() {} });
  let guard = 1;
  while (activeRafs.size > 0 && guard++ < 160) {
    const [[id, cb]] = Array.from(activeRafs.entries());
    activeRafs.delete(id);
    cb(guard * 16);
  }
  assert.equal(sandbox.VT.uiHelpers.getActiveRafCount(), 0);
  assert.equal(tooltip.classList.contains('vt-is-cloth-active'), false);
  assert.equal(overlay.style.display, 'none');

  sandbox.VT.ui.hideTooltip();
  assert.equal(shadowRoot.children.some((child) => child.classList.contains('vt-cloth-overlay')), false);
});

test('cloth snapshot resolves opaque parent/header surface when body background is transparent', () => {
  const { sandbox } = createContentContext(false);
  const { resolveOpaqueSurfaceColor } = sandbox.VT.clothMesh;

  assert.equal(
    resolveOpaqueSurfaceColor(['rgba(0, 0, 0, 0)', 'rgba(17, 17, 19, 0.96)', '#111113']),
    'rgb(17, 17, 19)'
  );
  assert.equal(
    resolveOpaqueSurfaceColor(['transparent', 'rgba(0, 0, 0, 0)', '#111113']),
    '#111113'
  );
  assert.equal(
    resolveOpaqueSurfaceColor(['transparent', 'rgba(0, 0, 0, 0)']),
    '#111113'
  );
});

test('magnetic-sand micro-particle loader uses 8x density (4800-16000 grains), renders via Uint32Array/putImageData, and loops dual waves seamlessly', () => {
  const ctx = createContentContext(true);
  const { computeWaveStageSize, particleWave } = ctx.sandbox.VT.uiHelpers;
  const { measureTextFootprint } = ctx.sandbox.VT.selectionHelpers;

  const smallSpec = particleWave.getParticleWaveSpec(60, 26);
  const medSpec = particleWave.getParticleWaveSpec(220, 44);
  const largeSpec = particleWave.getParticleWaveSpec(332, 220);
  assert.ok(smallSpec.count >= 4800 && smallSpec.count <= 16000);
  assert.ok(medSpec.count >= 4800 && medSpec.count <= 16000);
  assert.equal(largeSpec.count, 16000);
  assert.equal(medSpec.minRadius, 0.65);
  assert.equal(medSpec.maxRadius, 1.25);

  const origCreate = ctx.document.createElement;
  let putCalls = 0;
  let renderedImgData = null;
  ctx.document.createElement = (tagName) => {
    const el = origCreate(tagName);
    if (String(tagName).toLowerCase() === 'canvas') {
      el.getContext = (type) => type === '2d' ? {
        measureText: (s) => ({ width: s.length * 8 }),
        createImageData(w, h) {
          return { width: w, height: h, data: new Uint8ClampedArray(w * h * 4) };
        },
        putImageData(imgData) {
          putCalls++;
          renderedImgData = imgData;
        }
      } : null;
    }
    return el;
  };
  ctx.sandbox.VT.ui.showTooltip({ left: 80, top: 80, bottom: 100, width: 160, height: 36 }, {
    status: 'loading',
    sourceText: 'Magnetic wave density test line'
  });
  assert.equal(putCalls, 1);
  assert.ok(renderedImgData && renderedImgData.data.some((v, idx) => idx % 4 === 3 && v > 0));
  ctx.sandbox.VT.ui.hideTooltip();
  assert.equal(ctx.sandbox.VT.uiHelpers.getActiveRafCount(), 0);

  const centers = particleWave.computeDualWaveCenters(2000, 200, 0.1);
  assert.equal(centers[1], 0);
  assert.equal(centers[2], 200);

  const shortStage = computeWaveStageSize({ width: 0, height: 0 }, 'Hi');
  assert.ok(shortStage.width < 90, `Expected compact width for 'Hi', got ${shortStage.width}`);

  const wideInput = {
    tagName: 'INPUT',
    getBoundingClientRect: () => ({ left: 20, top: 40, width: 520, height: 42 })
  };
  const footprint = measureTextFootprint('Hi there', wideInput);
  assert.ok(footprint.width < 120, `Expected tight text footprint width (<120), got ${footprint.width}`);
  assert.equal(footprint.width < 520, true);
});

test('particle/wave loader cancels all RAF handles on close and respects reduced motion', () => {
  const ctx = createContentContext(false);
  const { sandbox, activeRafs, cancelledRafs } = ctx;
  const anchor = { left: 100, top: 100, bottom: 130, width: 240, height: 64 };

  sandbox.VT.ui.showTooltip(anchor, { status: 'loading', sourceText: 'Line one\nLine two\nLine three' });
  sandbox.VT.ui.showDraftWaveOverlay({ left: 40, top: 40, width: 260, height: 50 }, 'Draft text');
  assert.equal(sandbox.VT.uiHelpers.getActiveRafCount(), 2);
  assert.equal(activeRafs.size, 2);

  sandbox.VT.ui.hideTooltip();
  sandbox.VT.ui.hideDraftWaveOverlay(true);
  assert.equal(sandbox.VT.uiHelpers.getActiveRafCount(), 0);
  assert.equal(activeRafs.size, 0);
  assert.equal(cancelledRafs.length, 2);

  const reduced = createContentContext(false, { reducedMotion: true });
  reduced.sandbox.VT.ui.showTooltip(anchor, { status: 'loading', sourceText: 'Reduced motion' });
  reduced.sandbox.VT.ui.showDraftWaveOverlay({ left: 40, top: 40, width: 260, height: 50 }, 'Draft');
  assert.equal(reduced.sandbox.VT.uiHelpers.getActiveRafCount(), 0);
  assert.equal(reduced.activeRafs.size, 0);
});

test('toolbar is positioned from the selected Range rect, not the viewport origin', async () => {
  const { document, documentListeners } = createContentContext();
  documentListeners.get('mouseup')[0]({
    target: document,
    clientX: 100,
    clientY: 100,
    composedPath: () => [document]
  });
  await new Promise((resolve) => setTimeout(resolve, 20));

  const host = document.documentElement.children[0];
  const dock = host.shadowRoot.children.find((child) => child.classList.contains('vt-selection-dock'));
  assert.equal(dock.style.left, '231px');
  assert.equal(dock.style.top, '166px');
  assert.notDeepEqual([dock.style.left, dock.style.top], ['0px', '0px']);
});

test('Shadow DOM button click sends the first translation request and throttle blocks only duplicates', async () => {
  const context = createContentContext();
  const { sandbox, document, documentListeners } = context;
  documentListeners.get('mouseup')[0]({
    target: document,
    clientX: 100,
    clientY: 100,
    composedPath: () => [document]
  });
  await new Promise((resolve) => setTimeout(resolve, 20));

  const host = document.documentElement.children[0];
  const shadowRoot = host.shadowRoot;
  const dock = shadowRoot.children.find((child) => child.classList.contains('vt-selection-dock'));
  const readButton = dock.children[0];
  const event = {
    target: host,
    composedPath: () => [readButton, dock, shadowRoot, host, document],
    preventDefault() { this.defaultPrevented = true; },
    stopPropagation() { this.propagationStopped = true; }
  };

  documentListeners.get('mousedown')[0](event);
  documentListeners.get('mouseup')[0](event);
  assert.equal(dock.classList.contains('vt-is-exiting'), false);

  readButton.listeners.get('mousedown')[0](event);
  assert.equal(event.defaultPrevented, true);
  sandbox.VT.ui.showTooltip = () => {};
  const click = { ...event };
  readButton.listeners.get('click')[0](click);
  assert.equal(context.messageCount, 1, 'the first click must not be throttled');
  readButton.listeners.get('click')[0]({ ...event });
  assert.equal(context.messageCount, 1, 'a rapid duplicate click must be throttled');
});

test('tooltip header replaces truncated engine pill with interactive (i) info icon and auto-closing popover', () => {
  const { sandbox, document, documentListeners } = createContentContext(false);
  const anchor = { left: 120, top: 140, bottom: 160, width: 160, height: 22 };
  const fullModelLabel = 'Gemini · Gemini 3.5 Flash Preview Very Long Name';

  sandbox.VT.ui.showTooltip(anchor, {
    status: 'ready',
    translation: 'Namaste',
    detectedLang: 'en',
    targetLang: 'hinglish',
    engine: 'gemini',
    modelTag: fullModelLabel
  });

  const shadowRoot = document.documentElement.children[0].shadowRoot;
  const tooltip = shadowRoot.children.find((child) => child.classList.contains('vt-tooltip'));
  const header = tooltip.children.find((child) => child.classList.contains('vt-tooltip-header'));
  const meta = header.children[0];

  assert.equal(meta.children.some((c) => c.classList.contains('vt-engine-pill')), false);
  const infoWrap = meta.children.find((c) => c.classList.contains('vt-info-wrap'));
  assert.ok(infoWrap);

  const infoBtn = infoWrap.children[0];
  const popover = infoWrap.children[1];
  assert.equal(infoBtn.className, 'vt-info-btn');
  assert.equal(infoBtn.children[0].tagName, 'SVG');
  assert.equal(infoBtn.attributes['aria-expanded'], 'false');
  assert.equal(popover.className, 'vt-info-popover');
  assert.equal(popover.hidden, true);
  assert.equal(popover.textContent, fullModelLabel);

  // Clicking (i) stops propagation so header drag never starts and toggles popover open
  let stopped = false;
  const downEvt = { button: 0, clientX: 150, clientY: 150, stopPropagation() { stopped = true; } };
  infoBtn.listeners.get('pointerdown')[0](downEvt);
  assert.equal(stopped, true);
  assert.equal(sandbox.VT.ui.isDragging(), false);

  infoBtn.listeners.get('click')[0]({ stopPropagation() {} });
  assert.equal(popover.hidden, false);
  assert.equal(infoBtn.attributes['aria-expanded'], 'true');

  // Pressing Escape closes the popover and stops propagation before closing tooltip
  let escStopped = false;
  for (const fn of [...(documentListeners.get('keydown') || [])]) {
    fn({ key: 'Escape', stopPropagation() { escStopped = true; } });
  }
  assert.equal(escStopped, true);
  assert.equal(popover.hidden, true);
  assert.equal(infoBtn.attributes['aria-expanded'], 'false');

  // Reopen and close via click elsewhere inside tooltip
  infoBtn.listeners.get('click')[0]({ stopPropagation() {} });
  assert.equal(popover.hidden, false);
  for (const fn of [...(tooltip.listeners.get('click') || [])]) {
    fn({ target: tooltip });
  }
  assert.equal(popover.hidden, true);

  // Reopen and close via outside page pointerdown
  infoBtn.listeners.get('click')[0]({ stopPropagation() {} });
  assert.equal(popover.hidden, false);
  for (const fn of [...(documentListeners.get('pointerdown') || [])]) {
    fn({ target: document.documentElement, composedPath: () => [document.documentElement] });
  }
  assert.equal(popover.hidden, true);

  // Reopen and toggle closed via second click on (i), and verify drag auto-closes when open
  infoBtn.listeners.get('click')[0]({ stopPropagation() {} });
  assert.equal(popover.hidden, false);
  infoBtn.listeners.get('click')[0]({ stopPropagation() {} });
  assert.equal(popover.hidden, true);

  infoBtn.listeners.get('click')[0]({ stopPropagation() {} });
  assert.equal(popover.hidden, false);
  tooltip.listeners.get('pointerdown')[0]({
    button: 0,
    target: header,
    clientX: 140,
    clientY: 150,
    preventDefault() {},
    stopPropagation() {}
  });
  assert.equal(popover.hidden, true);
  assert.equal(documentListeners.get('keydown').length, 0);
});

test('selection error handling separates invalidated context from background failures and logs lastError', async () => {
  const ctx = createContentContext(true);
  const { sandbox, document } = ctx;

  const logged = [];
  const origError = console.error;
  const origConsole = sandbox.console;
  sandbox.console = { ...console, error: (...args) => logged.push(args.join(' ')) };
  console.error = (...args) => logged.push(args.join(' '));
  try {
    // 1. Real background messaging error logs runtime.lastError.message and shows unavailable tooltip
    sandbox.chrome.runtime.lastError = { message: 'Could not establish connection. Receiving end does not exist.' };
    sandbox.chrome.runtime.sendMessage = async () => {
      throw new Error('Could not establish connection. Receiving end does not exist.');
    };
    const origNow = sandbox.Date.now;
    let tick = 20000;
    sandbox.Date.now = () => (tick += 1000);

    // Click Read on selection dock
    ctx.documentListeners.get('mouseup')[0]({ target: document, clientX: 100, clientY: 100, composedPath: () => [document] });
    await new Promise((resolve) => setTimeout(resolve, 25));
    const shadowRoot = document.documentElement.children[0].shadowRoot;
    const dock = shadowRoot.children.find((child) => child.classList.contains('vt-selection-dock'));
    await dock.children[0].listeners.get('click')[0]({ preventDefault() {}, stopPropagation() {} });
    await new Promise((resolve) => setTimeout(resolve, 10));

    let tooltip = shadowRoot.children.find((child) => child.classList.contains('vt-tooltip'));
    let body = tooltip.children.find((child) => child.classList.contains('vt-tooltip-body'));
    assert.equal(body.textContent, 'Extension background service unavailable');
    assert.ok(logged.some((msg) => msg.includes('Receiving end does not exist')));

    // 2. Extension context invalidated shows clear refresh prompt without misblaming service worker
    sandbox.chrome.runtime.lastError = null;
    sandbox.chrome.runtime.sendMessage = async () => {
      throw new Error('Extension context invalidated.');
    };
    ctx.documentListeners.get('mouseup')[0]({ target: document, clientX: 100, clientY: 100, composedPath: () => [document] });
    await new Promise((resolve) => setTimeout(resolve, 25));
    const dock2 = shadowRoot.children.find((child) => child.classList.contains('vt-selection-dock'));
    await dock2.children[0].listeners.get('click')[0]({ preventDefault() {}, stopPropagation() {} });
    await new Promise((resolve) => setTimeout(resolve, 10));

    tooltip = shadowRoot.children.find((child) => child.classList.contains('vt-tooltip'));
    body = tooltip.children.find((child) => child.classList.contains('vt-tooltip-body'));
    assert.equal(body.textContent, 'Extension updated — refresh this tab');
    sandbox.Date.now = origNow;
  } finally {
    console.error = origError;
    sandbox.console = origConsole;
  }
});

test('reply shortcut supports capture keydown + command dedup, full textarea draft, selection slice, contenteditable, and empty-focus toast', async () => {
  const ctx = createContentContext(true);
  const { sandbox, document, documentListeners, runtimeOnMessageListeners } = ctx;
  let nowTick = 50000;
  sandbox.Date.now = () => nowTick;

  const textarea = {
    nodeType: 1,
    tagName: 'TEXTAREA',
    type: 'textarea',
    value: 'Hola amigo',
    selectionStart: 0,
    selectionEnd: 0,
    disabled: false,
    readOnly: false,
    isConnected: true,
    events: [],
    focus() {},
    setSelectionRange(s, e) { this.selectionStart = s; this.selectionEnd = e; },
    dispatchEvent(evt) { this.events.push(evt.type); },
    getBoundingClientRect: () => ({ left: 40, top: 80, right: 240, bottom: 120, width: 200, height: 40 })
  };

  // 1. Keydown + command inside 300ms window deduplicates to 1 translation and translates entire draft
  document.activeElement = textarea;
  document.hasFocus = () => true;
  documentListeners.get('keydown')[0]({
    isTrusted: true,
    ctrlKey: true,
    shiftKey: true,
    code: 'Space',
    preventDefault() {},
    stopPropagation() {}
  });
  nowTick += 50;
  runtimeOnMessageListeners[0]({ action: 'TRANSLATE_ACTIVE_DRAFT' });
  await new Promise((resolve) => setTimeout(resolve, 15));
  assert.equal(ctx.messageCount, 1);
  assert.equal(textarea.value, 'translated text');
  assert.equal(textarea.events.includes('input'), true);

  // 2. Contenteditable composer replacement via Range fallback + InputEvent
  nowTick += 1000;
  let ceText = 'Buenos dias';
  const ceNode = {
    nodeType: 1,
    tagName: 'DIV',
    isContentEditable: true,
    isConnected: true,
    events: [],
    parentElement: null,
    get textContent() { return ceText; },
    set textContent(v) { ceText = String(v); },
    focus() {},
    dispatchEvent(evt) { this.events.push(evt.type); },
    getBoundingClientRect: () => ({ left: 50, top: 140, right: 260, bottom: 180, width: 210, height: 40 })
  };
  document.createRange = () => ({
    selectNodeContents() {},
    deleteContents() { ceText = ''; },
    insertNode(node) { ceText = node.textContent; },
    setStartAfter() {},
    collapse() {}
  });
  document.createTextNode = (txt) => ({ textContent: txt });
  const ceSel = { rangeCount: 0, removeAllRanges() {}, addRange() {} };
  sandbox.window.getSelection = () => ceSel;
  document.activeElement = ceNode;
  documentListeners.get('keydown')[0]({
    isTrusted: true,
    metaKey: true,
    shiftKey: true,
    code: 'Space',
    preventDefault() {},
    stopPropagation() {}
  });
  await new Promise((resolve) => setTimeout(resolve, 15));
  assert.equal(ctx.messageCount, 2);
  assert.equal(ceText, 'translated text');
  assert.equal(ceNode.events.includes('input'), true);

  // 3. Pressing shortcut when no editable field or text is focused shows a toast
  nowTick += 1000;
  document.activeElement = null;
  documentListeners.get('keydown')[0]({
    isTrusted: true,
    ctrlKey: true,
    shiftKey: true,
    code: 'Space',
    preventDefault() {},
    stopPropagation() {}
  });
  const shadowRoot = document.documentElement.children[0].shadowRoot;
  const toast = shadowRoot.children.find((child) => child.classList.contains('vt-toast'));
  assert.ok(toast);
  assert.match(toast.textContent, /Focus a reply box/i);
});

test('single Ctrl+Shift+Space press completes replacement even when Space/Shift keyup fires mid-flight', async () => {
  const ctx = createContentContext(true);
  const { sandbox, document, documentListeners } = ctx;
  let nowTick = 70000;
  sandbox.Date.now = () => nowTick;

  let resolveFirst;
  sandbox.chrome.runtime.sendMessage = () => new Promise((resolve) => {
    resolveFirst = resolve;
  });

  const textarea = {
    nodeType: 1,
    tagName: 'TEXTAREA',
    type: 'textarea',
    value: 'Hola amigo',
    selectionStart: 0,
    selectionEnd: 4,
    disabled: false,
    readOnly: false,
    isConnected: true,
    events: [],
    focus() {},
    setSelectionRange(s, e) { this.selectionStart = s; this.selectionEnd = e; },
    dispatchEvent(evt) { this.events.push(evt.type); },
    getBoundingClientRect: () => ({ left: 40, top: 80, right: 240, bottom: 120, width: 200, height: 40 })
  };

  document.activeElement = textarea;
  documentListeners.get('keydown')[0]({
    isTrusted: true,
    ctrlKey: true,
    shiftKey: true,
    code: 'Space',
    preventDefault() {},
    stopPropagation() {}
  });
  await new Promise((resolve) => setTimeout(resolve, 0));
  assert.equal(typeof resolveFirst, 'function', 'draft translation request must be in flight');

  // Simulate normal key releases while the first uncached request is still pending.
  for (const fn of documentListeners.get('keyup') || []) {
    fn({ key: ' ', code: 'Space', ctrlKey: true, shiftKey: true, composedPath: () => [textarea] });
    fn({ key: 'Shift', code: 'ShiftLeft', ctrlKey: true, shiftKey: false, composedPath: () => [textarea] });
    fn({ key: 'Control', code: 'ControlLeft', ctrlKey: false, shiftKey: false, composedPath: () => [textarea] });
  }

  resolveFirst({ ok: true, translation: 'Hello', detectedLang: 'es', engine: 'google' });
  await new Promise((resolve) => setTimeout(resolve, 15));

  assert.equal(textarea.value, 'Hello amigo');
  const shadowRoot = document.documentElement.children[0].shadowRoot;
  const toast = shadowRoot.children.find((child) => child.classList.contains('vt-toast'));
  assert.ok(toast);
  assert.equal(toast.textContent, '✓ Draft translated');

  // Escape while a draft request is in flight still cancels cleanly without replacing text.
  nowTick += 1000;
  let resolveSecond;
  sandbox.chrome.runtime.sendMessage = () => new Promise((resolve) => {
    resolveSecond = resolve;
  });
  textarea.selectionStart = 0;
  textarea.selectionEnd = 0;
  documentListeners.get('keydown')[0]({
    isTrusted: true,
    ctrlKey: true,
    shiftKey: true,
    code: 'Space',
    preventDefault() {},
    stopPropagation() {}
  });
  documentListeners.get('keydown')[0]({ key: 'Escape' });
  resolveSecond({ ok: true, translation: 'Should not apply', detectedLang: 'en', engine: 'google' });
  await new Promise((resolve) => setTimeout(resolve, 15));
  assert.equal(textarea.value, 'Hello amigo');
});
