// Durable storage tests for request ordering, rollback, migration and opening failures.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createStorage } from '../../app/platform/storage.js';
import { createStore } from '../../app/data/store.js';
import { makeWebStorage } from '../../app/start.js';
import { fakeIndexedDB } from './fake-indexeddb.mjs';

/** Creates a legacy storage area and records the keys read and removed. */
function legacyArea(entries = []) {
  const data = new Map(entries);
  const reads = [], removals = [];
  let cleanupBlocked = false;
  return {
    data, reads, removals,
    /** Returns old text and records that the key was read. */
    getItem(key) { reads.push(key); return data.get(key) ?? null; },
    /** Removes old text, unless the test has disabled cleanup. */
    removeItem(key) {
      if (cleanupBlocked) throw new Error('Legacy cleanup denied.');
      removals.push(key);
      data.delete(key);
    },
    /** Controls legacy cleanup failures. */
    blockCleanup(value) { cleanupBlocked = value; },
  };
}

test('transactions use strict durability and calls settle in order after commit', async () => {
  const db = fakeIndexedDB();
  const storage = createStorage({ indexedDB: db.factory, localStorage: null });
  const gate = db.holdNextCommit();
  const events = [];
  const first = storage.set('a:key', 'first').then(() => events.push('first'));
  const read = storage.get('a:key').then((text) => events.push(`read ${text}`));
  const second = storage.set('a:key', 'second').then(() => events.push('second'));
  await gate.entered;
  assert.deepEqual(events, []);
  assert.equal(db.disk.has('a:key'), false);
  assert.equal(db.transactions.length, 1);
  gate.release();
  await Promise.all([first, read, second]);
  assert.deepEqual(events, ['first', 'read first', 'second']);
  assert.equal(await storage.get('a:key'), 'second');

  const heldDelete = db.holdNextCommit();
  let removed = false;
  const deletion = storage.remove('a:key').then(() => { removed = true; });
  await heldDelete.entered;
  assert.equal(removed, false);
  assert.equal(db.disk.get('a:key'), 'second');
  heldDelete.release();
  await deletion;
  assert.equal(await storage.get('a:key'), null);
  assert.equal(db.opened, 1);
  assert.ok(db.transactions.every(({ mode, options }) => mode === 'readwrite' && options.durability === 'strict'));
});

test('overlapping sets keep both keys after reopening the adapter', async () => {
  const db = fakeIndexedDB();
  const options = { indexedDB: db.factory, localStorage: null };
  const storage = createStorage(options);
  const gate = db.holdNextCommit();
  const first = storage.set('a:library', 'latest library');
  await gate.entered;
  const second = storage.set('a:outbox', 'latest outbox');
  gate.release();
  await Promise.all([first, second]);
  const restarted = createStorage(options);
  assert.deepEqual(await Promise.all([restarted.get('a:library'), restarted.get('a:outbox')]),
    ['latest library', 'latest outbox']);
});

test('request errors and commit-time quota failures reject without changing saved data or stopping the queue', async () => {
  const db = fakeIndexedDB();
  const storage = createStorage({ indexedDB: db.factory, localStorage: null });
  await storage.set('a:library', 'saved');
  db.failNextRequest(new DOMException('Read failed.', 'UnknownError'));
  await assert.rejects(storage.get('a:library'), { name: 'UnknownError' });
  db.failNextCommit(new DOMException('Disk full.', 'QuotaExceededError'));
  const failed = storage.set('a:library', 'rejected');
  const after = storage.get('a:library');
  await assert.rejects(failed, { name: 'QuotaExceededError' });
  assert.equal(await after, 'saved');

  db.failNextCommit(new DOMException('Delete aborted.', 'AbortError'));
  await assert.rejects(storage.remove('a:library'), { name: 'AbortError' });
  assert.equal(await storage.get('a:library'), 'saved');
  await storage.set('a:library', 'new');
  assert.equal(await storage.get('a:library'), 'new');
});

test('blocked open rejects, closes a late connection, and allows retry', { timeout: 1500 }, async () => {
  const db = fakeIndexedDB();
  const options = { indexedDB: db.factory, localStorage: null };
  await createStorage(options).set('a:library', 'saved');
  const unblock = db.blockNextOpen();
  const storage = createStorage(options);
  await assert.rejects(storage.get('a:library'), /blocked/);
  unblock();
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(db.connections[1].closed, true);
  assert.equal(await storage.get('a:library'), 'saved');
  assert.equal(db.opened, 3);
});

test('open errors are retryable and unavailable or non-strict IndexedDB cannot save', async () => {
  const db = fakeIndexedDB();
  const area = legacyArea([['a:library', 'keep']]);
  const storage = createStorage({ indexedDB: db.factory, localStorage: area });
  db.failNextOpen(new DOMException('Cannot open.', 'UnknownError'));
  await assert.rejects(storage.get('a:library'), { name: 'UnknownError' });
  assert.deepEqual(area.reads, []);
  assert.equal(await storage.get('a:library'), 'keep');

  const unsupported = fakeIndexedDB({ strict: false });
  await assert.rejects(createStorage({ indexedDB: unsupported.factory, localStorage: area }).set('a:library', 'new'),
    /Strict IndexedDB durability/);
  assert.equal(unsupported.disk.size, 0);
  await assert.rejects(createStorage({ indexedDB: null, localStorage: area }).get('a:library'), /unavailable/);
});

