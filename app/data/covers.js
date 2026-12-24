// Account-local cover cache for platform adapters. The cache never makes requests.
import { coverLimit, coversToRemove } from '../core/covers.js';

/**
 * Creates a cover cache using a per-account, promise-based adapter. storage.list(account)
 * returns [{ key, bytes, usedAt, old }] metadata only. storage.read(account, key) returns
 * a record with the same metadata and blob, or null. storage.write(account, record)
 * atomically replaces one record, and storage.remove(account, key) removes one record.
 * The app's storage.covers also accepts update(account, { record, remove, evict }).
 * It evaluates evict(metadata) synchronously inside the write transaction and returns
 * the removed IDs. The optional touch(account, key, patch) changes metadata only.
 * Keys are opaque cover IDs. The caller supplies and consumes the Blob.
 *
 * With that capability, createStore exposes covers.get(entryId, reference), which
 * returns a Blob or null, covers.put(entryId, reference, blob), and covers.clear().
 * Call them independently of list rendering. A miss uses the usual cover or placeholder.
 * The store supplies the committed coverLimit and scopes the cache by account and mode.
 * The Settings clear action awaits covers.clear() so it can report storage errors.
 */
export function createCoverCache({ account, storage, clock = Date.now, activeKeys }) {
  if (typeof account !== 'string' || !account) throw new Error('An account is required.');
  let lane = Promise.resolve();

  /** Runs cache maintenance sequentially. Adapter errors become a generic cache error. */
  function serial(task) {
    const result = lane.then(task).catch(() => { throw new Error('Could not access saved covers.'); });
    lane = result.catch(() => {});
    return result;
  }

  /** Writes a replacement and removes the selected covers, atomically when supported. */
  async function change(record, evict) {
    if (storage.update) return storage.update(account, { record, evict });
    const keys = evict(await storage.list(account));
    for (const key of keys) await storage.remove(account, key);
    if (record && !keys.includes(record.key)) await storage.write(account, record);
    return keys;
  }

  /** Computes evictions with core against the proposed records, favoring current cover references. */
  function evictions(existing, record, limit) {
    const covers = record ? [...existing.filter(({ key }) => key !== record.key), record] : existing;
    if (covers.reduce((sum, cover) => sum + cover.bytes, 0) <= limit) return [];
    const active = activeKeys?.();
    return coversToRemove(active ? covers.map((cover) => ({ ...cover, old: cover.old || !active.has(cover.key) })) : covers, limit);
  }

  /** Updates metadata without copying image bytes when the adapter supports it. */
  async function touch(record, patch) {
    if (storage.touch) await storage.touch(account, record.key, patch);
    else if (storage.update) await storage.update(account, { record: { ...record, ...patch } });
    else await storage.write(account, { ...record, ...patch });
  }

  /** Reads a cover and updates its recency. Returns a Blob or null. */
  function get(key) {
    return serial(async () => {
      const record = await storage.read(account, key);
      if (!record) return null;
      try { await touch(record, { usedAt: clock() }); } catch { /* A recency failure does not hide a saved image. */ }
      return record.blob;
    });
  }

  /** Stores a Blob within the chosen limit. Returns evicted IDs. */
  function put(key, blob, limit) {
    return serial(async () => {
      if (typeof key !== 'string' || !key || !(blob instanceof Blob)) throw new Error('Invalid cover.');
      const max = coverLimit(limit);
      if (blob.size > max) throw new Error('Cover is too large.');
      const record = { key, blob, bytes: blob.size, old: false, usedAt: clock() };
      return change(record, (existing) => evictions(existing, record, max));
    });
  }

  /** Marks a replaced cover for preferential eviction. Missing covers are ignored. */
  function markOld(key) {
    return serial(async () => {
      const record = await storage.read(account, key);
      if (record) await touch(record, { old: true });
    });
  }

  /** Removes a cover by ID. Resolves when the adapter finishes. */
  function remove(key) { return serial(() => change(null, () => [key])); }

  /** Enforces a new or existing limit. Returns evicted IDs. */
  function prune(limit) { return serial(() => change(null, (existing) => evictions(existing, null, coverLimit(limit)))); }

  /** Clears all cached bytes for this account without touching its library. */
  function clear() {
    return serial(async () => { await change(null, (existing) => existing.map(({ key }) => key)); });
  }

  return { get, put, markOld, remove, prune, clear };
}
