// New series for For You: learns the genres of the library from MangaDex, then reads recently started series there.
// Used by start.js. The fetch function is given in, so tests need no network. Never saves anything to the library.

import { nameKey } from '../core/pagemeta.js';

const API = 'https://api.mangadex.org/manga';
const SAFE = '&contentRating[]=safe&contentRating[]=suggestive';
/**
 * Each kind is asked for on its own, so manhwa and manhua get their share: in one mixed list
 * MangaDex's newest and most-followed series are nearly all Japanese.
 */
const KINDS = [
  { kind: 'Manhwa', langs: ['ko'] },
  { kind: 'Manga', langs: ['ja'] },
  { kind: 'Manhua', langs: ['zh', 'zh-hk'] },
];
const KIND_OF = Object.fromEntries(KINDS.flatMap((k) => k.langs.map((l) => [l, k.kind])));
const DAY = 86_400_000;

/** The MangaDex ID inside a saved link, or ''. */
export function mangadexId(url) {
  return String(url ?? '').match(/^https:\/\/(?:www\.)?mangadex\.org\/title\/([0-9a-f-]{36})/i)?.[1]?.toLowerCase() ?? '';
}

/** The kind of comic from its original language: Manga, Manhwa, Manhua, or '' for others. */
export function kindOf(record) {
  return KIND_OF[String(record.attributes?.originalLanguage ?? '').toLowerCase()] ?? '';
}

/** Kind (first, so taste learns whether manga, manhwa or manhua is read), then genre and theme names of one record. */
function genresOf(record) {
  const kind = kindOf(record);
  const tags = (record.attributes?.tags ?? []).filter((t) => ['genre', 'theme'].includes(t.attributes?.group)).map((t) => t.attributes?.name?.en).filter(Boolean);
  return kind ? [kind, ...tags] : tags;
}

/** Fetches a list of records. Result: the records, [] when the source did not answer. */
async function records(get, query) {
  try {
    const text = await get(`${API}?${query}`);
    return text ? (JSON.parse(text).data ?? []) : [];
  } catch {
    return [];
  }
}

/** Genres for the public library entries that link to MangaDex. Input: entries. Result: { entryId: [genres] }. */
export async function libraryGenres(entries, get) {
  const byRecord = new Map();
  for (const e of entries) {
    const id = !e.private && e.trashedAt == null ? mangadexId(e.url) : '';
    if (id) byRecord.set(id, e.id);
  }
  const ids = [...byRecord.keys()];
  const out = {};
  for (let i = 0; i < ids.length; i += 90) {
    const query = `limit=100&${ids.slice(i, i + 90).map((id) => `ids[]=${id}`).join('&')}${SAFE}&contentRating[]=erotica`;
    for (const record of await records(get, query)) {
      const entry = byRecord.get(record.id);
      if (entry !== undefined) out[entry] = genresOf(record);
    }
  }
  return out;
}

/** One suggestion in the shape the For You screen and core/recommend.js use. */
function suggestion(record) {
  const a = record.attributes ?? {};
  const rel = record.relationships ?? [];
  const file = rel.find((r) => r.type === 'cover_art')?.attributes?.fileName;
  const names = [...Object.values(a.title ?? {}), ...(a.altTitles ?? []).flatMap((t) => Object.values(t))];
  const english = a.title?.en && /\b(the|a|of|in|to|my|i)\b/i.test(a.title.en) ? a.title.en : (a.altTitles ?? []).map((t) => t.en).find(Boolean);
  const url = `https://mangadex.org/title/${record.id}`;
  return {
    id: `md-${record.id}`,
    title: String(english || a.title?.en || names[0] || '').slice(0, 300),
    names,
    author: rel.find((r) => r.type === 'author')?.attributes?.name ?? '',
    genres: genresOf(record).slice(0, 12),
    site: 'MangaDex',
    url,
    cover: file ? `https://uploads.mangadex.org/covers/${record.id}/${file}.512.jpg` : '',
    status: 'reading',
    sources: [],
    launchedAt: Date.parse(a.createdAt) || 0,
  };
}

/**
 * Recently started series that are not already in the library (by link or by any of their names).
 * Input: entries, get(url), now. Result: suggestions, possibly [] when MangaDex did not answer.
 */
export async function newSeries(entries, get, now) {
  const since = new Date(now - 120 * DAY).toISOString().slice(0, 19);
  const popular = [];
  const newest = [];
  for (const { langs } of KINDS) {
    const base = `includes[]=cover_art&includes[]=author&hasAvailableChapters=true&availableTranslatedLanguage[]=en${SAFE}${langs.map((l) => `&originalLanguage[]=${l}`).join('')}`;
    popular.push(await records(get, `limit=30&${base}&createdAtSince=${since}&order[followedCount]=desc`));
    newest.push(await records(get, `limit=15&${base}&order[createdAt]=desc`));
  }
  // Take turns between the kinds so none crowds out the others before ranking.
  const mix = (lists) => Array.from({ length: Math.max(0, ...lists.map((l) => l.length)) }, (_, i) => lists.map((l) => l[i])).flat().filter(Boolean);
  const popularMix = mix(popular);
  const newestMix = mix(newest);
  const haveNames = new Set(entries.flatMap((e) => [e.title, ...(e.aliases ?? [])]).map(nameKey).filter(Boolean));
  const haveIds = new Set(entries.map((e) => mangadexId(e.url)).filter(Boolean));
  const followed = new Set(popularMix.map((r) => r.id));
  const seen = new Set();
  const out = [];
  for (const record of [...popularMix, ...newestMix]) {
    if (seen.has(record.id) || haveIds.has(record.id)) continue;
    seen.add(record.id);
    const { names, ...found } = suggestion(record);
    if (!found.title || !found.cover || (record.attributes?.tags ?? []).some((t) => /oneshot|doujinshi/i.test(t.attributes?.name?.en ?? ''))) continue;
    if ([found.title, ...names].some((n) => haveNames.has(nameKey(n)))) continue;
    // New series that many readers already follow rank above random fresh uploads.
    out.push(followed.has(record.id) ? { ...found, communityScore: 1.2 } : found);
  }
  return out;
}
