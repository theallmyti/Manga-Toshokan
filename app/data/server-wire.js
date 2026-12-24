// Validates the new library's JSON boundary for the account-bound server adapter.
import { entryPatch, isRecord, readEntry, settingsPatch } from './model.js';
import { readRow } from './replica.js';
import { validAccount } from './live-http.js';

const TYPES = {
  create: ['entry'], edit: ['patch', 'progress'], delete: [], settings: ['patch'],
  add: ['value', 'targetId'], set: ['value', 'targetId'], undo: ['value', 'targetId'],
};
const COMMON = ['id', 'entryId', 'type', 'at'];
const UINT_FIELDS = ['addedAt', 'updatedAt', 'trashedAt', 'version'];
const UUID = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;

/** Checks an opaque UUID before it is used as a proof or grant. */
export function isCapability(value) {
  return typeof value === 'string' && UUID.test(value);
}

/** Accepts a JSON integer that can be saved and sent back without losing precision. */
export function isUint(value) {
  return Number.isSafeInteger(value) && value >= 0;
}

/** Checks a JSON object against an exact allowlist so extra credentials cannot reach the wire. */
function fields(value, allowed) {
  return isRecord(value) && Object.keys(value).every((key) => allowed.includes(key));
}

/** Validates settings while keeping the AI key local. Throws on unknown or invalid fields. */
function preferences(value) {
  if (!isRecord(value) || Object.hasOwn(value, 'aiKey') ||
      (Object.hasOwn(value, 'coverLimit') && !isUint(value.coverLimit))) throw new Error();
  return settingsPatch(value);
}

/** Checks dates and entry fields without rewriting a queued operation that may already have a receipt. */
function checkEntryPatch(value) {
  if (!isRecord(value)) throw new Error();
  const { id, addedAt, updatedAt, trashedAt, version, ...fields } = value;
  if ((id !== undefined && !validAccount(id)) ||
      UINT_FIELDS.some((key) => Object.hasOwn(value, key) && value[key] !== null && !isUint(value[key]))) {
    throw new Error();
  }
  entryPatch(fields);
}

/** Keeps the legacy SQL create payload compatible when the shared entry has no checker results. */
function omitEmptyDiagnostics(entry) {
  if (Array.isArray(entry.candidates) && entry.candidates.length === 0) delete entry.candidates;
  if (entry.checkReason === '') delete entry.checkReason;
  if (entry.lastAttemptAt === null) delete entry.lastAttemptAt;
  if (Array.isArray(entry.tried) && entry.tried.length === 0) delete entry.tried;
}

/** Checks reading operation fields so only numeric progress or a target ID can be sent. */
function validReading(value) {
  return value.type === 'undo'
    ? value.value == null && validAccount(value.targetId)
    : value.targetId == null && typeof value.value === 'number' && Number.isFinite(value.value) && value.value >= 0;
}

/** Validates an operation and returns a detached JSON payload. Throws without copying request values into errors. */
export function operationBody(value) {
  try {
    if (!isRecord(value) || typeof value.type !== 'string' || !Object.hasOwn(TYPES, value.type) ||
        !fields(value, [...COMMON, 'version', 'after', ...TYPES[value.type]]) ||
        !validAccount(value.id) || !isUint(value.at) || !isUint(value.version) ||
        (value.after != null && !validAccount(value.after))) throw new Error();
    const op = structuredClone(value);
    if (op.type === 'settings') {
      if (op.entryId !== null) throw new Error();
      preferences(op.patch);
    } else {
      if (!validAccount(op.entryId)) throw new Error();
      if (op.type === 'create') {
        checkEntryPatch(op.entry);
        omitEmptyDiagnostics(op.entry);
      }
      if (op.type === 'edit') {
        checkEntryPatch(op.patch);
        if (op.progress != null && (!fields(op.progress, [...COMMON, 'value', 'targetId']) ||
            !['set', 'undo'].includes(op.progress.type) || !validReading(op.progress) ||
            ['id', 'entryId', 'at'].some((key) => op.progress[key] !== op[key]))) throw new Error();
      }
      if (['add', 'set', 'undo'].includes(op.type) && !validReading(op)) throw new Error();
    }
    return op;
  } catch {
    throw new Error('Invalid library operation.');
  }
}

/** Validates a single RPC acknowledgement or visible conflict. Throws on ambiguous results. */
export function pushResult(value, entryId, access) {
  if (fields(value, ['ok']) && value.ok === true) return { ok: true };
  if (!fields(value, ['conflict', 'entry']) || value.conflict !== true || !Object.hasOwn(value, 'entry')) {
    throw new Error();
  }
  const entry = value.entry === null ? null : readEntry(value.entry);
  if (entry && (entry.id !== entryId || (entry.private && access === null))) throw new Error();
  return { conflict: true, entry };
}

/** Checks a pull before any cursor or receipt can be used to discard local work. */
export function pullResult(value, since, access) {
  if (!fields(value, ['changes', 'cursor']) || !Array.isArray(value.changes) ||
      !isUint(value.cursor) || value.cursor < (since ?? 0)) throw new Error();
  const ids = new Set();
  const changes = value.changes.map((change) => {
    if (!isRecord(change) || ids.has(change.id) || !isUint(change.version) ||
        !Array.isArray(change.applied) || !change.applied.every(validAccount)) throw new Error();
    ids.add(change.id);
    const { id, version, applied } = change;
    if (id === null) {
      if (!fields(change, ['id', 'version', 'settings', 'applied'])) throw new Error();
      return { id, version, settings: preferences(change.settings), applied };
    }
    if (!validAccount(id) || !fields(change, ['id', 'version', 'applied', 'entry', 'base', 'progress', 'hidden']) ||
        (change.entry === null && (Object.hasOwn(change, 'base') || Object.hasOwn(change, 'progress'))) ||
        (change.hidden && applied.length)) throw new Error();
    const row = readRow(change);
    if (row.entry?.private && access === null) throw new Error();
    return { ...row, applied };
  });
  return { changes, cursor: value.cursor };
}

/** Returns only profile fields. Validates ownership when the row came from the profile table. */
export function profileResult(value, owner) {
  const allowed = ['name', 'username', 'adult', ...(owner === undefined ? [] : ['user_id'])];
  if (!fields(value, allowed) || typeof value.name !== 'string' || typeof value.username !== 'string' ||
      ![null, true, false].includes(value.adult) || (owner !== undefined && value.user_id !== owner)) throw new Error();
  return { name: value.name, username: value.username, adult: value.adult };
}
