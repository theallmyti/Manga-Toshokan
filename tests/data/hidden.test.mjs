// The hidden library in the real (read-only) app: it stays on the phone, hides when locked and survives refresh and reopening.
// Run with: node --test "tests/**/*.test.mjs"

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createLiveApi } from '../../app/data/live.js';
import { createStore } from '../../app/data/store.js';

const ACCOUNT = '11111111-1111-4111-8111-111111111111';
const config = { mode: 'live', url: 'https://abcdefgh.supabase.co', key: 'sb_publishable_test' };

/** A store over the real live API with a stand-in server holding one series. Only GET may reach it. */
function setup() {
  const mem = new Map();
  const storage = { get: async (k) => mem.get(k) ?? null, set: async (k, v) => mem.set(k, v), remove: async (k) => mem.delete(k) };
  const methods = [];
  const fetch = async (url, options) => {
    methods.push(options.method);
    const body = new URL(url).searchParams.has('id') ? [] : [{ id: 1, user_id: ACCOUNT, title: 'Secret', chapter: 3, status: 'reading', created_at: '2026-01-01T00:00:00Z' }];
    return { ok: true, redirected: false, url, json: async () => body };
  };
  const auth = { getSession: async () => ({ account: ACCOUNT, accessToken: 'aaa.bbb.ccc' }), checkPassword: async (p) => p === 'right-password' };
  const api = createLiveApi({ config, auth, fetch });
  let n = 0;
  const open = async () => { const store = createStore({ account: ACCOUNT, storage, api, clock: () => 5000, ids: () => `op-${++n}` }); await store.load(); return store; };
  return { open, methods, api };
}

/** [titles in Library, titles in Private]. */
const titles = (store) => [store.get().entries.map((e) => e.title), store.get().privateEntries.map((e) => e.title)];

test('a series moved into Private stays hidden after refresh and reopening, until the phone lock opens it', async () => {
  const { open, methods } = setup();
  let store = await open();
  await store.syncNow();
  await store.setPrivate('1', true);
  await store.syncNow();
  assert.deepEqual(titles(store), [[], []]);
  store = await open();
  await store.syncNow();
  assert.deepEqual(titles(store), [[], []]);
  assert.equal(await store.unlock({ kind: 'device' }), true);
  assert.deepEqual(titles(store), [[], ['Secret']]);
  await store.plusOne('1');
  assert.equal(store.get().privateEntries[0].chapter, 4);
  await store.setPrivate('1', false);
  assert.deepEqual(titles(store), [['Secret'], []]);
  assert.ok(methods.every((m) => m === 'GET'));
});

test('a made-up proof opens nothing, and the password works only as recovery', async () => {
  const { api } = setup();
  assert.equal(await api.unlock({ kind: 'code' }), null);
  assert.equal(await api.unlock({ kind: 'device' }, { recovering: true }), null);
  assert.equal(await api.unlock({ kind: 'password', value: 'wrong' }, { recovering: true }), null);
  assert.equal(await api.unlock({ kind: 'password', value: 'right-password' }, { recovering: true }), 'password');
});
