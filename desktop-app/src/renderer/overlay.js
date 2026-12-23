(function () {
  'use strict';

  const api = window.vtDesktop;
  const card = document.getElementById('overlay-card');
  const header = document.getElementById('overlay-header');
  const titleEl = document.getElementById('overlay-title');
  const bodyEl = document.getElementById('overlay-body');
  const copyBtn = document.getElementById('copy-btn');
  const closeBtn = document.getElementById('close-btn');
  const infoWrap = document.getElementById('info-wrap');
  const infoBtn = document.getElementById('info-btn');
  const infoPopover = document.getElementById('info-popover');
  const toneBadge = document.getElementById('tone-badge');
  const vibeRow = document.getElementById('vibe-row');
  const footer = document.getElementById('overlay-footer');
  const langPair = document.getElementById('lang-pair');

  let currentText = '';
  let copyResetTimer = null;
  let waveCtrl = null;
  let wasLoading = false;

  const IS_LITTLE_ENDIAN = new Uint8Array(new Uint32Array([0x0a0b0c0d]).buffer)[0] === 0x0d;
  const WAVE_PALETTE_RGBA = [
    [148, 163, 184, 42],
    [148, 163, 184, 78],
    [203, 213, 225, 108],
    [228, 228, 231, 144],
    [241, 245, 249, 196],
    [248, 250, 252, 242]
  ];

  function clamp(v, min, max) {
    return Math.min(Math.max(v, min), max);
  }

  function prefersReducedMotion() {
    return Boolean(window.matchMedia?.('(prefers-reduced-motion: reduce)')?.matches);
  }

  function buildEdgeFeatherLut(length, frac) {
    const lut = new Float32Array(length);
    const edgePx = Math.max(1, length * frac);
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

  function createParticleWaveStage(width, height) {
    const stage = document.createElement('div');
    stage.className = 'vt-wave-stage';
    stage.style.width = `${width}px`;
    stage.style.height = `${height}px`;

    const canvas = document.createElement('canvas');
    canvas.className = 'vt-wave-canvas';
    const dpr = clamp(Number(window.devicePixelRatio) || 1, 1, 2);
    const pixW = Math.max(1, Math.round(width * dpr));
    const pixH = Math.max(1, Math.round(height * dpr));
    canvas.width = pixW;
    canvas.height = pixH;
    stage.appendChild(canvas);

    const ctx = canvas.getContext('2d');
    const imgData = ctx.createImageData(pixW, pixH);
    const buf32 = new Uint32Array(imgData.data.buffer);
    const fadeX = buildEdgeFeatherLut(pixW, 0.1);
    const fadeY = buildEdgeFeatherLut(pixH, 0.12);

    const count = clamp(Math.round(width * height * 3.2), 4800, 12000);
    const particles = new Array(count);
    for (let i = 0; i < count; i++) {
      particles[i] = {
        x: ((i * 0.61803398875) % 1) * width,
        y: (0.1 + ((i * 0.38196601125 + (i % 29) * 0.03448) % 1) * 0.8) * height,
        z: -16 + ((i * 0.7548776662) % 1) * 64,
        r: 0.65 + ((i * 17) % 8) * (0.6 / 7),
        phase: (i * 0.53) % (Math.PI * 2),
        drift: 0.012 + (i % 5) * 0.004,
        tone: i % 3
      };
    }

    let rafId = null;
    let destroyed = false;

    function drawFrame(now) {
      if (destroyed) return;
      const phase = ((now || 0) * 0.09) % width;
      const centers = [phase - width, phase, phase + width];
      const sigma = clamp(width * 0.16, 16, 48);
      const twoSigmaSq = 2 * sigma * sigma;
      const troughOffset = sigma * 1.35;
      const troughSq = 2 * (sigma * 0.85) * (sigma * 0.85);
      const halfW = width * 0.5;
      const halfH = height * 0.5;

      buf32.fill(0);
      for (let i = 0; i < particles.length; i++) {
        const p = particles[i];
        let signedDist = Infinity;
        for (let k = 0; k < 3; k++) {
          const d = p.x - centers[k];
          if (Math.abs(d) < Math.abs(signedDist)) signedDist = d;
        }
        const crest = Math.exp(-(signedDist * signedDist) / twoSigmaSq);
        const troughDist = signedDist + troughOffset;
        const trough = signedDist < 0 ? Math.exp(-(troughDist * troughDist) / troughSq) : 0;
        const zWave = p.z - crest * 46 + trough * 22;
        const persp = 220 / Math.max(55, 220 + zWave);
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
          const alpha = (col[3] * fadeX[px] * fadeY[py]) | 0;
          const offset = py * pixW + px;
          writePixelMaxAlpha(buf32, offset, col[0], col[1], col[2], alpha);
          if (crest > 0.62 && p.r > 1.05 && px + 1 < pixW && py + 1 < pixH) {
            const glint = (alpha * 0.68) | 0;
            writePixelMaxAlpha(buf32, offset + 1, col[0], col[1], col[2], glint);
            writePixelMaxAlpha(buf32, offset + pixW, col[0], col[1], col[2], glint);
          }
        }
        p.x = (p.x + p.drift * 10) % width;
      }
      ctx.putImageData(imgData, 0, 0);
    }

    function tick(now) {
      if (destroyed) return;
      drawFrame(now || 0);
      rafId = requestAnimationFrame(tick);
    }

    if (prefersReducedMotion()) {
      drawFrame(420);
    } else {
      drawFrame(0);
      rafId = requestAnimationFrame(tick);
    }

    return {
      stage,
      destroy() {
        destroyed = true;
        if (rafId !== null) cancelAnimationFrame(rafId);
      }
    };
  }

  function stopWave() {
    if (waveCtrl) {
      waveCtrl.destroy();
      waveCtrl = null;
    }
  }

  function toneClassName(tone) {
    const value = String(tone || '').toLowerCase();
    if (/\b(friendly|casual|warm|playful|positive)\b/.test(value)) return 'vt-tone-friendly';
    if (/\b(urgent|angry|aggressive)\b/.test(value)) return 'vt-tone-urgent';
    if (/\b(sarcastic|ironic)\b/.test(value)) return 'vt-tone-sarcastic';
    if (/\b(formal|professional|neutral)\b/.test(value)) return 'vt-tone-formal';
    return '';
  }

  function resizeToContent() {
    requestAnimationFrame(() => {
      const h = Math.ceil(card.getBoundingClientRect().height) + 22;
      api.overlayResize(h);
    });
  }

  function renderLoading() {
    stopWave();
    wasLoading = true;
    currentText = '';
    titleEl.textContent = 'Vibe-Translator';
    titleEl.hidden = false;
    bodyEl.className = 'vt-tooltip-body vt-loading';
    bodyEl.textContent = '';
    waveCtrl = createParticleWaveStage(312, 40);
    bodyEl.appendChild(waveCtrl.stage);
    copyBtn.hidden = true;
    infoWrap.hidden = true;
    infoPopover.hidden = true;
    toneBadge.hidden = true;
    vibeRow.hidden = true;
    footer.hidden = true;
    resizeToContent();
  }

  function renderError(msg) {
    stopWave();
    wasLoading = false;
    currentText = '';
    titleEl.textContent = 'Vibe-Translator';
    titleEl.hidden = false;
    bodyEl.className = 'vt-tooltip-body vt-error';
    bodyEl.textContent = msg || 'Could not translate text';
    copyBtn.hidden = true;
    infoWrap.hidden = true;
    infoPopover.hidden = true;
    toneBadge.hidden = true;
    vibeRow.hidden = true;
    footer.hidden = true;
    resizeToContent();
  }

  function renderReady(data) {
    stopWave();
    currentText = data.translation || '';
    titleEl.hidden = true;
    bodyEl.className = `vt-tooltip-body${wasLoading ? ' vt-is-revealing' : ''}`;
    wasLoading = false;
    bodyEl.textContent = currentText;

    copyBtn.textContent = 'Copy';
    copyBtn.classList.remove('vt-is-copied');
    copyBtn.hidden = !currentText;

    const infoLabel = data.modelTag || (data.engine ? String(data.engine).toUpperCase() : '');
    if (infoLabel) {
      infoPopover.textContent = infoLabel;
      infoPopover.hidden = true;
      infoBtn.setAttribute('aria-expanded', 'false');
      infoWrap.hidden = false;
    } else {
      infoWrap.hidden = true;
    }

    if (data.tone) {
      const cls = toneClassName(data.tone);
      toneBadge.className = `vt-tone-badge${cls ? ` ${cls}` : ''}`;
      toneBadge.textContent = data.tone;
      toneBadge.hidden = false;
    } else {
      toneBadge.hidden = true;
    }

    if (data.vibeNote) {
      vibeRow.textContent = data.vibeNote;
      vibeRow.hidden = false;
    } else {
      vibeRow.hidden = true;
    }

    if (data.sourceLangLabel || data.targetLangLabel) {
      langPair.textContent = `${data.sourceLangLabel || 'Auto'} \u2192 ${data.targetLangLabel || ''}`.trim();
      footer.hidden = false;
    } else {
      footer.hidden = true;
    }
    resizeToContent();
  }

  // Focus-safe manual drag (does not use -webkit-app-region: drag so WS_EX_NOACTIVATE stays intact).
  let dragging = false;
  let lastScreenX = 0;
  let lastScreenY = 0;

  header.addEventListener('mousedown', (e) => {
    if (e.button !== 0 || e.target.closest('button')) return;
    e.preventDefault();
    dragging = true;
    lastScreenX = e.screenX;
    lastScreenY = e.screenY;
    header.classList.add('is-dragging');
  });

  window.addEventListener('mousemove', (e) => {
    if (!dragging) return;
    const dx = e.screenX - lastScreenX;
    const dy = e.screenY - lastScreenY;
    if (dx !== 0 || dy !== 0) {
      lastScreenX = e.screenX;
      lastScreenY = e.screenY;
      api.overlayMove({ dx, dy });
    }
  });

  window.addEventListener('mouseup', () => {
    if (!dragging) return;
    dragging = false;
    header.classList.remove('is-dragging');
  });

  copyBtn.addEventListener('click', async () => {
    if (!currentText) return;
    await api.overlayCopy(currentText);
    copyBtn.textContent = '\u2713 Copied';
    copyBtn.classList.add('vt-is-copied');
    if (copyResetTimer) clearTimeout(copyResetTimer);
    copyResetTimer = setTimeout(() => {
      copyBtn.textContent = 'Copy';
      copyBtn.classList.remove('vt-is-copied');
    }, 1400);
  });

  closeBtn.addEventListener('click', () => {
    stopWave();
    api.overlayClose();
  });

  infoBtn.addEventListener('click', (e) => {
    e.stopPropagation();
    const opening = infoPopover.hidden;
    infoPopover.hidden = !opening;
    infoBtn.setAttribute('aria-expanded', opening ? 'true' : 'false');
  });

  document.addEventListener('click', (e) => {
    if (!infoPopover.hidden && !infoWrap.contains(e.target)) {
      infoPopover.hidden = true;
      infoBtn.setAttribute('aria-expanded', 'false');
    }
  });

  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') {
      if (!infoPopover.hidden) {
        infoPopover.hidden = true;
        infoBtn.setAttribute('aria-expanded', 'false');
        return;
      }
      stopWave();
      api.overlayClose();
    }
  });

  api.onOverlayData((data) => {
    if (!data) return;
    if (data.status === 'loading') renderLoading();
    else if (data.status === 'error') renderError(data.error);
    else renderReady(data);
  });
})();
