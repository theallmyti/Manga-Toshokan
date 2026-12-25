// Tests for the cover retry queue's schedule, concurrency, and session limit with fake timers.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createCoverRetries } from '../../app/core/covers.js';

/** Wires the queue to a fake clock. A tick also lets a completed retry release its slot. */
function fakeQueue(t, { urls, retry, ready = () => true }) {
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'] });
  const queue = createCoverRetries({
    clock: () => Date.now(), schedule: setTimeout, cancel: clearTimeout, ready, mounted: () => urls, retry,
  });
  return { ...queue, async tick(ms) { t.mock.timers.tick(ms); await Promise.resolve(); } };
}

test('one failed URL retries after 2 s, 8 s, and 30 s, with a session cap across repeated failures', async (t) => {
  const starts = [];
  const queue = fakeQueue(t, {
    urls: new Set(['cover']),
    retry: async () => { starts.push(Date.now()); return 'failed'; },
  });
  queue.fail('cover');
  await queue.tick(1_999);
  assert.deepEqual(starts, []);
  queue.fail('cover');
  await queue.tick(1);
  assert.deepEqual(starts, [2_000]);
  await queue.tick(7_999);
  queue.wake();
  assert.deepEqual(starts, [2_000]);
  await queue.tick(1);
  assert.deepEqual(starts, [2_000, 10_000]);
  await queue.tick(29_999);
  assert.deepEqual(starts, [2_000, 10_000]);
  await queue.tick(1);
  queue.fail('cover');
  queue.wake();
  await queue.tick(60_000);
  assert.deepEqual(starts, [2_000, 10_000, 40_000]);
  assert.equal(queue.failed('cover'), true);
});

test('starts are staggered and a fifth retry waits until one of four active slots is free', async (t) => {
  const urls = new Set(['a', 'b', 'c', 'd', 'e', 'f']);
  const starts = [];
  const finish = new Map();
  const queue = fakeQueue(t, {
    urls,
    retry: (url) => {
      starts.push([url, Date.now()]);
      return new Promise((resolve) => finish.set(url, resolve));
    },
  });
  for (const url of urls) queue.fail(url);
  await queue.tick(2_000);
  assert.deepEqual(starts, [['a', 2_000]]);
  await queue.tick(250);
  await queue.tick(250);
  await queue.tick(250);
  await queue.tick(9_000);
  assert.deepEqual(starts, [['a', 2_000], ['b', 2_250], ['c', 2_500], ['d', 2_750]]);
  finish.get('a')('loaded');
  await Promise.resolve();
  await queue.tick(0);
  assert.deepEqual(starts.at(-1), ['e', 11_750]);
  assert.equal(queue.failed('a'), false);
  finish.get('b')('loaded');
  await Promise.resolve();
  await queue.tick(249);
  assert.equal(starts.length, 5);
  await queue.tick(1);
  assert.deepEqual(starts.at(-1), ['f', 12_000]);
});

test('hidden or detached covers wait, and permanent answers stop scheduling', async (t) => {
  const urls = new Set(['gone', 'moving']);
  const starts = [];
  let ready = true;
  const queue = fakeQueue(t, {
    urls, ready: () => ready,
    retry: async (url) => { starts.push(url); return 'permanent'; },
  });
  queue.fail('gone', true);
  queue.fail('moving');
  ready = false;
  queue.wake();
  await queue.tick(5_000);
  assert.deepEqual(starts, []);
  ready = true;
  urls.delete('moving');
  queue.wake();
  await queue.tick(5_000);
  assert.deepEqual(starts, []);
  urls.add('moving');
  queue.wake();
  await queue.tick(0);
  queue.wake();
  await queue.tick(60_000);
  assert.deepEqual(starts, ['moving']);
});

test('retryNow tries a cover again after it used all its tries', async (t) => {
  const starts = [];
  const queue = fakeQueue(t, {
    urls: new Set(['cover']),
    retry: async () => { starts.push(Date.now()); return 'failed'; },
  });
  queue.fail('cover');
  for (const wait of [2_000, 8_000, 30_000, 60_000]) await queue.tick(wait);
  assert.equal(starts.length, 3);
  queue.retryNow();
  await queue.tick(0);
  assert.deepEqual(starts.slice(3), [100_000]);
});

test('retryNow starts a cover that is waiting out its 30 s backoff', async (t) => {
  const starts = [];
  const queue = fakeQueue(t, {
    urls: new Set(['cover']),
    retry: async () => { starts.push(Date.now()); return 'failed'; },
  });
  queue.fail('cover');
  await queue.tick(2_000);
  await queue.tick(8_000);
  await queue.tick(1_000);
  assert.deepEqual(starts, [2_000, 10_000]);
  queue.retryNow();
  await queue.tick(0);
  assert.deepEqual(starts, [2_000, 10_000, 11_000]);
});

test('retryNow leaves permanent covers given up', async (t) => {
  const starts = [];
  const queue = fakeQueue(t, {
    urls: new Set(['gone', 'removed']),
    retry: async (url) => { starts.push(url); return 'permanent'; },
  });
  queue.fail('gone', true);
  queue.fail('removed');
  await queue.tick(2_000);
  queue.retryNow();
  await queue.tick(60_000);
  assert.deepEqual(starts, ['removed']);
});

test('retryNow still runs at most four covers at once', async (t) => {
  const urls = new Set(Array.from({ length: 10 }, (_, i) => `cover-${i}`));
  const starts = [];
  const queue = fakeQueue(t, {
    urls,
    retry: (url) => { starts.push(url); return new Promise(() => {}); },
  });
  for (const url of urls) queue.fail(url);
  queue.retryNow();
  for (let i = 0; i < 10; i += 1) await queue.tick(250);
  assert.equal(starts.length, 4);
  queue.retryNow();
  for (let i = 0; i < 10; i += 1) await queue.tick(250);
  assert.equal(starts.length, 4);
  assert.equal(new Set(starts).size, 4);
});
