// Small IndexedDB fake with staged writes, request events and controllable commits.

/** Returns a promise and a function that releases it. */
function deferred() {
  let resolve;
  const promise = new Promise((done) => { resolve = done; });
  return { promise, resolve };
}

/** Creates named fake databases with independent transaction queues and observable disk state. */
export function fakeIndexedDB({ strict = true } = {}) {
  const main = 'manga-toshokan';
  const states = new Map();
  const transactions = [];
  const connections = [];
  let opened = 0;
  /** Finds the state for a database, creating an empty one on first use. */
  function state(name) {
    if (!states.has(name)) states.set(name, { disk: new Map(), lane: Promise.resolve() });
    return states.get(name);
  }
  const disk = state(main).disk;

  /** Encodes compound keys so new arrays address the same fake record. */
  function encoded(key) { return Array.isArray(key) ? JSON.stringify(key) : key; }

  /** Schedules operations on an isolated snapshot and commits it only on completion. */
  function transact(database, name, mode, options) {
    const target = state(database);
    if (name !== target.storeName) throw new Error('Unknown object store.');
    transactions.push({ database, mode, options });
    const { commitGate: gate, commitError: failCommit } = target;
    let { requestError: failRequest } = target;
    target.commitGate = target.commitError = target.requestError = undefined;
    let aborted = false;
    const requests = [];

    /** Enqueues a request for the transaction to execute in order. */
    function enqueue(action) {
      const request = {};
      requests.push({ request, action });
      return request;
    }

    const tx = {
      durability: strict ? options?.durability ?? 'default' : 'default',
      /** Marks the transaction aborted so its staged changes are discarded. */
      abort() { aborted = true; },
      /** Returns the request methods used by the storage adapter. */
      objectStore() {
        return {
          get: (key) => enqueue((copy) => copy.get(encoded(key))),
          put: (value, key) => enqueue((copy) => copy.set(encoded(key), value)),
          delete: (key) => enqueue((copy) => copy.delete(encoded(key))),
        };
      },
    };
    target.lane = target.lane.then(async () => {
      const copy = new Map(target.disk);
      for (const { request, action } of requests) {
        if (aborted) break;
        if (failRequest) {
          request.error = failRequest;
          failRequest = undefined;
          tx.onerror?.({ target: request });
          tx.error = request.error;
          aborted = true;
          break;
        }
        request.result = action(copy);
        request.onsuccess?.();
      }
      if (gate) {
        gate.entered.resolve();
        await gate.release.promise;
      }
      if (failCommit) {
        tx.error = failCommit;
        aborted = true;
      }
      if (aborted) {
        tx.onabort?.();
      } else {
        target.disk.clear();
        for (const [key, value] of copy) target.disk.set(key, value);
        tx.oncomplete?.();
      }
    });
    return tx;
  }

  /** Makes one connection and fires the open request events. */
  const factory = {
    open(name) {
      opened++;
      const target = state(name);
      const request = {};
      const { openBlock: block, openError: error } = target;
      target.openBlock = target.openError = undefined;
      queueMicrotask(async () => {
        if (block) {
          request.onblocked?.();
          await block.promise;
        }
        if (error) {
          request.error = error;
          request.onerror?.();
          return;
        }
        const database = {
          closed: false,
          objectStoreNames: { contains: (store) => store === target.storeName },
          createObjectStore: (store) => { target.storeName = store; },
          transaction: (store, mode, options) => transact(name, store, mode, options),
          /** Records the close event's effect on the connection. */
          close() { this.closed = true; },
        };
        connections.push(database);
        request.result = database;
        if (!target.storeName) {
          let aborted = false;
          request.transaction = { abort: () => { aborted = true; } };
          request.onupgradeneeded?.();
          if (aborted) {
            request.error = new Error('Upgrade aborted.');
            request.onerror?.();
            return;
          }
        }
        request.onsuccess?.();
      });
      return request;
    },
  };

  return {
    factory, disk, transactions, connections,
    /** Returns committed values for a named database. */
    records(name) { return state(name).disk; },
    /** Returns how many IndexedDB open requests were made. */
    get opened() { return opened; },
    /** Delays the next transaction after its requests have executed. */
    holdNextCommit(name = main) {
      const entered = deferred(), release = deferred();
      state(name).commitGate = { entered, release };
      return { entered: entered.promise, release: release.resolve };
    },
    /** Aborts the next transaction at commit, including after request success. */
    failNextCommit(error, name = main) { state(name).commitError = error; },
    /** Fails the first request in the next transaction and bubbles the error. */
    failNextRequest(error, name = main) { state(name).requestError = error; },
    /** Blocks the next open until released. */
    blockNextOpen(name = main) {
      const openBlock = deferred();
      state(name).openBlock = openBlock;
      return openBlock.resolve;
    },
    /** Fails the next open. */
    failNextOpen(error, name = main) { state(name).openError = error; },
  };
}
