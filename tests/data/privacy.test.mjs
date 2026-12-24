// Account isolation, private access, backup and cover-cache integration tests.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createSession } from '../../app/data/session.js';
import { createDemoServer } from '../../app/data/demo.js';
import { createStore } from '../../app/data/store.js';
import { createCoverCache } from '../../app/data/covers.js';
import { deferred, device, memoryStorage } from './helpers.mjs';

test('locked private search is blurred by default and hidden only by an explicit opt-out', async () => {
  const { store } = await device(createDemoServer({ seed: [] }), 'blur');
  const { id } = await store.add({ title: 'Hidden Orchard', private: true });
  assert.equal(store.get().settings.blurredSearch, null);
  assert.deepEqual(store.search('Hidden Orchard'), [{ id, blurred: true }]);
  await store.setSettings({ blurredSearch: false });
  assert.deepEqual(store.search('Hidden Orchard'), []);
  await store.setSettings({ blurredSearch: true });
  assert.deepEqual(store.search('Hidden Orchard'), [{ id, blurred: true }]);
});

test('locked snapshots, search, undo, errors, backups and transport do not expose private fields', async () => {
  const title = 'Cipher Orchards';
  const alias = 'Reserved Alias';
  const key = 'local-only-setting';
  const seen = [];
  const server = createDemoServer({ seed: [], verifyPrivate: (proof) => proof === true });
  const raw = server.connect('reader');
  const api = {
    ...raw,
    /** Captures outgoing operations without logging them. */
    async push(op, options) { seen.push(op); return raw.push(op, options); },
  };
  let sequence = 0;
  const storage = memoryStorage();
  const store = createStore({ account: 'reader', storage, api, ids: () => `private-${++sequence}` });
  await store.load();
  await store.setSettings({ aiKey: key, blurredSearch: true });
  assert.equal(await store.unlock(true), true);
  const { id } = await store.add({ title, aliases: [alias], author: 'Reserved Author', private: true });
  await store.plusOne(id);
  store.lockPrivate();
  assert.deepEqual(store.get().entries, []);
  assert.deepEqual(store.get().privateEntries, []);
  assert.deepEqual(store.search(title), [{ id, blurred: true }]);
  assert.deepEqual(store.search(alias), [{ id, blurred: true }]);
  assert.deepEqual(store.search('Reserved Author'), []);
  assert.deepEqual(store.get().undo, { seconds: 0, action: null });
  assert.equal(await store.undo(), null);
  assert.doesNotMatch(store.exportBackup(), /Cipher Orchards|Reserved|local-only-setting/);
  await assert.rejects(store.edit(id, { title }), /^Error: Series unavailable\.$/);
  await store.syncNow();
  assert.deepEqual(seen.map(({ type }) => type), ['settings']);
  assert.equal(store.get().sync.waiting, 2);
  assert.equal(await store.unlock(true), true);
  assert.deepEqual(store.search(title), [{ id, blurred: false }]);
  await store.syncNow();
  assert.equal(store.get().sync.waiting, 0);
  assert.equal(store.get().privateEntries[0].title, title);
  assert.equal(store.get().privateEntries[0].chapter, 1);
  assert.ok(seen.every((op) => !JSON.stringify(op).includes(key)));
  assert.doesNotMatch(store.exportBackup(), /local-only-setting/);
  await store.trash(id);
  await store.syncNow();
  store.lockPrivate();
  assert.deepEqual(store.get().trash, []);
  const outsider = server.connect('reader');
  const locked = await outsider.pull(null);
  const stranger = await server.connect('different-account').pull(null);
  assert.deepEqual(locked.changes.filter(({ id }) => id !== null).map(({ id, hidden, entry }) => ({ id, hidden, entry })),
    [{ id, hidden: true, entry: null }]);
  assert.doesNotMatch(JSON.stringify(locked), /Cipher Orchards|Reserved|local-only-setting/);
  assert.deepEqual(stranger.changes, []);
  const second = await device(server, 'second');
  await second.store.syncNow();
  assert.deepEqual(second.store.search(title), []);
  assert.equal(await second.store.unlock(true), true);
  await second.store.syncNow();
  assert.equal(second.store.get().trash[0].title, title);
  assert.equal(second.store.get().settings.aiKey, '');
  await store.dispose();
  const rebooted = createStore({ account: 'reader', storage, api });
  assert.doesNotMatch(JSON.stringify(await rebooted.load()), /Cipher Orchards|Reserved/);
  assert.deepEqual(rebooted.get().trash, []);
});

