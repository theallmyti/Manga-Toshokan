// Local-only tap counters behind "What I use most". Wired once from start.js; read by screens/profile-usage.js.
// Stores only numbers (screen id, action name, weekday x hour) in localStorage. Never sends anything anywhere,
// never keeps titles, ids, links, text or account data. No network, no Convex.

const KEY = 'ui:usage:v1';
const ON_KEY = 'ui:usage:on:v1';
const NAME = /^[a-z][a-zA-Z0-9_-]{0,39}$/;
const MAX_KEY = 40;
const MAX_ACTS = 200;
const MAX_SCREENS = 40;
const MAX_COUNT = 1e9;
const FLUSH_MS = 2000;

/** A fresh, empty counter set. */
function empty(now) {
  return { v: 1, since: now, screens: {}, acts: {}, grid: Array.from({ length: 7 }, () => Array(24).fill(0)) };
}

/** True for a safe whole-number count. */
function isCount(n) { return Number.isInteger(n) && n > 0 && n <= MAX_COUNT; }

/** Keeps at most `cap` entries with valid keys and counts, dropping the lowest counts first. */
function cleanMap(map, cap) {
  const rows = Object.entries(map && typeof map === 'object' ? map : {})
    .filter(([key, n]) => key.length <= MAX_KEY && /^[a-zA-Z][a-zA-Z0-9_:-]*$/.test(key) && isCount(n));
  rows.sort((a, b) => b[1] - a[1]);
  return Object.fromEntries(rows.slice(0, cap));
}

/** Rebuilds saved text into a trusted shape; anything odd resets that part to zero. */
function sanitize(raw, now) {
  const out = empty(now);
  if (!raw || typeof raw !== 'object' || raw.v !== 1) return out;
  if (Number.isFinite(raw.since) && raw.since > 0) out.since = raw.since;
  out.screens = cleanMap(raw.screens, MAX_SCREENS);
  out.acts = cleanMap(raw.acts, MAX_ACTS);
  if (Array.isArray(raw.grid) && raw.grid.length === 7) {
    out.grid = raw.grid.map((row) => (Array.isArray(row) && row.length === 24
      ? row.map((n) => (Number.isInteger(n) && n >= 0 && n <= MAX_COUNT ? n : 0)) : Array(24).fill(0)));
  }
  return out;
}

/** Adds one to a counter, evicting the lowest-count key (oldest first on ties) when a new key would pass the cap. */
function bump(map, key, cap) {
  if (!(key in map) && Object.keys(map).length >= cap) {
    let low = null;
    for (const k of Object.keys(map)) if (low === null || map[k] < map[low]) low = k;
    delete map[low];
  }
  map[key] = Math.min((map[key] || 0) + 1, MAX_COUNT);
}

/** Creates a recorder. Options exist for tests: storage, clock and timers. Storage failures never throw. */
export function createUsage({ storage, now = () => Date.now(), setTimer = setTimeout, clearTimer = clearTimeout } = {}) {
  let data = null;
  let enabled = true;
  let timer = null;
  let dirty = false;

  /** Finds localStorage at call time so a blocked or missing one is simply skipped. */
  function store() {
    try { return storage ?? globalThis.localStorage ?? null; } catch { return null; }
  }

  /** Reads the saved counters and on/off switch once. A missing or broken value starts empty. */
  function load() {
    if (data) return;
    let raw = null;
    try { raw = JSON.parse(store()?.getItem(KEY)); } catch { /* Unreadable data starts fresh. */ }
    data = sanitize(raw, now());
    try { enabled = store()?.getItem(ON_KEY) !== '0'; } catch { enabled = true; }
  }

  /** Writes the counters now. A full or blocked store keeps counting in memory only. */
  function flush() {
    if (timer !== null) { clearTimer(timer); timer = null; }
    if (!dirty || !data) return;
    dirty = false;
    try { store()?.setItem(KEY, JSON.stringify(data)); } catch { /* Storage unavailable. */ }
  }

  return {
    /** Reads saved counters ahead of the first tap so tapping does no storage work. */
    load,
    /** True when counting is on. */
    isEnabled() { load(); return enabled; },
    /** Turns counting on or off and remembers the choice. Existing counts stay until cleared. */
    setEnabled(on) {
      load();
      enabled = Boolean(on);
      try { store()?.setItem(ON_KEY, enabled ? '1' : '0'); } catch { /* Choice lasts until the app closes. */ }
    },
    /** Counts one tap: screen and action (both optional names) plus the weekday and hour in local time. */
    record(screen, act) {
      load();
      if (!enabled) return;
      const at = new Date(now());
      data.grid[at.getDay()][at.getHours()] += 1;
      const screenOk = typeof screen === 'string' && NAME.test(screen);
      if (screenOk) bump(data.screens, screen, MAX_SCREENS);
      const key = `${screen}:${act}`;
      if (screenOk && typeof act === 'string' && NAME.test(act) && key.length <= MAX_KEY) bump(data.acts, key, MAX_ACTS);
      dirty = true;
      if (timer === null) timer = setTimer(flush, FLUSH_MS);
    },
    /** A copy of the counters for display. */
    snapshot() { load(); return JSON.parse(JSON.stringify(data)); },
    /** Forgets every counter, on the device too. The on/off choice is kept. */
    clear() {
      load();
      if (timer !== null) { clearTimer(timer); timer = null; }
      data = empty(now());
      dirty = false;
      try { store()?.removeItem(KEY); } catch { /* Nothing more to remove. */ }
    },
    flush,
  };
}

/** The app's one recorder. */
export const usage = createUsage();

/** Installs the capture-phase click counter and the save-on-leave hooks. Returns a function that removes them. */
export function wireUsage({ doc = document, win = globalThis, getScreen, recorder = usage }) {
  recorder.load();
  /** Counts a click. Only memory is touched here. */
  const click = (event) => {
    const control = event.target?.closest?.('[data-act]');
    recorder.record(getScreen(), control?.dataset?.act);
  };
  /** Saves when the page goes to the background. */
  const hide = () => { if (doc.visibilityState === 'hidden') recorder.flush(); };
  const leave = () => recorder.flush();
  doc.addEventListener('click', click, true);
  doc.addEventListener('visibilitychange', hide);
  win.addEventListener?.('pagehide', leave);
  return () => {
    doc.removeEventListener('click', click, true);
    doc.removeEventListener('visibilitychange', hide);
    win.removeEventListener?.('pagehide', leave);
  };
}
