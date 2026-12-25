// Performance & perceived-speed tests: pull rAF coalescing, time-budgeted library chunks,
// viewport-prioritized kept covers + 2:3 placeholders, and 500ms-delayed Library / For You / Search skeletons.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = fileURLToPath(new URL('../..', import.meta.url));

/** Creates a lightweight DOM test environment with controllable rAF, performance.now, IntersectionObserver, and Capacitor stubs. */
function installPerfDom() {
  const byIdMap = new Map();
  const docListeners = new Map();
  const rafQueue = [];
  let nextRafId = 1;
  let clockMs = 0;
  let reducedMotion = false;
  const animRecords = [];

  /** Tracks property/style mutations for pull coalescing and DOM counting checks. */
  function createEl(tag = 'div') {
    const attrs = new Map();
    const styles = new Map();
    const classSet = new Set();
    const children = [];
    const elListeners = new Map();
    let html = '';
    let text = '';
    let styleWrites = 0;
    let animCounter = 0;
    const styleObj = {
      _transition: '',
      _transform: '',
      _minHeight: '',
      get transition() { return this._transition; },
      set transition(v) { styleWrites += 1; this._transition = v; },
      get transform() { return this._transform; },
      set transform(v) { styleWrites += 1; this._transform = v; },
      get minHeight() { return this._minHeight; },
      set minHeight(v) { styleWrites += 1; this._minHeight = v; },
      setProperty(k, v) { styleWrites += 1; styles.set(k, String(v)); },
      removeProperty(k) { styleWrites += 1; styles.delete(k); },
      getPropertyValue(k) { return styles.get(k) || ''; },
    };

    const el = {
      tagName: String(tag).toUpperCase(),
      id: '',
      value: '',
      hidden: false,
      inert: false,
      isConnected: true,
      scrollTop: 0,
      scrollHeight: 600,
      clientHeight: 600,
      offsetWidth: 412,
      offsetHeight: 320,
      dataset: {},
      children,
      parentElement: null,
      get _styleWrites() { return styleWrites; },
      resetStyleWrites() { styleWrites = 0; },
      animate(keyframes, options) {
        const rec = {
          id: ++animCounter,
          target: el.id || el.className || el.tagName,
          keyframes,
          options,
          cancelled: false,
          cancel() { this.cancelled = true; },
        };
        animRecords.push(rec);
        return rec;
      },
      classList: {
        add: (...names) => names.filter(Boolean).forEach((n) => classSet.add(n)),
        remove: (...names) => names.filter(Boolean).forEach((n) => classSet.delete(n)),
        toggle: (n, f) => {
          const on = f === undefined ? !classSet.has(n) : Boolean(f);
          if (on) classSet.add(n); else classSet.delete(n);
        },
        contains: (n) => classSet.has(n),
      },
      get className() { return [...classSet].join(' '); },
      set className(v) {
        classSet.clear();
        String(v || '').split(/\s+/).filter(Boolean).forEach((n) => classSet.add(n));
      },
      style: styleObj,
      set innerHTML(v) {
        html = String(v);
        children.length = 0;
        const stack = [el];
        const voidTags = new Set(['input', 'img', 'br', 'hr', 'use', 'path', 'circle', 'rect']);
        let lastIdx = 0;
        for (const m of html.matchAll(/<(\/?)([a-z0-9]+)\b([^>]*)>/gi)) {
          const top = stack[stack.length - 1];
          if (m.index > lastIdx && top !== el) {
            const chunk = html.slice(lastIdx, m.index).replace(/<[^>]+>/g, '');
            if (chunk) top._rawText = (top._rawText || '') + chunk;
          }
          lastIdx = m.index + m[0].length;
          const closing = Boolean(m[1]);
          const tagName = m[2].toLowerCase();
          if (closing) {
            if (stack.length > 1 && stack[stack.length - 1].tagName === tagName.toUpperCase()) stack.pop();
            continue;
          }
          const parent = stack[stack.length - 1];
          const ch = createEl(tagName);
          const idM = m[3].match(/\bid="([^"]+)"/i);
          const clsM = m[3].match(/\bclass="([^"]+)"/i);
          const busyM = m[3].match(/\baria-busy="([^"]+)"/i);
          for (const dm of m[3].matchAll(/\bdata-([a-z0-9-]+)="([^"]*)"/gi)) {
            const dk = dm[1].replace(/-([a-z])/g, (_, c) => c.toUpperCase());
            ch.dataset[dk] = dm[2];
          }
          if (idM) { ch.id = idM[1]; byIdMap.set(ch.id, ch); }
          if (clsM) ch.className = clsM[1];
          if (busyM) ch.setAttribute('aria-busy', busyM[1]);
          ch.parentElement = parent;
          parent.children.push(ch);
          if (!voidTags.has(tagName) && !m[3].trim().endsWith('/')) stack.push(ch);
        }
      },
      get innerHTML() { return html; },
      set textContent(v) { text = String(v); el._rawText = ''; },
      get textContent() { return text || el._rawText || ''; },
      setAttribute: (k, v) => attrs.set(k, String(v)),
      removeAttribute: (k) => attrs.delete(k),
      getAttribute: (k) => attrs.get(k) ?? null,
      addEventListener(ev, fn) {
        if (!elListeners.has(ev)) elListeners.set(ev, []);
        elListeners.get(ev).push(fn);
      },
      removeEventListener: () => {},
      showModal() { el.open = true; },
      close() { el.open = false; },
      append(...nodes) {
        for (const n of nodes) {
          if (n.parentElement?.children) {
            const oldIdx = n.parentElement.children.indexOf(n);
            if (oldIdx >= 0) n.parentElement.children.splice(oldIdx, 1);
          }
          children.push(n);
          n.parentElement = el;
          n.isConnected = true;
          if (n.id) byIdMap.set(n.id, n);
        }
      },
      before: () => {},
      replaceWith(node) { el._replacedWith = node; },
      remove() {
        el.isConnected = false;
        const idx = el.parentElement?.children?.indexOf(el) ?? -1;
        if (idx >= 0) el.parentElement.children.splice(idx, 1);
      },
      focus: () => {},
      contains: (other) => Boolean(other && (other === el || children.includes(other) || children.some((c) => c.contains?.(other)))),
      closest: () => null,
      matches: () => false,
      getBoundingClientRect: () => ({ left: 0, top: 0, width: 300, height: 52, bottom: 52 }),
      querySelector(sel) {
        return this.querySelectorAll(sel)[0] || null;
      },
      querySelectorAll(sel) {
        if (sel.startsWith('#') && !sel.includes(' ')) {
          const hit = byIdMap.get(sel.slice(1));
          return hit && el.contains(hit) ? [hit] : [];
        }
        const out = [];
        const walk = (node) => {
          for (const ch of node.children || []) {
            if (sel === 'img[data-kept]' && ch.tagName === 'IMG' && ch.dataset?.kept) out.push(ch);
            else if (sel === '.swatch[data-bg-key]' && ch.classList.contains('swatch') && ch.dataset?.bgKey) out.push(ch);
            else if (sel.startsWith('[data-')) {
              const m = sel.match(/^\[data-([a-z0-9-]+)="([^"]*)"\]$/i);
              if (m) {
                const dk = m[1].replace(/-([a-z])/g, (_, c) => c.toUpperCase());
                if (ch.dataset?.[dk] === m[2]) out.push(ch);
              }
            } else if (/^[a-z0-9]+$/i.test(sel) && ch.tagName === sel.toUpperCase()) {
              out.push(ch);
            } else if (sel.startsWith('.') && ch.classList.contains(sel.slice(1))) out.push(ch);
            walk(ch);
          }
        };
        walk(el);
        return out;
      },
    };
    return el;
  }

  const rootEl = createEl('html');
  const bodyEl = createEl('body');
  const screenEl = createEl('main'); screenEl.id = 'screen';
  const dockEl = createEl('div'); dockEl.id = 'dock';
  const searchEl = createEl('div'); searchEl.id = 'search'; searchEl.hidden = true;
  const searchInputEl = createEl('input'); searchInputEl.id = 'searchInput';
  const resultsEl = createEl('div'); resultsEl.id = 'results';
  const hitsEl = createEl('div'); hitsEl.id = 'hits';
  const snacksEl = createEl('div'); snacksEl.id = 'snacks';
  const liveEl = createEl('div'); liveEl.id = 'live';
  const backdropEl = createEl('div'); backdropEl.id = 'backdrop';
  resultsEl.append(hitsEl);
  searchEl.append(searchInputEl, resultsEl);
  [screenEl, dockEl, searchEl, snacksEl, liveEl, backdropEl].forEach((e) => {
    if (e.id) byIdMap.set(e.id, e);
    if (!e.parentElement) bodyEl.append(e);
  });

  const doc = {
    documentElement: rootEl,
    body: bodyEl,
    scrollingElement: { scrollTop: 0 },
    activeElement: bodyEl,
    hidden: false,
    createElement: (t) => createEl(t),
    getElementById: (id) => byIdMap.get(id) || null,
    querySelector: (sel) => {
      if (sel.startsWith('#') && !sel.includes(' ')) return byIdMap.get(sel.slice(1)) || null;
      return doc.querySelectorAll(sel)[0] || null;
    },
    querySelectorAll: (sel) => bodyEl.querySelectorAll(sel),
    addEventListener(ev, fn) {
      if (!docListeners.has(ev)) docListeners.set(ev, []);
      docListeners.get(ev).push(fn);
    },
    removeEventListener: () => {},
    dispatch(ev, obj = {}) {
      const list = docListeners.get(ev) || [];
      return Promise.all(list.map((fn) => fn({ preventDefault: () => {}, stopPropagation: () => {}, ...obj })));
    },
    dispatchCapture(ev, target) {
      const list = docListeners.get(ev) || [];
      list.forEach((fn) => fn({ target }));
    },
  };

  globalThis.__MANGA_SKIP_AUTOSTART__ = true;
  globalThis.document = doc;
  globalThis.window = globalThis;
  globalThis.location = { search: '' };
  globalThis.matchMedia = (q) => ({
    matches: q.includes('prefers-reduced-motion') ? reducedMotion : false,
    addEventListener: () => {},
  });
  globalThis.history = { replaceState: () => {}, pushState: () => {}, back: () => {}, go: () => {} };
  globalThis.addEventListener = () => {};
  globalThis.removeEventListener = () => {};
  globalThis.scrollY = 0;
  globalThis.scrollTo = () => {};
  globalThis.scrollBy = () => {};
  globalThis.innerWidth = 412;
  globalThis.innerHeight = 915;
  globalThis.CSS = { escape: (s) => String(s) };
  globalThis.getComputedStyle = (el) => el.style;
  globalThis.performance = { now: () => clockMs };
  globalThis.requestAnimationFrame = (fn) => {
    const id = nextRafId++;
    rafQueue.push({ id, fn, cancelled: false });
    return id;
  };
  globalThis.cancelAnimationFrame = (id) => {
    const item = rafQueue.find((q) => q.id === id);
    if (item) item.cancelled = true;
  };

  return {
    doc,
    rootEl,
    bodyEl,
    screenEl,
    hitsEl,
    byIdMap,
    createEl,
    setReducedMotion(v) { reducedMotion = Boolean(v); },
    animRecords,
    setClock(ms) { clockMs = ms; },
    advanceClock(ms) { clockMs += ms; },
    flushRaf() {
      const batch = rafQueue.splice(0, rafQueue.length);
      let ran = 0;
      for (const item of batch) {
        if (!item.cancelled) {
          ran += 1;
          item.fn(clockMs);
        }
      }
      return ran;
    },
    pendingRafCount() {
      return rafQueue.filter((q) => !q.cancelled).length;
    },
  };
}

