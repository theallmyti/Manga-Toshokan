// Store and transport integration tests, using only injected in-memory adapters.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createDemoServer } from '../../app/data/demo.js';
import { createStore } from '../../app/data/store.js';
import { device, deferred, memoryStorage } from './helpers.mjs';

test('opens from disk offline, projects core fields, and validates updates at the store boundary', async () => {
  const server = createDemoServer({ seed: [] });
  const { api, storage, store } = await device(server, 'local');
  api.setOffline(true);
  const { id } = await store.add({
    title: 'Café Dragon', aliases: ['Amber'], chapter: '10.1', known: [11, 11, 12],
    sources: [
      { site: 'One', url: 'https://one.invalid/series', chapter: 12, checkedAt: 10 },
      { site: 'Two', url: '', chapter: 13 },
    ],
  });
  assert.deepEqual(store.search('cafe dragon'), [{ id, blurred: false }]);
  assert.deepEqual(store.search('Amber'), [{ id, blurred: false }]);
  await store.setStatus(id, 'Season 2 Ended');
  await store.plusOne(id);
  assert.equal(store.get().entries[0].chapter, 11.1);
  assert.equal(store.get().entries[0].status, 'season_ended');
  assert.equal(store.get().entries[0].season, 2);
  assert.equal(store.get().entries[0].highest, 13);
  assert.equal(store.get().entries[0].newCount, 2);
  assert.equal(store.get().entries[0].disagree, true);
  await assert.rejects(store.edit(id, { newCount: 900 }), /Invalid|invalid/);
  await assert.rejects(store.edit(id, { title: '' }), /title/);
  await assert.rejects(store.edit(id, { cover: 'java\tscript:bad' }), /Invalid link/);
  await assert.rejects(store.edit(id, { url: 'javascript:bad' }), /Invalid link/);
  await assert.rejects(store.setChapter(id, 'Chapter 9'), /chapter/);
  await assert.rejects(store.setSettings({ unexpected: 'hidden' }), /invalid/);
  await store.setSettings({ coverLimit: 1, quiet: { on: true }, blurredSearch: null });
  assert.equal(store.get().settings.coverLimit, 50 * 1024 * 1024);
  assert.deepEqual(store.get().settings.quiet, { on: true, start: 0, end: 0 });

  const snapshot = store.get();
  snapshot.entries[0].aliases[0] = 'mutated';
  snapshot.settings.quiet.start = 80;
  const offlineOnly = { push: assert.fail, pull: assert.fail };
  const restarted = createStore({ account: 'reader', storage, api: offlineOnly });
  const kept = await restarted.load();
  assert.equal(kept.entries[0].chapter, 11.1);
  assert.deepEqual(kept.entries[0].aliases, ['Amber']);
  assert.equal(kept.settings.quiet.start, 0);
  assert.ok(storage.keys.every((key) => key.startsWith('reader')));
});

test('rapid taps serialize, save failures roll back and notify, and late local actions survive', async () => {
  const { store, storage, open } = await device(createDemoServer({ seed: [{ title: 'Lantern' }] }), 'writer');
  await store.syncNow();
  const id = store.get().entries[0].id;
  const seen = [];
  const stop = store.subscribe((value) => seen.push([value.entries[0]?.chapter, value.sync.error]));
  store.subscribe(() => { throw new Error('bad renderer'); });
  const gate = storage.hold();
  storage.fail();
  const first = store.plusOne(id);
  const second = store.plusOne(id);
  await gate.entered;
  assert.equal(store.get().entries[0].chapter, 1);
  gate.release();
  await assert.rejects(first, /^Error: Could not save on this device\.$/);
  await second;
  await Promise.all(Array.from({ length: 7 }, () => store.plusOne(id)));
  stop();
  assert.equal(store.get().entries[0].chapter, 8);
  assert.deepEqual(seen.slice(0, 3), [[1, null], [0, 'Could not save on this device.'], [1, null]]);
  await store.dispose();
  const restarted = await open();
  assert.equal(restarted.get().entries[0].chapter, 8);
  assert.equal(restarted.get().sync.waiting, 8);
  await restarted.syncNow();
  assert.equal(restarted.get().entries[0].chapter, 8);
  assert.equal(restarted.get().sync.waiting, 0);
});

