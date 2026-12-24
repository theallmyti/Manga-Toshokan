// Deterministic storage, clocks and devices shared by the data tests.
import { createStore } from '../../app/data/store.js';

/** A promise that the test can release at a chosen point. */
export function deferred() {
  let resolve;
  const promise = new Promise((done) => { resolve = done; });
  return { promise, resolve };
}

/** An atomic text adapter whose next write can fail or wait for the test to release it. */
export function memoryStorage() {
  const data = new Map();
  const keys = [];
  let shouldFail = false;
  let gate = null;
  return {
    data, keys,
    /** Returns the current durable text, or null. */
    async get(key) { keys.push(key); return data.get(key) ?? null; },
    /** Saves text only after a gate and any injected failure. */
    async set(key, text) {
      keys.push(key);
      if (gate) {
        const { entered, release } = gate;
        gate = null;
        entered.resolve();
        await release.promise;
      }
      if (shouldFail) {
        shouldFail = false;
        throw new Error('Sensitive adapter detail');
      }
      data.set(key, text);
    },
    /** Removes the durable record. */
    async remove(key) { keys.push(key); data.delete(key); },
    /** Rejects the next set without modifying storage. */
    fail() { shouldFail = true; },
    /** Pauses the next set. Returns its start signal and release function. */
    hold() {
      const entered = deferred(), release = deferred();
      gate = { entered, release };
      return { entered: entered.promise, release: release.resolve };
    },
  };
}

/** Opens one device on the shared demo server, with its own stable storage and ID factory. */
export async function device(server, name, { account = 'reader', storage = memoryStorage(), start = 1000 } = {}) {
  let id = 0;
  let now = start;
  const api = server.connect(account);
  /** Opens or reopens this device with the same saved account data. */
  async function open() {
    const store = createStore({ account, storage, api, clock: () => now, ids: () => `${name}-${++id}` });
    await store.load();
    return store;
  }
  return {
    api, storage, open,
    store: await open(),
    /** Moves this device's clock forward. */
    advance(ms) { now += ms; },
  };
}
