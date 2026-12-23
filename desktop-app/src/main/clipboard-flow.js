'use strict';

const SENTINEL = '__VT_CLIP_EMPTY__';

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

async function captureSelectedOrAllText({ clipboard, copy, selectAllCopy, allowSelectAll = false, waitMs = 90 }) {
  const saved = snapshotClipboard(clipboard);
  const marker = `${SENTINEL}:${Date.now()}:${Math.random().toString(36).slice(2, 8)}`;
  let restored = false;

  try {
    clipboard.writeText(marker);
    await copy();
    await delay(waitMs);
    let captured = clipboard.readText();

    if ((!captured || captured === marker) && allowSelectAll && selectAllCopy) {
      clipboard.writeText(marker);
      await selectAllCopy();
      await delay(waitMs + 30);
      captured = clipboard.readText();
    }

    if (!captured || captured === marker) {
      return { ok: false, text: '', saved };
    }
    return { ok: true, text: captured, saved };
  } catch (err) {
    restoreClipboard(clipboard, saved);
    restored = true;
    throw err;
  } finally {
    if (!restored && allowSelectAll === false) {
      restoreClipboard(clipboard, saved);
    }
  }
}

/**
 * Full safe clipboard round-trip for Reply Drafter (Ctrl+Shift+Space):
 * save clipboard -> copy selection (or select-all fallback) -> translate -> paste -> restore clipboard.
 */
async function runReplyDraftFlow({
  clipboard,
  copy,
  selectAllCopy,
  paste,
  translate,
  onStatus,
  waitMs = 90,
  pasteRestoreDelayMs = 260
}) {
  const saved = snapshotClipboard(clipboard);
  const marker = `${SENTINEL}:${Date.now()}:${Math.random().toString(36).slice(2, 8)}`;

  try {
    clipboard.writeText(marker);
    await copy();
    await delay(waitMs);
    let rawText = clipboard.readText();

    // If nothing was highlighted inside the chat input, select all text inside the focused input box.
    if ((!rawText || rawText === marker) && selectAllCopy) {
      clipboard.writeText(marker);
      await selectAllCopy();
      await delay(waitMs + 30);
      rawText = clipboard.readText();
    }

    if (!rawText || rawText === marker || !rawText.trim()) {
      restoreClipboard(clipboard, saved);
      return { ok: false, reason: 'empty', error: 'Focus a reply box or select text' };
    }

    // Restore original clipboard immediately if translation fails; keep translating cleanly.
    onStatus?.({ phase: 'loading', text: 'Translating draft…' });
    const result = await translate(rawText.trim());
    if (!result || !result.ok || !result.translation) {
      restoreClipboard(clipboard, saved);
      return { ok: false, reason: 'translate_error', error: result?.error || 'Translation unavailable' };
    }

    const finalText = preserveEdgeWhitespace(rawText, result.translation);
    clipboard.writeText(finalText);
    await delay(25);
    await paste();
    await delay(pasteRestoreDelayMs);
    restoreClipboard(clipboard, saved);

    onStatus?.({ phase: 'done', text: '✓ Draft translated' });
    return { ok: true, translation: finalText, result };
  } catch (err) {
    restoreClipboard(clipboard, saved);
    return { ok: false, reason: 'error', error: err?.message || 'Draft translation failed' };
  }
}

module.exports = {
  snapshotClipboard,
  restoreClipboard,
  preserveEdgeWhitespace,
  captureSelectedOrAllText,
  runReplyDraftFlow
};