test('legacy migration removes the original only after commit and skips an already moved copy', async () => {
  const db = fakeIndexedDB();
  const area = legacyArea([['a:library', 'legacy'], ['a:empty', ''], ['b:library', 'untouched']]);
  const options = { indexedDB: db.factory, localStorage: area };
  const storage = createStorage(options);
  const gate = db.holdNextCommit();
  const moving = storage.get('a:library');
  await gate.entered;
  assert.equal(area.data.get('a:library'), 'legacy');
  assert.equal(db.disk.has('a:library'), false);
  assert.deepEqual(area.removals, []);
  gate.release();
  assert.equal(await moving, 'legacy');
  assert.equal(db.disk.get('a:library'), 'legacy');
  assert.equal(area.data.has('a:library'), false);
  assert.equal(await storage.get('a:empty'), '');
  const restarted = createStorage(options);
  assert.equal(await restarted.get('a:library'), 'legacy');
  assert.deepEqual(area.reads, ['a:library', 'a:empty']);
  assert.equal(area.data.get('b:library'), 'untouched');
});

test('a failed migration preserves the only copy and can be retried', async () => {
  const db = fakeIndexedDB();
  const area = legacyArea([['a:library', 'legacy']]);
  const storage = createStorage({ indexedDB: db.factory, localStorage: area });
  db.failNextCommit(new DOMException('Disk full.', 'QuotaExceededError'));
  await assert.rejects(storage.get('a:library'), { name: 'QuotaExceededError' });
  assert.equal(area.data.get('a:library'), 'legacy');
  assert.deepEqual(area.removals, []);
  assert.equal(db.disk.has('a:library'), false);
  assert.equal(await storage.get('a:library'), 'legacy');
  assert.equal(area.data.has('a:library'), false);
});

test('legacy cleanup can retry after restart without resurrecting a deleted key or replacing newer text', async () => {
  const db = fakeIndexedDB();
  const area = legacyArea([['a:library', 'old library'], ['a:trash', 'old trash']]);
  area.blockCleanup(true);
  const options = { indexedDB: db.factory, localStorage: area };
  const storage = createStorage(options);
  await storage.set('a:library', 'new library');
  await storage.remove('a:trash');
  assert.equal(area.data.get('a:trash'), 'old trash');
  area.blockCleanup(false);
  const restarted = createStorage(options);
  assert.equal(await restarted.get('a:library'), 'new library');
  assert.equal(await restarted.get('a:trash'), null);
  assert.deepEqual(area.reads, []);
  assert.equal(area.data.size, 0);
});

test('a failed strict save rolls back an optimistic tap, and a committed tap opens after restart', async () => {
  const db = fakeIndexedDB();
  let sequence = 0;
  /** Makes a fresh store over the same database. It never contacts a transport in this test. */
  function open() {
    return createStore({
      account: 'a', storage: createStorage({ indexedDB: db.factory, localStorage: null }), api: {},
      clock: () => 1000, ids: () => `op-${++sequence}`,
    });
  }
  const store = open();
  await store.load();
  const { id } = await store.add({ title: 'Test series', chapter: 5 });
  const gate = db.holdNextCommit();
  db.failNextCommit(new DOMException('Disk full.', 'QuotaExceededError'));
  const tapping = store.plusOne(id);
  await gate.entered;
  assert.equal(store.get().entries[0].chapter, 6);
  gate.release();
  await assert.rejects(tapping, /Could not save on this device/);
  assert.equal(store.get().entries[0].chapter, 5);
  await store.plusOne(id);
  const restarted = open();
  await restarted.load();
  assert.equal(restarted.get().entries[0].chapter, 6);
  assert.equal(restarted.get().sync.waiting, 2);
});

test('the startup storage factory uses IndexedDB by default', async (t) => {
  const db = fakeIndexedDB();
  const area = legacyArea([['a:library', 'legacy']]);
  const indexed = Object.getOwnPropertyDescriptor(globalThis, 'indexedDB');
  const legacy = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
  t.after(() => {
    if (indexed) Object.defineProperty(globalThis, 'indexedDB', indexed);
    else delete globalThis.indexedDB;
    if (legacy) Object.defineProperty(globalThis, 'localStorage', legacy);
    else delete globalThis.localStorage;
  });
  Object.defineProperty(globalThis, 'indexedDB', { configurable: true, value: db.factory });
  Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: area });
  const storage = makeWebStorage();
  assert.equal(await storage.get('a:library'), 'legacy');
  await storage.set('a:library', 'durable');
  assert.equal(db.disk.get('a:library'), 'durable');
  assert.equal(area.data.has('a:library'), false);
});