const env = installPerfDom();
const { wirePull } = await import('../../app/ui/pull.js');
const { COVER_ROOT_MARGIN, coverHTML, replaceBrokenCover, viewDistance, wireCoverErrors, wireKeptCovers } = await import('../../app/ui/covers.js');
const { forYouSkeletonHTML, searchSkeletonHTML } = await import('../../app/ui/skeleton.js');
const { FRAME_BUDGET_MS, firstScreenCount, libraryHTML, registerLibrary, refreshList, scheduleListChunks, ensureCard } = await import('../../app/screens/library.js');
const { FOR_YOU_SKELETON_DELAY_MS, forYouHTML, registerForYou } = await import('../../app/screens/foryou.js');
const { SEARCH_SKELETON_DELAY_MS, registerSearch, showBest, showHits, startSearch, endSearch } = await import('../../app/screens/search.js');
const { registerSettings, settingsPanel } = await import('../../app/screens/settings.js');
const { registerStats } = await import('../../app/screens/stats.js');
const { registerTrash } = await import('../../app/screens/trash.js');
const { registerAccount } = await import('../../app/screens/account.js');
const { setStore, render, showScreen, go, SCREEN_TRANSITION_MS, ui } = await import('../../app/ui/router.js');
const { closeAll } = await import('../../app/ui/panel.js');
const { demoSeedEntries } = await import('../../app/ui/demo-preview.js');

