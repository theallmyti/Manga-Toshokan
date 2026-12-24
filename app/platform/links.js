// Validates and opens external links from Library, Updates, For You and Add/Edit.

import { androidPlugin, isAndroid } from './android.js';

/** Parses absolute web links consistently for both the WebView and Android. Returns null on invalid input. */
function parseLink(url) {
  if (typeof url !== 'string') return null;
  const text = url.trim();
  const authority = /^https?:\/\/([^/?#]+)/i.exec(text)?.[1];
  if (!authority || /[\\\u0000-\u001f\u007f]/.test(text) || authority.includes('@')) return null;
  try {
    const link = new URL(text);
    return link.hostname && !link.username && !link.password ? link : null;
  } catch {
    return null;
  }
}

/** Returns true for an absolute HTTP(S) link without user credentials. */
export function isSafeUrl(url) {
  return Boolean(parseLink(url));
}

/** Returns a safe href string ('#' when unsafe so javascript: links can never run). */
export function safeHref(url) {
  return parseLink(url)?.href ?? '#';
}

/** Opens an external site safely in a new tab/window; returns { opened, reason }. */
export function openExternal(url) {
  const link = parseLink(url);
  if (!link) return { opened: false, reason: 'Unsafe link refused.' };
  if (isAndroid()) {
    const links = androidPlugin('MangaLinks');
    const failed = { opened: false, reason: 'No app could open this link.' };
    return links ? links.open({ url: link.href }).catch(() => failed) : Promise.resolve(failed);
  }
  if (typeof window !== 'undefined' && typeof window.open === 'function') {
    window.open(link.href, '_blank', 'noopener,noreferrer');
    return { opened: true };
  }
  return { opened: false, reason: 'External links are unavailable.' };
}