test('targeted recommendation Undo preserves newer library actions', async () => {
  const { store } = await device(createDemoServer({ seed: [] }), 'reader');
  const { id: recommendation } = await store.add({ title: 'Series A' });
  const { id: other } = await store.add({ title: 'Series B' });
  await store.plusOne(other);
  assert.deepEqual(await store.undo(recommendation), { type: 'add', entryId: recommendation });
  assert.deepEqual(store.get().entries.map(({ id, chapter }) => [id, chapter]), [[other, 1]]);
  assert.equal(await store.undo(recommendation), null);
  assert.deepEqual(await store.undo(), { type: 'chapter', entryId: other });
  assert.equal(store.get().entries[0].chapter, 0);
});

test('BUG-15: retained Add Undo removes the exact entry after expiry and preserves Trash', async () => {
  const deviceA = await device(createDemoServer({ seed: [] }), 'retained-undo');
  const { store, storage } = deviceA;
  const { id, undoAdd } = await store.add({ title: '1' }, { retainUndo: true });
  const existing = await store.add({ title: '2' });
  await store.trash(existing.id);
  await store.syncNow();
  const trash = store.get().trash;
  deviceA.advance(8001);
  assert.equal(store.get().undo.seconds, 0);
  assert.equal(await store.undo(id), null);

  const other = await store.add({ title: '3' });
  storage.fail();
  await assert.rejects(undoAdd(), /Could not save on this device/);
  assert.ok(store.get().entries.some((entry) => entry.id === id));
  assert.equal(await undoAdd(), true);
  await store.syncNow();
  assert.equal(await undoAdd(), true);
  assert.deepEqual(store.get().entries.map((entry) => entry.id), [other.id]);
  assert.deepEqual(store.get().trash, trash);
  assert.deepEqual(await store.undo(), { type: 'add', entryId: other.id });
});

test('exact undo crosses a restart, an accepted tap and a second device', async () => {
  const server = createDemoServer({ seed: [{ title: 'Harbor', chapter: 10 }] });
  const a = await device(server, 'a');
  const b = await device(server, 'b');
  await Promise.all([a.store.syncNow(), b.store.syncNow()]);
  const id = 'demo-1';
  await a.store.setChapter(id, 20);
  await a.store.plusOne(id);
  await a.store.syncNow();
  await b.store.plusOne(id);
  await b.store.syncNow();
  await a.store.dispose();
  const restarted = await a.open();
  assert.equal((await restarted.undo()).type, 'chapter');
  await restarted.syncNow();
  assert.equal(restarted.get().entries[0].chapter, 21);
  assert.equal((await restarted.undo()).type, 'chapter');
  await restarted.syncNow();
  assert.equal(restarted.get().entries[0].chapter, 11);
  await b.store.syncNow();
  assert.equal(b.store.get().entries[0].chapter, 11);
  assert.equal(await restarted.undo(), null);
});

test('edit undo groups field and chapter changes, Trash restores all data and expires after 30 days', async () => {
  const a = await device(createDemoServer({ seed: [] }), 'trash');
  const { store } = a;
  const { id } = await store.add({ title: 'Clock Tower', chapter: 4 });
  await store.edit(id, { title: 'New Title', chapter: 12 });
  assert.equal((await store.undo()).type, 'edit');
  assert.equal(store.get().entries[0].title, 'Clock Tower');
  assert.equal(store.get().entries[0].chapter, 4);
  await store.trash(id);
  assert.equal(store.get().trash[0].trashedAt, 1000);
  a.advance(100);
  await store.trash(id);
  assert.equal(store.get().trash[0].trashedAt, 1000);
  assert.deepEqual(store.search('Clock'), []);
  assert.equal((await store.undo()).type, 'trash');
  assert.equal(store.get().entries[0].title, 'Clock Tower');
  await assert.rejects(store.deleteForever(id), /Trash/);
  await store.trash(id);
  await store.restore(id);
  await store.trash(id);
  await store.deleteForever(id);
  assert.deepEqual(store.get().trash, []);
  const { id: expired } = await store.add({ title: 'Old book' });
  await store.trash(expired);
  a.advance(30 * 86400000 - 1);
  await store.syncNow();
  assert.equal(store.get().trash.length, 1);
  a.advance(1);
  await store.dispose();
  const restarted = await a.open();
  assert.deepEqual(restarted.get().trash, []);
  assert.equal(await restarted.undo(), null);
  await restarted.syncNow();
  assert.equal(restarted.get().sync.waiting, 0);
});

