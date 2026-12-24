// The one fixed list of what anonymous usage sharing may ever send, and the pure rules around it.
// The phone builds a batch from this list and the server checks every batch against the same list, so the two
// cannot drift apart. Nothing here touches the network, storage or the page.

export const SHARE_VERSION = 1;
export const MAX_BATCH_BYTES = 16_000;
export const MAX_COUNT = 10_000_000;
export const MAX_MS = 600_000;
export const RATE_WINDOW_MS = 20 * 3600_000;
export const MAX_BATCHES_PER_DAY = 5;
export const KEEP_DELTAS_DAYS = 14;
export const KEEP_DAILY_DAYS = 400;
export const KEEP_PENDING_DAYS = 30;

/** Screens a tap or a visit may be filed under. */
export const SHARE_SCREENS = [
  'library', 'updates', 'notify', 'foryou', 'search', 'account', 'trash', 'stats',
  'settings', 'appearance', 'barvibration', 'notifications', 'sites', 'suggestions', 'coverstorage',
  'background', 'backup', 'privacy', 'firstrun',
];
/** Buttons whose taps may be counted. Anything tied to the private shelf, the PIN or what was typed is left out on purpose. */
export const SHARE_ACTS = [
  'add', 'addRec', 'addSite', 'back', 'browserChapters', 'checkNow', 'choosePhoto', 'clearFilter', 'covers',
  'dislike', 'download', 'edit', 'fill', 'filter', 'forum', 'goto', 'later', 'manual', 'news', 'open',
  'plus', 'profileGenre', 'profilePhoto', 'profileStats', 'quiet', 'recMode', 'recUndo', 'remove',
  'restore', 'resume', 'searchClear', 'searchClose', 'searchOpen', 'set', 'sources', 'status', 'syncNow',
  'tab', 'theme', 'usageToggle', 'verifyChapters',
];
/** Error kinds, picked by the error's type name only. Messages and stacks are never read. */
export const ERROR_CODES = ['js_error', 'promise_rejected', 'storage_full', 'network_failed'];
/** Yes/no facts about the setup. Nothing about the private shelf, the PIN or locked series, not even yes or no. */
export const FLAG_KEYS = ['dark', 'vibration', 'checker'];
export const SCREEN_BUCKETS = ['small', 'medium', 'large'];
export const LIBRARY_BUCKETS = ['0-9', '10-49', '50-199', '200+'];
export const OS_NAMES = ['android', 'ios', 'web'];

const SCREEN_SET = new Set(SHARE_SCREENS);
const ACT_SET = new Set(SHARE_ACTS);
const ERROR_SET = new Set(ERROR_CODES);
const FLAG_SET = new Set(FLAG_KEYS);
const TAP_KEY = new Set(SHARE_SCREENS.flatMap((s) => SHARE_ACTS.map((a) => `${s}:${a}`)));
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const DAY = /^\d{4}-\d{2}-\d{2}$/;
const VERSION = /^(web|\d{1,3}\.\d{1,3}\.\d{1,3})$/;
const LOCALE = /^[a-z]{2,3}$/;
const TOP = new Set(['v', 'day', 'appVersion', 'os', 'osMajor', 'locale', 'screenBucket', 'libraryBucket',
  'taps', 'visits', 'grid', 'feel', 'errors', 'flags']);
const FEEL_KEYS = new Set(['n', 'p50', 'p95', 'jank']);

/** True for a whole number from 0 up to the cap. */
const whole = (n, max = MAX_COUNT) => Number.isInteger(n) && n >= 0 && n <= max;
/** True for a plain object. */
const plain = (value) => Boolean(value) && typeof value === 'object' && !Array.isArray(value);

/** True when the text is a random version-4 UUID, the only shape an install id may have. */
export function validInstallId(id) { return typeof id === 'string' && UUID.test(id); }

/** The UTC calendar day of a time, like 2026-12-17. */
export function dayOf(ms) { return new Date(ms).toISOString().slice(0, 10); }

