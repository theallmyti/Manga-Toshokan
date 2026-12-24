// Chapter numbers: reading them from text and counting what is new.
// Used by progress.js, sort.js and the Library and Updates screens. No screen, no network.

import { checkEveryHours } from './status.js';

const HOUR = 3_600_000;
export const MAX_CHAPTER = 999_999.999; // Six whole digits and up to three decimal places.

/**
 * Turns what a person or a site wrote into a chapter number.
 * Input: text or number such as "12", "12.5", " 007 ". Result: a number with at most 3 decimals, or null when it is not one.
 * Never guesses: "Season 2 12" or "twelve" give null, so the owner is asked instead of a wrong number being saved.
 */
export function parseChapter(input) {
  const text = String(input ?? '').trim();
  if (!/^\d{1,6}(\.\d{1,3})?$/.test(text)) return null;
  return tidy(Number(text));
}

/** Removes floating point dust, so 10.1 + 1 is 11.1 and not 11.1000001. Input and result: a number. */
export function tidy(value) {
  return Math.round(value * 1000) / 1000;
}

/**
 * Counts chapters above the one read.
 * Input: read (number), known (chapter numbers seen on sites, may repeat), highest (number or null, for sites that only give a latest number).
 * Result: how many are new, never below 0. A list is preferred; with only a highest number, whole chapters are counted.
 */
export function countNew(read, known = [], highest = null) {
  const listed = new Set(known.filter((n) => Number.isFinite(n) && n > read).map(tidy)).size;
  const byNumber = Number.isFinite(highest) && highest > read ? Math.max(1, Math.floor(highest) - Math.floor(read)) : 0;
  return Math.max(listed, byNumber);
}

/** The owner's wording for cards: "" when none, "1 new chapter", "12 new chapters". Input: a whole number. */
export function newLabel(count) {
  if (!(count > 0)) return '';
  return count === 1 ? '1 new chapter' : `${count} new chapters`;
}

/**
 * Highest chapter among sites that disagree, with each site's number kept for the list the owner can open.
 * Input: [{ site, chapter }]. Result: { highest, sites } sorted highest first, or highest null when nothing is usable.
 */
export function compareSites(sites) {
  const usable = sites.filter((s) => Number.isFinite(s.chapter)).sort((a, b) => b.chapter - a.chapter);
  return { highest: usable.length ? usable[0].chapter : null, sites: usable, disagree: new Set(usable.map((s) => s.chapter)).size > 1 };
}

/**
 * Gives Library and Updates the last chapter-bearing check, attempt time and reported reason.
 * A dated failure ages into unchecked. Matches still need a choice, and legacy flags have no known age.
 */
export function checkState(entry, now) {
  let checkedAt = null;
  for (const source of entry.sources ?? []) {
    const { chapter, checkedAt: at } = source;
    if (Number.isFinite(chapter) && chapter >= 0 && Number.isFinite(at) && at >= 0 && at <= now &&
        (checkedAt === null || at > checkedAt)) checkedAt = at;
  }

  const maxAge = (checkEveryHours(entry.status) === 12 ? 36 : 24) * HOUR;
  const at = entry.lastAttemptAt;
  const lastAttemptAt = Number.isFinite(at) && at >= 0 && at <= now ? at : null;
  const recentAttempt = lastAttemptAt !== null && now - lastAttemptAt <= maxAge;
  const fresh = checkedAt !== null && now - checkedAt <= maxAge;
  const failed = entry.check === 'failed' || entry.check === 'missing';
  let state = fresh ? 'uptodate' : 'unchecked';
  if (entry.newCount > 0) state = 'new';
  else if (entry.check === 'match') state = 'match';
  else if (failed) state = lastAttemptAt === null || recentAttempt ? entry.check : 'unchecked';
  return { state, checkedAt, fresh, lastAttemptAt, reason: entry.checkReason ?? '' };
}
