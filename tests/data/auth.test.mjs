// Live authentication requests, expiry and sign-out tested with injected storage and fetch.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createAuth } from '../../app/data/auth.js';
import { createStore, libraryKey } from '../../app/data/store.js';
import { deferred, memoryStorage } from './helpers.mjs';

const config = { url: 'https://library.example', key: 'test-public' };
const password = 'test-password-marker';

/** Makes a fake GoTrue JSON response containing only test values. */
function session(account = 'reader', suffix = 'first') {
  return {
    ok: true,
    json: async () => ({
      user: { id: account, email: `${account}@mail.example` },
      access_token: `access-${suffix}`, refresh_token: `refresh-${suffix}`, expires_in: 3600,
    }),
  };
}

test('sign-in sends credentials only to the fixed HTTPS endpoint and loads saved identity offline', async () => {
  const storage = memoryStorage();
  const requests = [];
  const auth = createAuth({ config, storage, clock: () => 1000, fetch: async (...args) => {
    requests.push(args);
    return session();
  } });
  assert.equal(await auth.load(), null);
  const { session: identity } = await auth.signIn({ email: 'reader@mail.example', password });
  assert.deepEqual(identity, { account: 'reader', email: 'reader@mail.example', user: { id: 'reader', email: 'reader@mail.example' } });
  assert.equal(requests.length, 1);
  const [[address, options]] = requests;
  assert.equal(address, 'https://library.example/auth/v1/token?grant_type=password');
  assert.equal(options.method, 'POST');
  assert.equal(options.headers.apikey, 'test-public');
  assert.equal(options.redirect, 'error');
  assert.equal(options.credentials, 'omit');
  assert.deepEqual(JSON.parse(options.body), { email: 'reader@mail.example', password });
  assert.ok([...storage.data.values()].every((text) => !text.includes(password)));
  const reopened = createAuth({ config, storage, clock: () => 2000, fetch: assert.fail });
  assert.deepEqual(await reopened.load(), identity);
  assert.equal((await reopened.getSession()).accessToken, 'access-first');
  assert.doesNotMatch(JSON.stringify(reopened.get()), /access-first|refresh-first/);
});

test('unsafe configuration and redirect replies never expose credentials or install a session', async () => {
  const storage = memoryStorage();
  for (const url of [
    'http://library.example', 'https://library.example/other', 'https://user@library.example',
    'https://library.example?other=1',
  ]) {
    assert.throws(() => createAuth({ config: { ...config, url }, storage, fetch: assert.fail }), /^Error: Invalid live configuration\.$/);
  }
  const auth = createAuth({
    config, storage, fetch: async (_url, options) => {
      assert.equal(options.redirect, 'error');
      return { ...session(), url: 'https://other.example/auth/v1/token?grant_type=password' };
    },
  });
  await assert.rejects(auth.signIn('reader@mail.example', password), /^Error: Could not reach the configured server\.$/);
  assert.equal(storage.data.size, 0);

  const failing = createAuth({ config, storage, fetch: async () => { throw new Error(password); } });
  await assert.rejects(failing.signIn('reader@mail.example', password), /^Error: Could not reach the configured server\.$/);
});

test('concurrent expired reads share one refresh and persist the rotated token', async () => {
  const storage = memoryStorage();
  let now = 1000;
  let calls = 0;
  const waiting = deferred(), release = deferred();
  const auth = createAuth({
    config, storage, clock: () => now,
    fetch: async (url, options) => {
      if (url.endsWith('grant_type=password')) return session();
      calls++;
      assert.equal(url, 'https://library.example/auth/v1/token?grant_type=refresh_token');
      assert.deepEqual(JSON.parse(options.body), { refresh_token: 'refresh-first' });
      waiting.resolve();
      await release.promise;
      return session('reader', 'second');
    },
  });
  await auth.signIn('reader@mail.example', password);
  now += 3600_000;
  const reads = Promise.all([auth.getSession(), auth.getSession(), auth.refresh()]);
  await waiting.promise;
  assert.equal(calls, 1);
  release.resolve();
  assert.deepEqual((await reads).map(({ accessToken }) => accessToken), Array(3).fill('access-second'));
  const reopened = createAuth({ config, storage, clock: () => now, fetch: assert.fail });
  assert.equal((await reopened.getSession()).accessToken, 'access-second');
});

