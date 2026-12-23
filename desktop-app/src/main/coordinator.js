'use strict';

// Known browser executables (Layer 1 process detection).
const BROWSER_PROCESSES = new Set([
  'chrome.exe',
  'msedge.exe',
  'brave.exe',
  'firefox.exe',
  'zen.exe',
  'opera.exe',
  'opera_gx.exe',
  'vivaldi.exe',
  'arc.exe',
  'chromium.exe'
]);

const HEARTBEAT_TTL_MS = 8500;

function normalizeProcessName(name) {
  const raw = String(name || '').trim().toLowerCase();
  if (!raw) return '';
  return raw.endsWith('.exe') ? raw : `${raw}.exe`;
}

function isBrowserProcess(name) {
  return BROWSER_PROCESSES.has(normalizeProcessName(name));
}

/**
 * 3-Layer Zero-Conflict Coordinator:
 * - Layer 1: Foreground process detection (browser vs desktop app)
 * - Layer 2: Fresh browser-extension heartbeat (enabled + active tab)
 * - Layer 3: Dynamic global hotkey arbitration (Ctrl+Shift+Space registered ONLY when desktop owns focus)
 */
function createCoordinator({
  hotkey = 'CommandOrControl+Shift+Space',
  registerHotkey,
  unregisterHotkey,
  onStateChange,
  heartbeatTtlMs = HEARTBEAT_TTL_MS,
  now = () => Date.now()
} = {}) {
  let enabled = true;
  let browserMode = 'smart'; // 'smart' | 'desktop'
  let foregroundProcess = '';
  let foregroundTitle = '';
  let heartbeat = {
    active: false,
    enabled: false,
    tabId: null,
    lastSeenAt: 0
  };
  let hotkeyRegistered = false;
  let lastSnapshot = null;

  function isHeartbeatFresh(ts = now()) {
    if (!heartbeat.active || !heartbeat.enabled || !heartbeat.lastSeenAt) return false;
    return ts - heartbeat.lastSeenAt <= heartbeatTtlMs;
  }

  function computeDecision(ts = now()) {
    const inBrowser = isBrowserProcess(foregroundProcess);
    const extFresh = isHeartbeatFresh(ts);

    let mode = 'active';
    let reason = 'desktop-app';
    let desktopOwnsHotkeys = false;

    if (!enabled) {
      mode = 'paused';
      reason = 'paused-by-user';
      desktopOwnsHotkeys = false;
    } else if (browserMode === 'desktop') {
      mode = 'active';
      reason = 'always-desktop-mode';
      desktopOwnsHotkeys = true;
    } else if (inBrowser && extFresh) {
      mode = 'yielding';
      reason = 'browser-extension-active';
      desktopOwnsHotkeys = false;
    } else if (inBrowser) {
      mode = 'active';
      reason = 'browser-extension-inactive';
      desktopOwnsHotkeys = true;
    } else {
      mode = 'active';
      reason = 'non-browser-app';
      desktopOwnsHotkeys = true;
    }

    const statusLabel = mode === 'paused'
      ? 'Paused'
      : mode === 'yielding'
        ? 'Browser Extension Handling Active Tab'
        : 'Active';

    return {
      enabled,
      browserMode,
      mode,
      reason,
      statusLabel,
      foregroundProcess,
      foregroundTitle,
      inBrowser,
      extensionActive: extFresh,
      desktopOwnsHotkeys,
      hotkeyRegistered
    };
  }

  function reconcileHotkey(decision) {
    if (decision.desktopOwnsHotkeys && !hotkeyRegistered) {
      const ok = registerHotkey ? registerHotkey(hotkey) !== false : true;
      hotkeyRegistered = Boolean(ok);
    } else if (!decision.desktopOwnsHotkeys && hotkeyRegistered) {
      if (unregisterHotkey) unregisterHotkey(hotkey);
      hotkeyRegistered = false;
    }
    return hotkeyRegistered;
  }

  function evaluate(forceEmit = false) {
    const decision = computeDecision();
    decision.hotkeyRegistered = reconcileHotkey(decision);
    const key = `${decision.mode}|${decision.reason}|${decision.desktopOwnsHotkeys}|${decision.hotkeyRegistered}|${decision.foregroundProcess}|${decision.browserMode}|${decision.enabled}`;
    const changed = forceEmit || !lastSnapshot || lastSnapshot.key !== key;
    if (changed) {
      lastSnapshot = { key, decision };
      onStateChange?.(decision);
    }
    return decision;
  }

  function setEnabled(next) {
    enabled = Boolean(next);
    return evaluate();
  }

  function setBrowserMode(next) {
    browserMode = next === 'desktop' ? 'desktop' : 'smart';
    return evaluate();
  }

  function setForegroundWindow({ processName = '', title = '' } = {}) {
    foregroundProcess = normalizeProcessName(processName);
    foregroundTitle = String(title || '');
    return evaluate();
  }

  function recordHeartbeat(payload = {}) {
    const ts = now();
    const active = Boolean(payload.active);
    const extEnabled = payload.enabled !== undefined ? Boolean(payload.enabled) : active;
    heartbeat = {
      active,
      enabled: extEnabled,
      tabId: typeof payload.tabId === 'number' ? payload.tabId : null,
      lastSeenAt: active && extEnabled ? ts : 0
    };
    return evaluate();
  }

  function dispose() {
    if (hotkeyRegistered) {
      if (unregisterHotkey) unregisterHotkey(hotkey);
      hotkeyRegistered = false;
    }
  }

  return {
    evaluate,
    setEnabled,
    setBrowserMode,
    setForegroundWindow,
    recordHeartbeat,
    getState: () => ({ ...computeDecision(), hotkeyRegistered }),
    dispose
  };
}

module.exports = {
  BROWSER_PROCESSES,
  HEARTBEAT_TTL_MS,
  normalizeProcessName,
  isBrowserProcess,
  createCoordinator
};
