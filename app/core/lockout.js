// Wrong tries on the private section's lock: 3 tries, 5 min, 1 try, 15 min, 1 try, 30 min, 1 try, 1 day.
// Used by the private screen. The server keeps its own copy, so reinstalling does not reset it. No screen, no network.

const MINUTE = 60_000;
const WAITS = [5 * MINUTE, 15 * MINUTE, 30 * MINUTE, 24 * 60 * MINUTE];
const FIRST_TRIES = 3;

/** A fresh state: three tries, no wait. */
export function freshLock() {
  return { waitsUsed: 0, wrong: 0, until: 0 };
}

/** Tries allowed before the next wait: 3 at first, then 1. */
function allowed(state) {
  return state.waitsUsed === 0 ? FIRST_TRIES : 1;
}

/** What to show. Input: state, now. Result: { locked, waitMs, triesLeft }. */
export function lockStatus(state, now) {
  const waitMs = Math.max(0, state.until - now);
  return { locked: waitMs > 0, waitMs, triesLeft: waitMs > 0 ? 0 : allowed(state) - state.wrong };
}

/**
 * Records a wrong try. Input: state, now. Result: a new state. During a wait nothing changes, so tapping cannot make it longer.
 * After the last wait every wrong try means one more day (the owner's list ends there; assumption).
 */
export function wrongTry(state, now) {
  if (lockStatus(state, now).locked) return state;
  const wrong = state.wrong + 1;
  if (wrong < allowed(state)) return { ...state, wrong };
  return { waitsUsed: state.waitsUsed + 1, wrong: 0, until: now + WAITS[Math.min(state.waitsUsed, WAITS.length - 1)] };
}

/** Records a right try. Result: a fresh state, or the same state during a wait, because a wait cannot be skipped this way. */
export function rightTry(state, now) {
  return lockStatus(state, now).locked ? state : freshLock();
}

/** Recovery by account password or emailed code: always starts fresh. */
export function recovered() {
  return freshLock();
}