registerLibrary();
registerForYou();
registerSearch();
registerSettings();
registerStats();
registerTrash();
registerAccount();

/** Gives a pull gesture its own listeners while reusing the test DOM and frame clock. */
function pullDocument() {
  return {
    ...env.doc,
    _listeners: new Map(),
    addEventListener(ev, fn) {
      if (!this._listeners.has(ev)) this._listeners.set(ev, []);
      this._listeners.get(ev).push(fn);
    },
    dispatch(ev, obj = {}) {
      const list = this._listeners.get(ev) || [];
      return Promise.all(list.map((fn) => fn({ preventDefault: () => {}, ...obj })));
    },
  };
}

test('pull.js coalesces touchmove style writes, cancels stale frames and falls back to its original timing', async () => {
  const pullDoc = pullDocument();
  let refreshed = 0;
  wirePull(pullDoc, async () => { refreshed += 1; }, () => false);
  const tip = env.byIdMap.get('pull');
  assert.ok(tip);
  env.screenEl.resetStyleWrites();
  tip.resetStyleWrites();

  // Normal scroll moves below threshold (dy <= 10) must not write styles
  await pullDoc.dispatch('touchstart', { touches: [{ clientX: 100, clientY: 100 }], target: env.screenEl });
  await pullDoc.dispatch('touchmove', { touches: [{ clientX: 100, clientY: 105 }] });
  assert.equal(env.screenEl._styleWrites, 0);
  assert.equal(tip._styleWrites, 0);
  assert.equal(env.pendingRafCount(), 0);

  // Burst of 5 touchmove events in one frame coalesces into a single rAF write
  await pullDoc.dispatch('touchmove', { touches: [{ clientX: 100, clientY: 130 }] });
  await pullDoc.dispatch('touchmove', { touches: [{ clientX: 100, clientY: 160 }] });
  await pullDoc.dispatch('touchmove', { touches: [{ clientX: 100, clientY: 190 }] });
  await pullDoc.dispatch('touchmove', { touches: [{ clientX: 100, clientY: 220 }] });
  await pullDoc.dispatch('touchmove', { touches: [{ clientX: 100, clientY: 250 }] });
  assert.equal(env.screenEl._styleWrites, 0, 'no style writes before animation frame');
  assert.equal(tip._styleWrites, 0, 'no tip style writes before animation frame');
  assert.equal(env.pendingRafCount(), 1, 'at most one rAF queued for the burst');

  env.flushRaf();
  // Frame 1 writes transition='none', transform='translateY(75px)' (2 writes on #screen) and --p (1 on #pull)
  assert.equal(env.screenEl.style.transform, 'translateY(75px)');
  assert.equal(env.screenEl.style.transition, 'none');
  assert.equal(env.screenEl._styleWrites, 2);
  assert.equal(tip._styleWrites, 1);

  // Frame 2 does NOT rewrite transition because it is already 'none'
  env.screenEl.resetStyleWrites();
  tip.resetStyleWrites();
  await pullDoc.dispatch('touchmove', { touches: [{ clientX: 100, clientY: 270 }] });
  env.flushRaf();
  assert.equal(env.screenEl.style.transform, 'translateY(85px)');
  assert.equal(env.screenEl._styleWrites, 1, 'only transform written when transition is already none');

  // Releasing with a pending queued move cancels the pending rAF so stale drag never overwrites refresh settle
  await pullDoc.dispatch('touchmove', { touches: [{ clientX: 100, clientY: 290 }] });
  assert.equal(env.pendingRafCount(), 1);
  const endPromise = pullDoc.dispatch('touchend');
  assert.equal(env.pendingRafCount(), 0, 'pending rAF cancelled on touchend');
  assert.equal(env.screenEl.style.transform, 'translateY(76px)');
  assert.equal(env.screenEl.style.transition, 'transform .25s ease');
  await endPromise;
  assert.equal(refreshed, 1);
  assert.equal(env.screenEl.style.transform, '');

  // touchcancel with a queued rAF cancels the frame and resets state
  await pullDoc.dispatch('touchstart', { touches: [{ clientX: 100, clientY: 100 }], target: env.screenEl });
  await pullDoc.dispatch('touchmove', { touches: [{ clientX: 100, clientY: 150 }] });
  assert.equal(env.pendingRafCount(), 1);
  await pullDoc.dispatch('touchcancel');
  assert.equal(env.pendingRafCount(), 0);
  assert.equal(env.screenEl.style.transform, '');
});

