// Tests the local tap counter: counting, caps, privacy of what is stored, on/off, clear, local-time grid and storage failure.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createUsage, wireUsage } from '../../app/data/usage.js';

/** A tiny localStorage stand-in. */
function fakeStorage() {
  const map = new Map();
  return {
    map,
    getItem: (k) => (map.has(k) ? map.get(k) : null),
    setItem: (k, v) => { map.set(k, String(v)); },
    removeItem: (k) => { map.delete(k); },
  };
}

/** A recorder with manual timers and a settable clock. */
function make(extra = {}) {
  const storage = extra.storage || fakeStorage();
  const timers = [];
  const clock = { at: new Date(2026, 0, 3, 19, 30).getTime() }; // a Saturday, 19:30 local
  const usage = createUsage({
    storage, now: () => clock.at,
    setTimer: (fn) => { timers.push(fn); return timers.length; },
    clearTimer: (id) => { timers[id - 1] = null; },
  });
  return { usage, storage, timers, clock };
}

test('counts a tap for the screen, the action and the weekday-hour cell', () => {
  const { usage } = make();
  usage.record('library', 'plus');
  usage.record('library', 'plus');
  usage.record('settings', undefined);
  const s = usage.snapshot();
  assert.deepEqual(s.screens, { library: 2, settings: 1 });
  assert.deepEqual(s.acts, { 'library:plus': 2 });
  assert.equal(s.grid[6][19], 3);
  assert.equal(s.grid.flat().reduce((a, b) => a + b, 0), 3);
});

test('grid buckets use local weekday and hour', () => {
  const { usage, clock } = make();
  clock.at = new Date(2026, 0, 4, 0, 5).getTime(); // Sunday 00:05
  usage.record('library');
  clock.at = new Date(2026, 0, 5, 23, 59).getTime(); // Monday 23:59
  usage.record('library');
  const s = usage.snapshot();
  assert.equal(s.grid[0][0], 1);
  assert.equal(s.grid[1][23], 1);
});

test('stores only counters: no text, titles or links, and bad names are ignored', () => {
  const { usage, storage } = make();
  usage.record('library', 'plus');
  usage.record('Some Title Here', 'https://example.test/x');
  usage.record('library', 'x'.repeat(60));
  usage.flush();
  const text = storage.map.get('ui:usage:v1');
  assert.doesNotMatch(text, /Some Title|example\.test|xxxx/);
  const saved = JSON.parse(text);
  assert.deepEqual(Object.keys(saved).sort(), ['acts', 'grid', 'screens', 'since', 'v']);
  assert.deepEqual(saved.screens, { library: 2 });
  assert.deepEqual(saved.acts, { 'library:plus': 1 });
  assert.equal(saved.grid.flat().reduce((a, b) => a + b, 0), 3);
});

test('act keys are capped at 200 and the lowest count is pruned first', () => {
  const { usage } = make();
  for (let i = 0; i < 200; i += 1) usage.record('library', `a${i}`);
  for (let i = 0; i < 5; i += 1) usage.record('library', 'a7');
  usage.record('library', 'fresh');
  const acts = usage.snapshot().acts;
  assert.equal(Object.keys(acts).length, 200);
  assert.equal(acts['library:a7'], 6);
  assert.equal(acts['library:fresh'], 1);
  assert.equal('library:a0' in acts, false);
});

test('loading trims oversized or invalid saved data', () => {
  const storage = fakeStorage();
  const acts = Object.fromEntries(Array.from({ length: 300 }, (_, i) => [`s:a${i}`, i + 1]));
  acts['x'.repeat(41)] = 9;
  acts['s:bad'] = -4;
  acts['s:text'] = 'many';
  storage.setItem('ui:usage:v1', JSON.stringify({ v: 1, since: 5, screens: { library: 3, 'bad key': 1 }, acts, grid: [[1]] }));
  const s = make({ storage }).usage.snapshot();
  assert.equal(Object.keys(s.acts).length, 200);
  assert.equal('s:a0' in s.acts, false);
  assert.equal('s:bad' in s.acts, false);
  assert.deepEqual(s.screens, { library: 3 });
  assert.equal(s.grid.length, 7);
  assert.equal(s.grid[0].length, 24);
  assert.equal(s.since, 5);
});

test('writes are debounced and saved once', () => {
  const { usage, storage, timers } = make();
  usage.record('library', 'plus');
  usage.record('library', 'plus');
  assert.equal(storage.map.has('ui:usage:v1'), false);
  assert.equal(timers.length, 1);
  timers[0]();
  assert.equal(JSON.parse(storage.map.get('ui:usage:v1')).acts['library:plus'], 2);
});

test('when turned off nothing is recorded, and the choice is remembered', () => {
  const { usage, storage } = make();
  usage.setEnabled(false);
  usage.record('library', 'plus');
  assert.equal(usage.snapshot().grid.flat().reduce((a, b) => a + b, 0), 0);
  assert.equal(usage.isEnabled(), false);
  assert.equal(make({ storage }).usage.isEnabled(), false);
  usage.setEnabled(true);
  usage.record('library', 'plus');
  assert.equal(usage.snapshot().screens.library, 1);
});

test('clear erases saved and in-memory counters', () => {
  const { usage, storage } = make();
  usage.record('library', 'plus');
  usage.flush();
  usage.clear();
  assert.equal(storage.map.has('ui:usage:v1'), false);
  assert.deepEqual(usage.snapshot().screens, {});
  usage.flush();
  assert.equal(storage.map.has('ui:usage:v1'), false);
});

test('unavailable or throwing storage never breaks counting', () => {
  const broken = { getItem() { throw new Error('no'); }, setItem() { throw new Error('full'); }, removeItem() { throw new Error('no'); } };
  const { usage } = make({ storage: broken });
  assert.doesNotThrow(() => { usage.record('library', 'plus'); usage.flush(); usage.clear(); usage.setEnabled(false); });
  const none = createUsage({ storage: null });
  const saved = globalThis.localStorage;
  assert.doesNotThrow(() => { none.record('library'); none.flush(); });
  assert.equal(saved, globalThis.localStorage);
});

test('the delegated listener counts the tapped control and flushes when hidden', () => {
  const { usage, storage } = make();
  const events = new Map();
  const doc = {
    visibilityState: 'visible',
    addEventListener: (t, h, c) => events.set(t, { h, c }),
    removeEventListener: (t) => events.delete(t),
  };
  const dispose = wireUsage({ doc, win: { addEventListener() {}, removeEventListener() {} }, getScreen: () => 'library', recorder: usage });
  assert.equal(events.get('click').c, true);
  events.get('click').h({ target: { closest: () => ({ dataset: { act: 'edit' } }) } });
  events.get('click').h({ target: { closest: () => null } });
  assert.deepEqual(usage.snapshot().acts, { 'library:edit': 1 });
  assert.equal(usage.snapshot().screens.library, 2);
  doc.visibilityState = 'hidden';
  events.get('visibilitychange').h();
  assert.equal(JSON.parse(storage.map.get('ui:usage:v1')).screens.library, 2);
  dispose();
  assert.equal(events.size, 0);
});
