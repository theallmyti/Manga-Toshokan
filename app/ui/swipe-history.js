// Keeps the presented suggestion order and one reversible decision per For You source.

/** Starts a new queue and its single Undo slot. */
export function createSwipeHistory() {
  const order = new Set();
  const decided = new Map();
  let last = null;
  return {
    /** Keeps the order already shown, appends new arrivals and drops currently unavailable results. */
    queue(ranked) {
      const items = new Map(ranked.map((item) => [item.id, item]));
      for (const id of items.keys()) order.add(id);
      return [...order].filter((id) => items.has(id)).map((id) => items.get(id));
    },
    /** Returns the position of the next active card, excluding removals from the secondary list. */
    position() { return decided.size + 1; },
    /** Records only confirmed featured decisions. Object identity distinguishes repeats of the same ID. */
    remember(record) {
      decided.set(record.id, record);
      last = record;
    },
    /** Returns the record currently available in the rail. */
    latest() { return last; },
    /** Hides this source's rail Undo when a newer decision was made in another source. */
    forget() { last = null; },
    /** Rewinds an exact successful record without clearing a newer decision. */
    restore(record) {
      if (decided.get(record.id) === record) decided.delete(record.id);
      if (last !== record) return;
      const remaining = [...order].filter((id) => id !== record.id);
      order.clear();
      order.add(record.id);
      for (const id of remaining) order.add(id);
      last = null;
    },
  };
}
