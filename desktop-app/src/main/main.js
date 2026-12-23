'use strict';

const path = require('node:path');
const {
  app,
  BrowserWindow,
  Tray,
  Menu,
  nativeImage,
  globalShortcut,
  clipboard,
  screen,
  ipcMain
} = require('electron');

const { createSettingsStore } = require('./settings-store');
const { createTranslator } = require('./translator');
const { createCoordinator } = require('./coordinator');
const { createBridgeServer } = require('./bridge-server');
const { createWinHelper } = require('./win-helper');
const { captureSelectedOrAllText, runReplyDraftFlow } = require('./clipboard-flow');
const { createBadgeController, isTerminalProcess } = require('./badge-controller');

const REPLY_HOTKEY = 'CommandOrControl+Shift+Space';
const TRANSLATE_HOTKEY = 'CommandOrControl+Shift+T';
const OCR_HOTKEY = 'CommandOrControl+Shift+O';

const gotLock = app.requestSingleInstanceLock();
if (!gotLock) {
  app.quit();
} else {
  let settingsStore;
  let translator;
  let coordinator;
  let bridgeServer;
  let winHelper;
  let badgeController;
  let tray = null;
  let settingsWin = null;
  let overlayWin = null;
  let selectionBadgeWin = null;
  let replyBadgeWin = null;
  let pillWin = null;
  let ocrWin = null;
  let isQuitting = false;
  let pillHideTimer = null;
  let ttlTimer = null;
  let busy = false;
  let selectionProbing = false;
  let escapeRegistered = false;
  let activeOcrDisplay = null;
  let bridgeStatus = { ok: false, port: 47821 };
  let lastOverlayAnchor = { x: 200, y: 200 };

  const assetsDir = path.resolve(__dirname, '..', '..', 'assets');
  const rendererDir = path.resolve(__dirname, '..', 'renderer');
  const preloadPath = path.join(__dirname, 'preload.js');

  function loadTrayIcon(mode) {
    const file = mode === 'paused'
      ? 'tray-paused.png'
      : mode === 'yielding'
        ? 'tray-yielding.png'
        : 'tray.png';
    const img = nativeImage.createFromPath(path.join(assetsDir, file));
    return img.resize({ width: 16, height: 16, quality: 'best' });
  }

  function applyStartupSetting(enabled) {
    if (!app.isPackaged || process.platform !== 'win32') {
      return { applied: false, reason: 'dev-mode-guarded', openAtLogin: Boolean(enabled) };
    }
    try {
      app.setLoginItemSettings({ openAtLogin: Boolean(enabled), args: ['--hidden'] });
      return { applied: true, openAtLogin: Boolean(enabled) };
    } catch (err) {
      return { applied: false, reason: err?.message || 'failed', openAtLogin: Boolean(enabled) };
    }
  }

  function getTrayTooltip(decision) {
    if (decision.mode === 'paused') return 'Vibe-Translator (Paused)';
    if (decision.mode === 'yielding') return 'Vibe-Translator (Browser Extension Handling Active Tab)';
    return 'Vibe-Translator (Active)';
  }

  function updateTrayAndBroadcast(decision) {
    if (tray) {
      tray.setImage(loadTrayIcon(decision.mode));
      tray.setToolTip(getTrayTooltip(decision));
      const statusText = decision.mode === 'paused'
        ? 'Status: Paused'
        : decision.mode === 'yielding'
          ? 'Status: Yielding to Browser Extension'
          : 'Status: Active';
      const settings = settingsStore.getSettings();
      const contextMenu = Menu.buildFromTemplate([
        { label: statusText, enabled: false },
        { type: 'separator' },
        { label: 'Open Vibe-Translator', click: () => showSettingsWindow() },
        {
          label: settings.enabled ? 'Pause Translation' : 'Resume Translation',
          click: () => toggleEnabled()
        },
        {
          label: 'Start with Windows',
          type: 'checkbox',
          checked: Boolean(settings.startWithWindows),
          click: (menuItem) => toggleStartWithWindows(menuItem.checked)
        },
        { type: 'separator' },
        { label: 'Quit Vibe-Translator', click: () => quitApp() }
      ]);
      tray.setContextMenu(contextMenu);
    }

    if (badgeController && (!decision.enabled || decision.mode === 'yielding')) {
      badgeController.hideAll();
    }

    if (settingsWin && !settingsWin.isDestroyed()) {
      settingsWin.webContents.send('vt:state-changed', buildRendererState(decision));
    }
  }

  function buildRendererState(decision = coordinator.getState()) {
    return {
      settings: settingsStore.getSettings(),
      coordinator: decision,
      languages: translator.languages,
      isPackaged: app.isPackaged,
      bridge: bridgeStatus,
      hotkeys: {
        translate: 'Ctrl+Shift+T',
        reply: 'Ctrl+Shift+Space',
        ocr: 'Ctrl+Shift+O'
      }
    };
  }

  function syncEscapeShortcut() {
    const needsEscape = Boolean(
      (overlayWin && !overlayWin.isDestroyed() && overlayWin.isVisible()) ||
      (selectionBadgeWin && !selectionBadgeWin.isDestroyed() && selectionBadgeWin.isVisible())
    );
    if (needsEscape && !escapeRegistered) {
      try {
        escapeRegistered = globalShortcut.register('Escape', () => {
          hideOverlay();
          badgeController?.hideSelectionBadge();
        });
      } catch {
        escapeRegistered = false;
      }
    } else if (!needsEscape && escapeRegistered) {
      try {
        globalShortcut.unregister('Escape');
      } catch {}
      escapeRegistered = false;
    }
  }

  function createSettingsWindow() {
    settingsWin = new BrowserWindow({
      width: 416,
      height: 672,
      minWidth: 380,
      minHeight: 540,
      frame: false,
      titleBarStyle: 'hidden',
      show: false,
      backgroundColor: '#09090B',
      icon: path.join(assetsDir, 'icon.ico'),
      webPreferences: {
        preload: preloadPath,
        contextIsolation: true,
        nodeIntegration: false,
        sandbox: true
      }
    });

    settingsWin.loadFile(path.join(rendererDir, 'settings.html'));
    settingsWin.once('ready-to-show', () => {
      if (!process.argv.includes('--hidden')) {
        settingsWin.show();
      }
    });

    settingsWin.on('close', (event) => {
      if (!isQuitting) {
        event.preventDefault();
        settingsWin.hide();
      }
    });

    settingsWin.on('closed', () => {
      settingsWin = null;
    });
  }

  function showSettingsWindow() {
    if (!settingsWin || settingsWin.isDestroyed()) {
      createSettingsWindow();
      settingsWin.once('ready-to-show', () => settingsWin.show());
      return;
    }
    if (settingsWin.isMinimized()) settingsWin.restore();
    settingsWin.show();
    settingsWin.focus();
  }

  function toggleSettingsWindow() {
    if (!settingsWin || settingsWin.isDestroyed()) {
      showSettingsWindow();
      return;
    }
    if (settingsWin.isVisible() && settingsWin.isFocused()) {
      settingsWin.hide();
    } else {
      showSettingsWindow();
    }
  }

  function clampWindowBounds(x, y, width, height, margin = 8) {
    const display = screen.getDisplayNearestPoint({ x: Math.round(x), y: Math.round(y) });
    const area = display.workArea;
    const clampedX = Math.max(area.x + margin, Math.min(x, area.x + area.width - width - margin));
    const clampedY = Math.max(area.y + margin, Math.min(y, area.y + area.height - height - margin));
    return { x: Math.round(clampedX), y: Math.round(clampedY), width: Math.round(width), height: Math.round(height) };
  }

  function ensureBadgeWindow(kind) {
    const isReply = kind === 'reply';
    let win = isReply ? replyBadgeWin : selectionBadgeWin;
    if (win && !win.isDestroyed()) return win;

    // focusable: false (WS_EX_NOACTIVATE) ensures clicking the V icon never steals focus from WhatsApp/Discord.
    win = new BrowserWindow({
      width: 54,
      height: 44,
      frame: false,
      transparent: true,
      alwaysOnTop: true,
      skipTaskbar: true,
      focusable: false,
      resizable: false,
      hasShadow: false,
      show: false,
      backgroundColor: '#00000000',
      webPreferences: {
        preload: preloadPath,
        contextIsolation: true,
        nodeIntegration: false,
        sandbox: true
      }
    });
    win.setAlwaysOnTop(true, 'floating');
    win.loadFile(path.join(rendererDir, 'badge.html'));
    win.on('closed', () => {
      if (isReply) replyBadgeWin = null;
      else selectionBadgeWin = null;
      syncEscapeShortcut();
    });
    if (isReply) replyBadgeWin = win;
    else selectionBadgeWin = win;
    return win;
  }

  function renderBadgeWindows(badgeState) {
    const settings = settingsStore.getSettings();
    // Selection V ↓ badge
    if (badgeState.selection.visible) {
      const win = ensureBadgeWindow('selection');
      const dipPt = screen.screenToDipPoint({ x: badgeState.selection.x, y: badgeState.selection.y });
      const bounds = clampWindowBounds(dipPt.x + 10, dipPt.y + 10, 54, 44);
      win.setBounds(bounds);
      const send = () => {
        if (!win.isDestroyed()) {
          win.webContents.send('vt:badge-data', {
            role: 'read',
            loading: false,
            label: `Translate → ${translator.getLanguageName(settings.myLang)}`
          });
          win.showInactive();
          syncEscapeShortcut();
        }
      };
      if (win.webContents.isLoading()) win.webContents.once('did-finish-load', send);
      else send();
    } else if (selectionBadgeWin && !selectionBadgeWin.isDestroyed() && selectionBadgeWin.isVisible()) {
      selectionBadgeWin.hide();
      syncEscapeShortcut();
    }

    // Reply V ↗ badge anchored inside focused editable box
    if (badgeState.reply.visible && badgeState.reply.anchor) {
      const win = ensureBadgeWindow('reply');
      const a = badgeState.reply.anchor;
      const bounds = clampWindowBounds(a.x - 6, a.y - 6, 54, 44, 4);
      win.setBounds(bounds);
      const send = () => {
        if (!win.isDestroyed()) {
          win.webContents.send('vt:badge-data', {
            role: 'replace',
            loading: false,
            label: `Reply → ${translator.getLanguageName(settings.replyLang)}`
          });
          win.showInactive();
        }
      };
      if (win.webContents.isLoading()) win.webContents.once('did-finish-load', send);
      else send();
    } else if (replyBadgeWin && !replyBadgeWin.isDestroyed() && replyBadgeWin.isVisible()) {
      replyBadgeWin.hide();
    }
  }

  function ensureOverlayWindow() {
    if (overlayWin && !overlayWin.isDestroyed()) return overlayWin;
    // focusable: false keeps WhatsApp/Discord focused while card is open and buttons remain clickable.
    overlayWin = new BrowserWindow({
      width: 376,
      height: 170,
      frame: false,
      transparent: true,
      alwaysOnTop: true,
      skipTaskbar: true,
      focusable: false,
      resizable: false,
      hasShadow: false,
      show: false,
      backgroundColor: '#00000000',
      webPreferences: {
        preload: preloadPath,
        contextIsolation: true,
        nodeIntegration: false,
        sandbox: true
      }
    });
    overlayWin.setAlwaysOnTop(true, 'floating');
    overlayWin.loadFile(path.join(rendererDir, 'overlay.html'));
    overlayWin.on('closed', () => {
      overlayWin = null;
      syncEscapeShortcut();
    });
    return overlayWin;
  }

  function hideOverlay() {
    if (overlayWin && !overlayWin.isDestroyed() && overlayWin.isVisible()) {
      overlayWin.hide();
    }
    syncEscapeShortcut();
  }

  function showOverlayAt(dipAnchor, data) {
    const win = ensureOverlayWindow();
    lastOverlayAnchor = dipAnchor || screen.getCursorScreenPoint();
    const bounds = clampWindowBounds(lastOverlayAnchor.x + 10, lastOverlayAnchor.y + 14, 376, 172);
    win.setBounds(bounds);
    const send = () => {
      if (!win.isDestroyed()) {
        win.webContents.send('vt:overlay-data', data);
        if (!win.isVisible()) {
          win.showInactive();
        }
        syncEscapeShortcut();
      }
    };
    if (win.webContents.isLoading()) {
      win.webContents.once('did-finish-load', send);
    } else {
      send();
    }
  }

  function ensurePillWindow() {
    if (pillWin && !pillWin.isDestroyed()) return pillWin;
    pillWin = new BrowserWindow({
      width: 260,
      height: 52,
      frame: false,
      transparent: true,
      alwaysOnTop: true,
      skipTaskbar: true,
      focusable: false,
      resizable: false,
      hasShadow: false,
      show: false,
      backgroundColor: '#00000000',
      webPreferences: {
        preload: preloadPath,
        contextIsolation: true,
        nodeIntegration: false,
        sandbox: true
      }
    });
    pillWin.setIgnoreMouseEvents(true);
    pillWin.setAlwaysOnTop(true, 'screen-saver');
    pillWin.loadFile(path.join(rendererDir, 'pill.html'));
    pillWin.on('closed', () => {
      pillWin = null;
    });
    return pillWin;
  }

  function showPill(payload, autoHideMs = 0) {
    if (pillHideTimer) {
      clearTimeout(pillHideTimer);
      pillHideTimer = null;
    }
    const win = ensurePillWindow();
    const cursor = screen.getCursorScreenPoint();
    const bounds = clampWindowBounds(cursor.x + 12, cursor.y - 48, 260, 52);
    win.setBounds(bounds);
    const send = () => {
      if (!win.isDestroyed()) {
        win.webContents.send('vt:pill-data', payload);
        win.showInactive();
      }
    };
    if (win.webContents.isLoading()) {
      win.webContents.once('did-finish-load', send);
    } else {
      send();
    }
    if (autoHideMs > 0) {
      pillHideTimer = setTimeout(() => {
        if (pillWin && !pillWin.isDestroyed()) pillWin.hide();
        pillHideTimer = null;
      }, autoHideMs);
    }
  }

  function pointInsideWindow(win, dipPt) {
    if (!win || win.isDestroyed() || !win.isVisible()) return false;
    const b = win.getBounds();
    return dipPt.x >= b.x && dipPt.x <= b.x + b.width && dipPt.y >= b.y && dipPt.y <= b.y + b.height;
  }

  function openOcrSelector() {
    if (ocrWin && !ocrWin.isDestroyed()) {
      ocrWin.close();
      ocrWin = null;
      return;
    }
    const cursor = screen.getCursorScreenPoint();
    const display = screen.getDisplayNearestPoint(cursor);
    activeOcrDisplay = display;
    const { x, y, width, height } = display.bounds;

    ocrWin = new BrowserWindow({
      x,
      y,
      width,
      height,
      frame: false,
      transparent: true,
      alwaysOnTop: true,
      skipTaskbar: true,
      resizable: false,
      movable: false,
      fullscreenable: false,
      hasShadow: false,
      show: false,
      backgroundColor: '#00000000',
      webPreferences: {
        preload: preloadPath,
        contextIsolation: true,
        nodeIntegration: false,
        sandbox: true
      }
    });
    ocrWin.setAlwaysOnTop(true, 'screen-saver');
    ocrWin.loadFile(path.join(rendererDir, 'ocr-select.html'));
    ocrWin.once('ready-to-show', () => {
      if (!ocrWin || ocrWin.isDestroyed()) return;
      ocrWin.webContents.send('vt:ocr-init', { width, height });
      ocrWin.show();
      ocrWin.focus();
    });
    ocrWin.on('closed', () => {
      ocrWin = null;
    });
  }

  async function translateIntoFloatingCard(text, anchorDip) {
    const settings = settingsStore.getSettings();
    const targetLang = settings.myLang;
    showOverlayAt(anchorDip, {
      status: 'loading',
      sourceText: text,
      targetLangLabel: translator.getLanguageName(targetLang)
    });
    const res = await translator.translateText({
      text,
      sourceLang: 'auto',
      targetLang,
      direction: 'incoming'
    });
    if (!res || !res.ok) {
      showOverlayAt(anchorDip, {
        status: 'error',
        error: res?.error || 'Translation unavailable'
      });
      return;
    }
    showOverlayAt(anchorDip, {
      status: 'ready',
      translation: res.translation,
      sourceLangLabel: res.sourceLangLabel,
      targetLangLabel: res.targetLangLabel,
      engine: res.engine,
      modelTag: res.modelTag,
      tone: res.tone,
      vibeNote: res.vibeNote || res.vibe_note || ''
    });
  }

  async function handleInstantTranslate(prefilledText = '', anchorDip = null) {
    const decision = coordinator.getState();
    if (!decision.enabled || decision.mode === 'yielding' || busy) return;
    busy = true;
    const anchor = anchorDip || screen.getCursorScreenPoint();
    try {
      let text = typeof prefilledText === 'string' ? prefilledText.trim() : '';
      if (!text) {
        const focusRes = await winHelper.getFocusInfo().catch(() => null);
        const focus = focusRes?.focus || {};
        if (focus.isPassword) return;
        const captured = await captureSelectedOrAllText({
          clipboard,
          copy: () => winHelper.copy(focus.hwnd || 0),
          uiaSelectedText: focus.selectedText || '',
          allowSelectAll: false
        });
        text = captured.ok ? captured.text.trim() : '';
      }
      if (!text) {
        showPill({ phase: 'warn', text: 'No text to translate' }, 1800);
        return;
      }
      badgeController?.hideSelectionBadge();
      await translateIntoFloatingCard(text, anchor);
    } catch (err) {
      showOverlayAt(anchor, {
        status: 'error',
        error: err?.message || 'Could not capture selected text'
      });
    } finally {
      busy = false;
    }
  }

  async function handleReplyDraft(forcedHwnd = 0) {
    const decision = coordinator.getState();
    if (!decision.enabled || decision.mode === 'yielding' || busy) return;
    busy = true;
    const anchor = screen.getCursorScreenPoint();
    try {
      const focusRes = await winHelper.getFocusInfo().catch(() => null);
      const focus = focusRes?.focus || {};
      if (focus.isPassword) return;

      const targetHwnd = forcedHwnd || focus.hwnd || 0;
      const isEditable = forcedHwnd ? true : Boolean(focus.isEditable);
      const settings = settingsStore.getSettings();
      const targetLangName = translator.getLanguageName(settings.replyLang);

      const outcome = await runReplyDraftFlow({
        clipboard,
        isEditable,
        uiaSelectedText: focus.selectedText || '',
        targetLangName,
        copy: () => winHelper.copy(targetHwnd),
        selectAllCopy: () => winHelper.selectAllCopy(targetHwnd),
        paste: () => winHelper.paste(targetHwnd),
        translate: (text) => translator.translateText({
          text,
          sourceLang: 'auto',
          targetLang: settings.replyLang,
          formality: settings.formality,
          direction: 'outgoing'
        }),
        onStatus: ({ phase, text }) => {
          showPill({ phase, text }, phase === 'done' ? 1600 : 0);
        }
      });

      if (outcome.mode === 'readonly_fallback' && outcome.text) {
        await translateIntoFloatingCard(outcome.text, anchor);
        return;
      }
      if (!outcome.ok) {
        showPill({ phase: 'warn', text: outcome.error || 'No text to translate' }, 2000);
      }
    } finally {
      busy = false;
    }
  }

  async function handleSelectionGesture(snap) {
    const decision = coordinator.getState();
    if (!decision.enabled || decision.mode === 'yielding' || busy || selectionProbing) return;
    const dipPt = screen.screenToDipPoint({ x: snap.mouse?.x || 0, y: snap.mouse?.y || 0 });
    if (
      pointInsideWindow(overlayWin, dipPt) ||
      pointInsideWindow(selectionBadgeWin, dipPt) ||
      pointInsideWindow(replyBadgeWin, dipPt) ||
      pointInsideWindow(settingsWin, dipPt)
    ) {
      return;
    }

    selectionProbing = true;
    try {
      let selected = typeof snap.selectedText === 'string' ? snap.selectedText.trim() : '';
      if (!selected && !isTerminalProcess(snap.process) && ((snap.mouse?.drag || 0) >= 8 || (snap.mouse?.clicks || 0) >= 2)) {
        const cap = await captureSelectedOrAllText({
          clipboard,
          copy: () => winHelper.copy(snap.hwnd || 0),
          allowSelectAll: false,
          waitMs: 110
        });
        selected = cap.ok ? cap.text.trim() : '';
      }
      if (selected) {
        badgeController.showSelectionBadge({
          text: selected,
          hwnd: snap.hwnd || 0,
          isEditable: Boolean(snap.isEditable),
          x: snap.mouse?.x || 0,
          y: snap.mouse?.y || 0
        });
      } else {
        badgeController.hideSelectionBadge();
      }
    } catch {
      badgeController?.hideSelectionBadge();
    } finally {
      selectionProbing = false;
    }
  }

  async function handleOcrRegion(rect) {
    const display = activeOcrDisplay || screen.getPrimaryDisplay();
    if (ocrWin && !ocrWin.isDestroyed()) {
      ocrWin.close();
      ocrWin = null;
    }
    if (!rect || rect.width < 8 || rect.height < 8) return;
    await new Promise((r) => setTimeout(r, 90));

    const sf = display.scaleFactor || 1;
    const physRect = {
      x: Math.round((display.bounds.x + rect.x) * sf),
      y: Math.round((display.bounds.y + rect.y) * sf),
      w: Math.round(rect.width * sf),
      h: Math.round(rect.height * sf)
    };
    const anchor = {
      x: Math.round(display.bounds.x + rect.x + rect.width * 0.5),
      y: Math.round(display.bounds.y + rect.y + rect.height)
    };

    const settings = settingsStore.getSettings();
    showOverlayAt(anchor, {
      status: 'loading',
      sourceText: 'Reading screen text…',
      targetLangLabel: translator.getLanguageName(settings.myLang)
    });

    try {
      const ocrRes = await winHelper.ocr(physRect);
      if (!ocrRes || !ocrRes.ok) {
        showOverlayAt(anchor, {
          status: 'error',
          error: ocrRes?.message || 'Windows OCR failed on this region.'
        });
        return;
      }
      const extracted = String(ocrRes.text || '').trim();
      if (!extracted) {
        showOverlayAt(anchor, {
          status: 'error',
          error: 'No readable text found in selected region.'
        });
        return;
      }
      await translateIntoFloatingCard(extracted, anchor);
    } catch (err) {
      showOverlayAt(anchor, {
        status: 'error',
        error: err?.message || 'OCR capture failed'
      });
    }
  }

  function registerCoreHotkeys() {
    globalShortcut.register(TRANSLATE_HOTKEY, () => void handleInstantTranslate());
    globalShortcut.register(OCR_HOTKEY, () => {
      const decision = coordinator.getState();
      if (!decision.enabled || decision.mode === 'yielding') return;
      openOcrSelector();
    });
  }

  function toggleEnabled() {
    const next = !settingsStore.getSettings().enabled;
    settingsStore.saveSettings({ enabled: next });
    coordinator.setEnabled(next);
  }

  function toggleStartWithWindows(checked) {
    const next = Boolean(checked);
    settingsStore.saveSettings({ startWithWindows: next });
    applyStartupSetting(next);
    updateTrayAndBroadcast(coordinator.getState());
  }

  function setupIpc() {
    ipcMain.handle('vt:get-state', () => buildRendererState());
    ipcMain.handle('vt:save-settings', (_e, patch) => {
      const safePatch = patch && typeof patch === 'object' ? patch : {};
      const next = settingsStore.saveSettings(safePatch);
      if ('enabled' in safePatch) coordinator.setEnabled(next.enabled);
      if ('browserMode' in safePatch) coordinator.setBrowserMode(next.browserMode);
      if ('startWithWindows' in safePatch) applyStartupSetting(next.startWithWindows);
      const decision = coordinator.evaluate(true);
      updateTrayAndBroadcast(decision);
      return buildRendererState(decision);
    });
    ipcMain.handle('vt:get-ai-keys', () => ({ ok: true, keys: settingsStore.getMaskedAiKeys() }));
    ipcMain.handle('vt:add-ai-key', async (_e, payload) => {
      try {
        const key = await translator.addAiKey(payload);
        return { ok: true, key };
      } catch (err) {
        return { ok: false, error: translator.sanitizeErrorMessage(err, [payload?.apiKey]) };
      }
    });
    ipcMain.handle('vt:set-ai-key-model', (_e, payload) => {
      try {
        return translator.setAiKeyModel(payload?.id, payload?.model);
      } catch (err) {
        return { ok: false, error: translator.sanitizeErrorMessage(err) };
      }
    });
    ipcMain.handle('vt:delete-ai-key', (_e, id) => {
      try {
        return translator.deleteAiKey(id);
      } catch (err) {
        return { ok: false, error: translator.sanitizeErrorMessage(err) };
      }
    });
    ipcMain.handle('vt:check-ai-key-health', async (_e, id) => {
      try {
        return await translator.checkAiKeyHealth(id);
      } catch (err) {
        return { ok: false, error: translator.sanitizeErrorMessage(err) };
      }
    });

    ipcMain.on('vt:badge-click', (_e, role) => {
      const state = badgeController.getState();
      if (role === 'replace') {
        const hwnd = state.reply.hwnd || 0;
        void handleReplyDraft(hwnd);
        return;
      }
      if (state.selection.visible && state.selection.text) {
        const dipPt = screen.screenToDipPoint({ x: state.selection.x, y: state.selection.y });
        void handleInstantTranslate(state.selection.text, dipPt);
      }
    });

    ipcMain.on('vt:win-minimize', () => {
      if (settingsWin && !settingsWin.isDestroyed()) settingsWin.minimize();
    });
    ipcMain.on('vt:win-hide', () => {
      if (settingsWin && !settingsWin.isDestroyed()) settingsWin.hide();
    });

    ipcMain.on('vt:overlay-close', () => hideOverlay());
    ipcMain.handle('vt:overlay-copy', (_e, text) => {
      if (typeof text === 'string') clipboard.writeText(text);
      return { ok: true };
    });
    ipcMain.on('vt:overlay-resize', (_e, rawHeight) => {
      if (!overlayWin || overlayWin.isDestroyed()) return;
      const h = Math.max(120, Math.min(480, Math.round(Number(rawHeight) || 170)));
      const [x, y] = overlayWin.getPosition();
      const [w] = overlayWin.getSize();
      overlayWin.setBounds(clampWindowBounds(x, y, w, h));
    });
    ipcMain.on('vt:overlay-move', (_e, delta) => {
      if (!overlayWin || overlayWin.isDestroyed() || !delta) return;
      const [x, y] = overlayWin.getPosition();
      const [w, h] = overlayWin.getSize();
      overlayWin.setBounds(clampWindowBounds(x + (Number(delta.dx) || 0), y + (Number(delta.dy) || 0), w, h));
    });

    ipcMain.on('vt:ocr-region', (_e, rect) => void handleOcrRegion(rect));
    ipcMain.on('vt:ocr-cancel', () => {
      if (ocrWin && !ocrWin.isDestroyed()) {
        ocrWin.close();
        ocrWin = null;
      }
    });
  }

  async function quitApp() {
    if (isQuitting) return;
    isQuitting = true;
    if (ttlTimer) {
      clearInterval(ttlTimer);
      ttlTimer = null;
    }
    if (pillHideTimer) {
      clearTimeout(pillHideTimer);
      pillHideTimer = null;
    }
    coordinator?.dispose();
    globalShortcut.unregisterAll();
    await Promise.allSettled([
      bridgeServer?.stop(),
      winHelper?.stop()
    ]);
    tray?.destroy();
    tray = null;
    app.quit();
  }

  app.on('second-instance', () => showSettingsWindow());
  app.on('window-all-closed', (e) => {
    if (!isQuitting) e.preventDefault?.();
  });
  app.on('before-quit', () => {
    isQuitting = true;
    coordinator?.dispose();
    globalShortcut.unregisterAll();
    void bridgeServer?.stop();
    void winHelper?.stop();
  });

  app.whenReady().then(async () => {
    app.setAppUserModelId('com.vibetranslator.desktop');

    settingsStore = createSettingsStore({
      filePath: path.join(app.getPath('userData'), 'vibe-translator-settings.json'),
      safeStorage: require('electron').safeStorage
    });
    const settings = settingsStore.load();

    if (!settings.firstRunComplete) {
      settingsStore.saveSettings({ firstRunComplete: true, startWithWindows: true });
      applyStartupSetting(true);
    } else if (settings.startWithWindows) {
      applyStartupSetting(true);
    }

    translator = await createTranslator({ settingsStore });

    badgeController = createBadgeController({
      onChange: (badgeState) => renderBadgeWindows(badgeState)
    });

    coordinator = createCoordinator({
      hotkey: REPLY_HOTKEY,
      registerHotkey: (accel) => {
        try {
          if (globalShortcut.isRegistered(accel)) return true;
          return globalShortcut.register(accel, () => void handleReplyDraft());
        } catch {
          return false;
        }
      },
      unregisterHotkey: (accel) => {
        try {
          if (globalShortcut.isRegistered(accel)) globalShortcut.unregister(accel);
        } catch {}
      },
      onStateChange: (decision) => updateTrayAndBroadcast(decision)
    });

    coordinator.setEnabled(settings.enabled);
    coordinator.setBrowserMode(settings.browserMode);

    tray = new Tray(loadTrayIcon(coordinator.getState().mode));
    tray.on('click', () => toggleSettingsWindow());
    tray.on('double-click', () => showSettingsWindow());

    bridgeServer = createBridgeServer({
      onHeartbeat: (hb) => coordinator.recordHeartbeat(hb)
    });
    bridgeStatus = await bridgeServer.start();

    winHelper = createWinHelper({
      hostPid: process.pid,
      onForeground: ({ processName, title }) => {
        const lower = String(processName || '').toLowerCase();
        if (lower === 'vibe-translator.exe' || lower === 'electron.exe') return;
        badgeController.hideSelectionBadge();
        coordinator.setForegroundWindow({ processName, title });
      },
      onFocusChange: (snap) => {
        const decision = coordinator.getState();
        const desktopActive = Boolean(decision.enabled && decision.mode !== 'yielding');
        const physRect = snap?.rect && snap.rect.w > 20 && snap.rect.h > 12
          ? screen.screenToDipRect(null, { x: snap.rect.x, y: snap.rect.y, width: snap.rect.w, height: snap.rect.h })
          : null;
        const dipRect = physRect ? { x: physRect.x, y: physRect.y, w: physRect.width, h: physRect.height } : null;
        badgeController.updateFocus({
          hwnd: snap?.hwnd || 0,
          processName: snap?.process || '',
          isEditable: Boolean(snap?.isEditable),
          isPassword: Boolean(snap?.isPassword),
          rect: dipRect,
          desktopActive
        });
      },
      onSelectionGesture: (snap) => void handleSelectionGesture(snap),
      onMouseDown: (pt) => {
        const dipPt = screen.screenToDipPoint({ x: pt.x || 0, y: pt.y || 0 });
        if (!pointInsideWindow(selectionBadgeWin, dipPt)) {
          badgeController.hideSelectionBadge();
        }
        if (overlayWin && !overlayWin.isDestroyed() && overlayWin.isVisible() && !pointInsideWindow(overlayWin, dipPt)) {
          hideOverlay();
        }
      },
      onDismiss: () => {
        badgeController.hideSelectionBadge();
        hideOverlay();
      }
    });
    winHelper.start();

    registerCoreHotkeys();
    setupIpc();
    createSettingsWindow();
    updateTrayAndBroadcast(coordinator.evaluate(true));

    ttlTimer = setInterval(() => {
      const state = coordinator.getState();
      if (state.inBrowser && state.mode === 'yielding') {
        coordinator.evaluate();
      }
    }, 3000);
    if (typeof ttlTimer.unref === 'function') ttlTimer.unref();
  });
}
