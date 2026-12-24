// Chooses which saved link to open when a series is tapped: Comix first, then Aqua Manga, then MangaDex, then the series' own link.
// Used by screens/library.js, screens/foryou.js and screens/reader.js. No screen, no network.

const COMIX = /(^|\.)comix\.[a-z]+$/i;
const MANGADEX = /(^|\.)mangadex\.org$/i;
/** Aqua Manga, under its new name and its old aquareader names. */
const AQUA = /(^|\.)(aquamanga|aquareader)\.[a-z]+$/i;

/**
 * Comix's official domains, best first (from comix.to's own "domain move" notice, December 2026).
 * comix.to is leaving: its links are opened on these instead. Same paths work on every one.
 */
export const COMIX_DOMAINS = ['comix.li', 'comix.st', 'comix.ws'];

/** Returns the lowercase host of a link, or '' when it is not a readable web link. */
function hostOf(url) {
  try { return new URL(url).hostname.toLowerCase(); } catch { return ''; }
}

/**
 * Returns a Comix link on each official domain (same path), best first, ending with the original if it is
 * not one of them. Any other link comes back alone.
 */
export function comixMirrors(url) {
  const host = hostOf(url);
  if (!COMIX.test(host)) return [url];
  let rest;
  try { const u = new URL(url); rest = u.pathname + u.search + u.hash; } catch { return [url]; }
  const bare = host.replace(/^www\./, '');
  const list = COMIX_DOMAINS.map((d) => `https://${d}${rest}`);
  return COMIX_DOMAINS.includes(bare) ? [url, ...list.filter((x) => x !== url)] : [...list, url];
}

/**
 * Lists the links to try, best first, without repeats.
 * Input: a series with optional url, site and sources [{ url, site }]. Result: [{ url, site }]:
 * the Comix link (on each live Comix domain) if the series has one, then the Aqua Manga link, then the MangaDex link, then the series' own saved link.
 */
export function readingLinks(entry) {
  const all = [];
  const add = (url, site) => {
    if (typeof url !== 'string' || !/^https?:\/\//i.test(url) || all.some((x) => x.url === url)) return;
    all.push({ url, site: typeof site === 'string' && site ? site : hostOf(url) });
  };
  for (const source of entry?.sources ?? []) add(source?.url, source?.site);
  add(entry?.url, entry?.site);
  const pick = (test) => all.filter((x) => test.test(hostOf(x.url)));
  const comix = [];
  for (const link of pick(COMIX)) {
    for (const url of comixMirrors(link.url)) {
      if (!comix.some((x) => x.url === url)) comix.push({ url, site: link.site });
    }
  }
  const first = [...comix, ...pick(AQUA), ...pick(MANGADEX)];
  const rest = all.filter((x) => ![COMIX, AQUA, MANGADEX].some((re) => re.test(hostOf(x.url))));
  return [...first, ...rest];
}
