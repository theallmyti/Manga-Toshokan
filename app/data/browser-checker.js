// Runs public chapter checks while the app is visible and saves them through the library store.

import { parsePublicHttpsUrl } from '../core/addresses.js';
import { BROWSER_LOAD_GAP_MS, BROWSER_RUN_LIMIT, browserQueue, browserTarget, nextBrowserCheck } from '../core/browser-queue.js';
import { checkState } from '../core/chapters.js';
import { checkInBrowser, openVerification } from '../platform/browser.js';

export const BROWSER_AUTO_INTERVAL_MS = 30 * 60_000;
const ENABLED_KEY = 'ui:browserCheckerEnabled:v1';
const LAST_AUTO_KEY = 'ui:browserCheckerLastAuto:v1';

/** Resolves after a delay without blocking taps or app lifecycle events. */
function delay(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/** Finds the first still-public series with a saved verification request. */
function firstBlocked(entries) {
  const blocked = entries.filter((entry) => !entry.private && entry.checkReason === 'bot_check');
  blocked.sort((a, b) => (a.lastAttemptAt ?? 0) - (b.lastAttemptAt ?? 0));
  for (const entry of blocked) {
    const target = browserTarget(entry);
    if (target) return target;
  }
  return null;
}

/** Turns a browser response into a store patch while retaining all other sites and the saved reading link. */
function resultPatch(entry, target, result, at) {
  const chapters = result.chapters ?? [];
  const rateLimited = result.reason === 'rate_limited';
  const blocked = result.blocked || result.reason === 'bot_check';
  if (!rateLimited && !blocked && chapters.length) {
    const chapter = Math.max(...chapters.map((item) => item.chapter));
    const sources = [...(entry.sources ?? [])];
    const index = sources.findIndex((source) => parsePublicHttpsUrl(source.url) === target.url);
    const source = sources[index];
    sources.splice(index < 0 ? sources.length : index, source ? 1 : 0, {
      site: target.site, url: source?.url ?? target.url, chapter, checkedAt: at,
    });
    return { sources, check: '', checkReason: '', lastAttemptAt: at };
  }
  const checkReason = rateLimited ? 'rate_limited' : blocked ? 'bot_check' : result.reason || 'no_chapters';
  const check = entry.check === 'match' ? 'match' : checkReason === 'no_chapters' ? 'missing' : 'failed';
  return { check, checkReason, lastAttemptAt: at };
}

/** Opens a device-local preference and throttle for this store. Tests can replace the browser, clock and event source. */
export async function createBrowserChecker({
  store, storage, doc = globalThis.document, now = Date.now, wait = delay,
  check = checkInBrowser, open = openVerification, onChange = () => {}, onError = () => {},
}) {
  const [enabledValue, lastAutoValue] = await Promise.all([
    storage.get(ENABLED_KEY).catch(() => null),
    storage.get(LAST_AUTO_KEY).catch(() => null),
  ]);
  let enabled = enabledValue !== '0';
  let lastAuto = lastAutoValue === null ? -Infinity : Number(lastAutoValue);
  let lastLoadFinished = -Infinity;
  const checked = new Set();
  let epoch = 0;
  let task = null;
  let verifying = false;
  let disposed = false;
  let touches = 0;
  const pointers = new Set();

  /** Checks the lifetime of a run, even if the app went away and returned during a native call. */
  const active = (token) => enabled && !disposed && doc && !doc.hidden && token === epoch;

  /** Waits until the current gesture ends and, for loads, the last page has had a four-second gap. */
  async function ready(token, loading = false) {
    while (active(token)) {
      const remaining = loading ? BROWSER_LOAD_GAP_MS - (now() - lastLoadFinished) : 0;
      if (remaining > 0) await wait(Math.min(remaining, BROWSER_LOAD_GAP_MS));
      else if (touches || pointers.size) await wait(100);
      else return true;
    }
    return false;
  }

  /** Saves only against the current public target, preserving any newer chapter-bearing check or attempt. */
  async function saveResult(target, result, startedAt, token) {
    const at = lastLoadFinished;
    if (!await ready(token)) return;
    let saved = false;
    await store.edit(target.id, (entry) => {
      const current = browserTarget(entry);
      if (!active(token) || current?.url !== target.url) return {};
      const { checkedAt, lastAttemptAt } = checkState(entry, now());
      if (checkedAt > startedAt || lastAttemptAt > startedAt) return {};
      const patch = resultPatch(entry, current, result, at);
      saved = Boolean(patch.sources);
      return patch;
    }, { publicOnly: true });
    if (saved) checked.add(target.id);
    if (active(token)) onChange();
  }

  /** Checks up to twenty due links once, skipping blocked hosts and revalidating the link before each load. */
  async function drain(token, { manual = false, id = '', verified = null } = {}) {
    const queue = browserQueue(store.get().entries, now(), id);
    if (verified) {
      const index = queue.findIndex((item) => item.id === verified.id && item.url === verified.url);
      if (index > 0) queue.unshift(...queue.splice(index, 1));
    }
    const blockedHosts = new Set();
    let previousHost = '';
    let autoRecorded = manual;
    for (let loads = 0; loads < BROWSER_RUN_LIMIT && active(token);) {
      const index = nextBrowserCheck(queue, previousHost, blockedHosts, verified?.host);
      if (index < 0 || !await ready(token, true)) break;
      const [candidate] = queue.splice(index, 1);
      if (!autoRecorded) {
        lastAuto = now();
        await storage.set(LAST_AUTO_KEY, String(lastAuto));
        autoRecorded = true;
        if (!await ready(token, true)) break;
      }
      const row = store.get().entries.find((entry) => entry.id === candidate.id);
      const [target] = row ? browserQueue([row], now()) : [];
      if (target?.url !== candidate.url) continue;
      loads += 1;
      previousHost = target.host;
      const startedAt = now();
      const result = await check(target.url);
      lastLoadFinished = now();
      if (!active(token) || !result.available || result.reason === 'background') break;
      if (result.blocked || result.reason === 'bot_check' || result.reason === 'rate_limited') blockedHosts.add(target.host);
      await saveResult(target, result, startedAt, token);
    }
  }

  /** Tracks one task and reports unexpected check or save failures without exposing reading links. */
  function track(work, isVerification = false) {
    verifying = isVerification;
    const pending = Promise.resolve().then(work).catch(() => { if (enabled && !disposed && !doc?.hidden) onError(); }).finally(() => {
      if (task === pending) {
        task = null;
        verifying = false;
      }
    });
    task = pending;
    return pending;
  }

  /** Starts an opening/resume run if due, or an immediate manual run after the server check. */
  function run({ manual = false, id = '' } = {}) {
    const token = epoch;
    if (!active(token) || (!manual && now() - lastAuto < BROWSER_AUTO_INTERVAL_MS)) return;
    if (task) return task;
    return track(() => active(token) && drain(token, { manual, id }));
  }

  /** Opens only on a user action, then gives the verified host priority in a new silent run. */
  function verify() {
    if (!active(epoch) || verifying || !firstBlocked(store.get().entries)) return;
    const previous = task;
    const token = ++epoch;
    return track(async () => {
      await previous;
      if (!await ready(token, true)) return;
      const target = firstBlocked(store.get().entries);
      if (!target) return;
      const startedAt = now();
      const result = await open(target.url);
      lastLoadFinished = now();
      if (!active(token) || result.cancelled) return;
      if (!result.ok) { onError(); return; }
      if (result.chapters.length) await saveResult(target, result, startedAt, token);
      if (active(token)) await drain(token, { manual: true, verified: target });
    }, true);
  }

  /** Tracks multitouch and pointer drags, including touch scrolling after pointercancel. */
  function gesture(event) {
    if (event.touches) touches = event.touches.length;
    else if (event.type === 'pointerdown') pointers.add(event.pointerId);
    else pointers.delete(event.pointerId);
  }

  /** Stops a run at backgrounding and considers a fresh automatic run on a later foreground. */
  function visibility() {
    if (doc.hidden) {
      epoch += 1;
      pointers.clear();
      touches = 0;
    } else if (task) {
      task.then(() => run());
    } else run();
  }

  const events = ['pointerdown', 'pointerup', 'pointercancel', 'touchstart', 'touchend', 'touchcancel'];
  for (const event of events) doc?.addEventListener(event, gesture, { capture: true, passive: true });
  doc?.addEventListener('visibilitychange', visibility);

  return {
    run, verify,
    /** Reports the number of successful phone checks and whether a public verification link is available. */
    summary(entries) {
      return {
        checked: entries.filter((entry) => !entry.private && checked.has(entry.id)).length,
        verify: Boolean(firstBlocked(entries)),
        enabled: enabled && !disposed,
      };
    },
    /** Reads and saves the phone-only preference. Disabling it also cancels pending work. */
    get enabled() { return enabled; },
    async setEnabled(value) {
      await storage.set(ENABLED_KEY, value ? '1' : '0');
      enabled = value;
      if (!enabled) epoch += 1;
      onChange();
      if (enabled) {
        if (task) task.then(() => run());
        else run();
      }
    },
    /** Removes listeners and makes late native replies harmless when the account closes. */
    dispose() {
      disposed = true;
      for (const event of events) doc?.removeEventListener(event, gesture, true);
      doc?.removeEventListener('visibilitychange', visibility);
    },
  };
}
