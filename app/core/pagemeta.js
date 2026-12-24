// Reads a series' name and cover from a pasted link and its page, and decides whether two names are the same series.
// Used by data/lookup.js. Pure: it is given text, it never fetches. No screen, no network.

import { plain } from './search.js';

const NOISE = /\b(read|online|free|raw|english|chapters?|all chapters|manga|manhwa|manhua|webtoon|comic|scans?)\b/gi;
const SITE_ART = /logo|favicon|placeholder|no[-_]?image|default[-_]?(cover|thumb)|topmanhua\.png/i;

/** A name made comparable: "&" is "and", then the same rules as search. */
export function nameKey(text) {
  return plain(String(text ?? '').replace(/&/g, ' and ')).replace(/^(the|a|an) /, '').replace(/ /g, '');
}

/** True when any of the other names is the same series name as title. Never true for empty text. */
export function sameName(title, others) {
  const key = nameKey(title);
  return key !== '' && others.some((o) => nameKey(o) === key);
}

/** Turns the few HTML escapes that appear in titles back into characters. */
function unescapeHtml(text) {
  const named = { amp: '&', quot: '"', apos: "'", lt: '<', gt: '>', nbsp: ' ' };
  return text.replace(/&(#x?[0-9a-f]+|[a-z]+);/gi, (all, code) => {
    if (code[0] !== '#') return named[code.toLowerCase()] ?? all;
    const n = code[1] === 'x' || code[1] === 'X' ? parseInt(code.slice(2), 16) : Number(code.slice(1));
    return n > 0 && n <= 0x10ffff ? String.fromCodePoint(n) : all;
  });
}

/** One meta tag's content, whichever order its attributes are written in. Result: text or ''. */
function meta(html, property) {
  for (const tag of html.match(/<meta\b[^>]{0,2000}>/gi) ?? []) {
    if (!new RegExp(`(property|name)\\s*=\\s*["']${property}["']`, 'i').test(tag)) continue;
    const content = tag.match(/content\s*=\s*"([^"]*)"/i) ?? tag.match(/content\s*=\s*'([^']*)'/i);
    if (content) return unescapeHtml(content[1]).trim();
  }
  return '';
}

/** Removes site names and words like "Read ... Online" from a page title. Result: the series name, possibly ''. */
export function cleanTitle(text, siteName = '') {
  let t = String(text ?? '').split(/\s+[|•»]\s+|\s+[-–—]\s+(?=[^-–—]*$)/)[0];
  if (siteName) t = t.split(siteName).join(' ');
  t = t.replace(/^\s*read\s+/i, '').replace(/\s+(manga|manhwa|manhua|webtoon)?\s*(online|free|english|raw)\b.*$/i, '')
    .replace(/\s+(manga|manhwa|manhua|webtoon|chapters?\s*\d*)\s*$/i, '');
  return t.replace(/\s+/g, ' ').trim();
}

/** A name guessed from the last part of a link: ".../keeper-of-embers/" gives "Keeper Of Embers". '' when it is only a number or an ID. */
export function titleFromUrl(url) {
  let parts;
  try { parts = new URL(url).pathname.split('/').filter(Boolean); } catch { return ''; }
  let last = parts.at(-1) ?? '';
  if (/^(chapter|ch|episode)?[-_]?\d+(\.\d+)?$/i.test(last)) last = parts.at(-2) ?? '';
  try { last = decodeURIComponent(last); } catch { /* keep as written */ }
  last = last.replace(/\.(html?|php)$/i, '').replace(/-[0-9a-f]{6,}$/i, '').replace(/^\d+[-_]/, '');
  if (/^[0-9a-f-]{20,}$/i.test(last) || !/[a-z]/i.test(last)) return '';
  return last.split(/[-_+]+/).filter(Boolean).map((w) => w[0].toUpperCase() + w.slice(1)).join(' ');
}

/** Words of a name that identify it, without filler. */
function words(text) {
  return plain(String(text).replace(/&/g, ' and ').replace(NOISE, ' ')).split(' ').filter((w) => w.length > 2 && w !== 'the' && w !== 'and');
}

/** True when a page title and a link clearly talk about the same series (most words shared). */
export function agrees(a, b) {
  const left = words(a), right = new Set(words(b));
  if (!left.length || !right.size) return false;
  const shared = left.filter((w) => right.has(w)).length;
  return shared / Math.max(left.length, right.size) >= 0.6;
}

/** True for a picture that is the website's own artwork rather than a series cover. */
export function isSiteArt(url) {
  return SITE_ART.test(String(url ?? ''));
}

/**
 * What a series page says about itself. Input: its HTML and its address.
 * Result: { title, cover }: cover only an https series picture, title possibly ''.
 */
export function readPage(html, pageUrl) {
  const text = String(html ?? '').slice(0, 1_500_000);
  const site = meta(text, 'og:site_name');
  const raw = meta(text, 'og:title') || unescapeHtml(text.match(/<title[^>]*>([^<]{1,300})<\/title>/i)?.[1] ?? '');
  let cover = '';
  try {
    const url = new URL(meta(text, 'og:image') || meta(text, 'twitter:image'), pageUrl);
    if (url.protocol === 'https:' && !isSiteArt(url.href) && url.pathname !== '/') cover = url.href;
  } catch { /* no usable picture */ }
  return { title: cleanTitle(raw, site), cover };
}
