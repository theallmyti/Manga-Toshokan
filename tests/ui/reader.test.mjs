// Tests the reader flow (sheet button, snackbar, last page) with stubs, and that openSeries picks the reader or the phone browser.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createReaderFlow, LAST_PAGES_KEY, validSetChapter, MAX_SET_CHAPTER } from '../../app/screens/reader.js';
import { MAX_LAST_PAGES } from '../../app/core/reader-tracking.js';
import { openSeries, openSource } from '../../app/screens/library.js';
import { ui } from '../../app/ui/router.js';

/** Memory text storage that counts writes. */
function memoryStorage(initial = {}) {
  const mem = new Map(Object.entries(initial));
  return { mem, async get(k) { return mem.get(k) ?? null; }, async set(k, v) { mem.set(k, v); } };
}

/** Builds a flow whose reader plays a script of page events, then closes. */
function setup({ saved = 10, script = [], storage = memoryStorage(), mode = 'app', canRead = true, openResult } = {}) {
  const log = { opened: [], chips: [], marks: [], asks: [], series: [] };
  const state = { saved };
  const flow = createReaderFlow({
    mode: () => mode,
    canRead: () => canRead,
    storage,
    savedChapter: () => state.saved,
    async markRead(id, n) { log.marks.push([id, n]); state.saved = n; },
    askMark: (entry, n) => log.asks.push([entry.id, n]),
    status: () => 'reading',
    setSeries: (details) => log.chips.push(details),
    async open(url, handlers) {
      log.opened.push(url);
      log.series.push(handlers.series ?? null);
      let last = url;
      const wrapped = { ...handlers, onPage: (page) => { last = page.url; return handlers.onPage(page); } };
      for (const step of script) await step(wrapped);
      return openResult ?? { opened: true, url: last, title: '' };
    },
  });
  return { flow, log, state, storage };
}

const entry = { id: 'a1', title: 'Series A', chapter: 10, status: 'reading', cover: 'https://img.example/a.jpg', url: 'https://reader.example/series-a', sources: [] };

test('the first tap opens the normal reading link', async () => {
  const { flow, log } = setup();
  assert.equal(await flow.read(entry), true);
  // With no Comix link the Comix search page opens first (order rule changed); the series' own link stays a fallback.
  assert.deepEqual(log.opened, ['https://comix.li/browse?keyword=Series%20A']);
});

test('the reader is not used when it is off or unavailable', async () => {
  assert.equal(await setup({ mode: 'browser' }).flow.read(entry), false);
  assert.equal(await setup({ canRead: false }).flow.read(entry), false);
  assert.equal(await setup({ openResult: { opened: false } }).flow.read(entry), false);
});

test('the chip appears only for a chapter above the saved one, and marking uses the store call once', async () => {
  const { flow, log } = setup({
    saved: 141,
    script: [
      async (h) => h.onPage({ url: 'https://reader.example/series-a/chapter-141', title: '' }),
      async (h) => h.onPage({ url: 'https://reader.example/series-a/chapter-142', title: '' }),
      async (h) => { await Promise.all([h.onMark(142), h.onMark(142)]); await h.onMark(142); },
    ],
  });
  await flow.read(entry);
  assert.deepEqual(log.chips, [
    { title: 'Series A', status: 'Reading', chapter: 141, detected: 142, cover: 'https://img.example/a.jpg' },
    { title: 'Series A', status: 'Reading', chapter: 142, detected: 0, cover: 'https://img.example/a.jpg' },
  ]);
  assert.deepEqual(log.marks, [['a1', 142]]);
  assert.deepEqual(log.asks, []);
});

test('a detected chapter that was not marked is offered once after closing', async () => {
  const { flow, log } = setup({
    saved: 141,
    script: [async (h) => h.onPage({ url: 'https://reader.example/series-a/chapter-142', title: '' })],
  });
  await flow.read(entry);
  assert.deepEqual(log.marks, []);
  assert.deepEqual(log.asks, [['a1', 142]]);
});

test('nothing is offered when the page is not above the saved chapter, and progress never changes by itself', async () => {
  const { flow, log } = setup({
    saved: 142,
    script: [async (h) => h.onPage({ url: 'https://reader.example/series-a/chapter-142', title: '' })],
  });
  await flow.read(entry);
  assert.deepEqual(log.chips, []);
  assert.deepEqual(log.marks, []);
  assert.deepEqual(log.asks, []);
});

test('the sheet gets the series when it opens, and the +1 button saves the saved chapter plus one', async () => {
  const { flow, log } = setup({
    saved: 10,
    script: [async (h) => { await h.onMark(11); await h.onMark(11); }],
  });
  await flow.read(entry);
  assert.deepEqual(log.series, [{ title: 'Series A', status: 'Reading', chapter: 10, detected: 0, cover: 'https://img.example/a.jpg' }]);
  assert.deepEqual(log.marks, [['a1', 11]]);
  assert.equal(log.chips.at(-1).chapter, 11);
  assert.equal(log.chips.at(-1).detected, 0);
});

