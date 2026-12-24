// Trash: a deleted series stays 30 days and can come back exactly as it was.
// Used by Library, Trash and the clean-up. No screen, no network.

const DAY = 24 * 3_600_000;
export const TRASH_DAYS = 30;

/** Puts a series in Trash. Input: entry, now. Result: a new entry; a series already there keeps its first date. */
export function toTrash(entry, now) {
  return entry.trashedAt == null ? { ...entry, trashedAt: now } : entry;
}

/** Takes it out again. Result: a new entry, everything else unchanged, including whether it is private. */
export function fromTrash(entry) {
  return { ...entry, trashedAt: null };
}

/** When it will be cleared, in milliseconds, or null when it is not in Trash. */
export function clearsAt(entry) {
  return entry.trashedAt == null ? null : entry.trashedAt + TRASH_DAYS * DAY;
}

/** Whole days left, at least 0. Input: entry in Trash, now. */
export function daysLeft(entry, now) {
  return entry.trashedAt == null ? null : Math.max(0, Math.ceil((clearsAt(entry) - now) / DAY));
}

/** Series whose 30 days are over. Input: entries, now. Result: those entries. Never includes one that is not in Trash. */
export function toClear(entries, now) {
  return entries.filter((e) => e.trashedAt != null && now >= clearsAt(e));
}
