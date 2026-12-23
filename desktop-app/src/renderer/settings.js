(function () {
  'use strict';

  const api = window.vtDesktop;
  const masterToggle = document.getElementById('master-toggle');
  const statusDot = document.getElementById('status-dot');
  const statusBadge = document.getElementById('status-badge');
  const modeFreeBtn = document.getElementById('mode-free');
  const modeAiBtn = document.getElementById('mode-ai');
  const aiPanel = document.getElementById('ai-panel');
  const aiKeysContainer = document.getElementById('ai-keys');
  const addKeyToggle = document.getElementById('add-key-toggle');
  const addKeyRow = document.getElementById('add-key-row');
  const apiKeyInput = document.getElementById('api-key-input');
  const toggleKeyVis = document.getElementById('toggle-key-visibility');
  const manualKeyFields = document.getElementById('manual-key-fields');
  const customKeyName = document.getElementById('custom-key-name');
  const addKeyBtn = document.getElementById('add-key');
  const aiError = document.getElementById('ai-error');
  const startupToggle = document.getElementById('startup-toggle');
  const startupHint = document.getElementById('startup-hint');
  const coordText = document.getElementById('coord-text');

  document.getElementById('win-min').addEventListener('click', () => api.windowMinimize());
  document.getElementById('win-close').addEventListener('click', () => api.windowHide());

  const brandMark = document.getElementById('brand-mark');
  if (brandMark) {
    brandMark.addEventListener('pointermove', (e) => {
      const rect = brandMark.getBoundingClientRect();
      if (!rect.width || !rect.height) return;
      const nx = Math.max(-1, Math.min(1, ((e.clientX - rect.left) / rect.width) * 2 - 1));
      const ny = Math.max(-1, Math.min(1, ((e.clientY - rect.top) / rect.height) * 2 - 1));
      brandMark.style.setProperty('--vt-px', `${((nx + 1) * 50).toFixed(1)}%`);
      brandMark.style.setProperty('--vt-py', `${((ny + 1) * 50).toFixed(1)}%`);
      brandMark.style.setProperty('--vt-sheen', '1');
      brandMark.style.setProperty('--vt-tilt-x', `${(-ny * 5).toFixed(2)}deg`);
      brandMark.style.setProperty('--vt-tilt-y', `${(nx * 6).toFixed(2)}deg`);
    });
    brandMark.addEventListener('pointerleave', () => {
      brandMark.style.setProperty('--vt-sheen', '0');
      brandMark.style.setProperty('--vt-tilt-x', '0deg');
      brandMark.style.setProperty('--vt-tilt-y', '0deg');
    });
  }

  const PROVIDER_OPTIONS = [
    { value: 'gemini', label: 'Gemini' },
    { value: 'openai', label: 'OpenAI' },
    { value: 'groq', label: 'Groq' },
    { value: 'openrouter', label: 'OpenRouter' },
    { value: 'anthropic', label: 'Claude' }
  ];

  const BROWSER_MODE_OPTIONS = [
    { value: 'smart', label: 'Smart Auto (Recommended)' },
    { value: 'desktop', label: 'Always Desktop App' }
  ];

  const KEY_PREFIXES = [
    ['gemini', /^AIza[0-9A-Za-z_-]{20,}$/],
    ['gemini', /^AQ\./],
    ['groq', /^gsk_/],
    ['openrouter', /^sk-or-/],
    ['anthropic', /^sk-ant-/],
    ['openai', /^sk-(?:proj-)?/]
  ];

  let appState = null;
  let savedKeys = [];
  let manualProviderValue = '';
  let openDropdown = null;
  let myLangDropdown = null;
  let replyLangDropdown = null;
  let browserModeDropdown = null;
  let manualProviderDropdown = null;

  function detectProvider(rawKey) {
    const clean = String(rawKey || '').trim().replace(/^["']|["']$/g, '').trim();
    if (!clean) return null;
    return KEY_PREFIXES.find(([, re]) => re.test(clean))?.[0] || null;
  }

  function createCustomDropdown({ triggerEl, menuEl, options, onSelect, placeholder = 'Select…' }) {
    let items = options.slice();
    let selectedValue = '';
    let activeIndex = -1;
    const valueEl = triggerEl.querySelector('.vt-select-value') || triggerEl;
    let optionEls = [];
    let checkEls = [];

    function renderOptions() {
      menuEl.textContent = '';
      optionEls = [];
      checkEls = [];
      items.forEach((opt, idx) => {
        const li = document.createElement('li');
        li.className = 'vt-select-option';
        li.setAttribute('role', 'option');
        li.setAttribute('data-value', opt.value);
        li.setAttribute('aria-selected', opt.value === selectedValue ? 'true' : 'false');

        const labelSpan = document.createElement('span');
        labelSpan.textContent = opt.label;
        const checkSpan = document.createElement('span');
        checkSpan.className = 'vt-select-check';
        checkSpan.setAttribute('aria-hidden', 'true');
        checkSpan.textContent = opt.value === selectedValue ? '✓' : '';

        li.appendChild(labelSpan);
        li.appendChild(checkSpan);

        li.addEventListener('click', (e) => {
          e.stopPropagation();
          choose(opt.value);
        });
        li.addEventListener('mouseenter', () => setActive(idx));

        menuEl.appendChild(li);
        optionEls.push(li);
        checkEls.push(checkSpan);
      });
    }

    function setActive(index) {
      if (index < 0 || index >= optionEls.length) return;
      activeIndex = index;
      optionEls.forEach((el, i) => el.classList.toggle('is-active', i === index));
      optionEls[index].scrollIntoView?.({ block: 'nearest' });
    }

    function setValue(value) {
      selectedValue = String(value ?? '');
      const match = items.find((opt) => opt.value === selectedValue);
      valueEl.textContent = match ? match.label : placeholder;
      optionEls.forEach((el, i) => {
        const isSel = items[i]?.value === selectedValue;
        el.setAttribute('aria-selected', isSel ? 'true' : 'false');
        checkEls[i].textContent = isSel ? '✓' : '';
      });
    }

    function open() {
      if (openDropdown && openDropdown !== controller) openDropdown.close();
      openDropdown = controller;
      menuEl.hidden = false;
      triggerEl.setAttribute('aria-expanded', 'true');
      const idx = Math.max(0, items.findIndex((opt) => opt.value === selectedValue));
      setActive(idx);
    }

    function close() {
      menuEl.hidden = true;
      triggerEl.setAttribute('aria-expanded', 'false');
      if (openDropdown === controller) openDropdown = null;
    }

    function choose(value) {
      setValue(value);
      close();
      onSelect?.(value);
    }

    triggerEl.addEventListener('click', (e) => {
      e.stopPropagation();
      if (menuEl.hidden) open();
      else close();
    });

    triggerEl.addEventListener('keydown', (e) => {
      if (e.key === 'ArrowDown') {
        e.preventDefault();
        if (menuEl.hidden) open();
        else setActive((activeIndex + 1) % optionEls.length);
      } else if (e.key === 'ArrowUp') {
        e.preventDefault();
        if (menuEl.hidden) open();
        else setActive((activeIndex - 1 + optionEls.length) % optionEls.length);
      } else if ((e.key === 'Enter' || e.key === ' ') && !menuEl.hidden) {
        e.preventDefault();
        const picked = items[activeIndex];
        if (picked) choose(picked.value);
      } else if (e.key === 'Escape' && !menuEl.hidden) {
        e.preventDefault();
        e.stopPropagation();
        close();
      }
    });

    renderOptions();
    const controller = {
      open,
      close,
      setValue,
      getValue: () => selectedValue,
      contains: (node) => triggerEl.parentElement?.contains(node) || false,
      setOptions(nextOptions) {
        items = nextOptions.slice();
        renderOptions();
        setValue(selectedValue);
      }
    };
    return controller;
  }

  document.addEventListener('click', (e) => {
    if (openDropdown && !openDropdown.contains(e.target)) {
      openDropdown.close();
    }
  });

  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && openDropdown) {
      e.preventDefault();
      openDropdown.close();
    }
  });

  function showAiError(msg) {
    if (!msg) {
      aiError.hidden = true;
      aiError.textContent = '';
      return;
    }
    aiError.textContent = msg;
    aiError.hidden = false;
  }

  function renderStatus() {
    if (!appState) return;
    const { settings, coordinator } = appState;
    statusDot.className = 'vt-status-dot';
    statusBadge.className = 'vt-badge';

    if (!settings.enabled) {
      statusDot.classList.add('is-paused');
      statusBadge.classList.add('is-paused');
      statusBadge.textContent = 'Paused';
    } else if (coordinator.mode === 'yielding') {
      statusDot.classList.add('is-yielding');
      statusBadge.classList.add('is-yielding');
      statusBadge.textContent = 'Browser Extension Handling Active Tab';
    } else if (settings.aiMode) {
      const activeKey = savedKeys.find((k) => k.id === settings.activeAiKeyId) || savedKeys[0];
      if (!activeKey) {
        statusDot.classList.add('is-warning');
        statusBadge.classList.add('is-warning');
        statusBadge.textContent = 'AI Mode · No API key (Free fallback)';
      } else if (activeKey.health?.status === 'invalid') {
        statusDot.classList.add('is-danger');
        statusBadge.classList.add('is-danger');
        statusBadge.textContent = 'AI Mode · Invalid key (Free fallback)';
      } else if (activeKey.health?.status === 'quota_exceeded') {
        statusDot.classList.add('is-quota');
        statusBadge.classList.add('is-quota');
        statusBadge.textContent = 'AI Mode · Limit reached (Free fallback)';
      } else {
        statusDot.classList.add('is-active');
        statusBadge.classList.add('is-active');
        statusBadge.textContent = 'Active · AI Mode';
      }
    } else {
      statusDot.classList.add('is-active');
      statusBadge.classList.add('is-active');
      statusBadge.textContent = 'Active · Free Mode';
    }

    const proc = coordinator.foregroundProcess || 'Desktop';
    const owner = coordinator.mode === 'yielding'
      ? 'Browser Extension'
      : coordinator.mode === 'paused'
        ? 'Paused'
        : 'Desktop App';
    coordText.textContent = '';
    const prefix = document.createElement('span');
    prefix.textContent = `Handler: `;
    const strong = document.createElement('strong');
    strong.textContent = owner;
    const suffix = document.createElement('span');
    suffix.textContent = ` · Focus: ${proc}`;
    coordText.append(prefix, strong, suffix);
  }

  function renderAiKeys() {
    const settings = appState?.settings || {};
    aiKeysContainer.textContent = '';
    if (!savedKeys.length) {
      const pill = document.createElement('div');
      pill.className = 'vt-empty-keys';
      pill.textContent = 'No API key — using Free Mode fallback';
      aiKeysContainer.appendChild(pill);
      return;
    }

    savedKeys.forEach((key) => {
      const row = document.createElement('div');
      row.className = 'vt-key-row';

      const radio = document.createElement('input');
      radio.type = 'radio';
      radio.name = 'vt-active-key';
      radio.className = 'vt-key-active';
      radio.checked = key.id === (settings.activeAiKeyId || savedKeys[0].id);
      radio.setAttribute('aria-label', `Use ${key.name} key`);
      radio.addEventListener('change', async () => {
        appState = await api.saveSettings({ activeAiKeyId: key.id });
        renderStatus();
      });

      const details = document.createElement('div');
      details.className = 'vt-key-details';
      const provRow = document.createElement('div');
      provRow.className = 'vt-provider-row';
      const badge = document.createElement('span');
      badge.className = 'vt-provider-badge';
      badge.textContent = key.name;
      const dot = document.createElement('span');
      dot.className = 'vt-key-dot';
      if (key.health?.status === 'invalid') dot.classList.add('is-danger');
      else if (key.health?.status === 'quota_exceeded') dot.classList.add('is-quota');
      provRow.append(badge, dot);

      const mask = document.createElement('span');
      mask.className = 'vt-key-mask';
      mask.textContent = key.maskedKey;
      details.append(provRow, mask);

      if (key.health?.status === 'invalid' || key.health?.status === 'quota_exceeded') {
        const statusChip = document.createElement('span');
        statusChip.className = `vt-key-status ${key.health.status === 'invalid' ? 'is-danger' : 'is-quota'}`;
        statusChip.textContent = key.health.status === 'invalid' ? 'Invalid / Deleted' : 'Limit reached';
        details.appendChild(statusChip);
      }

      // Custom dark dropdown for AI model picker — zero raw OS <select>.
      const modelWrap = document.createElement('div');
      modelWrap.className = 'vt-select';
      const modelBtn = document.createElement('button');
      modelBtn.type = 'button';
      modelBtn.className = 'vt-select-trigger is-compact';
      modelBtn.setAttribute('role', 'combobox');
      modelBtn.setAttribute('aria-haspopup', 'listbox');
      modelBtn.setAttribute('aria-expanded', 'false');
      const modelVal = document.createElement('span');
      modelVal.className = 'vt-select-value';
      const chev = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
      chev.setAttribute('width', '12');
      chev.setAttribute('height', '12');
      chev.setAttribute('viewBox', '0 0 12 12');
      chev.setAttribute('fill', 'none');
      chev.setAttribute('stroke', 'currentColor');
      chev.setAttribute('stroke-width', '1.6');
      chev.setAttribute('class', 'vt-select-chevron');
      const chevPath = document.createElementNS('http://www.w3.org/2000/svg', 'path');
      chevPath.setAttribute('d', 'M2.5 4.5 6 8l3.5-3.5');
      chev.appendChild(chevPath);
      modelBtn.append(modelVal, chev);
      const modelMenu = document.createElement('ul');
      modelMenu.className = 'vt-select-menu is-compact';
      modelMenu.setAttribute('role', 'listbox');
      modelMenu.hidden = true;
      modelWrap.append(modelBtn, modelMenu);

      const modelOptions = [
        { value: 'auto', label: 'Auto (Smart failover)' },
        ...(Array.isArray(key.models) ? key.models : []).map((m) => ({
          value: m.id,
          label: m.name || m.id
        }))
      ];
      const modelDd = createCustomDropdown({
        triggerEl: modelBtn,
        menuEl: modelMenu,
        options: modelOptions,
        onSelect: async (model) => {
          const res = await api.setAiKeyModel({ id: key.id, model });
          if (!res.ok) showAiError(res.error);
          else showAiError('');
        }
      });
      modelDd.setValue(key.selectedModel || 'auto');

      const delBtn = document.createElement('button');
      delBtn.type = 'button';
      delBtn.className = 'vt-key-delete';
      delBtn.setAttribute('aria-label', `Delete ${key.name} key`);
      delBtn.textContent = '×';
      delBtn.addEventListener('click', async () => {
        const res = await api.deleteAiKey(key.id);
        if (!res.ok) {
          showAiError(res.error);
          return;
        }
        await refreshKeysAndState();
      });

      row.append(radio, details, modelWrap, delBtn);
      aiKeysContainer.appendChild(row);
    });
  }

  function applyStateToUI(state) {
    appState = state;
    const { settings, isPackaged } = state;
    masterToggle.checked = Boolean(settings.enabled);
    modeFreeBtn.setAttribute('aria-pressed', settings.aiMode ? 'false' : 'true');
    modeAiBtn.setAttribute('aria-pressed', settings.aiMode ? 'true' : 'false');
    aiPanel.hidden = !settings.aiMode;
    startupToggle.checked = Boolean(settings.startWithWindows);
    startupHint.textContent = isPackaged
      ? 'Launch silently in the System Tray on sign-in'
      : 'Saved preference (active in packaged Windows build)';

    myLangDropdown?.setValue(settings.myLang);
    replyLangDropdown?.setValue(settings.replyLang);
    browserModeDropdown?.setValue(settings.browserMode);
    renderStatus();
  }

  async function refreshKeysAndState() {
    const [state, keysRes] = await Promise.all([api.getState(), api.getAiKeys()]);
    savedKeys = keysRes?.ok && Array.isArray(keysRes.keys) ? keysRes.keys : [];
    applyStateToUI(state);
    renderAiKeys();
  }

  function updateManualFieldsVisibility() {
    const raw = apiKeyInput.value.trim();
    const detected = detectProvider(raw);
    manualKeyFields.hidden = !raw || Boolean(detected);
  }

  masterToggle.addEventListener('change', async () => {
    const next = await api.saveSettings({ enabled: masterToggle.checked });
    applyStateToUI(next);
  });

  modeFreeBtn.addEventListener('click', async () => {
    const next = await api.saveSettings({ aiMode: false });
    applyStateToUI(next);
  });

  modeAiBtn.addEventListener('click', async () => {
    const next = await api.saveSettings({ aiMode: true });
    applyStateToUI(next);
    renderAiKeys();
    const active = savedKeys.find((k) => k.id === next.settings.activeAiKeyId) || savedKeys[0];
    if (active) {
      const healthRes = await api.checkAiKeyHealth(active.id);
      if (healthRes?.ok && healthRes.health) {
        savedKeys = savedKeys.map((k) => k.id === active.id ? { ...k, health: healthRes.health } : k);
        renderAiKeys();
        renderStatus();
      }
    }
  });

  startupToggle.addEventListener('change', async () => {
    const next = await api.saveSettings({ startWithWindows: startupToggle.checked });
    applyStateToUI(next);
  });

  addKeyToggle.addEventListener('click', () => {
    const opening = addKeyRow.hidden;
    addKeyRow.hidden = !opening;
    if (opening) apiKeyInput.focus();
  });

  apiKeyInput.addEventListener('input', updateManualFieldsVisibility);

  toggleKeyVis.addEventListener('click', () => {
    const show = apiKeyInput.type === 'password';
    apiKeyInput.type = show ? 'text' : 'password';
    toggleKeyVis.textContent = show ? 'Hide' : 'Show';
    toggleKeyVis.setAttribute('aria-pressed', show ? 'true' : 'false');
  });

  addKeyBtn.addEventListener('click', async () => {
    showAiError('');
    const rawKey = apiKeyInput.value.trim();
    if (!rawKey) {
      showAiError('Paste an API key to add it.');
      return;
    }
    addKeyBtn.disabled = true;
    addKeyBtn.textContent = 'Adding…';
    try {
      const res = await api.addAiKey({
        apiKey: rawKey,
        provider: manualProviderValue,
        name: customKeyName.value.trim()
      });
      if (!res.ok) {
        showAiError(res.error || 'Could not add API key.');
        return;
      }
      apiKeyInput.value = '';
      customKeyName.value = '';
      manualProviderValue = '';
      manualProviderDropdown?.setValue('');
      manualKeyFields.hidden = true;
      addKeyRow.hidden = true;
      await refreshKeysAndState();
    } finally {
      addKeyBtn.disabled = false;
      addKeyBtn.textContent = 'Add Key';
    }
  });

  api.onStateChanged((nextState) => {
    applyStateToUI(nextState);
  });

  (async () => {
    const [initialState, keysRes] = await Promise.all([api.getState(), api.getAiKeys()]);
    savedKeys = keysRes?.ok && Array.isArray(keysRes.keys) ? keysRes.keys : [];
    const langOpts = initialState.languages.map((l) => ({ value: l.code, label: l.name }));

    myLangDropdown = createCustomDropdown({
      triggerEl: document.getElementById('my-lang'),
      menuEl: document.getElementById('my-lang-list'),
      options: langOpts,
      onSelect: async (code) => {
        const next = await api.saveSettings({ myLang: code });
        applyStateToUI(next);
      }
    });

    replyLangDropdown = createCustomDropdown({
      triggerEl: document.getElementById('reply-lang'),
      menuEl: document.getElementById('reply-lang-list'),
      options: langOpts,
      onSelect: async (code) => {
        const next = await api.saveSettings({ replyLang: code });
        applyStateToUI(next);
      }
    });

    browserModeDropdown = createCustomDropdown({
      triggerEl: document.getElementById('browser-mode'),
      menuEl: document.getElementById('browser-mode-list'),
      options: BROWSER_MODE_OPTIONS,
      onSelect: async (mode) => {
        const next = await api.saveSettings({ browserMode: mode });
        applyStateToUI(next);
      }
    });

    manualProviderDropdown = createCustomDropdown({
      triggerEl: document.getElementById('manual-provider'),
      menuEl: document.getElementById('manual-provider-list'),
      options: PROVIDER_OPTIONS,
      placeholder: 'Choose provider',
      onSelect: (val) => {
        manualProviderValue = val;
      }
    });

    applyStateToUI(initialState);
    renderAiKeys();
  })();
})();
