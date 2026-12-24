// Covers through the app's durable storage, independent from the library's save queue.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createStore, libraryKey } from '../../app/data/store.js';
import { createStorage } from '../../app/platform/storage.js';
import { fakeIndexedDB } from '../platform/fake-indexeddb.mjs';

const COVER_DB = 'manga-toshokan-covers';
const MB = 1024 * 1024;
const REF = 'https://images.example/old-cover.jpg';
const NEXT = 'https://images.example/new-cover.jpg';

/** Constructs large logical images by sharing one backing chunk. */
function imageMB(size) {
  const chunk = new Blob([new Uint8Array(MB)]);
  return new Blob(Array(size).fill(chunk), { type: 'image/png' });
}

/** Opens a library with the real storage adapter and a fake IndexedDB implementation. */
async function library(db, account = 'reader', readOnly = false) {
  const storage = createStorage({ indexedDB: db.factory, localStorage: null });
  let sequence = 0;
  const store = createStore({
    account, storage, api: { readOnly }, clock: () => 1000 + sequence,
    ids: () => `id-${++sequence}`,
  });
  await store.load();
  return { storage, store, scope: libraryKey(account, readOnly) };
}

test('cover bytes survive a restart with account and mode isolation and can be cleared without touching the library', async () => {
  const db = fakeIndexedDB();
  const { store } = await library(db);
  const added = await store.add({ title: 'Offline cover', cover: REF, chapter: 3 });
  const blob = new Blob(['photo bytes'], { type: 'image/png' });
  await store.covers.put(added.id, REF, blob);
  assert.doesNotMatch(db.disk.get(libraryKey('reader')), /photo bytes/);
  assert.ok([...db.records(COVER_DB).values()].some((value) => value instanceof Blob && value.size === blob.size));
  await store.dispose();
  assert.equal(await store.covers.get(added.id, REF), null);

  const reopened = await library(db);
  assert.equal(await (await reopened.store.covers.get(added.id, REF)).text(), 'photo bytes');
  const other = await library(db, 'other');
  const otherId = (await other.store.add({ title: 'Another account', cover: REF })).id;
  assert.equal(otherId, added.id);
  assert.equal(await other.store.covers.get(otherId, REF), null);
  await other.store.covers.put(otherId, REF, new Blob(['other bytes']));
  const live = await library(db, 'reader', true);
  const liveId = (await live.store.add({ title: 'Same account in live mode', cover: REF })).id;
  assert.equal(liveId, added.id);
  assert.equal(await live.store.covers.get(liveId, REF), null);

  const savedLibrary = db.disk.get(reopened.scope);
  await reopened.store.covers.clear();
  assert.equal(await reopened.store.covers.get(added.id, REF), null);
  assert.equal(db.disk.get(reopened.scope), savedLibrary);
  assert.equal(await (await other.store.covers.get(otherId, REF)).text(), 'other bytes');
  assert.equal(reopened.store.get().entries[0].chapter, 3);
  assert.equal(reopened.store.get().sync.waiting, 1);
});

test('the default 100 MB cap evicts a replaced cover first and the committed owner limit trims to 90%', async () => {
  const db = fakeIndexedDB();
  const { store, storage, scope } = await library(db);
  const first = (await store.add({ title: 'Older', cover: REF })).id;
  const second = (await store.add({ title: 'Newer', cover: REF })).id;
  const changed = (await store.add({ title: 'Replaced', cover: REF })).id;
  assert.equal(store.get().settings.coverLimit, 100 * MB);
  await store.covers.put(first, REF, imageMB(35));
  await store.covers.put(second, REF, imageMB(35));
  await store.covers.put(changed, REF, imageMB(20));
  const original = await storage.covers.list(scope);
  assert.equal(original.reduce((total, cover) => total + cover.bytes, 0), 90 * MB);
  await store.edit(changed, { cover: NEXT });
  await store.covers.put(changed, NEXT, imageMB(15));
  const kept = await storage.covers.list(scope);
  assert.equal(kept.reduce((total, cover) => total + cover.bytes, 0), 85 * MB);
  assert.equal(kept.some(({ key }) => key === JSON.stringify([changed, REF])), false);
  assert.equal((await store.covers.get(first, REF)).size, 35 * MB);
  assert.equal((await store.covers.get(second, REF)).size, 35 * MB);

  db.failNextCommit(new DOMException('Library save failed.', 'QuotaExceededError'));
  await assert.rejects(store.setSettings({ coverLimit: 50 * MB }), /Could not save/);
  assert.equal((await storage.covers.list(scope)).length, 3);
  await store.setSettings({ coverLimit: 50 * MB });
  await store.covers.get(first, REF);
  const trimmed = await storage.covers.list(scope);
  assert.equal(trimmed.length, 1);
  assert.ok(trimmed[0].bytes <= 45 * MB);
  assert.equal(store.get().settings.coverLimit, 50 * MB);
});

test('a slow cover transaction never blocks a library commit or waits in load or get', { timeout: 2000 }, async () => {
  const db = fakeIndexedDB();
  const gate = db.holdNextCommit(COVER_DB);
  const { store } = await library(db);
  await gate.entered;
  try {
    const { id } = await store.add({ title: 'Readable while covers wait', cover: REF });
    await store.plusOne(id);
    assert.equal(store.get().entries[0].chapter, 1);
  } finally {
    gate.release();
  }
  await store.covers.clear();
});

test('an expired private lookup cannot return bytes and a cover quota failure leaves the prior cache intact', async () => {
  const db = fakeIndexedDB();
  const storage = createStorage({ indexedDB: db.factory, localStorage: null });
  const store = createStore({
    account: 'reader', storage, api: { unlock: async () => ({}) }, ids: () => crypto.randomUUID(),
  });
  await store.load();
  await store.unlock(true);
  const { id } = await store.add({ title: 'Private', cover: REF, private: true });
  await store.covers.put(id, REF, new Blob(['private bytes']));
  const gate = db.holdNextCommit(COVER_DB);
  const inFlight = store.covers.get(id, REF);
  await gate.entered;
  store.lockPrivate();
  gate.release();
  assert.equal(await inFlight, null);
  assert.equal(await store.covers.get(id, REF), null);

  await store.unlock(true);
  db.failNextCommit(new DOMException('Disk full.', 'QuotaExceededError'), COVER_DB);
  await assert.rejects(store.covers.put(id, REF, new Blob(['replacement bytes'])), /Could not access saved covers/);
  assert.equal(await (await store.covers.get(id, REF)).text(), 'private bytes');
  db.failNextCommit(new DOMException('Disk full.', 'QuotaExceededError'), COVER_DB);
  await assert.rejects(store.covers.clear(), /Could not access saved covers/);
  assert.equal(await (await store.covers.get(id, REF)).text(), 'private bytes');
  assert.equal(store.get().sync.error, null);
});
