// The Private PIN: kept hashed, slowed after wrong tries, replaced only after forgetting.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createPrivatePin, proveOwner } from '../../app/data/privatepin.js';

const memory = () => { const m = new Map(); return { m, get: async (k) => m.get(k) ?? null, set: async (k, v) => { m.set(k, v); }, remove: async (k) => { m.delete(k); } }; };

test('the digits are never saved, the right PIN opens, and wrong tries make you wait', async () => {
  const storage = memory();
  let now = 0;
  const pin = createPrivatePin({ storage, account: 'a', clock: () => now });
  assert.equal(await pin.exists(), false);
  await assert.rejects(pin.set('12'));
  await pin.set('482915');
  assert.equal([...storage.m.values()].join().includes('482915'), false);
  assert.equal((await pin.check('482915')).ok, true);
  await pin.check('0000');
  await pin.check('0000');
  assert.equal((await pin.check('0000')).locked, true);
  assert.equal((await pin.check('482915')).ok, false, 'a wait cannot be skipped');
  const reopened = createPrivatePin({ storage, account: 'a', clock: () => now });
  assert.equal((await reopened.check('482915')).locked, true, 'restarting does not reset the wait');
  now = 6 * 60_000;
  assert.equal((await reopened.check('482915')).ok, true);
  await pin.forget();
  assert.equal(await pin.exists(), false);
});

test('the phone lock comes first, the PIN stands in only once it exists', async () => {
  const phone = (...results) => async () => results.shift();
  const yes = { ok: true, proof: { kind: 'device', demo: true } };
  const no = { ok: false, cancelled: true };
  const made = { exists: async () => true };
  const unmade = { exists: async () => false };
  const asked = [];
  const ask = (answer) => async () => { asked.push(answer); return answer; };

  assert.equal(await proveOwner({ phone: phone(yes), pin: made, ask: ask(false) }), yes);
  assert.equal(asked.length, 0, 'a good fingerprint needs no PIN');
  assert.equal((await proveOwner({ phone: phone(no), pin: made, ask: ask(true) })).ok, true);
  assert.equal((await proveOwner({ phone: phone(no), pin: made, ask: ask(false) })).ok, false);
  // No PIN yet: a failed phone lock may not be got round by making one.
  asked.length = 0;
  assert.equal(await proveOwner({ phone: phone(no), pin: unmade, ask: ask(true), pinFirst: true }), no);
  assert.equal(asked.length, 0);
  assert.equal((await proveOwner({ phone: phone(yes), pin: unmade, ask: ask(false) })).ok, false);
  // "Use fingerprint or pattern" on the PIN panel goes back to the phone.
  assert.equal(await proveOwner({ phone: phone(yes), pin: made, ask: ask('phone'), pinFirst: true }), yes);
});
