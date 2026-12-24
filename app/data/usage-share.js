// Opt-in, anonymous usage sharing (dev builds only, behind core/flags.js). Builds one small batch a day from the local
// tap counters plus a few speed numbers and sends it, but only while the person has said yes. Everything sent comes from
// the fixed lists in core/usage-rules.js. No titles, links, text, account or exact sizes ever go into a batch.
// With the flag off or consent not "yes", no batch is built, nothing is recorded and no request is made.

import { flags } from '../core/flags.js';
import {
  KEEP_PENDING_DAYS, RATE_WINDOW_MS, SHARE_ACTS, SHARE_SCREENS, SHARE_VERSION, FLAG_KEYS, batchProblem, blocksOf, dayOf, deltaGrid,
  deltaMap, errorCode, libraryBucket, percentile, screenBucket,
} from '../core/usage-rules.js';
import { usage as defaultRecorder } from './usage.js';

const KEY = 'ui:usageShare:v1';
const SCREENS = new Set(SHARE_SCREENS);
const ACTS = new Set(SHARE_ACTS);
const MAX_SAMPLES = 60;
const SAVE_MS = 3000;
const TIMEOUT_MS = 20_000;

/** A random version-4 UUID from the platform's secure generator. */
function uuid(cryptoImpl = globalThis.crypto) {
  if (typeof cryptoImpl?.randomUUID === 'function') return cryptoImpl.randomUUID();
  const b = cryptoImpl.getRandomValues(new Uint8Array(16));
  b[6] = (b[6] & 0x0f) | 0x40;
  b[8] = (b[8] & 0x3f) | 0x80;
  const h = [...b].map((x) => x.toString(16).padStart(2, '0')).join('');
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
}

/** A fresh saved state: no choice made yet and nothing kept. */
function fresh() {
  return { v: 1, consent: null, installId: '', since: 0, lastSentDay: '', lastSentAt: 0, asked: 0, base: null, pending: { feel: {}, errors: {} } };
}

/** Rebuilds saved text into a trusted state. Anything odd falls back to "not asked yet" with nothing kept. */
function sanitize(raw) {
  const out = fresh();
  if (!raw || typeof raw !== 'object' || raw.v !== 1) return out;
  if (raw.consent === 'yes' || raw.consent === 'no') out.consent = raw.consent;
  if (out.consent === 'yes' && typeof raw.installId === 'string' && /^[0-9a-f-]{36}$/.test(raw.installId)) out.installId = raw.installId;
  if (out.consent === 'yes' && !out.installId) out.consent = null;
  for (const k of ['since', 'lastSentAt', 'asked']) if (Number.isFinite(raw[k]) && raw[k] >= 0) out[k] = raw[k];
  if (typeof raw.lastSentDay === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(raw.lastSentDay)) out.lastSentDay = raw.lastSentDay;
  if (out.consent === 'yes' && raw.base && typeof raw.base === 'object') out.base = { acts: raw.base.acts || {}, screens: raw.base.screens || {}, grid: raw.base.grid || null };
  if (out.consent === 'yes' && raw.pending && typeof raw.pending === 'object') {
    for (const [screen, row] of Object.entries(raw.pending.feel || {})) {
      if (!SCREENS.has(screen) || !row) continue;
      const t = (Array.isArray(row.t) ? row.t : []).filter((n) => Number.isFinite(n) && n >= 0 && n < 600_000).slice(-MAX_SAMPLES);
      out.pending.feel[screen] = { t, jank: Number.isInteger(row.jank) && row.jank > 0 ? row.jank : 0 };
    }
    for (const [code, n] of Object.entries(raw.pending.errors || {})) if (Number.isInteger(n) && n > 0) out.pending.errors[code] = n;
  }
  return out;
}

