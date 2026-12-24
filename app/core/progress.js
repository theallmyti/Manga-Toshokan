// Reading progress as a list of operations (one per tap), so nothing is lost or counted twice.
// Used by the outbox, the undo stack and the saved copy. The server follows the same rules. No screen, no network.

import { tidy } from './chapters.js';

const TYPES = new Set(['add', 'set', 'undo']);

/** Makes a new operation ID. Every tap must get its own. Result: text. Fails only where the platform has no crypto. */
export function newId() {
  return globalThis.crypto.randomUUID();
}

/**
 * Makes one operation. Input: entryId, type ('add' by value, 'set' to value, 'undo' of targetId), and now (milliseconds).
 * Result: a frozen operation. Throws on anything that could damage progress (bad number, missing target).
 */
export function makeOperation({ entryId, type, value = null, targetId = null, at, id = newId() }) {
  if (!entryId || !id) throw new Error('An operation needs an entry and an ID');
  if (!TYPES.has(type)) throw new Error(`Unknown operation: ${type}`);
  if (type === 'undo' ? !targetId : !Number.isFinite(value) || value < 0) throw new Error(`Wrong value for ${type}`);
  return Object.freeze({ id, entryId, type, value: type === 'undo' ? null : tidy(value), targetId: type === 'undo' ? targetId : null, at });
}

/** True when two operations with one ID say the same thing. The time is ignored, because a resend may carry a new one. */
function same(a, b) {
  return a.entryId === b.entryId && a.type === b.type && a.value === b.value && a.targetId === b.targetId;
}

/**
 * Adds an operation to a list. Input: list, operation. Result: a new list; the same list when this exact operation is already there (a resend).
 * Throws when an ID comes back with different content, because that is a bug and must never change progress silently.
 */
export function addOperation(list, op) {
  const old = list.find((x) => x.id === op.id);
  if (!old) return [...list, op];
  if (!same(old, op)) throw new Error(`Operation ${op.id} was reused with different content`);
  return list;
}

/**
 * Works out the chapter. Input: base (chapter before the list) and operations in order, all for one entry. Result: the chapter number.
 * An undo removes exactly its target and nothing else, even when other operations came later. Resends count once.
 */
export function chapterAfter(base, operations) {
  const unique = [];
  const seen = new Map();
  for (const op of operations) {
    if (seen.has(op.id)) {
      if (!same(seen.get(op.id), op)) throw new Error(`Operation ${op.id} was reused with different content`);
      continue;
    }
    if (unique.length && unique[0].entryId !== op.entryId) throw new Error('Operations of different series were mixed');
    seen.set(op.id, op);
    unique.push(op);
  }
  const undone = new Set(unique.filter((op) => op.type === 'undo').map((op) => op.targetId));
  let chapter = base;
  for (const op of unique) {
    if (op.type === 'undo' || undone.has(op.id)) continue;
    chapter = op.type === 'add' ? chapter + op.value : op.value;
  }
  return tidy(chapter);
}
