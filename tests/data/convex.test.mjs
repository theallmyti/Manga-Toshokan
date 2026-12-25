// The Convex connection and the one-time copy from the old server, with a pretend server.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { emptyOutbox, saveOutbox } from '../../app/core/outbox.js';
import { createConvexApi, createConvexAuth, FAILURES, SENTENCES } from '../../app/data/convex.js';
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

test('every code the server can send has its own sentence that fits a notice', () => {
  const dir = new URL('../../convex/', import.meta.url);
  const source = readdirSync(dir).filter((f) => f.endsWith('.ts')).map((f) => readFileSync(new URL(f, dir), 'utf8')).join('\n');
  const codes = new Set([...source.matchAll(/(?:ConvexError\(|error: )"([A-Z_]+)"/g)].map((m) => m[1]));
  // What the password component returns, which the server passes on.
  ['PASSWORD_TOO_SHORT', 'PASSWORD_TOO_LONG', 'PASSWORD_HAS_SURROUNDING_WHITESPACE', 'PASSWORD_TOO_COMMON',
    'INVALID_CREDENTIALS', 'RATE_LIMITED'].forEach((c) => codes.add(c));
  assert.ok(codes.has('NOT_SIGNED_IN') && codes.has('OPERATION_REJECTED'), 'the scan found the server codes');
  for (const code of codes) assert.ok(SENTENCES[code], `no sentence for ${code}`);
  for (const text of [...Object.values(SENTENCES), ...Object.values(FAILURES)]) assert.ok(text.length <= 80, text);
  assert.equal(new Set(Object.values(FAILURES)).size, Object.keys(FAILURES).length);
});

/** The error one sign-in gives when the request behaves like `fetch`. */
async function failureOf(fetch) {
  const auth = createConvexAuth({ config, fetch, storage: memory() });
  return auth.signIn('made.up', 'a made up password').then(() => assert.fail('should fail'), (error) => error);
}

const answer = (status, body) => async () => ({ status, json: async () => { if (body === undefined) throw new SyntaxError('x'); return body; } });

test('each kind of failure gives its own sentence and no code', async () => {
  const cases = [
    [async () => { throw new TypeError('offline'); }, FAILURES.network],
    [answer(503), FAILURES.server],
    [answer(500, {}), FAILURES.server],
    [answer(429), FAILURES.server],
    [answer(560, { status: 'error', errorMessage: 'x' }), FAILURES.server],
    [answer(200), FAILURES.unreadable],
    [answer(400, { code: 'x' }), FAILURES.unknown],
  ];
  for (const [fetch, sentence] of cases) {
    const error = await failureOf(fetch);
    assert.equal(error.message, sentence);
    assert.equal(error.code, undefined);
  }
});

test('a request that runs out of time says so', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const hang = (url, { signal }) => new Promise((resolve, reject) => signal.addEventListener('abort', () => reject(new Error('aborted'))));
  const pending = failureOf(hang);
  for (let i = 0; i < 5; i += 1) await new Promise(setImmediate);
  t.mock.timers.tick(30_000);
  assert.equal((await pending).message, FAILURES.timeout);
});

test('a refusal sent with an error status keeps its code', async () => {
  const error = await failureOf(answer(560, { status: 'error', errorData: 'OPERATION_REJECTED' }));
  assert.equal(error.code, 'OPERATION_REJECTED');
  assert.equal(error.message, SENTENCES.OPERATION_REJECTED);
});

test('a returned sign-up refusal gives its code and sentence, and nobody is signed in', async () => {
  for (const [code, sentence] of [['EMAIL_TAKEN', SENTENCES.EMAIL_TAKEN], ['RATE_LIMITED', SENTENCES.RATE_LIMITED]]) {
    const { fetch, calls } = server({ 'auth:signUp': () => ({ error: code }) });
    const storage = memory();
    const auth = createConvexAuth({ config, fetch, storage });
    await assert.rejects(auth.signUp('a@example.com', 'a made up password', 'made.up'), { code, message: sentence });
    assert.deepEqual(calls.map((c) => c.path), ['auth:signUp']);
    assert.equal(storage.m.size, 0);
    assert.equal(auth.get(), null);
  }
});

test('the older server, which throws sign-up refusals and returns sign-in ones, is still understood', async () => {
  for (const code of ['EMAIL_TAKEN', 'USERNAME_TAKEN', 'PASSWORD_TOO_COMMON', 'PASSWORD_TOO_SHORT']) {
    const { fetch } = server({ 'auth:signUp': () => ({ refused: code }) });
    const storage = memory();
    const auth = createConvexAuth({ config, fetch, storage });
    await assert.rejects(auth.signUp('a@example.com', 'a made up password', 'made.up'), { code, message: SENTENCES[code] });
    assert.equal(storage.m.size, 0);
    assert.equal(auth.get(), null);
  }
  for (const code of ['INVALID_CREDENTIALS', 'RATE_LIMITED']) {
    const { fetch } = server({ 'auth:signIn': () => ({ error: code }) });
    await assert.rejects(createConvexAuth({ config, fetch, storage: memory() }).signIn('made.up', 'wrong'), { code, message: SENTENCES[code] });
  }
});

test('a sign-up that is accepted signs in', async () => {
  const { fetch } = server({
    'auth:signUp': () => ({ userId: 'u1', accessToken: token(100), refreshToken: 'r1' }),
    'users:me': () => ({ email: 'a@example.com', username: 'made.up' }),
  });
  const { session } = await createConvexAuth({ config, fetch, storage: memory() }).signUp('a@example.com', 'a made up password', 'made.up');
  assert.equal(session.account, 'u1');
});
