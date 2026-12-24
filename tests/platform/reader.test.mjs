// Tests the reader platform wrapper with a stub MangaBrowser plugin: URL refusal, events and web fallback.
import test from 'node:test';
import assert from 'node:assert/strict';
import { canReadInApp, openReader, setReaderSeries } from '../../app/platform/reader.js';

/** Installs a fake Android bridge for one test. */
function inject(t, plugin) {
  const previous = globalThis.Capacitor;
  globalThis.Capacitor = { getPlatform: () => 'android', Plugins: plugin ? { MangaBrowser: plugin } : {} };
  t.after(() => {
    if (previous === undefined) delete globalThis.Capacitor;
    else globalThis.Capacitor = previous;
  });
}

test('without the Android plugin the reader is unavailable', async () => {
  assert.equal(canReadInApp(), false);
  assert.deepEqual(await openReader('https://reader.example/a'), { opened: false, reason: 'unavailable', url: '', title: '' });
});

test('non-http addresses never reach native', async (t) => {
  const calls = [];
  inject(t, { read: async (a) => { calls.push(a); return { opened: true }; }, addListener: async () => ({ remove() {} }) });
  for (const bad of ['javascript:alert(1)', 'intent://x#Intent;end', 'file:///etc/passwd', 'data:text/html,hi', 'ftp://a.example/x', '', null, 'https://user:pw@reader.example/']) {
    const res = await openReader(bad);
    assert.equal(res.opened, false);
    assert.equal(res.reason, 'bad_url');
  }
  assert.deepEqual(calls, []);
});

test('page and mark events are forwarded while open and listeners are removed after', async (t) => {
  const handlers = {};
  const removed = [];
  inject(t, {
    async addListener(name, cb) { handlers[name] = cb; return { remove() { removed.push(name); } }; },
    async read(args) {
      assert.deepEqual(args, { url: 'https://reader.example/a/chapter-3' });
      handlers.readerPage({ url: 'https://reader.example/a/chapter-4', title: 'Series A  Chapter 4' });
      handlers.readerPage({ url: 'javascript:alert(1)', title: 'bad' });
      handlers.readerMark({ chapter: 4 });
      return { opened: true, url: 'https://reader.example/a/chapter-4', title: 'Series A' };
    },
  });
  const pages = [];
  const marks = [];
  const res = await openReader('https://reader.example/a/chapter-3', { onPage: (p) => pages.push(p), onMark: (c) => marks.push(c) });
  assert.deepEqual(res, { opened: true, url: 'https://reader.example/a/chapter-4', title: 'Series A' });
  assert.deepEqual(pages, [{ url: 'https://reader.example/a/chapter-4', title: 'Series A Chapter 4' }]);
  assert.deepEqual(marks, [4]);
  assert.deepEqual(removed.sort(), ['readerMark', 'readerPage', 'readerSet']);
});

test('a failing plugin reports opened: false so the caller can use the phone browser', async (t) => {
  inject(t, { addListener: async () => ({ remove() {} }), read: async () => { throw new Error('UNIMPLEMENTED'); } });
  assert.equal((await openReader('https://reader.example/a')).opened, false);
});

test('series details are cleaned before native, and omitted when absent or private', async (t) => {
  const seen = [];
  inject(t, { addListener: async () => ({ remove() {} }), read: async (a) => { seen.push(a); return { opened: true, url: a.url, title: '' }; } });
  await openReader('https://reader.example/a', { series: { title: '  Series   A ', status: 'Reading', chapter: 4, detected: 5, cover: 'http://insecure.example/c.jpg', extra: 'x' } });
  await openReader('https://reader.example/a', { series: null });
  await openReader('https://reader.example/a');
  assert.deepEqual(seen, [
    { url: 'https://reader.example/a', series: { title: 'Series A', status: 'Reading', chapter: 4, detected: 5, cover: '' } },
    { url: 'https://reader.example/a' },
    { url: 'https://reader.example/a' },
  ]);
});

test('the series update passes status, chapter and detected chapter and never rejects', async (t) => {
  const seen = [];
  inject(t, { setSeries: async (a) => { seen.push(a); throw new Error('closed'); } });
  await setReaderSeries({ title: 'Series A', status: 'Reading', chapter: 4, detected: 5 });
  await setReaderSeries(null);
  assert.deepEqual(seen, [{ status: 'Reading', chapter: 4, detected: 5 }]);
});

test('readerSet events reach onSet only for finite numbers', async (t) => {
  const handlers = {};
  inject(t, {
    async addListener(name, cb) { handlers[name] = cb; return { remove() {} }; },
    async read() {
      handlers.readerSet({ chapter: 12.5 });
      handlers.readerSet({ chapter: 'abc' });
      handlers.readerSet({});
      return { opened: true, url: 'https://reader.example/a', title: '' };
    },
  });
  const sets = [];
  await openReader('https://reader.example/a', { onSet: (c) => sets.push(c) });
  assert.deepEqual(sets, [12.5]);
});
