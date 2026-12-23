'use strict';

const { contextBridge, ipcRenderer } = require('electron');

function subscribe(channel, callback) {
  const listener = (_event, payload) => callback(payload);
  ipcRenderer.on(channel, listener);
  return () => ipcRenderer.removeListener(channel, listener);
}

contextBridge.exposeInMainWorld('vtDesktop', {
  // Settings window API
  getState: () => ipcRenderer.invoke('vt:get-state'),
  saveSettings: (patch) => ipcRenderer.invoke('vt:save-settings', patch),
  getAiKeys: () => ipcRenderer.invoke('vt:get-ai-keys'),
  addAiKey: (payload) => ipcRenderer.invoke('vt:add-ai-key', payload),
  setAiKeyModel: (payload) => ipcRenderer.invoke('vt:set-ai-key-model', payload),
  deleteAiKey: (id) => ipcRenderer.invoke('vt:delete-ai-key', id),
  checkAiKeyHealth: (id) => ipcRenderer.invoke('vt:check-ai-key-health', id),
  windowMinimize: () => ipcRenderer.send('vt:win-minimize'),
  windowHide: () => ipcRenderer.send('vt:win-hide'),
  onStateChanged: (cb) => subscribe('vt:state-changed', cb),

  // Floating V badges (Selection & Reply)
  onBadgeData: (cb) => subscribe('vt:badge-data', cb),
  badgeClick: (role) => ipcRenderer.send('vt:badge-click', role),

  // Overlay card API (focus-safe move + resize + copy + close)
  onOverlayData: (cb) => subscribe('vt:overlay-data', cb),
  overlayClose: () => ipcRenderer.send('vt:overlay-close'),
  overlayCopy: (text) => ipcRenderer.invoke('vt:overlay-copy', text),
  overlayResize: (height) => ipcRenderer.send('vt:overlay-resize', height),
  overlayMove: (delta) => ipcRenderer.send('vt:overlay-move', delta),

  // Pill toast API
  onPillData: (cb) => subscribe('vt:pill-data', cb),

  // OCR selector API
  onOcrInit: (cb) => subscribe('vt:ocr-init', cb),
  ocrSubmitRegion: (rect) => ipcRenderer.send('vt:ocr-region', rect),
  ocrCancel: () => ipcRenderer.send('vt:ocr-cancel')
});
