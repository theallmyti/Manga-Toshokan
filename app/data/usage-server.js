// What the server does with a usage batch, written against a tiny database interface so convex/usage.ts stays thin
// and tests can run this exact code on an in-memory database. Holds no secrets and never sees an account.
// Tables: usageDaily (totals per day, version and key, no install id), usageInstalls (one row per anonymous install),
// usageDeltas (each install's batches, kept 14 days so a delete can take them back out), usageFeel (speed per screen).

import {
  KEEP_DAILY_DAYS, KEEP_DELTAS_DAYS, RATE_WINDOW_MS, batchProblem, dailyEntries, dayOf, daysBetween, mergeFeel,
  rateProblem, unmergeFeel, validInstallId,
} from '../core/usage-rules.js';

const PAGE = 100;
const CLEAN_EVERY_MS = 20 * 3600_000;

const slot = (db, table, day, appVersion, name, value) => db.query(table)
  .withIndex('by_slot', (q) => q.eq('day', day).eq('appVersion', appVersion).eq(name, value)).unique();

/** Adds `sign * n` to one daily total. A total that reaches zero is removed. */
async function bumpDaily(db, day, appVersion, key, n) {
  const row = await slot(db, 'usageDaily', day, appVersion, 'key', key);
  if (!row) {
    if (n > 0) await db.insert('usageDaily', { day, appVersion, key, count: n });
    return;
  }
  const count = row.count + n;
  if (count > 0) await db.patch('usageDaily', row._id, { count });
  else await db.delete('usageDaily', row._id);
}

/** Adds (or takes out) one screen's speed summary for a day and version. */
async function bumpFeel(db, day, appVersion, screen, add, take) {
  const row = await slot(db, 'usageFeel', day, appVersion, 'screen', screen);
  if (!take) {
    if (!row) { await db.insert('usageFeel', { day, appVersion, screen, ...add, crashes: add.crashes || 0 }); return; }
    const merged = mergeFeel(row, add);
    await db.patch('usageFeel', row._id, { ...merged, crashes: (row.crashes || 0) + (add.crashes || 0) });
    return;
  }
  if (!row) return;
  const left = unmergeFeel(row, take);
  if (!left) await db.delete('usageFeel', row._id);
  else await db.patch('usageFeel', row._id, { ...left, crashes: Math.max(0, (row.crashes || 0) - (take.crashes || 0)) });
}

/** The speed rows a batch holds, plus one "all" row carrying its error total. */
function feelRows(batch) {
  const rows = Object.entries(batch.feel || {}).map(([screen, row]) => [screen, { ...row, crashes: 0 }]);
  const crashes = Object.values(batch.errors || {}).reduce((a, b) => a + b, 0);
  if (crashes) rows.push(['all', { n: 1, p50: 0, p95: 0, jank: 0, crashes }]);
  return rows;
}

/** Checks, rate-limits and stores one batch. Returns { status: 'accepted' | 'rejected' | 'rate_limited', reason? }. */
export async function ingestBatch(db, installId, batch, nowMs) {
  if (!validInstallId(installId)) return { status: 'rejected', reason: 'installId' };
  const problem = batchProblem(batch);
  if (problem) return { status: 'rejected', reason: problem };
  const today = dayOf(nowMs);
  if (Math.abs(daysBetween(batch.day, today)) > 2) return { status: 'rejected', reason: 'day' };
  const install = await db.query('usageInstalls').withIndex('by_install', (q) => q.eq('installId', installId)).unique();
  if (rateProblem(install, nowMs)) return { status: 'rate_limited' };
  const dayCount = install && install.dayKey === today ? install.dayCount + 1 : 1;
  const fields = { lastDay: today, appVersion: batch.appVersion, lastAt: nowMs, dayKey: today, dayCount };
  if (install) await db.patch('usageInstalls', install._id, fields);
  else await db.insert('usageInstalls', { installId, firstDay: today, ...fields });
  await db.insert('usageDeltas', { installId, day: batch.day, appVersion: batch.appVersion, payload: batch });
  for (const [key, n] of Object.entries(dailyEntries(batch))) await bumpDaily(db, batch.day, batch.appVersion, key, n);
  for (const [screen, row] of feelRows(batch)) await bumpFeel(db, batch.day, batch.appVersion, screen, row, null);
  return { status: 'accepted' };
}

/** Removes an install and takes its kept batches back out of the totals. Older, already merged data cannot be separated. */
export async function deleteInstall(db, installId) {
  if (!validInstallId(installId)) return { removed: 0, installs: 0 };
  const deltas = await db.query('usageDeltas').withIndex('by_install', (q) => q.eq('installId', installId)).collect();
  for (const row of deltas) {
    const batch = row.payload;
    for (const [key, n] of Object.entries(dailyEntries(batch))) await bumpDaily(db, row.day, row.appVersion, key, -n);
    for (const [screen, take] of feelRows(batch)) await bumpFeel(db, row.day, row.appVersion, screen, null, take);
    await db.delete('usageDeltas', row._id);
  }
  const installs = await db.query('usageInstalls').withIndex('by_install', (q) => q.eq('installId', installId)).collect();
  for (const row of installs) await db.delete('usageInstalls', row._id);
  return { removed: deltas.length, installs: installs.length };
}

/** Deletes one page of expired rows. Returns true when more are left, so the caller schedules itself again. */
export async function cleanupPage(db, nowMs) {
  let more = false;
  const deltaCut = nowMs - KEEP_DELTAS_DAYS * 86_400_000;
  const old = await db.query('usageDeltas').withIndex('by_creation_time', (q) => q.lt('_creationTime', deltaCut)).take(PAGE);
  for (const row of old) await db.delete('usageDeltas', row._id);
  if (old.length === PAGE) more = true;
  const dayCut = dayOf(nowMs - KEEP_DAILY_DAYS * 86_400_000);
  for (const table of ['usageDaily', 'usageFeel']) {
    const rows = await db.query(table).withIndex('by_day', (q) => q.lt('day', dayCut)).take(PAGE);
    for (const row of rows) await db.delete(table, row._id);
    if (rows.length === PAGE) more = true;
  }
  const gone = await db.query('usageInstalls').withIndex('by_last', (q) => q.lt('lastDay', dayCut)).take(PAGE);
  for (const row of gone) await db.delete('usageInstalls', row._id);
  if (gone.length === PAGE) more = true;
  return more;
}

/** True once a day at most: records the time and says whether a cleanup should be scheduled now. */
export async function claimCleanup(db, nowMs) {
  const row = await db.query('usageMeta').withIndex('by_key', (q) => q.eq('key', 'cleanup')).unique();
  if (row && nowMs - row.at < CLEAN_EVERY_MS) return false;
  if (row) await db.patch('usageMeta', row._id, { at: nowMs });
  else await db.insert('usageMeta', { key: 'cleanup', at: nowMs });
  return true;
}

export { RATE_WINDOW_MS };
