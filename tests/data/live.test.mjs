// Legacy library mapping, GET-only transport and live store isolation with faked requests.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createLiveApi } from '../../app/data/live.js';
import { createStore, libraryKey } from '../../app/data/store.js';
import { deferred, memoryStorage } from './helpers.mjs';

const config = { url: 'https://library.example', key: 'test-public' };

/** Creates a synthetic legacy manga row in the shape selected by the live transport. */
function row(id, patch = {}) {
  return {
    id, user_id: 'reader', title: `Fixture ${id}`, chapter: '12.5', status: 'Season 2 Ended',
    url: 'https://reading.example/story', cover_url: 'https://images.example/cover.jpg', source: 'Reading Site',
    last_known_chapter: '14.5', created_at: '2026-08-10T05:06:07+00:00',
    last_checked_at: '2026-08-11T01:02:03Z', ...patch,
  };
}

/** Provides a changing account, a controlled legacy table, and a transcript of every fake request. */
function fakeLibrary(initial = []) {
  let account = 'reader';
  let rows = initial;
  let fault;
  const calls = [];
  const auth = { getSession: async () => account && { account, accessToken: `test-token-${account}` } };
  const api = createLiveApi({ config, auth, pageSize: 2, fetch: async (address, options) => {
    const url = new URL(address);
    calls.push({ url, options });
    const marker = url.searchParams.get('id');
    const failure = fault?.(marker);
    if (failure) return failure;
    const after = marker ? Number(marker.slice(3)) : -1;
    const data = rows.filter((item) => Number(item.id) > after).slice(0, 2);
    return { ok: true, json: async () => structuredClone(data) };
  } });
  return {
    api, calls,
    /** Replaces the remote fixture rows. */
    setRows(next) { rows = next; },
    /** Installs a response override for selected pages. */
    setFault(next) { fault = next; },
    /** Changes which account auth currently represents. */
    setAccount(next) { account = next; },
  };
}

test('the live transport issues only GET on the configured manga path and maps every page', async () => {
  const fake = fakeLibrary([row(1), row(2, { status: 'Axed', url: '', source: null }), row(10)]);
  assert.equal(fake.api.readOnly, true);
  await assert.rejects(fake.api.push({ type: 'delete', entryId: '1' }), /read-only/);
  await assert.rejects(fake.api.setSettings({ theme: 'light' }), /read-only/);
  assert.equal(fake.calls.length, 0);
  const pulled = await fake.api.pull(null);
  assert.deepEqual(pulled.cursor.ids, ['1', '2', '10']);
  assert.deepEqual(fake.calls.map(({ url }) => url.searchParams.get('id')), [null, 'gt.2', 'gt.10']);
  for (const { url, options } of fake.calls) {
    assert.equal(url.origin, config.url);
    assert.equal(url.pathname, '/rest/v1/manga');
    assert.equal(url.searchParams.get('user_id'), 'eq.reader');
    assert.equal(url.searchParams.get('order'), 'id.asc');
    assert.equal(options.method, 'GET');
    assert.equal(options.body, undefined);
    assert.equal(options.redirect, 'error');
    assert.equal(options.headers.Authorization, 'Bearer test-token-reader');
    assert.ok(!url.href.includes('test-token'));
  }
  const [{ entry }] = pulled.changes;
  assert.deepEqual([entry.status, entry.season, entry.chapter], ['season_ended', 2, 12.5]);
  assert.equal(entry.cover, 'https://images.example/cover.jpg');
  assert.deepEqual(entry.sources, [{ site: 'Reading Site', url: entry.url, chapter: 14.5, checkedAt: Date.parse(row(1).last_checked_at) }]);
  assert.equal(pulled.changes[1].entry.status, 'cancelled');
});

test('a failure on a later page produces no tombstones, and a complete retry reports deletions', async () => {
  const fake = fakeLibrary([row(1), row(2), row(3)]);
  const { cursor } = await fake.api.pull(null);
  fake.setRows([row(1)]);
  fake.setFault((after) => after && { ok: false });
  await assert.rejects(fake.api.pull(cursor), /Could not read/);
  fake.setFault(null);
  const result = await fake.api.pull(cursor);
  assert.deepEqual(result.cursor.ids, ['1']);
  assert.deepEqual(result.changes.filter(({ entry }) => !entry).map(({ id }) => id), ['2', '3']);
});

