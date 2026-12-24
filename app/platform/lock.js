// Device authentication for the Private screen and its browser demo.

import { androidPlugin, isAndroid } from './android.js';

export const LOCK_DEMO = !isAndroid();

/** Returns whether this lock implementation is a web stand-in (DEMO). */
export function isDemoLock() {
  return !isAndroid();
}

/** Verifies an unlock or recovery attempt in web DEMO mode. Input: { mode: 'unlock'|'wrong'|'password'|'code', value }. */
export async function verifyDeviceLock({ mode, value = '' } = {}) {
  if (isAndroid()) {
    const lock = androidPlugin('MangaLock');
    if (!lock || (mode && mode !== 'unlock')) {
      return { ok: false, demo: false, reason: 'Device authentication is unavailable for this request.' };
    }
    try {
      const result = await lock.verify();
      if (!result.ok) return { ...result, demo: false };
      // This marker opens the demo store only. A live server verifies account proof separately.
      return { ok: true, demo: false, proof: { kind: 'device', demo: true } };
    } catch {
      return { ok: false, demo: false, reason: 'Could not open device authentication.' };
    }
  }
  if (mode === 'wrong') return { ok: false, demo: true };
  if (mode === 'code') {
    return /^\d{6}$/.test(String(value).trim())
      ? { ok: true, demo: true, proof: { kind: 'code', demo: true } }
      : { ok: false, demo: true, reason: 'Type the 6 digits from the email.' };
  }
  if (mode === 'password') {
    return String(value).length > 0
      ? { ok: true, demo: true, proof: { kind: 'password', demo: true } }
      : { ok: false, demo: true, reason: 'Type your account password.' };
  }
  return { ok: true, demo: true, proof: { kind: 'device', demo: true } };
}
