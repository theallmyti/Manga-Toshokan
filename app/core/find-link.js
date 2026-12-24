// Finds a Comix or Aqua Manga link for a series that has none: which pages to open, and which page the person landed on to save.
// Used by screens/reader.js (open order and saving the link). Pure: no screen, no network, no Comix API.

import { COMIX_DOMAINS, readingLinks } from './reading-links.js';
import { cleanTitle, sameName } from './pagemeta.js';

const COMIX = /(^|\.)comix\.[a-z]+$/i;
const AQUA = /(^|\.)(aquamanga|aquareader)\.[a-z]+$/i;
const MANGADEX = /(^|\.)mangadex\.org$/i;
/** Longest title put into a search address. */
export const MAX_SEARCH_TITLE = 120;

/** Lowercase host of a link, or '' when it is not a readable web link. */
function hostOf(url) {
  try { return new URL(url).hostname.toLowerCase(); } catch { return ''; }
}

/** Title shortened to MAX_SEARCH_TITLE characters, trimmed; '' when there is nothing to search for. */
function searchText(title) {
  return String(title ?? '').replace(/\s+/g, ' ').trim().slice(0, MAX_SEARCH_TITLE).trim();
}

/** Comix search pages for a title, one per official domain, best first ([] for an empty title). Comix's real search route is /browse. */
export function comixSearchUrls(title) {
  const q = searchText(title);
  return q ? COMIX_DOMAINS.map((d) => `https://${d}/browse?keyword=${encodeURIComponent(q)}`) : [];
}

/** The Aqua Manga search page for a title, or '' for an empty title. */
export function aquaSearchUrl(title) {
  const q = searchText(title);
  return q ? `https://aquamanga.io/?s=${encodeURIComponent(q)}&post_type=wp-manga` : '';
}

/** True for a Comix search page (these are never remembered as the last page). */
export function isSearchPage(url) {
  try {
    const u = new URL(url);
    return (COMIX.test(u.hostname) && /^\/browse\/?$/.test(u.pathname) && u.searchParams.has('keyword'))
      || (AQUA.test(u.hostname) && u.searchParams.get('post_type') === 'wp-manga' && u.searchParams.has('s'));
  } catch { return false; }
}

/**
 * Pages to open for a tracked series, best first, without repeats. Same as readingLinks, but with no Comix link
 * the Comix search comes first, and with no Aqua link the Aqua search sits after the Aqua slot (before MangaDex).
 * Private series get no search pages, so their titles are never sent to a site. Result: [url].
 */
export function openOrder(entry) {
  const links = readingLinks(entry).map((l) => l.url);
  const has = (re) => links.some((u) => re.test(hostOf(u)));
  if (entry?.private) return links;
  const comix = links.filter((u) => COMIX.test(hostOf(u)));
  const aqua = links.filter((u) => AQUA.test(hostOf(u)));
  const rest = links.filter((u) => !COMIX.test(hostOf(u)) && !AQUA.test(hostOf(u)));
  const dex = rest.filter((u) => MANGADEX.test(hostOf(u)));
  const other = rest.filter((u) => !MANGADEX.test(hostOf(u)));
  const out = [
    ...(has(COMIX) ? comix : comixSearchUrls(entry?.title)),
    ...(has(AQUA) ? aqua : [aquaSearchUrl(entry?.title)].filter(Boolean)),
    ...dex, ...other,
  ];
  return [...new Set(out)];
}

/**
 * Recognises a Comix or Aqua series page, or a chapter page of one, and gives the series page address.
 * Comix: /title/<id>-<slug> (chapters: /title/<id>-<slug>/<n>-chapter-<n>). Aqua: /manga/<slug>/ (chapters: /manga/<slug>/chapter-<n>/).
 * Result: { site: 'Comix' | 'Aqua Manga', url } or null.
 */
export function seriesPageOf(url) {
  let u;
  try { u = new URL(url); } catch { return null; }
  if (u.protocol !== 'https:') return null;
  const parts = u.pathname.split('/').filter(Boolean);
  if (COMIX.test(u.hostname) && parts[0] === 'title' && /^[a-z0-9]+(-[a-z0-9-]*)?$/i.test(parts[1] ?? '') && parts.length <= 3) {
    return { site: 'Comix', url: `https://${u.hostname}/title/${parts[1]}` };
  }
  if (AQUA.test(u.hostname) && parts[0] === 'manga' && /^[a-z0-9-]+$/i.test(parts[1] ?? '') && parts[1] !== 'feed'
    && (parts.length === 2 || (parts.length === 3 && /^chapter-/i.test(parts[2])))) {
    return { site: 'Aqua Manga', url: `https://${u.hostname}/manga/${parts[1]}/` };
  }
  return null;
}

/**
 * Decides whether the page the person is on should be saved as a link of the series.
 * Input: the series { title, aliases, private, url, sources } and the page { url, title }.
 * Saves only when the page is a series or chapter page whose name matches the series, and the series has no link
 * on that site yet (a link the person set is never replaced). Result: { site, url } or null.
 */
export function linkToSave(entry, page) {
  if (!entry || entry.private || !page) return null;
  const found = seriesPageOf(page.url);
  if (!found) return null;
  const re = found.site === 'Comix' ? COMIX : AQUA;
  if (readingLinks(entry).some((l) => re.test(hostOf(l.url)))) return null;
  const names = [entry.title, ...(entry.aliases ?? [])].filter((n) => typeof n === 'string' && n.trim());
  const raw = String(page.title ?? '');
  if (!names.length || !raw.trim()) return null;
  return sameName(raw, names) || sameName(cleanTitle(raw), names) ? found : null;
}