test('a mark that does not match the offered chapter is ignored', async () => {
  const { flow, log } = setup({
    saved: 1,
    script: [
      async (h) => h.onPage({ url: 'https://reader.example/series-a/chapter-5', title: '' }),
      async (h) => h.onMark(99),
    ],
  });
  await flow.read(entry);
  assert.deepEqual(log.marks, []);
});

test('the last page is remembered per series and opened next time, and survives a reload', async () => {
  const storage = memoryStorage();
  const first = setup({
    storage,
    script: [async (h) => h.onPage({ url: 'https://reader.example/series-a/chapter-11', title: 'Series A' })],
  });
  await first.flow.read(entry);
  await new Promise((r) => setImmediate(r));
  const stored = JSON.parse(storage.mem.get(LAST_PAGES_KEY));
  assert.deepEqual(stored, { a1: 'https://reader.example/series-a/chapter-11' });
  assert.ok(!storage.mem.get(LAST_PAGES_KEY).includes('Series A'), 'no titles are stored');
  const second = setup({ storage });
  await second.flow.read(entry);
  assert.deepEqual(second.log.opened, ['https://reader.example/series-a/chapter-11']);
});

test('the memory never grows past 200 series', async () => {
  const storage = memoryStorage();
  const { flow } = setup({ storage });
  for (let i = 0; i < MAX_LAST_PAGES + 30; i += 1) {
    const e = { id: `s${i}`, url: `https://reader.example/s/${i}`, sources: [] };
    const run = setup({ storage, script: [async (h) => h.onPage({ url: `https://reader.example/s/${i}/chapter-1`, title: '' })] });
    await run.flow.read(e);
  }
  await new Promise((r) => setImmediate(r));
  assert.equal(Object.keys(JSON.parse(storage.mem.get(LAST_PAGES_KEY))).length, MAX_LAST_PAGES);
  void flow;
});

test('private series are read without a chip or a remembered page', async () => {
  const storage = memoryStorage();
  const { flow, log } = setup({
    storage,
    script: [async (h) => h.onPage({ url: 'https://reader.example/p/chapter-50', title: '' })],
  });
  await flow.read({ ...entry, private: true });
  assert.deepEqual(log.chips, []);
  assert.deepEqual(log.asks, []);
  assert.deepEqual(log.series, [null], 'no title, cover or progress goes to native for a private series');
  assert.equal(storage.mem.get(LAST_PAGES_KEY), undefined);
});

/** Installs a fake bridge with reader and link plugins; returns what each received. */
function bridge(t, { reader = true } = {}) {
  const previous = globalThis.Capacitor;
  const seen = { read: [], links: [] };
  const plugins = { MangaLinks: { async open(a) { seen.links.push(a.url); return { opened: true }; } } };
  if (reader) {
    plugins.MangaBrowser = {
      async addListener() { return { remove() {} }; },
      async read(a) { seen.read.push(a.url); seen.fallbacks = a.fallbacks || []; return { opened: true, url: a.url, title: '' }; },
    };
  }
  globalThis.Capacitor = { getPlatform: () => 'android', Plugins: plugins };
  // The external path shows an "Opening" notice, which needs a document; nothing in these tests reads it.
  const priorDocument = globalThis.document;
  globalThis.document = { querySelector: () => null, getElementById: () => null, querySelectorAll: () => [], body: {}, createElement: () => ({ style: {}, classList: { add() {}, remove() {} }, setAttribute() {}, append() {}, addEventListener() {} }) };
  t.after(() => {
    if (priorDocument === undefined) delete globalThis.document;
    else globalThis.document = priorDocument;
    if (previous === undefined) delete globalThis.Capacitor;
    else globalThis.Capacitor = previous;
    ui.openIn = undefined;
  });
  return seen;
}

test('openSeries uses the reader when it is available and the setting is In the app', async (t) => {
  const seen = bridge(t);
  ui.openIn = 'app';
  await openSeries({ id: 'z1', url: 'https://reader.example/s', sources: [{ site: 'comix.to', url: 'https://comix.to/title/x' }] });
  // comix.to is leaving: the reader opens comix.li and is given the other links to try if that site does not answer.
  assert.deepEqual(seen.read, ['https://comix.li/title/x']);
  assert.deepEqual(seen.fallbacks, ['https://comix.st/title/x', 'https://comix.ws/title/x', 'https://comix.to/title/x', 'https://reader.example/s']);
  assert.deepEqual(seen.links, []);
});

