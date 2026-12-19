(function (root) {
  'use strict';

  const VT = root.VT;
  const api = VT.EXT_API;
  const SVG_NS = 'http://www.w3.org/2000/svg';
  const masterToggle = document.getElementById('master-toggle');
  const brandMark = document.getElementById('brand-mark');
  const statusDot = document.getElementById('status-dot');
  const statusBadge = document.getElementById('status-badge');
  const myLangTrigger = document.getElementById('my-lang');
  const myLangList = document.getElementById('my-lang-list');
  const replyLangTrigger = document.getElementById('reply-lang');
  const replyLangList = document.getElementById('reply-lang-list');
  const freeModeButton = document.getElementById('mode-free');
  const aiModeButton = document.getElementById('mode-ai');
  const aiPanel = document.getElementById('ai-panel');
  const aiKeys = document.getElementById('ai-keys');
  const addKeyToggle = document.getElementById('add-key-toggle');
  const addKeyRow = document.getElementById('add-key-row');
  const apiKeyInput = document.getElementById('api-key-input');
  const toggleKeyVisibility = document.getElementById('toggle-key-visibility');
  const manualKeyFields = document.getElementById('manual-key-fields');
  const manualProvider = document.getElementById('manual-provider');
  const customKeyName = document.getElementById('custom-key-name');
  const addKeyButton = document.getElementById('add-key');
  const aiError = document.getElementById('ai-error');
  const footerTip = document.getElementById('footer-tip');
  const footerPrev = document.getElementById('footer-prev');
  const footerNext = document.getElementById('footer-next');
  const keyUtils = VT.aiKeyUtils;
  const FOOTER_ROTATE_MS = 4500;
  const FOOTER_FADE_MS = 180;
  const DROPDOWN_INACTIVITY_MS = 50000;
  let settings = { ...VT.DEFAULT_SETTINGS };
  let savedKeys = [];
  let footerTipIndex = 0;
  let footerIntervalId = null;
  let footerFadeTimerId = null;
  let openDropdown = null;
  let myLangDropdown = null;
  let replyLangDropdown = null;

  function prefersReducedMotion() {
    try {
      const mm = typeof root.matchMedia === 'function' ? root.matchMedia : root.window?.matchMedia;
      return Boolean(typeof mm === 'function' && mm.call(root.window || root, '(prefers-reduced-motion: reduce)')?.matches);
    } catch {
      return false;
    }
  }

  function svgEl(tag, attrs, cls) {
    const el = document.createElementNS(SVG_NS, tag);
    for (const [k, v] of Object.entries(attrs)) {
      el.setAttribute(k, String(v));
    }
    if (cls) el.classList.add(cls);
    return el;
  }

  function buildMiniBadge(kind) {
    const isReplace = kind === 'replace';
    const chip = document.createElement('span');
    chip.className = `vt-mini-badge ${isReplace ? 'is-replace' : 'is-read'}`;
    chip.setAttribute('aria-hidden', 'true');

    const letter = document.createElement('span');
    letter.textContent = 'V';
    chip.appendChild(letter);

    const svg = svgEl('svg', {
      viewBox: '0 0 10 10',
      fill: 'none',
      stroke: 'currentColor',
      'stroke-width': '1.6',
      'stroke-linecap': 'round',
      'stroke-linejoin': 'round'
    });
    svg.appendChild(svgEl('path', {
      d: isReplace ? 'M2.2 7.8L7.8 2.2M3.2 2.2h4.6v4.6' : 'M5 1.5v7M2.2 5.7L5 8.5l2.8-2.8'
    }));
    chip.appendChild(svg);
    return chip;
  }

  function appendShortcutGroup(wrap, parts) {
    for (let i = 0; i < parts.length; i++) {
      if (i > 0) {
        const sep = document.createElement('span');
        sep.setAttribute('aria-hidden', 'true');
        sep.textContent = '/';
        wrap.appendChild(sep);
      }
      const kbd = document.createElement('kbd');
      kbd.textContent = parts[i];
      wrap.appendChild(kbd);
    }
  }

  function buildShortcutChips() {
    const wrap = document.createElement('span');
    wrap.className = 'vt-footer-keys';
    const groups = [['Ctrl', '\u2318'], ['Shift'], ['Space']];
    for (let i = 0; i < groups.length; i++) {
      if (i > 0) {
        const plus = document.createElement('span');
        plus.setAttribute('aria-hidden', 'true');
        plus.textContent = '+';
        wrap.appendChild(plus);
      }
      appendShortcutGroup(wrap, groups[i]);
    }
    return wrap;
  }

  function setFooterTipContent(template) {
    if (!footerTip) return;
    footerTip.textContent = '';
    const parts = String(template || '').split(/(\{(?:read|replace|keys)\})/g);
    for (const part of parts) {
      if (!part) continue;
      if (part === '{read}') {
        footerTip.appendChild(buildMiniBadge('read'));
      } else if (part === '{replace}') {
        footerTip.appendChild(buildMiniBadge('replace'));
      } else if (part === '{keys}') {
        footerTip.appendChild(buildShortcutChips());
      } else {
        const span = document.createElement('span');
        span.textContent = part;
        footerTip.appendChild(span);
      }
    }
  }

  function renderFooterTip(animate = false) {
    if (!footerTip || typeof VT.getFooterTips !== 'function') return;
    const tips = VT.getFooterTips(settings.myLang);
    const template = tips[footerTipIndex % tips.length];
    if (footerFadeTimerId !== null) {
      clearTimeout(footerFadeTimerId);
      footerFadeTimerId = null;
    }
    if (!animate || prefersReducedMotion()) {
      footerTip.classList.remove('is-fading');
      setFooterTipContent(template);
      return;
    }
    footerTip.classList.add('is-fading');
    footerFadeTimerId = setTimeout(() => {
      footerFadeTimerId = null;
      const latestTips = VT.getFooterTips(settings.myLang);
      setFooterTipContent(latestTips[footerTipIndex % latestTips.length]);
      footerTip.classList.remove('is-fading');
    }, FOOTER_FADE_MS);
  }

  function stopFooterRotation() {
    if (footerIntervalId !== null) {
      clearInterval(footerIntervalId);
      footerIntervalId = null;
    }
    if (footerFadeTimerId !== null) {
      clearTimeout(footerFadeTimerId);
      footerFadeTimerId = null;
    }
  }

  function startFooterRotation() {
    stopFooterRotation();
    if (!footerTip || prefersReducedMotion() || openDropdown) return;
    footerIntervalId = setInterval(() => {
      const tips = VT.getFooterTips(settings.myLang);
      footerTipIndex = (footerTipIndex + 1) % tips.length;
      renderFooterTip(true);
    }, FOOTER_ROTATE_MS);
  }

  function stepFooterTip(delta) {
    if (typeof VT.getFooterTips !== 'function') return;
    const tips = VT.getFooterTips(settings.myLang);
    footerTipIndex = (footerTipIndex + delta + tips.length) % tips.length;
    renderFooterTip(false);
    startFooterRotation();
  }

  function attachHairlinePointer(btn) {
    if (!btn || typeof btn.addEventListener !== 'function') return;
    const setNeutral = () => {
      btn.style?.setProperty('--vt-sheen', '0');
      btn.style?.setProperty('--vt-tilt-x', '0deg');
      btn.style?.setProperty('--vt-tilt-y', '0deg');
    };
    const onMove = (e) => {
      if (typeof btn.getBoundingClientRect !== 'function' || !btn.style?.setProperty) return;
      const rect = btn.getBoundingClientRect();
      if (!rect.width || !rect.height) return;
      const nx = Math.max(-1, Math.min(1, ((e.clientX - rect.left) / rect.width) * 2 - 1));
      const ny = Math.max(-1, Math.min(1, ((e.clientY - rect.top) / rect.height) * 2 - 1));
      btn.style.setProperty('--vt-px', `${((nx + 1) * 50).toFixed(1)}%`);
      btn.style.setProperty('--vt-py', `${((ny + 1) * 50).toFixed(1)}%`);
      btn.style.setProperty('--vt-sheen', '1');
      btn.style.setProperty('--vt-tilt-x', `${(-ny * 5).toFixed(2)}deg`);
      btn.style.setProperty('--vt-tilt-y', `${(nx * 6).toFixed(2)}deg`);
    };
    btn.addEventListener('pointermove', onMove);
    btn.addEventListener('pointerleave', setNeutral);
  }

  function createAlertIcon() {
    if (typeof document.createElementNS !== 'function') return null;
    const svg = svgEl('svg', {
      viewBox: '0 0 16 16',
      fill: 'none',
      stroke: 'currentColor',
      'stroke-width': '1.5',
      'stroke-linecap': 'round',
      'stroke-linejoin': 'round',
      'aria-hidden': 'true'
    }, 'vt-alert-icon');
    svg.appendChild(svgEl('circle', { cx: 8, cy: 8, r: 6 }));
    svg.appendChild(svgEl('path', { d: 'M8 5.2V8.4' }));
    svg.appendChild(svgEl('circle', { cx: 8, cy: 10.9, r: 0.6, fill: 'currentColor' }));
    return svg;
  }

  function getLanguageLabel(code) {
    const match = VT.LANGUAGES.find((lang) => lang.code === code);
    return match ? match.name : String(code || '');
  }

  function createLanguageDropdown(triggerEl, menuEl, onSelect) {
    let selectedCode = VT.DEFAULT_SETTINGS.myLang;
    let activeIndex = 0;
    let inactivityTimerId = null;
    const optionEls = [];
    const checkEls = [];
    const valueEl = triggerEl.querySelector?.('.vt-select-value') || triggerEl;

    function clearInactivityTimer() {
      if (inactivityTimerId !== null) {
        clearTimeout(inactivityTimerId);
        inactivityTimerId = null;
      }
    }

    function resetInactivityTimer() {
      clearInactivityTimer();
      inactivityTimerId = setTimeout(() => {
        inactivityTimerId = null;
        close(false);
      }, DROPDOWN_INACTIVITY_MS);
    }

    function updateOptionStates() {
      for (let i = 0; i < optionEls.length; i++) {
        const opt = optionEls[i];
        const isSelected = opt.getAttribute('data-value') === selectedCode;
        opt.setAttribute('aria-selected', String(isSelected));
        opt.classList.toggle('is-active', i === activeIndex);
        checkEls[i].textContent = isSelected ? '\u2713' : '';
      }
      if (optionEls[activeIndex]?.id) {
        triggerEl.setAttribute('aria-activedescendant', optionEls[activeIndex].id);
      }
    }

    function setValue(code) {
      selectedCode = code;
      triggerEl.value = code;
      valueEl.textContent = getLanguageLabel(code);
      const idx = VT.LANGUAGES.findIndex((lang) => lang.code === code);
      if (idx >= 0) activeIndex = idx;
      updateOptionStates();
    }

    function isOpen() {
      return !menuEl.hidden && triggerEl.getAttribute('aria-expanded') === 'true';
    }

    function close(restoreFocus = false) {
      clearInactivityTimer();
      if (!isOpen() && openDropdown !== controller) return;
      menuEl.hidden = true;
      triggerEl.setAttribute('aria-expanded', 'false');
      if (openDropdown === controller) {
        openDropdown = null;
        startFooterRotation();
      }
      if (restoreFocus) triggerEl.focus?.();
    }

    function open() {
      if (openDropdown && openDropdown !== controller) openDropdown.close(false);
      const idx = VT.LANGUAGES.findIndex((lang) => lang.code === selectedCode);
      activeIndex = idx >= 0 ? idx : 0;
      updateOptionStates();
      menuEl.hidden = false;
      triggerEl.setAttribute('aria-expanded', 'true');
      openDropdown = controller;
      // Pause footer DOM churn while the dropdown is open.
      stopFooterRotation();
      resetInactivityTimer();
      optionEls[activeIndex]?.scrollIntoView?.({ block: 'nearest' });
    }

    function selectIndex(index) {
      const lang = VT.LANGUAGES[index];
      if (!lang) return;
      setValue(lang.code);
      close(true);
      void onSelect(lang.code);
    }

    function moveActive(nextIndex) {
      if (!optionEls.length) return;
      activeIndex = Math.max(0, Math.min(optionEls.length - 1, nextIndex));
      updateOptionStates();
      optionEls[activeIndex]?.scrollIntoView?.({ block: 'nearest' });
      resetInactivityTimer();
    }

    function handleKeydown(event) {
      const key = event?.key;
      if (!isOpen()) {
        if (key === 'ArrowDown' || key === 'ArrowUp' || key === 'Enter' || key === ' ') {
          event.preventDefault?.();
          open();
        }
        return;
      }
      if (key === 'Escape') {
        event.preventDefault?.();
        event.stopPropagation?.();
        close(true);
      } else if (key === 'ArrowDown') {
        event.preventDefault?.();
        moveActive(activeIndex + 1);
      } else if (key === 'ArrowUp') {
        event.preventDefault?.();
        moveActive(activeIndex - 1);
      } else if (key === 'Home') {
        event.preventDefault?.();
        moveActive(0);
      } else if (key === 'End') {
        event.preventDefault?.();
        moveActive(optionEls.length - 1);
      } else if (key === 'Enter' || key === ' ') {
        event.preventDefault?.();
        selectIndex(activeIndex);
      } else {
        resetInactivityTimer();
      }
    }

    function containsTarget(target) {
      if (!target) return false;
      if (target === triggerEl || target === menuEl) return true;
      if (triggerEl.contains?.(target) || menuEl.contains?.(target)) return true;
      const wrapper = triggerEl.parentElement;
      return Boolean(wrapper && (target === wrapper || wrapper.contains?.(target)));
    }

    menuEl.textContent = '';
    menuEl.hidden = true;
    for (let i = 0; i < VT.LANGUAGES.length; i++) {
      const lang = VT.LANGUAGES[i];
      const opt = document.createElement('li');
      opt.id = `${menuEl.id || triggerEl.id}-opt-${i}`;
      opt.className = 'vt-select-option';
      opt.setAttribute('role', 'option');
      opt.setAttribute('data-value', lang.code);
      opt.setAttribute('aria-selected', 'false');

      const label = document.createElement('span');
      label.textContent = lang.name;
      const check = document.createElement('span');
      check.className = 'vt-select-check';
      check.setAttribute('aria-hidden', 'true');
      opt.append(label, check);

      opt.addEventListener('mouseenter', () => {
        activeIndex = i;
        updateOptionStates();
        resetInactivityTimer();
      });
      opt.addEventListener('click', (event) => {
        event?.stopPropagation?.();
        selectIndex(i);
      });
      menuEl.appendChild(opt);
      optionEls.push(opt);
      checkEls.push(check);
    }

    triggerEl.addEventListener('click', (event) => {
      event?.stopPropagation?.();
      if (isOpen()) close(false);
      else open();
    });
    triggerEl.addEventListener('keydown', handleKeydown);
    for (const evtName of ['scroll', 'wheel', 'mousemove', 'pointermove']) {
      menuEl.addEventListener(evtName, () => {
        if (isOpen()) resetInactivityTimer();
      });
    }

    const controller = {
      setValue,
      open,
      close,
      isOpen,
      containsTarget,
      handleKeydown,
      clearInactivityTimer,
      getOptions: () => optionEls
    };
    return controller;
  }

  function closeOpenDropdown(restoreFocus = false) {
    if (openDropdown) openDropdown.close(restoreFocus);
  }

  function getActiveKey() {
    if (!savedKeys.length) return null;
    return savedKeys.find((k) => k.id === settings.activeAiKeyId) || savedKeys[0];
  }

  function renderState() {
    const isEnabled = Boolean(settings.enabled);
    const activeKey = getActiveKey();
    const hasAiKey = Boolean(activeKey);
    const keyStatus = activeKey?.health?.status || 'ok';
    const needsAiKey = Boolean(settings.aiMode && !hasAiKey);
    const hasInvalidKey = Boolean(settings.aiMode && hasAiKey && keyStatus === 'invalid');
    const hasQuotaKey = Boolean(settings.aiMode && hasAiKey && keyStatus === 'quota_exceeded');
    const isActive = isEnabled && !needsAiKey && !hasInvalidKey && !hasQuotaKey;

    masterToggle.checked = isEnabled;
    statusDot.classList.toggle('is-active', isActive);
    statusDot.classList.toggle('is-paused', !isEnabled);
    statusDot.classList.toggle('is-warning', isEnabled && needsAiKey);
    statusDot.classList.toggle('is-danger', isEnabled && hasInvalidKey);
    statusDot.classList.toggle('is-quota', isEnabled && hasQuotaKey);

    statusBadge.classList.toggle('is-active', isActive);
    statusBadge.classList.toggle('is-paused', !isEnabled);
    statusBadge.classList.toggle('is-warning', isEnabled && needsAiKey);
    statusBadge.classList.toggle('is-danger', isEnabled && hasInvalidKey);
    statusBadge.classList.toggle('is-quota', isEnabled && hasQuotaKey);

    if (!isEnabled) {
      statusBadge.textContent = 'Paused';
    } else if (!settings.aiMode) {
      statusBadge.textContent = 'Active · Free Mode';
    } else if (!hasAiKey) {
      statusBadge.textContent = 'AI Mode · No API key (Free fallback)';
    } else if (hasInvalidKey) {
      statusBadge.textContent = 'AI Mode · Invalid key (Free fallback)';
    } else if (hasQuotaKey) {
      statusBadge.textContent = 'AI Mode · Limit reached (Free fallback)';
    } else {
      statusBadge.textContent = 'Active · AI Mode';
    }

    if (isEnabled && hasInvalidKey) {
      showError('Active API key is invalid or deleted — replace or remove it.');
    } else if (isEnabled && hasQuotaKey) {
      showError('API limit or quota reached — using Free Mode backup.');
    } else if (aiError && /^Active API key is invalid|^API limit or quota reached/.test(aiError.textContent || '')) {
      showError('');
    }

    if (myLangDropdown) myLangDropdown.setValue(settings.myLang);
    else myLangTrigger.value = settings.myLang;
    if (replyLangDropdown) replyLangDropdown.setValue(settings.replyLang);
    else replyLangTrigger.value = settings.replyLang;
    freeModeButton.setAttribute('aria-pressed', String(!settings.aiMode));
    aiModeButton.setAttribute('aria-pressed', String(Boolean(settings.aiMode)));
    aiPanel.hidden = !settings.aiMode;
  }

  function showError(message) {
    aiError.textContent = message;
    aiError.hidden = !message;
  }

  function updateManualKeyFields() {
    const apiKey = keyUtils.sanitizeApiKey(apiKeyInput.value);
    const needsManualProvider = Boolean(apiKey && !keyUtils.detectProvider(apiKey));
    manualKeyFields.hidden = !needsManualProvider;
    if (!needsManualProvider || !customKeyName.value.trim()) {
      showError('');
      return;
    }
    try {
      keyUtils.validateUniqueCustomName(customKeyName.value, savedKeys);
      showError('');
    } catch (error) {
      showError(error.message);
    }
  }

  function renderKeys() {
    aiKeys.textContent = '';
    if (savedKeys.length === 0) {
      const emptyPill = document.createElement('div');
      emptyPill.className = 'vt-empty-keys';
      emptyPill.setAttribute('role', 'status');
      const icon = createAlertIcon();
      if (icon) emptyPill.appendChild(icon);
      const label = document.createElement('span');
      label.textContent = 'No API key — using Free Mode fallback';
      emptyPill.appendChild(label);
      aiKeys.appendChild(emptyPill);
      return;
    }

    for (const key of savedKeys) {
      const row = document.createElement('div');
      row.className = 'vt-key-row';
      const isActive = settings.activeAiKeyId === key.id || (!settings.activeAiKeyId && savedKeys[0]?.id === key.id);
      row.classList.toggle('is-active', isActive);

      const activeLabel = document.createElement('label');
      activeLabel.className = 'vt-key-active';
      activeLabel.title = 'Use this key first';
      const active = document.createElement('input');
      active.type = 'radio';
      active.name = 'active-ai-key';
      active.checked = isActive;
      active.addEventListener('change', async () => {
        try {
          settings = await VT.storage.saveSettings({ activeAiKeyId: key.id });
          renderState();
          renderKeys();
          void verifyActiveKeyHealth(key.id);
        } catch (error) {
          showError(error.message || 'Could not activate key.');
        }
      });
      activeLabel.appendChild(active);

      const details = document.createElement('div');
      details.className = 'vt-key-details';
      const providerRow = document.createElement('div');
      providerRow.className = 'vt-provider-row';
      const provider = document.createElement('span');
      provider.className = 'vt-provider-badge';
      provider.textContent = key.name || key.provider;
      providerRow.appendChild(provider);
      const keyStatus = key.health?.status || 'ok';
      if (isActive || keyStatus === 'invalid' || keyStatus === 'quota_exceeded') {
        const keyDot = document.createElement('span');
        keyDot.className = 'vt-key-dot';
        if (keyStatus === 'invalid') keyDot.classList.add('is-danger');
        else if (keyStatus === 'quota_exceeded') keyDot.classList.add('is-quota');
        keyDot.setAttribute('aria-hidden', 'true');
        providerRow.appendChild(keyDot);
      }
      const masked = document.createElement('span');
      masked.className = 'vt-key-mask';
      masked.textContent = key.maskedKey || '••••';
      details.append(providerRow, masked);
      if (keyStatus === 'invalid' || keyStatus === 'quota_exceeded') {
        const statusTag = document.createElement('span');
        statusTag.className = `vt-key-status ${keyStatus === 'invalid' ? 'is-danger' : 'is-quota'}`;
        statusTag.textContent = keyStatus === 'invalid' ? 'Invalid / Deleted' : 'Limit reached';
        details.appendChild(statusTag);
      }

      const model = document.createElement('select');
      model.className = 'vt-model-picker';
      model.setAttribute('aria-label', `Model for ${key.name || key.provider}`);
      const autoOption = document.createElement('option');
      autoOption.value = 'auto';
      autoOption.textContent = 'Auto ▾';
      model.appendChild(autoOption);
      for (const entry of key.models || []) {
        const option = document.createElement('option');
        option.value = entry.id;
        option.textContent = entry.name || entry.id;
        option.title = entry.name || entry.id;
        model.appendChild(option);
      }
      model.value = key.selectedModel || 'auto';
      model.addEventListener('change', async () => {
        showError('');
        try {
          const result = await api.runtime.sendMessage({
            action: 'SET_AI_KEY_MODEL',
            id: key.id,
            model: model.value
          });
          if (!result?.ok) {
            showError(result?.error || 'Could not update model.');
            return;
          }
          await loadKeys();
          void verifyActiveKeyHealth();
        } catch (error) {
          showError(error.message || 'Could not update model.');
        }
      });

      const remove = document.createElement('button');
      remove.type = 'button';
      remove.className = 'vt-key-delete';
      remove.setAttribute('aria-label', `Delete ${key.name || key.provider} key`);
      remove.textContent = '×';
      remove.addEventListener('click', async () => {
        try {
          const result = await api.runtime.sendMessage({ action: 'DELETE_AI_KEY', id: key.id });
          if (!result?.ok) {
            showError(result?.error || 'Could not delete key.');
            return;
          }
          settings = await VT.storage.getSettings();
          await loadKeys();
          void verifyActiveKeyHealth();
        } catch (error) {
          showError(error.message || 'Could not delete key.');
        }
      });

      row.append(activeLabel, details, model, remove);
      aiKeys.appendChild(row);
    }
  }

  async function verifyActiveKeyHealth(targetId = '') {
    if (!settings.enabled || !settings.aiMode || !savedKeys.length) return;
    try {
      const checkAction = VT.ACTIONS?.CHECK_AI_KEY_HEALTH || 'CHECK_AI_KEY_HEALTH';
      const res = await api.runtime.sendMessage({
        action: checkAction,
        ...(targetId ? { id: targetId } : {})
      });
      if (!res?.ok || !res.health || !res.id) return;
      const existing = savedKeys.find((entry) => entry.id === res.id);
      if (
        existing
        && (existing.health?.status || 'ok') === res.health.status
        && (existing.health?.reason || '') === res.health.reason
      ) {
        return;
      }
      savedKeys = savedKeys.map((entry) => entry.id === res.id ? { ...entry, health: res.health } : entry);
      renderKeys();
      renderState();
    } catch {
      // Non-fatal: keep existing stored health if popup closes mid-check.
    }
  }

  async function loadKeys() {
    const response = await api.runtime.sendMessage({ action: 'GET_AI_KEYS' });
    if (!response?.ok) throw new Error(response?.error || 'Could not load saved keys.');
    savedKeys = Array.isArray(response.keys) ? response.keys : [];
    renderKeys();
    renderState();
  }

  async function setMode(aiMode) {
    settings = await VT.storage.saveSettings({ aiMode });
    renderState();
    if (aiMode) void verifyActiveKeyHealth();
  }

  async function init() {
    attachHairlinePointer(brandMark);
    myLangDropdown = createLanguageDropdown(myLangTrigger, myLangList, async (code) => {
      settings = await VT.storage.saveSettings({ myLang: code });
      renderState();
      renderFooterTip(false);
      startFooterRotation();
    });
    replyLangDropdown = createLanguageDropdown(replyLangTrigger, replyLangList, async (code) => {
      settings = await VT.storage.saveSettings({ replyLang: code });
      renderState();
    });
    const onOutsideClick = (event) => {
      if (!openDropdown) return;
      const target = event?.target;
      if (openDropdown.containsTarget(target)) return;
      if (target?.tagName === 'LABEL' && target.getAttribute?.('for') && (
        (openDropdown === myLangDropdown && target.getAttribute('for') === 'my-lang')
        || (openDropdown === replyLangDropdown && target.getAttribute('for') === 'reply-lang')
      )) {
        return;
      }
      closeOpenDropdown(false);
    };
    const onDocumentKeydown = (event) => {
      if (openDropdown && event?.key === 'Escape') {
        openDropdown.handleKeydown(event);
      }
    };
    const cleanupOnUnload = () => {
      stopFooterRotation();
      closeOpenDropdown(false);
    };
    document.addEventListener?.('click', onOutsideClick);
    document.addEventListener?.('keydown', onDocumentKeydown, true);

    settings = await VT.storage.getSettings();
    renderState();
    renderFooterTip(false);
    startFooterRotation();
    if (typeof root.addEventListener === 'function') {
      root.addEventListener('unload', cleanupOnUnload);
      root.addEventListener('pagehide', cleanupOnUnload);
    }
    VT.popupFooter = {
      renderFooterTip,
      stopFooterRotation,
      getTipIndex: () => footerTipIndex
    };
    VT.popupDropdowns = {
      myLang: myLangDropdown,
      replyLang: replyLangDropdown,
      closeAll: closeOpenDropdown
    };
    await loadKeys();
    void verifyActiveKeyHealth();

    masterToggle.addEventListener('change', async () => {
      settings = await VT.storage.saveSettings({ enabled: masterToggle.checked });
      renderState();
    });
    if (footerPrev) {
      footerPrev.addEventListener('click', () => stepFooterTip(-1));
    }
    if (footerNext) {
      footerNext.addEventListener('click', () => stepFooterTip(1));
    }
    freeModeButton.addEventListener('click', () => setMode(false));
    aiModeButton.addEventListener('click', () => setMode(true));
    addKeyToggle.addEventListener('click', () => {
      addKeyRow.hidden = !addKeyRow.hidden;
      showError('');
      if (!addKeyRow.hidden) {
        updateManualKeyFields();
        apiKeyInput.focus();
      }
    });
    apiKeyInput.addEventListener('input', updateManualKeyFields);
    customKeyName.addEventListener('input', updateManualKeyFields);
    const setPasswordVisibility = (show) => {
      apiKeyInput.type = show ? 'text' : 'password';
      toggleKeyVisibility.textContent = show ? 'Hide' : 'Show';
      toggleKeyVisibility.setAttribute('aria-label', `${show ? 'Hide' : 'Show'} API key`);
      toggleKeyVisibility.setAttribute('aria-pressed', String(show));
    };
    toggleKeyVisibility.addEventListener('click', () => {
      setPasswordVisibility(apiKeyInput.type === 'password');
    });
    addKeyButton.addEventListener('click', async () => {
      let keyDetails;
      try {
        const apiKey = keyUtils.sanitizeApiKey(apiKeyInput.value);
        const detectedProvider = keyUtils.detectProvider(apiKey);
        const provider = detectedProvider || manualProvider.value;
        if (!apiKey) throw new Error('Paste an API key to add it.');
        if (!['gemini', 'openai', 'groq', 'openrouter', 'anthropic'].includes(provider)) {
          throw new Error('Choose a provider for this key.');
        }
        keyDetails = {
          apiKey,
          provider,
          name: detectedProvider ? '' : keyUtils.validateUniqueCustomName(customKeyName.value, savedKeys)
        };
      } catch (error) {
        showError(error.message);
        return;
      }
      addKeyButton.disabled = true;
      showError('');
      try {
        const result = await api.runtime.sendMessage({
          action: 'ADD_AI_KEY',
          apiKey: keyDetails.apiKey,
          provider: keyDetails.provider,
          name: keyDetails.name
        });
        if (!result?.ok) {
          showError(result?.error || 'Could not add key.');
          return;
        }
        apiKeyInput.value = '';
        customKeyName.value = '';
        manualProvider.value = '';
        setPasswordVisibility(false);
        updateManualKeyFields();
        addKeyRow.hidden = true;
        settings = await VT.storage.getSettings();
        await loadKeys();
        void verifyActiveKeyHealth();
      } catch (error) {
        showError(error.message || 'Could not add key.');
      } finally {
        addKeyButton.disabled = false;
      }
    });
  }

  init();
})(globalThis);
