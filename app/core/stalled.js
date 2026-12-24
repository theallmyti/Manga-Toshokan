// Finds Reading series with no new chapter for about 90 days, so Updates can offer "On break". Suggests only, never changes a status.
// Used by screens/updates.js and start.js (tracking). No screen, no network, no storage: callers keep the notes this file returns.

const DAY = 86_400_000;
export const STALLED_DAYS = 90;
export const SNOOZE_DAYS = 60;
export const STALLED_CAP = 5;

/** The note kept on this phone: { seen: { id: { highest, at } }, snooze: { id: until } }. Anything else becomes an empty note. */
export function readNotes(value) {
  const ok = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
  const seen = {};
  const snooze = {};
  if (ok(value?.seen)) {
    for (const [id, n] of Object.entries(value.seen)) {
      if (ok(n) && Number.isFinite(n.highest) && Number.isFinite(n.at)) seen[id] = { highest: n.highest, at: n.at };
    }
  }
  if (ok(value?.snooze)) {
    for (const [id, until] of Object.entries(value.snooze)) if (Number.isFinite(until)) snooze[id] = until;
  }
  return { seen, snooze };
}

/**
 * Records when each series' newest known chapter was first seen on this phone.
 * Input: notes, entries (with highest), now. Result: { notes, changed }. A new highest number restarts the clock;
 * a series seen for the first time starts at now, because no chapter dates are stored anywhere else.
 * Old notes for series that are gone are dropped.
 */
export function trackHighest(notes, entries, now) {
  if (!entries?.length) return { notes, changed: false };
  const seen = {};
  let changed = false;
  for (const e of entries) {
    if (!e?.id || !Number.isFinite(e.highest) || e.highest <= 0) continue;
    const old = notes.seen[e.id];
    if (old && e.highest <= old.highest) { seen[e.id] = old; continue; }
    seen[e.id] = { highest: e.highest, at: now };
    changed = true;
  }
  if (Object.keys(seen).length !== Object.keys(notes.seen).length) changed = true;
  const snooze = {};
  for (const [id, until] of Object.entries(notes.snooze)) if (until > now && seen[id]) snooze[id] = until;
  if (Object.keys(snooze).length !== Object.keys(notes.snooze).length) changed = true;
  return { notes: changed ? { seen, snooze } : notes, changed };
}

/**
 * Reading, public, not trashed series whose newest chapter was first seen 90 or more days ago and not snoozed.
 * Result: [{ id, title, months }] oldest first. Series without a recorded date are left out.
 */
export function stalledSeries(entries, notes, now) {
  const out = [];
  for (const e of entries || []) {
    if (!e?.id || e.private || e.trashedAt != null || e.status !== 'reading') continue;
    const n = notes.seen[e.id];
    if (!n || e.highest > n.highest || !Number.isFinite(e.highest)) continue;
    if (now - n.at < STALLED_DAYS * DAY) continue;
    if ((notes.snooze[e.id] ?? 0) > now) continue;
    out.push({ id: e.id, title: e.title, at: n.at, months: Math.max(3, Math.floor((now - n.at) / (30 * DAY))) });
  }
  return out.sort((a, b) => a.at - b.at);
}

/** Hides a series for 60 days. Returns new notes. */
export function snoozeSeries(notes, id, now) {
  return { ...notes, snooze: { ...notes.snooze, [id]: now + SNOOZE_DAYS * DAY } };
}

/** The line under a row: "Last new chapter about 4 months ago". */
export function stalledLine(months) {
  return `Last new chapter about ${months} months ago`;
}
