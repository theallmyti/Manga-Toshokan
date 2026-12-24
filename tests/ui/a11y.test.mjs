// Accessibility tests covering N13: 200%/Android font scales, landscape/320px CSS, TalkBack semantics,
// non-repeated live messages, panel focus/inert management, keyboard navigation, reduced motion, prefers-contrast, and solid surfaces.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = fileURLToPath(new URL('../..', import.meta.url));

/** Installs lightweight DOM stubs supporting panels, focus tracking, menus, search, and live announcements. */
function installA11yDom() {
  const listeners = new Map();
  let reducedMotion = false;
  const byIdMap = new Map();

  /** Creates one stub element tracking attributes, classes, focus, and children. */
  function elStub(tag = 'div') {
    const attrs = new Map();
    const classSet = new Set();
    const styles = new Map();
    const elListeners = new Map();
    const children = [];
    let html = '';
    let text = '';
    const el = {
      tagName: String(tag).toUpperCase(),
      id: '',
      value: '',
      open: false,
      hidden: false,
      disabled: false,
      inert: false,
      isConnected: true,
      tabIndex: 0,
      scrollTop: 0,
      clientHeight: 600,
      scrollHeight: 600,
      offsetWidth: 400,
      offsetHeight: 320,
      dataset: {},
      children,
      parentElement: null,
      classList: {
        add: (...n) => n.filter(Boolean).forEach((x) => classSet.add(x)),
        remove: (...n) => n.filter(Boolean).forEach((x) => classSet.delete(x)),
        toggle: (n, f) => {
          const on = f === undefined ? !classSet.has(n) : Boolean(f);
          if (on) classSet.add(n); else classSet.delete(n);
        },
        contains: (n) => classSet.has(n),
      },
      get className() { return [...classSet].join(' '); },
      set className(v) {
        classSet.clear();
        String(v || '').split(/\s+/).filter(Boolean).forEach((x) => classSet.add(x));
      },
      style: {
        setProperty: (k, v) => styles.set(k, v),
        removeProperty: (k) => styles.delete(k),
        getPropertyValue: (k) => styles.get(k) || '',
      },
      set innerHTML(v) {
        html = String(v);
        children.length = 0;
        for (const m of html.matchAll(/<(div|section|header|h2|p|button|input)\b([^>]*)>/gi)) {
          const ch = elStub(m[1]);
          const idM = m[2].match(/\bid="([^"]+)"/i);
          const clsM = m[2].match(/\bclass="([^"]+)"/i);
          const actM = m[2].match(/\bdata-act="([^"]+)"/i);
          const keyM = m[2].match(/\bdata-key="([^"]+)"/i);
          const roleM = m[2].match(/\brole="([^"]+)"/i);
          if (idM) { ch.id = idM[1]; byIdMap.set(ch.id, ch); }
          if (clsM) ch.className = clsM[1];
          if (actM) ch.dataset.act = actM[1];
          if (keyM) ch.dataset.key = keyM[1];
          if (roleM) ch.setAttribute('role', roleM[1]);
          ch.parentElement = el;
          children.push(ch);
        }
      },
      get innerHTML() { return html; },
      set textContent(v) { text = String(v); },
      get textContent() { return text; },
      setAttribute: (k, v) => attrs.set(k, String(v)),
      removeAttribute: (k) => attrs.delete(k),
      getAttribute: (k) => attrs.get(k) ?? null,
      hasAttribute: (k) => attrs.has(k),
      showModal() { this.open = true; },
      close() { this.open = false; },
      focus() { globalThis.document.activeElement = el; el._focused = true; },
      append(...nodes) {
        for (const n of nodes) {
          children.push(n);
          n.parentElement = el;
          if (n.id) byIdMap.set(n.id, n);
        }
      },
      remove() {
        el.isConnected = false;
        if (el.id && byIdMap.get(el.id) === el) byIdMap.delete(el.id);
        const idx = el.parentElement?.children?.indexOf(el) ?? -1;
        if (idx >= 0) el.parentElement.children.splice(idx, 1);
      },
      before: () => {},
      addEventListener(ev, fn) {
        if (!elListeners.has(ev)) elListeners.set(ev, []);
        elListeners.get(ev).push(fn);
      },
      removeEventListener: () => {},
      dispatch(ev, extra = {}) {
        const list = elListeners.get(ev) || [];
        let prevented = false;
        let stopped = false;
        const event = {
          type: ev,
          target: el,
          preventDefault() { prevented = true; },
          stopPropagation() { stopped = true; },
          get defaultPrevented() { return prevented; },
          get propagationStopped() { return stopped; },
          ...extra,
        };
        list.forEach((fn) => fn(event));
        return event;
      },
      contains: (other) => Boolean(other && (other === el || children.includes(other) || children.some((c) => c.contains?.(other)))),
      closest: (sel) => {
        let cur = el;
        while (cur) {
          if (sel === 'dialog.panel' && cur.tagName === 'DIALOG' && cur.classList.contains('panel')) return cur;
          if (sel === '[hidden]' && cur.hidden) return cur;
          cur = cur.parentElement;
        }
        return null;
      },
      matches: () => false,
      getBoundingClientRect: () => ({ left: 16, top: 100, right: 180, bottom: 148, width: 164, height: 48 }),
      getClientRects: () => [{}],
      querySelector(sel) {
        if (sel.startsWith('#') && byIdMap.has(sel.slice(1))) return byIdMap.get(sel.slice(1));
        if (sel === '.psay') return children.find((c) => c.classList.contains('psay')) || byIdMap.get('psay') || null;
        if (sel.startsWith('.')) return children.find((c) => c.classList.contains(sel.slice(1))) || null;
        if (sel === 'h2') return children.find((c) => c.tagName === 'H2') || null;
        return null;
      },
      querySelectorAll(sel) {
        if (sel.includes('[data-act="solidSurface"]')) {
          return children.filter((c) => c.dataset?.act === 'solidSurface');
        }
        if (sel.includes('a[href]')) return children.filter((c) => c.tagName === 'BUTTON' || c.tagName === 'INPUT');
        return [];
      },
    };
    return el;
  }

  const root = elStub('html');
  const body = elStub('body');
  const screen = elStub('main'); screen.id = 'screen';
  const dock = elStub('div'); dock.id = 'dock';
  const live = elStub('div'); live.id = 'live';
  const search = elStub('div'); search.id = 'search'; search.hidden = true;
  const searchInput = elStub('input'); searchInput.id = 'searchInput'; searchInput.hidden = false;
  const searchClose = elStub('button'); searchClose.dataset.act = 'searchClose';
  const searchSay = elStub('div'); searchSay.id = 'searchSay';
  const hits = elStub('div'); hits.id = 'hits';
  const snackSlot = elStub('div'); snackSlot.id = 'snackSlot';
  const snacks = elStub('div'); snacks.id = 'snacks';
  search.append(searchInput, searchClose, snackSlot, searchSay, hits);
  const backdrop = elStub('div'); backdrop.id = 'backdrop';
  const meta = elStub('meta');

  [screen, dock, live, search, searchInput, searchClose, searchSay, hits, snackSlot, snacks, backdrop].forEach((e) => {
    if (e.id) byIdMap.set(e.id, e);
    if (e.parentElement === null) body.append(e);
  });

  globalThis.__MANGA_SKIP_AUTOSTART__ = true;
  globalThis.document = {
    documentElement: root,
    body,
    activeElement: body,
    hidden: false,
    createElement: (t) => elStub(t),
    querySelector(sel) {
      if (sel === 'dialog.panel[open] .psay') {
        const d = body.children.find((c) => c.tagName === 'DIALOG' && c.open);
        return d ? d.querySelector('.psay') : null;
      }
      if (sel === 'dialog.panel[open]') return body.children.find((c) => c.tagName === 'DIALOG' && c.open) || null;
      if (sel === 'meta[name="theme-color"]') return meta;
      if (sel.startsWith('#')) return byIdMap.get(sel.slice(1)) || null;
      return null;
    },
    querySelectorAll(sel) {
      if (sel === 'dialog.closing') return [];
      if (sel.includes('[data-act="solidSurface"]')) {
        const d = body.children.find((c) => c.tagName === 'DIALOG' && c.open);
        return d ? d.querySelectorAll(sel) : [];
      }
      return [];
    },
    addEventListener(ev, fn) {
      if (!listeners.has(ev)) listeners.set(ev, []);
      listeners.get(ev).push(fn);
    },
    removeEventListener: () => {},
  };
  globalThis.window = globalThis;
  globalThis.innerWidth = 412;
  globalThis.innerHeight = 915;
  globalThis.scrollY = 0;
  globalThis.scrollTo = () => {};
  globalThis.requestAnimationFrame = () => 0;
  globalThis.cancelAnimationFrame = () => {};
  globalThis.location = { search: '' };
  globalThis.history = { replaceState: () => {}, pushState: () => {}, back: () => {}, go: () => {} };
  globalThis.matchMedia = (q) => ({
    matches: q.includes('prefers-reduced-motion') ? reducedMotion : false,
    addEventListener: () => {},
  });
  globalThis.CSS = { escape: (s) => String(s) };

  return {
    root,
    body,
    live,
    search,
    searchInput,
    searchClose,
    searchSay,
    snacks,
    setReducedMotion: (v) => { reducedMotion = Boolean(v); },
  };
}