/** Creates the sharing module. Every outside thing is injectable so tests can watch the network and the clock. */
export function createUsageShare({
  storage, recorder = defaultRecorder, enabled = () => flags.usageSharing, fetchFn = (...a) => globalThis.fetch?.(...a),
  url = '', now = () => Date.now(), crypto: cryptoImpl, context = () => ({}), setTimer = setTimeout, clearTimer = clearTimeout,
} = {}) {
  let state = null;
  let timer = null;
  let stopFeel = null;

  /** localStorage at call time; a blocked one is skipped. */
  const store = () => { try { return storage ?? globalThis.localStorage ?? null; } catch { return null; } };
  /** Reads the saved state once. Does nothing at all while the feature is off. */
  function load() {
    if (state) return state;
    let raw = null;
    try { raw = JSON.parse(store()?.getItem(KEY)); } catch { /* A broken value starts fresh. */ }
    state = sanitize(raw);
    return state;
  }
  /** Saves the state. A full store keeps it in memory only. */
  function save() {
    if (timer !== null) { clearTimer(timer); timer = null; }
    if (state) try { store()?.setItem(KEY, JSON.stringify(state)); } catch { /* Storage unavailable. */ }
  }
  /** Saves soon, so a burst of speed numbers is one write. */
  function saveSoon() { if (timer === null) timer = setTimer(save, SAVE_MS); }
  /** True while the feature is on and the person said yes. */
  const sharing = () => Boolean(enabled()) && load().consent === 'yes';
  /** The counters that may be shared, cut down to the fixed lists. */
  function counters() {
    const snap = recorder.snapshot();
    return {
      acts: Object.fromEntries(Object.entries(snap.acts || {}).filter(([k]) => { const [s, a] = k.split(':'); return SCREENS.has(s) && ACTS.has(a); })),
      screens: Object.fromEntries(Object.entries(snap.screens || {}).filter(([k]) => SCREENS.has(k))),
      grid: snap.grid,
    };
  }
  /** Starts a new install: a new random id and the current counters as the starting line. */
  function begin() {
    state.installId = uuid(cryptoImpl);
    state.since = now();
    state.base = counters();
    state.pending = { feel: {}, errors: {} };
  }
  /** Forgets every shared-data detail kept on the phone. */
  function forget() {
    state.installId = '';
    state.since = 0;
    state.lastSentAt = 0;
    state.lastSentDay = '';
    state.base = null;
    state.pending = { feel: {}, errors: {} };
  }
  /** Posts to one server function, with no sign-in and nothing but the arguments. Throws on any failure. */
  async function post(path, args) {
    if (!/^https:\/\/[^/]+$/.test(url)) throw new Error('No server.');
    const controller = new AbortController();
    const stop = setTimer(() => controller.abort(), TIMEOUT_MS);
    try {
      const response = await fetchFn(`${url}/api/mutation`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ path, args, format: 'json' }),
        credentials: 'omit', cache: 'no-store', referrerPolicy: 'no-referrer', redirect: 'error', signal: controller.signal,
      });
      const reply = await response.json();
      if (reply?.status !== 'success') throw new Error('The server refused.');
      return reply.value;
    } finally { clearTimer(stop); }
  }

  const api = {
    /** True when the build has the feature at all. */
    enabled: () => Boolean(enabled()),
    /** The saved choice: 'yes', 'no' or null. Always null while the feature is off. */
    consent: () => (enabled() ? load().consent : null),
    /** True when the one-time sheet should be shown now. */
    needsAsk: () => Boolean(enabled()) && load().consent === null,
    /** Records a yes or no. Yes makes the random id; no removes it and everything kept for sending. */
    setConsent(value) {
      if (!enabled()) throw new Error('Usage sharing is off in this build.');
      load();
      if (value === 'yes') { if (state.consent !== 'yes') begin(); state.consent = 'yes'; state.asked = 0; } else if (value === 'no') { state.consent = 'no'; forget(); } else throw new Error('Choose yes or no.');
      save();
      api.refresh();
    },
    /** The sheet was closed without a choice. The second time counts as no. */
    dismissed() {
      if (!enabled()) return;
      load();
      if (state.consent !== null) return;
      state.asked += 1;
      if (state.asked >= 2) { state.consent = 'no'; forget(); }
      save();
    },
    /** Makes a brand new anonymous id (the old one is no longer used); the counters start again from now. */
    resetId() {
      if (!sharing()) return;
      begin();
      state.lastSentAt = 0;
      save();
    },
    /** The id of this install for "Delete my shared data" calls. Empty when there is none. */
    installId: () => (sharing() ? state.installId : ''),
    /** Adds one screen-speed sample in milliseconds. */
    addFeel(screen, ms) {
      if (!sharing() || !SCREENS.has(screen) || !Number.isFinite(ms) || ms < 0 || ms >= 600_000) return;
      const row = state.pending.feel[screen] || (state.pending.feel[screen] = { t: [], jank: 0 });
      row.t.push(Math.round(ms));
      if (row.t.length > MAX_SAMPLES) row.t.shift();
      saveSoon();
    },
    /** Counts one dropped-frame event on a screen. */
    addJank(screen) {
      if (!sharing() || !SCREENS.has(screen)) return;
      const row = state.pending.feel[screen] || (state.pending.feel[screen] = { t: [], jank: 0 });
      row.jank = Math.min(row.jank + 1, 1e6);
      saveSoon();
    },
    /** Counts one error by its fixed code. Nothing else about it is kept. */
    addError(code) {
      if (!sharing() || !['js_error', 'promise_rejected', 'storage_full', 'network_failed'].includes(code)) return;
      state.pending.errors[code] = Math.min((state.pending.errors[code] || 0) + 1, 1e6);
      saveSoon();
    },
    /** Builds the batch that would be sent next, or null when sharing is off. The preview and the upload both use this. */
    buildBatch() {
      if (!sharing()) return null;
      const t = now();
      if (state.since && t - state.since > KEEP_PENDING_DAYS * 86_400_000) { state.base = counters(); state.pending = { feel: {}, errors: {} }; state.since = t; save(); }
      const cur = counters();
      const base = state.base || { acts: {}, screens: {}, grid: null };
      const info = context() || {};
      const feel = {};
      for (const [screen, row] of Object.entries(state.pending.feel)) {
        if (!row.t.length) continue;
        feel[screen] = { n: row.t.length, p50: percentile(row.t, 50), p95: percentile(row.t, 95), jank: row.jank };
      }
      const batch = {
        v: SHARE_VERSION, day: dayOf(t), appVersion: /^\d{1,3}\.\d{1,3}\.\d{1,3}$/.test(info.appVersion || '') ? info.appVersion : 'web',
        os: info.os === 'android' || info.os === 'ios' ? info.os : 'web',
        ...(Number.isInteger(info.osMajor) && info.osMajor >= 0 && info.osMajor < 100 ? { osMajor: info.osMajor } : {}),
        ...(/^[a-z]{2,3}$/.test(info.locale || '') ? { locale: info.locale } : {}),
        screenBucket: screenBucket(info.width), libraryBucket: libraryBucket(info.libraryCount),
        taps: deltaMap(cur.acts, base.acts), visits: deltaMap(cur.screens, base.screens), grid: blocksOf(deltaGrid(cur.grid, base.grid)),
        feel, errors: { ...state.pending.errors },
        flags: Object.fromEntries(FLAG_KEYS.filter((k) => typeof info.flags?.[k] === 'boolean').map((k) => [k, info.flags[k]])),
      };
      return batch;
    },
    /** True when the batch holds anything worth sending. */
    hasData: (batch) => Boolean(batch) && (Object.keys(batch.taps).length + Object.keys(batch.visits).length + Object.keys(batch.feel).length + Object.keys(batch.errors).length) > 0,
    /** True when a daily upload is due: sharing on and at least 20 hours since the last good one. */
    due: () => sharing() && now() - state.lastSentAt >= RATE_WINDOW_MS,
    /** Sends the next batch. Throws unless the feature is on and the answer is yes, checked right now. */
    async upload() {
      if (!enabled() || load().consent !== 'yes') throw new Error('Sharing is not turned on.');
      const batch = api.buildBatch();
      if (!api.hasData(batch)) return { status: 'empty' };
      const problem = batchProblem(batch);
      if (problem) throw new Error('The summary is not valid.');
      const sentCounters = counters();
      const result = await post('usage:ingest', { installId: state.installId, batch });
      // The server asked us to wait, or refused the shape: either way do not resend the same thing at once.
      if (result?.status === 'accepted' || result?.status === 'rejected') {
        state.base = sentCounters;
        state.pending = { feel: {}, errors: {} };
        state.since = now();
      }
      state.lastSentAt = now();
      if (result?.status === 'accepted') state.lastSentDay = batch.day;
      save();
      return { status: result?.status || 'failed' };
    },
    /** Sends a batch if one is due. A failure keeps everything for the next launch and never throws. */
    async maybeUpload() {
      if (!api.due()) return { status: 'skipped' };
      try { return await api.upload(); } catch { return { status: 'failed' }; }
    },
    /** Asks the server to delete this install's data (the last 14 days of batches). Throws if it cannot. */
    async deleteRemote(id = api.installId()) {
      if (!enabled() || !id) return { removed: 0 };
      return post('usage:deleteMine', { installId: id });
    },
    /** Deletes the shared data on the server, then starts a fresh anonymous id. */
    async deleteMine() {
      if (!sharing()) return { removed: 0 };
      const out = await api.deleteRemote();
      api.resetId();
      return out;
    },
    /** Best-effort delete for the old id, then forget it (used by "Turn off and delete" and "Reset anonymous ID"). */
    async tryDeleteRemote() { try { await api.deleteRemote(); return true; } catch { return false; } },
    /** Starts or stops the speed and error collectors to match the feature flag and the choice. */
    refresh() {
      if (sharing()) { if (!stopFeel && api.collect) stopFeel = api.collect(); } else { stopFeel?.(); stopFeel = null; }
    },
    /** Set by wireUsageShare: starts the page collectors and returns their stop function. */
    collect: null,
    save,
  };
  return api;
}

