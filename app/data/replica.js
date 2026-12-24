// Shared row and operation projection for the local store and in-memory server.
import { addOperation, chapterAfter, makeOperation } from '../core/progress.js';
import { isRecord, readEntry } from './model.js';

/** A row with its chapter baseline and ordered progress operations. Input: a complete entry. */
export function initialRow(entry) {
  return { id: entry.id, version: entry.version, entry, base: entry.chapter, progress: [] };
}

/** Validates a row from storage or transport. Only this device's storage may contain cached redactions. */
export function readRow(value, cached = false) {
  if (!isRecord(value)) throw new Error('Invalid saved row.');
  const { id, version, hidden, entry, base, progress } = value;
  if (typeof id !== 'string' || !id || !Number.isSafeInteger(version) || version < 0 ||
      (hidden !== undefined && typeof hidden !== 'boolean')) throw new Error('Invalid saved row.');
  const row = { id, version, entry: null };
  if (hidden) row.hidden = true;
  if (entry === null) return row;
  const series = readEntry(entry);
  if (series.id !== id || (hidden ? !cached || !series.private : series.version !== version) ||
      !Number.isFinite(base) || base < 0 || !Array.isArray(progress)) throw new Error('Invalid saved row.');
  const reading = progress.map((op) => {
    if (op.entryId !== id || typeof op.id !== 'string' || !op.id ||
        !Number.isSafeInteger(op.at) || op.at < 0) throw new Error('Invalid reading history.');
    return makeOperation(op);
  });
  if (chapterAfter(base, reading) !== series.chapter) throw new Error('Invalid reading history.');
  return { ...row, entry: series, base, progress: reading };
}

/** Projects one operation on a row. Throws if the operation needs a missing series. */
export function applyOperation(row, op) {
  const version = (row?.version ?? 0) + 1;
  if (op.type === 'delete') return { id: op.entryId, version, entry: null };
  if (op.type === 'create') return initialRow({ ...op.entry, version });
  if (!row?.entry) throw new Error('Series unavailable.');
  const edit = op.type === 'edit';
  const entry = { ...row.entry, ...(edit ? op.patch : null), updatedAt: op.at, version };
  const reading = edit ? op.progress : op;
  if (!reading) return { ...row, version, entry };
  const progress = addOperation(row.progress, reading);
  return { ...row, version, progress, entry: { ...entry, chapter: chapterAfter(row.base, progress) } };
}

/** Returns the currently projected rows, including local work and conflict drafts. */
export function project(state, unlocked) {
  const rows = new Map(state.rows.map((row) => [row.id, row]));
  for (const { id, base } of state.conflicts) rows.set(id, base);
  for (const { op } of state.outbox.items) {
    if (op.type === 'settings') continue;
    const row = rows.get(op.entryId);
    if (row?.entry || op.type === 'create' || op.type === 'delete') rows.set(op.entryId, applyOperation(row, op));
  }
  for (const row of state.rows) {
    const projected = rows.get(row.id);
    if ((row.hidden || (!unlocked && row.entry?.private)) && projected?.entry && !projected.entry.private) {
      rows.set(row.id, { ...projected, entry: { ...projected.entry, private: true } });
    }
  }
  return rows;
}