test('malformed rows are reported with safe field names and never guessed or silently dropped', async () => {
  for (const [patch, field] of [
    [{ chapter: 'Chapter 17' }, 'chapter'], [{ chapter: [12] }, 'chapter'],
    [{ status: 'Secret raw status' }, 'status'], [{ cover_url: 'http://images.example/cover.jpg' }, 'cover'],
    [{ url: 'javascript:bad' }, 'series link'], [{ last_known_chapter: 'Unknown number' }, 'latest chapter'],
    [{ created_at: '2026-02-30T00:00:00Z' }, 'date added'],
  ]) {
    const { api } = fakeLibrary([row(1), row(2, patch)]);
    await assert.rejects(api.pull(null), { message: `Could not read library row 2 (${field}).` });
  }
});

test('a live transport refuses account mismatches, foreign rows and redirects', async () => {
  const fake = fakeLibrary([row(1)]);
  await assert.rejects(fake.api.pull(null, { account: 'other' }), /no longer signed in/);
  assert.equal(fake.calls.length, 0);
  fake.setRows([row(1, { user_id: 'other', title: 'Other user title' })]);
  await assert.rejects(fake.api.pull(null), { message: 'Could not verify library ownership.' });
  fake.setAccount('other');
  await assert.rejects(fake.api.pull(null, { account: 'reader' }), /no longer signed in/);
  assert.equal(fake.calls.length, 1);
  assert.equal((await fake.api.pull(null, { account: 'other' })).changes[0].entry.title, 'Other user title');
  const redirect = fakeLibrary([]);
  redirect.setFault(() => ({ ok: true, redirected: true, url: 'https://other.example/rest/v1/manga' }));
  await assert.rejects(redirect.api.pull(null), /configured server/);
  assert.equal(redirect.calls.length, 1);
});

test('account changes in flight prevent the old response from being committed', async () => {
  let account = 'reader';
  const entered = deferred(), release = deferred();
  const requests = [];
  const api = createLiveApi({
    config, auth: { getSession: async () => ({ account, accessToken: `test-token-${account}` }) },
    fetch: async (url, options) => {
      requests.push([url, options.headers.Authorization]);
      entered.resolve();
      await release.promise;
      return { ok: true, json: async () => [row(1)] };
    },
  });
  const store = createStore({ account, api, storage: memoryStorage() });
  await store.load();
  const syncing = store.syncNow();
  await entered.promise;
  account = 'other';
  release.resolve();
  await syncing;
  assert.deepEqual(store.get().entries, []);
  assert.equal(requests.length, 1);
  assert.equal(requests[0][1], 'Bearer test-token-reader');
});

test('the live store keeps edits and settings across restart and never sends or retires queued changes', async () => {
  const fake = fakeLibrary([row(1), row(2)]);
  const storage = memoryStorage();
  storage.data.set(libraryKey('reader'), 'demo contents must stay out of live');
  let ids = 0;
  /** Creates a new live store using the same durable account copy. */
  const open = () => createStore({ account: 'reader', storage, api: fake.api, clock: () => 1000, ids: () => `op-${++ids}` });
  const store = open();
  await store.load();
  await store.syncNow();
  await store.plusOne('1');
  await store.setSettings({ theme: 'dark' });
  await store.dispose();
  const reopened = open();
  await reopened.load();
  assert.equal(reopened.get().entries[0].chapter, 13.5);
  fake.setRows([row(2, { chapter: 'bad data' })]);
  await reopened.syncNow();
  assert.match(reopened.get().sync.error, /row 1 \(chapter\)/);
  assert.equal(reopened.get().entries.length, 2);
  fake.setRows([row(2)]);
  await reopened.syncNow();
  assert.deepEqual(reopened.get().sync, { online: true, waiting: 2, error: null, conflicts: [], readOnly: true });
  assert.equal(reopened.get().entries.find(({ id }) => id === '1').chapter, 13.5);
  assert.equal(reopened.get().settings.theme, 'dark');
  assert.ok(fake.calls.every(({ options }) => options.method === 'GET'));
});
