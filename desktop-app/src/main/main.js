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
  let tray = null;
  let settingsWin = null;
  let overlayWin = null;
  let pillWin = null;
  let ocrWin = null;
  let isQuitting = false;
  let pillHideTimer = null;
  let ttlTimer = null;
  let busy = false;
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
    // Only register login item for packaged executables to avoid broken dev paths.
    if (!app.isPackaged || process.platform !== 'win32') {
      return { applied: false, reason: 'dev-mode-guarded', openAtLogin: Boolean(enabled) };
    }
    try {
      app.setLoginItemSettings({
        openAtLogin: Boolean(enabled),
        args: ['--hidden']
      });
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

  function createSettingsWindow() {
    settingsWin = new BrowserWindow({
      width: 440,
      height: 680,
      minWidth: 400,
      minHeight: 560,
      frame: false,
      titleBarStyle: 'hidden',
      show: false,
      backgroundColor: '#0D0F14',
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

    // Strict requirement: clicking X hides to System Tray instead of quitting.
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

  function clampWindowBounds(x, y, width, height) {
    const display = screen.getDisplayNearestPoint({ x, y });
    const area = display.workArea;
    const margin = 12;
    const clampedX = Math.max(area.x + margin, Math.min(x, area.x + area.width - width - margin));
    const clampedY = Math.max(area.y + margin, Math.min(y, area.y + area.height - height - margin));
    return { x: Math.round(clampedX), y: Math.round(clampedY), width, height };
  }

  function ensureOverlayWindow() {
    if (overlayWin && !overlayWin.isDestroyed()) return overlayWin;
    overlayWin = new BrowserWindow({
      width: 380,
      height: 170,
      frame: false,
      transparent: true,
      alwaysOnTop: true,
      skipTaskbar: true,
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
    overlayWin.on('blur', () => {
      if (overlayWin && !overlayWin.isDestroyed() && overlayWin.isVisible()) {
        overlayWin.hide();
      }
    });
    overlayWin.on('closed', () => {
      overlayWin = null;
    });
    return overlayWin;
  }

  function showOverlayAt(anchor, data) {
    const win = ensureOverlayWindow();
    lastOverlayAnchor = anchor || screen.getCursorScreenPoint();
    const bounds = clampWindowBounds(lastOverlayAnchor.x + 12, lastOverlayAnchor.y + 16, 380, 172);
    win.setBounds(bounds);
    const send = () => {
      if (!win.isDestroyed()) {
        win.webContents.send('vt:overlay-data', data);
        if (!win.isVisible()) {
          win.show();
          win.focus();
        }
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
      width: 240,
      height: 56,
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
    const bounds = clampWindowBounds(cursor.x + 14, cursor.y - 54, 240, 56);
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

  async function handleInstantTranslate() {
    const decision = coordinator.getState();
    if (!decision.enabled || decision.mode === 'yielding' || busy) return;
    busy = true;
    const anchor = screen.getCursorScreenPoint();
    try {
      const captured = await captureSelectedOrAllText({
        clipboard,
        copy: () => winHelper.copy(),
        allowSelectAll: false
      });
      if (!captured.ok || !captured.text.trim()) {
        showPill({ phase: 'warn', text: 'Select text first' }, 1800);
        return;
      }
      const settings = settingsStore.getSettings();
      const targetLang = settings.myLang;
      showOverlayAt(anchor, {
        status: 'loading',
        sourceText: captured.text.trim(),
        targetLangLabel: translator.getLanguageName(targetLang)
      });
      const res = await translator.translateText({
        text: captured.text.trim(),
        sourceLang: 'auto',
        targetLang,
        direction: 'incoming'
      });
      if (!res || !res.ok) {
        showOverlayAt(anchor, {
          status: 'error',
          error: res?.error || 'Translation unavailable'
        });
        return;
      }
      showOverlayAt(anchor, {
        status: 'ready',
        translation: res.translation,
        sourceLangLabel: res.sourceLangLabel,
        targetLangLabel: res.targetLangLabel,
        engine: res.engine,
        modelTag: res.modelTag,
        tone: res.tone,
        vibeNote: res.vibeNote || res.vibe_note || ''
      });
    } catch (err) {
      showOverlayAt(anchor, {
        status: 'error',
        error: err?.message || 'Could not capture selected text'
      });
    } finally {
      busy = false;
    }
  }

  async function handleReplyDraft() {
    const decision = coordinator.getState();
    if (!decision.enabled || decision.mode === 'yielding' || busy) return;
    busy = true;
    try {
      const settings = settingsStore.getSettings();
      const outcome = await runReplyDraftFlow({
        clipboard,
        copy: () => winHelper.copy(),
        selectAllCopy: () => winHelper.selectAllCopy(),
        paste: () => winHelper.paste(),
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
      if (!outcome.ok) {
        showPill({ phase: 'warn', text: outcome.error || 'Focus a reply box or select text' }, 2200);
      }
    } finally {
      busy = false;
    }
  }

  async function handleOcrRegion(rect) {
    const display = activeOcrDisplay || screen.getPrimaryDisplay();
    if (ocrWin && !ocrWin.isDestroyed()) {
      ocrWin.close();
      ocrWin = null;
    }
    if (!rect || rect.width < 8 || rect.height < 8) return;
    // Wait briefly so the translucent selection overlay is completely gone before capture.
    await new Promise((r) => setTimeout(r, 90));

    // Convert DIP region coordinates to physical pixels for Win32/GDI+ CopyFromScreen.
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
      const res = await translator.translateText({
        text: extracted,
        sourceLang: 'auto',
        targetLang: settings.myLang,
        direction: 'incoming'
      });
      if (!res || !res.ok) {
        showOverlayAt(anchor, {
          status: 'error',
          error: res?.error || 'Translation unavailable'
        });
        return;
      }
      showOverlayAt(anchor, {
        status: 'ready',
        translation: res.translation,
        sourceLangLabel: res.sourceLangLabel,
        targetLangLabel: res.targetLangLabel,
        engine: res.engine,
        modelTag: res.modelTag || 'OCR',
        tone: res.tone,
        vibeNote: res.vibeNote || res.vibe_note || ''
      });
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

    ipcMain.on('vt:win-minimize', () => {
      if (settingsWin && !settingsWin.isDestroyed()) settingsWin.minimize();
    });
    ipcMain.on('vt:win-hide', () => {
      if (settingsWin && !settingsWin.isDestroyed()) settingsWin.hide();
    });

    ipcMain.on('vt:overlay-close', () => {
      if (overlayWin && !overlayWin.isDestroyed()) overlayWin.hide();
    });
    ipcMain.handle('vt:overlay-copy', (_e, text) => {
      if (typeof text === 'string') clipboard.writeText(text);
      return { ok: true };
    });
    ipcMain.on('vt:overlay-resize', (_e, rawHeight) => {
      if (!overlayWin || overlayWin.isDestroyed()) return;
      const h = Math.max(120, Math.min(460, Math.round(Number(rawHeight) || 170)));
      const [x, y] = overlayWin.getPosition();
      const [w] = overlayWin.getSize();
      overlayWin.setBounds(clampWindowBounds(x, y, w, h));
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

  app.on('second-instance', () => {
    showSettingsWindow();
  });

  // Never exit automatically when windows are hidden/closed.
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

    // Auto-startup ON by default on first run for packaged builds.
    if (!settings.firstRunComplete) {
      settingsStore.saveSettings({ firstRunComplete: true, startWithWindows: true });
      applyStartupSetting(true);
    } else if (settings.startWithWindows) {
      applyStartupSetting(true);
    }

    translator = await createTranslator({ settingsStore });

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
      onForeground: ({ processName, title }) => {
        const lower = String(processName || '').toLowerCase();
        // Ignore self-focus on the Settings/Overlay window so background app state stays steady.
        if (lower === 'vibe-translator.exe' || lower === 'electron.exe') return;
        coordinator.setForegroundWindow({ processName, title });
      }
    });
    winHelper.start();

    registerCoreHotkeys();
    setupIpc();
    createSettingsWindow();
    updateTrayAndBroadcast(coordinator.evaluate(true));

    // Low-overhead TTL sweep reclaims Ctrl+Shift+Space if a browser exits without blurring.
    ttlTimer = setInterval(() => {
      const state = coordinator.getState();
      if (state.inBrowser && state.mode === 'yielding') {
        coordinator.evaluate();
      }
    }, 3000);
    if (typeof ttlTimer.unref === 'function') ttlTimer.unref();
  });
}
