// Autofill: from a pasted link, finds the series' name, cover, author and genres. The owner always reviews before saving.
// Used by start.js (ui.autofillLink). The fetch function is given in, so tests need no network.

import { agrees, isSiteArt, readPage, sameName, titleFromUrl } from '../core/pagemeta.js';

const MD = 'https://api.mangadex.org/manga';
const RATINGS = '&contentRating[]=safe&contentRating[]=suggestive&contentRating[]=erotica&contentRating[]=pornographic';
const AL_QUERY = 'query($s:String){Page(perPage:6){media(search:$s,type:MANGA){title{romaji english native} synonyms genres staff(perPage:2){nodes{name{full}}} coverImage{extraLarge large}}}}';

/** Fetches and parses JSON. Result: the value, or null for any failure, so one source never stops the others. */
async function json(get, url, body) {
  try {
    const text = await get(url, body);
    return text ? JSON.parse(text) : null;
  } catch {
    return null;
  }
}

/** All names MangaDex knows for one record. */
function mdNames(record) {
  const a = record.attributes ?? {};
  return [...Object.values(a.title ?? {}), ...(a.altTitles ?? []).flatMap((t) => Object.values(t))];
}

/** Turns a MangaDex record into the common shape. */
function mdFound(record) {
  const a = record.attributes ?? {};
  const rel = record.relationships ?? [];
  const file = rel.find((r) => r.type === 'cover_art')?.attributes?.fileName;
  const english = (a.altTitles ?? []).map((t) => t.en).find(Boolean);
  return {
    names: mdNames(record),
    // The main "en" title is often romanised Korean or Japanese; the first English other name reads better.
    title: english || a.title?.en || mdNames(record).find((n) => /^[\x20-\x7e]+$/.test(n)) || mdNames(record)[0] || '',
    author: rel.find((r) => r.type === 'author')?.attributes?.name ?? '',
    genres: (a.tags ?? []).filter((t) => t.attributes?.group === 'genre').map((t) => t.attributes?.name?.en).filter(Boolean),
    cover: file ? `https://uploads.mangadex.org/covers/${record.id}/${file}.512.jpg` : '',
  };
}

/** Searches the three catalogues in turn and returns the first record whose name is the same. */
async function fromCatalogues(get, title) {
  const md = await json(get, `${MD}?limit=8&includes[]=cover_art&includes[]=author${RATINGS}&title=${encodeURIComponent(title)}`);
  for (const record of md?.data ?? []) {
    if (sameName(title, mdNames(record))) return mdFound(record);
  }
  const mu = await json(get, 'https://api.mangaupdates.com/v1/series/search', JSON.stringify({ search: title, perpage: 8 }));
  for (const r of mu?.results ?? []) {
    const names = [r.hit_title, r.record?.title];
    if (!sameName(title, names)) continue;
    return { names, title: r.record.title, author: '', genres: (r.record.genres ?? []).map((g) => g.genre), cover: r.record.image?.url?.original ?? '' };
  }
  const al = await json(get, 'https://graphql.anilist.co', JSON.stringify({ query: AL_QUERY, variables: { s: title } }));
  for (const m of al?.data?.Page?.media ?? []) {
    const names = [...Object.values(m.title ?? {}), ...(m.synonyms ?? [])];
    if (!sameName(title, names)) continue;
    return { names, title: m.title.english || m.title.romaji, author: m.staff?.nodes?.[0]?.name?.full ?? '', genres: m.genres ?? [], cover: m.coverImage?.extraLarge || m.coverImage?.large || '' };
  }
  return null;
}

/** The reading-site name for a link: the owner's own name for that site, else its host. */
function siteName(url, sites) {
  const host = new URL(url).hostname.replace(/^www\./, '');
  const known = sites.find((s) => {
    try { return new URL(s.url).hostname.replace(/^www\./, '') === host; } catch { return false; }
  });
  return known?.name || host;
}

/** Builds the answer the form understands. */
function answer(status, draft) {
  return { status, draft };
}

/**
 * Looks a pasted link up. Input: the link, the owner's saved sites, and get(url, body) returning page or API text.
 * Result: { status: 'filled' | 'needs_matching' | 'missing' | 'invalid_url', draft? }.
 * 'filled' only when two things agree (the page and the link, or a catalogue under the same name). Otherwise the owner is warned.
 */
export async function lookUp(url, sites, get) {
  let link;
  try { link = new URL(url); } catch { return { status: 'invalid_url' }; }
  if (!['http:', 'https:'].includes(link.protocol) || link.username || link.password) return { status: 'invalid_url' };
  const site = siteName(link.href, sites ?? []);

  const mdId = /(^|\.)mangadex\.org$/.test(link.hostname) ? link.pathname.match(/\/title\/([0-9a-f-]{36})/i)?.[1] : null;
  if (mdId) {
    const one = await json(get, `${MD}/${mdId}?includes[]=cover_art&includes[]=author`);
    if (one?.data) {
      const found = mdFound(one.data);
      // The words in the link are the name the owner saw, when the record knows that name.
      const linked = found.names.find((n) => sameName(titleFromUrl(link.href), [n]));
      return answer('filled', { title: linked || found.title, author: found.author, genres: found.genres, cover: found.cover, site });
    }
  }

  let page = { title: '', cover: '' };
  if (!mdId && link.protocol === 'https:') {
    try { page = readPage(await get(link.href), link.href); } catch { /* the site did not answer: use the link */ }
  }
  const fromLink = titleFromUrl(link.href);
  const pageAgrees = Boolean(page.title) && agrees(page.title, fromLink);
  const guess = pageAgrees || !fromLink ? page.title : fromLink;
  if (!guess) return { status: 'missing' };

  const found = await fromCatalogues(get, guess);
  const cover = (pageAgrees && page.cover) || (found?.cover && !isSiteArt(found.cover) ? found.cover : '');
  const draft = {
    title: pageAgrees ? page.title : (found?.title || guess),
    author: found?.author ?? '',
    genres: (found?.genres ?? []).slice(0, 20),
    cover,
    site,
  };
  if (found || pageAgrees) return answer('filled', draft);
  // Only the words in the link: nothing confirmed it, so it must not look certain.
  return answer('needs_matching', draft);
}
