// Screen rendering and store-contract integration tests (with minimal DOM stub, no browser needed).
import test from 'node:test';
import assert from 'node:assert/strict';

/** Installs tiny global DOM/browser stubs needed by screen renderers in pure Node tests. */
function installDomStubs() {
  if (globalThis.document) return;
  const noop = () => {};
  const fakeEl = () => ({
    innerHTML: '',
    textContent: '',
    value: '',
    hidden: false,
    dataset: {},
    style: { setProperty: noop, getPropertyValue: () => '' },
    classList: { toggle: noop, add: noop, remove: noop, contains: () => false },
    setAttribute: noop,
    removeAttribute: noop,
    getAttribute: () => null,
    addEventListener: noop,
    append: noop,
    remove: noop,
    focus: noop,
    querySelector: () => null,
    querySelectorAll: () => [],
    closest: () => null,
    contains: () => false,
    matches: () => false,
  });
  globalThis.document = {
    documentElement: fakeEl(),
    body: fakeEl(),
    activeElement: null,
    hidden: false,
    querySelector: () => null,
    querySelectorAll: () => [],
    createElement: () => fakeEl(),
    addEventListener: noop,
  };
  globalThis.location = { search: '' };
  globalThis.matchMedia = () => ({ matches: false, addEventListener: noop });
  globalThis.history = { replaceState: noop, pushState: noop, back: noop, go: noop };
  globalThis.addEventListener = noop;
  globalThis.scrollTo = noop;
  globalThis.scrollBy = noop;
  globalThis.innerWidth = 412;
  globalThis.innerHeight = 915;
  globalThis.CSS = { escape: (s) => String(s) };
}

installDomStubs();

const { setStore, ui } = await import('../../app/ui/router.js');
const { cardHTML, newsHTML, formatCheckedAt } = await import('../../app/ui/card.js');
const { FRAME_BUDGET_MS, firstScreenCount, libraryHTML, setChapterError } = await import('../../app/screens/library.js');
const { forYouHTML } = await import('../../app/screens/foryou.js');
const { trashHTML } = await import('../../app/screens/trash.js');
const { statsHTML, computeStats } = await import('../../app/screens/stats.js');
const { privateHTML, lockRuntime } = await import('../../app/screens/private.js');
const { firstHTML } = await import('../../app/screens/firstrun.js');
const { accountHTML } = await import('../../app/screens/account.js');
const { notifyHTML, updatesPanel } = await import('../../app/screens/updates.js');
const { sourceText } = await import('../../app/screens/edit.js');
const { demoSeedEntries } = await import('../../app/ui/demo-preview.js');

test('Set chapter explains the limit for out-of-range numbers and keeps the format hint for other input', () => {
  assert.match(setChapterError('999999999'), /999,999\.999/);
  assert.match(setChapterError('1000000.1'), /999,999\.999/);
  assert.match(setChapterError('12 and a half'), /such as 12/);
  assert.match(setChapterError('12.0001'), /such as 12/);
});

/** Builds a contract-shaped store mock for testing screens. */
function makeMockStore(overrides = {}) {
  const base = {
    entries: [
      {
        id: 'lamp',
        title: 'The Lamp <script>Keeper</script>',
        aliases: [],
        author: 'R. Aldane',
        genres: ['Mystery', 'Sea'],
        status: 'reading',
        season: null,
        url: 'javascript:alert(1)',
        site: 'Inkharbor',
        cover: 'lamp',
        newCover: '',
        chapter: 140,
        sources: [{ site: 'Inkharbor', url: 'https://inkharbor.example/lamp', chapter: 152, checkedAt: 1000 }],
        known: [],
        check: '',
        private: false,
        trashedAt: null,
        addedAt: 1000,
        updatedAt: 2000,
        version: 1,
        newCount: 12,
        highest: 152,
        disagree: false,
      },
      {
        id: 'alley',
        title: 'Halfmoon Alley',
        aliases: [],
        author: 'P. Lindqvist',
        genres: ['Mystery'],
        status: 'completed',
        season: null,
        url: 'https://inkharbor.example/alley',
        site: 'Inkharbor',
        cover: 'alley',
        newCover: '',
        chapter: 112,
        sources: [{ site: 'Inkharbor', url: 'https://inkharbor.example/alley', chapter: 112, checkedAt: Date.now() - 1000 }],
        known: [],
        check: '',
        private: false,
        trashedAt: null,
        addedAt: 500,
        updatedAt: 1500,
        version: 1,
        newCount: 0,
        highest: 112,
        disagree: false,
      },
    ],
    trash: [
      {
        id: 'gone',
        title: 'Deleted <img src=x onerror=alert(1)>',
        chapter: 10,
        cover: '',
        trashedAt: Date.now() - 5 * 864e5,
      },
    ],
    privateEntries: [],
    settings: {
      theme: 'dark',
      background: 'blank',
      bar: 'floating',
      vibration: 'normal',
      coverLimit: 100 * 1024 * 1024,
      quiet: { on: false, start: 23 * 60, end: 7 * 60 },
      icon: 'round',
      blurredSearch: null,
      sites: [{ name: 'Inkharbor', url: 'https://inkharbor.example' }],
      aiKey: '',
    },
    sync: { online: true, waiting: 0, error: null, conflicts: [] },
    undo: { seconds: 0, action: null },
    ...overrides,
  };
  return {
    get: () => base,
  };
}

