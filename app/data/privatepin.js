// A second lock for Private: a PIN of its own, asked after the phone's lock. Kept on this phone only,
// as a salted, slow hash, never as the digits. Wrong tries follow the same waits as the phone lock.
import { freshLock, lockStatus, rightTry, wrongTry } from '../core/lockout.js';

const ROUNDS = 200_000;
const hex = (bytes) => Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');

/** True for 4 to 8 digits. */
export const validPin = (pin) => /^\d{4,8}$/.test(pin);

/** Slow on purpose, so trying every PIN takes a long time. */
async function scramble(pin, salt) {
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(pin), 'PBKDF2', false, ['deriveBits']);
  const bits = await crypto.subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt: new TextEncoder().encode(salt), iterations: ROUNDS }, key, 256);
  return hex(new Uint8Array(bits));
}

/** The Private PIN of one account. Storage errors reach the caller, so a PIN is never skipped by mistake. */
export function createPrivatePin({ storage, account, clock = Date.now }) {
  const key = `ui:privatePin:v1:${account}`;

  /** The saved record or null. A damaged record stays a record: only the account password replaces it. */
  async function read() {
    const saved = await storage.get(key);
    if (saved == null) return null;
    try { return JSON.parse(saved); } catch { return {}; }
  }

  return {
    exists: async () => await read() !== null,
    async set(pin) {
      if (!validPin(pin)) throw new Error('Use 4 to 8 digits.');
      const salt = hex(crypto.getRandomValues(new Uint8Array(16)));
      await storage.set(key, JSON.stringify({ salt, hash: await scramble(pin, salt), lock: freshLock() }));
    },
    /** Result: { ok, locked, triesLeft }. During a wait nothing is checked. */
    async check(pin) {
      const record = await read();
      const lock = record?.lock ?? freshLock();
      if (lockStatus(lock, clock()).locked) return { ok: false, ...lockStatus(lock, clock()) };
      const ok = validPin(pin) && await scramble(pin, record?.salt) === record?.hash;
      const next = ok ? rightTry(lock, clock()) : wrongTry(lock, clock());
      await storage.set(key, JSON.stringify({ ...record, lock: next }));
      return { ok, ...lockStatus(next, clock()) };
    },
    forget: () => storage.remove(key),
  };
}

/** Decides who is opening Private: the phone's lock first, the Private PIN when that fails or is cancelled.
 * Input: phone() -> { ok, proof, ... } from the phone's lock, pin (or null), ask() -> true, false or 'phone',
 * pinFirst to start at the PIN. Result: phone()'s result, or one made from the right PIN.
 * The PIN stands in for the phone only once it exists; until then only the phone's lock can create it. */
export async function proveOwner({ phone, pin, ask, pinFirst = false }) {
  const has = pin ? await pin.exists() : false;
  let skip = pinFirst && has;
  for (;;) {
    if (!skip) {
      const check = await phone();
      if (check?.ok) return !pin || has || await ask() === true ? check : { ok: false, cancelled: true };
      if (!has) return check;
    }
    skip = false;
    const typed = await ask();
    if (typed === 'phone') continue;
    return typed ? { ok: true, proof: { kind: 'device', demo: true } } : { ok: false, cancelled: true };
  }
}