test('an accepted push can lose its reply, the pull and a local commit without double-counting', async () => {
  const server = createDemoServer({ seed: [{ title: 'Rain' }] });
  const a = await device(server, 'retry');
  await a.store.syncNow();
  await a.store.plusOne('demo-1');
  a.api.loseNextReply();
  a.api.failNextPull();
  await a.store.syncNow();
  assert.equal(a.store.get().sync.waiting, 1);
  assert.equal(a.store.get().entries[0].chapter, 1);
  assert.match(a.store.get().sync.error, /Could not sync/);
  await a.store.dispose();
  const restarted = await a.open();
  a.storage.fail();
  await assert.rejects(restarted.syncNow(), /Could not save/);
  assert.equal(restarted.get().sync.waiting, 1);
  assert.equal(restarted.get().entries[0].chapter, 1);
  await restarted.syncNow();
  assert.equal(restarted.get().sync.waiting, 0);
  assert.equal(restarted.get().entries[0].chapter, 1);
  const observer = await device(server, 'observer');
  await observer.store.syncNow();
  assert.equal(observer.store.get().entries[0].chapter, 1);
});

test('a pull receipt confirms an accepted tap even when its push reply was lost', async () => {
  const a = await device(createDemoServer({ seed: [{ title: 'Cave' }] }), 'receipt');
  await a.store.syncNow();
  await a.store.plusOne('demo-1');
  await a.store.plusOne('demo-1');
  a.api.loseNextReply();
  await a.store.syncNow();
  assert.equal(a.store.get().sync.waiting, 1);
  assert.equal(a.store.get().entries[0].chapter, 2);
  await a.store.syncNow();
  assert.equal(a.store.get().sync.waiting, 0);
  assert.equal(a.store.get().entries[0].chapter, 2);
});

test('slow sync shares one pass and never delays a local save or overwrites a later tap', async () => {
  const storage = memoryStorage();
  const server = createDemoServer({ seed: [{ title: 'Space' }] });
  const api = server.connect('reader');
  const entered = deferred(), release = deferred();
  let block = false;
  const wrapped = {
    ...api,
    /** Gates a transport push independently of local saving. */
    async push(op, options) {
      if (block) {
        entered.resolve();
        await release.promise;
      }
      return api.push(op, options);
    },
  };
  let id = 0;
  const store = createStore({ account: 'reader', storage, api: wrapped, ids: () => `slow-${++id}` });
  await store.load();
  await store.syncNow();
  await store.plusOne('demo-1');
  block = true;
  const first = store.syncNow();
  await entered.promise;
  assert.equal(store.syncNow(), first);
  await store.plusOne('demo-1');
  assert.equal(store.get().entries[0].chapter, 2);
  release.resolve();
  await first;
  assert.equal(store.get().entries[0].chapter, 2);
  assert.equal(store.get().sync.waiting, 1);
  await store.syncNow();
  assert.equal(store.get().sync.waiting, 0);
});

