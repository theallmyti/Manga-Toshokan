// Tests for full disk rejections (N05), damaged saved copy recovery without deletion, demo isolation, and core UNDO_MS timing.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { UNDO_MS } from '../../app/core/undo.js';

const ROOT = fileURLToPath(new URL('../..', import.meta.url));

/** Installs interactive DOM stubs capable of tracking elements, clicks, classes, and snackbars. */
function makeTestDom() {
  const byIdMap = new Map();
  const listeners = new Map();

  /** Creates one stub element. */
  function createEl(tag = 'div') {
    const classes = new Set();
    const attrs = new Map();
    const styles = new Map();
    const children = [];
    const elListeners = new Map();
    let html = '';
    let text = '';
    const el = {
      tagName: tag.toUpperCase(),
      id: '',
      value: '',
      hidden: false,
      inert: false,
      dataset: {},
      children,
      style: {
        setProperty: (k, v) => styles.set(k, v),
        getPropertyValue: (k) => styles.get(k) || '',
      },
      classList: {
        add: (...names) => names.forEach((n) => classes.add(n)),
        remove: (...names) => names.forEach((n) => classes.delete(n)),
        toggle: (n, force) => (force === undefined ? (classes.has(n) ? classes.delete(n) : classes.add(n)) : (force ? classes.add(n) : classes.delete(n))),
        contains: (n) => classes.has(n),
      },
      set className(v) { classes.clear(); String(v).split(/\s+/).filter(Boolean).forEach((n) => classes.add(n)); },
      get className() { return [...classes].join(' '); },
      set innerHTML(v) {
        html = String(v);
        children.length = 0;
        // Parse id="retryLoad" and data-i="N" buttons when rendered for test interaction
        for (const m of html.matchAll(/<button[^>]*\bid="([^"]+)"[^>]*>/g)) {
          const btn = createEl('button');
          btn.id = m[1];
          byIdMap.set(btn.id, btn);
          children.push(btn);
        }
        for (const m of html.matchAll(/data-i="(\d+)"/g)) {
          const btn = createEl('button');
          btn.dataset.i = m[1];
          children.push(btn);
        }
      },
      get innerHTML() { return html; },
      set textContent(v) { text = String(v); },
      get textContent() { return text || html.replace(/<[^>]+>/g, ''); },
      setAttribute: (k, v) => attrs.set(k, String(v)),
      removeAttribute: (k) => attrs.delete(k),
      getAttribute: (k) => attrs.get(k) ?? null,
      addEventListener: (ev, fn) => {
        if (!elListeners.has(ev)) elListeners.set(ev, []);
        elListeners.get(ev).push(fn);
      },
      click: () => { (elListeners.get('click') || []).forEach((fn) => fn({ target: el })); },
      append: (...nodes) => nodes.forEach((n) => { children.push(n); if (n.id) byIdMap.set(n.id, n); }),
      before: () => {},
      remove: () => { el._removed = true; },
      focus: () => {},
      matches: () => false,
      closest: () => null,
      contains: () => false,
      querySelector: (sel) => {
        if (sel.startsWith('#')) return byIdMap.get(sel.slice(1)) || null;
        const dm = sel.match(/^\[data-i="(\d+)"\]$/);
        if (dm) return children.find((c) => c.dataset?.i === dm[1]) || null;
        return null;
      },
      querySelectorAll: () => [],
    };
    return el;
  }

  const rootEl = createEl('html');
  const bodyEl = createEl('body');
  const screenEl = createEl('main'); screenEl.id = 'screen';
  const snacksEl = createEl('div'); snacksEl.id = 'snacks';
  const liveEl = createEl('div'); liveEl.id = 'live';
  const backdropEl = createEl('div'); backdropEl.id = 'backdrop';
  const metaEl = createEl('meta');
  const searchEl = createEl('div'); searchEl.id = 'search'; searchEl.hidden = true;
  const hitsEl = createEl('div'); hitsEl.id = 'hits';
  [screenEl, snacksEl, liveEl, backdropEl, searchEl, hitsEl].forEach((e) => byIdMap.set(e.id, e));

  globalThis.__MANGA_SKIP_AUTOSTART__ = true;
  globalThis.document = {
    documentElement: rootEl,
    body: bodyEl,
    activeElement: bodyEl,
    hidden: false,
    createElement: (tag) => createEl(tag),
    querySelector: (sel) => {
      if (sel === 'meta[name="theme-color"]') return metaEl;
      if (sel.startsWith('#')) return byIdMap.get(sel.slice(1)) || null;
      return null;
    },
    querySelectorAll: () => [],
    addEventListener: (ev, fn) => {
      if (!listeners.has(ev)) listeners.set(ev, []);
      listeners.get(ev).push(fn);
    },
  };
  globalThis.window = globalThis;
  globalThis.location = { search: '' };
  globalThis.matchMedia = () => ({ matches: false, addEventListener: () => {} });
  globalThis.history = { replaceState: () => {}, pushState: () => {}, back: () => {}, go: () => {} };
  globalThis.addEventListener = () => {};
  globalThis.scrollTo = () => {};
  globalThis.scrollBy = () => {};
  globalThis.innerWidth = 412;
  globalThis.innerHeight = 915;
  globalThis.CSS = { escape: (s) => String(s) };
  return { rootEl, screenEl, snacksEl, byIdMap };
}

