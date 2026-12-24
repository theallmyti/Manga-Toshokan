// The Convex connection and the one-time copy from the old server, with a pretend server.
import test from 'node:test';
import assert from 'node:assert/strict';
import { emptyOutbox, saveOutbox } from '../../app/core/outbox.js';
import { createConvexApi, createConvexAuth } from '../../app/data/convex.js';
import { makeEntry } from '../../app/data/model.js';
import { moveLibrary, oldLibrary } from '../../app/data/move.js';
import { initialRow } from '../../app/data/replica.js';

const config = { url: 'https://made-up.convex.cloud' };
const memory = (start = {}) => { const m = new Map(Object.entries(start)); return { m, get: async (k) => m.get(k) ?? null, set: async (k, v) => { m.set(k, v); }, remove: async (k) => { m.delete(k); } }; };
const token = (exp) => `a.${Buffer.from(JSON.stringify({ exp })).toString('base64url')}.c`;
const reply = (value) => ({ ok: true, json: async () => value });

/** A pretend server: answers by function name and keeps what it was asked. */
function server(answers) {
  const calls = [];
  const fetch = async (url, options) => {
    const body = JSON.parse(options.body);
    calls.push({ path: body.path, args: body.args, auth: options.headers.Authorization });
    const out = answers[body.path](body.args);
    return reply(out?.refused ? { status: 'error', errorData: out.refused } : { status: 'success', value: out });
  };
  return { fetch, calls };
}

test('expired access token is refreshed once for everyone asking at the same time', async () => {
  let now = 0;
  const { fetch, calls } = server({
    'auth:signIn': () => ({ userId: 'u1', accessToken: token(100), refreshToken: 'r1' }),
    'users:me': () => ({ email: 'a@example.com', username: 'made.up' }),
    'auth:refreshSession': () => ({ kind: 'rotated', tokens: { userId: 'u1', accessToken: token(5000), refreshToken: 'r2' } }),
  });
  const auth = createConvexAuth({ config, fetch, storage: memory(), clock: () => now });
  await auth.signIn('made.up', 'a made up password');
  now = 99_000;
  const [a, b] = await Promise.all([auth.getSession(), auth.getSession()]);
  assert.equal(a.expiresAt, 5_000_000);
  assert.deepEqual(a, b);
  assert.equal(calls.filter((c) => c.path === 'auth:refreshSession').length, 1);
});

test('a refused sign-in gives its code, and a library call is not sent for another account', async () => {
  const { fetch, calls } = server({ 'auth:signIn': () => ({ error: 'INVALID_CREDENTIALS' }), 'sync:pull': () => ({}) });
  const auth = createConvexAuth({ config, fetch, storage: memory() });
  await assert.rejects(auth.signIn('made.up', 'wrong'), { code: 'INVALID_CREDENTIALS' });
  await assert.rejects(createConvexApi({ config, auth, fetch, account: 'someone' }).pull(null));
  assert.equal(calls.some((c) => c.path === 'sync:pull'), false);
});

test('the copy takes unsent changes, leaves private series, and keeps the new username', async () => {
  const row = (id, title, extra) => initialRow({ ...makeEntry({ title, chapter: 3, ...extra }, id, 1), version: 1 });
  const outbox = saveOutbox({ ...emptyOutbox('old'), items: [{ op: { id: 'o1', entryId: 'a', type: 'add', value: 2, targetId: null, at: 2, version: 1 }, tries: 0, at: 0 }] });
  const storage = memory({
    'auth:live:v1': JSON.stringify({ session: { account: 'old' } }),
    'old:live-library:v1': JSON.stringify({ account: 'old', rows: [row('a', 'Open'), row('b', 'Hidden', { private: true })], conflicts: [], outbox, settings: {}, aiKey: '' }),
    'ui:firstRun:old:v1': JSON.stringify({ completed: true, name: 'N', username: 'old.name' }),
  });
  const old = await oldLibrary(storage);
  assert.deepEqual(old.entries.map((e) => [e.title, e.chapter]), [['Open', 5]]);
  const sent = [];
  const added = await moveLibrary({
    old, storage, username: 'new.name',
    api: { importEntries: async (list) => { sent.push(...list); return { added: list.length }; } },
    store: { account: 'new', syncNow: async () => {}, setSettings: async () => {} },
  });
  assert.equal(added, 1);
  assert.equal(sent.length, 1);
  assert.equal(JSON.parse(storage.m.get('ui:firstRun:new:v1')).username, 'new.name');
  assert.ok(storage.m.has('old:live-library:v1'), 'the old copy is left alone');
});