test('a remote privacy change redacts previously public rows and defers locked conflicts', async () => {
  const title = 'The Violet Archive';
  const server = createDemoServer({ seed: [{ title }], verifyPrivate: (proof) => proof === true });
  const a = await device(server, 'a');
  const b = await device(server, 'b');
  await Promise.all([a.store.syncNow(), b.store.syncNow()]);
  await b.store.edit('demo-1', { author: 'local author' });
  await a.store.setPrivate('demo-1', true);
  await a.store.syncNow();
  assert.equal(a.store.get().sync.waiting, 0);
  await b.store.syncNow();
  assert.deepEqual(b.store.get().entries, []);
  assert.deepEqual(b.store.get().sync.conflicts, []);
  assert.doesNotMatch(JSON.stringify(b.store.get()), /The Violet Archive|local author/);
  assert.doesNotMatch(b.store.exportBackup(), /The Violet Archive|local author/);
  assert.equal(b.store.get().sync.waiting, 1);
  assert.equal(await b.store.unlock(true), true);
  await b.store.syncNow();
  assert.equal(b.store.get().sync.conflicts[0].mine.author, 'local author');
  assert.equal(b.store.get().sync.conflicts[0].theirs.title, title);
  b.store.lockPrivate();
  assert.deepEqual(b.store.get().sync.conflicts, []);
  await assert.rejects(b.store.answerConflict('demo-1', 'mine'), /unavailable/);
  assert.equal(await b.store.unlock(true), true);
  await b.store.answerConflict('demo-1', 'theirs');
  await b.store.setPrivate('demo-1', false);
  assert.equal(b.store.get().entries[0].title, title);
  b.store.lockPrivate();
  assert.deepEqual(b.store.get().entries, []);
  await b.store.unlock(true);
  await b.store.syncNow();
  b.store.lockPrivate();
  assert.equal(b.store.get().entries[0].title, title);
  await a.store.syncNow();
  assert.equal(a.store.get().entries[0].title, title);
});

test('private proof waits survive reload, and a late proof cannot reopen a locked store', async () => {
  const entered = deferred(), release = deferred();
  const server = createDemoServer({
    seed: [{ title: 'Behind Lock', private: true }],
    /** Optionally holds proof verification until manually released. */
    async verifyPrivate(proof) {
      if (proof === 'late') {
        entered.resolve();
        await release.promise;
      }
      return proof === true || proof === 'late';
    },
  });
  const a = await device(server, 'auth');
  assert.equal(await a.store.unlock(false), null);
  assert.equal(await a.store.unlock(false), null);
  assert.equal(await a.store.unlock(false), null);
  await a.store.dispose();
  const restarted = await a.open();
  assert.equal(await restarted.unlock(true), null);
  a.advance(5 * 60 * 1000 - 1);
  assert.equal(await restarted.unlock(true), null);
  a.advance(1);
  const late = restarted.unlock('late');
  await entered.promise;
  restarted.lockPrivate();
  release.resolve();
  assert.equal(await late, null);
  await restarted.syncNow();
  assert.deepEqual(restarted.get().privateEntries, []);
  a.storage.fail();
  await assert.rejects(restarted.unlock(true), /Could not save/);
  assert.deepEqual(restarted.get().privateEntries, []);
  assert.equal(await restarted.unlock(true), true);
  await restarted.syncNow();
  assert.equal(restarted.get().privateEntries[0].title, 'Behind Lock');
});

