// Search in the saved library: every series, drawn or not, without the internet.
// Used by the Search screen. No screen, no network.

/** Text made easy to compare: lower case, no accents, no punctuation, single spaces. Keeps Japanese, Korean and Chinese letters. */
export function plain(text) {
  return String(text ?? '').normalize('NFKD').replace(/\p{M}+/gu, '').toLowerCase().normalize('NFC').replace(/['’`]/g, '').replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
}

/** How well one title fits. Input: plain title, plain query. Result: 4 exact, 3 starts with, 2 every word starts a word, 1 every word is inside, 0 no. */
function fit(title, query) {
  if (!title) return 0;
  if (title === query) return 4;
  if (title.startsWith(query)) return 3;
  const words = title.split(' ');
  const parts = query.split(' ');
  if (parts.every((p) => words.some((w) => w.startsWith(p)))) return 2;
  return parts.every((p) => title.includes(p)) ? 1 : 0;
}

/** The most common genres and kinds across entries, for the chips under the search field. Input: entries, how many (default 8). Result: names, kinds (Manga, Manhwa, Manhua) first. */
export function searchChips(entries, max = 8) {
  const kinds = new Map();
  const genres = new Map();
  for (const e of entries) {
    if (e.trashedAt != null || e.private) continue;
    for (const g of new Set((e.genres ?? []).map((x) => String(x).trim()).filter(Boolean))) {
      const key = plain(g);
      if (!key) continue;
      const map = KINDS.has(key) ? kinds : genres;
      const have = map.get(key);
      map.set(key, { name: have?.name ?? g, n: (have?.n ?? 0) + 1 });
    }
  }
  /** Most common first, then by name. */
  const rank = (map) => [...map.values()].sort((a, b) => b.n - a.n || (a.name < b.name ? -1 : 1)).map((x) => x.name);
  return [...rank(kinds), ...rank(genres)].slice(0, max);
}

const KINDS = new Set(['manga', 'manhwa', 'manhua']);

/**
 * Finds series. Input: entries, query, { showPrivateBlurred, labels, chip } (labels gives extra words such as the status; chip is a genre or kind that every result must have).
 * Result: [{ id, blurred, why? }], best first. why is left out for a title match, otherwise it is "by <author>", the genre or the status.
 * Only titles and other names find a private series; it is returned without its title.
 * Series in Trash are left out. An empty query finds nothing unless a chip is chosen, then it finds every series with that chip.
 */
export function search(entries, query, { showPrivateBlurred = true, labels = () => [], chip = '' } = {}) {
  const q = plain(query);
  const c = plain(chip);
  if (!q && !c) return [];
  const found = [];
  for (const e of entries) {
    if (e.trashedAt != null || (e.private && !showPrivateBlurred)) continue;
    if (c && (e.private || !(e.genres ?? []).some((g) => plain(g) === c))) continue;
    const names = [e.title, ...(e.aliases ?? [])].map(plain);
    let score = q ? Math.max(...names.map((n) => fit(n, q))) : 1;
    let why = '';
    if (!score && !e.private) {
      const hit = [[e.author, 'by '], ...(e.genres ?? []).map((g) => [g, '']), ...labels(e).map((l) => [l, ''])]
        .find(([x]) => x && fit(plain(x), q) >= 2);
      if (hit) { score = 0.5; why = hit[1] ? `by ${hit[0]}` : hit[0]; }
    }
    if (score) found.push({ id: e.id, blurred: Boolean(e.private), score, why, name: names[0] });
  }
  found.sort((a, b) => b.score - a.score || (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
  return found.map(({ id, blurred, why }) => (why ? { id, blurred, why } : { id, blurred }));
}
