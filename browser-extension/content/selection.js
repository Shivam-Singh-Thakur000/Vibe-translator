(function (root) {
  'use strict';

  const VT = root.VT;
  const api = VT.EXT_API;

  const EDITABLE_INPUT_TYPES = new Set(['', 'text', 'search', 'url', 'email', 'tel']);
  const SENSITIVE_AUTOCOMPLETE = new Set([
    'current-password', 'new-password', 'one-time-code', 'cc-number', 'cc-csc'
  ]);
  const MAX_TRANSLATION_CHARS = 10000;
  const TEXT_TOO_LONG_ERROR = 'Text too long (max 10,000 chars). Select a shorter message.';
  const TRANSLATION_THROTTLE_MS = 500;

  let settings = { ...VT.DEFAULT_SETTINGS };
  let settingsInitialized = false;
  let settingsReady = null;
  let lastPointer = { x: 120, y: 120 };
  let activeRequestId = 0;
  let inFlightDraftRequestId = null;
  let lastDraftTriggerAt = null;
  let heartbeatTimerId = null;
  const translationThrottle = { lastStartedAt: null };

  function allowTranslationRequest(now, state) {
    if (state.lastStartedAt !== null && now - state.lastStartedAt < TRANSLATION_THROTTLE_MS) return false;
    state.lastStartedAt = now;
    return true;
  }

  function isSensitiveElement(node) {
    let el = node && (node.nodeType === 1 ? node : node.parentElement);
    while (el) {
      const type = (el.type || '').toLowerCase();
      if (el.tagName === 'INPUT' && (type === 'password' || type === 'hidden')) return true;
      const autocomplete = (el.getAttribute?.('autocomplete') || el.autocomplete || '').toLowerCase();
      if (autocomplete.split(/\s+/).some((token) => SENSITIVE_AUTOCOMPLETE.has(token))) return true;
      el = el.parentElement;
    }
    return false;
  }

  function isTextInputElement(el) {
    if (!el || typeof el.tagName !== 'string') return false;
    if (isSensitiveElement(el)) return false;
    if (el.disabled || el.readOnly) return false;
    if (el.tagName === 'TEXTAREA') return true;
    if (el.tagName === 'INPUT') {
      return EDITABLE_INPUT_TYPES.has((el.type || '').toLowerCase());
    }
    return false;
  }

  function getContentEditableHost(node) {
    if (!node) return null;
    let el = node.nodeType === 1 ? node : node.parentElement;
    if (!el || !el.isContentEditable) return null;
    while (el.parentElement && el.parentElement.isContentEditable) {
      el = el.parentElement;
    }
    return el;
  }

  function preserveWhitespace(rawSlice, translatedText) {
    if (!rawSlice) return translatedText;
    const match = rawSlice.match(/^(\s*)[\s\S]*?(\s*)$/);
    const lead = match ? match[1] : '';
    const trail = match ? match[2] : '';
    return `${lead}${translatedText}${trail}`;
  }

  function setNativeInputValue(el, nextValue) {
    const proto = el.tagName === 'TEXTAREA'
      ? root.HTMLTextAreaElement?.prototype
      : root.HTMLInputElement?.prototype;
    const descriptor = proto && Object.getOwnPropertyDescriptor(proto, 'value');
    if (descriptor && typeof descriptor.set === 'function') {
      descriptor.set.call(el, nextValue);
    } else {
      el.value = nextValue;
    }
  }

  function dispatchReplacementInputEvent(el, finalText) {
    const InputEvt = root.InputEvent || Event;
    const event = new InputEvt('input', {
      bubbles: true,
      cancelable: false,
      inputType: 'insertReplacementText',
      data: finalText
    });
    el.dispatchEvent(event);
  }

  function replaceEditableSelection(snapshot, translatedText) {
    if (!snapshot || !snapshot.isEditable) return false;
    const finalText = preserveWhitespace(snapshot.rawSlice, translatedText);

    if (snapshot.kind === 'input') {
      const el = snapshot.el;
      if (!el || !el.isConnected) return false;

      const before = el.value.slice(0, snapshot.start);
      const after = el.value.slice(snapshot.end);
      const expected = before + finalText + after;

      if (document.activeElement !== el) {
        el.focus({ preventScroll: true });
      }
      el.setSelectionRange(snapshot.start, snapshot.end);

      let execApplied = false;
      if (typeof document.execCommand === 'function') {
        try {
          execApplied = document.execCommand('insertText', false, finalText) && el.value === expected;
        } catch {
          execApplied = false;
        }
      }

      if (!execApplied) {
        setNativeInputValue(el, expected);
        const caret = snapshot.start + finalText.length;
        el.setSelectionRange(caret, caret);
        dispatchReplacementInputEvent(el, finalText);
        el.dispatchEvent(new Event('change', { bubbles: true }));
      }
      return true;
    }

    if (snapshot.kind === 'contenteditable') {
      const rootEl = snapshot.rootEl;
      if (!rootEl || !rootEl.isConnected || !snapshot.range) return false;

      if (document.activeElement !== rootEl) {
        rootEl.focus({ preventScroll: true });
      }

      const sel = window.getSelection();
      if (!sel) return false;
      sel.removeAllRanges();
      sel.addRange(snapshot.range);

      const prevText = rootEl.textContent;
      let applied = false;

      if (typeof document.execCommand === 'function') {
        try {
          const ok = document.execCommand('insertText', false, finalText);
          if (ok && (rootEl.textContent !== prevText || finalText === snapshot.rawSlice)) {
            applied = true;
          }
        } catch {
          applied = false;
        }
      }

      if (!applied && typeof root.ClipboardEvent === 'function' && typeof root.DataTransfer === 'function') {
        try {
          const dt = new root.DataTransfer();
          dt.setData('text/plain', finalText);
          const pasteEvt = new root.ClipboardEvent('paste', {
            bubbles: true,
            cancelable: true,
            clipboardData: dt
          });
          rootEl.dispatchEvent(pasteEvt);
          if (pasteEvt.defaultPrevented && rootEl.textContent !== prevText) {
            applied = true;
          }
        } catch {
          applied = false;
        }
      }

      if (!applied) {
        const range = snapshot.range;
        range.deleteContents();
        const textNode = document.createTextNode(finalText);
        range.insertNode(textNode);
        range.setStartAfter(textNode);
        range.collapse(true);
        sel.removeAllRanges();
        sel.addRange(range);
        dispatchReplacementInputEvent(rootEl, finalText);
      }
      return true;
    }

    return false;
  }

  VT.selectionHelpers = {
    isTextInputElement,
    getContentEditableHost,
    preserveWhitespace,
    replaceEditableSelection,
    getDraftSnapshot,
    getDraftOverlayRect,
    measureTextFootprint,
    isSensitiveElement,
    isSnapshotUnchanged,
    isCurrentRequest,
    allowTranslationRequest
  };

  async function initSettings() {
    try {
      settings = await VT.storage.getSettings();
    } catch (error) {
      settings = { ...VT.DEFAULT_SETTINGS };
      if (isExtensionContextInvalidated(error)) {
        showRequestError({ left: 8, right: 8, top: 8, bottom: 8 }, error);
        return;
      }
    } finally {
      settingsInitialized = true;
    }
    try {
      VT.storage.onSettingsChanged((next) => {
        settings = next;
        if (!settings.enabled) {
          activeRequestId++;
          inFlightDraftRequestId = null;
          VT.ui.hideSelectionButton();
          VT.ui.hideDraftWaveOverlay?.(true);
          VT.ui.hideTooltip();
        }
        pingDesktopHeartbeat(true);
        syncHeartbeatLoop();
      });
    } catch (error) {
      if (isExtensionContextInvalidated(error)) {
        showRequestError({ left: 8, right: 8, top: 8, bottom: 8 }, error);
        return;
      }
      throw error;
    }
  }

  let measureCtx = null;

  function getMeasureContext() {
    if (measureCtx) return measureCtx;
    if (typeof document.createElement !== 'function') return null;
    const canvas = document.createElement('canvas');
    measureCtx = typeof canvas?.getContext === 'function' ? canvas.getContext('2d') : null;
    return measureCtx;
  }

  function measureTextFootprint(text, el) {
    const raw = String(text || '');
    const style = typeof root.getComputedStyle === 'function' && el ? root.getComputedStyle(el) : null;
    const rect = el?.getBoundingClientRect?.() || { left: 8, top: 8, width: 260, height: 36 };
    const padLeft = parseFloat(style?.paddingLeft) || 8;
    const padRight = parseFloat(style?.paddingRight) || 8;
    const padTop = parseFloat(style?.paddingTop) || 6;
    const padBottom = parseFloat(style?.paddingBottom) || 6;
    const fontSize = parseFloat(style?.fontSize) || 14;
    const lineHeight = parseFloat(style?.lineHeight) || Math.round(fontSize * 1.38);
    const maxAvailWidth = Math.max(48, (rect.width || 260) - padLeft - padRight);
    const ctx = getMeasureContext();
    if (ctx && style?.font) {
      ctx.font = style.font;
    } else if (ctx) {
      ctx.font = `${fontSize}px sans-serif`;
    }

    const paragraphs = raw.split(/\r?\n/);
    let maxLineWidth = 0;
    let totalLines = 0;
    for (const para of paragraphs) {
      const lineWidth = ctx
        ? ctx.measureText(para).width
        : para.length * (fontSize * 0.56);
      const wrapped = Math.max(1, Math.ceil(lineWidth / maxAvailWidth));
      totalLines += wrapped;
      maxLineWidth = Math.max(maxLineWidth, Math.min(lineWidth, maxAvailWidth));
    }

    const width = Math.round(Math.min(maxAvailWidth, Math.max(40, maxLineWidth + 14)));
    const maxHeight = Math.max(22, Math.min(200, (rect.height || 40) - padTop - padBottom + 8));
    const height = Math.round(Math.min(maxHeight, Math.max(22, totalLines * lineHeight + 4)));
    const topOffset = el?.tagName === 'INPUT' && rect.height > height
      ? Math.round((rect.height - height) * 0.5)
      : Math.round(padTop);

    return {
      left: Math.round(rect.left + padLeft - 4),
      top: Math.round(rect.top + topOffset),
      width,
      height
    };
  }

  function getAnchorFromSelection(sel, fallbackEl) {
    if (sel && sel.rangeCount > 0) {
      const range = sel.getRangeAt(0);
      const rect = range.getBoundingClientRect();
      const clientRects = typeof range.getClientRects === 'function' ? Array.from(range.getClientRects()) : [];
      if (rect && (rect.width > 0 || rect.height > 0)) {
        let tightWidth = rect.width;
        if (clientRects.length > 0) {
          tightWidth = clientRects.reduce((maxW, r) => Math.max(maxW, r.width || 0), 0) || rect.width;
        }
        return {
          left: rect.left,
          top: rect.top,
          right: rect.right,
          bottom: rect.bottom,
          width: tightWidth,
          height: rect.height
        };
      }
    }
    if (fallbackEl && typeof fallbackEl.getBoundingClientRect === 'function' && lastPointer.fromKeyboard) {
      const rect = fallbackEl.getBoundingClientRect();
      return {
        left: rect.left,
        top: rect.top,
        right: Math.min(rect.right, rect.left + 120),
        bottom: rect.bottom,
        width: rect.width,
        height: rect.height
      };
    }
    return {
      left: lastPointer.x,
      top: lastPointer.y,
      right: lastPointer.x,
      bottom: lastPointer.y,
      width: 0,
      height: 0
    };
  }

  function getDraftOverlayRect(snapshot) {
    if (!snapshot || !snapshot.isEditable) return null;
    if (snapshot.kind === 'contenteditable') {
      const clientRects = typeof snapshot.range?.getClientRects === 'function'
        ? Array.from(snapshot.range.getClientRects()).filter((r) => r.width > 0 || r.height > 0)
        : [];
      const rootRect = snapshot.rootEl?.getBoundingClientRect?.();
      if (clientRects.length > 0) {
        let minL = Infinity;
        let minT = Infinity;
        let maxR = -Infinity;
        let maxB = -Infinity;
        for (const r of clientRects) {
          minL = Math.min(minL, r.left);
          minT = Math.min(minT, r.top);
          maxR = Math.max(maxR, r.right);
          maxB = Math.max(maxB, r.bottom);
        }
        const availW = rootRect?.width ? Math.max(40, rootRect.width) : 320;
        return {
          left: Math.round(minL - 4),
          top: Math.round(minT - 2),
          width: Math.round(Math.min(availW, Math.max(40, (maxR - minL) + 12))),
          height: Math.round(Math.min(200, Math.max(22, (maxB - minT) + 4)))
        };
      }
      return measureTextFootprint(snapshot.text, snapshot.rootEl);
    }
    if (snapshot.kind === 'input' && snapshot.el?.getBoundingClientRect) {
      return measureTextFootprint(snapshot.rawSlice || snapshot.text, snapshot.el);
    }
    return null;
  }

  function getSelectionSnapshot() {
    const active = document.activeElement;
    if (isSensitiveElement(active)) return null;
    if (isTextInputElement(active) && !VT.ui.isInsideExtensionUI(active)) {
      const start = active.selectionStart;
      const end = active.selectionEnd;
      if (typeof start === 'number' && typeof end === 'number' && end > start) {
        const rawSlice = active.value.slice(start, end);
        const text = rawSlice.trim();
        if (!text) return null;
        return {
          isEditable: true,
          kind: 'input',
          el: active,
          start,
          end,
          rawSlice,
          text,
          originalValue: active.value
        };
      }
    }

    const sel = window.getSelection();
    if (!sel || sel.rangeCount === 0) return null;

    const anchorNode = sel.anchorNode;
    if (anchorNode) {
      const anchorEl = anchorNode.nodeType === 1 ? anchorNode : anchorNode.parentElement;
      if (VT.ui.isInsideExtensionUI(anchorEl) || isSensitiveElement(anchorEl)) return null;
    }

    const rawSlice = sel.toString();
    const text = rawSlice.trim();
    if (!text) return null;

    const ceHost = getContentEditableHost(anchorNode);
    const focusCeHost = getContentEditableHost(sel.focusNode);
    if (ceHost && ceHost === focusCeHost && !VT.ui.isInsideExtensionUI(ceHost)) {
      return {
        isEditable: true,
        kind: 'contenteditable',
        rootEl: ceHost,
        range: sel.getRangeAt(0).cloneRange(),
        rawSlice,
        text,
        originalValue: ceHost.textContent
      };
    }

    return {
      isEditable: false,
      kind: 'readonly',
      rawSlice,
      text
    };
  }

  function getDraftSnapshot() {
    const active = document.activeElement;
    if (isSensitiveElement(active)) return null;
    if (isTextInputElement(active) && !VT.ui.isInsideExtensionUI(active)) {
      const rawSlice = active.value;
      if (!rawSlice.trim()) return null;
      return {
        isEditable: true,
        kind: 'input',
        el: active,
        start: 0,
        end: rawSlice.length,
        rawSlice,
        text: rawSlice.trim(),
        originalValue: active.value
      };
    }

    const rootEl = getContentEditableHost(active);
    if (!rootEl || VT.ui.isInsideExtensionUI(rootEl) || isSensitiveElement(rootEl)) return null;
    const rawSlice = rootEl.textContent || '';
    if (!rawSlice.trim()) return null;
    const range = document.createRange();
    range.selectNodeContents(rootEl);
    return {
      isEditable: true,
      kind: 'contenteditable',
      rootEl,
      range,
      rawSlice,
      text: rawSlice.trim(),
      originalValue: rootEl.textContent
    };
  }

  function isSnapshotUnchanged(snapshot) {
    if (snapshot?.kind === 'input') {
      return Boolean(snapshot.el?.isConnected && snapshot.el.value === snapshot.originalValue);
    }
    if (snapshot?.kind === 'contenteditable') {
      return Boolean(snapshot.rootEl?.isConnected && snapshot.rootEl.textContent === snapshot.originalValue);
    }
    return false;
  }

  function isCurrentRequest(requestId, currentId) {
    return requestId === currentId;
  }

  function isExtensionContextInvalidated(error) {
    return /extension context invalidated/i.test(error?.message || '') || !api?.runtime?.sendMessage;
  }

  function showRequestError(anchor, error) {
    if (isExtensionContextInvalidated(error)) {
      VT.ui.showTooltip(anchor, {
        status: 'error',
        error: 'Extension updated — refresh this tab'
      });
      return;
    }
    const detail = api?.runtime?.lastError?.message || error?.message || String(error || 'Unknown error');
    console.error('[Vibe-Translator] Background messaging failed:', detail);
    VT.ui.showTooltip(anchor, {
      status: 'error',
      error: 'Extension background service unavailable'
    });
  }

  async function sendTranslateMessage(payload) {
    if (!api?.runtime?.sendMessage) {
      throw new Error('Extension context invalidated.');
    }
    return api.runtime.sendMessage({
      action: VT.ACTIONS.TRANSLATE_TEXT,
      ...payload
    });
  }

  async function requestTranslationAndShow(text, anchor, targetLang) {
    if (text.length > MAX_TRANSLATION_CHARS) {
      activeRequestId++;
      VT.ui.hideSelectionButton();
      VT.ui.showTooltip(anchor, { status: 'error', error: TEXT_TOO_LONG_ERROR });
      return;
    }
    if (!allowTranslationRequest(Date.now(), translationThrottle)) return;
    const requestId = ++activeRequestId;
    VT.ui.hideSelectionButton();
    VT.ui.showTooltip(anchor, { status: 'loading', sourceText: text });

    let result;
    try {
      result = await sendTranslateMessage({ text, sourceLang: 'auto', targetLang });
    } catch (error) {
      if (!isCurrentRequest(requestId, activeRequestId)) return;
      showRequestError(anchor, error);
      return;
    }

    if (!isCurrentRequest(requestId, activeRequestId)) return;

    if (!result || !result.ok) {
      VT.ui.showTooltip(anchor, {
        status: 'error',
        error: result?.error || 'Translation unavailable'
      });
      return;
    }

    VT.ui.showTooltip(anchor, {
      status: 'ready',
      translation: result.translation,
      sourceText: text,
      detectedLang: result.detectedLang,
      detectedSourceLang: result.detectedSourceLang,
      targetLang,
      engine: result.engine,
      modelTag: result.modelTag,
      tone: result.tone,
      vibe_note: result.vibe_note
    });
  }

  async function requestTranslationAndReplace(snapshot, anchor, showDraftToast = false) {
    if (!snapshot.isEditable) {
      return requestTranslationAndShow(snapshot.text, anchor, settings.myLang);
    }

    if (snapshot.text.length > MAX_TRANSLATION_CHARS) {
      activeRequestId++;
      VT.ui.showTooltip(anchor, { status: 'error', error: TEXT_TOO_LONG_ERROR });
      return;
    }
    if (!allowTranslationRequest(Date.now(), translationThrottle)) return;
    const requestId = ++activeRequestId;
    inFlightDraftRequestId = requestId;
    VT.ui.setButtonLoading('replace');
    VT.ui.showDraftWaveOverlay?.(getDraftOverlayRect(snapshot), snapshot.text);

    let result;
    try {
      result = await sendTranslateMessage({
        text: snapshot.text,
        sourceLang: 'auto',
        targetLang: settings.replyLang,
        formality: settings.formality,
        direction: 'outgoing'
      });
    } catch (error) {
      if (inFlightDraftRequestId === requestId) inFlightDraftRequestId = null;
      VT.ui.hideDraftWaveOverlay?.(true);
      VT.ui.setButtonLoading(null);
      if (!isCurrentRequest(requestId, activeRequestId)) {
        return;
      }
      VT.ui.hideSelectionButton();
      showRequestError(anchor, error);
      return;
    }

    if (inFlightDraftRequestId === requestId) inFlightDraftRequestId = null;

    if (!isCurrentRequest(requestId, activeRequestId)) {
      VT.ui.hideDraftWaveOverlay?.(true);
      VT.ui.setButtonLoading(null);
      return;
    }

    if (!result || !result.ok) {
      VT.ui.hideDraftWaveOverlay?.(true);
      VT.ui.setButtonLoading(null);
      VT.ui.hideSelectionButton();
      VT.ui.showTooltip(anchor, {
        status: 'error',
        error: result?.error || 'Translation unavailable'
      });
      return;
    }

    if (!isSnapshotUnchanged(snapshot)) {
      VT.ui.hideDraftWaveOverlay?.(true);
      VT.ui.setButtonLoading(null);
      VT.ui.hideSelectionButton();
      return;
    }
    const replaced = replaceEditableSelection(snapshot, result.translation);
    VT.ui.hideDraftWaveOverlay?.(!replaced);
    VT.ui.setButtonLoading(null);
    VT.ui.hideSelectionButton();
    if (replaced && showDraftToast) VT.ui.showToast(anchor, '✓ Draft translated');

    if (!replaced) {
      VT.ui.showTooltip(anchor, {
        status: 'ready',
        translation: result.translation,
        sourceText: snapshot.text,
        detectedLang: result.detectedLang,
        detectedSourceLang: result.detectedSourceLang,
        targetLang: settings.replyLang,
        engine: result.engine,
        modelTag: result.modelTag,
        tone: result.tone,
        vibe_note: result.vibe_note
      });
    }
  }

  function handleSelectionEvent(event, fromKeyboard = false) {
    if (VT.ui.isExtensionUIEvent?.(event)) return;

    if (event && typeof event.clientX === 'number') {
      lastPointer = { x: event.clientX, y: event.clientY, fromKeyboard: false };
    } else if (fromKeyboard) {
      lastPointer = { ...lastPointer, fromKeyboard: true };
    }

    activeRequestId++;
    inFlightDraftRequestId = null;
    if (!settings.enabled) return;
    if (VT.ui.isDragging && VT.ui.isDragging()) return;
    if (VT.ui.isInsideExtensionUI(event?.target)) return;

    setTimeout(() => {
      if (!settings.enabled) return;
      if (VT.ui.isDragging && VT.ui.isDragging()) return;

      const snapshot = getSelectionSnapshot();
      if (!snapshot) {
        VT.ui.hideSelectionButton();
        return;
      }

      const anchor = getAnchorFromSelection(window.getSelection(), snapshot.el || snapshot.rootEl);
      if (snapshot.text.length > MAX_TRANSLATION_CHARS) {
        VT.ui.hideSelectionButton();
        VT.ui.showTooltip(anchor, { status: 'error', error: TEXT_TOO_LONG_ERROR });
        return;
      }
      VT.ui.showSelectionButtons(anchor, {
        isEditable: snapshot.isEditable,
        myLang: settings.myLang,
        replyLang: settings.replyLang,
        onRead: () => requestTranslationAndShow(snapshot.text, anchor, settings.myLang),
        onReplace: () => requestTranslationAndReplace(snapshot, anchor)
      });
    }, 10);
  }

  document.addEventListener('mouseup', (e) => handleSelectionEvent(e, false), true);
  document.addEventListener('keyup', (e) => {
    // Ignore key releases from the active Ctrl/Cmd+Shift+Space draft shortcut so they do not cancel its request.
    if (
      inFlightDraftRequestId !== null
      && (e.key === 'Shift' || e.key === 'Control' || e.key === 'Meta' || e.code === 'Space' || e.key === ' ')
    ) {
      return;
    }
    if (e.shiftKey || e.key === 'Shift' || (e.ctrlKey && e.key.toLowerCase() === 'a')) {
      handleSelectionEvent(e, true);
    }
  }, true);

  document.addEventListener('mousedown', (e) => {
    if (VT.ui.isExtensionUIEvent?.(e)) return;
    activeRequestId++;
    inFlightDraftRequestId = null;
    VT.ui.hideSelectionButton();
    VT.ui.hideDraftWaveOverlay?.(true);
    VT.ui.hideTooltip();
  }, true);

  async function triggerActiveDraftTranslation(source = 'keydown') {
    if (settingsInitialized && !settings.enabled) return false;
    if (source === 'command' && typeof document.hasFocus === 'function' && !document.hasFocus()) {
      return false;
    }
    const now = Date.now();
    if (lastDraftTriggerAt !== null && now - lastDraftTriggerAt < 300) {
      return false;
    }
    const active = document.activeElement;
    if (isSensitiveElement(active)) return false;

    const selSnap = getSelectionSnapshot();
    const snapshot = (selSnap && selSnap.isEditable) ? selSnap : getDraftSnapshot();
    lastDraftTriggerAt = now;

    if (!settingsInitialized && settingsReady) {
      await settingsReady;
    }
    if (!settings.enabled) return false;

    if (!snapshot) {
      if (selSnap && !selSnap.isEditable) {
        lastPointer = { ...lastPointer, fromKeyboard: true };
        const anchor = getAnchorFromSelection(window.getSelection?.(), null);
        await requestTranslationAndShow(selSnap.text, anchor, settings.myLang);
        return true;
      }
      VT.ui.showToast?.(getAnchorFromSelection(null, active), 'Focus a reply box or select text');
      return false;
    }

    lastPointer = { ...lastPointer, fromKeyboard: true };
    const anchor = getAnchorFromSelection(null, snapshot.el || snapshot.rootEl);
    await requestTranslationAndReplace(snapshot, anchor, true);
    return true;
  }

  document.addEventListener('keydown', (e) => {
    const isDraftShortcut = (e.ctrlKey || e.metaKey) && e.shiftKey && (e.code === 'Space' || e.key === ' ');
    if (e.isTrusted && isDraftShortcut && settings.enabled) {
      const active = document.activeElement;
      if (isSensitiveElement(active)) return;
      e.preventDefault();
      e.stopPropagation();
      void triggerActiveDraftTranslation('keydown');
      return;
    }
    if (e.key === 'Escape') {
      activeRequestId++;
      inFlightDraftRequestId = null;
      VT.ui.hideSelectionButton();
      VT.ui.hideDraftWaveOverlay?.(true);
      VT.ui.hideTooltip();
    }
  }, true);

  window.addEventListener('scroll', () => {
    VT.ui.hideSelectionButton();
  }, { passive: true });

  api.runtime.onMessage.addListener((message) => {
    if (message?.action === VT.ACTIONS.TRANSLATE_ACTIVE_DRAFT) {
      void triggerActiveDraftTranslation('command');
      return;
    }
    if (!message || message.action !== VT.ACTIONS.SHOW_SELECTION_TRANSLATION) return;
    activeRequestId++;
    const anchor = getAnchorFromSelection(window.getSelection());
    const res = message.result;
    VT.ui.hideSelectionButton();
    if (!res || !res.ok) {
      VT.ui.showTooltip(anchor, {
        status: 'error',
        error: res?.error || 'Translation unavailable'
      });
      return;
    }
    VT.ui.showTooltip(anchor, {
      status: 'ready',
      translation: res.translation,
      sourceText: message.originalText || '',
      detectedLang: res.detectedLang,
      detectedSourceLang: res.detectedSourceLang,
      targetLang: settings.myLang,
      engine: res.engine,
      modelTag: res.modelTag,
      tone: res.tone,
      vibe_note: res.vibe_note
    });
  });

  let lastHeartbeatActive = false;

  function pingDesktopHeartbeat(urgent = false) {
    if (!api.runtime?.sendMessage) return;
    const focused = typeof document.hasFocus === 'function' ? document.hasFocus() : false;
    const visible = typeof document.visibilityState === 'string' ? document.visibilityState === 'visible' : false;
    const active = Boolean(settings.enabled && focused && visible);
    if (!active && !lastHeartbeatActive) return;
    lastHeartbeatActive = active;
    try {
      const res = api.runtime.sendMessage({
        action: VT.ACTIONS.DESKTOP_HEARTBEAT,
        active,
        enabled: Boolean(settings.enabled),
        urgent
      });
      if (res && typeof res.catch === 'function') res.catch(() => {});
    } catch {
      // Extension context may be invalidated after an extension update.
    }
  }

  function syncHeartbeatLoop() {
    if (heartbeatTimerId !== null && typeof clearInterval === 'function') {
      clearInterval(heartbeatTimerId);
      heartbeatTimerId = null;
    }
    const visible = typeof document.visibilityState === 'string' ? document.visibilityState === 'visible' : false;
    const focused = typeof document.hasFocus === 'function' ? document.hasFocus() : false;
    if (!settings.enabled || !visible || !focused) return;
    if (typeof setInterval === 'function') {
      heartbeatTimerId = setInterval(() => pingDesktopHeartbeat(false), 3500);
    }
  }

  if (typeof window.addEventListener === 'function') {
    window.addEventListener('focus', () => {
      pingDesktopHeartbeat(true);
      syncHeartbeatLoop();
    }, { passive: true });
    window.addEventListener('blur', () => {
      syncHeartbeatLoop();
    }, { passive: true });
  }
  if (typeof document.addEventListener === 'function') {
    document.addEventListener('visibilitychange', () => {
      pingDesktopHeartbeat(true);
      syncHeartbeatLoop();
    }, { passive: true });
  }

  settingsReady = initSettings();
  if (settingsReady && typeof settingsReady.then === 'function') {
    settingsReady.then(() => {
      pingDesktopHeartbeat(true);
      syncHeartbeatLoop();
    }).catch(() => {});
  }
})(globalThis);