test('a private pull in flight cannot expose content after lock or advance past the next unlocked refresh', async () => {
  const server = createDemoServer({ seed: [{ title: 'Unseen', private: true }], verifyPrivate: () => true });
  const entered = deferred(), release = deferred();
  const raw = server.connect('reader');
  let block = true;
  const api = {
    ...raw,
    /** Captures a real private reply, then holds it across the lock. */
    async pull(...args) {
      const reply = await raw.pull(...args);
      if (block) {
        block = false;
        entered.resolve();
        await release.promise;
      }
      return reply;
    },
  };
  const storage = memoryStorage();
  const store = createStore({ account: 'reader', storage, api });
  await store.load();
  await store.unlock(true);
  const checking = store.syncNow();
  await entered.promise;
  store.lockPrivate();
  release.resolve();
  await checking;
  assert.doesNotMatch(JSON.stringify(store.get()), /Unseen/);
  assert.ok([...storage.data.values()].every((text) => !text.includes('Unseen')));
  await store.unlock(true);
  await store.syncNow();
  assert.equal(store.get().privateEntries[0].title, 'Unseen');
});

test('the default demo accepts platform proof markers and requires recovery during a wait', async () => {
  const server = createDemoServer({ seed: [{ title: 'Locked Demo', private: true }] });
  const { store } = await device(server, 'proof');
  for (let attempt = 0; attempt < 3; attempt++) assert.equal(await store.unlock(null), null);
  assert.equal(await store.unlock({ kind: 'device', demo: true }), null);
  assert.equal(await store.unlock({ kind: 'code', demo: false }), null);
  assert.equal(await store.unlock({ kind: 'code', demo: true }), true);
  await store.syncNow();
  assert.equal(store.get().privateEntries[0].title, 'Locked Demo');
});

test('account switch hides old library and settings immediately while network and storage are in flight', async () => {
  const storage = memoryStorage();
  const server = createDemoServer({
    seed: (account) => [{ title: `${account} seed` }],
    verifyPrivate: (proof) => proof === true,
  });
  const entered = deferred(), release = deferred();
  let block = true;
  let next = 0;
  const session = createSession({
    storage, ids: () => `session-${++next}`,
    /** Connects a transport scoped to this account while optionally holding Alice's pull reply. */
    apiFor(account) {
      const api = server.connect(account);
      return {
        ...api,
        /** Holds an already-produced reply to exercise the switch race. */
        async pull(...args) {
          const reply = await api.pull(...args);
          if (account === 'alice' && block) {
            block = false;
            entered.resolve();
            await release.promise;
          }
          return reply;
        },
      };
    },
  });
  const snapshots = [];
  session.subscribe((snapshot) => snapshots.push(JSON.stringify(snapshot)));
  const alice = await session.switchAccount('alice');
  await alice.unlock(true);
  await alice.add({ title: 'Alice Private', private: true });
  await alice.setSettings({ aiKey: 'alice-key' });
  const checking = alice.syncNow();
  await entered.promise;
  const gate = storage.hold();
  const saving = alice.add({ title: 'Alice Writes' });
  await gate.entered;
  const marker = snapshots.length;
  const switching = session.switchAccount('bob');
  assert.equal(session.get(), null);
  assert.equal(session.getStore(), null);
  assert.deepEqual(alice.get().entries, []);
  assert.deepEqual(alice.get().privateEntries, []);
  assert.equal(alice.get().settings.aiKey, '');
  release.resolve();
  gate.release();
  await Promise.all([saving, checking]);
  const bob = await switching;
  await bob.syncNow();
  await assert.rejects(alice.add({ title: 'stale writer' }), /unavailable/);
  assert.deepEqual(session.get().entries.map(({ title }) => title), ['bob seed']);
  assert.ok(snapshots.slice(marker).every((snapshot) => !/Alice|alice-key|alice seed/.test(snapshot)));
  const intermediate = session.switchAccount('bob');
  const reopen = session.switchAccount('alice');
  assert.equal(await intermediate, null);
  assert.ok(await reopen);
  assert.equal(session.get().settings.aiKey, 'alice-key');
  assert.equal(session.get().entries[0].title, 'Alice Writes');
  assert.deepEqual(session.get().privateEntries, []);
  await session.signOut();
  assert.equal(session.get(), null);
});

