// Tests for the real-library profile: database first, copy on the phone second.
// Run with: node --test "tests/**/*.test.mjs"

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createLiveProfile } from '../../app/data/liveprofile.js';

/** A phone copy kept in memory. */
function phone(start = null) {
  const box = { value: start };
  return { box, read: async () => box.value, write: async (v) => { box.value = v; } };
}

test('a profile in the database wins and is copied to the phone', async () => {
  const local = phone();
  const api = createLiveProfile({ remote: { loadProfile: async () => ({ name: 'Ada', username: 'ada', adult: true }) }, local });
  assert.deepEqual(await api.loadProfile(), { name: 'Ada', username: 'ada', adult: true });
  assert.equal(local.box.value.completed, true);
  assert.equal(local.box.value.username, 'ada');
});

test('with the tables missing or offline, the copy on the phone stops the questions repeating', async () => {
  const local = phone({ completed: true, name: 'Ada', username: 'ada', adult: false });
  const api = createLiveProfile({ remote: { loadProfile: async () => { throw new Error('no table'); } }, local });
  assert.deepEqual(await api.loadProfile(), { name: 'Ada', username: 'ada', adult: false });
});

test('nothing anywhere means first run is needed', async () => {
  const api = createLiveProfile({ remote: { loadProfile: async () => null }, local: phone() });
  assert.equal(await api.loadProfile(), null);
});

test('answers kept only on the phone are sent to the database once it can hold them', async () => {
  const sent = [];
  const local = phone({ completed: true, name: 'Ada', username: 'ada', adult: true });
  const api = createLiveProfile({ remote: { loadProfile: async () => null, saveProfile: async (p) => { sent.push(p); return p; } }, local });
  assert.equal((await api.loadProfile()).username, 'ada');
  assert.deepEqual(sent, [{ name: 'Ada', username: 'ada', adult: true }]);
});

test('saving: a taken username is refused and not kept; other database problems keep the phone copy', async () => {
  const taken = Object.assign(new Error('taken'), { code: 'USERNAME_TAKEN' });
  const local = phone();
  await assert.rejects(createLiveProfile({ remote: { saveProfile: async () => { throw taken; } }, local }).saveProfile({ name: 'A', username: 'ab', adult: false }), { code: 'USERNAME_TAKEN' });
  assert.equal(local.box.value, null);
  const saved = await createLiveProfile({ remote: { saveProfile: async () => { throw new Error('offline'); } }, local }).saveProfile({ name: 'A', username: 'ab', adult: true });
  assert.equal(saved.username, 'ab');
  assert.equal(local.box.value.adult, true);
});
