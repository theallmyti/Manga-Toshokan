// Coordinates account changes for the app and disposes the old store before exposing another one.
import { createStore } from './store.js';

/** Creates a session for the app. apiFor(account) returns a fresh transport for that account. */
export function createSession({ storage, apiFor, clock, ids }) {
  let current = null;
  let opening = null;
  let unsubscribe = null;
  let generation = 0;
  let drain = Promise.resolve();
  const listeners = new Set();

  /** Returns the open store, or null while signed out or opening an account. */
  function getStore() { return current; }

  /** Returns the open account's snapshot, or null. */
  function get() { return current?.get() ?? null; }

  /** Publishes the current snapshot. Applications own errors thrown by their subscribers. */
  function notify() {
    for (const fn of [...listeners]) {
      if (!listeners.has(fn)) continue;
      try { fn(get()); } catch { /* Keep other subscribers notified. */ }
    }
  }

  /** Subscribes to account or store changes. Returns an unsubscribe function. */
  function subscribe(fn) {
    listeners.add(fn);
    return () => { listeners.delete(fn); };
  }

  /** Clears the current account immediately, returning a promise for outstanding local writes. */
  function signOut() {
    generation++;
    unsubscribe?.();
    unsubscribe = null;
    const previous = current ?? opening;
    current = null;
    opening = null;
    if (previous) drain = Promise.all([drain, previous.dispose()]).then(() => {});
    notify();
    return drain;
  }

  /** Switches accounts and loads the new saved copy. A superseded switch returns null. */
  async function switchAccount(account) {
    if (typeof account !== 'string' || !account) throw new Error('An account is required.');
    const next = generation + 1;
    await signOut();
    if (next !== generation) return null;
    let store;
    try {
      store = createStore({ account, storage, api: apiFor(account), clock, ids });
      opening = store;
      await store.load();
    } catch {
      if (next !== generation) return null;
      opening = null;
      store?.dispose();
      throw new Error('Could not open the account.');
    }
    if (next !== generation) return null;
    opening = null;
    current = store;
    unsubscribe = store.subscribe(notify);
    notify();
    return next === generation ? store : null;
  }

  return { getStore, get, subscribe, switchAccount, signOut };
}
