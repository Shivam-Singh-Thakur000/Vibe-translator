(function (root) {
  'use strict';

  const VT = root.VT;
  const SVG_NS = 'http://www.w3.org/2000/svg';
  const EXIT_DURATION_MS = 115;
  const REVEAL_DURATION_MS = 160;

  const MIN_TOOLTIP_WIDTH = 220;
  const MIN_TOOLTIP_HEIGHT = 110;
  const MAX_TOOLTIP_WIDTH = 640;
  const MAX_TOOLTIP_HEIGHT = 520;

  let uiHost = null;
  let uiShadowRoot = null;
  let selectionDock = null;
  let dockExitTimer = null;
  let tooltipEl = null;
  let tooltipExitTimer = null;
  let tooltipWaveCtrl = null;
  let tooltipFadeTimer = null;
  let tooltipFadeEl = null;
  let tooltipWasLoading = false;
  let currentTooltipState = null;
  let draftOverlayEl = null;
  let draftOverlayCtrl = null;
  let draftOverlayTimer = null;
  let toastEl = null;
  let toastTimer = null;
  let isTooltipPinned = false;
  let isTooltipDragging = false;
  let isTooltipResizing = false;
  let customTooltipSize = null;
  let stopDragCleanup = null;
  let stopResizeCleanup = null;
  let stopClothSettle = null;
  let closeInfoPopover = null;
  let clothPool = null;
  const activeRafHandles = new Set();

  function ensureClothPool() {
    if (clothPool) return clothPool;
    if (!VT.clothMesh?.createClothPool) return null;
    clothPool = VT.clothMesh.createClothPool(getUiRoot());
    return clothPool;
  }

  function disposeClothPool() {
    if (!clothPool) return;
    clothPool.dispose();
    clothPool = null;
  }

  function prefersReducedMotion() {
    try {
      const mm = typeof root.matchMedia === 'function' ? root.matchMedia : root.window?.matchMedia;
      return Boolean(typeof mm === 'function' && mm.call(root.window || root, '(prefers-reduced-motion: reduce)')?.matches);
    } catch {
      return false;
    }
  }

  function scheduleRaf(cb) {
    if (typeof root.requestAnimationFrame !== 'function') return null;
    const id = root.requestAnimationFrame((ts) => {
      activeRafHandles.delete(id);
      cb(ts);
    });
    activeRafHandles.add(id);
    return id;
  }

  function cancelRaf(id) {
    if (id === null || id === undefined) return;
    activeRafHandles.delete(id);
    if (typeof root.cancelAnimationFrame === 'function') {
      root.cancelAnimationFrame(id);
    }
  }

  function clamp(value, min, max) {
    return Math.min(Math.max(value, min), max);
  }

  function getUiRoot() {
    if (uiShadowRoot) return uiShadowRoot;
    uiHost = document.createElement('div');
    uiHost.setAttribute('aria-label', 'Vibe-Translator UI');
    uiHost.style.cssText = 'all:initial;position:fixed;top:0;left:0;width:0;height:0;z-index:2147483647;pointer-events:none;overflow:visible;';
    uiShadowRoot = uiHost.attachShadow({ mode: 'closed' });
    const stylesheet = document.createElement('style');
    stylesheet.textContent = VT.SHADOW_STYLES;
    uiShadowRoot.appendChild(stylesheet);
    document.documentElement.appendChild(uiHost);
    return uiShadowRoot;
  }

  function clampPosition(left, top, width, height) {
    const pad = 8;
    const maxLeft = Math.max(pad, window.innerWidth - width - pad);
    const maxTop = Math.max(pad, window.innerHeight - height - pad);
    return {
      left: clamp(left, pad, maxLeft),
      top: clamp(top, pad, maxTop)
    };
  }

  function clampTooltipSize(width, height, left = 8, top = 8) {
    const pad = 8;
    const maxW = Math.max(MIN_TOOLTIP_WIDTH, Math.min(MAX_TOOLTIP_WIDTH, window.innerWidth - left - pad));
    const maxH = Math.max(MIN_TOOLTIP_HEIGHT, Math.min(MAX_TOOLTIP_HEIGHT, window.innerHeight - top - pad));
    return {
      width: Math.round(clamp(width, MIN_TOOLTIP_WIDTH, maxW)),
      height: Math.round(clamp(height, MIN_TOOLTIP_HEIGHT, maxH))
    };
  }

  function computeWaveStageSize(anchor, sourceText = '') {
    const rawW = Number(anchor?.width) || 0;
    const rawH = Number(anchor?.height) || 0;
    const text = String(sourceText || '').trim();
    const lines = text
      ? Math.max(1, text.split(/\r?\n/).reduce((sum, line) => sum + Math.max(1, Math.ceil(line.length / 42)), 0))
      : 2;
    const estimatedHeight = rawH > 10 ? Math.max(rawH, lines * 18) : lines * 20;
    const estimatedWidth = rawW > 0 ? rawW + 18 : (text ? text.length * 7.8 + 20 : 184);
    const width = Math.round(clamp(estimatedWidth, 56, 332));
    const height = Math.round(clamp(estimatedHeight, 26, 220));
    return { width, height };
  }

  // Dual-phased wave centers: Wave 2 enters left at 0 the instant Wave 1 exits right at width
  function computeDualWaveCenters(nowMs, width, speedPxPerMs = 0.09) {
    const w = Math.max(1, Number(width) || 1);
    const phase = ((Number(nowMs) || 0) * speedPxPerMs) % w;
    return [phase - w, phase, phase + w];
  }

  function getParticleWaveSpec(width, height) {
    const area = Math.max(1, width * height);
    const count = clamp(Math.round(area * 3.84), 4800, 16000);
    return { count, minRadius: 0.65, maxRadius: 1.25 };
  }

  function svgEl(tag, attrs, cls) {
    const el = document.createElementNS(SVG_NS, tag);
    for (const [k, v] of Object.entries(attrs)) {
      el.setAttribute(k, String(v));
    }
    if (cls) el.classList.add(cls);
    return el;
  }

  function createHairlineButtonSvg(role) {
    const svg = svgEl('svg', { viewBox: '0 0 24 18', fill: 'none', 'aria-hidden': 'true' }, 'vt-btn-hairline-svg');
    svg.appendChild(svgEl('path', {
      d: 'M3.8 5L7.4 13L11 5',
      'stroke-width': '1.75',
      'stroke-linecap': 'round',
      'stroke-linejoin': 'round'
    }, 'vt-hl-glyph'));

    const arrowPaths = role === 'replace'
      ? ['M14.2 12.6L19.8 5.8', 'M15.4 5.8H19.8V10.2']
      : ['M17.2 5V13', 'M14.5 10.3L17.2 13L19.9 10.3'];
    for (const d of arrowPaths) {
      svg.appendChild(svgEl('path', {
        d,
        'stroke-width': '1.65',
        'stroke-linecap': 'round',
        'stroke-linejoin': 'round'
      }, 'vt-hl-vector'));
    }
    return svg;
  }

  function createDragGripIcon() {
    const svg = svgEl('svg', { viewBox: '0 0 10 12', fill: 'currentColor', 'aria-hidden': 'true' }, 'vt-drag-grip');
    const dots = [
      [2.5, 2.5], [7.5, 2.5],
      [2.5, 6], [7.5, 6],
      [2.5, 9.5], [7.5, 9.5]
    ];
    for (const [cx, cy] of dots) {
      svg.appendChild(svgEl('circle', { cx, cy, r: 1 }));
    }
    return svg;
  }

  function createCloseIcon() {
    const svg = svgEl('svg', {
      viewBox: '0 0 12 12',
      fill: 'none',
      stroke: 'currentColor',
      'stroke-width': '1.5',
      'stroke-linecap': 'round',
      'aria-hidden': 'true'
    });
    svg.style.width = '10px';
    svg.style.height = '10px';
    for (const d of ['M3 3L9 9', 'M9 3L3 9']) {
      svg.appendChild(svgEl('path', { d }));
    }
    return svg;
  }

  function createResizeGripIcon() {
    const svg = svgEl('svg', {
      viewBox: '0 0 10 10',
      fill: 'none',
      stroke: 'currentColor',
      'stroke-width': '1.4',
      'stroke-linecap': 'round',
      'aria-hidden': 'true'
    }, 'vt-resize-icon');
    for (const d of ['M9 4L4 9', 'M9 7L7 9']) {
      svg.appendChild(svgEl('path', { d }));
    }
    return svg;
  }

  function attachHairlinePointer(btn) {
    const reset = () => {
      btn.style?.setProperty?.('--vt-sheen', '0');
      btn.style?.setProperty?.('--vt-tilt-x', '0deg');
      btn.style?.setProperty?.('--vt-tilt-y', '0deg');
    };
    const onMove = (e) => {
      if (prefersReducedMotion() || typeof btn.getBoundingClientRect !== 'function' || !btn.style?.setProperty) return;
      const rect = btn.getBoundingClientRect();
      if (!rect.width || !rect.height) return;
      const nx = clamp(((e.clientX - rect.left) / rect.width) * 2 - 1, -1, 1);
      const ny = clamp(((e.clientY - rect.top) / rect.height) * 2 - 1, -1, 1);
      btn.style.setProperty('--vt-px', `${((nx + 1) * 50).toFixed(1)}%`);
      btn.style.setProperty('--vt-py', `${((ny + 1) * 50).toFixed(1)}%`);
      btn.style.setProperty('--vt-sheen', '1');
      btn.style.setProperty('--vt-tilt-x', `${(-ny * 5).toFixed(2)}deg`);
      btn.style.setProperty('--vt-tilt-y', `${(nx * 6).toFixed(2)}deg`);
    };
    btn.addEventListener('pointermove', onMove);
    btn.addEventListener('pointerleave', reset);
  }

  function buildActionButton({ role, className, hint, ariaLabel, onClick }) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = `vt-selection-btn ${className}`;
    btn.setAttribute('data-role', role);
    btn.setAttribute('data-hint', hint);
    btn.setAttribute('aria-label', ariaLabel);
    btn.title = ariaLabel;

    const face = document.createElement('span');
    face.className = 'vt-btn-face';
    face.setAttribute('aria-hidden', 'true');

    const sheen = document.createElement('span');
    sheen.className = 'vt-btn-sheen';
    face.appendChild(sheen);
    face.appendChild(createHairlineButtonSvg(role));
    btn.appendChild(face);

    attachHairlinePointer(btn);

    btn.addEventListener('mousedown', (e) => {
      // Keep editable selection and focus intact until click handler executes.
      e.preventDefault();
      e.stopPropagation();
    });
    btn.addEventListener('click', (e) => {
      e.preventDefault();
      e.stopPropagation();
      onClick();
    });

    return btn;
  }

  const IS_LITTLE_ENDIAN = new Uint8Array(new Uint32Array([0x0a0b0c0d]).buffer)[0] === 0x0d;

  const WAVE_PALETTE_RGBA = [
    [148, 163, 184, 42],
    [148, 163, 184, 78],
    [203, 213, 225, 108],
    [228, 228, 231, 144],
    [241, 245, 249, 196],
    [248, 250, 252, 242]
  ];

  const WAVE_BUCKET_STYLES = [
    'rgba(148, 163, 184, 0.16)',
    'rgba(148, 163, 184, 0.30)',
    'rgba(203, 213, 225, 0.42)',
    'rgba(228, 228, 231, 0.56)',
    'rgba(241, 245, 249, 0.76)',
    'rgba(248, 250, 252, 0.94)'
  ];

  function buildEdgeFeatherLut(length, edgeFraction) {
    const lut = new Float32Array(length);
    const edgePx = Math.max(1, length * edgeFraction);
    for (let i = 0; i < length; i++) {
      const dist = Math.min(i + 0.5, length - 0.5 - i);
      const t = clamp(dist / edgePx, 0, 1);
      lut[i] = t * t * (3 - 2 * t);
    }
    return lut;
  }

  function writePixelMaxAlpha(buf32, offset, r, g, b, a) {
    if (a <= 0) return;
    const oldPx = buf32[offset];
    if (IS_LITTLE_ENDIAN) {
      if ((oldPx >>> 24) >= a) return;
      buf32[offset] = (((a & 255) << 24) | ((b & 255) << 16) | ((g & 255) << 8) | (r & 255)) >>> 0;
    } else {
      if ((oldPx & 255) >= a) return;
      buf32[offset] = (((r & 255) << 24) | ((g & 255) << 16) | ((b & 255) << 8) | (a & 255)) >>> 0;
    }
  }

  // Magnetic-sand 8x ultra-dense 3D micro-grain particle wave rendered via pre-allocated ImageData/Uint32Array
  function createParticleWaveStage({ width, height, stageClass = 'vt-wave-stage' }) {
    const stage = document.createElement('div');
    stage.className = stageClass;
    stage.style.width = `${width}px`;
    stage.style.height = `${height}px`;

    const canvas = document.createElement('canvas');
    canvas.className = 'vt-wave-canvas';
    const dpr = clamp(Number(root.devicePixelRatio) || 1, 1, 2);
    const pixW = Math.max(1, Math.round(width * dpr));
    const pixH = Math.max(1, Math.round(height * dpr));
    canvas.width = pixW;
    canvas.height = pixH;
    stage.appendChild(canvas);

    const ctx = typeof canvas.getContext === 'function' ? canvas.getContext('2d') : null;
    const hasPixelBuffer = Boolean(ctx && typeof ctx.createImageData === 'function' && typeof ctx.putImageData === 'function');
    const imgData = hasPixelBuffer ? ctx.createImageData(pixW, pixH) : null;
    const buf32 = imgData ? new Uint32Array(imgData.data.buffer) : null;
    const fadeX = buf32 ? buildEdgeFeatherLut(pixW, 0.1) : null;
    const fadeY = buf32 ? buildEdgeFeatherLut(pixH, 0.12) : null;

    const { count, minRadius, maxRadius } = getParticleWaveSpec(width, height);
    const fov = 220;
    const particles = new Array(count);
    const bucketCoords = buf32 ? null : WAVE_BUCKET_STYLES.map(() => new Float32Array(count * 3));
    const bucketCounts = buf32 ? null : new Int32Array(WAVE_BUCKET_STYLES.length);

    for (let i = 0; i < count; i++) {
      // Halton-like low-discrepancy scatter for uniform 8x magnetic-sand coverage
      const u = ((i * 0.61803398875) % 1);
      const v = ((i * 0.38196601125 + (i % 29) * 0.03448) % 1);
      const w = ((i * 0.7548776662) % 1);
      particles[i] = {
        x: u * width,
        y: (0.1 + v * 0.8) * height,
        z: -16 + w * 64,
        r: minRadius + ((i * 17) % 8) * ((maxRadius - minRadius) / 7),
        phase: (i * 0.53) % (Math.PI * 2),
        drift: 0.012 + (i % 5) * 0.004,
        tone: i % 3
      };
    }

    let rafId = null;
    let destroyed = false;

    function drawFrame(now) {
      if (!ctx || destroyed) return;
      const centers = computeDualWaveCenters(now, width, 0.09);
      const sigma = clamp(width * 0.16, 16, 48);
      const twoSigmaSq = 2 * sigma * sigma;
      const troughOffset = sigma * 1.35;
      const troughSq = 2 * (sigma * 0.85) * (sigma * 0.85);
      const halfW = width * 0.5;
      const halfH = height * 0.5;

      if (buf32) {
        buf32.fill(0);
        for (let i = 0; i < particles.length; i++) {
          const p = particles[i];
          let signedDist = Infinity;
          for (let k = 0; k < centers.length; k++) {
            const d = p.x - centers[k];
            if (Math.abs(d) < Math.abs(signedDist)) signedDist = d;
          }

          const crest = Math.exp(-(signedDist * signedDist) / twoSigmaSq);
          const troughDist = signedDist + troughOffset;
          const trough = signedDist < 0 ? Math.exp(-(troughDist * troughDist) / troughSq) : 0;

          const zWave = p.z - crest * 46 + trough * 22;
          const persp = fov / Math.max(55, fov + zWave);
          const liftY = -crest * (3.6 + 2.2 * Math.sin(p.y * 0.14 - now * 0.006)) + trough * 1.4;
          const scatterX = crest * Math.sin(p.phase + now * 0.005) * 1.8;

          const sx = halfW + (p.x - halfW) * persp + scatterX;
          const sy = halfH + (p.y - halfH) * persp + liftY + Math.sin(now * 0.0024 + p.phase) * 0.9;
          const px = (sx * dpr) | 0;
          const py = (sy * dpr) | 0;

          if (px >= 0 && px < pixW && py >= 0 && py < pixH) {
            let bucketIdx;
            if (crest > 0.55) bucketIdx = 5;
            else if (crest > 0.25) bucketIdx = 4;
            else if (trough > 0.35) bucketIdx = 0;
            else bucketIdx = 3 - p.tone;

            const col = WAVE_PALETTE_RGBA[bucketIdx];
            const feather = fadeX[px] * fadeY[py];
            const alpha = (col[3] * feather) | 0;
            const offset = py * pixW + px;
            writePixelMaxAlpha(buf32, offset, col[0], col[1], col[2], alpha);

            if (crest > 0.62 && p.r > 1.05 && px + 1 < pixW && py + 1 < pixH) {
              const glintAlpha = (alpha * 0.68) | 0;
              writePixelMaxAlpha(buf32, offset + 1, col[0], col[1], col[2], glintAlpha);
              writePixelMaxAlpha(buf32, offset + pixW, col[0], col[1], col[2], glintAlpha);
            }
          }

          p.x = (p.x + p.drift * 10) % width;
        }
        ctx.putImageData(imgData, 0, 0);
        return;
      }

      ctx.save();
      ctx.scale(dpr, dpr);
      ctx.clearRect(0, 0, width, height);
      bucketCounts.fill(0);
      for (let i = 0; i < particles.length; i++) {
        const p = particles[i];
        let signedDist = Infinity;
        for (let k = 0; k < centers.length; k++) {
          const d = p.x - centers[k];
          if (Math.abs(d) < Math.abs(signedDist)) signedDist = d;
        }

        const crest = Math.exp(-(signedDist * signedDist) / twoSigmaSq);
        const troughDist = signedDist + troughOffset;
        const trough = signedDist < 0 ? Math.exp(-(troughDist * troughDist) / troughSq) : 0;

        const zWave = p.z - crest * 46 + trough * 22;
        const persp = fov / Math.max(55, fov + zWave);
        const liftY = -crest * (3.6 + 2.2 * Math.sin(p.y * 0.14 - now * 0.006)) + trough * 1.4;
        const scatterX = crest * Math.sin(p.phase + now * 0.005) * 1.8;

        const sx = halfW + (p.x - halfW) * persp + scatterX;
        const sy = halfH + (p.y - halfH) * persp + liftY + Math.sin(now * 0.0024 + p.phase) * 0.9;
        const size = clamp(p.r * persp * (1 + crest * 0.25), 0.65, 1.35);

        let bucketIdx;
        if (crest > 0.55) bucketIdx = 5;
        else if (crest > 0.25) bucketIdx = 4;
        else if (trough > 0.35) bucketIdx = 0;
        else bucketIdx = 3 - p.tone;

        const ptr = bucketCounts[bucketIdx] * 3;
        const arr = bucketCoords[bucketIdx];
        arr[ptr] = sx - size * 0.5;
        arr[ptr + 1] = sy - size * 0.5;
        arr[ptr + 2] = size;
        bucketCounts[bucketIdx]++;

        p.x = (p.x + p.drift * 10) % width;
      }

      for (let b = 0; b < WAVE_BUCKET_STYLES.length; b++) {
        const n = bucketCounts[b];
        if (!n) continue;
        ctx.fillStyle = WAVE_BUCKET_STYLES[b];
        const arr = bucketCoords[b];
        for (let j = 0; j < n; j++) {
          const ptr = j * 3;
          const s = arr[ptr + 2];
          ctx.fillRect(arr[ptr], arr[ptr + 1], s, s);
        }
      }

      ctx.restore();
    }

    function tick(now) {
      if (destroyed) return;
      drawFrame(now || 0);
      rafId = scheduleRaf(tick);
    }

    if (prefersReducedMotion()) {
      drawFrame(420);
    } else {
      drawFrame(0);
      rafId = scheduleRaf(tick);
    }

    return {
      stage,
      particleCount: particles.length,
      destroy() {
        destroyed = true;
        cancelRaf(rafId);
        rafId = null;
        particles.length = 0;
      }
    };
  }

  function stopTooltipWave() {
    if (tooltipWaveCtrl) {
      tooltipWaveCtrl.destroy();
      tooltipWaveCtrl = null;
    }
  }

  function clearTooltipFadeout() {
    if (tooltipFadeTimer) {
      clearTimeout(tooltipFadeTimer);
      tooltipFadeTimer = null;
    }
    if (tooltipFadeEl) {
      tooltipFadeEl.remove();
      tooltipFadeEl = null;
    }
  }

  function removeDockNow() {
    if (dockExitTimer) {
      clearTimeout(dockExitTimer);
      dockExitTimer = null;
    }
    if (selectionDock) {
      selectionDock.remove();
      selectionDock = null;
    }
  }

  function hideSelectionButton() {
    if (!selectionDock) return;
    if (dockExitTimer) return;

    const target = selectionDock;
    target.classList.add('vt-is-exiting');
    dockExitTimer = setTimeout(() => {
      dockExitTimer = null;
      if (selectionDock === target) {
        target.remove();
        selectionDock = null;
      }
    }, EXIT_DURATION_MS);
  }

  function setButtonLoading(role) {
    if (!selectionDock) return;
    selectionDock.classList.toggle('vt-is-busy', Boolean(role));

    const buttons = selectionDock.querySelectorAll('.vt-selection-btn');
    for (const btn of buttons) {
      const existingSpinner = btn.querySelector('.vt-spinner');
      if (existingSpinner) existingSpinner.remove();
      const isTarget = Boolean(role && btn.getAttribute('data-role') === role);
      btn.classList.toggle('vt-is-loading', isTarget);
      if (isTarget) {
        const face = btn.querySelector('.vt-btn-face') || btn;
        const spinner = document.createElement('span');
        spinner.className = 'vt-spinner';
        spinner.setAttribute('aria-hidden', 'true');
        face.appendChild(spinner);
      }
    }
  }

  function clearTooltipInfoPopover() {
    if (closeInfoPopover) {
      closeInfoPopover();
      closeInfoPopover = null;
    }
  }

  function stopActiveInteractions() {
    clearTooltipInfoPopover();
    if (stopDragCleanup) {
      stopDragCleanup();
      stopDragCleanup = null;
    }
    if (stopClothSettle) {
      stopClothSettle();
      stopClothSettle = null;
    }
    if (stopResizeCleanup) {
      stopResizeCleanup();
      stopResizeCleanup = null;
    }
  }

  function resetTooltipRuntimeState() {
    stopActiveInteractions();
    disposeClothPool();
    stopTooltipWave();
    clearTooltipFadeout();
    currentTooltipState = null;
    tooltipWasLoading = false;
    isTooltipPinned = false;
    isTooltipDragging = false;
    isTooltipResizing = false;
    customTooltipSize = null;
  }

  function removeTooltipNow() {
    if (tooltipExitTimer) {
      clearTimeout(tooltipExitTimer);
      tooltipExitTimer = null;
    }
    if (tooltipEl) {
      tooltipEl.remove();
      tooltipEl = null;
    }
    resetTooltipRuntimeState();
  }

  function hideTooltip() {
    if (!tooltipEl) return;
    resetTooltipRuntimeState();
    if (tooltipExitTimer) return;

    const target = tooltipEl;
    target.classList.add('vt-is-exiting');
    tooltipExitTimer = setTimeout(() => {
      tooltipExitTimer = null;
      if (tooltipEl === target) {
        target.remove();
        tooltipEl = null;
      }
    }, EXIT_DURATION_MS);
  }

  function hideDraftWaveOverlay(immediate = false) {
    if (draftOverlayCtrl) {
      draftOverlayCtrl.destroy();
      draftOverlayCtrl = null;
    }
    if (draftOverlayTimer) {
      clearTimeout(draftOverlayTimer);
      draftOverlayTimer = null;
    }
    if (!draftOverlayEl) return;
    const target = draftOverlayEl;
    if (immediate || prefersReducedMotion()) {
      target.remove();
      draftOverlayEl = null;
      return;
    }
    target.classList.add('vt-is-exiting');
    draftOverlayTimer = setTimeout(() => {
      draftOverlayTimer = null;
      if (draftOverlayEl === target) {
        target.remove();
        draftOverlayEl = null;
      }
    }, REVEAL_DURATION_MS);
  }

  function showDraftWaveOverlay(rect, sourceText = '') {
    hideDraftWaveOverlay(true);
    if (!rect) return;
    const pad = 4;
    const width = Math.round(clamp(Number(rect.width) || 120, 36, Math.max(36, window.innerWidth - pad * 2)));
    const height = Math.round(clamp(Number(rect.height) || 28, 22, Math.max(22, Math.min(220, window.innerHeight - pad * 2))));
    const pos = clampPosition(Number(rect.left) || 8, Number(rect.top) || 8, width, height);

    const waveCtrl = createParticleWaveStage({
      width,
      height,
      stageClass: 'vt-root vt-draft-wave-overlay'
    });
    const overlay = waveCtrl.stage;
    overlay.style.left = `${pos.left}px`;
    overlay.style.top = `${pos.top}px`;
    if (sourceText) {
      overlay.setAttribute('aria-label', 'Translating draft');
    }
    overlay.setAttribute('role', 'status');

    getUiRoot().appendChild(overlay);
    draftOverlayEl = overlay;
    draftOverlayCtrl = waveCtrl;
  }

  function isInsideExtensionUI(target) {
    return Boolean(target && uiHost && (
      target === uiHost ||
      uiHost.contains(target) ||
      uiShadowRoot?.contains(target)
    ));
  }

  function isExtensionUIEvent(event) {
    const path = event?.composedPath?.() || [];
    return Boolean(uiHost && path.includes(uiHost)) || isInsideExtensionUI(event?.target);
  }

  function isDragging() {
    return isTooltipDragging || isTooltipResizing;
  }

  function showSelectionButtons(anchor, options) {
    removeDockNow();

    const myLangName = VT.getLanguageName(options.myLang);
    const replyLangName = VT.getLanguageName(options.replyLang);

    const dock = document.createElement('div');
    dock.className = 'vt-root vt-selection-dock';

    const readBtn = buildActionButton({
      role: 'read',
      className: 'vt-btn-read',
      hint: `Read \u2192 ${myLangName}`,
      ariaLabel: `Read: translate into ${myLangName}`,
      onClick: options.onRead
    });

    const replaceHint = options.isEditable
      ? `Replace \u2192 ${replyLangName}`
      : `Read \u2192 ${myLangName}`;
    const replaceLabel = options.isEditable
      ? `Reply/Replace: translate into ${replyLangName}`
      : `Translate into ${myLangName} (non-editable fallback)`;

    const replaceBtn = buildActionButton({
      role: 'replace',
      className: 'vt-btn-replace',
      hint: replaceHint,
      ariaLabel: replaceLabel,
      onClick: options.onReplace
    });

    dock.appendChild(readBtn);
    dock.appendChild(replaceBtn);

    const dockWidth = 90;
    const dockHeight = 36;
    const pos = clampPosition(anchor.right + 6, anchor.bottom + 6, dockWidth, dockHeight);
    dock.style.left = `${pos.left}px`;
    dock.style.top = `${pos.top}px`;
    if (pos.top < 44) {
      dock.classList.add('vt-hint-below');
    }
    if (pos.left < 64) {
      dock.classList.add('vt-hint-left');
    } else if (pos.left > window.innerWidth - 150) {
      dock.classList.add('vt-hint-right');
    }

    getUiRoot().appendChild(dock);
    selectionDock = dock;
  }

  function attachHeaderDrag(header, el) {
    const hasPointer = typeof root.PointerEvent === 'function';
    const startEvtName = hasPointer ? 'pointerdown' : 'mousedown';
    const moveEvtName = hasPointer ? 'pointermove' : 'mousemove';
    const upEvtName = hasPointer ? 'pointerup' : 'mouseup';

    el.addEventListener(startEvtName, (e) => {
      if (e.button !== 0) return;
      if (e.target && e.target.closest && e.target.closest('button, .vt-resize-handle, .vt-resize-edge-r, .vt-resize-edge-b')) return;
      const inHeader = Boolean(e.target && (e.target === header || header.contains?.(e.target)));
      const rect = el.getBoundingClientRect();
      const nearEdge = e.clientX - rect.left <= 12 || rect.right - e.clientX <= 12 || e.clientY - rect.top <= 12 || rect.bottom - e.clientY <= 12;
      if (!inHeader && !nearEdge) return;

      e.preventDefault();
      e.stopPropagation();

      stopActiveInteractions();

      const startX = e.clientX;
      const startY = e.clientY;
      const origLeft = parseFloat(el.style.left) || rect.left;
      const origTop = parseFloat(el.style.top) || rect.top;
      const cardW = rect.width || 280;
      const cardH = rect.height || 120;
      const headerRect = header.getBoundingClientRect ? header.getBoundingClientRect() : { bottom: rect.top + 42 };
      const bodyTopOffset = Math.max(32, Math.round(headerRect.bottom - rect.top));
      const bodyH = Math.max(40, Math.round(cardH - bodyTopOffset));

      const reduced = prefersReducedMotion();
      const clothApi = VT.clothMesh;
      const pool = !reduced && clothApi && typeof root.requestAnimationFrame === 'function'
        ? ensureClothPool()
        : null;

      isTooltipDragging = true;
      isTooltipPinned = true;
      el.classList.add('vt-is-dragging');

      if (!pool) {
        const onFlatMove = (moveEvt) => {
          moveEvt.preventDefault();
          const currentRect = el.getBoundingClientRect();
          const pos = clampPosition(
            origLeft + (moveEvt.clientX - startX),
            origTop + (moveEvt.clientY - startY),
            currentRect.width || 280,
            currentRect.height || 110
          );
          el.style.left = `${pos.left}px`;
          el.style.top = `${pos.top}px`;
        };

        const endFlatDrag = () => {
          window.removeEventListener(moveEvtName, onFlatMove, true);
          window.removeEventListener(upEvtName, onFlatUp, true);
          if (hasPointer) window.removeEventListener('pointercancel', endFlatDrag, true);
          window.removeEventListener('blur', endFlatDrag);
          el.classList.remove('vt-is-dragging');
          stopDragCleanup = null;
          setTimeout(() => {
            isTooltipDragging = false;
          }, 0);
        };

        const onFlatUp = (upEvt) => {
          upEvt.preventDefault();
          upEvt.stopPropagation();
          endFlatDrag();
        };

        stopDragCleanup = endFlatDrag;
        window.addEventListener(moveEvtName, onFlatMove, true);
        window.addEventListener(upEvtName, onFlatUp, true);
        if (hasPointer) window.addEventListener('pointercancel', endFlatDrag, true);
        window.addEventListener('blur', endFlatDrag);
        return;
      }

      // Curtain/scroll architecture: single-frame synchronized header + hanging cloth body
      const bodyEl = el.querySelector?.('.vt-tooltip-body');
      const vibeEl = el.querySelector?.('.vt-vibe-row');
      const footerEl = el.querySelector?.('.vt-card-footer');
      const getStyle = typeof root.getComputedStyle === 'function' ? root.getComputedStyle : root.window?.getComputedStyle;
      const tipStyle = getStyle && el.nodeType === 1 ? getStyle(el) : null;
      const headerStyle = getStyle && header ? getStyle(header) : null;
      const bodyStyle = getStyle && bodyEl ? getStyle(bodyEl) : null;
      const footerStyle = getStyle && footerEl ? getStyle(footerEl) : null;

      // Capture computed color strings BEFORE vt-is-cloth-active makes the outer card transparent
      const capturedStyleStrings = {
        bodyBackgroundColor: bodyStyle?.backgroundColor,
        backgroundColor: tipStyle?.backgroundColor,
        headerBackgroundColor: headerStyle?.backgroundColor,
        bodyBorderColor: bodyStyle?.borderBottomColor,
        borderColor: tipStyle?.borderBottomColor,
        headerBorderColor: headerStyle?.borderLeftColor,
        radiusBL: parseFloat(tipStyle?.borderBottomLeftRadius) || 12,
        radiusBR: parseFloat(tipStyle?.borderBottomRightRadius) || 12,
        fontFamily: bodyStyle?.fontFamily,
        fontSize: bodyStyle?.fontSize,
        fontWeight: bodyStyle?.fontWeight,
        lineHeight: parseFloat(bodyStyle?.lineHeight) || 20.5,
        letterSpacing: bodyStyle?.letterSpacing,
        color: bodyStyle?.color,
        padRight: parseFloat(bodyStyle?.paddingRight) || 4,
        footerColor: footerStyle?.color,
        footerBorderColor: footerStyle?.borderTopColor,
        footerPadTop: parseFloat(footerStyle?.paddingTop) || 7
      };

      el.classList.add('vt-is-cloth-active');
      const activeHeaderRect = header.getBoundingClientRect ? header.getBoundingClientRect() : {
        left: origLeft,
        right: origLeft + cardW,
        width: cardW,
        bottom: origTop + bodyTopOffset
      };
      const activeCardRect = el.getBoundingClientRect ? el.getBoundingClientRect() : rect;
      const headerWidth = Math.max(120, Math.round(activeHeaderRect.width || cardW));
      const pinStartLeft = activeHeaderRect.width > 0 ? activeHeaderRect.left : origLeft;
      const pinStartRight = activeHeaderRect.width > 0 ? activeHeaderRect.right : (origLeft + headerWidth);
      const pinStartBottom = activeHeaderRect.width > 0 ? activeHeaderRect.bottom : (origTop + bodyTopOffset);
      const seamBodyH = Math.max(40, Math.round((activeCardRect.bottom || (origTop + cardH)) - pinStartBottom));

      // Extract exact wrapped DOM text lines when available so cloth matches DOM 1:1
      let wrappedLines = null;
      if (bodyEl?.firstChild && bodyEl.firstChild.nodeType === 3 && typeof document.createRange === 'function') {
        try {
          const text = bodyEl.firstChild.textContent || '';
          const range = document.createRange();
          const lines = [];
          let lineStart = 0;
          let lastTop = null;
          for (let idx = 0; idx < text.length; idx++) {
            if (text[idx] === '\n') {
              lines.push(text.slice(lineStart, idx));
              lineStart = idx + 1;
              lastTop = null;
              continue;
            }
            range.setStart(bodyEl.firstChild, idx);
            range.setEnd(bodyEl.firstChild, idx + 1);
            const charRect = range.getBoundingClientRect();
            if (charRect && charRect.height > 0) {
              if (lastTop !== null && charRect.top - lastTop > charRect.height * 0.5) {
                lines.push(text.slice(lineStart, idx));
                lineStart = idx;
              }
              lastTop = charRect.top;
            }
          }
          if (lineStart <= text.length) lines.push(text.slice(lineStart));
          if (lines.length) wrappedLines = lines;
        } catch {
          wrappedLines = null;
        }
      }

      const bodyRect = bodyEl?.getBoundingClientRect?.();
      const vibeRect = vibeEl?.getBoundingClientRect?.();
      const footerRect = footerEl?.getBoundingClientRect?.();
      const styleInfo = {
        ...capturedStyleStrings,
        padLeft: bodyRect ? Math.max(4, bodyRect.left - pinStartLeft) : 15,
        textOffsetTop: bodyRect ? Math.max(2, bodyRect.top - pinStartBottom) : 10,
        textWidth: bodyEl?.clientWidth ? Math.max(40, bodyEl.clientWidth - capturedStyleStrings.padRight) : (headerWidth - 30),
        vibeOffsetTop: vibeRect ? Math.max(24, vibeRect.top - pinStartBottom) : undefined,
        footerOffsetTop: footerRect ? Math.max(24, footerRect.top - pinStartBottom) : undefined,
        footerText: footerEl?.textContent || '',
        scrollTop: bodyEl?.scrollTop || 0,
        scrollHeight: bodyEl?.scrollHeight || 0,
        clientHeight: bodyEl?.clientHeight || 0,
        wrappedLines
      };

      const dpr = clamp(Number(root.devicePixelRatio) || 1, 1, 2);
      const snapshot = clothApi.rasterizeBodyToCanvas(
        currentTooltipState,
        { width: headerWidth, height: seamBodyH },
        dpr,
        styleInfo
      );
      const mesh = new clothApi.VerletClothMesh({
        left: pinStartLeft,
        top: pinStartBottom,
        width: headerWidth,
        height: seamBodyH
      });
      mesh.pinTopEdge(pinStartLeft, pinStartBottom, headerWidth);
      pool.beginDrag(mesh, snapshot);

      let clothRafId = null;
      let isHeld = true;
      let currentLeft = origLeft;
      let currentTop = origTop;
      let latestX = startX;
      let latestY = startY;
      let prevLeft = origLeft;
      let prevTop = origTop;
      let lastTs = 0;
      let fadeStartTs = null;

      function readLiveHeaderPin() {
        const hRect = header.getBoundingClientRect ? header.getBoundingClientRect() : null;
        if (hRect && hRect.width > 0) {
          return { left: hRect.left, right: hRect.right, bottom: hRect.bottom };
        }
        return {
          left: currentLeft,
          right: currentLeft + headerWidth,
          bottom: currentTop + bodyTopOffset
        };
      }

      function finishCloth() {
        cancelRaf(clothRafId);
        clothRafId = null;
        pool.endDrag();
        snapshot.width = 0;
        snapshot.height = 0;
        el.classList.remove('vt-is-cloth-active');
        stopClothSettle = null;
      }

      function tickCloth(ts) {
        clothRafId = null;
        if (!el.isConnected) {
          finishCloth();
          return;
        }
        const now = Number(ts) || 0;
        const dt = lastTs ? (now - lastTs) / 1000 : 0.016;
        lastTs = now;
        const safeDt = clamp(dt, 0.004, 0.025);

        if (isHeld) {
          const pos = clampPosition(
            origLeft + (latestX - startX),
            origTop + (latestY - startY),
            cardW,
            cardH
          );
          currentLeft = pos.left;
          currentTop = pos.top;
          const vx = (currentLeft - prevLeft) / safeDt;
          const vy = (currentTop - prevTop) / safeDt;
          prevLeft = currentLeft;
          prevTop = currentTop;

          // Apply new DOM position FIRST, then read live hRect and pin row 0 on the exact same tick
          el.style.left = `${currentLeft}px`;
          el.style.top = `${currentTop}px`;
          const pin = readLiveHeaderPin();
          mesh.setTopEdgeRange(pin.left, pin.right, pin.bottom);
          mesh.step(safeDt, vx, vy, now * 0.001);
          pool.render(mesh);
          clothRafId = scheduleRaf(tickCloth);
          return;
        }

        // Strict "Settle-First, Then Swap": settle within < 0.5px, then unhide DOM & fade 140ms
        if (fadeStartTs === null) {
          const pin = readLiveHeaderPin();
          mesh.setTopEdgeRange(pin.left, pin.right, pin.bottom);
          mesh.step(safeDt, 0, 0, now * 0.001);
          pool.render(mesh);
          if (mesh.isSettled()) {
            fadeStartTs = now;
            el.classList.remove('vt-is-cloth-active');
          }
          clothRafId = scheduleRaf(tickCloth);
          return;
        }

        const fadeProgress = clamp((now - fadeStartTs) / 140, 0, 1);
        pool.setOpacity(1 - fadeProgress);
        if (fadeProgress >= 1) {
          finishCloth();
          return;
        }
        clothRafId = scheduleRaf(tickCloth);
      }

      pool.render(mesh);
      clothRafId = scheduleRaf(tickCloth);

      function onMove(moveEvt) {
        moveEvt.preventDefault();
        latestX = moveEvt.clientX;
        latestY = moveEvt.clientY;
      }

      function detachListeners() {
        window.removeEventListener(moveEvtName, onMove, true);
        window.removeEventListener(upEvtName, onUp, true);
        if (hasPointer) window.removeEventListener('pointercancel', endDrag, true);
        window.removeEventListener('blur', endDrag);
        el.classList.remove('vt-is-dragging');
        stopDragCleanup = null;
      }

      function endDrag() {
        detachListeners();
        isHeld = false;
        const pos = clampPosition(
          origLeft + (latestX - startX),
          origTop + (latestY - startY),
          cardW,
          cardH
        );
        currentLeft = pos.left;
        currentTop = pos.top;
        el.style.left = `${currentLeft}px`;
        el.style.top = `${currentTop}px`;
        const pin = readLiveHeaderPin();
        mesh.setTopEdgeRange(pin.left, pin.right, pin.bottom);
        mesh.releaseGrab(pin.left, pin.bottom);
        stopClothSettle = finishCloth;
        if (clothRafId === null) {
          clothRafId = scheduleRaf(tickCloth);
        }
        setTimeout(() => {
          isTooltipDragging = false;
        }, 0);
      }

      function onUp(upEvt) {
        upEvt.preventDefault();
        upEvt.stopPropagation();
        endDrag();
      }

      stopDragCleanup = () => {
        detachListeners();
        isHeld = false;
        finishCloth();
        isTooltipDragging = false;
      };

      window.addEventListener(moveEvtName, onMove, true);
      window.addEventListener(upEvtName, onUp, true);
      if (hasPointer) window.addEventListener('pointercancel', endDrag, true);
      window.addEventListener('blur', endDrag);
    });
  }

  function applyTooltipCustomSize(el) {
    if (!customTooltipSize) return;
    const rect = el.getBoundingClientRect();
    const left = parseFloat(el.style.left) || rect.left || 8;
    const top = parseFloat(el.style.top) || rect.top || 8;
    const clamped = clampTooltipSize(customTooltipSize.width, customTooltipSize.height, left, top);
    customTooltipSize = clamped;
    el.classList.add('vt-is-resized');
    el.style.width = `${clamped.width}px`;
    el.style.height = `${clamped.height}px`;
  }

  function attachResizeHandle(handleEl, el, axis) {
    handleEl.addEventListener('mousedown', (e) => {
      if (e.button !== 0) return;

      e.preventDefault();
      e.stopPropagation();

      stopActiveInteractions();

      const startX = e.clientX;
      const startY = e.clientY;
      const rect = el.getBoundingClientRect();
      const currentLeft = parseFloat(el.style.left) || rect.left;
      const currentTop = parseFloat(el.style.top) || rect.top;
      const startWidth = rect.width;
      const startHeight = rect.height;

      isTooltipResizing = true;
      isTooltipPinned = true;
      el.classList.add('vt-is-resizing', 'vt-is-resized');

      function onMouseMove(moveEvt) {
        moveEvt.preventDefault();
        const nextWidth = axis === 'y' ? startWidth : startWidth + (moveEvt.clientX - startX);
        const nextHeight = axis === 'x' ? startHeight : startHeight + (moveEvt.clientY - startY);
        const clamped = clampTooltipSize(nextWidth, nextHeight, currentLeft, currentTop);
        customTooltipSize = clamped;
        el.style.width = `${clamped.width}px`;
        el.style.height = `${clamped.height}px`;
      }

      function endResize() {
        window.removeEventListener('mousemove', onMouseMove, true);
        window.removeEventListener('mouseup', onMouseUp, true);
        window.removeEventListener('blur', endResize);
        el.classList.remove('vt-is-resizing');
        stopResizeCleanup = null;
        setTimeout(() => {
          isTooltipResizing = false;
        }, 0);
      }

      function onMouseUp(upEvt) {
        upEvt.preventDefault();
        upEvt.stopPropagation();
        endResize();
      }

      stopResizeCleanup = endResize;
      window.addEventListener('mousemove', onMouseMove, true);
      window.addEventListener('mouseup', onMouseUp, true);
      window.addEventListener('blur', endResize);
    });
  }

  function createInfoIcon() {
    const svg = svgEl('svg', {
      viewBox: '0 0 16 16',
      fill: 'none',
      stroke: 'currentColor',
      'stroke-width': '1.5',
      'stroke-linecap': 'round',
      'stroke-linejoin': 'round',
      'aria-hidden': 'true'
    }, 'vt-info-icon');
    svg.appendChild(svgEl('path', { d: 'M8 7.2v4.3' }));
    svg.appendChild(svgEl('circle', { cx: 8, cy: 4.4, r: 0.8, fill: 'currentColor', stroke: 'none' }));
    return svg;
  }

  function renderCopyDefault(btn) {
    btn.classList.remove('vt-is-copied');
    btn.textContent = 'Copy';
  }

  function renderCopySuccess(btn) {
    btn.textContent = '\u2713 Copied';
    btn.classList.add('vt-is-copied');
  }

  function toneClassName(tone) {
    const value = String(tone || '').toLowerCase();
    if (/\b(friendly|casual|warm|playful|positive)\b/.test(value)) return 'vt-tone-friendly';
    if (/\b(urgent|angry|aggressive)\b/.test(value)) return 'vt-tone-urgent';
    if (/\b(sarcastic|ironic)\b/.test(value)) return 'vt-tone-sarcastic';
    if (/\b(formal|professional|neutral)\b/.test(value)) return 'vt-tone-formal';
    return 'vt-tone-neutral';
  }

  function renderTooltipContent(el, anchor, state) {
    const wasLoading = tooltipWasLoading;
    currentTooltipState = state;
    clearTooltipInfoPopover();
    stopTooltipWave();
    clearTooltipFadeout();
    el.textContent = '';

    const header = document.createElement('div');
    header.className = 'vt-tooltip-header';
    header.title = 'Drag to move';

    const meta = document.createElement('div');
    meta.className = 'vt-tooltip-meta';
    meta.appendChild(createDragGripIcon());

    if (state.status !== 'ready') {
      const titleLabel = document.createElement('span');
      titleLabel.className = 'vt-tooltip-title';
      titleLabel.textContent = 'Vibe-Translator';
      meta.appendChild(titleLabel);
    }

    const engineInfo = state.status === 'ready' ? String(state.modelTag || state.engine || '').trim() : '';
    if (engineInfo) {
      const infoWrap = document.createElement('div');
      infoWrap.className = 'vt-info-wrap';

      const infoBtn = document.createElement('button');
      infoBtn.type = 'button';
      infoBtn.className = 'vt-info-btn';
      infoBtn.setAttribute('aria-label', 'Model and engine details');
      infoBtn.setAttribute('aria-expanded', 'false');
      infoBtn.title = engineInfo;
      infoBtn.appendChild(createInfoIcon());

      const infoPopover = document.createElement('div');
      infoPopover.className = 'vt-info-popover';
      infoPopover.setAttribute('role', 'status');
      infoPopover.hidden = true;
      infoPopover.textContent = engineInfo;

      const stopBubble = (evt) => {
        evt.stopPropagation?.();
      };
      const onTooltipClick = () => hideInfo();
      const onDocOutsideDown = (evt) => {
        const path = evt?.composedPath?.() || [];
        if (path.includes(infoWrap) || infoWrap.contains?.(evt?.target)) return;
        hideInfo();
      };
      const onInfoEscape = (evt) => {
        if (evt?.key !== 'Escape') return;
        hideInfo();
        evt.stopPropagation?.();
      };

      function detachInfoListeners() {
        el.removeEventListener?.('click', onTooltipClick);
        document.removeEventListener?.('pointerdown', onDocOutsideDown);
        document.removeEventListener?.('mousedown', onDocOutsideDown);
        document.removeEventListener?.('keydown', onInfoEscape, true);
      }

      function hideInfo() {
        detachInfoListeners();
        if (!infoPopover.hidden) {
          infoPopover.hidden = true;
          infoBtn.setAttribute('aria-expanded', 'false');
        }
        if (closeInfoPopover === hideInfo) closeInfoPopover = null;
      }

      function openInfo() {
        if (!infoPopover.hidden) return;
        infoPopover.hidden = false;
        infoBtn.setAttribute('aria-expanded', 'true');
        closeInfoPopover = hideInfo;
        el.addEventListener('click', onTooltipClick);
        document.addEventListener('pointerdown', onDocOutsideDown);
        document.addEventListener('mousedown', onDocOutsideDown);
        document.addEventListener('keydown', onInfoEscape, true);
      }

      infoBtn.addEventListener('pointerdown', stopBubble);
      infoBtn.addEventListener('mousedown', stopBubble);
      infoBtn.addEventListener('click', (evt) => {
        stopBubble(evt);
        if (infoPopover.hidden) openInfo();
        else hideInfo();
      });
      infoPopover.addEventListener('pointerdown', stopBubble);
      infoPopover.addEventListener('mousedown', stopBubble);
      infoPopover.addEventListener('click', stopBubble);

      infoWrap.appendChild(infoBtn);
      infoWrap.appendChild(infoPopover);
      meta.appendChild(infoWrap);
    }

    if (state.status === 'ready' && state.tone) {
      const tone = document.createElement('span');
      tone.className = `vt-tone-badge ${toneClassName(state.tone)}`;
      tone.textContent = state.tone;
      meta.appendChild(tone);
    }

    const actions = document.createElement('div');
    actions.className = 'vt-tooltip-actions';

    if (state.status === 'ready' && state.translation) {
      const copyBtn = document.createElement('button');
      copyBtn.type = 'button';
      copyBtn.className = 'vt-icon-action';
      renderCopyDefault(copyBtn);
      copyBtn.addEventListener('click', async () => {
        try {
          await navigator.clipboard.writeText(state.translation);
          renderCopySuccess(copyBtn);
          setTimeout(() => {
            if (copyBtn.isConnected) renderCopyDefault(copyBtn);
          }, 1400);
        } catch {
          copyBtn.textContent = 'Failed';
        }
      });
      actions.appendChild(copyBtn);
    }

    const closeBtn = document.createElement('button');
    closeBtn.type = 'button';
    closeBtn.className = 'vt-icon-action vt-icon-close';
    closeBtn.setAttribute('aria-label', 'Close');
    closeBtn.appendChild(createCloseIcon());
    closeBtn.addEventListener('click', hideTooltip);
    actions.appendChild(closeBtn);

    header.appendChild(meta);
    header.appendChild(actions);
    attachHeaderDrag(header, el);
    el.appendChild(header);

    const body = document.createElement('div');
    body.className = 'vt-tooltip-body';
    if (state.status === 'loading') {
      tooltipWasLoading = true;
      body.classList.add('vt-loading');
      body.setAttribute('role', 'status');
      body.setAttribute('aria-label', 'Translating');
      const stageSize = computeWaveStageSize(anchor, state.sourceText);
      const waveCtrl = createParticleWaveStage(stageSize);
      tooltipWaveCtrl = waveCtrl;
      body.appendChild(waveCtrl.stage);
    } else if (state.status === 'error') {
      tooltipWasLoading = false;
      body.classList.add('vt-error');
      body.textContent = state.error || 'Could not translate text';
    } else {
      tooltipWasLoading = false;
      if (wasLoading) {
        body.classList.add('vt-is-revealing');
      }
      body.textContent = state.translation;
    }
    el.appendChild(body);

    if (state.status === 'ready' && wasLoading && !prefersReducedMotion()) {
      const fadeLayer = document.createElement('div');
      fadeLayer.className = 'vt-wave-fadeout';
      const bodyRect = body.getBoundingClientRect?.();
      fadeLayer.style.top = `${header.getBoundingClientRect?.().height ? Math.round(header.getBoundingClientRect().height + 20) : 44}px`;
      fadeLayer.style.height = `${Math.max(28, Math.round(bodyRect?.height || 36))}px`;
      fadeLayer.setAttribute('aria-hidden', 'true');
      el.appendChild(fadeLayer);
      tooltipFadeEl = fadeLayer;
      scheduleRaf(() => {
        if (tooltipFadeEl === fadeLayer) fadeLayer.classList.add('vt-is-exiting');
      });
      tooltipFadeTimer = setTimeout(() => {
        tooltipFadeTimer = null;
        if (tooltipFadeEl === fadeLayer) {
          fadeLayer.remove();
          tooltipFadeEl = null;
        }
      }, REVEAL_DURATION_MS);
    }

    if (state.status === 'ready' && state.vibe_note) {
      const vibeRow = document.createElement('div');
      vibeRow.className = 'vt-vibe-row';
      vibeRow.textContent = state.vibe_note;
      el.appendChild(vibeRow);
    }

    if (state.status === 'ready') {
      const footer = document.createElement('div');
      footer.className = 'vt-card-footer';
      const fromName = VT.resolveSourceLanguage
        ? VT.resolveSourceLanguage(state.detectedSourceLang || state.detectedLang, state.sourceText)
        : VT.getLanguageName(state.detectedLang);
      const toName = VT.getLanguageName(state.targetLang);
      const langLabel = document.createElement('span');
      langLabel.className = 'vt-lang-pair';
      langLabel.textContent = `${fromName} \u2192 ${toName}`;
      footer.appendChild(langLabel);
      el.appendChild(footer);
    }

    const edgeR = document.createElement('div');
    edgeR.className = 'vt-resize-edge-r';
    attachResizeHandle(edgeR, el, 'x');
    el.appendChild(edgeR);

    const edgeB = document.createElement('div');
    edgeB.className = 'vt-resize-edge-b';
    attachResizeHandle(edgeB, el, 'y');
    el.appendChild(edgeB);

    const cornerHandle = document.createElement('div');
    cornerHandle.className = 'vt-resize-handle';
    cornerHandle.title = 'Drag to resize';
    cornerHandle.appendChild(createResizeGripIcon());
    attachResizeHandle(cornerHandle, el, 'xy');
    el.appendChild(cornerHandle);
  }

  function showTooltip(anchor, state) {
    if (tooltipExitTimer) {
      clearTimeout(tooltipExitTimer);
      tooltipExitTimer = null;
    }

    const isNew = !tooltipEl || tooltipEl.classList.contains('vt-is-exiting');
    if (isNew) {
      removeTooltipNow();
      tooltipEl = document.createElement('div');
      tooltipEl.className = 'vt-root vt-tooltip';
      getUiRoot().appendChild(tooltipEl);
    }

    renderTooltipContent(tooltipEl, anchor, state);

    if (!isNew && customTooltipSize) {
      applyTooltipCustomSize(tooltipEl);
    }

    const rect = tooltipEl.getBoundingClientRect();
    if (isTooltipPinned && !isNew) {
      const currentLeft = parseFloat(tooltipEl.style.left) || rect.left;
      const currentTop = parseFloat(tooltipEl.style.top) || rect.top;
      const clamped = clampPosition(currentLeft, currentTop, rect.width || 280, rect.height || 110);
      tooltipEl.style.left = `${clamped.left}px`;
      tooltipEl.style.top = `${clamped.top}px`;
      return;
    }

    const preferredTop = anchor.bottom + 8;
    const fitsBelow = preferredTop + rect.height + 8 <= window.innerHeight;
    const rawTop = fitsBelow ? preferredTop : anchor.top - rect.height - 8;
    const pos = clampPosition(anchor.left, rawTop, rect.width || 280, rect.height || 110);
    tooltipEl.style.left = `${pos.left}px`;
    tooltipEl.style.top = `${pos.top}px`;
  }

  function showToast(anchor, text) {
    if (toastTimer) {
      clearTimeout(toastTimer);
      toastTimer = null;
    }
    if (toastEl) toastEl.remove();

    toastEl = document.createElement('div');
    toastEl.className = 'vt-root vt-toast';
    toastEl.setAttribute('role', 'status');
    toastEl.textContent = text;
    getUiRoot().appendChild(toastEl);

    const rect = toastEl.getBoundingClientRect();
    const pos = clampPosition(anchor.left, anchor.bottom + 8, rect.width || 170, rect.height || 32);
    toastEl.style.left = `${pos.left}px`;
    toastEl.style.top = `${pos.top}px`;
    const currentToast = toastEl;
    toastTimer = setTimeout(() => {
      if (toastEl === currentToast) {
        currentToast.remove();
        toastEl = null;
        toastTimer = null;
      }
    }, 1400);
  }

  VT.uiHelpers = {
    clampPosition,
    clampTooltipSize,
    computeWaveStageSize,
    getActiveRafCount: () => activeRafHandles.size,
    particleWave: {
      computeDualWaveCenters,
      getParticleWaveSpec
    }
  };

  VT.ui = {
    showSelectionButtons,
    setButtonLoading,
    hideSelectionButton,
    showTooltip,
    showDraftWaveOverlay,
    hideDraftWaveOverlay,
    showToast,
    hideTooltip,
    isInsideExtensionUI,
    isExtensionUIEvent,
    isDragging
  };
})(globalThis);