test('sign-out counts queued changes before clearing only the matching account and locally signs out offline', async () => {
  const storage = memoryStorage();
  const auth = createAuth({ config, storage, fetch: async (url, options) => {
    if (url.endsWith('grant_type=password')) return session();
    assert.equal(url, 'https://library.example/auth/v1/logout?scope=local');
    assert.equal(options.method, 'POST');
    assert.equal(options.headers.Authorization, 'Bearer access-first');
    throw new Error('Offline');
  } });
  await auth.signIn('reader@mail.example', password);
  const store = createStore({ account: 'reader', storage, api: { readOnly: true } });
  await store.load();
  await store.add({ title: 'Waiting on the phone' });
  storage.data.set(libraryKey('other', true), 'other account copy');
  storage.data.set(libraryKey('reader'), 'separate demo copy');
  const declined = await auth.signOut({ store, confirm: (count) => {
    assert.equal(count, 1);
    assert.equal(store.get().entries.length, 1);
    return false;
  } });
  assert.deepEqual(declined, { ok: false, waiting: 1 });
  assert.deepEqual(await auth.signOut(), { ok: false, waiting: 1 });
  const result = await auth.signOut({ store, confirm: (count) => count === 1 });
  assert.deepEqual(result, { ok: true, waiting: 1, remote: false });
  assert.equal(auth.get(), null);
  assert.equal(await auth.getSession(), null);
  assert.deepEqual(store.get().entries, []);
  assert.deepEqual([...storage.data.keys()].sort(), [libraryKey('other', true), libraryKey('reader')].sort());
});

test('a refresh reply in flight cannot restore a signed-out session or replace a different account', async () => {
  const entered = deferred(), release = deferred();
  const storage = memoryStorage();
  let account = 'reader';
  const auth = createAuth({
    config, storage, fetch: async (url) => {
      if (url.endsWith('grant_type=password')) return session(account);
      if (url.endsWith('scope=local')) return { ok: true };
      entered.resolve();
      await release.promise;
      return session('reader', 'late');
    },
  });
  await auth.signIn('reader@mail.example', password);
  const refresh = auth.refresh();
  await entered.promise;
  assert.deepEqual(await auth.signOut(), { ok: true, waiting: 0, remote: true });
  account = 'other';
  await auth.signIn('other@mail.example', password);
  release.resolve();
  assert.equal(await refresh, null);
  assert.equal(auth.get().account, 'other');
  const reopened = createAuth({ config, storage, fetch: assert.fail });
  assert.equal((await reopened.load()).account, 'other');
});

test('sign-out waits for a pending save and freezes later writes until the owner confirms', async () => {
  const storage = memoryStorage();
  const auth = createAuth({ config, storage, fetch: async (url) =>
    url.endsWith('grant_type=password') ? session() : { ok: true } });
  await auth.signIn('reader@mail.example', password);
  const store = createStore({ account: 'reader', storage, api: { readOnly: true } });
  await store.load();
  const gate = storage.hold();
  const saving = store.add({ title: 'Finishing local save' });
  await gate.entered;
  const prompt = deferred(), release = deferred();
  const leaving = auth.signOut({ store, confirm: (count) => {
    prompt.resolve(count);
    return release.promise;
  } });
  gate.release();
  await saving;
  assert.equal(await prompt.promise, 1);
  const later = store.add({ title: 'Queued while confirming' });
  const rejected = assert.rejects(later, /Library unavailable/);
  release.resolve(true);
  assert.deepEqual(await leaving, { ok: true, waiting: 1, remote: true });
  await rejected;
  assert.equal(storage.data.has(libraryKey('reader', true)), false);
});
