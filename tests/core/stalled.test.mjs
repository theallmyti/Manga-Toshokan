// Tests the stalled-series rule: 90 days, first-seen clock, snooze, and what is left out.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readNotes, trackHighest, stalledSeries, snoozeSeries, stalledLine, STALLED_DAYS } from '../../app/core/stalled.js';

const DAY = 86_400_000;
const NOW = 1_800_000_000_000;
const entry = (id, highest, extra = {}) => ({ id, title: `T${id}`, status: 'reading', highest, private: false, trashedAt: null, ...extra });

test('first sight starts the clock now, so nothing is stalled yet', () => {
  const { notes, changed } = trackHighest(readNotes(null), [entry('a', 10)], NOW);
  assert.equal(changed, true);
  assert.deepEqual(stalledSeries([entry('a', 10)], notes, NOW), []);
  assert.equal(stalledSeries([entry('a', 10)], notes, NOW + STALLED_DAYS * DAY).length, 1);
});

test('a higher chapter restarts the clock; the same one does not', () => {
  let notes = trackHighest(readNotes(null), [entry('a', 10)], NOW).notes;
  const same = trackHighest(notes, [entry('a', 10)], NOW + 5 * DAY);
  assert.equal(same.changed, false);
  notes = trackHighest(notes, [entry('a', 11)], NOW + 80 * DAY).notes;
  assert.deepEqual(stalledSeries([entry('a', 11)], notes, NOW + 100 * DAY), []);
});

test('only public Reading series in the library are listed; no date means left out', () => {
  const notes = { seen: { a: { highest: 5, at: NOW - 100 * DAY }, b: { highest: 5, at: NOW - 100 * DAY }, c: { highest: 5, at: NOW - 100 * DAY }, d: { highest: 5, at: NOW - 100 * DAY } }, snooze: {} };
  const list = stalledSeries([
    entry('a', 5), entry('b', 5, { status: 'on_break' }), entry('c', 5, { private: true }), entry('d', 5, { trashedAt: 1 }), entry('e', 5), entry('f', null),
  ], notes, NOW);
  assert.deepEqual(list.map((x) => x.id), ['a']);
});

test('Not now hides a row for 60 days, then it returns', () => {
  const notes = { seen: { a: { highest: 5, at: NOW - 200 * DAY } }, snooze: {} };
  const snoozed = snoozeSeries(notes, 'a', NOW);
  assert.equal(stalledSeries([entry('a', 5)], snoozed, NOW + 59 * DAY).length, 0);
  assert.equal(stalledSeries([entry('a', 5)], snoozed, NOW + 61 * DAY).length, 1);
});

test('oldest first, months wording, and bad notes are ignored', () => {
  const notes = readNotes({ seen: { a: { highest: 1, at: NOW - 100 * DAY }, b: { highest: 1, at: NOW - 400 * DAY }, x: 'no' }, snooze: { a: 'no' } });
  const list = stalledSeries([entry('a', 1), entry('b', 1)], notes, NOW);
  assert.deepEqual(list.map((x) => x.id), ['b', 'a']);
  assert.equal(list[1].months, 3);
  assert.equal(stalledLine(list[0].months), 'Last new chapter about 13 months ago');
});

test('tracking drops notes of removed series', () => {
  const notes = { seen: { gone: { highest: 1, at: NOW } }, snooze: { gone: NOW + DAY } };
  const next = trackHighest(notes, [entry('keep', 3)], NOW).notes;
  assert.deepEqual(Object.keys(next.seen), ['keep']);
  assert.deepEqual(next.snooze, {});
  assert.equal(trackHighest(notes, [], NOW).changed, false);
});