test('mine rebases a paused chain and theirs abandons it without blocking other series', async () => {
  const server = createDemoServer({ seed: [{ title: 'Red' }, { title: 'Blue' }] });
  const a = await device(server, 'a');
  const b = await device(server, 'b');
  await Promise.all([a.store.syncNow(), b.store.syncNow()]);
  await a.store.edit('demo-1', { title: 'Red mine' });
  await a.store.plusOne('demo-1');
  await a.store.plusOne('demo-2');
  await b.store.edit('demo-1', { author: 'Remote author', title: 'Red remote' });
  await b.store.syncNow();
  await a.store.syncNow();
  const snapshot = a.store.get();
  assert.deepEqual(snapshot.sync.conflicts.map(({ entryId, mine, theirs }) => [entryId, mine.title, theirs.title]),
    [['demo-1', 'Red mine', 'Red remote']]);
  assert.equal(snapshot.sync.waiting, 2);
  assert.equal(snapshot.entries.find(({ id }) => id === 'demo-2').chapter, 1);
  await a.store.dispose();
  const restarted = await a.open();
  a.storage.fail();
  await assert.rejects(restarted.answerConflict('demo-1', 'mine'), /Could not save/);
  assert.equal(restarted.get().sync.conflicts.length, 1);
  await restarted.answerConflict('demo-1', 'mine');
  await restarted.syncNow();
  const mine = restarted.get().entries.find(({ id }) => id === 'demo-1');
  assert.deepEqual([mine.title, mine.author, mine.chapter], ['Red mine', 'Remote author', 1]);
  await b.store.edit('demo-1', { title: 'Give up' });
  await b.store.syncNow();
  assert.equal(b.store.get().sync.conflicts.length, 1);
  await b.store.answerConflict('demo-1', 'theirs');
  assert.equal(b.store.get().sync.waiting, 0);
  assert.equal(b.store.get().entries.find(({ id }) => id === 'demo-1').title, 'Red mine');
  assert.equal((await b.store.undo()).type, 'edit');
  assert.equal(b.store.get().entries.find(({ id }) => id === 'demo-1').author, '');
  assert.equal(b.store.get().entries.find(({ id }) => id === 'demo-1').title, 'Red mine');
  assert.equal(await b.store.undo(), null);
});

test('mine can recreate a series deleted remotely, without applying its old taps twice', async () => {
  const server = createDemoServer({ seed: [{ title: 'Stay', chapter: 3 }] });
  const a = await device(server, 'a');
  const b = await device(server, 'b');
  await Promise.all([a.store.syncNow(), b.store.syncNow()]);
  await a.store.edit('demo-1', { title: 'Keep this' });
  await a.store.plusOne('demo-1');
  await b.store.trash('demo-1');
  await b.store.deleteForever('demo-1');
  await b.store.syncNow();
  await a.store.syncNow();
  assert.equal(a.store.get().sync.conflicts[0].theirs, null);
  await a.store.answerConflict('demo-1', 'mine');
  await a.store.syncNow();
  assert.deepEqual(a.store.get().entries.map(({ title, chapter }) => [title, chapter]), [['Keep this', 4]]);
  await b.store.syncNow();
  assert.equal(b.store.get().entries[0].chapter, 4);
});

test('a series deleted during a pull retains a draft saved after that sync began', async () => {
  const server = createDemoServer({ seed: [{ title: 'Draft', chapter: 3 }] });
  const b = await device(server, 'b');
  const raw = server.connect('reader');
  const entered = deferred(), release = deferred();
  let block = false;
  const api = {
    ...raw,
    /** Waits before obtaining the remote snapshot for this device. */
    async pull(...args) {
      if (block) {
        entered.resolve();
        await release.promise;
      }
      return raw.pull(...args);
    },
  };
  const a = createStore({ account: 'reader', storage: memoryStorage(), api });
  await a.load();
  await Promise.all([a.syncNow(), b.store.syncNow()]);
  block = true;
  const syncing = a.syncNow();
  await entered.promise;
  await a.plusOne('demo-1');
  await b.store.trash('demo-1');
  await b.store.deleteForever('demo-1');
  await b.store.syncNow();
  release.resolve();
  await syncing;
  assert.equal(a.get().sync.conflicts[0].mine.chapter, 4);
  await a.answerConflict('demo-1', 'mine');
  await a.syncNow();
  assert.equal(a.get().entries[0].chapter, 4);
});

