// Tests the phone side of usage sharing: the flag, consent, the install id, what a batch may hold, upload, retry, reset and delete.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createUsage } from '../../app/data/usage.js';
import { createUsageShare, describeBatch, startCollectors, wireUsageShare } from '../../app/data/usage-share.js';
import { ERROR_CODES, FLAG_KEYS, SHARE_ACTS, SHARE_SCREENS, batchProblem, blocksOf, deltaGrid, deltaMap, errorCode, libraryBucket, percentile } from '../../app/core/usage-rules.js';
import { flags, USAGE_SHARING_ENABLED } from '../../app/core/flags.js';
import { usageShareSettingsHTML, askUsageConsent, registerUsageShareActions } from '../../app/screens/usage-share-ui.js';

/** A localStorage stand-in that counts writes. */
function fakeStorage() {
  const map = new Map();
  return { map, writes: 0, getItem: (k) => (map.has(k) ? map.get(k) : null), setItem(k, v) { this.writes += 1; map.set(k, String(v)); }, removeItem: (k) => { map.delete(k); } };
}

const URL_ = 'https://dev-example.convex.cloud';
const T0 = Date.UTC(2026, 11, 17, 12);

/** Everything wired with fakes: clock, recorder, storage, a fetch that records calls and answers as told. */
function make({ on = true, answer = { status: 'success', value: { status: 'accepted' } }, info = {} } = {}) {
  const clock = { at: T0 };
  const recStore = fakeStorage();
  const recorder = createUsage({ storage: recStore, now: () => clock.at, setTimer: () => 1, clearTimer: () => {} });
  const storage = fakeStorage();
  const calls = [];
  const net = { answer, fail: false };
  const fetchFn = async (url, options) => {
    calls.push({ url, options, body: JSON.parse(options.body) });
    if (net.fail) throw new Error('offline');
    return { json: async () => net.answer };
  };
  const share = createUsageShare({
    storage, recorder, enabled: () => on, fetchFn, url: URL_, now: () => clock.at, setTimer: () => 1, clearTimer: () => {},
    context: () => ({ appVersion: '1.2.3', os: 'android', osMajor: 14, locale: 'en', width: 360, libraryCount: 37, flags: { dark: true, vibration: false, checker: false }, ...info }),
  });
  return { share, recorder, storage, calls, clock, net };
}

test('the flag is false in a normal build', () => {
  assert.equal(USAGE_SHARING_ENABLED, false);
  assert.equal(flags.usageSharing, false);
});

test('flag off: no sheet, no rows, no batch, no request, no storage write, no listeners', async () => {
  const { share, calls, storage, recorder } = make({ on: false });
  recorder.record('library', 'plus');
  assert.equal(share.enabled(), false);
  assert.equal(share.consent(), null);
  assert.equal(share.needsAsk(), false);
  assert.equal(share.buildBatch(), null);
  assert.equal(share.due(), false);
  assert.throws(() => share.setConsent('yes'));
  await assert.rejects(share.upload());
  assert.equal((await share.maybeUpload()).status, 'skipped');
  share.addFeel('library', 50); share.addJank('library'); share.addError('js_error');
  assert.deepEqual(await share.deleteRemote('3f2b8c1e-5a47-4d0e-9b6a-1c2d3e4f5a6b'), { removed: 0 });
  assert.equal(calls.length, 0);
  assert.equal(storage.writes, 0);
  let listeners = 0;
  const doc = { addEventListener() { listeners += 1; }, removeEventListener() {}, visibilityState: 'visible' };
  wireUsageShare({ share, doc, win: { addEventListener() { listeners += 1; } }, onRender() { listeners += 1; }, getScreen: () => 'library' });
  assert.equal(listeners, 0);
  assert.equal(usageShareSettingsHTML(), '');
  registerUsageShareActions(share);
  assert.equal(usageShareSettingsHTML(), '');
  assert.equal(askUsageConsent(), false);
});

test('consent null or no: upload throws, zero fetch calls, no install id', async () => {
  const { share, calls, storage } = make();
  assert.equal(share.needsAsk(), true);
  await assert.rejects(share.upload(), /not turned on/);
  assert.equal(share.buildBatch(), null);
  assert.equal(share.installId(), '');
  share.addFeel('library', 80);
  share.setConsent('no');
  await assert.rejects(share.upload());
  assert.equal((await share.maybeUpload()).status, 'skipped');
  assert.equal(calls.length, 0);
  assert.equal(share.needsAsk(), false, 'No thanks is remembered');
  assert.equal(JSON.parse(storage.map.get('ui:usageShare:v1')).installId, '');
  assert.equal(JSON.parse(storage.map.get('ui:usageShare:v1')).consent, 'no');
});

