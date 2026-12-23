import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const {
  isBrowserProcess,
  normalizeProcessName,
  createCoordinator
} = require('../src/main/coordinator.js');

test('isBrowserProcess identifies supported browsers and excludes desktop chat/editor apps', () => {
  assert.equal(normalizeProcessName('Chrome'), 'chrome.exe');
  assert.equal(isBrowserProcess('chrome.exe'), true);
  assert.equal(isBrowserProcess('msedge.exe'), true);
  assert.equal(isBrowserProcess('Brave.exe'), true);
  assert.equal(isBrowserProcess('firefox.exe'), true);
  assert.equal(isBrowserProcess('zen.exe'), true);
  assert.equal(isBrowserProcess('opera.exe'), true);
  assert.equal(isBrowserProcess('WhatsApp.exe'), false);
  assert.equal(isBrowserProcess('Discord.exe'), false);
  assert.equal(isBrowserProcess('Telegram.exe'), false);
  assert.equal(isBrowserProcess('Code.exe'), false);
  assert.equal(isBrowserProcess('Notepad.exe'), false);
});

test('3-layer coordinator yields and unregisters Ctrl+Shift+Space only when browser extension is active and fresh', () => {
  let clock = 1000;
  const events = [];
  let registered = false;
  const states = [];

  const coord = createCoordinator({
    hotkey: 'CommandOrControl+Shift+Space',
    now: () => clock,
    registerHotkey: (accel) => {
      events.push(`reg:${accel}`);
      registered = true;
      return true;
    },
    unregisterHotkey: (accel) => {
      events.push(`unreg:${accel}`);
      registered = false;
    },
    onStateChange: (s) => states.push(s)
  });

  // 1. Focus non-browser app -> Desktop owns hotkey.
  let s = coord.setForegroundWindow({ processName: 'WhatsApp.exe', title: 'WhatsApp' });
  assert.equal(s.mode, 'active');
  assert.equal(s.desktopOwnsHotkeys, true);
  assert.equal(registered, true);

  // 2. Focus Chrome without heartbeat -> Desktop takes over (incognito / missing extension / PDF).
  s = coord.setForegroundWindow({ processName: 'chrome.exe', title: 'New Tab' });
  assert.equal(s.mode, 'active');
  assert.equal(s.reason, 'browser-extension-inactive');
  assert.equal(registered, true);

  // 3. Extension sends active heartbeat -> Desktop yields immediately and unregisters hotkey!
  s = coord.recordHeartbeat({ active: true, enabled: true, tabId: 7 });
  assert.equal(s.mode, 'yielding');
  assert.equal(s.reason, 'browser-extension-active');
  assert.equal(s.desktopOwnsHotkeys, false);
  assert.equal(registered, false);

  // 4. Switch to Discord -> Desktop immediately re-registers hotkey!
  s = coord.setForegroundWindow({ processName: 'Discord.exe', title: 'Discord' });
  assert.equal(s.mode, 'active');
  assert.equal(s.desktopOwnsHotkeys, true);
  assert.equal(registered, true);

  // 5. Switch back to Chrome while heartbeat is still fresh -> Yields again!
  s = coord.setForegroundWindow({ processName: 'chrome.exe', title: 'Chat' });
  assert.equal(s.mode, 'yielding');
  assert.equal(registered, false);

  // 6. Heartbeat expires -> Desktop automatically reclaims hotkey!
  clock += 9000;
  s = coord.evaluate();
  assert.equal(s.mode, 'active');
  assert.equal(s.reason, 'browser-extension-inactive');
  assert.equal(registered, true);

  // 7. Always Desktop App overrides yielding even with fresh heartbeat!
  coord.recordHeartbeat({ active: true, enabled: true, tabId: 7 });
  assert.equal(coord.getState().mode, 'yielding');
  assert.equal(registered, false);
  s = coord.setBrowserMode('desktop');
  assert.equal(s.mode, 'active');
  assert.equal(s.reason, 'always-desktop-mode');
  assert.equal(registered, true);

  // 8. Pause disables hotkey registration cleanly.
  s = coord.setEnabled(false);
  assert.equal(s.mode, 'paused');
  assert.equal(registered, false);

  // 9. Dispose unregisters when active.
  coord.setEnabled(true);
  assert.equal(registered, true);
  coord.dispose();
  assert.equal(registered, false);
  assert.ok(events.includes('reg:CommandOrControl+Shift+Space'));
  assert.ok(events.includes('unreg:CommandOrControl+Shift+Space'));
  assert.ok(states.length >= 6);
});
