// Profile identity, genre counts and favourite slots shared by the screen and local settings.

export const BIO_LIMIT = 120;
export const FAVOURITE_SLOTS = 4;

/** Returns clean display fields, keeping the account email placeholder out of the profile and share text. */
export function profileIdentity({ name, username, accountEmail } = {}) {
  const email = String(accountEmail ?? '').trim().toLowerCase();
  /** Uses a single line so the payload has one line per field, even with old imported data. */
  const clean = (value) => {
    const text = String(value ?? '').replace(/[\r\n]+/g, ' ').trim();
    return text.toLowerCase() === email ? '' : text;
  };
  const handle = clean(username).replace(/^@/, '');
  return { name: clean(name), handle: handle ? `@${handle}` : '' };
}

/** Returns one Unicode character for an avatar, with a fallback when the name is empty. */
export function monogram(name) {
  return Array.from(String(name ?? '').trim())[0]?.toUpperCase() || '?';
}

/** Builds the entire outgoing text from two explicit identity fields. */
export function profileShareText(identity) {
  const { name, handle } = profileIdentity(identity);
  return [name, handle].filter(Boolean).join('\n');
}

/** Counts each normalized tag once per series and keeps its visible entries for the detail sheet. */
export function profileGenres(entries) {
  const groups = new Map();
  for (const entry of entries) {
    const tags = Array.isArray(entry.genres) ? entry.genres : String(entry.genres ?? '').split(',');
    const seen = new Set();
    for (const tag of tags) {
      if (typeof tag !== 'string') continue;
      const label = tag.trim();
      const key = label.toLowerCase();
      if (!key || seen.has(key)) continue;
      seen.add(key);
      if (!groups.has(key)) groups.set(key, { key, label: label[0].toUpperCase() + label.slice(1), entries: [] });
      groups.get(key).entries.push(entry);
    }
  }
  return [...groups.values()].sort((a, b) => b.entries.length - a.entries.length || a.key.localeCompare(b.key));
}

/** Restores four unique IDs from stored data, preserving empty positions and ignoring malformed values. */
export function favouriteIds(value) {
  const seen = new Set();
  const slots = Array.isArray(value) ? value : [];
  return Array.from({ length: FAVOURITE_SLOTS }, (_, index) => {
    const id = slots[index];
    if (typeof id !== 'string' || !id || seen.has(id)) return null;
    seen.add(id);
    return id;
  });
}

/** Resolves pins only against the visible library, leaving absent entries as empty slots. */
export function favouriteEntries(value, entries) {
  const byId = new Map(entries.map((entry) => [entry.id, entry]));
  return favouriteIds(value).map((id) => byId.get(id) ?? null);
}

/** Updates one position, refusing invalid positions or a duplicate elsewhere on the shelf. */
export function changeFavourite(value, slot, id) {
  const ids = favouriteIds(value);
  if (!Number.isInteger(slot) || slot < 0 || slot >= ids.length) return null;
  if (id !== null && (typeof id !== 'string' || !id || ids.some((prev, index) => index !== slot && prev === id))) return null;
  ids[slot] = id;
  return ids;
}
