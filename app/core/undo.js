// The Undo button: remembers recent actions, newest first. One press takes back exactly one.
// Used by Library, Set, Edit and Delete. Pure: it only says what to undo. No screen, no network.

/** How long Undo stays after the last action. A starting value to test with the owner. */
export const UNDO_MS = 8000;

/** An empty stack. Result: { items, until }, where until is when Undo disappears. */
export function emptyUndo() {
  return { items: [], until: 0 };
}

/** Remembers an action. Input: stack, action (any object, for example { opId, entryId }), now. Result: a new stack; the timer starts again. */
export function remember(stack, action, now) {
  const items = now < stack.until ? stack.items : [];
  return { items: [...items, action], until: now + UNDO_MS };
}

/** Takes the newest action. An optional match preserves other actions and their expiry. */
export function takeBack(stack, now, matches) {
  if (now >= stack.until || !stack.items.length) return { action: null, stack: emptyUndo() };
  const index = matches ? stack.items.findLastIndex(matches) : stack.items.length - 1;
  if (index < 0) return { action: null, stack };
  const items = [...stack.items.slice(0, index), ...stack.items.slice(index + 1)];
  return {
    action: stack.items[index],
    stack: items.length ? { items, until: matches ? stack.until : now + UNDO_MS } : emptyUndo(),
  };
}

/** Seconds to show next to Undo, 0 when it should be hidden. Input: stack, now. */
export function secondsLeft(stack, now) {
  return stack.items.length && now < stack.until ? Math.ceil((stack.until - now) / 1000) : 0;
}
