// Strict IndexedDB storage for the account store and demo, with lazy migration from localStorage.
const DATABASE = 'manga-toshokan';
const COVER_DATABASE = 'manga-toshokan-covers';
const RECORDS = 'saved-text';

/** Opens the database and creates its object store. A blocked request rejects and closes any late connection. */
function openDatabase(factory, name = DATABASE) {
  return new Promise((resolve, reject) => {
    if (!factory) throw new Error('IndexedDB is unavailable.');
    const request = factory.open(name, 1);
    let abandoned = false;
    request.onblocked = () => {
      abandoned = true;
      reject(new Error('Opening IndexedDB is blocked.'));
    };
    request.onupgradeneeded = () => {
      if (abandoned) {
        request.transaction.abort();
        return;
      }
      if (!request.result.objectStoreNames.contains(RECORDS)) request.result.createObjectStore(RECORDS);
    };
    request.onerror = () => reject(request.error ?? new Error('Could not open IndexedDB.'));
    request.onsuccess = () => {
      const database = request.result;
      if (abandoned) database.close();
      else resolve(database);
    };
  });
}

/** Runs one strict transaction and settles only on completion or abort. */
function transact(database, work) {
  return new Promise((resolve, reject) => {
    const transaction = database.transaction(RECORDS, 'readwrite', { durability: 'strict' });
    let value;
    let failure;
    transaction.oncomplete = () => {
      if (failure) reject(failure);
      else resolve(value);
    };
    transaction.onabort = () => reject(failure ?? transaction.error ?? new Error('IndexedDB transaction aborted.'));
    transaction.onerror = (event) => { failure ??= event.target.error ?? transaction.error; };

    /** Records an exception and rolls back anything staged in this transaction. */
    function abort(error) {
      failure = error;
      try { transaction.abort(); } catch { reject(error); }
    }

    try {
      if (transaction.durability !== 'strict') throw new Error('Strict IndexedDB durability is unavailable.');
      work(transaction.objectStore(RECORDS), (result) => { value = result; }, abort);
    } catch (error) {
      abort(error);
    }
  });
}

/** Creates promise-based text storage. Inject IndexedDB and legacy localStorage for tests. */
export function createStorage({ indexedDB, localStorage } = {}) {
  let lane = Promise.resolve();
  const cleaned = new Set();

  /** Returns the old storage area, or null when legacy storage is disabled. */
  function legacy() {
    return localStorage === undefined ? globalThis.localStorage : localStorage;
  }

  /** Provides one lazy connection per database, with retry after failures or a closed connection. */
  function connect(name) {
    let opening;
    return function connection() {
      if (opening) return opening;
      opening = openDatabase(indexedDB === undefined ? globalThis.indexedDB : indexedDB, name).then((opened) => {
        opened.onclose = () => { opening = undefined; };
        opened.onversionchange = () => {
          opened.onclose = null;
          opening = undefined;
          opened.close();
        };
        return opened;
      }, (error) => {
        opening = undefined;
        throw error;
      });
      return opening;
    };
  }
  const connection = connect(DATABASE);
  const coverConnection = connect(COVER_DATABASE);

  /** Preserves call order and lets the next operation run even after a rejection. */
  function serial(work) {
    const result = lane.then(work);
    lane = result.catch(() => {});
    return result;
  }

  /** Cleans up a superseded legacy copy after commit. Retries cleanup if legacy storage is unavailable. */
  function cleanLegacy(key) {
    if (cleaned.has(key)) return;
    try {
      legacy()?.removeItem(key);
      cleaned.add(key);
    } catch {
      // The committed record remains authoritative even when legacy cleanup fails.
    }
  }

  /** Reads text or null, moving any legacy value into IndexedDB before removing the old copy. */
  function get(key) {
    return serial(async () => {
      const record = await transact(await connection(), (records, result, abort) => {
        const request = records.get(key);
        request.onsuccess = () => {
          try {
            const existing = request.result;
            if (existing !== undefined) {
              result({ text: existing });
              return;
            }
            const old = legacy()?.getItem(key);
            if (old != null) {
              records.put(old, key);
              result({ text: old });
            }
          } catch (error) {
            abort(error);
          }
        };
      });
      if (record) cleanLegacy(key);
      return record?.text ?? null;
    });
  }

  /** Commits the authoritative value before cleaning up its old localStorage copy. */
  function write(key, text) {
    return serial(async () => {
      await transact(await connection(), (records) => records.put(text, key));
      cleanLegacy(key);
    });
  }

  /** Saves a text value, rejecting if the strict transaction fails. */
  function set(key, text) { return write(key, text); }

  /** Saves a deletion marker so an old localStorage copy cannot reappear after a restart. */
  function remove(key) { return write(key, null); }

  /** Reads a cover manifest and performs optional changes in the same transaction. */
  async function withCovers(account, work) {
    const indexKey = [account, 'manifest'];
    return transact(await coverConnection(), (records, result, abort) => {
      const request = records.get(indexKey);
      request.onsuccess = () => {
        try {
          const index = new Map((request.result ?? []).map((record) => [record.key, record]));
          work(records, index, result);
        } catch (error) {
          abort(error);
        }
      };
    });
  }

  /** Replaces an account manifest without copying the image bytes it describes. */
  function writeCoverIndex(records, account, index) {
    const key = [account, 'manifest'];
    if (index.size) records.put([...index.values()], key);
    else records.delete(key);
  }

  /** Lists cover metadata only. The independent database does not queue work on the library. */
  function listCovers(account) {
    return withCovers(account, (_records, index, result) => result([...index.values()]));
  }

  /** Returns one cover's Blob and metadata, or null on a miss. */
  function readCover(account, key) {
    return withCovers(account, (records, index, result) => {
      if (!index.has(key)) {
        result(null);
        return;
      }
      const request = records.get([account, 'blob', key]);
      request.onsuccess = () => result(request.result instanceof Blob ? { ...index.get(key), blob: request.result } : null);
    });
  }

  /** Applies cover removals and an optional replacement atomically, keeping Blobs separate from metadata. */
  function updateCovers(account, { record, remove = [], evict }) {
    return withCovers(account, (records, index, result) => {
      const keys = evict ? evict([...index.values()]) : remove;
      for (const key of keys) {
        records.delete([account, 'blob', key]);
        index.delete(key);
      }
      if (record && !keys.includes(record.key)) {
        const { blob, ...metadata } = record;
        records.put(blob, [account, 'blob', metadata.key]);
        index.set(metadata.key, metadata);
      }
      if (keys.length || record) writeCoverIndex(records, account, index);
      result(keys);
    });
  }

  /** Updates recency or replacement metadata without reading or rewriting a Blob. */
  function touchCover(account, key, patch) {
    return withCovers(account, (records, index) => {
      const record = index.get(key);
      if (record) {
        index.set(key, { ...record, usedAt: patch.usedAt ?? record.usedAt, old: patch.old ?? record.old });
        writeCoverIndex(records, account, index);
      }
    });
  }

  return { get, set, remove, covers: { list: listCovers, read: readCover, update: updateCovers, touch: touchCover } };
}
