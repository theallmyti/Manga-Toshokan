// An account-scoped demo server with optional persistence for tests and app restarts.
import { DEFAULT_SETTINGS, makeEntry, settingsPatch } from './model.js';
import { applyOperation, initialRow, readRow } from './replica.js';

const SERIES = [
  { title: 'The Paper Observatory', aliases: ['Paper Stars'], genres: ['Fantasy'], chapter: 4, known: [5, 6] },
  { title: 'Moss on the Moon', genres: ['Adventure'], chapter: 12, status: 'on_break' },
  { title: 'The Last Kettle', genres: ['Slice of life'], chapter: 2, status: 'completed' },
];

/** Accepts the web stand-in's demo proof markers. Recovery accepts only demo code or password markers. */
function demoProof(proof, account, { recovering }) {
  const kinds = recovering ? ['code', 'password'] : ['device', 'code', 'password'];
  return proof?.demo === true && kinds.includes(proof.kind);
}

/** Opens and serializes access to one demo account. Storage, when supplied, keeps an atomic text record. */
function demoAccount(account, initial, getStorage) {
  const key = `${account}:demo-server:v1`;
  let state;
  let storage;
  let lane = Promise.resolve();

  /** Writes a complete snapshot before making its changes visible to requests. */
  async function save(next) {
    try {
      if (storage) {
        await storage.set(key, JSON.stringify({
          ...next, v: 1, account, rows: [...next.rows.values()], receipts: [...next.receipts],
        }));
      }
    } catch {
      throw new Error('Could not save the demo server.');
    }
    state = next;
  }

  /** Reads or initializes the saved account, rejecting unreadable data without overwriting it. */
  async function load() {
    storage = getStorage();
    let saved;
    try {
      saved = storage ? await storage.get(key) : null;
      if (saved != null) {
        const value = JSON.parse(saved);
        if (value.v !== 1 || value.account !== account || !Array.isArray(value.rows) ||
            !Array.isArray(value.receipts) || !Array.isArray(value.journal) ||
            !Number.isSafeInteger(value.settingsVersion)) throw new Error();
        const { aiKey, ...settings } = settingsPatch(value.settings);
        if (aiKey !== undefined) throw new Error();
        const rows = new Map(value.rows.map((row) => {
          const current = readRow(row);
          return [current.id, current];
        }));
        state = { rows, receipts: new Map(value.receipts), journal: value.journal, settings,
          settingsVersion: value.settingsVersion };
      }
    } catch {
      throw new Error('Could not open the demo server.');
    }
    if (saved == null) await save(initial);
  }

  /** Runs a request against the latest committed state. A rejected request can be retried. */
  return function run(work) {
    const result = lane.then(async () => {
      if (!state) await load();
      return work(state, save);
    });
    lane = result.catch(() => {});
    return result;
  };
}

