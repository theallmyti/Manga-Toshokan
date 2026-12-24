// Offline tests for the new server transport's request and response boundaries.
import assert from 'node:assert/strict';
import test from 'node:test';
import { createServerApi } from '../../app/data/server.js';
import { makeEntry } from '../../app/data/model.js';

const config = { url: 'https://library.invalid', key: 'fake-public' };
const proof = '20000000-0000-4000-8000-000000000002';
const grant = '30000000-0000-4000-8000-000000000003';
const tap = { id: 'tap', entryId: 'series', type: 'add', at: 123, version: 4, after: null, value: 1 };

/** Returns a transport with captured requests, replaceable auth, and no network implementation. */
function connection(handler) {
  const calls = [];
  const session = { account: 'reader', accessToken: 'fake-session' };
  const api = createServerApi({
    config, account: 'reader', auth: { getSession: async () => session },
    fetch: async (url, options) => {
      calls.push([new URL(url), options]);
      return handler(new URL(url), options);
    },
  });
  return { api, calls, session };
}

/** Imitates the gateway's JSON or empty response without relying on platform fetch. */
function reply(value, status = 200) {
  return { ok: status >= 200 && status < 300, status, json: async () => value };
}

// Verify every callable route and keep session secrets outside URLs and JSON payloads.
test('sends fixed RPCs with the DataApi wire fields and reads a scoped profile', async () => {
  const profile = { name: 'Reader', username: 'reader', adult: null };
  const responses = [reply({ ok: true }), reply({ cursor: 5, changes: [] }),
    reply({ ok: true, token: grant }), reply(undefined, 204),
    reply([{ ...profile, user_id: 'reader' }]), reply(profile)];
  const { api, calls } = connection(() => responses.shift());
  assert.deepEqual(await api.push(tap), { ok: true });
  assert.deepEqual(await api.pull(4, { privateAccess: grant }), { changes: [], cursor: 5 });
  assert.equal(await api.unlock({ kind: 'code', token: proof }, { recovering: true }), grant);
  await api.lock(grant);
  assert.deepEqual(await api.loadProfile(), profile);
  assert.deepEqual(await api.saveProfile(profile), profile);
  assert.deepEqual(calls.map(([url, options]) => [url.pathname, options.method, JSON.parse(options.body ?? 'null')]), [
    ['/rest/v1/rpc/apply_operation', 'POST', { op: tap, private_access: null }],
    ['/rest/v1/rpc/pull_library', 'POST', { since_cursor: 4, private_access: grant }],
    ['/rest/v1/rpc/try_private_unlock', 'POST', { proof_token: proof, require_recovery: true }],
    ['/rest/v1/rpc/lock_private', 'POST', { access_token: grant }],
    ['/rest/v1/profiles', 'GET', null],
    ['/rest/v1/rpc/save_profile', 'POST', { display_name: 'Reader', desired_username: 'reader', is_adult: null }],
  ]);
  for (const [url, options] of calls) {
    assert.equal(url.origin, config.url);
    assert.equal(options.redirect, 'error');
    assert.equal(options.credentials, 'omit');
    assert.equal(options.headers.Authorization, 'Bearer fake-session');
    assert.equal(options.headers.apikey, config.key);
    assert.equal(url.href.includes('fake-'), false);
    assert.equal(options.body?.includes('fake-') ?? false, false);
  }
  assert.equal(calls[4][0].searchParams.get('select'), 'user_id,name,username,adult');
  assert.equal(calls[4][0].searchParams.has('user_id'), false);
});

// Inputs carrying credentials or pointing at another account must fail before transport.
test('rejects invalid origins, foreign sessions and extra payload fields', async () => {
  const base = { auth: {}, fetch: () => {}, account: 'reader' };
  for (const url of ['http://library.invalid', 'https://host.invalid@library.invalid',
    'https://library.invalid/rest/v1', 'https://library.invalid?other=1']) {
    assert.throws(() => createServerApi({ ...base, config: { ...config, url } }), /Invalid live configuration/);
  }
  const { api, calls, session } = connection(() => reply({ ok: true }));
  assert.equal(await api.unlock({ kind: 'device', token: proof }), null);
  assert.equal(await api.unlock({ kind: 'password', token: 'raw-password' }), null);
  await assert.rejects(api.pull({ cursor: 4 }), /Invalid library cursor/);
  await assert.rejects(api.push({ ...tap, account: 'someone' }), /Invalid library operation/);
  const { value, ...common } = tap;
  await assert.rejects(api.push({ ...common, type: 'settings', entryId: null,
    patch: { aiKey: 'fake-secret' } }), /Invalid library operation/);
  await assert.rejects(api.push({ ...tap, value: { nested: 'fake-secret' } }), /Invalid library operation/);
  session.account = 'someone';
  await assert.rejects(api.push(tap), /no longer signed in/);
  assert.deepEqual(calls, []);
});

// Verify malformed responses do not advance a cursor, confirm writes or copy untrusted details.
test('rejects redirects, malformed replies, unsolicited private fields and late account replies', async () => {
  const privateRow = {
    id: 'series', version: 0, base: 0, progress: [], applied: [],
    entry: makeEntry({ title: 'Hidden fixture', private: true }, 'series', 123),
  };
  const failures = [
    { ...reply({ ok: true }), redirected: true, url: 'https://other.invalid' },
    reply({ ok: true, conflict: true }),
    reply({ cursor: 1, changes: [privateRow] }),
    reply({ cursor: 1, changes: [{ id: 'series', version: 0, hidden: true, entry: null, applied: ['tap'] }] }),
    reply([{ user_id: 'someone', name: 'Fixture', username: 'fixture', adult: null }]),
    reply({ code: '23505', details: 'Sensitive fixture' }, 409),
  ];
  const { api, session } = connection(() => {
    if (failures.length) return failures.shift();
    session.account = 'someone';
    return reply({ ok: true });
  });
  await assert.rejects(api.push(tap), /Could not reach the configured server/);
  await assert.rejects(api.push(tap), /Invalid library server response/);
  await assert.rejects(api.pull(), /Invalid library server response/);
  await assert.rejects(api.pull(), /Invalid library server response/);
  await assert.rejects(api.loadProfile(), /Invalid library server response/);
  await assert.rejects(api.saveProfile({ name: 'Reader', username: 'reader' }),
    { code: 'USERNAME_TAKEN', message: 'This username is already taken.' });
  await assert.rejects(api.push(tap), /no longer signed in/);
});

// A fetch that ignores abort still settles, and the next call remains usable.
test('expires a stalled request and aborts the injected fetch', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  let entered;
  const started = new Promise((resolve) => { entered = resolve; });
  let signal;
  const { api } = connection((_, options) => {
    if (signal) return reply({ cursor: 0, changes: [] });
    signal = options.signal;
    entered();
    return new Promise(() => {});
  });
  const timedOut = assert.rejects(api.pull(), /did not respond in time/);
  await started;
  t.mock.timers.tick(30_000);
  await timedOut;
  assert.equal(signal.aborted, true);
  assert.deepEqual(await api.pull(), { cursor: 0, changes: [] });
});