test('two devices making the same change do not ask the person to choose', async () => {
  const server = createDemoServer({ seed: [{ title: 'Same', chapter: 3 }, { title: 'Other', chapter: 1 }] });
  const a = await device(server, 'a');
  const b = await device(server, 'b');
  await Promise.all([a.store.syncNow(), b.store.syncNow()]);
  await a.store.setChapter('demo-1', '23');
  await b.store.setChapter('demo-1', '23');
  await b.store.syncNow();
  await a.store.syncNow();
  const snapshot = a.store.get();
  assert.equal(snapshot.sync.conflicts.length, 0);
  assert.equal(snapshot.sync.waiting, 0);
  assert.equal(snapshot.entries.find(({ id }) => id === 'demo-1').chapter, 23);
  // A real difference still asks.
  await a.store.setChapter('demo-2', '5');
  await b.store.setChapter('demo-2', '9');
  await b.store.syncNow();
  await a.store.syncNow();
  assert.deepEqual(a.store.get().sync.conflicts.map(({ mine, theirs }) => [mine.chapter, theirs.chapter]), [[5, 9]]);
});

test('a conflicting combined edit never partially writes its chapter', async () => {
  const server = createDemoServer({ seed: [{ title: 'Original', chapter: 3 }] });
  const a = await device(server, 'a');
  const b = await device(server, 'b');
  await Promise.all([a.store.syncNow(), b.store.syncNow()]);
  await a.store.edit('demo-1', { title: 'Combined', chapter: 19 });
  await b.store.plusOne('demo-1');
  await b.store.syncNow();
  await a.store.syncNow();
  assert.deepEqual(a.store.get().sync.conflicts.map(({ mine, theirs }) => [mine.chapter, theirs.chapter]), [[19, 4]]);
  await a.store.answerConflict('demo-1', 'theirs');
  await a.store.syncNow();
  assert.equal(a.store.get().entries[0].chapter, 4);
  assert.equal(a.store.get().entries[0].title, 'Original');
});

test('a malformed pull cannot advance the cursor, retire a pending tap, or expose wire errors', async () => {
  const raw = createDemoServer({ seed: [{ title: 'Good' }] }).connect('reader');
  let bad = false;
  const api = {
    ...raw,
    /** Substitutes a malformed change after the pending push has been accepted. */
    async pull(...args) {
      if (bad) return { cursor: 'skip receipts', changes: [{ id: 'demo-1', entry: { title: 'Wire detail' } }] };
      return raw.pull(...args);
    },
  };
  const store = createStore({ account: 'reader', storage: memoryStorage(), api });
  await store.load();
  await store.syncNow();
  await store.plusOne('demo-1');
  bad = true;
  await store.syncNow();
  assert.equal(store.get().sync.waiting, 1);
  assert.match(store.get().sync.error, /Could not sync/);
  assert.doesNotMatch(JSON.stringify(store.get()), /Wire detail/);
  bad = false;
  await store.syncNow();
  assert.equal(store.get().sync.waiting, 0);
  assert.equal(store.get().entries[0].chapter, 1);
});

test('a damaged account record is preserved and never made writable', async () => {
  const storage = memoryStorage();
  const key = 'reader:library:v1';
  const broken = '{"v":1,"account":"someone-else","private":"sensitive"}';
  storage.data.set(key, broken);
  const store = createStore({ account: 'reader', storage, api: {} });
  await assert.rejects(store.load(), /^Error: Could not open the saved library\.$/);
  await assert.rejects(store.add({ title: 'New' }), /unavailable/);
  assert.equal(storage.data.get(key), broken);
  assert.deepEqual(store.get().entries, []);
});

test('readingLog gives timed read events for public series only and skips Trash and undone taps', async () => {
  const server = createDemoServer({ seed: [] });
  const { store } = await device(server, 'pace');
  const a = await store.add({ title: 'Pace One', chapter: '0' });
  const b = await store.add({ title: 'Pace Two', chapter: '0' });
  await store.plusOne(a.id);
  await store.plusOne(a.id);
  await store.setChapter(a.id, '5');
  await store.plusOne(b.id);
  await store.trash(b.id);
  const events = store.readingLog();
  assert.deepEqual(events.map((e) => e.n), [1, 1, 3]);
  assert.ok(events.every((e) => Number.isFinite(e.at)));
});
