import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const {
  isTerminalProcess,
  computeReplyBadgeAnchor,
  createBadgeController
} = require('../src/main/badge-controller.js');

test('isTerminalProcess protects terminals from Ctrl+C selection probes', () => {
  assert.equal(isTerminalProcess('WindowsTerminal.exe'), true);
  assert.equal(isTerminalProcess('powershell.exe'), true);
  assert.equal(isTerminalProcess('cmd.exe'), true);
  assert.equal(isTerminalProcess('WhatsApp.exe'), false);
  assert.equal(isTerminalProcess('Discord.exe'), false);
});

test('computeReplyBadgeAnchor positions reply V button cleanly inside single and multi-line boxes', () => {
  const singleLine = computeReplyBadgeAnchor({ x: 100, y: 200, w: 400, h: 36 });
  assert.deepEqual(singleLine, { x: 454, y: 204, width: 38, height: 28 });

  const multiLine = computeReplyBadgeAnchor({ x: 100, y: 200, w: 400, h: 120 });
  assert.deepEqual(multiLine, { x: 454, y: 286, width: 38, height: 28 });

  assert.equal(computeReplyBadgeAnchor({ x: 0, y: 0, w: 10, h: 10 }), null);
});

test('badge controller manages Selection V and Reply V states and clears on password/yielding/hideAll', () => {
  const snapshots = [];
  const ctrl = createBadgeController({ onChange: (s) => snapshots.push(s) });

  // Focus editable WhatsApp compose box -> Reply V shown.
  ctrl.updateFocus({
    hwnd: 101,
    processName: 'WhatsApp.exe',
    isEditable: true,
    isPassword: false,
    rect: { x: 300, y: 700, w: 500, h: 44 },
    desktopActive: true
  });
  let s = ctrl.getState();
  assert.equal(s.reply.visible, true);
  assert.equal(s.reply.hwnd, 101);
  assert.ok(s.reply.anchor.x > 700);

  // Highlight incoming message -> Selection V shown.
  ctrl.showSelectionBadge({ text: 'Hola amigo', hwnd: 101, isEditable: false, x: 420, y: 310 });
  s = ctrl.getState();
  assert.equal(s.selection.visible, true);
  assert.equal(s.selection.text, 'Hola amigo');

  // Password field hides Reply V immediately.
  ctrl.updateFocus({
    hwnd: 101,
    processName: 'WhatsApp.exe',
    isEditable: true,
    isPassword: true,
    rect: { x: 300, y: 700, w: 500, h: 44 },
    desktopActive: true
  });
  assert.equal(ctrl.getState().reply.visible, false);

  // Yielding to browser extension hides both badges.
  ctrl.updateFocus({
    hwnd: 202,
    processName: 'chrome.exe',
    isEditable: true,
    isPassword: false,
    rect: { x: 100, y: 200, w: 400, h: 40 },
    desktopActive: true
  });
  assert.equal(ctrl.getState().reply.visible, true);
  ctrl.hideAll();
  s = ctrl.getState();
  assert.equal(s.reply.visible, false);
  assert.equal(s.selection.visible, false);
  assert.ok(snapshots.length >= 4);
});
