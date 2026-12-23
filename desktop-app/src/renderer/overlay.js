(function () {
  'use strict';

  const api = window.vtDesktop;
  const card = document.getElementById('overlay-card');
  const titleEl = document.getElementById('overlay-title');
  const bodyEl = document.getElementById('overlay-body');
  const copyBtn = document.getElementById('copy-btn');
  const closeBtn = document.getElementById('close-btn');
  const infoWrap = document.getElementById('info-wrap');
  const infoBtn = document.getElementById('info-btn');
  const infoPopover = document.getElementById('info-popover');
  const vibeRow = document.getElementById('vibe-row');
  const toneBadge = document.getElementById('tone-badge');
  const vibeNote = document.getElementById('vibe-note');
  const footer = document.getElementById('overlay-footer');
  const langPair = document.getElementById('lang-pair');

  let currentText = '';
  let copyResetTimer = null;

  function resizeToContent() {
    requestAnimationFrame(() => {
      const h = Math.ceil(card.getBoundingClientRect().height) + 18;
      api.overlayResize(h);
    });
  }

  function renderLoading(targetLangLabel) {
    currentText = '';
    titleEl.textContent = targetLangLabel ? `Translating → ${targetLangLabel}` : 'Translating…';
    bodyEl.className = 'vt-body';
    bodyEl.textContent = '';
    const wrap = document.createElement('div');
    wrap.className = 'vt-shimmer-wrap';
    const bar1 = document.createElement('div');
    bar1.className = 'vt-shimmer';
    const bar2 = document.createElement('div');
    bar2.className = 'vt-shimmer is-short';
    wrap.append(bar1, bar2);
    bodyEl.appendChild(wrap);
    copyBtn.hidden = true;
    infoWrap.hidden = true;
    infoPopover.hidden = true;
    vibeRow.hidden = true;
    footer.hidden = true;
    resizeToContent();
  }

  function renderError(msg) {
    currentText = '';
    titleEl.textContent = 'Vibe-Translator';
    bodyEl.className = 'vt-body is-error';
    bodyEl.textContent = msg || 'Translation unavailable.';
    copyBtn.hidden = true;
    infoWrap.hidden = true;
    infoPopover.hidden = true;
    vibeRow.hidden = true;
    footer.hidden = true;
    resizeToContent();
  }

  function renderReady(data) {
    currentText = data.translation || '';
    titleEl.textContent = 'Translation';
    bodyEl.className = 'vt-body';
    bodyEl.textContent = currentText;
    copyBtn.textContent = 'Copy';
    copyBtn.classList.remove('is-copied');
    copyBtn.hidden = !currentText;

    const infoLabel = data.modelTag || (data.engine ? `${String(data.engine).toUpperCase()} Free` : '');
    if (infoLabel) {
      infoPopover.textContent = infoLabel;
      infoPopover.hidden = true;
      infoBtn.setAttribute('aria-expanded', 'false');
      infoWrap.hidden = false;
    } else {
      infoWrap.hidden = true;
    }

    if (data.tone || data.vibeNote) {
      toneBadge.textContent = data.tone || '';
      toneBadge.hidden = !data.tone;
      vibeNote.textContent = data.vibeNote || '';
      vibeRow.hidden = false;
    } else {
      vibeRow.hidden = true;
    }

    if (data.sourceLangLabel || data.targetLangLabel) {
      langPair.textContent = `${data.sourceLangLabel || 'Auto'} → ${data.targetLangLabel || ''}`.trim();
      footer.hidden = false;
    } else {
      footer.hidden = true;
    }
    resizeToContent();
  }

  copyBtn.addEventListener('click', async () => {
    if (!currentText) return;
    await api.overlayCopy(currentText);
    copyBtn.textContent = 'Copied';
    copyBtn.classList.add('is-copied');
    if (copyResetTimer) clearTimeout(copyResetTimer);
    copyResetTimer = setTimeout(() => {
      copyBtn.textContent = 'Copy';
      copyBtn.classList.remove('is-copied');
    }, 1400);
  });

  closeBtn.addEventListener('click', () => api.overlayClose());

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
      api.overlayClose();
    }
  });

  api.onOverlayData((data) => {
    if (!data) return;
    if (data.status === 'loading') renderLoading(data.targetLangLabel);
    else if (data.status === 'error') renderError(data.error);
    else renderReady(data);
  });
})();
