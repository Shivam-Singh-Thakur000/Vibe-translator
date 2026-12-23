'use strict';

const SENTINEL = '__VT_CLIP_EMPTY__';
const DEFAULT_COPY_WAIT_MS = 120;
const DEFAULT_PASTE_RESTORE_DELAY_MS = 240;

function snapshotClipboard(clipboard) {
  const formats = typeof clipboard.availableFormats === 'function' ? clipboard.availableFormats() : [];
  const data = {
    text: clipboard.readText?.() || '',
    html: clipboard.readHTML?.() || '',
    rtf: clipboard.readRTF?.() || '',
    bookmark: clipboard.readBookmark?.() || null,
    image: null,
    hasImage: false
  };
  if (formats.some((f) => /image/i.test(f)) && typeof clipboard.readImage === 'function') {
    const img = clipboard.readImage();
    if (img && typeof img.isEmpty === 'function' && !img.isEmpty()) {
      data.image = img;
      data.hasImage = true;
    }
  }
  return data;
}

function restoreClipboard(clipboard, snap) {
  if (!snap) return;
  if (typeof clipboard.write === 'function') {
    const payload = {};
    if (snap.text) payload.text = snap.text;
    if (snap.html) payload.html = snap.html;
    if (snap.rtf) payload.rtf = snap.rtf;
    if (snap.hasImage && snap.image) payload.image = snap.image;
    if (snap.bookmark && snap.bookmark.title && snap.bookmark.url) payload.bookmark = snap.bookmark.title;
    if (Object.keys(payload).length > 0) {
      clipboard.write(payload);
      return;
    }
    if (typeof clipboard.clear === 'function') {
      clipboard.clear();
      return;
    }
  }
  if (snap.text) clipboard.writeText?.(snap.text);
  else clipboard.clear?.();
}

function preserveEdgeWhitespace(rawText, translatedText) {
  const match = String(rawText || '').match(/^(\s*)[\s\S]*?(\s*)$/);
  const lead = match ? match[1] : '';
  const trail = match ? match[2] : '';
  return `${lead}${translatedText}${trail}`;
}

function delay(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function readCopiedText(clipboard, marker, copyFn, waitMs) {
  clipboard.writeText(marker);
  await copyFn();
  await delay(waitMs);
  let text = clipboard.readText();
  // Electron apps (WhatsApp Desktop, Discord) can lag ~40ms updating the system clipboard.
  if (!text || text === marker) {
    await delay(Math.min(55, Math.max(20, Math.round(waitMs * 0.45))));
    text = clipboard.readText();
  }
  return text && text !== marker ? text : '';
}

async function captureSelectedOrAllText({
  clipboard,
  copy,
  selectAllCopy,
  uiaSelectedText = '',
  allowSelectAll = false,
  waitMs = DEFAULT_COPY_WAIT_MS
}) {
  const uia = typeof uiaSelectedText === 'string' ? uiaSelectedText.trim() : '';
  if (uia) {
    return { ok: true, text: uiaSelectedText, fromUia: true, saved: null };
  }

  const saved = snapshotClipboard(clipboard);
  const marker = `${SENTINEL}:${Date.now()}:${Math.random().toString(36).slice(2, 8)}`;

  try {
    let captured = await readCopiedText(clipboard, marker, copy, waitMs);
    if (!captured && allowSelectAll && selectAllCopy) {
      captured = await readCopiedText(clipboard, marker, selectAllCopy, waitMs + 30);
    }
    if (!captured) {
      return { ok: false, text: '', saved };
    }
    return { ok: true, text: captured, fromUia: false, saved };
  } finally {
    restoreClipboard(clipboard, saved);
  }
}

function isSameTranslation(sourceText, translatedText) {
  return String(sourceText || '').trim() === String(translatedText || '').trim();
}

/**
 * Smart Reply Draft / Selection Flow:
 * - Read-only focus (e.g., incoming WhatsApp message bubble): never pastes or fakes "Draft translated";
 *   returns { ok: true, mode: 'readonly_fallback', text } so caller opens the Floating Translation Card.
 * - Editable focus: captures selection (or Ctrl+A fallback), verifies non-empty and non-identical translation,
 *   pastes into verified target window, waits >= 180ms before restoring clipboard, and only then reports done.
 */
async function runReplyDraftFlow({
  clipboard,
  copy,
  selectAllCopy,
  paste,
  translate,
  onStatus,
  isEditable = true,
  uiaSelectedText = '',
  targetLangName = '',
  waitMs = DEFAULT_COPY_WAIT_MS,
  pasteRestoreDelayMs = DEFAULT_PASTE_RESTORE_DELAY_MS
}) {
  // Never try to replace/paste inside read-only controls; hand off to Floating Translation Card.
  if (!isEditable) {
    const cap = await captureSelectedOrAllText({
      clipboard,
      copy,
      uiaSelectedText,
      allowSelectAll: false,
      waitMs
    });
    if (!cap.ok || !cap.text.trim()) {
      return { ok: false, reason: 'empty', error: 'No text to translate' };
    }
    return { ok: true, mode: 'readonly_fallback', text: cap.text.trim() };
  }

  const saved = snapshotClipboard(clipboard);
  const marker = `${SENTINEL}:${Date.now()}:${Math.random().toString(36).slice(2, 8)}`;

  try {
    let rawText = typeof uiaSelectedText === 'string' && uiaSelectedText.trim() ? uiaSelectedText : '';
    if (!rawText) {
      rawText = await readCopiedText(clipboard, marker, copy, waitMs);
    }
    if (!rawText && selectAllCopy) {
      rawText = await readCopiedText(clipboard, marker, selectAllCopy, waitMs + 35);
    }

    if (!rawText || !rawText.trim()) {
      restoreClipboard(clipboard, saved);
      return { ok: false, reason: 'empty', error: 'No text to translate' };
    }

    onStatus?.({ phase: 'loading', text: 'Translating draft…' });
    const result = await translate(rawText.trim());
    if (!result || !result.ok || !result.translation) {
      restoreClipboard(clipboard, saved);
      return { ok: false, reason: 'translate_error', error: result?.error || 'Translation unavailable' };
    }

    if (isSameTranslation(rawText, result.translation)) {
      restoreClipboard(clipboard, saved);
      const msg = targetLangName ? `Already in ${targetLangName}` : 'Already in target language';
      return { ok: false, reason: 'same_language', error: msg };
    }

    const finalText = preserveEdgeWhitespace(rawText, result.translation);
    clipboard.writeText(finalText);
    await delay(30);
    await paste();

    // Enforce >= 180ms delay so slow Electron apps finish reading pasted clipboard content.
    const safeRestoreDelay = Math.max(180, Number(pasteRestoreDelayMs) || DEFAULT_PASTE_RESTORE_DELAY_MS);
    await delay(safeRestoreDelay);
    restoreClipboard(clipboard, saved);

    onStatus?.({ phase: 'done', text: '✓ Draft translated' });
    return { ok: true, mode: 'replaced', translation: finalText, result };
  } catch (err) {
    restoreClipboard(clipboard, saved);
    return { ok: false, reason: 'error', error: err?.message || 'Draft translation failed' };
  }
}

module.exports = {
  DEFAULT_COPY_WAIT_MS,
  DEFAULT_PASTE_RESTORE_DELAY_MS,
  snapshotClipboard,
  restoreClipboard,
  preserveEdgeWhitespace,
  isSameTranslation,
  captureSelectedOrAllText,
  runReplyDraftFlow
};
