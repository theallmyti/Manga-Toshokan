// Tests for chapters, lock waits, quiet hours, updates, Trash, status, search, sort, covers and usernames.
import test from 'node:test';
import assert from 'node:assert/strict';
import { parseChapter, countNew, newLabel, compareSites, checkState } from '../../app/core/chapters.js';
import { freshLock, lockStatus, wrongTry, rightTry, recovered } from '../../app/core/lockout.js';
import { isQuiet, showSummary, SUMMARY_MS } from '../../app/core/quiet.js';
import { showUpdate, isNewer, safeDownload } from '../../app/core/updates.js';
import { toTrash, fromTrash, daysLeft, toClear } from '../../app/core/trash.js';
import { readStatus, checkEveryHours } from '../../app/core/status.js';
import { search, plain } from '../../app/core/search.js';
import { libraryList, SORTS } from '../../app/core/sort.js';
import { coversToRemove, coverLimit, COVER_LIMIT } from '../../app/core/covers.js';
import { usernameProblem, usernameKey } from '../../app/core/username.js';

const MIN = 60_000; const DAY = 1440 * MIN;

test('chapter text is read or refused, never guessed', () => {
  for (const [t, v] of [['12', 12], [' 007 ', 7], ['12.5', 12.5], [0, 0], [3.25, 3.25]]) assert.equal(parseChapter(t), v);
  for (const t of ['', null, 'twelve', 'Season 2 12', '-1', '1e5', '12.', '.5', '1,000', '12.1234', '1234567', 'NaN']) assert.equal(parseChapter(t), null, String(t));
});

test('new chapters: distinct, above the read one, the owner\'s wording', () => {
  assert.equal(countNew(140, [139, 140, 141, 141, 142]), 2);
  assert.equal(countNew(140, [], 152), 12);
  assert.equal(countNew(140, [], 140.5), 1);
  assert.equal(countNew(152, [1, 2], 152), 0);
  assert.equal(countNew(10, [NaN, undefined], NaN), 0);
  assert.deepEqual([0, 1, 12].map(newLabel), ['', '1 new chapter', '12 new chapters']);
});

test('sites that disagree: highest shown, each number kept', () => {
  const r = compareSites([{ site: 'a', chapter: 215 }, { site: 'b', chapter: 217 }, { site: 'c', chapter: NaN }]);
  assert.equal(r.highest, 217); assert.equal(r.disagree, true); assert.deepEqual(r.sites.map((s) => s.site), ['b', 'a']);
  assert.equal(compareSites([]).highest, null);
});

test('N12: new chapters and stored check problems take precedence over freshness', () => {
  const now = DAY;
  const sources = [{ chapter: 8, checkedAt: now }];
  const timing = { checkedAt: now, fresh: true, lastAttemptAt: null, reason: '' };
  for (const check of ['failed', 'match', 'missing']) {
    assert.deepEqual(checkState({ sources, check, newCount: 2 }, now), { state: 'new', ...timing });
    assert.deepEqual(checkState({ sources, check, newCount: 0 }, now), { state: check, ...timing });
  }
  assert.equal(checkState({ newCount: 1, sources: [] }, now).state, 'new');
});

test('N12: freshness lasts 24 hours or 36 hours for series checked every 12 hours', () => {
  const now = 3 * DAY;
  const hour = 60 * MIN;
  for (const [status, hours] of [['reading', 24], ['on_break', 24], ['completed', 36], ['season_ended', 36]]) {
    const at = now - hours * hour;
    const fresh = checkState({ status, sources: [{ chapter: 0, checkedAt: at }] }, now);
    assert.equal(fresh.state, 'uptodate');
    assert.equal(fresh.checkedAt, at);
    const stale = checkState({ status, sources: [{ chapter: 7, checkedAt: at - 1 }] }, now);
    assert.equal(stale.state, 'unchecked');
    assert.equal(stale.checkedAt, at - 1);
  }
});

