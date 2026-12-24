// Exercises the new HTTP adapter against the real SQL through a local PGlite gateway.
import assert from 'node:assert/strict';
import test from 'node:test';
import { createServerApi } from '../../app/data/server.js';
import { createStore } from '../../app/data/store.js';
import { memoryStorage } from '../data/helpers.mjs';
import { A, B, S1, S2, actor, database, op } from './helpers.mjs';

const config = { url: 'https://library.invalid', key: 'fake-public' };
const RPC = {
  apply_operation: ['public.apply_operation($1::jsonb, $2::uuid)', ['op', 'private_access']],
  pull_library: ['public.pull_library($1::bigint, $2::uuid)', ['since_cursor', 'private_access']],
  try_private_unlock: ['public.try_private_unlock($1::uuid, $2::boolean)', ['proof_token', 'require_recovery']],
  lock_private: ['public.lock_private($1::uuid)', ['access_token']],
  save_profile: ['public.save_profile($1::text, $2::text, $3::boolean)', ['display_name', 'desired_username', 'is_adult']],
};

/** Binds a mock bearer session to authenticated SQL. Can lose one reply after its transaction commits. */
function gateway(db, account, session) {
  const read = actor(db, 'authenticated', account, session);
  let loseWrite = false;

  /** Routes only the production transport's expected paths. SQL errors mimic the gateway's JSON status. */
  async function fetch(url, options) {
    const request = new URL(url);
    assert.equal(request.origin, config.url);
    assert.equal(options.headers.Authorization, `Bearer fake-${session}`);
    if (request.pathname === '/rest/v1/profiles') {
      assert.equal(options.method, 'GET');
      const rows = await read('select user_id, name, username, adult from public.profiles limit 2');
      return { ok: true, json: async () => rows };
    }
    const name = request.pathname.split('/').at(-1);
    assert.equal(request.pathname, `/rest/v1/rpc/${name}`);
    assert.equal(options.method, 'POST');
    assert.ok(Object.hasOwn(RPC, name));
    const [sql, keys] = RPC[name];
    const body = JSON.parse(options.body);
    assert.deepEqual(Object.keys(body).sort(), [...keys].sort());
    let result;
    try {
      [{ result }] = await read(`select ${sql} as result`, keys.map((key) => body[key]));
    } catch (error) {
      return { ok: false, status: error.code === '23505' ? 409 : 400, json: async () => ({ code: error.code }) };
    }
    if (name === 'apply_operation' && loseWrite) {
      loseWrite = false;
      throw new Error('Fixture lost the already committed reply');
    }
    return { ok: true, json: async () => result };
  }

  const api = createServerApi({
    config, account, fetch, auth: { getSession: async () => ({ account, accessToken: `fake-${session}` }) },
  });
  return {
    api,
    /** Causes the next SQL write to commit and then lose its reply. */
    dropWriteReply() { loseWrite = true; },
  };
}

