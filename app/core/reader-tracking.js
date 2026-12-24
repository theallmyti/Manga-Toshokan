// Guesses the chapter number of the page open in the reader and remembers the last page per series.
// Used by screens/reader.js. Pure: no network, no storage, no DOM; everything here stays on the phone.

import { MAX_CHAPTER, tidy } from './chapters.js';

/** Most series whose last page is remembered; the oldest is dropped first. */
export const MAX_LAST_PAGES = 200;

// These two patterns are the ones inside extractBrowserPage (core/browser-chapters.js); a test keeps them identical.
export const TEXT_RE = /(?:^|[\s\-\u2013\u2014:|/\[(#])(?:chapter|chap|ch\.?|episode|ep\.?)\s*[:.#\-_]?\s*(\d{1,6}(?:\.\d{1,3})?)(?=$|[\s\-\u2013\u2014:|/\])!,])/i;
export const HREF_RE = /(?:^|[/_-])(?:chapter|chap|ch|episode|ep)[-_/.]?(\d{1,6}(?:\.\d{1,3})?)(?=$|[/_.\-?#])/i;

/** Parses a strict non-negative chapter number with up to 3 decimals, or returns null. */
function strictNum(raw) {
  const s = String(raw ?? '').trim();
  if (!/^\d{1,6}(?:\.\d{1,3})?$/.test(s)) return null;
  const n = Math.round(Number(s) * 1000) / 1000;
  return Number.isFinite(n) && n >= 0 && n <= MAX_CHAPTER ? n : null;
}

/**
 * Guesses the chapter shown by a page from its address first, then its title.
 * Input: page url and title (either may be empty). Result: a chapter number, or null when nothing clear is found.
 * A wrong guess only ever shows a suggestion the user can ignore; nothing is saved without a tap.
 */
export function guessChapter(url, title) {
  try {
    const u = new URL(String(url ?? ''));
    if (u.protocol === 'https:' || u.protocol === 'http:') {
      for (const key of ['chapter', 'ch']) {
        const fromQuery = strictNum(u.searchParams.get(key));
        if (fromQuery !== null) return fromQuery;
      }
      const fromPath = HREF_RE.exec(u.pathname);
      if (fromPath && strictNum(fromPath[1]) !== null) return strictNum(fromPath[1]);
    }
  } catch { /* not a readable address, try the title */ }
  const text = String(title ?? '').replace(/\s+/g, ' ').trim();
  const fromTitle = text ? TEXT_RE.exec(text) : null;
  return fromTitle ? strictNum(fromTitle[1]) : null;
}

/**
 * Decides whether to offer "Mark as read": only when a guessed chapter is above the saved chapter.
 * Input: guess (number or null), saved chapter (number). Result: the chapter to offer, or null.
 */
export function suggestChapter(guess, saved) {
  if (typeof guess !== 'number' || !Number.isFinite(guess)) return null;
  const have = Number.isFinite(Number(saved)) ? Number(saved) : 0;
  return guess > have ? tidy(guess) : null;
}

/** Series details for the reader's bottom sheet; short text and numbers only. */
export const SERIES_TITLE_MAX = 200;

/**
 * Builds the series details sent to the native reader sheet.
 * Input: a library entry, the status labels (id to text) and the detected chapter (number or null).
 * Result: { title, status, chapter, detected, cover } or null for a private or missing entry, so private series
 * never send their title, cover or progress to native. detected is 0 when no chapter above the saved one was seen.
 */
export function readerSeries(entry, labels = {}, detected = null) {
  if (!entry || entry.private) return null;
  const chapter = Number(entry.chapter);
  return {
    title: String(entry.title ?? '').replace(/\s+/g, ' ').trim().slice(0, SERIES_TITLE_MAX),
    status: String(labels[entry.status] ?? '').slice(0, 40),
    chapter: Number.isFinite(chapter) && chapter >= 0 ? tidy(chapter) : 0,
    detected: typeof detected === 'number' && Number.isFinite(detected) && detected > 0 ? tidy(detected) : 0,
    cover: typeof entry.cover === 'string' && /^https:\/\//i.test(entry.cover) ? entry.cover.slice(0, 2000) : '',
  };
}

/** The saved chapter plus one, which the sheet's "+1" button marks as read. */
export function nextChapter(saved) {
  const have = Number(saved);
  return tidy((Number.isFinite(have) && have >= 0 ? have : 0) + 1);
}

/** Reads the saved map (entry id to page address) from text, dropping anything malformed or unsafe. */
export function parseLastPages(text) {
  let raw;
  try { raw = JSON.parse(text); } catch { return {}; }
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {};
  const out = {};
  for (const [id, url] of Object.entries(raw)) {
    if (typeof id === 'string' && id && typeof url === 'string' && /^https?:\/\//i.test(url)) out[id] = url;
  }
  return trimPages(out);
}

/** Keeps only the newest MAX_LAST_PAGES entries; object key order is oldest first. */
function trimPages(map) {
  const keys = Object.keys(map);
  if (keys.length <= MAX_LAST_PAGES) return map;
  const out = {};
  for (const id of keys.slice(keys.length - MAX_LAST_PAGES)) out[id] = map[id];
  return out;
}

/** Returns a new map with this series moved to the newest place; the oldest fall off beyond the cap. */
export function rememberPage(map, id, url) {
  if (typeof id !== 'string' || !id || typeof url !== 'string' || !/^https?:\/\//i.test(url)) return map;
  const next = { ...map };
  delete next[id];
  next[id] = url;
  return trimPages(next);
}