test('cardHTML and newsHTML escape untrusted titles and refuse javascript: hrefs', () => {
  const s = makeMockStore().get().entries[0];
  const html = cardHTML(s);
  assert.doesNotMatch(html, /<script>/);
  assert.match(html, /&lt;script&gt;Keeper&lt;\/script&gt;/);
  assert.doesNotMatch(html, /href="javascript:/);
  assert.match(html, /href="#"/);
  assert.match(html, /12 new chapters/);
  assert.match(html, /Ch\. 152/);
  assert.match(newsHTML(makeMockStore().get().entries[1]), /Up to date/);
});

test('libraryHTML renders offline, error, conflict and empty states properly', () => {
  ui.filter = 'all';
  ui.sort = 'recent';
  ui.loading = false;

  setStore(makeMockStore({ sync: { online: false, waiting: 2, error: 'Sync paused', conflicts: [{ entryId: 'lamp' }] } }));
  const html = libraryHTML();
  assert.match(html, /You are offline/);
  assert.match(html, /Sync paused/);
  assert.match(html, /changed on two devices/);

  setStore(makeMockStore({ entries: [] }));
  assert.match(libraryHTML(), /Your library is empty\./);

  setStore(makeMockStore());
  ui.filter = 'cancelled';
  assert.match(libraryHTML(), /Nothing here with “Cancelled”\./);
  ui.filter = 'all';
});

test('privateHTML shows Locked when locked and reveals private entries only when unlocked', () => {
  ui.adult = true;
  lockRuntime.unlocked = false;
  setStore(makeMockStore({
    privateEntries: [{ id: 'priv1', title: 'Secret Title', chapter: 5, status: 'reading', url: 'https://inkharbor.example/priv', sources: [], newCount: 0, highest: 0 }],
  }));
  const lockedHtml = privateHTML();
  assert.match(lockedHtml, /Locked\./);
  assert.doesNotMatch(lockedHtml, /Secret Title/);

  lockRuntime.unlocked = true;
  const unlockedHtml = privateHTML();
  assert.match(unlockedHtml, /Screenshots are off in this section\./);
  assert.match(unlockedHtml, /Secret Title/);
  lockRuntime.unlocked = false;
});

test('trashHTML, statsHTML, forYouHTML, firstHTML, accountHTML, notifyHTML render cleanly', () => {
  setStore(makeMockStore());
  const tr = trashHTML();
  assert.doesNotMatch(tr, /<img src=x/);
  assert.match(tr, /id="trashList"[^>]*aria-busy="true"/);
  assert.match(tr, /Loading Trash/);

  const st = statsHTML();
  assert.match(st, /id="statsList"[^>]*aria-busy="true"/);
  assert.match(st, /data-stat="total">—/);
  const computed = computeStats(makeMockStore().get().entries);
  assert.equal(computed.chaptersRead, 252); // 140 + 112
  assert.equal(computed.byGenre[0][0], 'Mystery');

  ui.rec = 'ai';
  assert.match(forYouHTML(), /Add your own AI key in Settings/);
  ui.rec = 'formula';

  assert.match(firstHTML(), /What should we call you\?/);
  assert.match(accountHTML(), /mira\.reads/);
  assert.match(notifyHTML(), /1 series have new chapters/);
});

test('N12 checkState shows honest Not checked yet / Last checked wording across card, Edit and Updates', () => {
  const now = Date.UTC(2026, 11, 1, 12, 0);
  const oldReal = Date.UTC(2026, 10, 18, 12, 0);

  // Stale real check (> 24h) -> unchecked with Last checked 18 Nov, never "Up to date"
  const staleHtml = newsHTML({
    id: 'stale', chapter: 10, status: 'reading', check: '', newCount: 0, highest: 10,
    sources: [{ site: 'Inkharbor', url: 'https://inkharbor.example/stale', chapter: 10, checkedAt: oldReal }],
  }, now);
  assert.doesNotMatch(staleHtml, /Up to date/);
  assert.match(staleHtml, /Last checked <span class="nowrap">18 Nov<\/span>/);

  // Recent checkedAt without a site chapter number is NOT a check -> Not checked yet
  const noNumHtml = newsHTML({
    id: 'nonum', chapter: 10, status: 'reading', check: '', newCount: 0, highest: 0,
    sources: [{ site: 'Inkharbor', url: 'https://inkharbor.example/nonum', chapter: null, checkedAt: now - 1000 }],
  }, now);
  assert.doesNotMatch(noNumHtml, /Up to date/);
  assert.match(noNumHtml, /Not checked yet/);

  // 12-hour schedule (completed / season_ended) within 36h -> Up to date
  const freshSlowHtml = newsHTML({
    id: 'slow', chapter: 20, status: 'season_ended', check: '', newCount: 0, highest: 20,
    sources: [{ site: 'Panelyard', url: 'https://panelyard.example/slow', chapter: 20, checkedAt: now - 30 * 3600_000 }],
  }, now);
  assert.match(freshSlowHtml, /Up to date/);

  // Edit sourceText reflects unchecked / Not checked yet
  assert.equal(formatCheckedAt(oldReal), 'Last checked 18 Nov');
  assert.match(sourceText({ id: 'nonum', chapter: 5, sources: [], check: '', newCount: 0 }), /Not checked yet/);

  // Capture body passed to Updates panel via mocked document.createElement('dialog')
  const origCreate = globalThis.document.createElement;
  let lastDialogHtml = '';
  globalThis.document.createElement = (tag) => {
    const el = {
      tagName: String(tag).toUpperCase(),
      className: '',
      children: [],
      style: { setProperty: () => {}, getPropertyValue: () => '', removeProperty: () => {} },
      classList: { toggle: () => {}, add: () => {}, remove: () => {}, contains: () => false },
      dataset: {},
      scrollTop: 0,
      offsetWidth: 0,
      offsetHeight: 0,
      set innerHTML(v) { if (tag === 'dialog') lastDialogHtml = String(v); },
      get innerHTML() { return lastDialogHtml; },
      setAttribute: () => {},
      removeAttribute: () => {},
      getAttribute: () => null,
      showModal: () => {},
      close: () => {},
      append: () => {},
      remove: () => {},
      focus: () => {},
      addEventListener: () => {},
      contains: () => false,
      querySelector: () => ({
        addEventListener: () => {},
        focus: () => {},
        classList: { toggle: () => {}, add: () => {}, remove: () => {}, contains: () => false },
        style: { setProperty: () => {}, getPropertyValue: () => '' },
        dataset: {},
        querySelectorAll: () => [],
      }),
      querySelectorAll: () => [],
    };
    return el;
  };
  const origAppend = globalThis.document.body.append;
  globalThis.document.body.append = () => {};
  const origQueryAll = globalThis.document.querySelectorAll;
  globalThis.document.querySelectorAll = () => [];
  try {
    // Never-checked library must NOT say "Every series is up to date."
    setStore(makeMockStore({
      entries: [{ id: 'a', title: 'Unchecked Series', chapter: 1, status: 'reading', url: 'https://inkharbor.example/a', sources: [], check: '', newCount: 0, highest: 0 }],
    }));
    updatesPanel({ instant: true });
    assert.doesNotMatch(lastDialogHtml, /Every series is up to date/);
    assert.match(lastDialogHtml, /Not checked yet\./);

    // Genuinely up-to-date library DOES say "Every series is up to date."
    const freshTime = Date.now() - 1000;
    setStore(makeMockStore({
      entries: [{
        id: 'b', title: 'Fresh Series', chapter: 5, status: 'reading', url: 'https://inkharbor.example/b',
        sources: [{ site: 'Inkharbor', url: 'https://inkharbor.example/b', chapter: 5, checkedAt: freshTime }],
        check: '', newCount: 0, highest: 5,
      }],
    }));
    updatesPanel({ instant: true });
    assert.match(lastDialogHtml, /Every series is up to date\./);
  } finally {
    globalThis.document.createElement = origCreate;
    globalThis.document.body.append = origAppend;
    globalThis.document.querySelectorAll = origQueryAll;
  }
});

test('?many=300 generates 300 demo series and libraryHTML draws only the first screenful synchronously', () => {
  const many = demoSeedEntries(300);
  assert.equal(many.length, 300);
  const mapped = many.map((e, i) => ({ ...e, id: `m-${i}`, trashedAt: null, addedAt: i, updatedAt: i, version: 0 }));
  setStore(makeMockStore({ entries: mapped }));
  ui.filter = 'all';
  ui.sort = 'recent';
  ui.loading = false;
  const html = libraryHTML();
  const count = (html.match(/<article class="card surface"/g) || []).length;
  const initial = firstScreenCount();
  assert.ok(FRAME_BUDGET_MS >= 6 && FRAME_BUDGET_MS <= 8);
  assert.ok(initial >= 4 && initial < 16);
  assert.equal(count, initial);
});
