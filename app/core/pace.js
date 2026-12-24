// Reading pace: chapters a week over the last 4 weeks and the busiest weekday, from reading operations that carry a time.
// Used by the Statistics screen (screens/stats.js) with events from store.readingLog(). No screen, no network.

import { tidy } from './chapters.js';

const DAY_MS = 86_400_000;
const WEEK_MS = 7 * DAY_MS;
/** Weeks the pace looks back over. */
export const PACE_WEEKS = 4;
/** Below this much history or this many chapters in the window the pace is not shown. */
export const PACE_MIN_DAYS = 14;
export const PACE_MIN_CHAPTERS = 5;
/** A single Set that jumps further than this is catching up on an old series, not reading, so it is not counted as pace. */
export const PACE_MAX_JUMP = 30;
const WEEKDAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];

/**
 * Turns one series' operations into read events. Input: base (chapter before the list) and operations in order.
 * Result: [{ at, n }] where n is the chapters gained by that tap. Undone taps, resends, undo taps and drops add nothing.
 */
export function chapterGains(base, operations = []) {
  const seen = new Set();
  const ops = [];
  for (const op of operations) {
    if (!op || seen.has(op.id)) continue;
    seen.add(op.id);
    ops.push(op);
  }
  const undone = new Set(ops.filter((op) => op.type === 'undo').map((op) => op.targetId));
  const out = [];
  let chapter = Number.isFinite(base) ? base : 0;
  for (const op of ops) {
    if (op.type === 'undo' || undone.has(op.id) || !Number.isFinite(op.value)) continue;
    const next = tidy(op.type === 'add' ? chapter + op.value : op.value);
    const gain = tidy(next - chapter);
    chapter = next;
    const jump = op.type === 'set' && gain > PACE_MAX_JUMP;
    if (gain > 0 && !jump && Number.isFinite(op.at)) out.push({ at: op.at, n: gain });
  }
  return out;
}

/**
 * Works out the pace. Input: events [{ at, n }] (all history available), now (ms).
 * Result: { perWeek, weekday, weeks } or null when there is too little data (under 2 weeks of history or under 5 chapters in the window).
 */
export function readingPace(events = [], now) {
  const good = events.filter((e) => Number.isFinite(e?.at) && e.n > 0 && e.at <= now);
  if (!good.length) return null;
  const first = Math.min(...good.map((e) => e.at));
  if (now - first < PACE_MIN_DAYS * DAY_MS) return null;
  const inWindow = good.filter((e) => e.at > now - PACE_WEEKS * WEEK_MS);
  const total = inWindow.reduce((sum, e) => sum + e.n, 0);
  if (total < PACE_MIN_CHAPTERS) return null;
  const weeks = Math.min(PACE_WEEKS, (now - first) / WEEK_MS);
  const days = new Array(7).fill(0);
  for (const e of inWindow) days[new Date(e.at).getDay()] += e.n;
  const best = Math.max(...days);
  const order = [1, 2, 3, 4, 5, 6, 0];
  return { perWeek: Math.max(1, Math.round(total / weeks)), weekday: WEEKDAYS[order.find((d) => days[d] === best)], weeks: Math.round(weeks * 10) / 10 };
}

/** The words for the Statistics screen: two plain lines, or an empty list when the pace is hidden. */
export function paceLines(pace) {
  if (!pace) return [];
  return [`About ${pace.perWeek} ${pace.perWeek === 1 ? 'chapter' : 'chapters'} a week`, `Busiest day: ${pace.weekday}`];
}
