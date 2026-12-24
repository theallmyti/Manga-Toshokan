// Foreground timing, privacy and sync for the phone checker with fictional sites and a fake browser.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createBrowserChecker, BROWSER_AUTO_INTERVAL_MS } from '../../app/data/browser-checker.js';
import { createDemoServer } from '../../app/data/demo.js';
import { deferred, device, memoryStorage } from './helpers.mjs';

const NOW = 300_000_000;

/** Returns a successful result like the bridge returns, including an out-of-order chapter list. */
function chapters() {
  return { available: true, ok: true, chapters: [{ chapter: 2 }, { chapter: 11.5 }, { chapter: 6 }] };
}

/** Returns a fictional series on one of two public fixture hosts. */
function series(id, host = 'inkharbor', patch = {}) {
  return { id, title: `Fictional ${id}`, site: host, url: `https://${host}.example/${id}`, sources: [], ...patch };
}

/** Creates a simulated foreground with a controllable clock and records each browser load and edit. */
async function fixture(t, entries, options = {}) {
  const doc = new EventTarget();
  doc.hidden = false;
  let time = NOW;
  const storage = options.storage ?? memoryStorage();
  const loads = [];
  const errors = [];
  const store = options.store ?? {
    get() { return { entries }; },
    async edit(id, patchFor, editOptions) {
      assert.deepEqual(editOptions, { publicOnly: true });
      const row = entries.find((entry) => entry.id === id && !entry.private);
      if (row) Object.assign(row, patchFor(row));
    },
  };
  const checker = await createBrowserChecker({
    store, storage, doc, now: () => time,
    wait: options.wait ?? (async (ms) => { time += ms; }),
    async check(url) {
      loads.push({ url, time });
      return options.check ? options.check(url) : chapters();
    },
    open: options.open ?? (() => assert.fail('The verifier must open only on user action')),
    onError: () => errors.push('check failed'),
  });
  t.after(() => {
    checker.dispose();
    assert.deepEqual(errors, []);
  });
  return {
    checker, storage, loads, doc,
    /** Advances the clock without running listeners. */
    advance(ms) { time += ms; },
  };
}

test('automatic runs are throttled across restarts and Check now is exempt', async (t) => {
  const entries = [series('a')];
  const { checker, storage, loads, advance } = await fixture(t, entries);
  await checker.run();
  entries[0].sources = [];
  advance(BROWSER_AUTO_INTERVAL_MS - 1);
  await checker.run();
  assert.equal(loads.length, 1);
  await checker.run({ manual: true });
  assert.equal(loads.length, 2);
  entries[0].sources = [];
  const restarted = await fixture(t, entries, { storage });
  restarted.advance(BROWSER_AUTO_INTERVAL_MS - 1);
  await restarted.checker.run();
  assert.equal(restarted.loads.length, 0);
  restarted.advance(1);
  await restarted.checker.run();
  assert.equal(restarted.loads.length, 1);
});

test('caps each run at twenty and spaces every browser load at least four seconds apart', async (t) => {
  const entries = Array.from({ length: 24 }, (_, i) => series(String(i), i < 12 ? 'inkharbor' : 'paperpier'));
  const { checker, loads } = await fixture(t, entries);
  await checker.run();
  assert.equal(loads.length, 20);
  assert.equal(checker.summary(entries).checked, 20);
  for (let i = 1; i < loads.length; i += 1) {
    assert.notEqual(new URL(loads[i].url).hostname, new URL(loads[i - 1].url).hostname);
    assert.ok(loads[i].time - loads[i - 1].time >= 4_000);
  }
});

test('backgrounding stops the run and discards a late native result even after the app returns', async (t) => {
  const entries = [series('a'), series('b', 'paperpier')];
  const started = deferred();
  const late = deferred();
  const { checker, loads, doc } = await fixture(t, entries, {
    check() { started.resolve(); return late.promise; },
  });
  const run = checker.run();
  await started.promise;
  doc.hidden = true;
  doc.dispatchEvent(new Event('visibilitychange'));
  doc.hidden = false;
  doc.dispatchEvent(new Event('visibilitychange'));
  late.resolve(chapters());
  await run;
  assert.equal(loads.length, 1);
  assert.deepEqual(entries[0].sources, []);
  assert.equal(checker.summary(entries).checked, 0);
});

