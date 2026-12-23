'use strict';

const TERMINAL_PROCESSES = new Set([
  'cmd.exe',
  'powershell.exe',
  'pwsh.exe',
  'windowsterminal.exe',
  'conhost.exe',
  'mintty.exe',
  'alacritty.exe',
  'wezterm-gui.exe'
]);

function isTerminalProcess(processName) {
  return TERMINAL_PROCESSES.has(String(processName || '').trim().toLowerCase());
}

function computeReplyBadgeAnchor(rect) {
  if (!rect || rect.w < 28 || rect.h < 16) return null;
  const btnW = 38;
  const btnH = 28;
  const padRight = 8;
  const x = Math.round(rect.x + rect.w - btnW - padRight);
  const y = rect.h <= 46
    ? Math.round(rect.y + (rect.h - btnH) * 0.5)
    : Math.round(rect.y + rect.h - btnH - 6);
  return { x, y, width: btnW, height: btnH };
}

function createBadgeController({ onChange } = {}) {
  let state = {
    selection: {
      visible: false,
      text: '',
      hwnd: 0,
      isEditable: false,
      x: 0,
      y: 0
    },
    reply: {
      visible: false,
      hwnd: 0,
      processName: '',
      anchor: null
    }
  };

  function emit() {
    onChange?.({
      selection: { ...state.selection },
      reply: { ...state.reply, anchor: state.reply.anchor ? { ...state.reply.anchor } : null }
    });
  }

  function showSelectionBadge({ text, hwnd = 0, isEditable = false, x = 0, y = 0 }) {
    const clean = typeof text === 'string' ? text.trim() : '';
    if (!clean) {
      return hideSelectionBadge();
    }
    state.selection = {
      visible: true,
      text: clean,
      hwnd: Number(hwnd) || 0,
      isEditable: Boolean(isEditable),
      x: Math.round(Number(x) || 0),
      y: Math.round(Number(y) || 0)
    };
    emit();
    return state.selection;
  }

  function hideSelectionBadge() {
    if (!state.selection.visible) return false;
    state.selection = { visible: false, text: '', hwnd: 0, isEditable: false, x: 0, y: 0 };
    emit();
    return true;
  }

  function updateFocus({ hwnd = 0, processName = '', isEditable = false, isPassword = false, rect = null, desktopActive = true } = {}) {
    if (!desktopActive || !isEditable || isPassword) {
      if (!state.reply.visible) return false;
      state.reply = { visible: false, hwnd: 0, processName: '', anchor: null };
      emit();
      return true;
    }
    const anchor = computeReplyBadgeAnchor(rect);
    if (!anchor) {
      if (!state.reply.visible) return false;
      state.reply = { visible: false, hwnd: 0, processName: '', anchor: null };
      emit();
      return true;
    }
    const prev = state.reply;
    if (
      prev.visible &&
      prev.hwnd === hwnd &&
      prev.anchor?.x === anchor.x &&
      prev.anchor?.y === anchor.y
    ) {
      return false;
    }
    state.reply = {
      visible: true,
      hwnd: Number(hwnd) || 0,
      processName: String(processName || ''),
      anchor
    };
    emit();
    return true;
  }

  function hideAll() {
    const hadSel = state.selection.visible;
    const hadReply = state.reply.visible;
    if (!hadSel && !hadReply) return false;
    state.selection = { visible: false, text: '', hwnd: 0, isEditable: false, x: 0, y: 0 };
    state.reply = { visible: false, hwnd: 0, processName: '', anchor: null };
    emit();
    return true;
  }

  return {
    getState: () => ({
      selection: { ...state.selection },
      reply: { ...state.reply, anchor: state.reply.anchor ? { ...state.reply.anchor } : null }
    }),
    showSelectionBadge,
    hideSelectionBadge,
    updateFocus,
    hideAll
  };
}

module.exports = {
  TERMINAL_PROCESSES,
  isTerminalProcess,
  computeReplyBadgeAnchor,
  createBadgeController
};