const dom = installA11yDom();
const { calm } = await import('../../app/ui/dom.js');
const { openPanel, closePanel, fit, say, stepBack, topPanel, setPanelHooks } = await import('../../app/ui/panel.js');
const { snack, announce } = await import('../../app/ui/notice.js');
const { openMenu, closeMenu } = await import('../../app/ui/menu.js');
const { registerSearch, startSearch, endSearch } = await import('../../app/screens/search.js');
const { registerLibrary } = await import('../../app/screens/library.js');
const { dispatchAction, ui, setStore } = await import('../../app/ui/router.js');
const { registerSettings } = await import('../../app/screens/settings.js');
const { cardHTML } = await import('../../app/ui/card.js');
const { startApp } = await import('../../app/start.js');

/** Opens a panel with instrumented styles and a deterministic clock for real drag handlers. */
function motionPanel(t, reduced = false) {
  const frames = new Map();
  let at = 1000;
  let id = 0;
  t.mock.method(performance, 'now', () => at);
  t.mock.method(globalThis, 'requestAnimationFrame', (step) => { frames.set(++id, step); return id; });
  t.mock.method(globalThis, 'cancelAnimationFrame', (key) => frames.delete(key));
  dom.setReducedMotion(reduced);
  const p = openPanel({ title: 'Details', body: '<p>First section</p>', expand: 'Show all', instant: true });
  const grow = document.createElement('div');
  grow.className = 'grow';
  grow.hidden = true;
  p.content.append(grow);
  const shrink = p.el.querySelector('.pexpand');
  p.box.querySelectorAll = (selector) => selector === '.grow, .shrink' ? [grow, shrink] : [];
  const writes = [];
  for (const node of [p.box, grow, shrink]) {
    let height = node.style.height;
    Object.defineProperty(node.style, 'height', {
      get: () => height,
      set: (value) => { height = value; writes.push({ node, value }); },
    });
  }
  const handle = p.el.querySelector('.handle');
  const fades = [];
  p.box.animate = (keyframes, options) => { fades.push([keyframes, options]); };
  const oldHeight = innerHeight;
  t.after(() => {
    globalThis.innerHeight = oldHeight;
    dom.setReducedMotion(true);
    closePanel(p, { force: true, drill: true });
    dom.setReducedMotion(false);
  });

  /** Advances one animation frame or the requested amount of idle time. */
  function frame(ms = 16) {
    at += ms;
    const pending = [...frames.values()];
    frames.clear();
    pending.forEach((step) => step(at));
  }

  /** Sends a handle pointer event with a fixed primary pointer. */
  function pointer(type, clientY) {
    return handle.dispatch(type, { pointerId: 1, isPrimary: true, button: 0, clientY });
  }

  /** Advances the spring, checking that only the final frame can write the real height. */
  function finish() {
    const before = writes.length;
    for (let i = 0; frames.size && i < 90; i += 1) {
      frame();
      if (frames.size) assert.equal(writes.length, before, 'intermediate spring frame rewrote a height');
    }
    assert.equal(frames.size, 0);
    assert.equal(p.moving, false);
    assert.equal(p.box.style.transform, '');
    assert.ok(writes.every(({ node }) => node === p.box), 'a detent section resized');
  }

  return { p, grow, shrink, writes, frame, pointer, finish, handle, frames, fades };
}

