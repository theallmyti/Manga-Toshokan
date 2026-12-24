// Finds a series already in the library (or in Trash) before the same one is added again.
// Used by the Add screen and For You. Pure: it is given lists, no screen, no network.

import { sameName } from './pagemeta.js';

/** The MangaDex ID inside a link, or ''. */
function mdId(url) {
  return String(url ?? '').match(/^https:\/\/(?:www\.)?mangadex\.org\/title\/([0-9a-f-]{36})/i)?.[1]?.toLowerCase() ?? '';
}

/** A link made comparable: no scheme, "www.", query, fragment or trailing slash; lower case. '' when it is not a link. */
export function linkKey(url) {
  const text = String(url ?? '').trim();
  if (!/^https?:\/\//i.test(text)) return '';
  return text.replace(/^https?:\/\/(www\.)?/i, '').replace(/[?#].*$/, '').replace(/\/+$/, '').toLowerCase();
}

/** Every saved link of an entry or candidate: its own link and each source's link. */
function linksOf(item) {
  return [item.url, ...(item.sources ?? []).map((s) => s?.url)].filter(Boolean);
}

/** Every name of an entry or candidate: title and aliases. */
function namesOf(item) {
  return [item.title, ...(item.aliases ?? [])].filter(Boolean);
}

/** Why two series are the same: 'link', 'mangadex' or 'name'; '' when they are not clearly the same. */
function reason(entry, candidate) {
  const keys = new Set(linksOf(entry).map(linkKey).filter(Boolean));
  if (linksOf(candidate).map(linkKey).some((k) => k && keys.has(k))) return 'link';
  const ids = new Set(linksOf(entry).map(mdId).filter(Boolean));
  if (linksOf(candidate).map(mdId).some((k) => k && ids.has(k))) return 'mangadex';
  const mine = namesOf(entry);
  return namesOf(candidate).some((n) => sameName(n, mine)) ? 'name' : '';
}

/**
 * Looks for the candidate among saved series. Input: { entries, trash } (private series must not be passed) and
 * the candidate { title, aliases, url, sources }. Result: { entry, inTrash, why } for the first match, library before Trash, or null.
 * An entry never matches itself when the candidate has the same id.
 */
export function findDuplicate({ entries = [], trash = [] }, candidate) {
  if (!candidate) return null;
  for (const [list, inTrash] of [[entries, false], [trash, true]]) {
    for (const entry of list) {
      if (!entry || (candidate.id && entry.id === candidate.id)) continue;
      const why = reason(entry, candidate);
      if (why) return { entry, inTrash, why };
    }
  }
  return null;
}
