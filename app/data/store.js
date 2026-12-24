// Local-first account store used by the screens. Storage, clock, IDs and transport are injected.
import * as outbox from '../core/outbox.js';
import * as undoStack from '../core/undo.js';
import { chapterGains } from '../core/pace.js';
import { makeOperation, newId } from '../core/progress.js';
import { freshLock, lockStatus, recovered, rightTry, wrongTry } from '../core/lockout.js';
import { search as coreSearch } from '../core/search.js';
import { LABELS } from '../core/status.js';
import { fromTrash, toClear, toTrash } from '../core/trash.js';
import { chapterNumber, DEFAULT_SETTINGS, derive, entryPatch, makeEntry, settingsPatch } from './model.js';
import { readBackup, validateBackup, writeBackup } from './backup.js';
import { createCoverCache } from './covers.js';
import { applyOperation, project, readRow } from './replica.js';
import { recordFailure, syncPass } from './sync.js';

/** The parts of a series a person can see or change: everything but the bookkeeping version and time stamps. */
function content(entry) {
  if (!entry) return null;
  const { version, updatedAt, ...rest } = entry;
  return JSON.stringify(Object.keys(rest).sort().map((key) => [key, rest[key]]));
}

/**
 * True when applying this device's pending operations to the conflict base gives the same series the
 * server already has (or both sides deleted it). Then there is nothing for the person to choose.
 */
function sameOutcome(base, pending, remote) {
  if (!pending.length) return false;
  let mine = base;
  try {
    for (const op of pending) if (op.type !== 'settings') mine = applyOperation(mine, op);
  } catch {
    return false;
  }
  return content(mine?.entry) === content(remote?.entry ?? null);
}

/** Builds an empty durable record for an account. */
function fresh(account) {
  return {
    account, rows: [], outbox: outbox.emptyOutbox(account), conflicts: [], cursor: null,
    settings: {}, aiKey: DEFAULT_SETTINGS.aiKey, undo: undoStack.emptyUndo(), lock: freshLock(),
  };
}

/** Returns effective settings with this device's AI key and optimistic unsent preferences. */
function preferences(state) {
  const settings = { ...DEFAULT_SETTINGS, ...state.settings, aiKey: state.aiKey };
  for (const { op } of state.outbox.items) if (op.type === 'settings') Object.assign(settings, op.patch);
  return settings;
}

/** Returns the account partition for this mode. Live accounts never open demo copies. */
export function libraryKey(account, readOnly = false) {
  return `${account}:${readOnly ? 'live-library' : 'library'}:v1`;
}

