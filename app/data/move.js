// Finds the library this phone saved from the old server, so it can be copied to a new account.
// Reads only; the old copy is left as it was.
import { loadOutbox } from '../core/outbox.js';
import { project, readRow } from './replica.js';
import { libraryKey } from './store.js';

const OLD_SESSION = 'auth:live:v1';

/** Result: { account, entries, settings } or null. Includes changes made on the phone and never sent. */
export async function oldLibrary(storage) {
  try {
    const account = JSON.parse(await storage.get(OLD_SESSION))?.session?.account;
    const saved = JSON.parse(await storage.get(libraryKey(account, true)));
    if (saved?.account !== account) return null;
    const outbox = loadOutbox(saved.outbox, account);
    const state = {
      rows: saved.rows.map((row) => readRow(row, true)),
      conflicts: saved.conflicts.map(({ id, base }) => ({ id, base: readRow(base, true) })),
      outbox,
    };
    const entries = [...project(state, false).values()].map((row) => row.entry).filter((e) => e && !e.private);
    const settings = { ...saved.settings };
    for (const { op } of outbox.items) if (op.type === 'settings') Object.assign(settings, op.patch);
    return entries.length ? { account, entries, settings, aiKey: saved.aiKey } : null;
  } catch {
    return null;
  }
}

/** Carries the old library, preferences and this phone's own answers over to the new account. Result: series added. */
export async function moveLibrary({ old, api, store, storage, username, onProgress = () => {} }) {
  let added = 0;
  for (let i = 0; i < old.entries.length; i += 50) {
    onProgress(i);
    added += (await api.importEntries(old.entries.slice(i, i + 50))).added;
  }
  onProgress(old.entries.length);
  for (const key of ['ui:firstRun', 'ui:profile']) {
    let value = await storage.get(`${key}:${old.account}:v1`);
    if (value == null) continue;
    // The username is what the new account signs in with, so the old one on this phone must not replace it.
    if (username) value = JSON.stringify({ ...JSON.parse(value), username });
    await storage.set(`${key}:${store.account}:v1`, value);
  }
  const taste = await storage.get(`ui:disliked:v1:${old.account}`);
  if (taste != null) await storage.set(`ui:disliked:v1:${store.account}`, taste);
  await store.syncNow();
  if (Object.keys(old.settings).length) await store.setSettings(old.settings);
  if (old.aiKey) await store.setSettings({ aiKey: old.aiKey });
  return added;
}