/** Whole days between two day texts. */
export function daysBetween(a, b) { return Math.round((Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / 86_400_000); }

/** The library size as a coarse bucket, never the number. */
export function libraryBucket(count) {
  const n = Number.isFinite(count) ? count : 0;
  if (n < 10) return '0-9';
  if (n < 50) return '10-49';
  if (n < 200) return '50-199';
  return '200+';
}

/** The window width as a coarse bucket. */
export function screenBucket(width) {
  if (!(width >= 480)) return 'small';
  return width < 768 ? 'medium' : 'large';
}

/** Maps a browser error to a fixed code by its type name only. The message and stack are never looked at. */
export function errorCode(kind, name) {
  if (name === 'QuotaExceededError') return 'storage_full';
  if (name === 'NetworkError' || name === 'AbortError') return 'network_failed';
  return kind === 'rejection' ? 'promise_rejected' : 'js_error';
}

/** The p-th percentile (0-100) of whole numbers, as a whole number. 0 for no samples. */
export function percentile(samples, p) {
  const list = samples.filter((n) => Number.isFinite(n)).sort((a, b) => a - b);
  if (!list.length) return 0;
  return Math.round(list[Math.min(list.length - 1, Math.max(0, Math.ceil(p / 100 * list.length) - 1))]);
}

/** Folds the 24 local hours of each weekday into the six four-hour blocks that may leave the phone. */
export function blocksOf(grid) {
  return Array.from({ length: 7 }, (_, d) => Array.from({ length: 6 }, (_, b) => {
    let sum = 0;
    for (let h = b * 4; h < b * 4 + 4; h++) sum += Number(grid?.[d]?.[h]) || 0;
    return Math.min(sum, MAX_COUNT);
  }));
}

/** What was counted since the last upload. A counter below its baseline means it was cleared, so its whole value counts. */
export function deltaMap(current, base) {
  const out = {};
  for (const [key, now] of Object.entries(current || {})) {
    const before = Number(base?.[key]) || 0;
    const diff = now >= before ? now - before : now;
    if (diff > 0) out[key] = diff;
  }
  return out;
}

/** The same as deltaMap for the 7x24 grid; the result is the 7x24 difference. */
export function deltaGrid(current, base) {
  return Array.from({ length: 7 }, (_, d) => Array.from({ length: 24 }, (_, h) => {
    const now = Number(current?.[d]?.[h]) || 0;
    const before = Number(base?.[d]?.[h]) || 0;
    return now >= before ? now - before : now;
  }));
}

/** Why a batch is refused, or '' when it is fine. Checks every key against the fixed lists and every value's type and size. */
export function batchProblem(batch) {
  if (!plain(batch)) return 'shape';
  for (const key of Object.keys(batch)) if (!TOP.has(key)) return `key:${key}`;
  if (batch.v !== SHARE_VERSION) return 'version';
  if (typeof batch.day !== 'string' || !DAY.test(batch.day)) return 'day';
  if (typeof batch.appVersion !== 'string' || !VERSION.test(batch.appVersion)) return 'appVersion';
  if (batch.os !== undefined && !OS_NAMES.includes(batch.os)) return 'os';
  if (batch.osMajor !== undefined && !whole(batch.osMajor, 99)) return 'osMajor';
  if (batch.locale !== undefined && !(typeof batch.locale === 'string' && LOCALE.test(batch.locale))) return 'locale';
  if (batch.screenBucket !== undefined && !SCREEN_BUCKETS.includes(batch.screenBucket)) return 'screenBucket';
  if (batch.libraryBucket !== undefined && !LIBRARY_BUCKETS.includes(batch.libraryBucket)) return 'libraryBucket';
  const counts = (map, allowed) => {
    if (map === undefined) return '';
    if (!plain(map)) return 'shape';
    for (const [key, n] of Object.entries(map)) {
      if (!allowed.has(key)) return `key:${key}`;
      if (!whole(n)) return `count:${key}`;
    }
    return '';
  };
  const bad = counts(batch.taps, TAP_KEY) || counts(batch.visits, SCREEN_SET) || counts(batch.errors, ERROR_SET);
  if (bad) return bad;
  if (batch.grid !== undefined) {
    if (!Array.isArray(batch.grid) || batch.grid.length !== 7) return 'grid';
    for (const row of batch.grid) if (!Array.isArray(row) || row.length !== 6 || !row.every((n) => whole(n))) return 'grid';
  }
  if (batch.feel !== undefined) {
    if (!plain(batch.feel)) return 'feel';
    for (const [screen, row] of Object.entries(batch.feel)) {
      if (!SCREEN_SET.has(screen) || !plain(row)) return `key:${screen}`;
      for (const [k, n] of Object.entries(row)) if (!FEEL_KEYS.has(k) || !whole(n, k === 'n' || k === 'jank' ? MAX_COUNT : MAX_MS)) return `feel:${k}`;
      if (!['n', 'p50', 'p95', 'jank'].every((k) => k in row) || row.n < 1) return 'feel';
    }
  }
  if (batch.flags !== undefined) {
    if (!plain(batch.flags)) return 'flags';
    for (const [k, on] of Object.entries(batch.flags)) if (!FLAG_SET.has(k) || typeof on !== 'boolean') return `key:${k}`;
  }
  if (JSON.stringify(batch).length > MAX_BATCH_BYTES) return 'size';
  return '';
}

/** Decides whether an install may send now. `row` is its stored record or null. Returns '' to accept. */
export function rateProblem(row, nowMs) {
  if (!row) return '';
  if (nowMs - row.lastAt < RATE_WINDOW_MS) return 'rate';
  if (row.dayKey === dayOf(nowMs) && row.dayCount >= MAX_BATCHES_PER_DAY) return 'rate';
  return '';
}

/** Every counted fact of a batch as `key -> count`, ready to be added into (or taken out of) the daily totals. */
export function dailyEntries(batch) {
  const out = {};
  const add = (key, n) => { if (n > 0) out[key] = (out[key] || 0) + n; };
  for (const [k, n] of Object.entries(batch.taps || {})) add(`tap:${k}`, n);
  for (const [k, n] of Object.entries(batch.visits || {})) add(`visit:${k}`, n);
  for (const [k, n] of Object.entries(batch.errors || {})) add(`err:${k}`, n);
  (batch.grid || []).forEach((row, d) => row.forEach((n, b) => add(`grid:${d}:${b}`, n)));
  for (const [k, on] of Object.entries(batch.flags || {})) if (on) add(`flag:${k}`, 1);
  if (batch.libraryBucket) add(`lib:${batch.libraryBucket}`, 1);
  if (batch.screenBucket) add(`width:${batch.screenBucket}`, 1);
  if (batch.os) add(`os:${batch.os}${batch.osMajor ? `:${batch.osMajor}` : ''}`, 1);
  if (batch.locale) add(`lang:${batch.locale}`, 1);
  add('batch', 1);
  return out;
}

/** Adds two feel summaries for one screen: counts and jank add up, the median is averaged by count, the slow end keeps the worse one. */
export function mergeFeel(a, b) {
  const n = a.n + b.n;
  return { n, p50: Math.round((a.p50 * a.n + b.p50 * b.n) / n), p95: Math.max(a.p95, b.p95), jank: a.jank + b.jank };
}

/** Takes one batch's feel summary back out of a merged one. The slow end cannot be un-merged and stays. Null when nothing is left. */
export function unmergeFeel(total, b) {
  const n = total.n - b.n;
  if (n <= 0) return null;
  return { n, p50: Math.max(0, Math.round((total.p50 * total.n - b.p50 * b.n) / n)), p95: total.p95, jank: Math.max(0, total.jank - b.jank) };
}