test('N12: only a chapter and timestamp from the same source count as a real check', () => {
  const now = 3 * DAY;
  const incomplete = [
    { chapter: null, checkedAt: now },
    { chapter: 12, checkedAt: null },
    { chapter: NaN, checkedAt: now },
    { chapter: 13, checkedAt: now + 1 },
    { chapter: 14, checkedAt: '1234' },
  ];
  const unchecked = checkState({ sources: incomplete }, now);
  assert.equal(unchecked.state, 'unchecked');
  assert.equal(unchecked.checkedAt, null);
  const older = { chapter: 20, checkedAt: MIN };
  const latest = { chapter: 19, checkedAt: DAY };
  const stale = checkState({ sources: [latest, ...incomplete, older] }, now);
  assert.equal(stale.state, 'unchecked');
  assert.equal(stale.checkedAt, DAY);
});

test('N12: a recent failed attempt stays distinct from the last chapter-bearing check', () => {
  const now = 3 * DAY;
  const checkedAt = DAY;
  const sources = [{ chapter: 2, checkedAt }, { chapter: null, checkedAt: now }];
  const failed = { check: 'failed', sources, checkReason: 'timeout' };
  assert.deepEqual(checkState({ ...failed, lastAttemptAt: now - MIN }, now), {
    state: 'failed', checkedAt, fresh: false, lastAttemptAt: now - MIN, reason: 'timeout',
  });
  assert.deepEqual(checkState({ ...failed, lastAttemptAt: checkedAt + MIN }, now), {
    state: 'unchecked', checkedAt, fresh: false, lastAttemptAt: checkedAt + MIN, reason: 'timeout',
  });
  assert.equal(checkState({ ...failed, status: 'completed', lastAttemptAt: now - 30 * 60 * MIN }, now).state, 'failed');
  assert.equal(checkState({ ...failed, lastAttemptAt: now + 1 }, now).lastAttemptAt, null);
  assert.equal(checkState({ check: 'missing', lastAttemptAt: now }, now).state, 'missing');
  assert.equal(checkState({ check: 'match', lastAttemptAt: DAY }, now).state, 'match');
});

test('lock: 3 tries, 5 min, 1 try, 15 min, 1 try, 30 min, 1 try, 1 day, and one day again', () => {
  let s = freshLock(); let now = 0;
  assert.equal(lockStatus(s, now).triesLeft, 3);
  s = wrongTry(s, now); s = wrongTry(s, now); assert.deepEqual(lockStatus(s, now), { locked: false, waitMs: 0, triesLeft: 1 });
  for (const wait of [5 * MIN, 15 * MIN, 30 * MIN, DAY, DAY]) {
    s = wrongTry(s, now); assert.equal(lockStatus(s, now).waitMs, wait);
    assert.equal(wrongTry(s, now + 1), s); assert.equal(rightTry(s, now + 1), s);
    assert.equal(lockStatus(s, now + wait - 1).locked, true);
    assert.equal(lockStatus(s, now - 10 * DAY).locked, true);
    now += wait; assert.equal(lockStatus(s, now).triesLeft, 1);
  }
  assert.deepEqual(rightTry(s, now), freshLock()); assert.deepEqual(recovered(), freshLock());
});

test('quiet hours over midnight, and one summary per 5 hours', () => {
  const q = { on: true, start: 23 * 60, end: 7 * 60 };
  assert.deepEqual([1379, 1380, 0, 419, 420].map((m) => isQuiet(m, q)), [false, true, true, true, false]);
  assert.equal(isQuiet(0, { ...q, on: false }), false); assert.equal(isQuiet(60, { on: true, start: 60, end: 60 }), false);
  assert.deepEqual([59, 60, 119, 120].map((m) => isQuiet(m, { on: true, start: 60, end: 120 })), [false, true, true, false]);
  const base = { now: SUMMARY_MS, minute: 600, lastShown: 0, waiting: 2, quiet: q };
  assert.equal(showSummary(base), true); assert.equal(showSummary({ ...base, now: SUMMARY_MS - 1 }), false);
  assert.equal(showSummary({ ...base, waiting: 0 }), false); assert.equal(showSummary({ ...base, minute: 0 }), false);
  assert.equal(showSummary({ ...base, lastShown: null, now: 1 }), true); assert.equal(showSummary({ ...base, lastShown: SUMMARY_MS + 5 }), true);
});