test('pull.js reads release timing once and refreshes without moving the page under reduced motion', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const pullDoc = pullDocument();
  const page = env.screenEl;
  let reads = 0;
  let refreshed = 0;
  t.mock.method(globalThis, 'getComputedStyle', (host) => {
    assert.equal(host, page);
    reads += 1;
    return { getPropertyValue: (key) => ({ '--dur-normal': ' 220ms ', '--ease-out': ' ease-out ' })[key] ?? '' };
  });
  t.after(() => env.setReducedMotion(false));
  wirePull(pullDoc, async () => { refreshed += 1; }, () => false);
  const tip = env.byIdMap.get('pull');

  for (const reduced of [false, true]) {
    env.setReducedMotion(reduced);
    await pullDoc.dispatch('touchstart', { touches: [{ clientX: 100, clientY: 100 }], target: page });
    await pullDoc.dispatch('touchmove', { touches: [{ clientX: 100, clientY: 260 }] });
    env.flushRaf();
    assert.equal(page.style.transform, reduced ? '' : 'translateY(80px)');
    assert.equal(tip.classList.contains('show'), true);
    assert.equal(reads, Number(reduced));

    const end = pullDoc.dispatch('touchend');
    assert.equal(page.style.transition, reduced ? 'none' : 'transform 220ms ease-out');
    assert.equal(page.style.transform, reduced ? '' : 'translateY(76px)');
    assert.equal(tip.classList.contains('busy'), true);
    t.mock.timers.tick(600);
    await end;
    assert.equal(page.style.transform, '');
    assert.equal(tip.classList.contains('show'), false);
    assert.equal(reads, 1);
  }
  assert.equal(refreshed, 2);
});

test('library.js renders first screenful synchronously and budgets remaining chunks by performance.now()', () => {
  const many = demoSeedEntries(60).map((e, i) => ({
    ...e,
    id: `perf-${i}`,
    trashedAt: null,
    addedAt: i,
    updatedAt: i,
    version: 0,
  }));
  setStore({
    get: () => ({
      entries: many,
      trash: [],
      privateEntries: [],
      settings: { theme: 'dark', background: 'blank', bar: 'floating', sites: [] },
      sync: { online: true, waiting: 0, error: null, conflicts: [] },
      undo: { seconds: 0, action: null },
    }),
  });
  ui.screen = 'library';
  ui.filter = 'all';
  ui.sort = 'recent';
  ui.loading = false;

  const visibleCount = many.filter((e) => !e.private).length;

  // Instrument performance.now() to advance 3.5 ms per card parsed -> 2 cards fit inside 7 ms budget per frame
  const origNow = globalThis.performance.now;
  let simTime = 0;
  globalThis.performance.now = () => {
    simTime += 3.5;
    return simTime;
  };
  try {
    render(0);
    const listEl = env.byIdMap.get('list');
    assert.ok(listEl);
    const initialCount = listEl.children.length;
    assert.equal(initialCount, firstScreenCount(), 'only initial screenful rendered synchronously');
    assert.ok(initialCount < 10);
    assert.equal(listEl.style.minHeight, `${visibleCount * 338}px`, 'scroll height reserved while chunking');

    // Flush one frame: 2 cards fit inside 7ms budget
    env.flushRaf();
    assert.equal(listEl.children.length, initialCount + 2, 'frame budget caps nodes appended per frame');
    assert.equal(env.pendingRafCount(), 1);

    // Drain remaining frames
    let guard = 0;
    while (env.pendingRafCount() > 0 && guard++ < 100) env.flushRaf();
    assert.equal(listEl.children.length, visibleCount, 'all visible cards eventually mounted');
    assert.equal(listEl.style.minHeight, '', 'minHeight cleared once all cards mount');

    // Filtered refresh that fits in first screenful clears stale minHeight
    listEl.style.minHeight = '9999px';
    ui.filter = 'cancelled';
    refreshList();
    assert.equal(listEl.style.minHeight, '');
  } finally {
    globalThis.performance.now = origNow;
    ui.filter = 'all';
  }
});

test('library.js ensureCard and targetScroll restore mount needed cards synchronously without disturbing existing ones', () => {
  const many = demoSeedEntries(40).map((e, i) => ({
    ...e,
    id: `scroll-${i}`,
    trashedAt: null,
    addedAt: 40 - i,
    updatedAt: 40 - i,
    version: 0,
  }));
  setStore({
    get: () => ({
      entries: many,
      trash: [],
      privateEntries: [],
      settings: { theme: 'dark', background: 'blank', bar: 'floating', sites: [] },
      sync: { online: true, waiting: 0, error: null, conflicts: [] },
      undo: { seconds: 0, action: null },
    }),
  });
  ui.screen = 'library';
  ui.filter = 'all';
  ui.sort = 'recent';
  ui.loading = false;

  render(3500);
  const listEl = env.byIdMap.get('list');
  assert.ok(listEl.children.length >= 14, 'targetScroll mounts viewport cards synchronously before scrollTo');
  while (env.pendingRafCount() > 0) env.flushRaf();

  // Re-render at top and ensureCard mounts a distant card on demand
  render(0);
  const firstChild = listEl.children[0];
  ensureCard('scroll-30');
  assert.equal(listEl.children[0], firstChild, 'existing first card node is preserved in place');
  assert.ok(listEl.children.length >= 31);
  while (env.pendingRafCount() > 0) env.flushRaf();
});

