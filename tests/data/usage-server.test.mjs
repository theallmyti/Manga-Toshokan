// Tests the server side of usage sharing on an in-memory database: allow-list, size, rate limit, totals, delete and cleanup.
import test from 'node:test';
import assert from 'node:assert/strict';
import { cleanupPage, claimCleanup, deleteInstall, ingestBatch } from '../../app/data/usage-server.js';
import { SHARE_ACTS, SHARE_SCREENS, batchProblem, dayOf, validInstallId } from '../../app/core/usage-rules.js';

/** A tiny stand-in for the Convex database: tables, withIndex with eq/lt conditions, unique, collect, take. */
export function fakeDb() {
  const tables = new Map();
  let n = 0;
  const rows = (t) => { if (!tables.has(t)) tables.set(t, []); return tables.get(t); };
  return {
    tables,
    rows,
    query(table) {
      return {
        withIndex(_name, build) {
          const conds = [];
          const q = { eq(f, v) { conds.push((d) => d[f] === v); return q; }, lt(f, v) { conds.push((d) => d[f] < v); return q; } };
          build(q);
          const hit = () => rows(table).filter((d) => conds.every((c) => c(d)));
          return { unique: async () => { const h = hit(); if (h.length > 1) throw new Error('not unique'); return h[0] ?? null; }, collect: async () => hit(), take: async (k) => hit().slice(0, k) };
        },
      };
    },
    async insert(table, doc) { const row = { ...doc, _id: `id${++n}`, _creationTime: doc._creationTime ?? Date.now() }; rows(table).push(row); return row._id; },
    async patch(table, id, fields) { Object.assign(rows(table).find((d) => d._id === id), fields); },
    async delete(table, id) { const list = rows(table); list.splice(list.findIndex((d) => d._id === id), 1); },
  };
}

const ID = '3f2b8c1e-5a47-4d0e-9b6a-1c2d3e4f5a6b';
const ID2 = '7a1b2c3d-4e5f-4a6b-8c7d-9e0f1a2b3c4d';
const NOW = Date.UTC(2026, 11, 17, 12);
const HOUR = 3600_000;

/** A valid batch. */
function batch(extra = {}) {
  return { v: 1, day: dayOf(NOW), appVersion: '1.2.3', os: 'android', osMajor: 14, locale: 'en', screenBucket: 'small', libraryBucket: '10-49',
    taps: { 'library:plus': 3 }, visits: { library: 4 }, grid: Array.from({ length: 7 }, () => [0, 1, 0, 0, 0, 2]),
    feel: { library: { n: 4, p50: 100, p95: 300, jank: 1 } }, errors: { js_error: 1 }, flags: { dark: true }, ...extra };
}
const total = (db, key) => db.rows('usageDaily').filter((r) => r.key === key).reduce((a, r) => a + r.count, 0);

test('a good batch is accepted and added to the totals without any install id', async () => {
  const db = fakeDb();
  assert.deepEqual(await ingestBatch(db, ID, batch(), NOW), { status: 'accepted' });
  assert.equal(total(db, 'tap:library:plus'), 3);
  assert.equal(total(db, 'visit:library'), 4);
  assert.equal(total(db, 'flag:dark'), 1);
  assert.equal(db.rows('usageInstalls').length, 1);
  assert.ok(db.rows('usageDaily').every((r) => !JSON.stringify(r).includes(ID)), 'totals never hold the install id');
  assert.equal(db.rows('usageFeel').find((r) => r.screen === 'library').p95, 300);
});

test('unknown keys, wrong types, bad ids and bad days are rejected and nothing is stored', async () => {
  const bad = [
    batch({ title: 'One Piece' }), batch({ taps: { 'library:evil': 1 } }), batch({ taps: { 'secret:plus': 1 } }), batch({ visits: { 'My Series': 2 } }),
    batch({ taps: { 'library:plus': '3' } }), batch({ taps: { 'library:plus': -1 } }), batch({ taps: { 'library:plus': 1.5 } }), batch({ errors: { 'TypeError: x is undefined': 1 } }),
    batch({ flags: { dark: 'yes' } }), batch({ flags: { email: true } }), batch({ grid: [[1]] }), batch({ libraryBucket: '37' }), batch({ appVersion: 'one' }),
    batch({ feel: { library: { n: 1, p50: 1, p95: 1, jank: 1, url: 'x' } } }), batch({ day: '17/12/2026' }), batch({ locale: 'en-GB' }), batch({ v: 2 }),
  ];
  for (const b of bad) {
    const db = fakeDb();
    assert.equal((await ingestBatch(db, ID, b, NOW)).status, 'rejected', JSON.stringify(b).slice(0, 80));
    assert.equal(db.rows('usageInstalls').length, 0);
  }
  assert.equal((await ingestBatch(fakeDb(), 'not-a-uuid', batch(), NOW)).reason, 'installId');
  assert.equal((await ingestBatch(fakeDb(), ID, batch({ day: '2020-01-01' }), NOW)).reason, 'day');
});

