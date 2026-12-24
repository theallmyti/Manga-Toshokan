// Due-series selection and strict host rotation for the foreground browser checker.
import test from 'node:test';
import assert from 'node:assert/strict';
import { browserQueue, nextBrowserCheck } from '../../app/core/browser-queue.js';

const DAY = 86_400_000;
const NOW = 4 * DAY;

/** Builds a fictional public series with optional stored check fields. */
function series(id, fields = {}) {
  return { id, url: `https://inkharbor.example/${id}`, status: 'reading', ...fields };
}

test('selects only stale, never-checked or retryable public series, oldest activity first', () => {
  const stale = [{ chapter: 3, checkedAt: NOW - DAY - 1 }];
  const fresh = [{ chapter: 3, checkedAt: NOW - DAY }];
  const privateRow = series('private', { private: true });
  Object.defineProperty(privateRow, 'url', { get() { throw new Error('Private URL was inspected'); } });
  const queue = browserQueue([
    series('never'), series('stale', { sources: stale }),
    series('empty', { sources: [{ chapter: null, checkedAt: NOW }] }),
    series('recent-attempt', { sources: stale, lastAttemptAt: NOW }),
    ...['bot_check', 'http_403', 'no_chapters'].map((checkReason) => series(checkReason, { sources: fresh, checkReason })),
    series('fresh', { sources: fresh }),
    series('not-due', { sources: fresh, checkReason: 'network' }),
    series('completed', { status: 'completed' }), series('finished', { status: 'finished' }),
    series('cancelled', { status: 'cancelled' }), series('dropped', { status: 'dropped' }),
    series('trash', { trashedAt: NOW }), privateRow,
  ], NOW);
  assert.deepEqual(queue.map(({ id }) => id), ['never', 'empty', 'stale', 'bot_check', 'http_403', 'no_chapters', 'recent-attempt']);
});

test('uses one safe link per series and rotates past www aliases and blocked hosts', () => {
  const sources = [
    { site: 'Paper Pier', url: 'https://paperpier.example/item', chapter: 7 },
    { site: 'Slate Cove', url: 'https://slatecove.example/item', chapter: 9 },
    { site: 'Invalid', url: 'http://unsafe.example/item', chapter: 15 },
  ];
  const queue = browserQueue([
    series('a1', { sources }),
    series('a2', { url: 'https://www.inkharbor.example/item' }),
    series('b1', { url: 'https://localhost/item', sources }),
    series('a3'),
    series('b2', { url: '', sources }),
    series('unsafe', { url: 'https://name:pass@unsafe.example/item' }),
  ], NOW);
  assert.deepEqual(queue.map(({ id, host }) => [id, host]), [
    ['a1', 'inkharbor.example'], ['a2', 'inkharbor.example'], ['b1', 'slatecove.example'],
    ['a3', 'inkharbor.example'], ['b2', 'slatecove.example'],
  ]);
  const blocked = new Set();
  /** Removes the next target from the fictional queue, like the runner does after choosing a page. */
  const take = (previous) => queue.splice(nextBrowserCheck(queue, previous, blocked), 1)[0];
  assert.equal(take('').id, 'a1');
  assert.equal(take('inkharbor.example').id, 'b1');
  assert.equal(take('slatecove.example').id, 'a2');
  blocked.add('slatecove.example');
  assert.equal(nextBrowserCheck(queue, 'inkharbor.example', blocked), -1);
});