test('Library stays blank while loading, shows the skeleton after ~500 ms, and never the empty state', (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  setStore({
    get: () => ({
      entries: [],
      trash: [],
      privateEntries: [],
      settings: { theme: 'dark', background: 'blank', bar: 'floating', sites: [] },
      sync: { online: true, waiting: 0, error: null, conflicts: [] },
      undo: { seconds: 0, action: null },
    }),
  });
  ui.screen = 'library';
  ui.filter = 'all';
  ui.loading = true;
  try {
    render(0);
    assert.doesNotMatch(env.screenEl.innerHTML, /\bskel\b|Your library is empty/);
    assert.equal(env.byIdMap.get('list').innerHTML, '');
    assert.equal(env.byIdMap.get('list').getAttribute('aria-busy'), 'true');

    // A redraw part-way does not start the wait again.
    t.mock.timers.tick(300);
    render(0);
    t.mock.timers.tick(199);
    assert.equal(env.byIdMap.get('list').innerHTML, '');
    refreshList();
    assert.equal(env.byIdMap.get('list').innerHTML, '');
    t.mock.timers.tick(1);
    assert.match(env.byIdMap.get('list').innerHTML, /\bskel\b/);

    ui.loading = false;
    render(0);
    assert.match(env.screenEl.innerHTML, /Your library is empty/);
    assert.doesNotMatch(env.screenEl.innerHTML, /\bskel\b/);

    // A fast load never shows the skeleton.
    ui.loading = true;
    render(0);
    ui.loading = false;
    render(0);
    t.mock.timers.tick(600);
    assert.doesNotMatch(env.byIdMap.get('list').innerHTML, /\bskel\b/);
  } finally {
    ui.loading = false;
  }
});

test('covers.js uses tighter margin, prioritizes visible covers first, keeps decoding=async, and toggles bone placeholder', async (t) => {
  assert.equal(COVER_ROOT_MARGIN, '400px 0px');

  // Verify viewDistance computes 0 for visible, positive for above/below viewport
  assert.equal(viewDistance({ boundingClientRect: { top: 100, bottom: 300 }, rootBounds: { top: 0, bottom: 915 } }), 0);
  assert.equal(viewDistance({ boundingClientRect: { top: 1100, bottom: 1300 }, rootBounds: { top: 0, bottom: 915 } }), 185);
  assert.equal(viewDistance({ boundingClientRect: { top: -250, bottom: -50 }, rootBounds: { top: 0, bottom: 915 } }), 50);

  // coverHTML adds bone placeholder + decoding="async" for cover/mini, not art
  const coverHtml = coverHTML({ title: 'Test', cover: 'https://covers.example/a.jpg' });
  assert.match(coverHtml, /class="cover bone"/);
  assert.match(coverHtml, /decoding="async"/);
  assert.match(coverHtml, /width="400" height="600"/);
  const miniHtml = coverHTML({ title: 'Test', cover: 'https://covers.example/a.jpg' }, 'mini');
  assert.match(miniHtml, /class="mini bone"/);
  const artHtml = coverHTML({ title: 'Test', cover: 'https://covers.example/a.jpg' }, 'art');
  assert.match(artHtml, /class="art"/);
  assert.doesNotMatch(artHtml, /\bbone\b/);

  // wireCoverErrors drops bone on load and strips bone when turning broken image into .dead
  wireCoverErrors(env.doc);
  const okImg = env.createEl('img');
  okImg.className = 'cover bone';
  env.doc.dispatchCapture('load', okImg);
  assert.equal(okImg.classList.contains('bone'), false);

  const badImg = env.createEl('img');
  badImg.className = 'cover bone';
  replaceBrokenCover(badImg);
  assert.equal(badImg._replacedWith.className, 'cover dead');
  const badMini = env.createEl('img');
  badMini.className = 'mini bone';
  replaceBrokenCover(badMini);
  assert.equal(badMini._replacedWith.className, 'mini dead');

  // wireKeptCovers requests visible covers before offscreen margin covers
  const order = [];
  let ioCallback = null;
  let ioOpts = null;
  const origIO = globalThis.IntersectionObserver;
  const origMO = globalThis.MutationObserver;
  globalThis.Capacitor = {
    getPlatform: () => 'android',
    convertFileSrc: (p) => `local:${p}`,
    Plugins: {
      MangaCovers: {
        get: async ({ url }) => {
          order.push(url);
          return { path: `/cached/${order.length}.jpg` };
        },
      },
    },
  };
  globalThis.IntersectionObserver = class {
    constructor(cb, opts) {
      ioCallback = cb;
      ioOpts = opts;
    }
    observe() {}
    unobserve() {}
  };
  globalThis.MutationObserver = class {
    observe() {}
  };
  t.after(() => {
    delete globalThis.Capacitor;
    globalThis.IntersectionObserver = origIO;
    globalThis.MutationObserver = origMO;
  });

  wireKeptCovers(env.doc, () => 100 * 1024 * 1024);
  assert.deepEqual(ioOpts, { rootMargin: COVER_ROOT_MARGIN });

  const offscreenFar = env.createEl('img');
  offscreenFar.dataset.kept = 'https://covers.example/far.jpg';
  const offscreenNear = env.createEl('img');
  offscreenNear.dataset.kept = 'https://covers.example/near.jpg';
  const visible = env.createEl('img');
  visible.dataset.kept = 'https://covers.example/visible.jpg';
  const detached = env.createEl('img');
  detached.isConnected = false;
  detached.dataset.kept = 'https://covers.example/detached.jpg';

  ioCallback([
    { isIntersecting: true, target: offscreenFar, boundingClientRect: { top: 1250, bottom: 1490 }, rootBounds: { top: 0, bottom: 915 } },
    { isIntersecting: true, target: detached, boundingClientRect: { top: 1000, bottom: 1240 }, rootBounds: { top: 0, bottom: 915 } },
    { isIntersecting: true, target: visible, boundingClientRect: { top: 180, bottom: 420 }, rootBounds: { top: 0, bottom: 915 } },
    { isIntersecting: true, target: offscreenNear, boundingClientRect: { top: 960, bottom: 1200 }, rootBounds: { top: 0, bottom: 915 } },
  ]);

  await new Promise((r) => setTimeout(r, 20));
  assert.deepEqual(order, [
    'https://covers.example/visible.jpg',
    'https://covers.example/near.jpg',
    'https://covers.example/far.jpg',
  ]);
  assert.equal(visible.loading, 'eager');
  assert.equal(visible.src, 'local:/cached/1.jpg');
  assert.equal(detached.src, undefined);
});