/** Makes an account store. clock() gives milliseconds, ids() unique strings across devices. Call load before changing data. */
export function createStore({ account, storage, api, clock = Date.now, ids = newId }) {
  if (typeof account !== 'string' || !account) throw new Error('An account is required.');
  api?.useDemoStorage?.(storage);
  const readOnly = api?.readOnly === true;
  const key = libraryKey(account, readOnly);
  const listeners = new Set();
  let state = fresh(account);
  let loaded = false;
  let closed = false;
  let privateAccess = null;
  let lockGeneration = 0;
  let refreshPrivate = false;
  let online = false;
  let error = null;
  let lane = Promise.resolve();
  let authLane = Promise.resolve();
  let sync = null;
  let coverLimitBytes = DEFAULT_SETTINGS.coverLimit;
  const cache = storage.covers && createCoverCache({ account: key, storage: storage.covers, clock, activeKeys: activeCoverKeys });

  /** Combines the series and its persistent reference into a key for one cached image. */
  function coverKey(id, reference) {
    return typeof reference === 'string' && reference.length > 0 &&
      !/^(?:data|blob):/i.test(reference) ? JSON.stringify([id, reference]) : null;
  }

  /** Lists current cover references only when eviction needs to identify replacements. */
  function activeCoverKeys() {
    const keys = new Set();
    for (const { entry } of rowsFor(state).values()) {
      if (!entry) continue;
      keys.add(coverKey(entry.id, entry.cover));
      keys.add(coverKey(entry.id, entry.newCover));
    }
    return keys;
  }

  /** Trims on open and after a committed limit reduction, independently of saving the library. */
  function maintainCoverLimit(current, opening = false) {
    if (!cache) return;
    const limit = preferences(current).coverLimit;
    const trim = opening || limit < coverLimitBytes;
    coverLimitBytes = limit;
    if (trim) cache.prune(limit).catch(() => {});
  }

  /** Resolves a cover key only for a visible entry that still uses the requested reference. */
  function visibleCoverKey(id, reference) {
    if (!cache || closed || !loaded) return null;
    const entry = rowsFor(state).get(id)?.entry;
    if (!entry || (entry.private && privateAccess == null) ||
        (entry.cover !== reference && entry.newCover !== reference)) return null;
    return coverKey(id, reference);
  }

  /** Optional cache lookup for a mounted cover. Use the regular placeholder or image on a miss. */
  async function getCover(id, reference) {
    const cover = visibleCoverKey(id, reference);
    if (!cover) return null;
    try {
      const blob = await cache.get(cover);
      return visibleCoverKey(id, reference) === cover ? blob : null;
    } catch {
      return null;
    }
  }

  /** Caches an already available Blob on the phone. No image requests or sync operations are made. */
  async function putCover(id, reference, blob) {
    const cover = visibleCoverKey(id, reference);
    if (cover) await cache.put(cover, blob, coverLimitBytes);
  }

  /** Clears this account and mode's saved cover bytes without touching series, settings or sync. */
  async function clearCovers() {
    if (cache && loaded && !closed) await cache.clear();
  }

  /** Runs local work in call order. A failed action leaves the lane available for the next action. */
  function serial(work) {
    const result = lane.then(work);
    lane = result.catch(() => {});
    return result;
  }

  /** Rejects calls on disposed stores or stores whose saved copy has not loaded. */
  function requireLoaded() {
    if (closed || !loaded) throw new Error('Library unavailable.');
  }

  /** Returns the current optimistic rows with private visibility enforced by the snapshot methods. */
  function rowsFor(current) {
    return project(current, privateAccess != null);
  }

  /** Reads preferences and the pending sync count without projecting any library rows. */
  function getPreferences() {
    const current = closed ? fresh(account) : state;
    return { settings: structuredClone(preferences(current)), waiting: current.outbox.items.length };
  }

  /** Returns a detached UI snapshot. Locked snapshots never contain private entry fields or conflicts. */
  function get() {
    const current = closed ? fresh(account) : state;
    const unlocked = privateAccess != null && !closed;
    const rows = rowsFor(current);
    const entries = [], trash = [], privateEntries = [];
    for (const { entry } of rows.values()) {
      if (!entry || (entry.private && !unlocked)) continue;
      if (entry.trashedAt != null) trash.push(derive(entry));
      else if (entry.private) privateEntries.push(derive(entry));
      else entries.push(derive(entry));
    }
    const conflicts = [];
    for (const { id, base } of current.conflicts) {
      const remote = current.rows.find((row) => row.id === id);
      const mine = rows.get(id)?.entry;
      if ((!unlocked && (mine?.private || base?.entry?.private || remote?.entry?.private || remote?.hidden ||
          pendingPrivate(current, id))) ||
          remote?.hidden && !remote.entry) continue;
      conflicts.push({ entryId: id, mine: mine ? derive(mine) : null, theirs: remote?.entry ? derive(remote.entry) : null });
    }
    const latest = current.undo.items.at(-1);
    const undoEntry = latest && rows.get(latest.entryId)?.entry;
    const seconds = undoEntry && (unlocked || !undoEntry.private) ? undoStack.secondsLeft(current.undo, clock()) : 0;
    const action = seconds ? { type: latest.action, entryId: latest.entryId } : null;
    return {
      entries, trash, privateEntries, settings: structuredClone(preferences(current)),
      sync: { online: !closed && online, waiting: current.outbox.items.length, error: closed ? null : error, conflicts,
        ...(readOnly && { readOnly: true }) },
      undo: { seconds, action },
    };
  }

  /** Returns read events [{ at, n }] for public, non-Trash series, for the reading pace. Private series are never included. */
  function readingLog() {
    const events = [];
    for (const row of rowsFor(closed ? fresh(account) : state).values()) {
      const { entry } = row;
      if (!entry || entry.private || entry.trashedAt != null || !Array.isArray(row.progress)) continue;
      events.push(...chapterGains(row.base, row.progress));
    }
    return events;
  }

  /** Notifies current subscribers with fresh snapshots. Subscriber exceptions cannot affect a save. */
  function notify() {
    for (const fn of [...listeners]) {
      if (!listeners.has(fn)) continue;
      try { fn(get()); } catch { /* The subscriber owns its rendering errors. */ }
    }
  }

  /** Subscribes to snapshots after changes. Returns an unsubscribe function. */
  function subscribe(fn) {
    if (!closed) listeners.add(fn);
    return () => { listeners.delete(fn); };
  }

  /** Saves one atomic storage record. The adapter must leave its old value intact when set rejects. */
  async function save(next, optimistic = true) {
    if (closed) return;
    const previous = state;
    error = null;
    if (optimistic) {
      state = next;
      notify();
    }
    try {
      await storage.set(key, JSON.stringify({
        ...next, v: 1, outbox: outbox.saveOutbox(next.outbox),
      }));
    } catch {
      if (!closed) {
        state = previous;
        error = 'Could not save on this device.';
        notify();
      }
      throw new Error('Could not save on this device.');
    }
    if (closed) return;
    maintainCoverLimit(next);
    if (!optimistic) {
      state = next;
      notify();
    }
  }

  /** Attaches the row version and preceding operation ID, and queues the operation with an optional Undo action. */
  function queue(current, intent, action) {
    const previous = current.outbox.items.findLast(({ op }) => op.entryId === intent.entryId)?.op;
    const row = current.rows.find(({ id }) => id === intent.entryId);
    const version = row?.hidden ? row.entry?.version ?? row.version : row?.version ?? 0;
    const op = { ...intent, version, after: previous?.id ?? null };
    if (current.outbox.items.some((item) => item.op.id === op.id)) throw new Error('Operation ID reused.');
    return {
      ...current, outbox: outbox.enqueue(current.outbox, op),
      undo: action ? undoStack.remember(current.undo, { ...action, entryId: op.entryId, opId: op.id }, op.at) : current.undo,
    };
  }

  /** Builds and queues a non-progress operation with a new ID. */
  function change(current, entryId, type, details, action) {
    return queue(current, { id: ids(), entryId, type, at: clock(), ...details }, action);
  }

  /** Builds and queues a core progress operation. Undo references the original tap ID. */
  function progress(current, entryId, type, fields, action) {
    return queue(current, makeOperation({ id: ids(), entryId, type, at: clock(), ...fields }), action);
  }

  /** Queues an edit with optional core progress as one version-checked server operation. */
  function editWithProgress(current, entryId, patch, reading, action) {
    const id = ids();
    const at = clock();
    const details = reading ? { progress: makeOperation({ id, entryId, at, ...reading }) } : {};
    return queue(current, { id, entryId, at, type: 'edit', patch, ...details }, action);
  }

  /** Queues expired Trash entries using core retention rules. Locked private entries wait for unlock. */
  function expire(current) {
    const candidates = Array.from(rowsFor(current).values(), ({ entry }) => entry)
      .filter((entry) => entry && (privateAccess != null || !entry.private));
    for (const { id } of toClear(candidates, clock())) {
      if (current.outbox.paused.includes(id)) continue;
      current = change(current, id, 'delete');
      current = forget(current, id);
    }
    return current;
  }

  /** Loads the saved copy and queues any due Trash cleanup. Makes no transport requests. */
  function load() {
    return serial(async () => {
      if (closed) throw new Error('Library unavailable.');
      if (loaded) return get();
      try {
        const saved = await storage.get(key);
        if (closed) throw new Error();
        if (saved != null) {
          const value = JSON.parse(saved);
          if (value.v !== 1 || value.account !== account || !Array.isArray(value.rows) ||
              !Array.isArray(value.conflicts) || typeof value.outbox !== 'string' ||
              typeof value.aiKey !== 'string' || !Array.isArray(value.undo?.items) ||
              !Number.isFinite(value.lock?.until)) throw new Error();
          const rows = value.rows.map((row) => readRow(row, true));
          const conflicts = value.conflicts.map(({ id, base }) => ({ id, base: readRow(base, true) }));
          state = { ...value, rows, conflicts, outbox: outbox.loadOutbox(value.outbox, account) };
          get();
        }
      } catch {
        if (!closed) {
          state = fresh(account);
          error = 'Could not open the saved library.';
          notify();
        }
        throw new Error('Could not open the saved library.');
      }
      loaded = true;
      maintainCoverLimit(state, true);
      const next = expire(state);
      if (next !== state) await save(next);
      else notify();
      return get();
    });
  }

  /** Runs a synchronous state update and resolves only after its durable write. */
  function mutate(work) {
    return serial(async () => {
      requireLoaded();
      const { next, result } = work(state);
      if (next !== state) await save(next);
      return result;
    });
  }

  /** Returns a projected entry or throws a generic error for a missing or inaccessible series. */
  function requireEntry(current, id, rows = rowsFor(current)) {
    const entry = rows.get(id)?.entry;
    if (!entry || (entry.private && privateAccess == null)) throw new Error('Series unavailable.');
    return entry;
  }

  /** Removes undo actions for a series that was permanently deleted or given up in a conflict. */
  function forget(current, id, operationIds = null) {
    const items = current.undo.items.filter((item) =>
      item.entryId !== id || (operationIds && !operationIds.includes(item.opId)));
    return items.length === current.undo.items.length ? current : { ...current, undo: { ...current.undo, items } };
  }

  /** Checks whether pending work may contain private content, even when the draft is a deletion. */
  function pendingPrivate(current, id) {
    return current.outbox.items.some(({ op }) => op.entryId === id && (op.patch?.private || op.entry?.private));
  }

  /** Queues a chapter increment. Resolves when saved locally. */
  function plusOne(id) {
    return mutate((current) => {
      requireEntry(current, id);
      return { next: progress(current, id, 'add', { value: 1 }, { action: 'chapter' }) };
    });
  }

  /** One absolute chapter update, without saving. `rows` is the projection of `current`, when the caller has it. */
  function chapterStep(current, id, value, rows) {
    requireEntry(current, id, rows);
    return progress(current, id, 'set', { value: chapterNumber(value) }, { action: 'chapter' });
  }

  /** Queues an absolute chapter update using the core number parser. Resolves when saved locally. */
  function setChapter(id, value) {
    return mutate((current) => ({ next: chapterStep(current, id, value) }));
  }

  /** One edit of a visible entry, without saving. Result: the next state, or `current` when nothing changes. */
  function editStep(current, id, entry, value, publicOnly = false) {
    const { chapter, ...patch } = entryPatch(value);
    const reading = chapter === undefined ? null : { type: 'set', value: chapter };
    if (Object.keys(patch).length) {
      // Automatic checks are still synced edits, but should never take over the user's Undo.
      const previous = Object.fromEntries(Object.keys(patch).map((name) => [name, entry[name]]));
      const action = publicOnly ? undefined : { action: 'edit', previous, written: patch, chapter: Boolean(reading) };
      return editWithProgress(current, id, patch, reading, action);
    }
    return reading ? progress(current, id, 'set', { value: chapter }, { action: 'chapter' }) : current;
  }

  /** Builds and queues a patch from the latest visible entry in the serialized write lane. */
  function editEntry(id, patchFor, { publicOnly = false } = {}) {
    return mutate((current) => {
      const entry = publicOnly ? rowsFor(current).get(id)?.entry : requireEntry(current, id);
      if (publicOnly && (!entry || entry.private || entry.trashedAt != null)) return { next: current };
      return { next: editStep(current, id, entry, patchFor(entry), publicOnly) };
    });
  }

  /** Queues a patch or builds one from the current row. Public-only checker edits leave Undo alone. */
  function edit(id, value, options) {
    return editEntry(id, typeof value === 'function' ? value : () => value, options);
  }

  /** Adds the chosen saved address without changing the reader's link. Refuses a superseded match. */
  function matchSource(id, url) {
    return editEntry(id, (entry) => {
      const candidate = entry.check === 'match' && entry.candidates?.find((item) => item.url === url);
      if (!candidate) throw new Error('This match is no longer available.');
      const patch = { check: '', checkReason: '', candidates: [] };
      if (!entry.sources.some((source) => source.url === candidate.url)) {
        patch.sources = [...entry.sources, { site: candidate.site, url: candidate.url, chapter: null, checkedAt: null }];
      }
      return patch;
    });
  }

  /** Validates and saves a status using the same path as an edit. */
  function setStatus(id, status) { return edit(id, { status }); }

  /** Creates and queues a series. For You can retain Undo for this exact entry after the timed action expires. */
  function add(data, { retainUndo = false } = {}) {
    return mutate((current) => {
      const id = ids();
      const entry = makeEntry(data, id, clock());
      if (rowsFor(current).has(id)) throw new Error('Series ID reused.');
      const result = retainUndo ? { id, undoAdd: () => undoAdded(id) } : { id };
      return { next: change(current, id, 'create', { entry }, { action: 'add' }), result };
    });
  }

  /** Reverses the matching Add as one durable mutation. An already removed entry needs no write. */
  function undoAdded(id) {
    return mutate((current) => {
      const row = rowsFor(current).get(id);
      if (!row?.entry && !row?.hidden) return { next: current, result: true };
      requireEntry(current, id);
      return { next: forget(change(current, id, 'delete'), id), result: true };
    });
  }

  /** One move to Trash, without saving. A series already there is left alone. */
  function trashStep(current, id, rows) {
    const entry = requireEntry(current, id, rows);
    const trashed = toTrash(entry, clock());
    if (trashed === entry) return current;
    const patch = { trashedAt: trashed.trashedAt };
    return change(current, id, 'edit', { patch },
      { action: 'trash', previous: { trashedAt: entry.trashedAt }, written: patch });
  }

  /** Moves a series to Trash, preserving the first trash date and allowing Undo. */
  function trash(id) {
    return mutate((current) => ({ next: trashStep(current, id) }));
  }

  /** Restores a series from Trash. Resolves when the local copy is saved. */
  function restore(id) {
    return mutate((current) => {
      const entry = requireEntry(current, id);
      return { next: entry.trashedAt == null ? current :
        change(current, id, 'edit', { patch: { trashedAt: fromTrash(entry).trashedAt } }) };
    });
  }

  /** Permanently deletes a series from Trash. Rejects deletion from the active library. */
  function deleteForever(id) {
    return mutate((current) => {
      if (requireEntry(current, id).trashedAt == null) throw new Error('Move the series to Trash first.');
      return { next: forget(change(current, id, 'delete'), id) };
    });
  }

  /** Changes the private flag. A locked store can move a public series into private. */
  function setPrivate(id, yes) { return edit(id, { private: yes }); }

  /** Takes back the newest action that `matches` (any, when omitted), without saving. */
  function undoStep(current, matches, rows, now = clock()) {
    const { action, stack } = undoStack.takeBack(current.undo, now, matches);
    if (!action) return { next: current };
    const id = action.entryId;
    const entry = (rows ?? rowsFor(current)).get(id)?.entry;
    if (!entry || (entry.private && privateAccess == null)) return { next: current, result: null };
    let next = { ...current, undo: stack };
    if (action.action === 'chapter') next = progress(next, id, 'undo', { targetId: action.opId });
    else if (action.action === 'add') next = change(next, id, 'delete');
    else {
      const reading = action.chapter ? { type: 'undo', targetId: action.opId } : null;
      const patch = Object.fromEntries(Object.entries(action.previous).filter(([key]) =>
        JSON.stringify(entry[key]) === JSON.stringify(action.written[key])));
      if (reading || Object.keys(patch).length) next = editWithProgress(next, id, patch, reading);
    }
    return { next, result: { type: action.action, entryId: id } };
  }

  /** Takes back one active action, optionally matching a recommendation's add by its created entry ID. */
  function undo(addedId) {
    return mutate((current) => undoStep(current,
      addedId === undefined ? undefined : (item) => item.action === 'add' && item.entryId === addedId))
      .then((result) => result ?? null);
  }

  /** Brings a projection up to date with the one operation a batch step has just queued. */
  function follow(rows, next) {
    const { op } = next.outbox.items.at(-1);
    rows.set(op.entryId, applyOperation(rows.get(op.entryId), op));
  }

  /**
   * Applies many changes with ONE save: each is { type: 'chapter', id, value }, { type: 'status', id, status }
   * or { type: 'trash', id }, and queues what the single call would. All or nothing: a missing series, a bad value
   * or a failed write rejects and changes nothing. Result: the operation IDs that undoMany can take back.
   */
  function batch(changes) {
    return mutate((current) => {
      // Projected once and then followed: projecting again for every change is far too slow for a whole library.
      const rows = rowsFor(current);
      const result = [];
      let next = current;
      for (const item of changes) {
        const before = next;
        if (item.type === 'chapter') next = chapterStep(next, item.id, item.value, rows);
        else if (item.type === 'status') next = editStep(next, item.id, requireEntry(next, item.id, rows), { status: item.status });
        else if (item.type === 'trash') next = trashStep(next, item.id, rows);
        else throw new Error('Unknown change.');
        if (next === before) continue;
        follow(rows, next);
        if (next.undo !== before.undo) result.push(next.undo.items.at(-1).opId);
      }
      return { next, result };
    });
  }

  /**
   * Takes back exactly these actions, newest first, with ONE save. Actions made since are left alone, and a series
   * that is gone or locked is skipped. Result: how many were taken back; 0 once Undo has expired.
   */
  function undoMany(opIds) {
    return mutate((current) => {
      const wanted = new Set(opIds);
      const rows = rowsFor(current);
      // Read once: a batch must not expire half-way through and come back only in part.
      const now = clock();
      let next = current;
      let result = 0;
      for (const { opId } of current.undo.items.filter((item) => wanted.has(item.opId)).reverse()) {
        const step = undoStep(next, (item) => item.opId === opId, rows, now);
        if (step.next === next) continue;
        if (step.next.outbox !== next.outbox) follow(rows, step.next);
        next = step.next;
        result += 1;
      }
      return { next, result };
    });
  }

  /** Verifies a proof, persists lock waits, and returns true for access or null when denied. */
  function unlock(proof) {
    const generation = lockGeneration;
    const result = authLane.then(async () => {
      requireLoaded();
      if (generation !== lockGeneration) return null;
      if (privateAccess != null) return true;
      const now = clock();
      const recovering = lockStatus(state.lock, now).locked;
      if (!api.unlock || (recovering && !['code', 'password'].includes(proof?.kind))) return null;
      let token = null;
      try { token = await api.unlock(proof, { recovering }); } catch { return null; }
      try {
        return await serial(async () => {
          if (closed || generation !== lockGeneration || (recovering && token == null)) return null;
          const checkedAt = clock();
          const lock = recovering ? recovered() : token == null ? wrongTry(state.lock, checkedAt) : rightTry(state.lock, checkedAt);
          await save({ ...state, lock }, false);
          if (closed || generation !== lockGeneration || token == null) return null;
          privateAccess = token;
          refreshPrivate = true;
          notify();
          return true;
        });
      } finally {
        if (token != null && token !== privateAccess) revoke(token);
      }
    });
    authLane = result.catch(() => {});
    return result;
  }

  /** Best-effort token revocation. Access is removed from the store before invoking the adapter. */
  function revoke(token) {
    try { Promise.resolve(api.lock?.(token)).catch(() => {}); } catch { /* Already locally locked. */ }
  }

  /** Locks immediately, invalidating pending unlocks and private sync responses. */
  function lockPrivate() {
    lockGeneration++;
    const token = privateAccess;
    privateAccess = null;
    if (token != null) {
      revoke(token);
      notify();
    }
  }

  /** Applies a settings patch. The AI key stays local and is excluded from the outbox. */
  function setSettings(value) {
    return mutate((current) => {
      const saved = preferences(current);
      const update = typeof value === 'function' ? value(structuredClone(saved)) : value;
      const { aiKey, ...patch } = settingsPatch(update, saved);
      let next = aiKey === undefined ? current : { ...current, aiKey };
      if (Object.keys(patch).length) next = change(next, null, 'settings', { patch });
      return { next };
    });
  }

  /** Searches all eligible local entries, returning core ID-only results and private blur flags. */
  function search(text, options = {}) {
    if (closed) return [];
    const entries = Array.from(rowsFor(state).values(), ({ entry }) => entry).filter(Boolean);
    return coreSearch(entries, text, {
      showPrivateBlurred: privateAccess != null || preferences(state).blurredSearch !== false,
      labels: (entry) => [LABELS[entry.status]],
      chip: options.chip,
    }).map((hit) => privateAccess != null && hit.blurred ? { ...hit, blurred: false } : hit);
  }

  /** Applies receipts and snapshots together, retaining cached private data on a locked redaction. */
  function reconcile(current, result) {
    const rows = new Map(current.rows.map((row) => [row.id, row]));
    const cached = new Map(rows);
    const accepted = new Set(result.accepted);
    if (!readOnly) {
      for (const change of result.pulled.changes) {
        for (const id of change.applied ?? []) accepted.add(id);
      }
    }
    for (const { op } of current.outbox.items) {
      if (!accepted.has(op.id) || op.type === 'settings') continue;
      const row = cached.get(op.entryId);
      if (row?.entry || ['create', 'delete'].includes(op.type)) cached.set(op.entryId, applyOperation(row, op));
    }
    let settings = current.settings;
    let box = current.outbox;
    for (const id of accepted) box = outbox.confirmed(box, id);
    const conflicts = [...current.conflicts];
    for (const { applied, ...change } of result.pulled.changes) {
      if (change.id === null) {
        if (!readOnly) settings = change.settings;
        continue;
      }
      // Keep a local draft when its legacy row disappears and its edits cannot yet be uploaded.
      if (readOnly && !change.entry && !change.hidden && rows.get(change.id)?.entry &&
          box.items.some(({ op }) => op.entryId === change.id)) continue;
      if (!change.hidden) {
        rows.set(change.id, change);
      } else {
        const known = cached.get(change.id);
        rows.set(change.id, { ...change, base: known?.base, progress: known?.progress,
          entry: known?.entry ? { ...known.entry, private: true } : null });
      }
    }
    const rejected = [...result.rejected];
    for (const { id, entry, hidden } of result.pulled.changes) {
      if (readOnly || id === null || entry || hidden || !cached.get(id)?.entry) continue;
      const head = box.items.find(({ op }) => op.entryId === id)?.op;
      if (head && head.type !== 'create') rejected.push({ id, opId: head.id });
    }
    for (const { id, opId } of rejected) {
      if (rows.get(id)?.hidden || !box.items.some(({ op }) => op.id === opId) || box.paused.includes(id)) continue;
      const base = cached.get(id) ?? rows.get(id) ?? { id, version: 0, entry: null };
      box = outbox.conflicted(box, id);
      conflicts.push({ id, base });
    }
    // A "conflict" whose pending change ends in exactly what the server already has is not a real choice
    // (for example a change that reached the server but whose reply was lost, then was sent again).
    // Showing "Keep mine Ch. 23 / Use other device Ch. 23" helps nobody, so drop the duplicate work quietly.
    const settled = [];
    const open = [];
    for (const conflict of conflicts) {
      const pending = box.items.filter(({ op }) => op.entryId === conflict.id).map(({ op }) => op);
      const remote = rows.get(conflict.id);
      if (remote && !remote.hidden && sameOutcome(conflict.base, pending, remote)) {
        box = outbox.resolved(box, conflict.id, pending.map((op) => op.id));
        settled.push({ id: conflict.id, dropped: pending.map((op) => op.id) });
      } else {
        open.push(conflict);
      }
    }
    let next = {
      ...current, settings, rows: [...rows.values()], conflicts: open,
      cursor: result.pulled.cursor, outbox: recordFailure(box, result.failure),
    };
    for (const { id, dropped } of settled) next = forget(next, id, dropped);
    for (const { id, entry, hidden } of result.pulled.changes) {
      if (id !== null && !entry && !hidden && !box.items.some(({ op }) => op.entryId === id)) next = forget(next, id);
    }
    return next;
  }

  /** Pushes ready work and pulls changes. Concurrent calls share one pass. Rejects if local persistence fails. */
  function syncNow() {
    if (sync) return sync;
    sync = runSync().finally(() => { sync = null; });
    return sync;
  }

  /** Takes a saved snapshot, performs transport work, then serializes reconciliation against the newest local state. */
  async function runSync() {
    const start = await serial(async () => {
      requireLoaded();
      const next = expire(state);
      if (next !== state) await save(next);
      return { ...state, privateAccess, cursor: privateAccess != null && refreshPrivate ? null : state.cursor };
    });
    const active = () => !closed && (start.privateAccess == null || start.privateAccess === privateAccess);
    const result = await syncPass({ ...start, api, clock, active });
    return serial(async () => {
      if (!active()) return;
      if (!result.pulled) {
        online = false;
        const next = recordFailure(state.outbox, result.failure);
        if (next !== state.outbox) await save({ ...state, outbox: next }, false);
        error = result.pullError ?? 'Could not sync. Changes are saved on this device.';
        notify();
        return;
      }
      online = true;
      await save(reconcile(state, result), false);
      if (start.privateAccess === privateAccess) refreshPrivate = false;
      if (result.failure && state.outbox.items.some(({ op }) => op.id === result.failure.id)) {
        error = 'Could not send changes. Changes are saved on this device.';
        notify();
      } else if (state.outbox.items.some(({ op }) => result.refused.includes(op.id))) {
        error = 'The server refused some changes. Those changes are saved on this device.';
        notify();
      }
    });
  }

  /** Resolves a visible conflict. Mine rebases queued intent; Theirs drops that series' pending changes. */
  function answerConflict(id, answer) {
    return mutate((current) => {
      if (!['mine', 'theirs'].includes(answer)) throw new Error('Invalid conflict choice.');
      const conflict = current.conflicts.find((item) => item.id === id);
      if (!conflict) return { next: current };
      const remote = current.rows.find((row) => row.id === id);
      const local = rowsFor(current).get(id)?.entry;
      if (remote?.hidden || (privateAccess == null && (remote?.entry?.private || conflict.base?.entry?.private ||
          local?.private || pendingPrivate(current, id)))) {
        throw new Error('Series unavailable.');
      }
      const items = current.outbox.items.filter(({ op }) => op.entryId === id);
      const dropped = items.map(({ op }) => op.id);
      const next = {
        ...current, conflicts: current.conflicts.filter((item) => item.id !== id),
        outbox: outbox.resolved(current.outbox, id, answer === 'theirs' || !remote?.entry ? dropped : []),
      };
      if (answer === 'theirs') return { next: forget(next, id, dropped) };
      if (!remote?.entry) {
        const recreated = local ? change(next, id, 'create', { entry: local }) : next;
        return { next: forget(recreated, id) };
      }
      let after = null;
      let projected = remote;
      const replayed = [];
      for (const { op } of items) {
        const rebased = { ...op, version: remote.version, after };
        if (op.type === 'create') {
          // A duplicate add selected as Mine replaces the existing entry through a delete/recreate.
          const deletion = { id: ids(), entryId: id, at: clock(), version: remote.version, after, type: 'delete' };
          replayed.push(deletion);
          rebased.after = deletion.id;
        }
        const reading = op.progress ?? op;
        if (reading.type === 'undo' && !projected.progress?.some((item) => item.id === reading.targetId)) {
          if (!op.progress) continue;
          delete rebased.progress;
        }
        projected = applyOperation(projected, rebased);
        replayed.push(rebased);
        after = op.id;
      }
      let index = 0;
      const rebasedItems = next.outbox.items.flatMap((item) =>
        item.op.entryId !== id ? [item] : index++ === 0 ?
          replayed.map((op) => ({ op, tries: 0, notBefore: 0 })) : []);
      return { next: { ...next, outbox: { ...next.outbox, items: rebasedItems } } };
    });
  }

  /** Serializes visible account entries and preferences. Private entries require unlock; the AI key is omitted. */
  function exportBackup() {
    requireLoaded();
    const entries = Array.from(rowsFor(state).values(), ({ entry }) => entry)
      .filter((entry) => entry && (!entry.private || privateAccess != null));
    return writeBackup(entries, preferences(state));
  }

  /** Revalidates and merges a backup by ID in one local save, queuing the corresponding changes. */
  function restoreBackup(parsed) {
    return mutate((current) => {
      const backup = validateBackup(parsed);
      let next = current;
      const rows = rowsFor(current);
      for (const entry of backup.entries) {
        const old = rows.get(entry.id);
        if (privateAccess == null && (entry.private || old?.entry?.private || old?.hidden)) throw new Error('Series unavailable.');
        if (current.outbox.paused.includes(entry.id)) throw new Error('Resolve the conflict before restoring this series.');
        if (!old?.entry) {
          next = change(next, entry.id, 'create', { entry });
        } else {
          const { id, version, updatedAt, chapter, ...patch } = entry;
          const reading = chapter === old.entry.chapter ? null : { type: 'set', value: chapter };
          next = editWithProgress(next, id, patch, reading);
        }
        next = forget(next, entry.id);
      }
      next = change(next, null, 'settings', { patch: backup.settings });
      return { next };
    });
  }

  /** Hides the account immediately and returns a promise for draining any already-started local write. */
  function dispose() {
    closed = true;
    listeners.clear();
    lockPrivate();
    state = fresh(account);
    return lane;
  }

  /** Drains and holds local writes while the sign-out callback confirms the current waiting count. */
  function withSignOut(confirmAndLeave) {
    return serial(() => {
      requireLoaded();
      return confirmAndLeave(state.outbox.items.length);
    });
  }

  return {
    account, withSignOut,
    ...(cache && { covers: { get: getCover, put: putCover, clear: clearCovers } }),
    load, get, readingLog, getPreferences, subscribe, plusOne, setChapter, undo, batch, undoMany, setStatus, edit, matchSource, add, trash, restore, deleteForever,
    setPrivate, unlock, lockPrivate, setSettings, search, syncNow, answerConflict, exportBackup,
    readBackup, restoreBackup, dispose,
  };
}