test('N31: Later hides the update for 24 hours; Settings always shows it', () => {
  const u = { current: 2, available: 3, now: DAY, laterAt: 0 };
  assert.equal(showUpdate(u), true); assert.equal(showUpdate({ ...u, now: DAY - 1 }), false);
  assert.equal(showUpdate({ ...u, now: 5, manual: true }), true); assert.equal(showUpdate({ ...u, laterAt: null }), true);
  assert.equal(showUpdate({ ...u, available: 2, manual: true }), false);
  for (const bad of ['3', 3.5, null, undefined, NaN]) assert.equal(isNewer(2, bad), false);
  assert.equal(safeDownload('https://example.com/a.apk'), true);
  for (const bad of ['http://example.com/a.apk', 'javascript:alert(1)', 'https://a:b@example.com', '', null]) assert.equal(safeDownload(bad), false);
});

test('N26: Trash keeps a series 30 days and gives it back unchanged', () => {
  const e = { id: 1, title: 'A', private: true, trashedAt: null }; const t = toTrash(e, 1000);
  assert.deepEqual(fromTrash(t), e); assert.equal(toTrash(t, 9999), t);
  assert.equal(daysLeft(t, 1000), 30); assert.equal(daysLeft(t, 1000 + 29.5 * DAY), 1); assert.equal(daysLeft(t, 1000 + 99 * DAY), 0); assert.equal(daysLeft(e, 0), null);
  assert.deepEqual(toClear([e, t], 1000 + 30 * DAY - 1), []); assert.deepEqual(toClear([e, t], 1000 + 30 * DAY), [t]);
  assert.equal(toTrash({ id: 2, trashedAt: null }, 0).trashedAt, 0); assert.equal(toClear([{ trashedAt: 0 }], 30 * DAY).length, 1);
});

test('N14: every spelling in the old data becomes one status', () => {
  const want = { ongoing: 'reading', Ongoing: 'reading', Completed: 'completed', 'Season 2 Ended': 'season_ended', 'Season 1 Ended': 'season_ended', 'Season 2 ended': 'season_ended', 'Season 1 completed': 'season_ended', Axed: 'cancelled' };
  for (const [k, v] of Object.entries(want)) assert.equal(readStatus(k).status, v, k);
  assert.equal(readStatus('Season 2 ended').season, 2);
  for (const bad of ['', null, 'reading soon', 'constructor', '__proto__']) assert.equal(readStatus(bad), null);
  assert.deepEqual(['completed', 'season_ended', 'reading', 'on_break', 'cancelled'].map(checkEveryHours), [12, 12, 3, 3, 3]);
});

const lib = [
  { id: 'a', title: 'The Lamp Keeper', aliases: ['Guardián del Faro'], genres: ['Mystery'], author: 'R. Aldane', status: 'reading', chapter: 140, newCount: 12, updatedAt: 5, addedAt: 1 },
  { id: 'b', title: 'Lamp', status: 'completed', chapter: 9, newCount: 0, updatedAt: 9, addedAt: 3 },
  { id: 'c', title: 'The Glasshouse Hours', private: true, genres: ['Mystery'], status: 'reading', chapter: 22, newCount: 2, updatedAt: 99, addedAt: 9 },
  { id: 'd', title: 'Lamp Street', trashedAt: 0, status: 'reading', chapter: 3, newCount: 1 },
  { id: 'e', title: '俺だけ', status: 'on_break', chapter: 1, newCount: 1, updatedAt: 1, addedAt: 2 },
  { id: 'f', title: "Baker's Son 2", status: 'reading', chapter: 2, newCount: 0 }, { id: 'g', title: 'Bakers Son 10', status: 'reading', chapter: 2, newCount: 0 },
];
const ids = (x) => x.map((e) => e.id).join('');

