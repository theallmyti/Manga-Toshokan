// Sends pending operations and reads changes without holding the store's local write queue.
import { confirmed, conflicted, failed, ready, tryNow } from '../core/outbox.js';
import { settingsPatch } from './model.js';
import { UnreadableLibraryRow } from './live-http.js';
import { applyOperation, readRow } from './replica.js';

/** Validates a pull before the cursor or any confirmations can be committed. */
function readPull(value, privateAccess, readOnly) {
  if (!Array.isArray(value?.changes) || !Object.hasOwn(value, 'cursor') || value.cursor === undefined) {
    throw new Error('Invalid pull reply.');
  }
  const ids = new Set();
  const changes = value.changes.map((change) => {
    if (ids.has(change.id) || (!readOnly && (!Array.isArray(change.applied) ||
        change.applied.some((id) => typeof id !== 'string' || !id)))) throw new Error('Invalid pull change.');
    ids.add(change.id);
    const applied = readOnly ? [] : [...change.applied];
    if (change.id === null) {
      const { aiKey, ...settings } = settingsPatch(change.settings);
      if (aiKey !== undefined) throw new Error('Invalid preferences reply.');
      return { id: null, settings, applied };
    }
    const row = readRow(change);
    if (row.entry?.private && privateAccess == null) throw new Error('Invalid private reply.');
    return { ...row, applied };
  });
  return { changes, cursor: structuredClone(value.cursor) };
}

/** Runs one sync pass. Returns confirmations, version conflicts, refused changes, and the pull result if available. */
export async function syncPass({ api, account, outbox, rows, cursor, privateAccess, clock, active }) {
  let sending = tryNow(outbox);
  const latest = new Map(rows.map((row) => [row.id, row]));
  const rejected = [];
  const accepted = [];
  const refused = new Map();
  let failure = null;
  let canContinue = api.readOnly !== true;
  while (canContinue && active()) {
    const ops = ready(sending, clock()).filter((op) => {
      const row = latest.get(op.entryId);
      const privateContent = op.entry?.private ||
        (op.patch?.private && (op.progress || Object.keys(op.patch).some((key) => key !== 'private')));
      return !refused.has(op.entryId) && (privateAccess != null || !(row?.hidden || row?.entry?.private || privateContent));
    });
    if (!ops.length) break;
    for (const op of ops) {
      if (!active()) break;
      try {
        const reply = await api.push(structuredClone(op), { privateAccess });
        if (reply?.ok === true) {
          accepted.push(op.id);
          if (op.type !== 'settings') {
            const row = latest.get(op.entryId);
            if (row?.entry || ['create', 'delete'].includes(op.type)) {
              latest.set(op.entryId, applyOperation(row, op));
            }
          }
          sending = confirmed(sending, op.id);
        } else if (reply?.conflict === true) {
          rejected.push({ id: op.entryId, opId: op.id });
          sending = conflicted(sending, op.entryId);
        } else {
          throw new Error('Invalid push reply.');
        }
      } catch (error) {
        if (error?.code === 'OPERATION_REJECTED') {
          refused.set(op.entryId, op.id);
          continue;
        }
        failure = { id: op.id, at: clock() };
        canContinue = false;
        break;
      }
    }
  }
  let pulled = null;
  let pullError = null;
  if (active()) {
    try {
      pulled = readPull(await api.pull(cursor, { privateAccess, ...(api.readOnly && { account }) }),
        privateAccess, api.readOnly === true);
    } catch (error) {
      if (api.readOnly && error instanceof UnreadableLibraryRow) pullError = error.message;
    }
  }
  return { accepted, rejected, refused: [...refused.values()], failure, pulled, pullError };
}

/** Updates retry timing for a failed operation that remains pending after reconciliation. */
export function recordFailure(box, failure) {
  return failure ? failed(box, failure.id, failure.at) : box;
}
