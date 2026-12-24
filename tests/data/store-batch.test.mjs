// Tests for store.batch and store.undoMany: many changes, one save, the same operations as one by one.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createDemoServer } from '../../app/data/demo.js';
import { createStore } from '../../app/data/store.js';
import { device } from './helpers.mjs';

const COUNT = 12;

/** A synced device holding COUNT made-up series, the first with one operation still waiting. */
async function library(name = 'bulk') {
  const seed = Array.from({ length: COUNT }, (_, i) => ({ title: `Series ${i + 1}`, chapter: i }));
  const d = await device(createDemoServer({ seed }), name);
  await d.store.syncNow();
  const ids = d.store.get().entries.map((entry) => entry.id);
  await d.store.plusOne(ids[0]);
  d.api.setOffline(true);
  const set = d.storage.set;
  d.writes = 0;
  d.storage.set = (...args) => { d.writes += 1; return set(...args); };
  d.ids = ids;
  return d;
}

/** The whole saved record of a device, with the outbox opened up. */
function saved(d) {
  const value = JSON.parse([...d.storage.data.values()][0]);
  return { ...value, outbox: JSON.parse(value.outbox) };
}

const KINDS = {
  chapter: { change: (id) => ({ type: 'chapter', id, value: 40 }), single: (store, id) => store.setChapter(id, 40) },
  status: { change: (id) => ({ type: 'status', id, status: 'completed' }), single: (store, id) => store.setStatus(id, 'completed') },
  trash: { change: (id) => ({ type: 'trash', id }), single: (store, id) => store.trash(id) },
};

for (const [name, kind] of Object.entries(KINDS)) {
  test(`${name}: a batch saves once and leaves exactly what one-by-one calls leave, also after Undo`, async () => {
    const one = await library();
    const many = await library();
    for (const id of one.ids) await kind.single(one.store, id);
    const opIds = await many.store.batch(many.ids.map(kind.change));
    assert.equal(many.writes, 1);
    assert.equal(opIds.length, COUNT);
    assert.deepEqual(saved(many), saved(one));

    for (let i = 0; i < COUNT; i += 1) await one.store.undo();
    many.writes = 0;
    assert.equal(await many.store.undoMany(opIds), COUNT);
    assert.equal(many.writes, 1);
    assert.deepEqual(saved(many).outbox, saved(one).outbox);
    assert.deepEqual(many.store.get().entries, one.store.get().entries);
    assert.deepEqual(many.store.get().trash, []);
    // Only the earlier +1 is still there to take back.
    assert.deepEqual(saved(many).undo.items.map((item) => item.entryId), [many.ids[0]]);
  });
}

test('undoMany takes back only the batch, not a tap made after it (N07)', async () => {
  const d = await library();
  const [first, ...rest] = d.ids;
  const opIds = await d.store.batch(rest.map(KINDS.chapter.change));
  await d.store.plusOne(first);
  assert.equal(await d.store.undoMany(opIds), rest.length);
  const chapters = d.store.get().entries.map((entry) => entry.chapter);
  assert.deepEqual(chapters, [2, ...rest.map((_, i) => i + 1)]);
  assert.deepEqual(await d.store.undo(), { type: 'chapter', entryId: first });
});

test('a failed write leaves a batch and its Undo untouched, and both work on a retry', async () => {
  const d = await library();
  const snapshot = () => [d.store.get().entries, d.store.get().undo, d.store.get().sync.waiting, saved(d)];
  const changes = d.ids.map(KINDS.trash.change);
  let before = snapshot();
  d.storage.fail();
  await assert.rejects(d.store.batch(changes), /Could not save on this device/);
  assert.deepEqual(snapshot().slice(0, 4), before);
  const opIds = await d.store.batch(changes);
  assert.equal(d.store.get().trash.length, COUNT);

  before = snapshot();
  d.storage.fail();
  await assert.rejects(d.store.undoMany(opIds), /Could not save on this device/);
  assert.deepEqual(snapshot(), before);
  assert.equal(await d.store.undoMany(opIds), COUNT);
  assert.equal(d.store.get().entries.length, COUNT);
});

test('one bad item rejects the whole batch without a write; empty and expired calls write nothing', async () => {
  const d = await library();
  const good = KINDS.status.change(d.ids[0]);
  for (const bad of [{ type: 'trash', id: 'nothing' }, { type: 'chapter', id: d.ids[1], value: 'x' }, { type: 'other', id: d.ids[1] }]) {
    await assert.rejects(d.store.batch([good, bad]));
  }
  assert.deepEqual(await d.store.batch([]), []);
  assert.equal(d.writes, 0);
  const opIds = await d.store.batch([good]);
  d.advance(8001);
  assert.equal(await d.store.undoMany(opIds), 0);
  assert.equal(d.writes, 1);
});

test('a whole large library fits one Undo', async () => {
  const seed = Array.from({ length: 300 }, (_, i) => ({ title: `Series ${i + 1}` }));
  const d = await device(createDemoServer({ seed }), 'large');
  await d.store.syncNow();
  const opIds = await d.store.batch(d.store.get().entries.map(({ id }) => KINDS.status.change(id)));
  assert.equal(opIds.length, 300);
  assert.equal(await d.store.undoMany(opIds), 300);
  assert.ok(d.store.get().entries.every((entry) => entry.status !== 'completed'));
});

test('an Undo that starts in time takes back the whole batch, even if time runs out meanwhile', async () => {
  const d = await library();
  await d.store.dispose();
  let now = 1000;
  let step = 0;
  const store = createStore({ account: 'reader', storage: d.storage, api: d.api, clock: () => (now += step), ids: (() => { let n = 0; return () => `late-${++n}`; })() });
  await store.load();
  const first = await store.batch(d.ids.map(KINDS.status.change));
  step = 1;
  now += 8000 - 4;
  assert.equal(await store.undoMany(first), COUNT);
  step = 0;
  const second = await store.batch(d.ids.map(KINDS.status.change));
  now += 8001;
  assert.equal(await store.undoMany(second), 0);
});
