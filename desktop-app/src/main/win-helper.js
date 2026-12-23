'use strict';

const { spawn } = require('node:child_process');
const path = require('node:path');
const readline = require('node:readline');

function createWinHelper({
  hostPid = process.pid,
  onForeground,
  onFocusChange,
  onSelectionGesture,
  onMouseDown,
  onDismiss,
  onError
} = {}) {
  let proc = null;
  let rl = null;
  let nextId = 1;
  let disposed = false;
  let ready = false;
  const pending = new Map();

  function rejectAllPending(err) {
    for (const [, entry] of pending) {
      clearTimeout(entry.timer);
      entry.reject(err);
    }
    pending.clear();
  }

  function start() {
    if (process.platform !== 'win32' || proc || disposed) return false;
    const scriptPath = path.join(__dirname, 'win-helper.ps1');
    // Single persistent listener process — never spawn powershell on an interval.
    proc = spawn('powershell.exe', [
      '-NoProfile',
      '-NonInteractive',
      '-ExecutionPolicy',
      'Bypass',
      '-File',
      scriptPath,
      String(hostPid || 0)
    ], {
      windowsHide: true,
      stdio: ['pipe', 'pipe', 'pipe']
    });

    rl = readline.createInterface({ input: proc.stdout });
    rl.on('line', (line) => {
      const trimmed = line.trim();
      if (!trimmed || trimmed[0] !== '{') return;
      let msg;
      try {
        msg = JSON.parse(trimmed);
      } catch {
        return;
      }
      if (msg.type === 'ready') {
        ready = true;
        return;
      }
      if (msg.type === 'fg') {
        onForeground?.({
          pid: msg.pid || 0,
          hwnd: msg.hwnd || 0,
          processName: msg.process || '',
          title: msg.title || ''
        });
        return;
      }
      if (msg.type === 'focus_change') {
        onFocusChange?.(msg);
        return;
      }
      if (msg.type === 'sel_gesture') {
        onSelectionGesture?.(msg);
        return;
      }
      if (msg.type === 'mousedown') {
        onMouseDown?.(msg);
        return;
      }
      if (msg.type === 'dismiss') {
        onDismiss?.(msg);
        return;
      }
      if (msg.type === 'res' && typeof msg.id === 'number') {
        const entry = pending.get(msg.id);
        if (entry) {
          clearTimeout(entry.timer);
          pending.delete(msg.id);
          entry.resolve(msg);
        }
      }
    });

    proc.stderr.on('data', (chunk) => {
      const msg = String(chunk || '').trim();
      if (msg) onError?.(msg);
    });

    proc.on('exit', () => {
      ready = false;
      proc = null;
      rl?.close();
      rl = null;
      rejectAllPending(new Error('Win32 helper exited'));
    });

    proc.on('error', (err) => {
      onError?.(err.message);
    });

    return true;
  }

  function sendCommand(cmd, extra = {}, timeoutMs = 8000) {
    if (!proc || !proc.stdin.writable) {
      return Promise.reject(new Error('Win32 helper not running'));
    }
    const id = nextId++;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        pending.delete(id);
        reject(new Error(`Win32 helper command timed out: ${cmd}`));
      }, timeoutMs);
      pending.set(id, { resolve, reject, timer });
      proc.stdin.write(`${JSON.stringify({ id, cmd, ...extra })}\n`, 'utf8');
    });
  }

  async function stop() {
    disposed = true;
    if (!proc) return;
    const active = proc;
    try {
      await sendCommand('quit', {}, 1200);
    } catch {
      // Force kill fallback if helper does not exit promptly.
    }
    setTimeout(() => {
      if (active && !active.killed) {
        try { active.kill(); } catch {}
      }
    }, 300);
  }

  return {
    start,
    isReady: () => ready,
    copy: (hwnd = 0) => sendCommand('copy', { hwnd }, 3500),
    selectAllCopy: (hwnd = 0) => sendCommand('select_all_copy', { hwnd }, 4000),
    paste: (hwnd = 0) => sendCommand('paste', { hwnd }, 3500),
    getFocusInfo: () => sendCommand('get_focus_info', {}, 2500),
    ocr: (rect) => sendCommand('ocr', rect, 12000),
    stop
  };
}

module.exports = { createWinHelper };
