import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const {
  preserveEdgeWhitespace,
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
    clear: () => { state = { text: '', html: '', rtf: '' }; },
    snapshot: () => ({ ...state })
  };
}

test('preserveEdgeWhitespace keeps leading and trailing whitespace intact', () => {
  assert.equal(preserveEdgeWhitespace('  hola mundo\n', 'hello world'), '  hello world\n');
  assert.equal(preserveEdgeWhitespace('hi', 'hola'), 'hola');
});

test('runReplyDraftFlow preserves user clipboard, falls back to select-all, pastes translation, and restores original clipboard', async () => {
  const clipboard = createMockClipboard({ text: 'my-secret-clipboard', html: '<b>my-secret-clipboard</b>' });
  const pasted = [];
  const statuses = [];

  const result = await runReplyDraftFlow({
    clipboard,
    waitMs: 5,
    pasteRestoreDelayMs: 5,
    copy: async () => { /* simulate no active selection */ },
    selectAllCopy: async () => { clipboard.writeText('  hello friend '); },
    paste: async () => { pasted.push(clipboard.readText()); },
    translate: async (txt) => {
      assert.equal(txt, 'hello friend');
      return { ok: true, translation: 'hola amigo' };
    },
    onStatus: (s) => statuses.push(s.phase)
  });

  assert.equal(result.ok, true);
  assert.deepEqual(pasted, ['  hola amigo ']);
  assert.deepEqual(statuses, ['loading', 'done']);
  // Original rich clipboard content must be completely restored.
  assert.equal(clipboard.readText(), 'my-secret-clipboard');
  assert.equal(clipboard.readHTML(), '<b>my-secret-clipboard</b>');
});

test('runReplyDraftFlow restores original clipboard on empty input and translation failure', async () => {
  const clipboard = createMockClipboard({ text: 'keep-me' });

  const emptyRes = await runReplyDraftFlow({
    clipboard,
    waitMs: 5,
    pasteRestoreDelayMs: 5,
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
    waitMs: 5,
    pasteRestoreDelayMs: 5,
    copy: async () => { clipboard.writeText('test draft'); },
    paste: async () => { assert.fail('must not paste on translation failure'); },
    translate: async () => ({ ok: false, error: 'Network error' })
  });
  assert.equal(failRes.ok, false);
  assert.equal(failRes.reason, 'translate_error');
  assert.equal(clipboard.readText(), 'keep-me');
});