test('backups validate without writes, merge atomically by ID, and preserve keys on their own device', async () => {
  const source = await device(createDemoServer({ seed: [], verifyPrivate: () => true }), 'source');
  await source.store.unlock(true);
  const { id } = await source.store.add({ title: 'Original', chapter: 4.5 });
  await source.store.add({ title: 'Private Backup', private: true });
  await source.store.setSettings({ theme: 'dark', aiKey: 'source-key', quiet: { on: true, start: 80 } });
  const exported = source.store.exportBackup();
  assert.doesNotMatch(exported, /source-key/);
  const target = await device(createDemoServer({ seed: [], verifyPrivate: () => true }), 'target');
  await target.store.setSettings({ aiKey: 'target-key' });
  await target.store.add({ title: 'Keep this entry' });
  const previous = [...target.storage.data.values()];
  const parsed = target.store.readBackup(exported);
  assert.deepEqual([...target.storage.data.values()], previous);
  await assert.rejects(target.store.restoreBackup(parsed), /unavailable/);
  assert.deepEqual([...target.storage.data.values()], previous);
  assert.throws(() => target.store.readBackup('{"secret":'), /^Error: Invalid backup file\.$/);
  assert.throws(() => target.store.readBackup(JSON.stringify({ ...parsed, entries: [parsed.entries[0], parsed.entries[0]] })), /Invalid backup/);
  assert.throws(() => target.store.readBackup(JSON.stringify({ ...parsed, settings: { aiKey: 'leaked' } })), /Invalid backup/);
  await target.store.unlock(true);
  target.storage.fail();
  await assert.rejects(target.store.restoreBackup(parsed), /Could not save/);
  assert.equal(target.store.get().entries.length, 1);
  await target.store.restoreBackup(parsed);
  await target.store.edit(id, { title: 'Modified', chapter: 7 });
  await target.store.restoreBackup(parsed);
  assert.deepEqual(target.store.get().entries.map(({ title, chapter }) => [title, chapter]), [
    ['Keep this entry', 0], ['Original', 4.5],
  ]);
  assert.equal(target.store.get().settings.aiKey, 'target-key');
  assert.equal(target.store.get().settings.theme, 'dark');
  assert.equal(target.store.get().privateEntries[0].title, 'Private Backup');
  await target.store.syncNow();
  assert.equal(target.store.get().sync.waiting, 0);
  await target.store.dispose();
  const restarted = await target.open();
  assert.ok(restarted.get().entries.some((entry) => entry.id === id));
  assert.deepEqual(restarted.get().privateEntries, []);
});

test('cover cache updates recency, evicts replaced covers first and isolates account records', async () => {
  const mb = 1024 * 1024;
  const accounts = new Map([['a', new Map([
    ['old', { key: 'old', bytes: 16 * mb, usedAt: 80, old: false }],
    ['least', { key: 'least', bytes: 16 * mb, usedAt: 10, old: false }],
    ['newer', { key: 'newer', bytes: 30 * mb, usedAt: 20, old: false }],
  ])], ['b', new Map()]]);
  const storage = {
    /** Lists cover metadata for one account. */
    async list(account) { return [...accounts.get(account).values()]; },
    /** Reads one account's cover. */
    async read(account, key) { return accounts.get(account).get(key); },
    /** Saves the new cache record for one account. */
    async write(account, record) { accounts.get(account).set(record.key, record); },
    /** Removes the specified cover from the account's cache. */
    async remove(account, key) { accounts.get(account).delete(key); },
  };
  const a = createCoverCache({ account: 'a', storage, clock: () => 100 });
  const b = createCoverCache({ account: 'b', storage });
  await a.markOld('old');
  assert.deepEqual(await a.prune(50 * mb), ['old', 'least']);
  const image = new Blob(['image'], { type: 'image/png' });
  await a.put('new', image, 50 * mb);
  assert.equal(await b.get('new'), null);
  assert.equal(await a.get('new'), image);
  assert.equal(accounts.get('a').get('new').usedAt, 100);
  await b.put('new', new Blob(['other']));
  await a.remove('new');
  assert.equal(await a.get('new'), null);
  assert.equal(await (await b.get('new')).text(), 'other');
  await assert.rejects(a.put('bad', 'sensitive adapter detail'), /^Error: Could not access saved covers\.$/);
});