test('an oversize batch is refused', async () => {
  const taps = {};
  const big = batch({ taps });
  assert.equal(batchProblem(big), '');
  // Fill every allowed key at maximum width until the size cap trips.
  big.visits = { library: 9_999_999 };
  const many = Object.fromEntries(SHARE_SCREENS.flatMap((screen) => SHARE_ACTS.map((act) => [`${screen}:${act}`, 9_999_999])));
  big.taps = many;
  assert.equal(batchProblem(big), 'size');
  assert.equal((await ingestBatch(fakeDb(), ID, big, NOW)).reason, 'size');
});

test('rate limit: one batch per 20 hours per install, other installs unaffected', async () => {
  const db = fakeDb();
  assert.equal((await ingestBatch(db, ID, batch(), NOW)).status, 'accepted');
  assert.equal((await ingestBatch(db, ID, batch(), NOW + 19 * HOUR)).status, 'rate_limited');
  assert.equal((await ingestBatch(db, ID2, batch(), NOW + HOUR)).status, 'accepted');
  assert.equal((await ingestBatch(db, ID, batch({ day: dayOf(NOW + 21 * HOUR) }), NOW + 21 * HOUR)).status, 'accepted');
  assert.equal(total(db, 'tap:library:plus'), 9);
  assert.equal(db.rows('usageDeltas').length, 3);
});

test('deleteMine removes the install and takes its kept batches out of the totals, leaving others', async () => {
  const db = fakeDb();
  await ingestBatch(db, ID, batch(), NOW);
  await ingestBatch(db, ID2, batch({ taps: { 'library:plus': 10 } }), NOW);
  assert.equal(total(db, 'tap:library:plus'), 13);
  assert.deepEqual(await deleteInstall(db, ID), { removed: 1, installs: 1 });
  assert.equal(total(db, 'tap:library:plus'), 10);
  assert.equal(db.rows('usageInstalls').length, 1);
  assert.equal(db.rows('usageInstalls')[0].installId, ID2);
  assert.equal(db.rows('usageDeltas').length, 1);
  assert.equal(db.rows('usageFeel').find((r) => r.screen === 'library').n, 4);
  await deleteInstall(db, ID2);
  assert.equal(db.rows('usageDaily').length, 0, 'zeroed totals are removed');
  assert.equal(db.rows('usageFeel').length, 0);
  assert.deepEqual(await deleteInstall(db, 'garbage'), { removed: 0, installs: 0 });
});

test('cleanup removes batches after 14 days and totals after 400 days, and claims at most once a day', async () => {
  const db = fakeDb();
  await ingestBatch(db, ID, batch(), NOW);
  const later = NOW + 15 * 86_400_000;
  db.rows('usageDeltas')[0]._creationTime = NOW;
  assert.equal(await cleanupPage(db, later), false);
  assert.equal(db.rows('usageDeltas').length, 0);
  assert.ok(db.rows('usageDaily').length > 0, 'totals stay for 400 days');
  await cleanupPage(db, NOW + 401 * 86_400_000);
  assert.equal(db.rows('usageDaily').length, 0);
  assert.equal(db.rows('usageFeel').length, 0);
  assert.equal(db.rows('usageInstalls').length, 0);
  assert.equal(await claimCleanup(db, NOW), true);
  assert.equal(await claimCleanup(db, NOW + HOUR), false);
  assert.equal(await claimCleanup(db, NOW + 21 * HOUR), true);
});

test('install ids must be random version-4 UUIDs', () => {
  assert.equal(validInstallId(ID), true);
  assert.equal(validInstallId('user@example.com'), false);
  assert.equal(validInstallId(ID.toUpperCase()), false);
});
