// Saves, shares and picks files for Backup, Account export and Background.

import { androidPlugin, isAndroid } from './android.js';

/** Indicates whether the page has a system text share route. Copy is available separately. */
export function canShareText() {
  return isAndroid()
    ? Boolean(androidPlugin('MangaFiles')?.shareText)
    : typeof globalThis.navigator?.share === 'function';
}

/** Opens the system chooser for plain text and resolves quietly if the user cancels. */
export async function sharePlainText(text) {
  if (isAndroid()) return androidPlugin('MangaFiles')?.shareText?.({ text });
  try {
    await globalThis.navigator?.share?.({ text });
  } catch (error) {
    if (error?.name !== 'AbortError') throw error;
  }
}

/** Saves text through Android's picker or downloads it on web. Returns false on cancellation. */
export async function saveTextFile(filename, text, mime = 'application/json') {
  if (isAndroid()) {
    const files = androidPlugin('MangaFiles');
    if (!files) throw new Error('The Android file picker is unavailable.');
    return (await files.save({ filename, text: String(text), mime })).ok;
  }
  const blob = new Blob([String(text)], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
  return true;
}

/** Opens a JSON share sheet. Android confirms launch. Browsers return false if unsupported or cancelled. */
export async function shareBackupFile(filename, text) {
  if (isAndroid()) {
    return (await androidPlugin('MangaFiles')?.share({ filename, text: String(text) }))?.ok ?? false;
  }
  if (typeof File === 'undefined' || !globalThis.navigator?.share) return false;
  const files = [new File([String(text)], filename, { type: 'application/json' })];
  if (!navigator.canShare?.({ files })) return false;
  try {
    await navigator.share({ files });
    return true;
  } catch (error) {
    if (error?.name === 'AbortError') return false;
    throw error;
  }
}

/** Opens the system file picker and resolves to { name, text } or null if cancelled. */
export async function pickTextFile(accept = '.json,application/json') {
  if (isAndroid()) {
    const files = androidPlugin('MangaFiles');
    if (!files) throw new Error('The Android file picker is unavailable.');
    const picked = await files.pick({ accept });
    return picked.cancelled ? null : picked;
  }
  return new Promise((resolve) => {
    const input = document.createElement('input');
    input.type = 'file';
    input.accept = accept;
    let done = false;
    /** Finishes once and cleans up. */
    const finish = (val) => { if (!done) { done = true; input.remove(); resolve(val); } };
    input.addEventListener('change', async () => {
      const file = input.files?.[0];
      if (!file) { finish(null); return; }
      try { finish({ name: file.name, text: await file.text() }); }
      catch { finish(null); }
    });
    input.addEventListener('cancel', () => finish(null));
    input.click();
  });
}

/** Opens an image picker and resolves to { name, dataUrl } or null if cancelled or unreadable. */
export function pickImageFile() {
  return new Promise((resolve) => {
    const input = document.createElement('input');
    input.type = 'file';
    input.accept = 'image/*';
    let done = false;
    /** Finishes once and cleans up. */
    const finish = (val) => { if (!done) { done = true; input.remove(); resolve(val); } };
    input.addEventListener('change', () => {
      const file = input.files?.[0];
      if (!file) { finish(null); return; }
      const reader = new FileReader();
      reader.onload = () => finish(typeof reader.result === 'string' && reader.result.startsWith('data:image/') ? { name: file.name, dataUrl: reader.result } : null);
      reader.onerror = () => finish(null);
      reader.readAsDataURL(file);
    });
    input.addEventListener('cancel', () => finish(null));
    input.click();
  });
}