test('cover placeholders survive redraw and recover on reconnect, foreground, and explicit refresh wakes', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  env.setClock(0);
  t.after(() => env.setClock(0));
  const events = new EventTarget();
  const view = Object.assign(new EventTarget(), { navigator: { onLine: false } });
  const probes = [];
  let mounted;
  const doc = {
    defaultView: view,
    hidden: false,
    addEventListener: events.addEventListener.bind(events),
    querySelectorAll: () => mounted?.dataset.coverRetry ? [mounted] : [],
    createElement(tag) {
      const el = env.createEl(tag);
      if (tag === 'img') probes.push(el);
      return el;
    },
  };
  const refresh = wireCoverErrors(doc);
  /** Fires the capture listener for a cover and remounts its generated placeholder as a screen redraw would. */
  function fail(url) {
    const img = env.createEl('img');
    img.className = 'cover bone';
    img.ownerDocument = doc;
    img.setAttribute('src', url);
    const event = new Event('error');
    Object.defineProperty(event, 'target', { value: img });
    events.dispatchEvent(event);
    assert.equal(img._replacedWith.dataset.coverRetry, url);
    const afterRender = env.createEl('div');
    afterRender.innerHTML = coverHTML({ cover: url });
    mounted = afterRender.children[0];
    assert.equal(mounted.tagName, 'DIV');
    assert.equal(mounted.className, 'cover dead');
  }

  for (const [i, trigger] of ['online', 'visibilitychange', 'refresh'].entries()) {
    doc.hidden = trigger === 'visibilitychange';
    view.navigator.onLine = doc.hidden;
    const url = `https://covers.example/recover-${i}.jpg`;
    fail(url);
    // A pull must not wait out the 2 s backoff; 250 ms only clears the gap between starts.
    const wait = trigger === 'refresh' ? 250 : 2_000;
    env.advanceClock(wait);
    t.mock.timers.tick(wait);
    assert.equal(probes.length, i);

    doc.hidden = false;
    view.navigator.onLine = true;
    if (trigger === 'online') view.dispatchEvent(new Event('online'));
    if (trigger === 'visibilitychange') events.dispatchEvent(new Event('visibilitychange'));
    if (trigger === 'refresh') refresh();
    t.mock.timers.tick(0);
    await Promise.resolve();
    assert.equal(probes.length, i + 1);
    const probe = probes.at(-1);
    assert.equal(probe.src, url);
    assert.equal(probe.referrerPolicy, 'no-referrer');
    probe.onload();
    await Promise.resolve();
    await Promise.resolve();
    assert.equal(mounted._replacedWith, probe);
    assert.equal(probe.className, 'cover');
    assert.match(coverHTML({ cover: url }), /<img/);
  }
});