test('closing the sheet without a choice asks once more, then counts as no', () => {
  const { share } = make();
  share.dismissed();
  assert.equal(share.needsAsk(), true);
  share.dismissed();
  assert.equal(share.needsAsk(), false);
  assert.equal(share.consent(), 'no');
});

test('the install id appears only after yes, is a random UUID, and is removed on no', () => {
  const { share, storage } = make();
  assert.equal(share.installId(), '');
  share.setConsent('yes');
  const id = share.installId();
  assert.match(id, /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
  assert.ok(storage.map.get('ui:usageShare:v1').includes(id));
  share.setConsent('no');
  assert.equal(share.installId(), '');
  assert.ok(!storage.map.get('ui:usageShare:v1').includes(id));
});

test('the id falls back to getRandomValues when randomUUID is missing', () => {
  const storage = fakeStorage();
  const share = createUsageShare({ storage, enabled: () => true, url: URL_, crypto: { getRandomValues: (a) => { a.fill(7); return a; } }, recorder: createUsage({ storage: fakeStorage() }) });
  share.setConsent('yes');
  assert.match(share.installId(), /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
});

test('a batch holds only allow-listed keys, never a title, link or text, and passes the server rules', () => {
  const { share, recorder } = make({ info: { appVersion: 'One Piece vol 3', locale: 'Naruto', os: 'My Phone', osMajor: 'secret', width: 'wide', libraryCount: 37, flags: { dark: true, email: true, privateShelf: false } } });
  recorder.record('library', 'plus'); // before consent: must not be shared
  share.setConsent('yes');
  for (let i = 0; i < 3; i++) recorder.record('library', 'plus');
  recorder.record('library', 'mystery');
  recorder.record('Berserk', 'plus');
  recorder.record('private', 'moveIn');
  recorder.record('foryou', 'add');
  share.addFeel('library', 120); share.addFeel('library', 300); share.addFeel('One Piece', 5); share.addError('TypeError: Cannot read secret');
  share.addError('js_error');
  const batch = share.buildBatch();
  assert.equal(batchProblem(batch), '');
  assert.deepEqual(batch.taps, { 'library:plus': 3, 'foryou:add': 1 });
  assert.equal(batch.appVersion, 'web');
  assert.equal(batch.os, 'web');
  assert.equal(batch.locale, undefined);
  assert.equal(batch.osMajor, undefined);
  assert.deepEqual(batch.flags, { dark: true });
  assert.equal(batch.libraryBucket, '10-49');
  assert.equal(batch.screenBucket, 'small');
  assert.deepEqual(batch.errors, { js_error: 1 });
  assert.deepEqual(Object.keys(batch.feel), ['library']);
  assert.deepEqual(batch.feel.library, { n: 2, p50: 120, p95: 300, jank: 0 });
  const text = JSON.stringify(batch);
  for (const bad of ['Berserk', 'One Piece', 'Naruto', 'secret', 'mystery', 'moveIn', 'http']) assert.ok(!text.includes(bad), bad);
  const known = new Set([...SHARE_SCREENS, ...SHARE_ACTS, ...ERROR_CODES, ...FLAG_KEYS, 'v', 'day', 'appVersion', 'os', 'osMajor', 'locale', 'screenBucket', 'libraryBucket', 'taps', 'visits', 'grid', 'feel', 'errors', 'flags', 'n', 'p50', 'p95', 'jank', 'web', 'small', '10-49']);
  const walk = (value) => { if (Array.isArray(value)) value.forEach(walk); else if (value && typeof value === 'object') for (const [k, v] of Object.entries(value)) { assert.ok(known.has(k) || known.has(k.split(':')[0]) , `unexpected key ${k}`); walk(v); } };
  walk(batch);
});

test('the busy-times grid leaves the phone as six four-hour blocks, never single hours', () => {
  const grid = Array.from({ length: 7 }, () => Array(24).fill(0));
  grid[6][17] = 5; grid[6][18] = 2; grid[1][3] = 1;
  const blocks = blocksOf(grid);
  assert.equal(blocks.length, 7);
  assert.ok(blocks.every((row) => row.length === 6));
  assert.equal(blocks[6][4], 7);
  assert.equal(blocks[1][0], 1);
});

test('exact library size never appears; only the bucket', () => {
  assert.deepEqual([0, 9, 10, 49, 50, 199, 200, 5000].map(libraryBucket), ['0-9', '0-9', '10-49', '10-49', '50-199', '50-199', '200+', '200+']);
  const { share } = make({ info: { libraryCount: 123 } });
  share.setConsent('yes');
  assert.ok(!JSON.stringify(share.buildBatch()).includes('123'));
});

test('upload sends once, with no sign-in header, and only counts since consent; the next batch is the difference', async () => {
  const { share, recorder, calls, clock } = make();
  share.setConsent('yes');
  recorder.record('library', 'plus'); recorder.record('library', 'plus');
  const preview = share.buildBatch();
  assert.deepEqual((await share.upload()).status, 'accepted');
  assert.equal(calls.length, 1);
  const { url, options, body } = calls[0];
  assert.equal(url, `${URL_}/api/mutation`);
  assert.equal(body.path, 'usage:ingest');
  assert.deepEqual(body.args.batch, preview, 'the preview is exactly what is sent');
  assert.equal(body.args.installId, share.installId());
  assert.deepEqual(Object.keys(options.headers), ['Content-Type']);
  assert.equal(options.credentials, 'omit');
  assert.ok(!/authorization|bearer|token/i.test(JSON.stringify(options)));
  assert.equal(share.due(), false);
  clock.at += 21 * 3600_000;
  assert.equal(share.due(), true);
  assert.equal((await share.upload()).status, 'empty', 'nothing new, nothing sent');
  recorder.record('library', 'plus');
  assert.deepEqual(share.buildBatch().taps, { 'library:plus': 1 });
});

test('a failed upload keeps everything and the next try sends it all; counters cleared in between do not go negative', async () => {
  const { share, recorder, calls, net, clock } = make();
  share.setConsent('yes');
  for (let i = 0; i < 4; i++) recorder.record('library', 'plus');
  net.fail = true;
  assert.equal((await share.maybeUpload()).status, 'failed');
  assert.equal(calls.length, 1);
  assert.deepEqual(share.buildBatch().taps, { 'library:plus': 4 });
  net.fail = false;
  clock.at += 1000;
  assert.equal((await share.maybeUpload()).status, 'accepted');
  recorder.clear();
  recorder.record('library', 'plus');
  assert.deepEqual(share.buildBatch().taps, { 'library:plus': 1 }, 'a cleared counter counts from zero');
  assert.deepEqual(deltaMap({ a: 2 }, { a: 5 }), { a: 2 });
  assert.equal(deltaGrid([[1]], [[4]])[0][0], 1);
});

test('rate_limited keeps the data; rejected drops it so it cannot loop', async () => {
  const { share, recorder, net, clock } = make();
  share.setConsent('yes');
  recorder.record('library', 'plus');
  net.answer = { status: 'success', value: { status: 'rate_limited' } };
  assert.equal((await share.upload()).status, 'rate_limited');
  assert.deepEqual(share.buildBatch().taps, { 'library:plus': 1 });
  clock.at += 21 * 3600_000;
  net.answer = { status: 'success', value: { status: 'rejected', reason: 'size' } };
  assert.equal((await share.upload()).status, 'rejected');
  assert.deepEqual(share.buildBatch().taps, {});
});

test('data older than 30 days is dropped', () => {
  const { share, recorder, clock } = make();
  share.setConsent('yes');
  recorder.record('library', 'plus');
  share.addFeel('library', 90);
  clock.at += 31 * 86_400_000;
  const batch = share.buildBatch();
  assert.deepEqual(batch.taps, {});
  assert.deepEqual(batch.feel, {});
});

test('reset gives a new id; delete asks the server and also starts a new id; both need sharing on', async () => {
  const { share, calls } = make();
  share.setConsent('yes');
  const first = share.installId();
  share.resetId();
  assert.notEqual(share.installId(), first);
  const second = share.installId();
  const out = await share.deleteMine();
  assert.equal(calls.at(-1).body.path, 'usage:deleteMine');
  assert.deepEqual(calls.at(-1).body.args, { installId: second });
  assert.ok(out);
  assert.notEqual(share.installId(), second);
  assert.equal(await share.tryDeleteRemote(), true);
});

test('turning off after a failed delete still removes the id on the phone', async () => {
  const { share, net } = make();
  share.setConsent('yes');
  net.fail = true;
  assert.equal(await share.tryDeleteRemote(), false);
  share.setConsent('no');
  assert.equal(share.installId(), '');
});

test('the saved state survives a restart and a broken saved value starts fresh', () => {
  const { share, storage, recorder } = make();
  share.setConsent('yes');
  const id = share.installId();
  const again = createUsageShare({ storage, recorder, enabled: () => true, url: URL_ });
  assert.equal(again.consent(), 'yes');
  assert.equal(again.installId(), id);
  storage.map.set('ui:usageShare:v1', '{not json');
  assert.equal(createUsageShare({ storage, recorder, enabled: () => true, url: URL_ }).consent(), null);
  storage.map.set('ui:usageShare:v1', JSON.stringify({ v: 1, consent: 'yes', installId: 'My Name' }));
  assert.equal(createUsageShare({ storage, recorder, enabled: () => true, url: URL_ }).consent(), null);
});

test('errors map to fixed codes by type name only; messages and stacks are never read', () => {
  assert.equal(errorCode('error', 'TypeError'), 'js_error');
  assert.equal(errorCode('rejection', 'TypeError'), 'promise_rejected');
  assert.equal(errorCode('error', 'QuotaExceededError'), 'storage_full');
  const seen = [];
  const doc = { listeners: {}, addEventListener(t, f) { this.listeners[t] = f; }, removeEventListener() {} };
  const win = { listeners: {}, addEventListener(t, f) { this.listeners[t] = f; }, removeEventListener() {} };
  const share = { addError: (c) => seen.push(c), addFeel() {}, addJank() {} };
  const stop = startCollectors({ share, doc, win, onRender() {}, getScreen: () => 'library', perf: { now: () => 0 } });
  const evil = { get message() { throw new Error('message was read'); }, get stack() { throw new Error('stack was read'); } };
  Object.defineProperty(evil, 'name', { value: 'RangeError' });
  win.listeners.error({ error: evil, message: 'secret title' });
  win.listeners.unhandledrejection({ reason: evil });
  assert.deepEqual(seen, ['js_error', 'promise_rejected']);
  stop();
});

test('screen speed is timed from the tap to the second frame after the screen drew', () => {
  const samples = [];
  const doc = { listeners: {}, addEventListener(t, f) { this.listeners[t] = f; }, removeEventListener() {} };
  let at = 1000;
  let render = null;
  const frames = [];
  startCollectors({ share: { addFeel: (s, ms) => samples.push([s, ms]), addJank() {}, addError() {} }, doc, win: { addEventListener() {} }, onRender: (fn) => { render = fn; }, getScreen: () => 'library', perf: { now: () => at }, raf: (f) => frames.push(f) });
  doc.listeners.click();
  at = 1090;
  render('foryou');
  frames.shift()(); at = 1120; frames.shift()();
  assert.deepEqual(samples, [['foryou', 120]]);
  render('foryou');
  assert.equal(frames.length, 0, 'a redraw without a tap is not timed');
});

test('percentiles and the readable preview', () => {
  assert.equal(percentile([10, 20, 30, 40, 100], 50), 30);
  assert.equal(percentile([10, 20, 30, 40, 100], 95), 100);
  assert.equal(percentile([], 50), 0);
  const { share, recorder } = make();
  share.setConsent('yes');
  recorder.record('library', 'plus');
  const batch = share.buildBatch();
  const lines = describeBatch(batch).map(([, text]) => text).join(' ');
  assert.ok(lines.includes('library:plus 1'));
  assert.ok(lines.includes('10-49'));
  assert.equal(describeBatch(null).length, 0);
});

test('with the build flag on, the Settings rows and the consent text are there, neutral and plain', async () => {
  const { share } = make();
  registerUsageShareActions(share);
  const html = usageShareSettingsHTML();
  for (const text of ['Share usage', 'Share anonymous usage', 'See what would be sent']) assert.ok(html.includes(text), text);
  assert.ok(!html.includes('Reset anonymous ID'), 'those rows wait for a yes');
  share.setConsent('yes');
  const on = usageShareSettingsHTML();
  for (const text of ['See what is sent', 'Reset anonymous ID', 'Delete my shared data', 'aria-checked="true"']) assert.ok(on.includes(text), text);
  assert.ok(!/style=|color|#[0-9a-f]{3,6}/i.test(on), 'no tint or inline colour');
});
