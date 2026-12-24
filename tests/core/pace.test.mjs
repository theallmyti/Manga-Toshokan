// Tests reading pace: gains from operations, the 4-week average, the busiest weekday and the "too little data" rule.
import test from 'node:test';
import assert from 'node:assert/strict';
import { chapterGains, readingPace, paceLines } from '../../app/core/pace.js';

const DAY = 86_400_000;
// A Wednesday at local noon, so weekday maths does not depend on the test machine's time zone.
const NOW = new Date(2026, 5, 17, 12).getTime();
const at = (daysAgo) => NOW - daysAgo * DAY;
const op = (id, type, value, daysAgo, extra = {}) => ({ id, entryId: 'a', type, value, targetId: null, at: at(daysAgo), ...extra });

test('chapterGains counts each tap, ignores undone taps, resends and big catch-up jumps', () => {
  const ops = [
    op('1', 'add', 1, 5), op('2', 'add', 1, 4), { id: 'u', entryId: 'a', type: 'undo', value: null, targetId: '2', at: at(4) },
    op('1', 'add', 1, 5),
    op('3', 'set', 10, 3),
    op('4', 'set', 100, 2),
    op('5', 'set', 5, 1),
    op('6', 'add', 2, 0),
  ];
  assert.deepEqual(chapterGains(0, ops).map((e) => e.n), [1, 9, 2]);
  assert.deepEqual(chapterGains(0, []), []);
  assert.deepEqual(chapterGains(NaN, [op('x', 'add', 1, 1)]).map((e) => e.n), [1]);
});

test('readingPace is hidden with under 2 weeks of history or under 5 chapters', () => {
  assert.equal(readingPace([], NOW), null);
  const young = [1, 2, 3, 4, 5, 6].map((d) => ({ at: at(d), n: 1 }));
  assert.equal(readingPace(young, NOW), null);
  const few = [{ at: at(20), n: 1 }, { at: at(3), n: 3 }];
  assert.equal(readingPace(few, NOW), null);
  assert.equal(readingPace([{ at: NOW + DAY * 3, n: 9 }], NOW), null);
});

test('readingPace gives chapters a week over 4 weeks and the busiest weekday', () => {
  const events = [{ at: at(40), n: 2 }, { at: at(27), n: 2 }, { at: at(20), n: 4 }, { at: at(14), n: 4 }, { at: at(7), n: 8 }];
  const pace = readingPace(events, NOW);
  assert.equal(pace.perWeek, 5);
  assert.equal(pace.weekday, 'Wednesday');
  assert.equal(pace.weeks, 4);
  assert.deepEqual(paceLines(pace), ['About 5 chapters a week', 'Busiest day: Wednesday']);
});

test('readingPace divides by the history it has when under 4 weeks old, and says one chapter in the singular', () => {
  const pace = readingPace([{ at: at(14), n: 2 }, { at: at(2), n: 4 }], NOW);
  assert.equal(pace.weeks, 2);
  assert.equal(pace.perWeek, 3);
  assert.deepEqual(paceLines({ perWeek: 1, weekday: 'Monday' }), ['About 1 chapter a week', 'Busiest day: Monday']);
  assert.deepEqual(paceLines(null), []);
});