/** Installs the speed and error collectors on the page. Returns a stop function. Called only while sharing is on. */
export function startCollectors({ share, doc = document, win = globalThis, onRender, getScreen, perf = globalThis.performance, raf = globalThis.requestAnimationFrame }) {
  let lastTap = 0;
  const tap = () => { lastTap = perf.now(); };
  const failed = (event) => share.addError(errorCode('error', event?.error?.name));
  const rejected = (event) => share.addError(errorCode('rejection', event?.reason?.name));
  doc.addEventListener('click', tap, true);
  win.addEventListener?.('error', failed);
  win.addEventListener?.('unhandledrejection', rejected);
  let observer = null;
  try {
    observer = new win.PerformanceObserver((list) => { for (const _ of list.getEntries()) share.addJank(getScreen()); });
    observer.observe({ entryTypes: ['longtask'] });
  } catch { observer = null; }
  const off = onRender?.((screen) => {
    const started = lastTap;
    lastTap = 0;
    if (!started || perf.now() - started > 1500 || typeof raf !== 'function') return;
    raf(() => raf(() => share.addFeel(screen, perf.now() - started)));
  });
  return () => {
    doc.removeEventListener('click', tap, true);
    win.removeEventListener?.('error', failed);
    win.removeEventListener?.('unhandledrejection', rejected);
    observer?.disconnect?.();
    if (typeof off === 'function') off();
  };
}