test('panel drag and spring use translation and opacity until both detents commit', (t) => {
  const m = motionPanel(t);
  m.pointer('pointerdown', 750);
  m.pointer('pointermove', 730);
  assert.equal(m.p.box.style.height, `${m.p.full}px`);
  assert.equal(m.writes.length, 1, 'the gesture sizes its motion layout once');
  for (const y of [650, 550, 420, 310]) {
    m.frame();
    m.pointer('pointermove', y);
    assert.equal(m.writes.length, 1);
    assert.match(m.p.box.style.transform, /^translateY\(/);
    assert.ok(m.grow.style.opacity > 0 && m.grow.style.opacity < 1);
    assert.equal(m.grow.style.opacity + m.shrink.style.opacity, 1);
  }
  m.frame(100);
  m.pointer('pointerup', 310);
  m.finish();
  assert.equal(m.p.box.style.height, `${m.p.full}px`);
  assert.equal(m.p.el.dataset.stage, 'full');
  assert.equal(m.grow.hidden, false);
  assert.equal(m.shrink.hidden, true);
  assert.equal(m.handle.getAttribute('aria-expanded'), 'true');

  m.frame(400);
  m.handle.dispatch('click');
  m.finish();
  assert.equal(m.p.box.style.height, `${m.p.partial}px`);
  assert.equal(m.p.el.dataset.stage, 'partial');
  assert.equal(m.grow.hidden, true);
  assert.equal(m.shrink.hidden, false);
  assert.equal(m.handle.getAttribute('aria-expanded'), 'false');
});

test('canceling a drag that grabbed a spring restores the last detent', (t) => {
  const m = motionPanel(t);
  m.handle.dispatch('click');
  m.frame(48);
  assert.equal(m.p.stage, 'full');
  m.pointer('pointerdown', 440);
  assert.equal(m.frames.size, 0);
  m.pointer('pointermove', 425);
  m.frame();
  m.pointer('pointermove', 490);
  m.pointer('pointercancel', 490);
  assert.equal(m.p.stage, 'partial');
  assert.equal(m.p.box.style.height, `${m.p.partial}px`);
  assert.equal(m.p.box.style.transform, '');
  assert.equal(m.p.el.classList.contains('dragging'), false);
  assert.equal(m.p.moving, false);
  assert.equal(m.grow.hidden, true);
  assert.equal(m.frames.size, 0);
});

test('a viewport resize commits the spring with the new available height', (t) => {
  const m = motionPanel(t);
  m.handle.dispatch('click');
  m.frame();
  globalThis.innerHeight = 360;
  fit(m.p);
  assert.equal(m.frames.size, 0);
  assert.equal(m.p.el.classList.contains('tight'), true);
  assert.equal(m.p.box.style.height, '360px');
  assert.equal(m.p.box.style.transform, '');
  assert.equal(m.p.settledStage, 'full');
});

test('dragging past the bottom detent slides out without resizing and restores focus', (t) => {
  const opener = document.createElement('button');
  opener.focus();
  const m = motionPanel(t);
  m.pointer('pointerdown', 510);
  m.pointer('pointermove', 525);
  m.frame(32);
  m.pointer('pointermove', 760);
  assert.ok(m.p.scrim.style.opacity < 1);
  m.pointer('pointerup', 760);
  assert.equal(topPanel(), undefined);
  assert.equal(m.p.closing, 'slide');
  assert.equal(document.activeElement, opener);
  const before = m.writes.length;
  for (let i = 0; m.frames.size && i < 90; i += 1) m.frame();
  assert.equal(m.frames.size, 0);
  assert.equal(m.writes.length, before);
  assert.equal(m.p.el.isConnected, false);
});

test('reduced-motion drag changes detent with a short opacity fade and no spring', (t) => {
  const m = motionPanel(t, true);
  m.pointer('pointerdown', 745);
  m.pointer('pointermove', 730);
  m.frame(20);
  m.pointer('pointermove', 460);
  assert.equal(m.writes.length, 0);
  assert.equal(m.p.box.style.transform, '');
  m.pointer('pointerup', 460);
  assert.equal(m.p.box.style.height, `${m.p.full}px`);
  assert.equal(m.p.el.dataset.stage, 'full');
  assert.equal(m.frames.size, 0);
  assert.deepEqual(m.fades, [[[{ opacity: 0.75 }, { opacity: 1 }], { duration: 150 }]]);
});

test('CSS supports 200%/1.3x font scale wrapping, landscape expand visibility, prefers-contrast, reduced-motion, and solid surfaces', () => {
  const tokens = readFileSync(join(ROOT, 'app/styles/tokens.css'), 'utf8');
  const base = readFileSync(join(ROOT, 'app/styles/base.css'), 'utf8');
  const parts = readFileSync(join(ROOT, 'app/styles/parts.css'), 'utf8');
  const screens = readFileSync(join(ROOT, 'app/styles/screens.css'), 'utf8');
  const login = readFileSync(join(ROOT, 'app/styles/login.css'), 'utf8');

  // prefers-contrast rules in tokens, parts, and login
  assert.match(tokens, /@media\s*\(prefers-contrast:\s*more\)/);
  assert.match(parts, /@media\s*\(prefers-contrast:\s*more\)/);
  assert.match(login, /@media\s*\(prefers-contrast:\s*more\)/);

  // prefers-reduced-motion
  assert.match(base, /@media\s*\(prefers-reduced-motion:\s*reduce\)/);
  assert.match(login, /@media\s*\(prefers-reduced-motion:\s*reduce\)/);

  // solid-surface setting without blur
  assert.match(tokens, /\[data-surface="solid"\]/);
  assert.match(parts, /\[data-surface="solid"\][\s\S]*backdrop-filter:\s*none\s*!important/);

  // 200% & 320px & landscape rules: no vw lock on .seg.five or .tab, block-only intrinsic size, landscape .tight keeps expand, .wide rail scales with rem
  assert.doesNotMatch(parts, /\.seg\.five\s+\.row[^}]*min\(\.875rem/);
  assert.doesNotMatch(parts, /\.tab\s*\{[^}]*min\(\.75rem/);
  assert.match(parts, /\.tiles\s*\{[^}]*auto-fit/);
  assert.match(parts, /contain-intrinsic-block-size:\s*auto\s+\d+px/);
  assert.doesNotMatch(parts, /\.tight\s+\.pexpand\s*\{\s*display:\s*none/);
  assert.match(screens, /--rail-w:\s*max\(88px,\s*5\.5rem\)/);
  assert.match(screens, /\.wide\s+#dock\s*\{[^}]*max-height:/);
  assert.match(screens, /#hits \.empty\s*\{[^}]*overflow-wrap: anywhere/);
  assert.match(screens, /\.stats-list dd\s*\{[^}]*white-space: nowrap/);
  assert.match(screens, /\.swipe-area\s*\{[^}]*overflow-x: clip/);
  assert.match(base, /h1, h2, h3\s*\{[^}]*overflow-wrap: break-word; hyphens: manual/);
  assert.match(parts, /dialog\.panel\[open\]:not\(\.closing\)[^\n]*#snacks[^\n]*visibility: hidden/);
  assert.match(parts, /\.pexpand \.part span\s*\{[^}]*overflow-wrap: break-word/);
  assert.match(screens, /\.swatches\s*\{[^}]*repeat\(auto-fit/);
  assert.match(screens, /\.site-row\s*\{ display: grid; grid-template-columns: minmax\(0, 1fr\)/);
  assert.match(screens, /\.hit > \.plus\s*\{[^}]*white-space: nowrap/);
  assert.match(parts, /\.head::before\s*\{[^}]*var\(--page\) calc\(100% - 24px\)/);
  assert.doesNotMatch(parts, /\.status\s*\{[^}]*flex-wrap:\s*wrap/);
  assert.match(login, /@media\s*\(max-height:\s*36rem\)/);
});

test('TalkBack semantics: HTML landmarks, card names/roles, panel aria-modal/inert stacking, and non-repeated live messages', async () => {
  const html = readFileSync(join(ROOT, 'app/index.html'), 'utf8');
  assert.match(html, /<html lang="en"/);
  assert.ok(html.indexOf('class="skip"') < html.indexOf('<main id="screen"'));
  assert.ok(html.indexOf('<main id="screen"') < html.indexOf('<div id="dock"'));
  assert.match(html, /id="search" role="dialog" aria-modal="true" aria-label="Search"/);
  assert.match(html, /id="searchSay"[^>]*role="status" aria-live="polite"/);

  // Duplicate role="status" removed from inline hint elements inside panels
  const libJs = readFileSync(join(ROOT, 'app/screens/library.js'), 'utf8');
  const updJs = readFileSync(join(ROOT, 'app/screens/updates.js'), 'utf8');
  const editJs = readFileSync(join(ROOT, 'app/screens/edit.js'), 'utf8');
  assert.doesNotMatch(libJs, /id="checkText"[^>]*role="status"/);
  assert.doesNotMatch(updJs, /id="checkText"[^>]*role="status"/);
  assert.doesNotMatch(editJs, /id="fillHint"[^>]*role="status"/);

  // Card HTML uses alt="" for decorative cover and clear labels for every control
  const card = cardHTML({
    id: 'lamp', title: 'Lamp Keeper', url: 'https://inkharbor.example/lamp',
    chapter: 10, status: 'reading', site: 'Inkharbor', cover: 'lamp', sources: [], check: '',
  });
  assert.match(card, /<img[^>]*alt=""/);
  assert.match(card, /aria-label="\+1 chapter, Lamp Keeper"/);
  assert.match(card, /aria-label="Set chapter, Lamp Keeper"/);
  assert.match(card, /aria-label="Edit Lamp Keeper"/);
  assert.match(card, /aria-label="Delete Lamp Keeper"/);

  // Live messages deduplicate immediate repeats (< 500ms) while distinct updates still announce
  announce('Saved Series A');
  assert.equal(dom.live.textContent, 'Saved Series A');
  dom.live.textContent = 'cleared-marker';
  announce('Saved Series A');
  assert.equal(dom.live.textContent, 'cleared-marker', 'identical back-to-back announcement must not repeat');
  announce('Saved Series B');
  assert.equal(dom.live.textContent, 'Saved Series B');

  // Panels set aria-modal, announce title via aria-labelledby, inert background stacked panels, and restore focus on close
  dom.setReducedMotion(true);
  assert.equal(calm(), true);
  const opener = dom.body.ownerDocument?.createElement?.('button') || globalThis.document.createElement('button');
  opener.focus();
  let locked = false;
  setPanelHooks({ onPageLock: () => { locked = true; } });
  const p1 = openPanel({ key: 'p1', title: 'First Panel', body: '<p>One</p>' });
  assert.equal(locked, true);
  setPanelHooks({ onPageLock: null });
  assert.equal(p1.el.getAttribute('aria-modal'), 'true');
  assert.ok(p1.el.getAttribute('aria-labelledby'));
  assert.match(p1.el.innerHTML, /<div class="handle" aria-hidden="true">/);
  p1.el.querySelector('.handle').dispatch('click');
  assert.equal(topPanel(), p1);
  const p2 = openPanel({ key: 'p2', title: 'Second Panel', body: '<p>Two</p>', expand: 'Show more' });
  assert.match(p2.el.innerHTML, /<button type="button" class="handle" aria-expanded="false" aria-label="Make larger">/);
  assert.equal(p1.el.inert, true, 'underlying panel must be inert while stacked panel is open');
  say('Inside top panel');
  assert.equal(p2.el.querySelector('.psay').textContent, 'Inside top panel');
  closePanel(p2, { force: true });
  assert.equal(p2.el.inert, true);
  assert.equal(p1.el.inert, false);
  closePanel(p1, { force: true });
  assert.equal(topPanel(), undefined);
});

test('Keyboard navigation: status menu arrows/Escape, Search focus trap & Escape', () => {
  registerSearch();
  const trigger = globalThis.document.createElement('button');
  trigger.focus();
  openMenu(trigger, 'reading', () => {});
  const menu = globalThis.document.querySelector('#menu');
  assert.ok(menu);
  assert.equal(trigger.getAttribute('aria-expanded'), 'true');
  menu.dispatch('keydown', { key: 'ArrowDown' });
  assert.equal(globalThis.document.activeElement.dataset.key, 'on_break');
  menu.dispatch('keydown', { key: 'End' });
  assert.equal(globalThis.document.activeElement.dataset.key, 'cancelled');
  menu.dispatch('keydown', { key: 'Home' });
  assert.equal(globalThis.document.activeElement.dataset.key, 'reading');
  menu.dispatch('keydown', { key: 'Escape' });
  assert.equal(globalThis.document.querySelector('#menu'), null);
  assert.equal(globalThis.document.activeElement, trigger);

  // Search traps Tab inside #search and closes on Escape returning focus
  setPanelHooks({ isSearching: () => ui.searching });
  ui.query = '';
  startSearch();
  assert.equal(ui.searching, true);
  dom.searchClose.focus();
  const tabFwd = dom.search.dispatch('keydown', { key: 'Tab', shiftKey: false });
  assert.equal(tabFwd.defaultPrevented, true);
  assert.equal(globalThis.document.activeElement, dom.searchInput);
  const tabBack = dom.search.dispatch('keydown', { key: 'Tab', shiftKey: true });
  assert.equal(tabBack.defaultPrevented, true);
  assert.equal(globalThis.document.activeElement, dom.searchClose);
  dom.search.dispatch('keydown', { key: 'Escape' });
  assert.equal(ui.searching, false);
});

test('the Edit status menu updates the draft and its trigger label', async () => {
  registerLibrary();
  const trigger = document.createElement('button');
  ui.draft = { status: 'reading' };
  try {
    await dispatchAction('status', {}, trigger);
    const menu = document.querySelector('#menu');
    const item = menu.children.find((row) => row.dataset.key === 'completed');
    menu.dispatch('click', { target: { closest: () => item } });
    assert.equal(ui.draft.status, 'completed');
    assert.match(trigger.innerHTML, /Completed/);
  } finally {
    ui.draft = null;
    closeMenu();
  }
});

test('the Edit panel Sources button lists every saved site and Back returns to Edit', async () => {
  registerLibrary();
  const sources = [
    { site: 'Inkharbor', url: 'https://inkharbor.example/a', chapter: 12, checkedAt: 1000 },
    { site: 'Panelyard', url: 'https://panelyard.example/a', chapter: null, checkedAt: null },
  ];
  const entry = { id: 'a', title: 'Sample', chapter: 10, status: 'reading', site: 'Inkharbor', url: sources[0].url, sources };
  setStore({ get: () => ({ entries: [entry], trash: [], privateEntries: [], settings: { sites: [] }, sync: { online: true } }) });
  const under = openPanel({ key: 'edit', title: 'Sample', body: '<p>Form</p>', instant: true });
  try {
    await dispatchAction('sources', { id: 'a' });
    const top = topPanel();
    assert.equal(top.key, 'sources');
    assert.match(top.el.innerHTML, /Inkharbor[\s\S]*Ch\. 12/);
    assert.match(top.el.innerHTML, /Panelyard[\s\S]*No chapter number yet/);
    stepBack();
    assert.equal(topPanel(), under);
    assert.equal(under.el.inert, false);
  } finally {
    closePanel(under, { force: true });
  }
});

test('Solid surfaces setting persists via storage and toggles data-surface="solid" cleanly', async () => {
  const mem = new Map();
  const storage = {
    async get(k) { return mem.get(k) ?? null; },
    async set(k, v) { mem.set(k, v); },
    async remove(k) { mem.delete(k); },
  };
  await startApp({ storage, demo: true, skipGlobalListeners: true });
  assert.equal(dom.root.dataset.surface, '');

  await dispatchAction('solidSurface', { key: 'on' });
  await new Promise((r) => setTimeout(r, 20));
  assert.equal(dom.root.dataset.surface, 'solid');
  assert.equal(mem.get('ui:solidSurface:v1'), '1');

  // Re-booting restores Solid surfaces from durable storage
  dom.root.dataset.surface = '';
  await startApp({ storage, demo: true, skipGlobalListeners: true });
  assert.equal(dom.root.dataset.surface, 'solid');

  await dispatchAction('solidSurface', { key: 'off' });
  await new Promise((r) => setTimeout(r, 20));
  assert.equal(dom.root.dataset.surface, '');
  assert.equal(mem.get('ui:solidSurface:v1'), '0');
});
