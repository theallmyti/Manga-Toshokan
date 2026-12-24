// Library select mode: which series are picked, and what "Mark read to latest" would do. Pure, no screen.
// Used by screens/library-select.js.

import { compareSites } from './chapters.js';

/** Returns a new set with the id added, or removed when it was already there. */
export function toggled(ids, id) {
  const next = new Set(ids);
  if (next.has(id)) next.delete(id);
  else next.add(id);
  return next;
}

/** Keeps only the ids that still belong to a listed series (a series can leave while others are picked). */
export function kept(ids, entries) {
  const live = new Set(entries.map((e) => e.id));
  return new Set([...ids].filter((id) => live.has(id)));
}

/** The words for the top bar: "0 selected", "1 selected", "12 selected". */
export function selectedText(n) {
  return `${n} selected`;
}

/** The newest chapter known for a series, or null when no source has reported one. */
export function latestKnown(entry) {
  const own = Number.isFinite(entry?.highest) ? entry.highest : compareSites(entry?.sources || []).highest;
  return Number.isFinite(own) && own > 0 ? own : null;
}

/** Plans "Mark read to latest": { moves: [{ id, chapter }], skipped }. A series is skipped when no newer chapter is known. */
export function latestPlan(entries) {
  const moves = [];
  let skipped = 0;
  for (const entry of entries) {
    const latest = latestKnown(entry);
    if (latest !== null && latest > (Number.isFinite(entry.chapter) ? entry.chapter : 0)) moves.push({ id: entry.id, chapter: latest });
    else skipped += 1;
  }
  return { moves, skipped };
}

/** Says how many were left alone: "" for none, "1 skipped, no newer chapter known". */
export function skippedText(n) {
  return n ? `${n} skipped, no newer chapter known` : '';
}

/** Names a count of series without a title: "1 series", "5 series". */
export function seriesCount(n) {
  return n === 1 ? '1 series' : `${n} series`;
}
