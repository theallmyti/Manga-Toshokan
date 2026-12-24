// The outbox: changes waiting to be sent, so everything works without the internet.
// Keeps each series in order, tries again later, belongs to one account only. data/sync.js does the sending. No network here.

const FIRST_WAIT = 30_000;
const LONGEST_WAIT = 3_600_000;

/** An empty outbox for one account. Throws without an account, so changes of two people can never mix. */
export function emptyOutbox(account) {
  if (!account) throw new Error('An outbox needs an account');
  return { account, items: [], paused: [] };
}

/** Adds an operation at the end. Adding the same ID again changes nothing. Result: a new outbox. */
export function enqueue(box, op) {
  if (box.items.some((i) => i.op.id === op.id)) return box;
  return { ...box, items: [...box.items, { op, tries: 0, notBefore: 0 }] };
}

/**
 * What may be sent now: the oldest waiting operation of each series, if it is due and the series is not paused.
 * A later change of one series never overtakes an earlier one. Input: outbox, now. Result: operations.
 */
export function ready(box, now) {
  const first = new Map();
  for (const item of box.items) if (!first.has(item.op.entryId)) first.set(item.op.entryId, item);
  return [...first.values()].filter((i) => i.notBefore <= now && !box.paused.includes(i.op.entryId)).map((i) => i.op);
}

/** The server confirmed an operation: it leaves the outbox. Unknown IDs change nothing. Result: a new outbox. */
export function confirmed(box, id) {
  return { ...box, items: box.items.filter((i) => i.op.id !== id) };
}

/** Sending failed for now (no internet, server busy). It waits 30 s, then 60 s, up to an hour, and is never dropped. */
export function failed(box, id, now) {
  return { ...box, items: box.items.map((i) => (i.op.id !== id ? i : { ...i, tries: i.tries + 1, notBefore: now + Math.min(LONGEST_WAIT, FIRST_WAIT * 2 ** Math.min(i.tries, 20)) })) };
}

/** The server refused because another device changed the series. That series pauses until the person chooses. */
export function conflicted(box, entryId) {
  return box.paused.includes(entryId) ? box : { ...box, paused: [...box.paused, entryId] };
}

/** The person chose: the series may be sent again. Input: outbox, entryId, dropIds (operations the person gave up). */
export function resolved(box, entryId, dropIds = []) {
  return { ...box, paused: box.paused.filter((e) => e !== entryId), items: box.items.filter((i) => !(i.op.entryId === entryId && dropIds.includes(i.op.id))) };
}

/** The internet is back or Check now was tapped: everything is due at once, the order stays. */
export function tryNow(box) {
  return { ...box, items: box.items.map((i) => ({ ...i, notBefore: 0 })) };
}

/** Text to keep on the phone. Reverse of loadOutbox. */
export function saveOutbox(box) {
  return JSON.stringify({ v: 1, ...box });
}

/**
 * Reads a kept outbox. Input: text or null, account. Result: the outbox, empty when there is none.
 * Throws when it belongs to someone else or is damaged; the caller keeps the text, so nothing is lost.
 */
export function loadOutbox(text, account) {
  if (!text) return emptyOutbox(account);
  const box = JSON.parse(text);
  if (box.account !== account) throw new Error('This outbox belongs to another account');
  if (box.v !== 1 || !Array.isArray(box.items) || !Array.isArray(box.paused)) throw new Error('The outbox is damaged');
  return { account: box.account, items: box.items, paused: box.paused };
}