/** Turns the pieces on at app start: the collectors when sharing is on, and one daily upload check. Does nothing when off. */
export function wireUsageShare({ share, doc = document, win = globalThis, onRender, getScreen }) {
  if (!share.enabled()) return () => {};
  share.collect = () => startCollectors({ share, doc, win, onRender, getScreen });
  share.refresh();
  const check = () => { if (doc.visibilityState !== 'hidden') share.maybeUpload(); };
  doc.addEventListener('visibilitychange', check);
  const leave = () => share.save();
  win.addEventListener?.('pagehide', leave);
  check();
  return () => { doc.removeEventListener('visibilitychange', check); win.removeEventListener?.('pagehide', leave); share.refresh(); };
}

/** Plain-language lines for the preview screen, built from the batch itself so nothing shown differs from what is sent. */
export function describeBatch(batch) {
  if (!batch) return [];
  const list = (map, fmt = (k, n) => `${k} ${n}`) => Object.entries(map || {}).map(([k, n]) => fmt(k, n)).join(', ') || 'none';
  return [
    ['Day', batch.day], ['App version', batch.appVersion], ['Device', `${batch.os}${batch.osMajor ? ` ${batch.osMajor}` : ''}, language ${batch.locale || 'unknown'}, screen ${batch.screenBucket}`],
    ['Library size', batch.libraryBucket], ['Button taps', list(batch.taps)], ['Screen visits', list(batch.visits)],
    ['Busy times (taps by weekday and four-hour block)', batch.grid.map((row, d) => `${d}: ${row.join('/')}`).join('  ')],
    ['Screen speed', list(batch.feel, (k, r) => `${k} median ${r.p50} ms, slow ${r.p95} ms, ${r.jank} hitches over ${r.n} opens`)],
    ['Errors by kind', list(batch.errors)], ['Settings, yes or no', list(batch.flags, (k, on) => `${k} ${on ? 'yes' : 'no'}`)],
  ];
}
