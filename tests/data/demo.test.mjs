// Standalone demo transport persistence across complete app restarts.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createDemoApi } from '../../app/data/demo.js';
import { createStore } from '../../app/data/store.js';
import { memoryStorage } from './helpers.mjs';

/** Creates fresh demo transports and stores backed by the same durable adapters. */
function demoDevice({ explicit = false } = {}) {
  const storage = memoryStorage();
  const serverStorage = explicit ? memoryStorage() : storage;
  let nextId = 0;

  /** Opens both sides without carrying their in-memory state across calls. */
  async function open() {
    const options = { seed: [{ title: 'Restart Test', chapter: 5 }] };
    if (explicit) options.storage = serverStorage;
    const api = createDemoApi('reader', options);
    const store = createStore({
      account: 'reader', storage, api, clock: () => 1000, ids: () => `restart-${++nextId}`,
    });
    await store.load();
    return { store, api };
  }

  return { open, storage, serverStorage };
}

for (const explicit of [false, true]) {
  test(`tap, trash, restore and settings survive restarting both sides (${explicit ? 'explicit' : 'store-injected'} adapter)`, async () => {
    const { open, storage, serverStorage } = demoDevice({ explicit });
    const { store } = await open();
    await store.syncNow();
    const [{ id }] = store.get().entries;
    await store.plusOne(id);
    await store.setSettings({ theme: 'dark', aiKey: 'local-only' });
    await store.trash(id);
    await store.syncNow();
    assert.equal(store.get().sync.waiting, 0);
    assert.equal(store.get().trash[0].chapter, 6);
    await store.restore(id);
    await store.setSettings({ bar: 'attached' });
    await store.dispose();

    const { store: restarted, api } = await open();
    const remote = await api.pull(null);
    assert.equal(remote.changes.find((change) => change.id === id).entry.trashedAt, 1000);
    assert.deepEqual(remote.changes.find((change) => change.id === null).settings, { theme: 'dark' });
    await restarted.syncNow();
    assert.deepEqual(restarted.get().sync, { online: true, waiting: 0, error: null, conflicts: [] });
    assert.deepEqual(restarted.get().entries.map(({ title, chapter }) => [title, chapter]), [['Restart Test', 6]]);
    assert.deepEqual(restarted.get().trash, []);
    assert.equal(restarted.get().settings.theme, 'dark');
    assert.equal(restarted.get().settings.bar, 'attached');
    assert.equal(restarted.get().settings.aiKey, 'local-only');
    assert.ok(storage.data.has('reader:library:v1'));
    assert.ok(serverStorage.data.has('reader:demo-server:v1'));
    assert.doesNotMatch(serverStorage.data.get('reader:demo-server:v1'), /local-only/);
  });
}

test('the persisted demo remembers accepted IDs when the phone has to resend after restart', async () => {
  const { open } = demoDevice({ explicit: true });
  const { api, store } = await open();
  await store.syncNow();
  await store.plusOne('demo-1');
  await store.edit('demo-1', { author: 'Queued after tap' });
  api.loseNextReply();
  api.failNextPull();
  await store.syncNow();
  assert.equal(store.get().sync.waiting, 2);
  await store.dispose();
  const { store: restarted } = await open();
  await restarted.syncNow();
  assert.deepEqual(restarted.get().sync, { online: true, waiting: 0, error: null, conflicts: [] });
  const [{ chapter, author }] = restarted.get().entries;
  assert.equal(chapter, 6);
  assert.equal(author, 'Queued after tap');
});

test('a rejected demo-server save leaves the row, cursor and receipt unchanged', async () => {
  const storage = memoryStorage();
  const api = createDemoApi('reader', { storage });
  const before = await api.pull(null);
  const op = { id: 'first', type: 'add', entryId: 'demo-1', value: 1, targetId: null, at: 1000 };
  storage.fail();
  await assert.rejects(api.push(op), /^Error: Could not save the demo server\.$/);
  assert.deepEqual(await api.pull(null), before);
  assert.deepEqual(await api.push(op), { ok: true });
  const reopened = createDemoApi('reader', { storage });
  assert.deepEqual(await reopened.push(op), { ok: true });
  const after = await reopened.pull(before.cursor);
  assert.equal(after.cursor, before.cursor + 1);
  assert.equal(after.changes[0].entry.chapter, before.changes[0].entry.chapter + 1);
});
