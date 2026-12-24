// In-app browser verification and chapter checks on Android. No-op with { available: false } on web/demo.
// Used by foreground and manual chapter checking flows to handle sites needing JS or user verification.

import { parsePublicHttpsUrl } from '../core/addresses.js';
import { MAX_CHAPTER, tidy } from '../core/chapters.js';
import { androidPlugin } from './android.js';

const MAX_CHAPTERS = 300;

/** Filters and bounds extracted chapters to finite numbers, public https URLs, and at most 300 unique chapters. */
function sanitiseChapters(raw) {
  if (!Array.isArray(raw)) return [];
  const out = [];
  const seen = new Set();
  for (const item of raw) {
    if (!item || typeof item !== 'object') continue;
    const num = item.chapter;
    if (typeof num !== 'number' || !Number.isFinite(num) || num < 0 || num > MAX_CHAPTER) continue;
    const chapter = tidy(num);
    if (seen.has(chapter)) continue;
    const url = parsePublicHttpsUrl(item.url);
    if (!url) continue;
    seen.add(chapter);
    const text = typeof item.text === 'string' ? item.text.trim().slice(0, 200) : '';
    out.push({ chapter, url, text });
    if (out.length >= MAX_CHAPTERS) break;
  }
  return out;
}

/** Normalises a machine-readable reason code from native. */
function sanitiseReason(value) {
  return typeof value === 'string' ? value.trim().slice(0, 64) : '';
}

/** Normalises a page title returned by native. */
function sanitiseTitle(value) {
  return typeof value === 'string' ? value.trim().slice(0, 300) : '';
}

/** True when the native MangaBrowser plugin is available on this device. */
export function canCheckInBrowser() {
  return Boolean(androidPlugin('MangaBrowser'));
}

/**
 * Loads one public https series page in Android's in-app WebView and extracts chapter links.
 * Rejects bad URLs before calling native; returns `{ available: false }` on web/demo.
 */
export async function checkInBrowser(url) {
  const safeUrl = parsePublicHttpsUrl(url);
  const plugin = androidPlugin('MangaBrowser');
  if (!plugin) {
    return {
      available: false,
      ok: false,
      blocked: false,
      reason: safeUrl ? 'unavailable' : 'bad_url',
      title: '',
      chapters: [],
    };
  }
  if (!safeUrl) {
    return {
      available: true,
      ok: false,
      blocked: false,
      reason: 'bad_url',
      title: '',
      chapters: [],
    };
  }
  try {
    const res = await plugin.check({ url: safeUrl });
    const blocked = Boolean(res?.blocked);
    const reason = sanitiseReason(res?.reason) || (blocked ? 'bot_check' : '');
    const chapters = blocked ? [] : sanitiseChapters(res?.chapters);
    return {
      available: true,
      ok: !blocked && !reason,
      blocked,
      reason,
      title: sanitiseTitle(res?.title),
      chapters,
    };
  } catch {
    return {
      available: true,
      ok: false,
      blocked: false,
      reason: 'failed',
      title: '',
      chapters: [],
    };
  }
}

/**
 * Opens the visible in-app verification sheet so the user can pass a browser check themselves.
 * Rejects bad URLs before calling native; returns `{ available: false }` on web/demo.
 */
export async function openVerification(url) {
  const safeUrl = parsePublicHttpsUrl(url);
  const plugin = androidPlugin('MangaBrowser');
  if (!plugin) {
    return {
      available: false,
      ok: false,
      verified: false,
      cancelled: false,
      reason: safeUrl ? 'unavailable' : 'bad_url',
      title: '',
      chapters: [],
    };
  }
  if (!safeUrl) {
    return {
      available: true,
      ok: false,
      verified: false,
      cancelled: false,
      reason: 'bad_url',
      title: '',
      chapters: [],
    };
  }
  try {
    const res = await plugin.open({ url: safeUrl });
    const verified = Boolean(res?.verified);
    const cancelled = Boolean(res?.cancelled);
    const reason = sanitiseReason(res?.reason);
    const ok = res?.ok !== undefined ? Boolean(res.ok) : (!cancelled && !reason);
    return {
      available: true,
      ok,
      verified,
      cancelled,
      reason,
      title: sanitiseTitle(res?.title),
      chapters: sanitiseChapters(res?.chapters),
    };
  } catch {
    return {
      available: true,
      ok: false,
      verified: false,
      cancelled: false,
      reason: 'failed',
      title: '',
      chapters: [],
    };
  }
}
