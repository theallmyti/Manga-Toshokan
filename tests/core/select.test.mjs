// Tests for the pure Library select-mode helpers.
import test from 'node:test';
import assert from 'node:assert/strict';
import { kept, latestKnown, latestPlan, selectedText, seriesCount, skippedText, toggled } from '../../app/core/select.js';

test('toggled adds then removes without changing the old set', () => {
  const a = new Set(['x']);
  const b = toggled(a, 'y');
  assert.deepEqual([...b], ['x', 'y']);
  assert.deepEqual([...toggled(b, 'x')], ['y']);
  assert.deepEqual([...a], ['x']);
});

test('kept drops ids that are no longer listed', () => {
  assert.deepEqual([...kept(new Set(['a', 'b']), [{ id: 'b' }])], ['b']);
});

test('latestKnown uses highest, else the best source, else null', () => {
  assert.equal(latestKnown({ highest: 40 }), 40);
  assert.equal(latestKnown({ sources: [{ site: 'A', chapter: 7 }, { site: 'B', chapter: 9 }] }), 9);
  assert.equal(latestKnown({ sources: [{ site: 'A', chapter: null }] }), null);
  assert.equal(latestKnown({}), null);
});

test('latestPlan moves only series with a newer known chapter and counts the rest as skipped', () => {
  const plan = latestPlan([
    { id: '1', chapter: 3, highest: 10 },
    { id: '2', chapter: 10, highest: 10 },
    { id: '3', chapter: 0, sources: [] },
    { id: '4', chapter: 2, sources: [{ site: 'A', chapter: 5 }] },
  ]);
  assert.deepEqual(plan.moves, [{ id: '1', chapter: 10 }, { id: '4', chapter: 5 }]);
  assert.equal(plan.skipped, 2);
});

test('words', () => {
  assert.equal(selectedText(3), '3 selected');
  assert.equal(skippedText(0), '');
  assert.match(skippedText(2), /^2 skipped/);
  assert.equal(seriesCount(1), '1 series');
  assert.equal(seriesCount(4), '4 series');
});
