// Full-screen in-app reader on Android: a full-bleed WebView with floating controls and a series bottom sheet, opened through the MangaBrowser plugin.
// Used by screens/reader.js. On web/demo canReadInApp() is false and callers open the phone browser instead.

import { isSafeUrl } from './links.js';
import { androidPlugin } from './android.js';

/** Returns a page address only when it is a safe http(s) link, else ''. */
function cleanUrl(value) {
  return typeof value === 'string' && isSafeUrl(value) ? value.trim().slice(0, 2000) : '';
}

/** Returns a page title trimmed to a sane length. */
function cleanTitle(value) {
  return typeof value === 'string' ? value.replace(/\s+/g, ' ').trim().slice(0, 300) : '';
}

/** True when the Android shell has the MangaBrowser plugin that provides the reader. */
export function canReadInApp() {
  return Boolean(androidPlugin('MangaBrowser'));
}

/**
 * Opens one web page in the reader and resolves when the user closes it.
 * Input: url (http or https only, refused before native sees it) and handlers:
 *   onPage({ url, title }) after each page change, onMark(chapter) when the sheet's primary button is tapped,
 *   onSet(chapter) when the person types a chapter in the sheet's "Set chapter" dialog,
 *   series (optional): { title, status, chapter, detected, cover } for the bottom sheet; omit it for private series.
 *   fallbacks (optional): other http(s) links the reader opens in order when this site does not answer at all.
 * Result: { opened, url, title } where url/title describe the last page seen; { opened: false, reason } when it cannot open,
 * so the caller can fall back to the phone browser. Never rejects.
 */
export async function openReader(url, { onPage, onMark, onSet, series, fallbacks } = {}) {
  const safe = cleanUrl(url);
  if (!safe) return { opened: false, reason: 'bad_url', url: '', title: '' };
  const plugin = androidPlugin('MangaBrowser');
  if (!plugin) return { opened: false, reason: 'unavailable', url: '', title: '' };
  const handles = [];
  try {
    if (typeof plugin.addListener === 'function') {
      handles.push(await plugin.addListener('readerPage', (e) => {
        const pageUrl = cleanUrl(e?.url);
        if (pageUrl) onPage?.({ url: pageUrl, title: cleanTitle(e?.title) });
      }));
      handles.push(await plugin.addListener('readerMark', (e) => {
        const chapter = Number(e?.chapter);
        if (Number.isFinite(chapter)) onMark?.(chapter);
      }));
      handles.push(await plugin.addListener('readerSet', (e) => {
        const chapter = Number(e?.chapter);
        if (Number.isFinite(chapter)) onSet?.(chapter);
      }));
    }
    const args = { url: safe };
    const details = cleanSeries(series);
    if (details) args.series = details;
    const others = Array.isArray(fallbacks) ? fallbacks.map(cleanUrl).filter((u) => u && u !== safe).slice(0, 8) : [];
    if (others.length) args.fallbacks = others;
    const res = await plugin.read(args);
    if (res?.opened === false) return { opened: false, reason: String(res.reason || 'failed').slice(0, 64), url: '', title: '' };
    return { opened: true, url: cleanUrl(res?.url), title: cleanTitle(res?.title) };
  } catch {
    return { opened: false, reason: 'failed', url: '', title: '' };
  } finally {
    for (const handle of handles) {
      try { await handle?.remove?.(); } catch { /* listener already gone */ }
    }
  }
}

/** Keeps only the text and numbers the sheet needs; null when there is nothing to show. */
function cleanSeries(series) {
  if (!series || typeof series !== 'object' || typeof series.title !== 'string') return null;
  const num = (v) => (Number.isFinite(Number(v)) && Number(v) >= 0 ? Number(v) : 0);
  return {
    title: cleanTitle(series.title).slice(0, 200),
    status: typeof series.status === 'string' ? series.status.slice(0, 40) : '',
    chapter: num(series.chapter),
    detected: num(series.detected),
    cover: typeof series.cover === 'string' && /^https:\/\//i.test(series.cover) ? series.cover.slice(0, 2000) : '',
  };
}

/** Updates the open reader's sheet: saved chapter, status and the newer chapter found on the page (0 for none). Never rejects. */
export async function setReaderSeries(series) {
  const plugin = androidPlugin('MangaBrowser');
  const details = cleanSeries(series);
  if (!plugin || !details) return;
  try {
    await plugin.setSeries({ status: details.status, chapter: details.chapter, detected: details.detected });
  } catch { /* the reader may have closed */ }
}
