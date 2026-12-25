// Tests for design B Settings sheet, 6 new detail screens, quiet hours default, update consent, and sheet restoration.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';

const ROOT = fileURLToPath(new URL('../..', import.meta.url));

/** Installs interactive DOM stubs supporting nested queries, selection ranges, dialogs and history popstate. */
function installSettingsDom() {
  const byIdMap = new Map();
  const docListeners = new Map();
  const winListeners = new Map();
  const historyStack = [{ state: { screen: 'library', base: 1, depth: 0 }, url: '?screen=library' }];
  let historyIndex = 0;

  /** Parses HTML attributes from a tag opening string. */
  function parseAttrs(attrText) {
    const out = new Map();
    for (const m of attrText.matchAll(/([a-z0-9:-]+)(?:="([^"]*)")?/gi)) {
      out.set(m[1].toLowerCase(), m[2] ?? '');
    }
    return out;
  }

  /** Checks whether a node matches a single simple CSS selector part. */
  function matchSimple(node, rawPart) {
    let s = rawPart.trim();
    if (!s || !node) return false;
    const attrMatches = [...s.matchAll(/\[([a-z0-9-]+)(?:="([^"]*)")?\]/gi)];
    for (const am of attrMatches) {
      const name = am[1];
      const expected = am[2];
      const actual = name.startsWith('data-')
        ? node.dataset?.[name.slice(5).replace(/-([a-z])/g, (_, c) => c.toUpperCase())]
        : node.getAttribute?.(name);
      if (expected === undefined) {
        if (actual == null) return false;
      } else if (String(actual ?? '') !== expected) {
        return false;
      }
      s = s.replace(am[0], '');
    }
    while (s.includes('.')) {
      const idx = s.lastIndexOf('.');
      const cls = s.slice(idx + 1);
      if (!node.classList?.contains(cls)) return false;
      s = s.slice(0, idx);
    }
    if (s.startsWith('#')) return node.id === s.slice(1);
    if (!s) return true;
    return node.tagName === s.toUpperCase();
  }

  /** Matches space-separated descendant selectors and comma lists. */
  function matches(node, sel) {
    if (!node || !sel) return false;
    return sel.split(',').some((branch) => {
      const parts = branch.trim().split(/\s+/).filter(Boolean);
      if (!parts.length) return false;
      if (!matchSimple(node, parts[parts.length - 1])) return false;
      let cur = node.parentElement;
      for (let i = parts.length - 2; i >= 0; i -= 1) {
        while (cur && !matchSimple(cur, parts[i])) cur = cur.parentElement;
        if (!cur) return false;
        cur = cur.parentElement;
      }
      return true;
    });
  }

  /** Collects matching descendants in tree order. */
  function findAll(root, sel, out = []) {
    for (const ch of root.children || []) {
      if (matches(ch, sel)) out.push(ch);
      findAll(ch, sel, out);
    }
    return out;
  }

  /** Builds a minimal HTML tree from markup strings so nested selectors work accurately. */
  function parseChildren(html, parent) {
    const out = [];
    const stack = [{ el: parent, list: out }];
    const tokenRe = /<\/?([a-z0-9]+)\b([^>]*)>/gi;
    const voidTags = new Set(['input', 'img', 'br', 'hr', 'meta', 'link', 'use', 'path', 'circle', 'rect']);
    let lastIdx = 0;
    for (const m of html.matchAll(tokenRe)) {
      const top = stack[stack.length - 1];
      if (m.index > lastIdx) {
        const chunk = html.slice(lastIdx, m.index).replace(/<[^>]+>/g, '');
        if (chunk && top.el !== parent) top.el._rawText = (top.el._rawText || '') + chunk;
      }
      lastIdx = m.index + m[0].length;
      const isClose = m[0].startsWith('</');
      const tag = m[1].toLowerCase();
      if (isClose) {
        if (stack.length > 1) {
          for (let i = stack.length - 1; i >= 1; i -= 1) {
            if (stack[i].el.tagName === tag.toUpperCase()) { stack.length = i; break; }
          }
        }
        continue;
      }
      const ch = createEl(tag);
      const attrs = parseAttrs(m[2] || '');
      for (const [k, v] of attrs) {
        if (k === 'id') { ch.id = v; byIdMap.set(v, ch); }
        else if (k === 'class') ch.className = v;
        else if (k === 'value') ch.value = v;
        else if (k === 'type') ch.type = v;
        else if (k === 'hidden') ch.hidden = true;
        else if (k.startsWith('data-')) {
          const dk = k.slice(5).replace(/-([a-z])/g, (_, c) => c.toUpperCase());
          ch.dataset[dk] = v;
        }
        ch.setAttribute(k, v);
      }
      ch.parentElement = top.el;
      top.list.push(ch);
      if (!voidTags.has(tag) && !m[0].endsWith('/>')) {
        ch._openEnd = lastIdx;
        stack.push({ el: ch, list: ch.children });
      }
    }
    return out;
  }

  /** Serializes a stub element's innerHTML/outerHTML cleanly when queried on parent or parsed child nodes. */
  function serializeNode(node) {
    if (node._textOnly !== undefined) return node._textOnly;
    const attrs = [...node._attrs.entries()].map(([k, v]) => v === '' ? k : `${k}="${v}"`).join(' ');
    const tag = node.tagName.toLowerCase();
    const inner = node._rawHtml || node.children.map(serializeNode).join('');
    return `<${tag}${attrs ? ' ' + attrs : ''}>${inner}</${tag}>`;
  }

  /** Creates a DOM element stub with nested child parsing, focus and selection range tracking. */
  function createEl(tag = 'div') {
    const attrs = new Map();
    const styles = new Map();
    const classSet = new Set();
    const elListeners = new Map();
    const children = [];
    let html = '';
    let text = '';
    const el = {
      tagName: String(tag).toUpperCase(),
      id: '',
      type: tag === 'input' ? 'text' : '',
      value: '',
      _rawText: '',
      _rawHtml: '',
      _attrs: attrs,
      open: false,
      hidden: false,
      disabled: false,
      inert: false,
      isConnected: true,
      scrollTop: 0,
      clientHeight: 600,
      scrollHeight: 900,
      offsetWidth: 412,
      offsetHeight: 320,
      selectionStart: 0,
      selectionEnd: 0,
      selectionDirection: 'none',
      dataset: {},
      children,
      parentElement: null,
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
      style: {
        setProperty: (k, v) => styles.set(k, v),
        removeProperty: (k) => styles.delete(k),
        getPropertyValue: (k) => styles.get(k) || '',
      },
      set innerHTML(v) {
        html = String(v);
        text = '';
        el._rawText = '';
        el._rawHtml = html;
        children.length = 0;
        children.push(...parseChildren(html, el));
      },
      get innerHTML() {
        return html || children.map(serializeNode).join('');
      },
      set textContent(v) { text = String(v); html = ''; el._rawHtml = ''; children.length = 0; },
      get textContent() {
        if (text) return text;
        if (el._rawText) return el._rawText;
        if (html) return html.replace(/<[^>]+>/g, '');
        return children.map((c) => c.textContent).join('');
      },
      setAttribute: (k, v) => {
        attrs.set(k, String(v));
        if (k.startsWith('data-')) {
          const dk = k.slice(5).replace(/-([a-z])/g, (_, c) => c.toUpperCase());
          el.dataset[dk] = String(v);
        }
      },
      removeAttribute: (k) => attrs.delete(k),
      getAttribute: (k) => attrs.get(k) ?? null,
      hasAttribute: (k) => attrs.has(k),
      showModal() { this.open = true; },
      close() { this.open = false; },
      focus() { globalThis.document.activeElement = el; el._focused = true; },
      setSelectionRange(start, end, dir = 'none') {
        el.selectionStart = start;
        el.selectionEnd = end;
        el.selectionDirection = dir;
      },
      addEventListener: (ev, fn) => {
        if (!elListeners.has(ev)) elListeners.set(ev, []);
        elListeners.get(ev).push(fn);
      },
      removeEventListener: () => {},
      dispatch(ev, obj = {}) {
        const list = elListeners.get(ev) || [];
        const event = { target: el, preventDefault: () => {}, stopPropagation: () => {}, ...obj };
        return Promise.all(list.map((fn) => fn(event)));
      },
      append: (...nodes) => nodes.forEach((n) => {
        if (typeof n === 'string') return;
        children.push(n);
        n.parentElement = el;
        n.isConnected = true;
        if (n.id) byIdMap.set(n.id, n);
      }),
      replaceChildren: (...nodes) => {
        children.length = 0;
        html = '';
        el._rawHtml = '';
        nodes.forEach((n) => {
          if (typeof n === 'string') text += n;
          else { children.push(n); n.parentElement = el; }
        });
      },
      before: () => {},
      remove: () => {
        el.isConnected = false;
        const idx = el.parentElement?.children?.indexOf(el) ?? -1;
        if (idx >= 0) el.parentElement.children.splice(idx, 1);
      },
      contains: (other) => Boolean(other && (other === el || children.includes(other) || children.some((c) => c.contains?.(other)))),
      closest: (sel) => {
        let cur = el;
        while (cur) {
          if (matches(cur, sel)) return cur;
          cur = cur.parentElement;
        }
        return null;
      },
      matches: (sel) => matches(el, sel),
      getBoundingClientRect: () => ({ left: 0, top: 0, width: 300, height: 52, bottom: 52 }),
      querySelector: (sel) => {
        if (sel.startsWith('#') && !sel.includes(' ') && byIdMap.has(sel.slice(1))) {
          const hit = byIdMap.get(sel.slice(1));
          return el.contains(hit) ? hit : null;
        }
        return findAll(el, sel)[0] || null;
      },
      querySelectorAll: (sel) => findAll(el, sel),
    };
    return el;
  }

  const rootEl = createEl('html');
  const bodyEl = createEl('body');
  const authEl = createEl('div'); authEl.id = 'auth'; authEl.hidden = true;
  const screenEl = createEl('main'); screenEl.id = 'screen';
  const snacksEl = createEl('div'); snacksEl.id = 'snacks';
  const liveEl = createEl('div'); liveEl.id = 'live';
  const backdropEl = createEl('div'); backdropEl.id = 'backdrop';
  const metaEl = createEl('meta');
  const searchEl = createEl('div'); searchEl.id = 'search'; searchEl.hidden = true;
  const hitsEl = createEl('div'); hitsEl.id = 'hits';
  [authEl, screenEl, snacksEl, liveEl, backdropEl, searchEl, hitsEl].forEach((e) => {
    byIdMap.set(e.id, e);
    bodyEl.append(e);
  });

  globalThis.__MANGA_SKIP_AUTOSTART__ = true;
  globalThis.document = {
    documentElement: rootEl,
    body: bodyEl,
    activeElement: bodyEl,
    hidden: false,
    createElement: (t) => createEl(t),
    querySelector: (sel) => (sel === 'meta[name="theme-color"]') ? metaEl : (sel.startsWith('#') && !sel.includes(' ') ? byIdMap.get(sel.slice(1)) || null : findAll(bodyEl, sel)[0] || null),
    querySelectorAll: (sel) => findAll(bodyEl, sel),
    addEventListener: (ev, fn) => {
      if (!docListeners.has(ev)) docListeners.set(ev, []);
      docListeners.get(ev).push(fn);
    },
    removeEventListener: () => {},
    dispatch(ev, obj = {}) {
      const list = docListeners.get(ev) || [];
      const event = { preventDefault: () => {}, stopPropagation: () => {}, ...obj };
      return Promise.all(list.map((fn) => fn(event)));
    },
  };
  globalThis.window = globalThis;
  globalThis.location = { search: '' };
  globalThis.matchMedia = (q) => ({ matches: q.includes('prefers-reduced-motion'), addEventListener: () => {} });
  globalThis.addEventListener = (ev, fn) => {
    if (!winListeners.has(ev)) winListeners.set(ev, []);
    winListeners.get(ev).push(fn);
  };
  globalThis.removeEventListener = () => {};
  globalThis.history = {
    scrollRestoration: 'auto',
    get state() { return historyStack[historyIndex]?.state ?? null; },
    pushState(s, _t, u = '') {
      historyStack.splice(historyIndex + 1);
      historyStack.push({ state: s, url: u });
      historyIndex = historyStack.length - 1;
    },
    replaceState(s, _t, u = '') {
      historyStack[historyIndex] = { state: s, url: u };
    },
    back() {
      if (historyIndex <= 0) return;
      historyIndex -= 1;
      const ev = { state: historyStack[historyIndex].state };
      (winListeners.get('popstate') || []).forEach((fn) => fn(ev));
    },
    go(delta) {
      historyIndex = Math.max(0, Math.min(historyStack.length - 1, historyIndex + delta));
    },
  };
  const frames = new Map();
  let frameId = 0;
  globalThis.requestAnimationFrame = (fn) => { frames.set(++frameId, fn); return frameId; };
  globalThis.cancelAnimationFrame = (id) => { frames.delete(id); };
  globalThis.scrollY = 0;
  globalThis.scrollTo = () => {};
  globalThis.scrollBy = () => {};
  globalThis.innerWidth = 412;
  globalThis.innerHeight = 915;
  globalThis.getComputedStyle = () => ({ getPropertyValue: () => '0' });
  globalThis.CSS = { escape: (s) => String(s) };

  return {
    rootEl,
    bodyEl,
    screenEl,
    liveEl,
    byIdMap,
    flushFrame() {
      for (const [id, fn] of [...frames]) {
        if (frames.delete(id)) fn(performance.now());
      }
    },
    resetHistory() {
      historyStack.length = 0;
      historyStack.push({ state: { screen: 'library', base: 1, depth: 0 }, url: '?screen=library' });
      historyIndex = 0;
    },
  };
}

const dom = installSettingsDom();
const { startApp } = await import('../../app/start.js');
const {
  settingsPanel, appearanceHTML, barVibrationHTML, notificationsHTML,
  sitesHTML, suggestionsHTML, coverStorageHTML, privacyHTML,
} = await import('../../app/screens/settings.js');
const { accountHTML } = await import('../../app/screens/account.js');
const { trashHTML, registerTrash } = await import('../../app/screens/trash.js');
const { checkForAppUpdate } = await import('../../app/screens/updates.js');
const { clearAllSnacks } = await import('../../app/ui/notice.js');
const { closeAll, closePanel, onPop, panelBy } = await import('../../app/ui/panel.js');
const { dispatchAction, getStore, go, goBackScreen, render, state, ui } = await import('../../app/ui/router.js');
globalThis.addEventListener('popstate', onPop);
registerTrash();

/** Creates an in-memory promise storage adapter. */
function makeStorage() {
  const mem = new Map();
  return {
    mem,
    async get(k) { return mem.get(k) ?? null; },
    async set(k, v) { mem.set(k, v); },
    async remove(k) { mem.delete(k); },
  };
}

test.afterEach(() => {
  closeAll();
  clearAllSnacks(true);
  delete globalThis.Capacitor;
  delete globalThis.AppSystemBars;
});

test('Settings top-level sheet matches design B structure, 13 rows, values and profile flags', async () => {
  const storage = makeStorage();
  await startApp({ storage, demo: true, appVersion: 4, appVersionName: '0.1.16', skipGlobalListeners: true });
  const store = getStore();
  await store.setSettings({
    theme: 'dark',
    bar: 'attached',
    vibration: 'strong',
    quiet: { on: true, start: 23 * 60, end: 7 * 60 },
    sites: [{ name: 'Inkharbor', url: 'https://inkharbor.example' }],
    coverLimit: 200 * 1024 * 1024,
  });

  ui.liveMode = true;
  ui.synced = false;
  ui.name = '<script>Reader</script>';
  ui.accountEmail = 'reader@example.com';
  ui.onSignOut = async () => true;

  settingsPanel({ instant: true });
  const p = panelBy('settings');
  assert.ok(p);
  assert.match(p.el.innerHTML, /Show all settings/);

  // No switches, choices or text fields on the top-level list; no heading just below Profile
  assert.doesNotMatch(p.el.innerHTML, /role="switch"/);
  assert.doesNotMatch(p.el.innerHTML, /<input\b/i);
  assert.doesNotMatch(p.el.innerHTML, /Edit photo, name and username/);
  assert.doesNotMatch(p.el.innerHTML, /<script>Reader<\/script>/);
  assert.match(p.el.innerHTML, /&lt;script&gt;Reader&lt;\/script&gt;/);
  assert.match(p.el.innerHTML, /Changes stay on this phone for now/);

  // 15 rows total: 1 Profile + 3 Preferences + 5 Library (incl. Open series in) + 6 Storage & app (incl. App tour, Reset tips)
  const who = p.el.querySelectorAll('.who');
  const lines = p.el.querySelectorAll('.line');
  assert.equal(who.length, 1);
  assert.equal(lines.length, 14);

  // Chevrons on all 13 navigation rows, none on Check for updates or Reset tips
  assert.equal(p.el.querySelectorAll('.ic.arrow').length, 13);
  const updateRow = p.el.querySelector('.line.update');
  assert.ok(updateRow);
  assert.equal(updateRow.querySelectorAll('.ic.arrow').length, 0);
  assert.match(updateRow.textContent, /Version 0\.1\.16/);
  assert.doesNotMatch(updateRow.textContent, /Version 4/);

  // Derived right-hand summary values
  assert.match(p.el.innerHTML, /Appearance.*Dark/);
  assert.match(p.el.innerHTML, /Bar &amp; vibration.*Attached · Strong/);
  assert.match(p.el.innerHTML, /Notifications.*Quiet 23:00–07:00/);
  assert.match(p.el.innerHTML, /Reading sites.*1 site/);
  assert.match(p.el.innerHTML, /Suggestions.*Library match/);
  assert.match(p.el.innerHTML, /Open series in.*In the app/);
  const coverSlot = p.el.querySelector('[data-key="coverstorage"] .value');
  const trashSlot = p.el.querySelector('[data-key="trash"] .value');
  assert.equal(coverSlot.textContent, '—');
  dom.flushFrame();
  assert.equal(coverSlot.textContent, '—');
  dom.flushFrame();
  assert.equal(trashSlot.textContent, 'Empty');
  assert.equal(coverSlot.textContent, '2 new covers');
  assert.equal(p.el.querySelector('[data-key="coverstorage"] .value'), coverSlot);

  // Key is never shown in summary even when set
  await store.setSettings({ aiKey: 'sk-secret-value-12345' });
  closeAll();
  ui.rec = 'ai';
  settingsPanel({ instant: true });
  const p2 = panelBy('settings');
  assert.match(p2.el.innerHTML, /Suggestions.*AI picks/);
  assert.doesNotMatch(p2.el.innerHTML, /sk-secret-value-12345/);

  ui.liveMode = false;
  ui.onSignOut = null;
  ui.rec = 'formula';
});

test('Appearance, Bar & vibration, Pickers, and Cover storage controls work and revert on failed save', async () => {
  const storage = makeStorage();
  await startApp({ storage, demo: true, skipGlobalListeners: true });
  const store = getStore();

  go('appearance');
  const appHtml = dom.screenEl.innerHTML;
  assert.match(appHtml, /#shelf/);
  assert.match(appHtml, /Translucent/);
  assert.match(appHtml, /Solid/);
  assert.match(appHtml, /Background/);
  assert.doesNotMatch(appHtml, /App icon|Placeholder shapes/);

  await dispatchAction('theme', { key: 'light' });
  assert.equal(store.get().settings.theme, 'light');
  assert.equal(dom.rootEl.dataset.theme, 'light');
  assert.equal(dom.screenEl.querySelector('[data-act="theme"][data-key="light"]').getAttribute('aria-pressed'), 'true');

  // Failed theme save reverts pressed state and look
  const origSet = store.setSettings;
  const light = dom.screenEl.querySelector('[data-act="theme"][data-key="light"]');
  light.focus();
  store.setSettings = async () => { throw new Error('Disk full'); };
  await dispatchAction('theme', { key: 'dark' });
  assert.equal(store.get().settings.theme, 'light');
  assert.equal(dom.rootEl.dataset.theme, 'light');
  assert.equal(dom.screenEl.querySelector('[data-act="theme"][data-key="light"]').getAttribute('aria-pressed'), 'true');
  assert.equal(dom.screenEl.querySelector('[data-act="theme"][data-key="light"]'), light);
  assert.equal(document.activeElement, light);
  store.setSettings = origSet;

  // Bar & vibration samples haptics and reverts on failure
  let buzzed = '';
  globalThis.Capacitor = {
    getPlatform: () => 'android',
    Plugins: {
      MangaHaptics: { buzz: async ({ strength }) => { buzzed = strength; } },
      MangaIcon: { select: async () => ({ ok: false }) },
    },
  };
  go('barvibration');
  await dispatchAction('bar', { key: 'attached' });
  assert.equal(store.get().settings.bar, 'attached');
  await dispatchAction('vibration', { key: 'strong' });
  assert.equal(buzzed, 'strong');
  assert.equal(store.get().settings.vibration, 'strong');

  // Cover storage shows non-preset imported limit and Clear saved covers conditional block
  await store.setSettings({ coverLimit: 150 * 1024 * 1024 });
  go('coverstorage');
  assert.match(dom.screenEl.innerHTML, /Current saved limit: 150 MB/);
  const coverReview = dom.screenEl.querySelector('[data-act="covers"]');
  assert.equal(coverReview.getAttribute('disabled'), '');
  dom.flushFrame();
  dom.flushFrame();
  assert.equal(coverReview.textContent, 'Review 2 new covers');
  assert.equal(coverReview.disabled, false);

  // Clear saved covers asks first; nothing is cleared until the confirm button
  let cleared = 0;
  store.covers = { clear: async () => { cleared += 1; } };
  await dispatchAction('clearSavedCovers', {});
  assert.ok(panelBy('clearCovers'));
  assert.match(panelBy('clearCovers').el.innerHTML, /Clear saved covers\?/);
  assert.match(panelBy('clearCovers').el.innerHTML, /download again/);
  assert.equal(cleared, 0);
  closePanel(panelBy('clearCovers'), { force: true });
  assert.equal(cleared, 0);
  await dispatchAction('clearSavedCovers', {});
  await dispatchAction('clearSavedCoversYes', {});
  assert.equal(panelBy('clearCovers'), undefined);
  assert.equal(cleared, 1);
});

test('Notifications permission response, Quiet hours 23:00-07:00 default, equal times and steppers', async () => {
  const storage = makeStorage();
  await startApp({ storage, demo: true, skipGlobalListeners: true });
  const store = getStore();
  let reqCalls = 0;
  let mockStatus = 'denied';
  globalThis.Capacitor = {
    getPlatform: () => 'android',
    Plugins: {
      MangaNotifications: {
        request: async () => { reqCalls += 1; return { status: mockStatus }; },
        update: async () => ({ ok: true }),
        takeAnswers: async () => ({ answers: [] }),
      },
    },
  };

  go('notifications');
  assert.match(dom.screenEl.innerHTML, /Public series are checked on the server about every <span class="nowrap">3 hours<\/span>\./);
  assert.match(dom.screenEl.innerHTML, /role="switch" aria-checked="false"/);
  assert.match(dom.screenEl.innerHTML, /#skyline/);

  // Permission button shows actual response
  await dispatchAction('allowAlerts', {});
  assert.equal(reqCalls, 1);
  assert.match(dom.byIdMap.get('alertsStatus').textContent, /Android settings/);

  mockStatus = 'granted';
  await dispatchAction('allowAlerts', {});
  assert.equal(reqCalls, 2);
  assert.match(dom.byIdMap.get('alertsStatus').textContent, /Notifications are on/);

  // Turning Quiet hours on with both times at midnight starts at 23:00-07:00 and does NOT prompt again
  assert.deepEqual(store.get().settings.quiet, { on: false, start: 0, end: 0 });
  await dispatchAction('quiet', { key: 'on' });
  assert.equal(reqCalls, 2);
  assert.deepEqual(store.get().settings.quiet, { on: true, start: 23 * 60, end: 7 * 60 });
  assert.equal(dom.screenEl.querySelector('[data-act="quiet"]').getAttribute('aria-checked'), 'true');
  assert.equal(dom.screenEl.querySelector('[data-quiet-time="start"]').textContent, '23:00');
  assert.equal(dom.screenEl.querySelector('[data-quiet-time="end"]').textContent, '07:00');

  // Stepping wraps midnight and focuses the pressed button
  await dispatchAction('quietStep', { key: 'start', by: '1' });
  assert.equal(store.get().settings.quiet.start, 0);
  assert.equal(globalThis.document.activeElement.dataset.key, 'start');
  assert.equal(globalThis.document.activeElement.dataset.by, '1');

  await Promise.all([
    dispatchAction('quietStep', { key: 'start', by: '1' }),
    dispatchAction('quietStep', { key: 'start', by: '-1' }),
    dispatchAction('quietStep', { key: 'end', by: '1' }),
  ]);
  assert.deepEqual(store.get().settings.quiet, { on: true, start: 0, end: 8 * 60 });
  await dispatchAction('quietStep', { key: 'end', by: '-1' });

  // Turning off retains customized times; turning back on preserves them
  await dispatchAction('quiet', { key: 'off' });
  assert.deepEqual(store.get().settings.quiet, { on: false, start: 0, end: 7 * 60 });
  await dispatchAction('quiet', { key: 'on' });
  assert.deepEqual(store.get().settings.quiet, { on: true, start: 0, end: 7 * 60 });

  // Equal times while enabled shows guidance
  await store.setSettings({ quiet: { on: true, start: 7 * 60, end: 7 * 60 } });
  render();
  assert.match(dom.screenEl.innerHTML, /Choose different times to mute alerts\./);
});

test('Reading sites add/remove, Enter submit, draft preservation, and Suggestions/For You shortcut', async () => {
  const storage = makeStorage();
  await startApp({ storage, demo: true, skipGlobalListeners: true });
  const store = getStore();

  // Reading sites
  go('sites');
  assert.match(dom.screenEl.innerHTML, /Inkharbor/);
  assert.match(dom.screenEl.innerHTML, /Remove Inkharbor/);

  // Draft preserved across store refresh render()
  const siteInput = dom.byIdMap.get('f-site');
  siteInput.value = 'https://novelbay.example/series';
  siteInput.setSelectionRange(10, 10);
  siteInput.focus();
  await globalThis.document.dispatch('input', { target: siteInput });
  render();
  assert.equal(dom.byIdMap.get('f-site').value, 'https://novelbay.example/series');
  assert.equal(globalThis.document.activeElement.id, 'f-site');
  assert.equal(globalThis.document.activeElement.selectionStart, 10);

  // Enter submits addSite on #screen (outside dialog.panel)
  await globalThis.document.dispatch('keydown', { key: 'Enter', target: dom.byIdMap.get('f-site') });
  await new Promise((r) => setTimeout(r, 10));
  assert.ok(store.get().settings.sites.some((s) => s.url === 'https://novelbay.example'));
  assert.equal(dom.byIdMap.get('f-site').value, '');

  // Remove site asks first; Cancel keeps it, Remove deletes it
  const siteUrl = store.get().settings.sites.find((s) => s.name === 'Inkharbor').url;
  await dispatchAction('removeSite', { idx: '0' });
  assert.ok(panelBy('removeSite'));
  assert.match(panelBy('removeSite').el.innerHTML, /Remove this site\?/);
  assert.match(panelBy('removeSite').el.innerHTML, /Inkharbor/);
  assert.equal(store.get().settings.sites.some((s) => s.name === 'Inkharbor'), true);
  closePanel(panelBy('removeSite'), { force: true });
  assert.equal(store.get().settings.sites.some((s) => s.name === 'Inkharbor'), true);
  await dispatchAction('removeSite', { idx: '0' });
  await dispatchAction('removeSiteYes', { url: siteUrl });
  assert.equal(panelBy('removeSite'), undefined);
  assert.equal(store.get().settings.sites.some((s) => s.name === 'Inkharbor'), false);

  // For You shortcut opens Suggestions directly and focuses AI key, without restoring Settings sheet on Back
  go('foryou');
  ui.rec = 'ai';
  await dispatchAction('openKey', {});
  assert.equal(ui.screen, 'suggestions');
  assert.equal(globalThis.document.activeElement.id, 'f-aikey');
  assert.equal(ui.settingsReturn, null);

  // AI key stays editable even after switching back to Library match
  await dispatchAction('recSet', { key: 'formula' });
  assert.equal(ui.rec, 'formula');
  assert.ok(dom.byIdMap.get('f-aikey'));

  // Ambiguous key triggers provider choice; For You shortcut focuses provider
  const aiInput = dom.byIdMap.get('f-aikey');
  aiInput.value = 'gsk_ambiguous_or_test';
  await globalThis.document.dispatch('input', { target: aiInput });
  assert.equal(store.get().settings.aiKey, 'gsk_ambiguous_or_test');

  go('foryou');
  ui.rec = 'ai';
  await store.setSettings({ aiKey: 'plain-ambiguous-key-123456' });
  ui.aiProvider = '';
  await dispatchAction('openKey', {});
  assert.equal(ui.screen, 'suggestions');
  assert.equal(globalThis.document.activeElement.dataset.act, 'aiProvider');

  // Stepping Back from For You shortcut returns to For You without opening Settings sheet
  goBackScreen();
  assert.equal(ui.screen, 'foryou');
  assert.equal(panelBy('settings'), undefined);

  ui.rec = 'formula';
});

test('Settings sheet restores stage, scroll and row focus on Back from nested pickers and clears on tab/dismiss', async () => {
  const storage = makeStorage();
  await startApp({ storage, demo: true, skipGlobalListeners: true });
  dom.resetHistory();

  // Web history flow: library -> Settings (full, scrolled) -> Appearance -> Background -> Back -> Appearance -> Back -> restored sheet
  go('library');
  settingsPanel({ instant: true, full: true });
  const opened = panelBy('settings');
  assert.equal(opened.stage, 'full');
  opened.body.scrollTop = 180;

  await dispatchAction('goto', { key: 'appearance' });
  assert.equal(ui.screen, 'appearance');
  await dispatchAction('goto', { key: 'background' });
  assert.equal(ui.screen, 'background');

  goBackScreen();
  assert.equal(ui.screen, 'appearance');
  assert.equal(panelBy('settings'), undefined);

  goBackScreen();
  assert.equal(ui.screen, 'library');
  const restored = panelBy('settings');
  assert.ok(restored, 'expected Settings sheet to rebuild on Back to origin');
  assert.equal(restored.stage, 'full');
  assert.equal(restored.body.scrollTop, 180);
  assert.equal(globalThis.document.activeElement.dataset.key, 'appearance');

  // Tab switch clears restoration record
  await dispatchAction('goto', { key: 'notifications' });
  assert.ok(ui.settingsReturn);
  await dispatchAction('tab', { tab: 'foryou' });
  assert.equal(ui.settingsReturn, null);
  goBackScreen();
  assert.equal(ui.screen, 'notifications');
  goBackScreen();
  assert.equal(ui.screen, 'library');
  assert.equal(panelBy('settings'), undefined);

  // Android AppSystemBars back flow works identically
  globalThis.AppSystemBars = { getSafeAreaInsets: async () => ({}), setStyle: () => {} };
  go('library');
  settingsPanel({ instant: true, full: true });
  panelBy('settings').body.scrollTop = 95;
  await dispatchAction('goto', { key: 'sites' });
  goBackScreen();
  assert.equal(ui.screen, 'library');
  const androidRestored = panelBy('settings');
  assert.ok(androidRestored);
  assert.equal(androidRestored.body.scrollTop, 95);
  assert.equal(globalThis.document.activeElement.dataset.key, 'sites');
  closeAll();
});

test('Update consent: never installs before explicit Download now, even when Android allows installs', async () => {
  const storage = makeStorage();
  let installCalls = 0;
  let allowed = true;
  let allowPrompted = false;
  globalThis.Capacitor = {
    getPlatform: () => 'android',
    Plugins: {
      MangaUpdate: {
        status: async () => ({ canInstall: allowed }),
        allow: async () => { allowPrompted = true; },
        addListener: async () => ({ remove: () => {} }),
        install: async () => { installCalls += 1; return { started: true, confirm: false }; },
      },
    },
  };

  await startApp({
    storage,
    demo: true,
    appVersion: 2,
    releaseFeedUrl: 'https://api.github.example/repos/o/r/releases/latest',
    fetch: async () => ({
      ok: true,
      async json() {
        return {
          tag_name: 'v3',
          body: '- Consent fix',
          assets: [{
            name: 'Toshokan.apk',
            browser_download_url: 'https://releases.example/Toshokan.apk',
            digest: 'sha256:' + 'a'.repeat(64),
          }],
        };
      },
    }),
    skipGlobalListeners: true,
  });

  await new Promise((r) => setTimeout(r, 15));
  // Auto-check must show popup and NOT install without consent
  assert.equal(installCalls, 0);
  assert.ok(panelBy('appupdate'));

  // Later hides auto-check for 24h; manual check still asks first without installing
  await dispatchAction('later', {});
  assert.equal(await checkForAppUpdate({ manual: false }), false);
  assert.equal(installCalls, 0);
  assert.equal(await checkForAppUpdate({ manual: true }), true);
  assert.equal(installCalls, 0);
  assert.ok(panelBy('appupdate'));

  // If installs are not allowed yet, Download now sends user to Allow from this source and mentions Check for updates
  allowed = false;
  await dispatchAction('download', {});
  assert.equal(allowPrompted, true);
  assert.equal(installCalls, 0);
  assert.match(dom.byIdMap.get('snacks').textContent, /Check for updates/);

  // Once allowed, tapping Download now explicitly starts install
  allowed = true;
  await checkForAppUpdate({ manual: true });
  await dispatchAction('download', {});
  assert.equal(installCalls, 1);
});

test('Account, Privacy and CSS meet owner rules and >= 48px touch targets on tight screens', () => {
  ui.liveMode = true;
  ui.synced = false;
  ui.adult = true;
  const priv = privacyHTML();
  assert.match(priv, /Public series are checked on the server about every <span class="nowrap">3 hours<\/span>\./);
  assert.match(priv, /private series/);
  const acc = accountHTML();
  assert.match(acc, /changes stay on this phone for now/i);
  ui.liveMode = false;
  ui.adult = false;

  const partsCss = readFileSync(join(ROOT, 'app/styles/parts.css'), 'utf8');
  assert.doesNotMatch(partsCss, /\.tight\s+\.handle\s*\{\s*height:\s*32px/);
  assert.doesNotMatch(partsCss, /\.tight\s+\.pexpand\s+\.part\s*\{\s*min-height:\s*44px/);

  const screensCss = readFileSync(join(ROOT, 'app/styles/screens.css'), 'utf8');
  assert.match(screensCss, /\.settings-index/);
  assert.match(screensCss, /\.settings-detail/);
  assert.match(screensCss, /\.theme-options/);
  assert.match(screensCss, /\.vib-options/);
  assert.match(screensCss, /\.setting-title/);
  assert.match(screensCss, /@container\s*\(max-width:\s*19rem\)/);
  assert.match(screensCss, /@media\s*\(prefers-contrast:\s*more\)/);

  // Press feedback, touch-action: manipulation, solid surfaces, and content-visibility rules
  const baseCss = readFileSync(join(ROOT, 'app/styles/base.css'), 'utf8');
  assert.match(baseCss, /button\s*\{[^}]*touch-action:\s*manipulation/s);
  assert.match(baseCss, /a\s*\{[^}]*touch-action:\s*manipulation/s);
  assert.match(baseCss, /\.who:active,\s*\.setting-title:active/);
  assert.match(partsCss, /\.who:active,\s*\.setting-title:active\s*\{[^}]*transition-duration:\s*0s/s);
  assert.match(partsCss, /\.head\s+\.icon-only:active/);
  assert.match(partsCss, /\[data-surface="solid"\]\s+\.head\s+\.icon-only/);
  assert.match(screensCss, /\.settings-index\s+\.surface,[^{]*\.settings-screen\s+\.surface[^{]*\{[^}]*backdrop-filter:\s*none/s);
  assert.match(screensCss, /#trashList\s*>\s*\.card\s*\{[^}]*content-visibility:\s*auto/s);
  assert.match(screensCss, /\.site-list\s*>\s*\.site-row\s*\{[^}]*content-visibility:\s*auto/s);
  assert.match(screensCss, /\.stats-list\s*>\s*\.block\s*\{[^}]*content-visibility:\s*auto/s);
  assert.match(screensCss, /\.stats-genres\s*>\s*div\s*\{[^}]*content-visibility:\s*auto/s);

  // Fixed intrinsic dimensions on avatar, skyline, and icon previews
  const prevPhoto = ui.photo;
  ui.photo = 'data:image/png;base64,AAAA';
  const accWithPhoto = accountHTML();
  assert.match(accWithPhoto, /<img class="avatar profile-large"[^>]*width="86" height="86" decoding="async"/);
  assert.match(accWithPhoto, /<img class="avatar profile-small"[^>]*width="34" height="34" decoding="async"/);
  ui.photo = prevPhoto;
  assert.match(notificationsHTML(), /class="night"\s+width="356" height="94"/);
});

test('Settings controls update in place without replacing root/control nodes or losing focus', async () => {
  const storage = makeStorage();
  await startApp({ storage, demo: true, skipGlobalListeners: true });

  /** Captures nodes in the mounted screen so removals can be counted after a control action. */
  function screenElements(root = dom.screenEl) {
    return [root, ...root.children.flatMap((child) => screenElements(child))];
  }

  /** Asserts that the same element nodes survive the action, including the screen's static markup. */
  async function keepElements(action, data) {
    const before = screenElements();
    await dispatchAction(action, data);
    const after = new Set(screenElements());
    assert.equal(before.filter((node) => !after.has(node)).length, 0, action);
  }

  // 1. Appearance: theme buttons keep exact DOM identity and toggle hidden check icon in place
  go('appearance');
  const darkBtn = dom.screenEl.querySelector('[data-act="theme"][data-key="dark"]');
  const lightBtn = dom.screenEl.querySelector('[data-act="theme"][data-key="light"]');
  const appList = dom.screenEl.querySelector('.settings-detail');
  darkBtn.focus();
  await keepElements('theme', { key: 'dark' });
  assert.equal(dom.screenEl.querySelector('.settings-detail'), appList);
  assert.equal(dom.screenEl.querySelector('[data-act="theme"][data-key="dark"]'), darkBtn);
  assert.equal(globalThis.document.activeElement, darkBtn);
  assert.equal(darkBtn.querySelector('.ic').getAttribute('hidden'), null);
  assert.equal(lightBtn.querySelector('.ic').getAttribute('hidden'), '');
  await keepElements('solidSurface', { key: 'on' });
  await getStore().setSettings({ theme: 'dark' });
  assert.equal(dom.screenEl.querySelector('.settings-detail'), appList, 'equivalent store notification leaves controls mounted');

  go('barvibration');
  await keepElements('bar', { key: 'attached' });
  await keepElements('vibration', { key: 'light' });

  go('coverstorage');
  await keepElements('limit', { key: String(200 * 1024 * 1024) });

  go('background');
  await keepElements('tryBg', { key: 'night' });

  // 2. Notifications: quietStep updates time text without replacing stepper buttons or losing focus
  go('notifications');
  const quietSwitch = dom.screenEl.querySelector('[data-act="quiet"]');
  const startPlus = dom.screenEl.querySelector('#quietTimes [data-key="start"][data-by="1"]');
  quietSwitch.focus();
  await keepElements('quiet', { key: 'on' });
  assert.equal(document.activeElement, quietSwitch);
  assert.equal(dom.screenEl.querySelector('#quietTimes [data-key="start"][data-by="1"]'), startPlus);
  const startVal = dom.screenEl.querySelector('[data-quiet-time="start"]');
  startPlus.focus();
  await keepElements('quietStep', { key: 'start', by: '1' });
  assert.equal(dom.screenEl.querySelector('#quietTimes [data-key="start"][data-by="1"]'), startPlus);
  assert.equal(globalThis.document.activeElement, startPlus);
  assert.equal(startVal.textContent, '00:00');

  // 3. Suggestions: aiProvider updates aria-pressed and status in place without replacing provider buttons
  go('suggestions');
  const aiInput = dom.byIdMap.get('f-aikey');
  aiInput.value = 'plain-ambiguous-key-123456';
  await globalThis.document.dispatch('input', { target: aiInput });
  const openaiBtn = dom.screenEl.querySelector('[data-act="aiProvider"][data-key="openai"]');
  openaiBtn.focus();
  await keepElements('aiProvider', { key: 'openai' });
  assert.equal(dom.screenEl.querySelector('[data-act="aiProvider"][data-key="openai"]'), openaiBtn);
  assert.equal(globalThis.document.activeElement, openaiBtn);
  assert.equal(openaiBtn.getAttribute('aria-pressed'), 'true');
  const providerLine = dom.byIdMap.get('aiUsingLine');
  assert.equal(providerLine.hidden, false);
  assert.equal(providerLine.querySelector('b').textContent, 'OpenAI');

  // Typing within same detected key format keeps #aiUsingLine node untouched
  aiInput.value = 'sk-proj-12345';
  await globalThis.document.dispatch('input', { target: aiInput });
  const detectedLine = dom.byIdMap.get('aiUsingLine');
  aiInput.value = 'sk-proj-123456';
  await globalThis.document.dispatch('input', { target: aiInput });
  assert.equal(dom.byIdMap.get('aiUsingLine'), detectedLine);

  // 4. Reading sites: addSite appends and removeSite removes single rows without rebuilding existing rows
  go('sites');
  const firstSiteRow = dom.screenEl.querySelectorAll('.site-row')[0];
  dom.byIdMap.get('f-site').value = 'https://freshreader.example';
  await dispatchAction('addSite', {});
  assert.equal(dom.screenEl.querySelectorAll('.site-row')[0], firstSiteRow);
  const secondUrl = getStore().get().settings.sites[1].url;
  await dispatchAction('removeSite', { idx: '1' });
  await dispatchAction('removeSiteYes', { url: secondUrl });
  assert.equal(dom.screenEl.querySelectorAll('.site-row')[0], firstSiteRow);

  // 5. Profile: validation keeps the field mounted and saving restores focus to Edit profile.
  go('account');
  const editProfile = dom.screenEl.querySelector('[data-act="editProfile"]');
  editProfile.focus();
  await dispatchAction('editProfile', {}, editProfile);
  const nameInput = dom.byIdMap.get('f-pname');
  nameInput.value = '';
  await dispatchAction('saveProfile', {});
  assert.equal(nameInput.getAttribute('aria-invalid'), 'true');
  assert.equal(globalThis.document.activeElement, nameInput);
  nameInput.value = 'Mira Updated';
  dom.byIdMap.get('f-pbio').value = 'Device bio';
  nameInput.focus();
  await dispatchAction('saveProfile', {});
  assert.equal(dom.screenEl.querySelector('[data-act="editProfile"]'), editProfile);
  assert.equal(globalThis.document.activeElement, editProfile);
  assert.equal(dom.screenEl.querySelector('#profileName').textContent, 'Mira Updated');
  assert.equal(dom.screenEl.querySelector('#profileBio').textContent, 'Device bio');

  // 6. Trash: restore removes only the restored card and preserves remaining cards
  const store = getStore();
  const [e1, e2] = store.get().entries;
  await store.trash(e1.id);
  await store.trash(e2.id);
  go('trash');
  // Cards are added within a per-frame time budget, so a busy machine needs more frames.
  for (let i = 0; i < 20 && dom.screenEl.querySelectorAll('.card').length < 2; i += 1) dom.flushFrame();
  assert.equal(dom.screenEl.querySelectorAll('.card').length, 2);
  const secondCardBefore = dom.screenEl.querySelectorAll('.card')[1];
  await dispatchAction('restore', { id: e1.id });
  assert.equal(dom.screenEl.querySelectorAll('.card').length, 1);
  assert.equal(dom.screenEl.querySelectorAll('.card')[0], secondCardBefore);
});

test('Profile favourite picker saves to its slot, excludes duplicates, and restores focus after removal', async () => {
  await startApp({ storage: makeStorage(), demo: true, skipGlobalListeners: true });
  go('account');
  const entry = state().entries[0];
  const shelf = dom.screenEl.querySelector('#profileShelf');
  const empty = shelf.querySelector('[data-id="2"]');
  await dispatchAction('pickProfileFavourite', empty.dataset, empty);
  const picker = panelBy('profilePicker').el;
  const search = picker.querySelector('#f-profile-find');
  search.value = entry.title;
  await globalThis.document.dispatch('input', { target: search });
  const result = picker.querySelector(`[data-id="${entry.id}"]`);
  assert.ok(result);
  await dispatchAction('assignProfileFavourite', result.dataset, result);
  assert.deepEqual(ui.profileSettings.get().favourites, [null, null, entry.id, null]);
  const filled = shelf.querySelector('[data-id="2"]');
  assert.equal(filled.dataset.act, 'profileFavourite');
  assert.equal(globalThis.document.activeElement, filled);

  const second = shelf.querySelector('[data-id="1"]');
  await dispatchAction('pickProfileFavourite', second.dataset, second);
  const secondPicker = panelBy('profilePicker').el;
  secondPicker.querySelector('#f-profile-find').value = entry.title;
  await globalThis.document.dispatch('input', { target: secondPicker.querySelector('#f-profile-find') });
  assert.equal(secondPicker.querySelector(`[data-id="${entry.id}"]`), null);
  closeAll();

  await dispatchAction('profileFavourite', filled.dataset, filled);
  const remove = panelBy('profileSeries').el.querySelector('[data-act="removeProfileFavourite"]');
  await dispatchAction('removeProfileFavourite', remove.dataset, remove);
  assert.deepEqual(ui.profileSettings.get().favourites, [null, null, null, null]);
  assert.equal(shelf.querySelector('[data-id="2"]').dataset.act, 'pickProfileFavourite');
  assert.equal(globalThis.document.activeElement, shelf.querySelector('[data-id="2"]'));
});
