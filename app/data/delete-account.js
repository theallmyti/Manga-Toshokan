// Deleting the signed-in account for good: the typed-name check, the server request and the wipe of this phone.
// Used by screens/delete-account.js (the confirm sheet) and start.js (which runs the sign-out part). No DOM here.
// The server (users:deleteMe) erases the account and everything synced. This file erases what the phone keeps for it.

import { libraryKey } from './store.js';

export const DELETED_NOTICE = 'Your account was deleted.';
export const OFFLINE_TEXT = 'Deleting needs a connection. Connect to the internet and try again.';
export const FAILED_TEXT = 'Your account was not deleted and nothing changed. Check your connection and try again.';

/** Phone-wide keys that hold things from the person who is leaving. Device choices (theme, sites, update timing) stay. */
export const DEVICE_KEYS = ['reader:lastPages:v1', 'ui:aiProvider:v1', 'ui:customBackground:v1'];

/** Every key kept for one account on this phone: the saved library (live and demo copy) and the profile and helpers. */
export function accountKeys(account) {
  return [
    libraryKey(account), libraryKey(account, true),
    `ui:profile:v1:${account}`, `ui:profile-settings:v1:${account}`, `ui:privatePin:v1:${account}`,
    `ui:newSeries:v3:${account}`, `ui:newSeries:v2:${account}`, `ui:move:v1:${account}`, `ui:firstRun:${account}:v1`, `ui:disliked:v1:${account}`,
  ];
}

/** True when the typed text is the account's username (spaces around it and letter case do not matter). Empty never matches. */
export function deleteConfirmed(typed, username) {
  const want = String(username ?? '').trim().toLowerCase();
  return want.length > 0 && String(typed ?? '').trim().toLowerCase() === want;
}

/**
 * Asks the server to delete the account. Result: { ok: true } or { ok: false, reason: 'offline' | 'failed' }.
 * The server answering "gone" (a repeat after a lost reply) counts as done. It never throws.
 */
export async function requestDelete({ api, installId = '', online = true }) {
  if (online === false) return { ok: false, reason: 'offline' };
  if (typeof api?.deleteAccount !== 'function') return { ok: false, reason: 'failed' };
  try {
    const answer = await api.deleteAccount(installId ? { installId } : {});
    return answer && typeof answer === 'object' && answer.done !== undefined ? { ok: true, gone: answer.gone === true } : { ok: false, reason: 'failed' };
  } catch {
    return { ok: false, reason: 'failed' };
  }
}

/**
 * The confirm sheet's decision for one tap: blocked while the name does not match or a delete is running, otherwise
 * it asks the server and, only when that worked, runs finish() (the local wipe and the return to log in).
 * Result: 'blocked' | 'done' | 'offline' | 'failed'. onState('busy'|'idle') and onError(text) let the sheet show progress.
 */
export async function runDelete({ typed, username, api, installId, online, onState = () => {}, onError = () => {}, finish }) {
  if (!deleteConfirmed(typed, username)) return 'blocked';
  onState('busy');
  onError('');
  const answer = await requestDelete({ api, installId, online });
  if (!answer.ok) {
    onState('idle');
    onError(answer.reason === 'offline' ? OFFLINE_TEXT : FAILED_TEXT);
    return answer.reason;
  }
  try {
    await finish();
  } catch {
    // The server side is already gone; failing to tidy this phone must not read as "not deleted".
  }
  return 'done';
}

/**
 * Wipes what this phone keeps for the deleted account: its keys, the covers saved for it, the device-wide leftovers.
 * Every step is tried even when another fails. Returns the list of steps that failed (empty when all worked).
 */
export async function wipeLocalAccount({ storage, account, clearUsage = () => {}, clearTour = async () => {}, resetShare = () => {}, clearPrompts = async () => {} }) {
  const failed = [];
  const attempt = async (name, work) => { try { await work(); } catch { failed.push(name); } };
  for (const key of [...accountKeys(account), ...DEVICE_KEYS]) await attempt(key, () => storage.remove(key));
  await attempt('covers', async () => {
    if (!storage.covers) return;
    for (const space of [libraryKey(account), libraryKey(account, true)]) {
      const records = await storage.covers.list(space);
      if (records?.length) await storage.covers.update(space, { remove: records.map((r) => r.key) });
    }
  });
  await attempt('usage', clearUsage);
  await attempt('tour', clearTour);
  await attempt('share', resetShare);
  await attempt('prompts', clearPrompts);
  return failed;
}