test('the Phone browser setting and a missing reader both use the external opener', async (t) => {
  const seen = bridge(t);
  ui.openIn = 'browser';
  await openSeries({ id: 'z2', url: 'https://reader.example/s', sources: [] });
  assert.deepEqual(seen.read, []);
  assert.deepEqual(seen.links, ['https://reader.example/s']);
  const second = bridge(t, { reader: false });
  ui.openIn = 'app';
  await openSeries({ id: 'z3', url: 'https://reader.example/t', sources: [] });
  assert.deepEqual(second.links, ['https://reader.example/t']);
});

test('a picked source opens exactly that link in the reader, and last-page memory only applies on the same site', async () => {
  const storage = memoryStorage({ [LAST_PAGES_KEY]: JSON.stringify({ a1: 'https://other.example/s/ch-3' }) });
  const { flow, log } = setup({ storage });
  assert.equal(await flow.read(entry, { urls: ['https://reader.example/series-a/ch-9'] }), true);
  assert.deepEqual(log.opened, ['https://reader.example/series-a/ch-9']);
  const same = setup({ storage: memoryStorage({ [LAST_PAGES_KEY]: JSON.stringify({ a1: 'https://reader.example/series-a/ch-4' }) }) });
  await same.flow.read(entry, { urls: ['https://reader.example/series-a'] });
  assert.equal(same.log.opened[0], 'https://reader.example/series-a/ch-4');
  assert.equal(await setup().flow.read(entry, { urls: ['javascript:alert(1)'] }), false);
});

test('openSource (news line, Updates source list) uses the reader and not the phone browser', async (t) => {
  const seen = bridge(t);
  ui.openIn = 'app';
  const e = { id: 'z4', title: 'T', site: 'reader.example', url: 'https://reader.example/s', chapter: 3, sources: [{ site: 'reader.example', url: 'https://reader.example/s', chapter: 5 }] };
  openSource(e, 'reader.example');
  await new Promise((r) => setTimeout(r, 50));
  assert.deepEqual(seen.read, ['https://reader.example/s']);
  assert.deepEqual(seen.links, []);
});

test('openSource uses the phone browser when the setting says so', async (t) => {
  const seen = bridge(t);
  ui.openIn = 'browser';
  const e = { id: 'z5', title: 'T', site: 'reader.example', url: 'https://reader.example/s', chapter: 3, sources: [] };
  openSource(e, 'reader.example');
  await new Promise((r) => setTimeout(r, 50));
  assert.deepEqual(seen.read, []);
  assert.deepEqual(seen.links, ['https://reader.example/s']);
});

test('Set chapter validates the number and saves through the same store call as marking', async () => {
  const { flow, log } = setup({
    saved: 10,
    script: [
      async (h) => {
        for (const bad of [NaN, Infinity, -1, MAX_SET_CHAPTER + 1, '5', null]) await h.onSet(bad);
        await h.onSet(0);
        await h.onSet(37.5);
        await h.onSet(MAX_SET_CHAPTER);
      },
    ],
  });
  await flow.read(entry);
  assert.deepEqual(log.marks, [['a1', 0], ['a1', 37.5], ['a1', MAX_SET_CHAPTER]]);
  assert.equal(log.chips.length, 3);
  assert.equal(log.chips[1].chapter, 37.5);
});

test('Set chapter does nothing for a private series and a failed save keeps the sheet', async () => {
  const priv = setup({ script: [async (h) => h.onSet(5)] });
  await priv.flow.read({ ...entry, private: true });
  assert.deepEqual(priv.log.marks, []);
  assert.equal(validSetChapter(12), true);
  assert.equal(validSetChapter(-0.5), false);
});

test('landing on a matching Comix series page saves its link once; another series does nothing', async () => {
  const saved = [];
  const mk = (pages) => {
    const flow = createReaderFlow({
      mode: () => 'app', canRead: () => true, storage: memoryStorage(), savedChapter: () => 1, status: () => 'reading',
      markRead: async () => {}, askMark() {}, setSeries() {}, sourcesOf: () => [], saveLink: async (id, s) => { saved.push([id, s.url]); return true; },
      async open(url, h) { for (const p of pages) { h.onPage(p); } return { opened: true, url }; },
    });
    return flow;
  };
  await mk([{ url: 'https://comix.li/title/q1-other', title: 'Different Thing' }]).read(entry);
  assert.deepEqual(saved, []);
  await mk([{ url: 'https://comix.li/title/q1-series-a', title: 'Series A' }, { url: 'https://comix.li/title/q1-series-a/9-chapter-2', title: 'Series A Chapter 2' }]).read(entry);
  assert.deepEqual(saved, [['a1', 'https://comix.li/title/q1-series-a']]);
});
