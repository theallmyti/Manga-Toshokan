// Filter and sort for the Library. The first four sorts are the ones shown before the panel is dragged up.
// Used by the Library and its panel. No screen, no network.

import { STATUSES } from './status.js';

const byTitle = (a, b) => a.title.localeCompare(b.title, 'en', { sensitivity: 'base', numeric: true });

/** Every sort: name shown and how two series compare. Equal ones fall back to the title, so the order never jumps. */
export const SORTS = {
  unread: { label: 'Unread chapters first', compare: (a, b) => b.newCount - a.newCount },
  recent: { label: 'Recently updated', compare: (a, b) => (b.updatedAt ?? 0) - (a.updatedAt ?? 0) },
  title: { label: 'Title A to Z', compare: byTitle },
  highest: { label: 'Highest chapter', compare: (a, b) => b.chapter - a.chapter },
  status: { label: 'Status', compare: (a, b) => STATUSES.indexOf(a.status) - STATUSES.indexOf(b.status) },
  added: { label: 'Date added', compare: (a, b) => (b.addedAt ?? 0) - (a.addedAt ?? 0) },
};

/**
 * The Library list. Input: entries, { sort, show } where show is 'all', 'new' or a status.
 * Result: a new sorted list. Private series and Trash are never in it. An unknown sort or filter falls back instead of hiding everything.
 */
export function libraryList(entries, { sort = 'title', show = 'all' } = {}) {
  const compare = (Object.hasOwn(SORTS, sort) ? SORTS[sort] : SORTS.title).compare;
  return entries
    .filter((e) => !e.private && e.trashedAt == null)
    .filter((e) => (show === 'new' ? e.newCount > 0 : STATUSES.includes(show) ? e.status === show : true))
    .sort((a, b) => compare(a, b) || byTitle(a, b) || (a.id < b.id ? -1 : 1));
}