test('search: best first, accents and punctuation ignored, Trash left out', () => {
  assert.equal(ids(search(lib, 'lamp')), 'ba'); assert.equal(ids(search(lib, 'GUARDIAN faro')), 'a'); assert.equal(ids(search(lib, '俺')), 'e');
  assert.equal(ids(search(lib, 'bakers son')), 'gf'); assert.equal(ids(search(lib, 'aldane')), 'a'); assert.equal(search(lib, '   ').length, 0); assert.equal(search(lib, '.*').length, 0);
  assert.equal(plain('Pokémon: Réd!'), 'pokemon red');
});

test('a private series is found only by its name, blurred, and can be switched off', () => {
  assert.deepEqual(search(lib, 'glasshouse'), [{ id: 'c', blurred: true }]);
  assert.equal(ids(search(lib, 'mystery')), 'a'); assert.deepEqual(search(lib, 'glasshouse', { showPrivateBlurred: false }), []);
  assert.deepEqual(Object.keys(search(lib, 'glasshouse')[0]), ['id', 'blurred']);
});

test('Library list: never private or Trash, stable order, unknown choices do not hide everything', () => {
  for (const sort of [...Object.keys(SORTS), 'nonsense', 'constructor']) for (const show of ['all', 'new', 'reading', 'nonsense']) assert.ok(!/[cd]/.test(ids(libraryList(lib, { sort, show }))));
  assert.equal(ids(libraryList(lib, { sort: 'unread' })).slice(0, 2), 'ae'); assert.equal(ids(libraryList(lib, { sort: 'recent' })).slice(0, 2), 'ba');
  assert.equal(ids(libraryList(lib, { sort: 'title' })).slice(0, 2), 'fg'); assert.equal(ids(libraryList(lib, { show: 'new', sort: 'highest' })), 'ae'); assert.equal(ids(libraryList(lib, { show: 'completed' })), 'b');
  assert.equal(libraryList(lib, { show: 'nonsense' }).length, 5);
  const before = JSON.stringify(lib); libraryList(lib, { sort: 'title' }); assert.equal(JSON.stringify(lib), before);
});

test('covers: replaced ones go first, then the longest unused, down to 90%', () => {
  const c = [{ key: 'new', bytes: 40, usedAt: 9 }, { key: 'old', bytes: 10, usedAt: 99, old: true }, { key: 'stale', bytes: 30, usedAt: 1 }, { key: 'mid', bytes: 30, usedAt: 5 }];
  assert.deepEqual(coversToRemove(c, 110), []); assert.deepEqual(coversToRemove(c, 100), ['old', 'stale']); assert.deepEqual(coversToRemove(c, 0), ['old', 'stale', 'mid', 'new']);
  assert.equal(coverLimit(NaN), COVER_LIMIT.usual); assert.equal(coverLimit(1e12), COVER_LIMIT.largest); assert.equal(coverLimit(1), COVER_LIMIT.smallest);
});

test('usernames', () => {
  for (const ok of ['mira', 'mira.reads', 'a_1', 'x'.repeat(24)]) assert.equal(usernameProblem(ok), '', ok);
  for (const bad of ['', 'ab', 'x'.repeat(25), 'mira reads', 'mirá', '.mira', 'mira_', 'a..b', '<b>hi</b>', 'a​bc']) assert.notEqual(usernameProblem(bad), '', bad);
  assert.equal(usernameKey(' Mira '), usernameKey('mira'));
});