test('waits during a touch gesture and revalidates privacy immediately before loading', async (t) => {
  const entries = [series('a'), series('b', 'paperpier')];
  const waiting = deferred();
  const released = deferred();
  const { checker, loads, doc } = await fixture(t, entries, {
    wait() { waiting.resolve(); return released.promise; },
  });
  doc.dispatchEvent(Object.assign(new Event('touchstart'), { touches: [{}] }));
  const run = checker.run({ manual: true });
  await waiting.promise;
  assert.deepEqual(loads, []);
  entries[0].private = true;
  doc.dispatchEvent(Object.assign(new Event('touchend'), { touches: [] }));
  released.resolve();
  await run;
  assert.deepEqual(loads.map(({ url }) => url), [entries[1].url]);
});

test('changing a series to private during a load prevents a write or verification request', async (t) => {
  const entries = [series('a')];
  const started = deferred();
  const late = deferred();
  const { checker } = await fixture(t, entries, { check() { started.resolve(); return late.promise; } });
  const run = checker.run();
  await started.promise;
  entries[0].private = true;
  late.resolve({ available: true, blocked: true, reason: 'bot_check' });
  await run;
  assert.equal(entries[0].lastAttemptAt, undefined);
  assert.equal(checker.summary(entries).verify, false);
  assert.equal(checker.verify(), undefined);
});

test('bot checks preserve chapter data, stop the host for the run and can be followed by explicit verification', async (t) => {
  const old = { site: 'inkharbor', url: 'https://inkharbor.example/a', chapter: 9, checkedAt: 1000 };
  const entries = [series('a', 'inkharbor', { sources: [old] }), series('b'), series('c', 'paperpier')];
  const opened = [];
  const { checker, loads } = await fixture(t, entries, {
    check(url) {
      if (url === entries[0].url && !opened.length) return { available: true, blocked: true, reason: 'bot_check' };
      return chapters();
    },
    open(url) { opened.push(url); return { available: true, ok: true, chapters: [] }; },
  });
  // Give the first target an older failed attempt than the other targets.
  entries[1].lastAttemptAt = 2000;
  entries[2].lastAttemptAt = 2000;
  await checker.run();
  assert.deepEqual(loads.map(({ url }) => url), [entries[0].url, entries[2].url]);
  assert.deepEqual(opened, []);
  assert.deepEqual(entries[0].sources, [old]);
  assert.equal(entries[0].checkReason, 'bot_check');
  assert.equal(entries[0].lastAttemptAt, NOW);
  assert.equal(checker.summary(entries).verify, true);
  await checker.verify();
  assert.deepEqual(opened, [entries[0].url]);
  assert.equal(loads[2].url, entries[0].url);
  assert.equal(entries[0].sources[0].chapter, 11.5);
  assert.equal(checker.summary(entries).verify, false);
});

test('an off switch persists, prevents checks and hides verification', async (t) => {
  const entries = [series('a', 'inkharbor', { checkReason: 'bot_check' })];
  const { checker, storage } = await fixture(t, entries);
  await checker.setEnabled(false);
  const next = await fixture(t, entries, { storage });
  assert.equal(next.checker.summary(entries).enabled, false);
  await next.checker.run({ manual: true });
  assert.equal(next.checker.verify(), undefined);
  assert.deepEqual(next.loads, []);
});

test('saves browser results through synced edits without replacing the saved link or manual Undo', async (t) => {
  const server = createDemoServer({ seed: [] });
  const reader = await device(server, 'reader', { start: NOW });
  const other = await device(server, 'other', { start: NOW });
  const { url, title, site } = series('a');
  const { id } = await reader.store.add({ url, title, site });
  await reader.store.plusOne(id);
  const { checker } = await fixture(t, [], { store: reader.store });
  await checker.run({ manual: true });
  assert.deepEqual(reader.store.get().undo.action, { type: 'chapter', entryId: id });
  await reader.store.syncNow();
  await other.store.syncNow();
  const [saved] = other.store.get().entries;
  assert.equal(saved.url, url);
  assert.equal(saved.chapter, 1);
  assert.equal(saved.sources[0].chapter, 11.5);
  assert.equal(saved.sources[0].checkedAt, NOW);
  assert.equal(saved.checkReason, '');
});