/** Creates a shared fake server with optional seed, private proof verifier and text storage. */
export function createDemoServer(options = {}) {
  const { seed = SERIES, verifyPrivate = demoProof } = options;
  const accounts = new Map();

  /** Returns a disposable transport for one account. Multiple devices can share the same account. */
  function connect(account) {
    if (typeof account !== 'string' || !account) throw new Error('An account is required.');
    if (!accounts.has(account)) {
      const rows = (typeof seed === 'function' ? seed(account) : seed).map((data, index) => {
        const entry = makeEntry(data, `demo-${index + 1}`, 0);
        return initialRow({ ...entry, version: 1 });
      });
      const journal = rows.map(({ id }) => ({ id }));
      const initial = {
        rows: new Map(rows.map((row) => [row.id, row])),
        journal, receipts: new Map(), settings: {}, settingsVersion: 0,
      };
      accounts.set(account, demoAccount(account, initial, () => options.storage));
    }
    const run = accounts.get(account);
    let offline = false;
    let delay = 0;
    let lose = 0;
    let pullFailures = 0;
    let pushFailures = 0;
    const access = new Set();

    /** Waits the configured latency. Throws if this device is offline. */
    async function request() {
      if (delay) await new Promise((resolve) => setTimeout(resolve, delay));
      if (offline) throw new Error('Offline.');
    }

    /** Reads an operation, returns a generic conflict or commits before optionally losing its reply. */
    async function push(op, { privateAccess } = {}) {
      await request();
      if (pushFailures > 0) {
        pushFailures--;
        throw new Error('Push failed.');
      }
      return run((state, save) => applyPush(state, save, op, privateAccess));
    }

    /** Applies a new operation and its receipt in one durable write, or returns a conflict. */
    async function applyPush(state, save, op, privateAccess) {
      const prior = state.receipts.get(op.id);
      if (prior) {
        if (JSON.stringify(prior.op) !== JSON.stringify(op)) throw new Error('Operation ID reused.');
        return { ok: true };
      }
      let version;
      let chainBase;
      let next;
      if (op.type === 'settings') {
        const { aiKey, ...patch } = settingsPatch(op.patch, { ...DEFAULT_SETTINGS, ...state.settings });
        if (aiKey !== undefined) throw new Error('Invalid settings operation.');
        version = state.settingsVersion + 1;
        chainBase = version - 1;
        next = { ...state, settings: { ...state.settings, ...patch }, settingsVersion: version };
      } else {
        const row = state.rows.get(op.entryId);
        const authorized = access.has(privateAccess);
        const canRead = !row?.entry?.private || authorized;
        const privateContent = op.entry?.private ||
          (op.patch?.private && (op.progress || Object.keys(op.patch).some((key) => key !== 'private')));
        const prior = state.receipts.get(op.after);
        const predecessor = prior?.op.entryId === op.entryId ? prior : null;
        const predecessorBase = predecessor?.chainBase ?? (predecessor?.version ?? 0) - 1;
        const expected = predecessor && op.version >= predecessorBase && op.version <= predecessor.version
          ? predecessor.version : op.version;
        const merges = op.type === 'add' || op.type === 'undo';
        const reading = op.progress ?? op;
        const validTarget = reading.type !== 'undo' ||
          row?.progress?.some(({ id, type }) => id === reading.targetId && type !== 'undo');
        const exists = op.type === 'create' ? !row?.entry : Boolean(row?.entry);
        if (!canRead || (!authorized && privateContent) || !exists || !validTarget ||
            (!merges && expected !== (row?.version ?? 0))) {
          return { conflict: true, entry: canRead ? structuredClone(row?.entry ?? null) : null };
        }
        const updated = applyOperation(row, structuredClone(op));
        const rows = new Map(state.rows).set(op.entryId, updated);
        next = { ...state, rows };
        version = updated.version;
        chainBase = predecessor?.version === version - 1 ? predecessorBase : version - 1;
      }
      next.receipts = new Map(state.receipts).set(op.id, { op: structuredClone(op), version, chainBase });
      next.journal = [...state.journal, { id: op.entryId, opId: op.id }];
      await save(next);
      if (lose > 0) {
        lose--;
        throw new Error('Reply lost.');
      }
      return { ok: true };
    }

    /** Returns current snapshots for changed rows and receipts. Private rows are redacted without access. */
    async function pull(since, { privateAccess } = {}) {
      await request();
      if (pullFailures > 0) {
        pullFailures--;
        throw new Error('Pull failed.');
      }
      return run((state) => readChanges(state, since, privateAccess));
    }

    /** Builds a pull response from the committed row snapshots and journal. */
    function readChanges(state, since, privateAccess) {
      const cursor = state.journal.length;
      const changed = new Map();
      for (const { id, opId } of state.journal.slice(since ?? 0)) {
        if (!changed.has(id)) changed.set(id, []);
        if (opId) changed.get(id).push(opId);
      }
      const changes = Array.from(changed, ([id, applied]) => {
        if (id === null) return { id, version: state.settingsVersion, settings: state.settings, applied };
        const row = state.rows.get(id);
        if (row.entry?.private && !access.has(privateAccess)) {
          return { id, version: row.version, entry: null, hidden: true, applied };
        }
        return { ...row, applied };
      });
      return { changes: structuredClone(changes), cursor };
    }

    /** Verifies a demo proof. Returns a device-scoped token or null, including when offline. */
    async function unlock(proof, { recovering = false } = {}) {
      if (await verifyPrivate(proof, account, { recovering }) !== true) return null;
      const token = {};
      access.add(token);
      return token;
    }

    /** Revokes one device's private token. */
    function lock(token) { access.delete(token); }

    /** Sets the simulated offline flag for this device. */
    function setOffline(value) { offline = Boolean(value); }

    /** Sets delay in milliseconds for this device's push and pull calls. */
    function setDelay(value) { delay = value; }

    /** Drops the reply to the next newly accepted push on this device. */
    function loseNextReply() { lose++; }

    /** Fails the next pull before returning any data. */
    function failNextPull() { pullFailures++; }

    /** Fails the next push before applying anything. */
    function failNextPush() { pushFailures++; }

    return { push, pull, unlock, lock, setOffline, setDelay, loseNextReply, failNextPull, failNextPush };
  }

  return { connect };
}

/**
 * Creates a standalone demo transport. Pass { storage } to retain the server across restarts.
 * By default a store can supply its adapter before the first request. Pass storage: null for memory only.
 */
export function createDemoApi(account = 'demo', options = {}) {
  const config = { ...options };
  const api = createDemoServer(config).connect(account);

  /** Accepts the store's injected adapter when the caller has not chosen one for the demo. */
  function useDemoStorage(storage) {
    if (config.storage === undefined) config.storage = storage;
  }

  return { ...api, useDemoStorage };
}