const dom = makeTestDom();
const { createStore } = await import('../../app/data/store.js');
const { makeWebStorage, startApp } = await import('../../app/start.js');
const { UNDO_SECONDS } = await import('../../app/ui/notice.js');
const { plusOne } = await import('../../app/screens/library.js');
const { state } = await import('../../app/ui/router.js');

test('makeWebStorage rejects set and remove failures instead of swallowing into memory (N05)', async () => {
  const disk = new Map();
  let full = false;
  const fakeArea = {
    getItem: (k) => disk.get(k) ?? null,
    setItem: (k, v) => {
      if (full) throw new Error('QuotaExceededError');
      disk.set(k, String(v));
    },
    removeItem: (k) => {
      if (full) throw new Error('IOError');
      disk.delete(k);
    },
  };
  const storage = makeWebStorage(fakeArea);
  await storage.set('a:k', 'ok');
  assert.equal(await storage.get('a:k'), 'ok');

  full = true;
  await assert.rejects(() => storage.set('a:k', 'fail'), /QuotaExceededError/);
  await assert.rejects(() => storage.remove('a:k'), /IOError/);
  assert.equal(await storage.get('a:k'), 'ok');
});

test('full disk during +1 rolls back store state and shows failure snackbar (N05)', async () => {
  const disk = new Map();
  let full = false;
  const storage = makeWebStorage({
    getItem: (k) => disk.get(k) ?? null,
    setItem: (k, v) => {
      if (full) throw new Error('QuotaExceededError');
      disk.set(k, String(v));
    },
    removeItem: (k) => disk.delete(k),
  });
  const api = {
    push: async () => ({ ok: true }),
    pull: async () => ({ changes: [], cursor: 1 }),
  };
  let idSeq = 0;
  const store = createStore({ account: 'u-full', storage, api, clock: () => 1000, ids: () => `id-${++idSeq}` });
  await store.load();
  const added = await store.add({ title: 'Test Manga', chapter: 5, status: 'reading', url: 'https://inkharbor.example/test', site: 'Inkharbor' });
  const entryId = typeof added === 'string' ? added : added.id;

  await startApp({ account: 'u-full', store, demo: false, skipGlobalListeners: true });
  assert.equal(state().entries[0].chapter, 5);

  dom.snacksEl.children.length = 0;
  full = true;
  await plusOne(entryId);

  assert.equal(state().entries[0].chapter, 5, 'chapter must roll back when disk is full');
  const errSnack = dom.snacksEl.children.find((s) => s.textContent.includes('Could not save'));
  assert.ok(errSnack, 'UI must show save-failure snackbar');
});

test('damaged saved copy shows error screen with Try again, deletes nothing, and recovers on retry', async () => {
  const key = 'u-bad:library:v1';
  const disk = new Map([[key, '{not-valid-json']]);
  let writes = 0;
  let deletes = 0;
  const storage = {
    async get(k) { return disk.get(k) ?? null; },
    async set(k, v) { writes++; disk.set(k, v); },
    async remove(k) { deletes++; disk.delete(k); },
  };
  const api = {
    push: async () => ({ ok: true }),
    pull: async () => ({ changes: [], cursor: 1 }),
  };

  const ok = await startApp({ account: 'u-bad', storage, api, demo: false, skipGlobalListeners: true });
  assert.equal(ok, false);
  assert.equal(writes, 0, 'must not overwrite damaged saved copy');
  assert.equal(deletes, 0, 'must not delete damaged saved copy');
  assert.equal(dom.rootEl.classList.contains('solo'), true);
  assert.match(dom.screenEl.innerHTML, /Could not open your library/);
  assert.match(dom.screenEl.innerHTML, /Nothing was deleted/);
  const retryBtn = dom.byIdMap.get('retryLoad');
  assert.ok(retryBtn, 'Try again button must be present');

  // Now simulate storage becoming readable again (e.g. transient read error or repaired file)
  disk.delete(key);
  retryBtn.click();
  await new Promise((r) => setTimeout(r, 20));
  assert.equal(dom.rootEl.classList.contains('solo'), false);
  assert.match(dom.screenEl.innerHTML, /Manga Toshokan/);
});

test('start.js has no fallback store or demo fixtures and Undo timing comes from core/undo.js', () => {
  const startCode = readFileSync(fileURLToPath(new URL('../../app/start.js', import.meta.url)), 'utf8');
  assert.doesNotMatch(startCode, /createFallbackStore/);
  assert.doesNotMatch(startCode, /demoSeedEntries/);
  assert.equal(UNDO_SECONDS, Math.ceil(UNDO_MS / 1000));
});