// Verify the same adapter advances local sync, preserves operation receipts and respects SQL access control.
test('new server transport syncs the store and enforces private grants and profile ownership in SQL', async (t) => {
  const db = await database(t);
  const first = gateway(db, A, S1);
  const second = gateway(db, A, S2);
  const other = gateway(db, B, S1);
  const service = actor(db, 'service_role');
  let sequence = 0;
  const store = createStore({
    account: A, api: first.api, storage: memoryStorage(),
    clock: () => 1_700_000_000_000, ids: () => `device-${++sequence}`,
  });
  await store.load();
  const { id } = await store.add({ title: 'Seven taps', chapter: 4.25 });
  for (let n = 0; n < 7; n++) await store.plusOne(id);
  first.dropWriteReply();
  await store.syncNow();
  await store.syncNow();
  assert.equal(store.get().sync.waiting, 0);
  assert.equal(store.get().entries[0].chapter, 11.25);
  const initial = await second.api.pull();
  assert.equal(initial.changes[0].applied.length, 8);
  assert.equal((await second.api.push(op('stale', id, 'set', { version: 1, value: 99 }))).entry.chapter, 11.25);
  assert.deepEqual(await other.api.pull(), { cursor: 0, changes: [] });

  const tap = op('lost-tap', id, 'add', { value: 1 });
  first.dropWriteReply();
  await assert.rejects(first.api.push(tap), /Could not reach/);
  assert.deepEqual(await first.api.push(tap), { ok: true });
  assert.equal((await second.api.pull(initial.cursor)).changes[0].entry.chapter, 12.25);
  await store.setSettings({ theme: 'dark', aiKey: 'fixture-local' });
  await store.syncNow();
  const settings = (await second.api.pull(initial.cursor)).changes.find((change) => change.id === null);
  assert.deepEqual(settings.settings, { theme: 'dark' });

  await store.setPrivate(id, true);
  await store.syncNow();
  const redacted = (await second.api.pull(initial.cursor)).changes[0];
  assert.deepEqual(redacted, { id, version: 10, entry: null, hidden: true, applied: [] });
  const [{ signin }] = await service("select public.issue_private_proof($1,$2,'signin') as signin", [A, S1]);
  assert.equal(await first.api.unlock({ kind: 'code', token: signin }, { recovering: true }), null);
  const [{ proof }] = await service("select public.issue_private_proof($1,$2,'email_code') as proof", [A, S1]);
  const grant = await first.api.unlock({ kind: 'code', token: proof }, { recovering: true });
  assert.equal((await first.api.pull(null, { privateAccess: grant })).changes[0].entry.title, 'Seven taps');
  assert.equal((await second.api.pull(null, { privateAccess: grant })).changes[0].entry, null);
  assert.deepEqual(await first.api.push(op('private-no-grant', id, 'add', { value: 1 })),
    { conflict: true, entry: null });
  await first.api.lock(grant);
  assert.equal((await first.api.pull(null, { privateAccess: grant })).changes[0].entry, null);
  const normalGrant = await first.api.unlock({ kind: 'password', token: signin }, { recovering: false });
  assert.equal((await first.api.pull(null, { privateAccess: normalGrant })).changes[0].entry.title, 'Seven taps');
  await first.api.lock(normalGrant);

  assert.equal(await first.api.loadProfile(), null);
  const profile = { name: 'Fixture Reader', username: 'Fixture', adult: false };
  assert.deepEqual(await first.api.saveProfile(profile), profile);
  assert.deepEqual(await second.api.loadProfile(), profile);
  assert.equal(await other.api.loadProfile(), null);
  await assert.rejects(other.api.saveProfile({ ...profile, username: 'fixture' }), { code: 'USERNAME_TAKEN' });
});

// A checker write advances the cursor. A remote owner write still interrupts a local edit chain.
test('checker updates allow owner edits and a stale merged tap cannot rebase a Set', async (t) => {
  const db = await database(t);
  const first = gateway(db, A, S1).api;
  const second = gateway(db, A, S2).api;
  const service = actor(db, 'service_role');
  await first.push(op('create', 'series', 'create', { entry: { title: 'Fixture', chapter: 4 } }));
  const initial = await first.pull();
  await service("select public.record_source($1,'series','Site','https://reader.invalid/fixture',51)", [A]);
  const checked = await first.pull(initial.cursor);
  assert.ok(checked.cursor > initial.cursor);
  assert.equal(checked.changes[0].version, 1);
  assert.equal(checked.changes[0].entry.sources[0].chapter, 51);
  await second.push(op('remote', 'series', 'set', { value: 50, version: 1 }));
  await first.push(op('tap', 'series', 'add', { value: 1, version: 1 }));
  await first.push(op('tap-two', 'series', 'add', { value: 1, version: 1, after: 'tap' }));
  const set = op('local', 'series', 'set', { value: 10, version: 1, after: 'tap-two' });
  assert.equal((await first.push(set)).entry.chapter, 52);
  assert.deepEqual(await first.push({ ...set, version: 4 }), { ok: true });
  assert.equal((await second.pull()).changes[0].entry.chapter, 10);
});

// SQL refusals for one series must leave the rest of the outbox sendable.
test('a refused SQL write retains its local edit and syncs a different series', async (t) => {
  const db = await database(t);
  const api = gateway(db, A, S1).api;
  let sequence = 0;
  const store = createStore({
    account: A, api, storage: memoryStorage(), clock: () => 1_700_000_000_000, ids: () => `test-${++sequence}`,
  });
  await store.load();
  const { id: refused } = await store.add({ title: 'A'.repeat(301) });
  const { id: accepted } = await store.add({ title: 'Accepted', chapter: 2 });
  await store.plusOne(accepted);
  await store.syncNow();
  assert.equal(store.get().sync.waiting, 1);
  assert.match(store.get().sync.error, /server refused/);
  assert.equal(store.get().entries.find(({ id }) => id === refused).title.length, 301);
  const remote = await api.pull();
  assert.deepEqual(remote.changes.map(({ entry }) => [entry.id, entry.chapter]), [[accepted, 3]]);
});