test('For You skeleton matches layout, disables shimmer under reduced motion, and delays ~500 ms to skip fast loads', async () => {
  const fySkel = forYouSkeletonHTML('<script>bad</script>');
  assert.match(fySkel, /role="status">&lt;script&gt;bad&lt;\/script&gt;/);
  assert.match(fySkel, /class="feature surface skel"/);
  assert.equal((fySkel.match(/class="feature surface skel"/g) || []).length, 3);
  assert.match(fySkel, /class="skeleton-art bone"/);
  assert.match(fySkel, /class="swipe-rail"/);

  const baseCss = readFileSync(join(ROOT, 'app/styles/base.css'), 'utf8');
  assert.match(baseCss, /@media\s*\(prefers-reduced-motion:\s*reduce\)[\s\S]*?\.skel\s+\.bone\s*\{\s*animation:\s*none;/);

  assert.equal(FOR_YOU_SKELETON_DELAY_MS, 500);
  setStore({
    get: () => ({
      entries: [],
      trash: [],
      privateEntries: [],
      settings: { theme: 'dark', background: 'blank', bar: 'floating', sites: [], aiKey: '' },
      sync: { online: true, waiting: 0, error: null, conflicts: [] },
      undo: { seconds: 0, action: null },
    }),
  });
  ui.rec = 'formula';
  ui.suggestions = [];
  ui.suggestionsLoading = true;
  showScreen('foryou');

  // Under 500 ms: nothing visual shown yet inside #forYouSkel
  const slotFast = env.byIdMap.get('forYouSkel');
  assert.ok(slotFast);
  assert.equal(slotFast.getAttribute('aria-busy'), 'true');
  assert.equal(slotFast.innerHTML, '');

  // Fast load resolves at 40 ms -> skeleton never flashes
  await new Promise((r) => setTimeout(r, 40));
  ui.suggestionsLoading = false;
  render();
  await new Promise((r) => setTimeout(r, 560));
  assert.doesNotMatch(env.screenEl.innerHTML, /\bskel\b/);

  // Slow load (>= 500 ms) reveals skeleton, then clears when suggestions finish
  ui.suggestionsLoading = true;
  render();
  assert.equal(env.byIdMap.get('forYouSkel').innerHTML, '');
  await new Promise((r) => setTimeout(r, 560));
  assert.match(env.byIdMap.get('forYouSkel').innerHTML, /class="feature surface skel"/);
  ui.suggestionsLoading = false;
  render();
  assert.doesNotMatch(env.screenEl.innerHTML, /\bskel\b/);

  // AI picks loading also delays ~500 ms then shows AI notice + shape-matched skeleton
  ui.rec = 'ai';
  ui.aiProvider = 'openai';
  ui.askAI = () => {};
  ui.aiAsking = true;
  setStore({
    get: () => ({
      entries: [],
      trash: [],
      privateEntries: [],
      settings: { theme: 'dark', background: 'blank', bar: 'floating', sites: [], aiKey: 'sk-test-1234567890' },
      sync: { online: true, waiting: 0, error: null, conflicts: [] },
      undo: { seconds: 0, action: null },
    }),
  });
  render();
  assert.equal(env.byIdMap.get('forYouSkel').innerHTML, '');
  await new Promise((r) => setTimeout(r, 560));
  assert.match(env.byIdMap.get('forYouSkel').innerHTML, /Asking your AI/);
  assert.match(env.byIdMap.get('forYouSkel').innerHTML, /class="feature surface skel"/);
  ui.aiAsking = false;
  ui.rec = 'formula';
  render();
  assert.doesNotMatch(env.screenEl.innerHTML, /\bskel\b/);
});

test('Search skeleton matches hit rows and delays ~500 ms so fast local search never flashes', async () => {
  const sSkel = searchSkeletonHTML();
  assert.equal((sSkel.match(/class="hit surface skel"/g) || []).length, 3);
  assert.match(sSkel, /class="bone mini"/);
  assert.equal(SEARCH_SKELETON_DELAY_MS, 500);

  let delayMs = 20;
  setStore({
    get: () => ({
      entries: [{ id: 'a', title: 'Alpha', chapter: 3, status: 'reading', site: 'S', url: 'https://s.example/a', sources: [] }],
      trash: [],
      privateEntries: [],
      settings: { theme: 'dark', background: 'blank', bar: 'floating', blurredSearch: false, sites: [] },
      sync: { online: true, waiting: 0, error: null, conflicts: [] },
      undo: { seconds: 0, action: null },
    }),
    async search() {
      await new Promise((r) => setTimeout(r, delayMs));
      return [{ id: 'a', blurred: false }];
    },
  });

  startSearch();
  ui.query = 'al';
  // Fast search (20 ms < 500 ms): no skeleton shown
  await showHits();
  assert.doesNotMatch(env.hitsEl.innerHTML, /\bskel\b/);
  assert.equal(env.hitsEl.getAttribute('aria-busy'), null);

  // Slow search (700 ms >= 500 ms): skeleton appears after 500 ms, then swaps to real hits
  delayMs = 700;
  const pendingSearch = showHits();
  assert.doesNotMatch(env.hitsEl.innerHTML, /\bskel\b/);
  await new Promise((r) => setTimeout(r, 560));
  assert.match(env.hitsEl.innerHTML, /class="hit surface skel"/);
  assert.equal(env.hitsEl.getAttribute('aria-busy'), 'true');
  await pendingSearch;
  assert.doesNotMatch(env.hitsEl.innerHTML, /\bskel\b/);
  assert.match(env.hitsEl.innerHTML, /Alpha/);
  assert.equal(env.hitsEl.getAttribute('aria-busy'), null);

  endSearch();
});

test('Search initially aligns the title of a result taller than the space above the keyboard', () => {
  const results = env.byIdMap.get('results');
  results.scrollHeight = 500;
  results.clientHeight = 200;
  const first = {
    offsetHeight: 280,
    classList: { contains: () => false },
    getBoundingClientRect: () => ({ top: -80 }),
  };
  env.hitsEl.firstElementChild = first;
  showBest();
  assert.equal(results.scrollTop, 420);
  first.offsetHeight = 120;
  showBest();
  assert.equal(results.scrollTop, 500);
  delete env.hitsEl.firstElementChild;
});

test('Statistics defers heavy pass until after first paint with size-reserving placeholders', () => {
  const many = demoSeedEntries(120).map((e, i) => ({ ...e, id: `st-${i}`, trashedAt: null }));
  setStore({
    get: () => ({
      entries: many,
      trash: [],
      privateEntries: [],
      settings: { theme: 'dark', background: 'blank', bar: 'floating', sites: [] },
      sync: { online: true, waiting: 0, error: null, conflicts: [] },
      undo: { seconds: 0, action: null },
    }),
  });
  showScreen('stats');
  const listEl = env.byIdMap.get('statsList');
  assert.ok(listEl);
  assert.equal(listEl.getAttribute('aria-busy'), 'true');
  assert.equal(listEl.querySelector('[data-stat="total"]').textContent, '—');
  assert.equal(env.pendingRafCount(), 1);

  env.flushRaf();
  assert.equal(listEl.getAttribute('aria-busy'), 'true');
  assert.equal(listEl.querySelector('[data-stat="total"]').textContent, '—');
  env.flushRaf();
  assert.equal(env.byIdMap.get('statsList'), listEl);
  assert.equal(listEl.getAttribute('aria-busy'), null);
  assert.equal(listEl.querySelector('[data-stat="total"]').textContent, String(many.length));
  assert.match(env.byIdMap.get('statsGenres').innerHTML, /Mystery/);

  // Leaving before rAF fires cancels stale fill
  showScreen('stats');
  assert.equal(env.pendingRafCount(), 1);
  showScreen('library');
  env.flushRaf();
  assert.equal(ui.screen, 'library');
});

test('Trash paints a placeholder before projecting and streaming cards via budgeted rAF', () => {
  const trashItems = demoSeedEntries(40).map((e, i) => ({
    ...e,
    id: `tr-${i}`,
    trashedAt: Date.now() - 864e5,
  }));
  setStore({
    get: () => ({
      entries: [],
      trash: trashItems,
      privateEntries: [],
      settings: { theme: 'dark', background: 'blank', bar: 'floating', sites: [] },
      sync: { online: true, waiting: 0, error: null, conflicts: [] },
      undo: { seconds: 0, action: null },
    }),
  });
  showScreen('trash');
  const listEl = env.byIdMap.get('trashList');
  assert.ok(listEl);
  assert.equal(listEl.querySelectorAll('.card').length, 0);
  assert.equal(listEl.getAttribute('aria-busy'), 'true');
  env.flushRaf();
  assert.equal(listEl.querySelectorAll('.card').length, 0);
  while (env.pendingRafCount() > 0) env.flushRaf();
  assert.equal(listEl.children.length, trashItems.length);
  assert.match(listEl.children[0].querySelector('.why').textContent, /Cleared in 29 days/);
  assert.equal(listEl.getAttribute('aria-busy'), null);
  assert.equal(listEl.style.minHeight, '');
});

test('Background screen defers swatch SVG backgrounds until after first paint', () => {
  setStore({
    get: () => ({
      entries: demoSeedEntries(2).map((e, i) => ({ ...e, id: `bg-${i}` })),
      trash: [],
      privateEntries: [],
      settings: { theme: 'dark', background: 'blank', bar: 'floating', sites: [] },
      sync: { online: true, waiting: 0, error: null, conflicts: [] },
      undo: { seconds: 0, action: null },
    }),
  });
  showScreen('background');
  const swatches = env.screenEl.querySelectorAll('.swatch[data-bg-key]');
  assert.equal(swatches.length, 18);
  assert.equal(swatches[0].style.backgroundImage || '', '');
  assert.equal(env.pendingRafCount(), 1);
  env.flushRaf();
  assert.equal(swatches[0].style.backgroundImage || '', '');
  env.flushRaf();
  assert.match(swatches[0].style.backgroundImage, /url\('/);
});

test('Settings transitions use shared timing with a fallback, are interruptible, and respect reduced motion', (t) => {
  setStore({
    get: () => ({
      entries: demoSeedEntries(2).map((e, i) => ({ ...e, id: `nav-${i}` })),
      trash: [],
      privateEntries: [],
      settings: { theme: 'dark', background: 'blank', bar: 'floating', sites: [] },
      sync: { online: true, waiting: 0, error: null, conflicts: [] },
      undo: { seconds: 0, action: null },
    }),
  });
  assert.ok(SCREEN_TRANSITION_MS >= 150 && SCREEN_TRANSITION_MS <= 220);
  env.setReducedMotion(false);
  env.animRecords.length = 0;

  ui.screen = 'library';
  settingsPanel({ instant: true });
  ui.settingsReturn = { origin: 'library', stage: 'partial', scroll: 0, key: 'appearance' };
  ui.enteringSettingsSubscreen = true;
  go('appearance');
  ui.enteringSettingsSubscreen = false;
  assert.equal(env.animRecords.length, 1);
  const firstAnim = env.animRecords[0];
  assert.deepEqual(firstAnim.options, { duration: 180, easing: 'cubic-bezier(.23, 1, .32, 1)' });
  for (const kf of firstAnim.keyframes) {
    assert.deepEqual(Object.keys(kf).sort(), ['opacity', 'transform']);
  }

  // Interrupt the transition by navigating to Background with shared timing available.
  env.screenEl.style.setProperty('--dur-normal', ' .22s ');
  env.screenEl.style.setProperty('--ease-out', ' ease-out ');
  t.after(() => {
    env.screenEl.style.removeProperty('--dur-normal');
    env.screenEl.style.removeProperty('--ease-out');
  });
  go('background');
  assert.equal(firstAnim.cancelled, true);
  assert.equal(env.animRecords.length, 2);
  assert.deepEqual(env.animRecords[1].options, { duration: 220, easing: 'ease-out' });

  // Back triggers reverse transition and cancels previous
  showScreen('appearance');
  assert.equal(env.animRecords[1].cancelled, true);
  assert.equal(env.animRecords.length, 3);
  assert.match(env.animRecords[2].keyframes[0].transform, /translate3d\(-20px/);

  // Reduced motion disables screen animations completely
  env.setReducedMotion(true);
  const countBefore = env.animRecords.length;
  go('background');
  assert.equal(env.animRecords.length, countBefore);
  env.setReducedMotion(false);
  closeAll();
});
