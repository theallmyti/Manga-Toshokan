// Cover cache limits and retry scheduling, used by data/covers.js and ui/covers.js.
// The caller supplies the clock, timers and work to retry.

const MB = 1024 * 1024;
export const COVER_LIMIT = { smallest: 50 * MB, usual: 100 * MB, largest: 500 * MB };

/** Keeps a chosen limit inside what is allowed. Input: bytes. Result: bytes; nonsense becomes the usual 100 MB. */
export function coverLimit(bytes) {
  return Number.isFinite(bytes) ? Math.min(COVER_LIMIT.largest, Math.max(COVER_LIMIT.smallest, bytes)) : COVER_LIMIT.usual;
}

/**
 * What to remove. Input: covers [{ key, bytes, usedAt, old }], limit in bytes. Result: keys to remove, possibly none.
 * Over the limit it removes replaced covers first, then the longest unused, until 90% is left, so it does not run on every cover.
 */
export function coversToRemove(covers, limit) {
  let total = covers.reduce((sum, c) => sum + c.bytes, 0);
  if (total <= limit) return [];
  const order = [...covers].sort((a, b) => Number(Boolean(b.old)) - Number(Boolean(a.old)) || a.usedAt - b.usedAt);
  const out = [];
  for (const c of order) {
    if (total <= limit * 0.9) break;
    out.push(c.key);
    total -= c.bytes;
  }
  return out;
}

const RETRY_DELAYS = [2_000, 8_000, 30_000];
const RETRY_STAGGER = 250;
const MAX_COVER_RETRIES_AT_ONCE = 4;

/** Identifies a missing or removed cover when the loader can read the HTTP status. */
export function coverIsGone(status) {
  return status === 404 || status === 410;
}

/** Tracks retries by cover address for this session, with injected timers and a way to find mounted covers. */
export function createCoverRetries({ clock, schedule, cancel, ready, mounted, retry }) {
  const entries = new Map();
  let timer;
  let active = 0;
  let nextStart = 0;

  /** Reconsiders queued work, scheduling the earliest eligible cover after the stagger and its own backoff. */
  function wake() {
    if (timer !== undefined) cancel(timer);
    timer = undefined;
    if (active >= MAX_COVER_RETRIES_AT_ONCE || !ready()) return;
    let next;
    let urls;
    for (const entry of entries.values()) {
      if (!entry.failed || entry.permanent || entry.running || entry.tries >= RETRY_DELAYS.length) continue;
      urls ??= mounted();
      if (urls.has(entry.url) && (!next || entry.due < next.due)) next = entry;
    }
    if (next) timer = schedule(() => run(next), Math.max(0, nextStart - clock(), next.due - clock()));
  }

  /** Starts one still-mounted cover and keeps its slot until the loader reports success, failure, or a terminal result. */
  async function run(entry) {
    timer = undefined;
    if (!ready() || !mounted().has(entry.url)) { wake(); return; }
    entry.running = true;
    entry.tries += 1;
    active += 1;
    nextStart = clock() + RETRY_STAGGER;
    wake();
    let result;
    try { result = await retry(entry.url); } catch { /* keep the fallback when loading fails */ }
    entry.failed = result !== 'loaded';
    entry.permanent ||= result === 'permanent';
    entry.due = clock() + (RETRY_DELAYS[entry.tries] ?? 0);
    entry.running = false;
    active -= 1;
    wake();
  }

  /** Gives every failed cover that is not gone for good a fresh set of tries, due now. */
  function retryNow() {
    const now = clock();
    for (const entry of entries.values()) {
      if (!entry.failed || entry.permanent || entry.running) continue;
      entry.tries = 0;
      entry.due = now;
    }
    wake();
  }

  /** Records a failed address once per failure, so rerenders and repeated error events cannot reset its delay. */
  function fail(url, permanent = false) {
    let entry = entries.get(url);
    if (!entry) {
      entry = { url, failed: false, tries: 0, due: 0, running: false, permanent: false };
      entries.set(url, entry);
    }
    if (!entry.failed) entry.due = clock() + (RETRY_DELAYS[entry.tries] ?? 0);
    entry.failed = true;
    entry.permanent ||= permanent;
    wake();
  }

  /** Tells renderers and background warming to leave a failed address to the retry queue. */
  function failed(url) {
    return entries.get(url)?.failed === true;
  }

  return { fail, failed, wake, retryNow };
}
