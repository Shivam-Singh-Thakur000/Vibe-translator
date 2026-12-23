import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const {
  DEFAULT_PASTE_RESTORE_DELAY_MS,
  preserveEdgeWhitespace,
  captureSelectedOrAllText,
  runReplyDraftFlow
} = require('../src/main/clipboard-flow.js');

function createMockClipboard(initial = { text: '' }) {
  let state = { text: initial.text || '', html: initial.html || '', rtf: '' };
  return {
    availableFormats: () => {
      const formats = [];
      if (state.text) formats.push('text/plain');
      if (state.html) formats.push('text/html');
      return formats;
    },
    readText: () => state.text,
    readHTML: () => state.html,
    readRTF: () => state.rtf,
    writeText: (t) => { state = { text: t, html: '', rtf: '' }; },
    write: (payload) => { state = { text: payload.text || '', html: payload.html || '', rtf: payload.rtf || '' }; },
    clear: () => { state = { text: '', html: '', rtf: '' }; }
  };
}

test('preserveEdgeWhitespace keeps leading and trailing whitespace intact', () => {
  assert.equal(preserveEdgeWhitespace('  hola mundo\n', 'hello world'), '  hello world\n');
  assert.equal(preserveEdgeWhitespace('hi', 'hola'), 'hola');
});

test('captureSelectedOrAllText prefers UIA selection without touching clipboard', async () => {
  const clipboard = createMockClipboard({ text: 'untouched-clipboard' });
  let copyCalled = false;
  const res = await captureSelectedOrAllText({
    clipboard,
    uiaSelectedText: 'Selected via UIA',
    copy: async () => { copyCalled = true; }
  });
  assert.equal(res.ok, true);
  assert.equal(res.text, 'Selected via UIA');
  assert.equal(res.fromUia, true);
  assert.equal(copyCalled, false);
  assert.equal(clipboard.readText(), 'untouched-clipboard');
});

test('runReplyDraftFlow preserves user clipboard, waits >= 180ms after paste, and restores rich clipboard', async () => {
  assert.ok(DEFAULT_PASTE_RESTORE_DELAY_MS >= 180);
  const clipboard = createMockClipboard({ text: 'my-secret-clipboard', html: '<b>my-secret-clipboard</b>' });
  const pasted = [];
  const statuses = [];
  let pastedAt = 0;

  const result = await runReplyDraftFlow({
    clipboard,
    isEditable: true,
    waitMs: 5,
    pasteRestoreDelayMs: 50, // must be clamped up to >= 180ms
    copy: async () => { /* simulate no active selection */ },
    selectAllCopy: async () => { clipboard.writeText('  hello friend '); },
    paste: async () => {
      pastedAt = Date.now();
      pasted.push(clipboard.readText());
    },
    translate: async (txt) => {
      assert.equal(txt, 'hello friend');
      return { ok: true, translation: 'hola amigo' };
    },
    onStatus: (s) => statuses.push(s.phase)
  });

  const elapsedAfterPaste = Date.now() - pastedAt;
  assert.equal(result.ok, true);
  assert.equal(result.mode, 'replaced');
  assert.deepEqual(pasted, ['  hola amigo ']);
  assert.deepEqual(statuses, ['loading', 'done']);
  assert.ok(elapsedAfterPaste >= 170, `Expected >= 180ms restore delay, got ${elapsedAfterPaste}ms`);
  assert.equal(clipboard.readText(), 'my-secret-clipboard');
  assert.equal(clipboard.readHTML(), '<b>my-secret-clipboard</b>');
});

test('runReplyDraftFlow falls back to readonly_fallback on read-only focus without pasting or faking Draft translated', async () => {
  const clipboard = createMockClipboard({ text: 'original-clip' });
  const statuses = [];
  let selectAllCalled = false;
  let pasteCalled = false;
  let translateCalled = false;

  const res = await runReplyDraftFlow({
    clipboard,
    isEditable: false,
    waitMs: 5,
    copy: async () => { clipboard.writeText('Incoming WhatsApp message'); },
    selectAllCopy: async () => { selectAllCalled = true; },
    paste: async () => { pasteCalled = true; },
    translate: async () => { translateCalled = true; return { ok: true, translation: 'x' }; },
    onStatus: (s) => statuses.push(s)
  });

  assert.equal(res.ok, true);
  assert.equal(res.mode, 'readonly_fallback');
  assert.equal(res.text, 'Incoming WhatsApp message');
  assert.equal(selectAllCalled, false);
  assert.equal(pasteCalled, false);
  assert.equal(translateCalled, false);
  assert.equal(statuses.length, 0);
  assert.equal(clipboard.readText(), 'original-clip');
});

test('runReplyDraftFlow detects identical same-language output without pasting or faking Draft translated', async () => {
  const clipboard = createMockClipboard({ text: 'original-clip' });
  const statuses = [];
  let pasteCalled = false;

  const res = await runReplyDraftFlow({
    clipboard,
    isEditable: true,
    targetLangName: 'English',
    waitMs: 5,
    copy: async () => { clipboard.writeText('Already English'); },
    paste: async () => { pasteCalled = true; },
    translate: async () => ({ ok: true, translation: 'Already English' }),
    onStatus: (s) => statuses.push(s.phase)
  });

  assert.equal(res.ok, false);
  assert.equal(res.reason, 'same_language');
  assert.equal(res.error, 'Already in English');
  assert.equal(pasteCalled, false);
  assert.deepEqual(statuses, ['loading']);
  assert.equal(clipboard.readText(), 'original-clip');
});

test('runReplyDraftFlow restores original clipboard on empty input and translation failure', async () => {
  const clipboard = createMockClipboard({ text: 'keep-me' });

  const emptyRes = await runReplyDraftFlow({
    clipboard,
    isEditable: true,
    waitMs: 5,
    copy: async () => {},
    selectAllCopy: async () => {},
    paste: async () => { assert.fail('must not paste on empty draft'); },
    translate: async () => { assert.fail('must not translate empty draft'); }
  });
  assert.equal(emptyRes.ok, false);
  assert.equal(emptyRes.reason, 'empty');
  assert.equal(clipboard.readText(), 'keep-me');

  const failRes = await runReplyDraftFlow({
    clipboard,
    isEditable: true,
    waitMs: 5,
    copy: async () => { clipboard.writeText('test draft'); },
    paste: async () => { assert.fail('must not paste on translation failure'); },
    translate: async () => ({ ok: false, error: 'Network error' })
  });
  assert.equal(failRes.ok, false);
  assert.equal(failRes.reason, 'translate_error');
  assert.equal(clipboard.readText(), 'keep-me');
});
