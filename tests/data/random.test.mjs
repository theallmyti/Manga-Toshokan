// Seeded interleavings against an independent count of successful taps and undos.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createDemoServer } from '../../app/data/demo.js';
import { createSession } from '../../app/data/session.js';
import { createStore } from '../../app/data/store.js';
import { device, memoryStorage } from './helpers.mjs';

/** Returns a reproducible integer generator. */
function random(seed) {
  let value = seed;
  return (limit) => {
    value = (Math.imul(1664525, value) + 1013904223) >>> 0;
    return (value >>> 8) % limit;
  };
}

/** Drains both outboxes and verifies convergence against the ledger and a fresh device. */
async function settle(server, devices, stores, chapter, context) {
  for (const { api } of devices) api.setOffline(false);
  for (let pass = 0; pass < 40; pass++) {
    await Promise.all(stores.map((store) => store.syncNow().catch((error) => {
      assert.match(error.message, /Could not save on this device/);
    })));
    if (stores.every((store) => store.get().sync.waiting === 0 && store.get().sync.error === null)) break;
  }
  await Promise.all(stores.map((store) => store.syncNow()));
  for (const store of stores) {
    const view = store.get();
    assert.equal(view.sync.waiting, 0, context);
    assert.deepEqual(view.sync.conflicts, [], context);
    assert.equal(view.entries.find(({ id }) => id === 'demo-1').chapter, chapter, context);
    assert.doesNotMatch(JSON.stringify(view), /Concealed Fixture/, context);
    assert.doesNotMatch(store.exportBackup(), /Concealed Fixture/, context);
  }
  const observer = await device(server, 'observation');
  await observer.store.syncNow();
  assert.equal(observer.store.get().entries.find(({ id }) => id === 'demo-1').chapter, chapter, context);
}

/** Runs one seeded history of offline taps, undo, save failures, losses, restarts and account switches. */
async function exercise(seed) {
  const next = random(seed);
  const server = createDemoServer({
    seed: (account) => account === 'reader' ? [
      { title: 'Shared Ledger', chapter: 10.125 },
      { title: 'Shared Metadata' },
      { title: 'Concealed Fixture', private: true },
    ] : [{ title: 'Alternate Account' }],
  });
  const devices = ['left', 'right'].map((name) => {
    const api = server.connect('reader');
    const storage = memoryStorage();
    let id = 0;
    const session = createSession({
      storage, clock: () => 1000, ids: () => `${name}-${++id}`,
      apiFor: (account) => account === 'reader' ? api : server.connect(account),
    });
    return { api, storage, session };
  });
  const stores = await Promise.all(devices.map(({ session }) => session.switchAccount('reader')));
  const available = [0, 0];
  let net = 0;
  await Promise.all(stores.map((store) => store.syncNow()));
  for (let step = 0; step < 140; step++) {
    const side = next(2);
    const store = stores[side];
    const { api, storage, session } = devices[side];
    const context = `seed ${seed}, step ${step}, device ${side}`;
    switch (next(15)) {
      case 0:
      case 1:
      case 2: {
        await store.plusOne('demo-1');
        available[side]++;
        net++;
        break;
      }
      case 3: {
        const expected = available[side] > 0 ? 'chapter' : null;
        assert.equal((await store.undo())?.type ?? null, expected, context);
        if (expected) {
          available[side]--;
          net--;
        }
        break;
      }
      case 4:
      case 5: {
        const count = next(4) + 2;
        await Promise.all(Array.from({ length: count }, () => store.plusOne('demo-1')));
        available[side] += count;
        net += count;
        break;
      }
      case 6:
        api.loseNextReply();
        if (next(2)) api.failNextPull();
        await store.syncNow();
        break;
      case 7:
        api.setOffline(Boolean(next(2)));
        await store.syncNow();
        break;
      case 8:
        await session.signOut();
        stores[side] = await session.switchAccount('reader');
        break;
      case 9: {
        storage.fail();
        const chapter = store.get().entries.find(({ id }) => id === 'demo-1').chapter;
        await assert.rejects(store.plusOne('demo-1'), /Could not save/);
        assert.equal(store.get().entries.find(({ id }) => id === 'demo-1').chapter, chapter, context);
        break;
      }
      case 10:
        api.failNextPush();
        await store.syncNow();
        break;
      case 11:
        await Promise.all(stores.map((item) => item.syncNow()));
        break;
      case 12:
        api.setOffline(false);
        await store.syncNow();
        break;
      case 13:
        assert.deepEqual(store.search('Concealed Fixture'), [], context);
        assert.doesNotMatch(JSON.stringify(store.get()), /Concealed Fixture/, context);
        break;
      case 14: {
        const switching = session.switchAccount('alternate');
        assert.equal(session.get(), null, context);
        const alternate = await switching;
        await alternate.syncNow();
        assert.deepEqual(alternate.get().entries.map(({ title }) => title), ['Alternate Account'], context);
        assert.deepEqual(store.get().entries, [], context);
        stores[side] = await session.switchAccount('reader');
        break;
      }
    }
  }
  await settle(server, devices, stores, 10.125 + net, `seed ${seed}`);

  const writer = next(2);
  const other = 1 - writer;
  for (const { api } of devices) api.setOffline(false);
  await stores[writer].edit('demo-2', { title: 'Local choice' });
  await stores[other].edit('demo-2', { title: 'Remote choice' });
  // Use clean transports to remove previously scheduled faults while keeping the durable outboxes.
  for (let side = 0; side < 2; side++) {
    await devices[side].session.signOut();
    stores[side] = createStore({
      account: 'reader', storage: devices[side].storage, api: server.connect('reader'),
      clock: () => 1000,
    });
    await stores[side].load();
  }
  await stores[other].syncNow();
  await stores[writer].syncNow();
  assert.equal(stores[writer].get().sync.conflicts[0]?.entryId, 'demo-2', `seed ${seed}`);
  const chooseMine = Boolean(next(2));
  await stores[writer].answerConflict('demo-2', chooseMine ? 'mine' : 'theirs');
  await stores[writer].syncNow();
  await stores[other].syncNow();
  for (const store of stores) {
    assert.equal(store.get().entries.find(({ id }) => id === 'demo-2').title,
      chooseMine ? 'Local choice' : 'Remote choice', `seed ${seed}`);
  }
}

test('two devices converge after 24 seeded histories with failures, restarts, account switches and conflicts', async () => {
  for (let seed = 1; seed <= 24; seed++) await exercise(seed);
});
