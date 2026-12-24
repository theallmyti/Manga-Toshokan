// Integration tests for GitHub release update popup (N31), backup save/share/restore, First Run profile,
// For You formula + dislike feedback, native lock/secure/notification/background-check wiring, and font-scale CSS fixes.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';
import { createStore } from '../../app/data/store.js';

const ROOT = fileURLToPath(new URL('../..', import.meta.url));

/** Installs interactive DOM stubs for testing screens, panels, forms, and startApp integration. */
function installDom() {
  const byIdMap = new Map();
  const docListeners = new Map();

  /** Matches simple selectors used by screens (#id, .class, tag, [data-act]). */
  function matches(node, sel) {
    if (!node || !sel) return false;
    return sel.split(',').some((part) => {
      let s = part.trim();
      const actM = s.match(/\[data-act="([^"]+)"\]/);
      if (actM) {
        if (node.dataset?.act !== actM[1]) return false;
        s = s.replace(actM[0], '');
      }
      if (s.startsWith('#')) return node.id === s.slice(1);
      if (s.startsWith('.')) return node.classList.contains(s.slice(1));
      if (!s) return true;
      return node.tagName === s.toUpperCase();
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

  /** Creates a lightweight DOM element stub. */
  function createEl(tag = 'div') {
    const attrs = new Map();
    const styles = new Map();
    const classSet = new Set();
    const children = [];
    const elListeners = new Map();
    let html = '';
    let text = '';
    const el = {
      tagName: tag.toUpperCase(),
      id: '',
      type: tag === 'input' ? 'text' : '',
      value: '',
      open: false,
      hidden: false,
      disabled: false,
      inert: false,
      isConnected: true,
      scrollTop: 0,
      clientHeight: 600,
      scrollHeight: 600,
      offsetWidth: 412,
      offsetHeight: 320,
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
        children.length = 0;
        for (const m of html.matchAll(/<(input|button|form|p|h1|h2|div|section|header)\b([^>]*)>/gi)) {
          const ch = createEl(m[1].toLowerCase());
          const idM = m[2].match(/\bid="([^"]+)"/i);
          const clsM = m[2].match(/\bclass="([^"]+)"/i);
          const actM = m[2].match(/\bdata-act="([^"]+)"/i);
          const keyM = m[2].match(/\bdata-key="([^"]+)"/i);
          const valM = m[2].match(/\bvalue="([^"]*)"/i);
          if (idM) { ch.id = idM[1]; byIdMap.set(ch.id, ch); }
          if (clsM) ch.className = clsM[1];
          if (actM) ch.dataset.act = actM[1];
          if (keyM) ch.dataset.key = keyM[1];
          if (valM) ch.value = valM[1];
          ch.parentElement = el;
          children.push(ch);
        }
      },
      get innerHTML() { return html; },
      set textContent(v) { text = String(v); },
      get textContent() { return text || html.replace(/<[^>]+>/g, ''); },
      setAttribute: (k, v) => attrs.set(k, String(v)),
      removeAttribute: (k) => attrs.delete(k),
      getAttribute: (k) => attrs.get(k) ?? null,
      showModal() { this.open = true; },
      close() { this.open = false; },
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
      append: (...nodes) => nodes.forEach((n) => { children.push(n); n.parentElement = el; n.isConnected = true; if (n.id) byIdMap.set(n.id, n); }),
      replaceChildren: () => { children.length = 0; html = ''; },
      before: () => {},
      remove: () => {
        el.isConnected = false;
        const idx = el.parentElement?.children?.indexOf(el) ?? -1;
        if (idx >= 0) el.parentElement.children.splice(idx, 1);
      },
      focus: () => { el._focused = true; },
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
        if (sel.startsWith('#') && byIdMap.has(sel.slice(1))) return byIdMap.get(sel.slice(1));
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
    querySelector: (sel) => (sel === 'meta[name="theme-color"]') ? metaEl : (sel.startsWith('#') ? byIdMap.get(sel.slice(1)) || null : findAll(bodyEl, sel)[0] || null),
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
  globalThis.history = { replaceState: () => {}, pushState: () => {}, back: () => {}, go: () => {} };
  const scrollListeners = [];
  globalThis.addEventListener = (ev, fn) => { if (ev === 'scroll') scrollListeners.push(fn); };
  globalThis.removeEventListener = () => {};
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
  return { rootEl, bodyEl, screenEl, byIdMap, createEl, scrollListenerCount: () => scrollListeners.length, fireScroll() {
    scrollListeners.forEach((fn) => fn({ target: globalThis.document }));
  }, flushFrame() {
    for (const [id, fn] of [...frames]) {
      if (frames.delete(id)) fn(performance.now());
    }
  } };
}

const dom = installDom();
const { startApp } = await import('../../app/start.js');
const { parseGitHubRelease, fetchGitHubRelease, checkForAppUpdate, updatesPanel } = await import('../../app/screens/updates.js');
const { backupHTML, notificationsHTML, restorePanel } = await import('../../app/screens/settings.js');
const { first, firstNext, resetFirstRun } = await import('../../app/screens/firstrun.js');
const { forYouHTML } = await import('../../app/screens/foryou.js');
const { lockRuntime, privateHTML } = await import('../../app/screens/private.js');
const { heroHTML, editPanel, saveForm } = await import('../../app/screens/edit.js');
const { checkPanel } = await import('../../app/screens/library.js');
const { accountHTML } = await import('../../app/screens/account.js');
const { clearAllSnacks, dropSnack, snack, snackEl } = await import('../../app/ui/notice.js');
const { closeMenu, getMenuOwner, openMenu } = await import('../../app/ui/menu.js');
const { closeAll, closePanel, panelBy } = await import('../../app/ui/panel.js');
const { dispatchAction, getStore, go, setStore, ui } = await import('../../app/ui/router.js');
const { newsHTML } = await import('../../app/ui/card.js');

test.afterEach(() => {
  closeAll();
  clearAllSnacks(true);
});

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

test('GitHub release feed parsing, 24h Later persistence, Settings check, and safe Download now', async () => {
  assert.equal(parseGitHubRelease({ draft: true, tag_name: 'v9' }), null);
  const parsed = parseGitHubRelease({
    tag_name: 'v1.4.0+5',
    name: 'v1.4.0',
    body: '## What\'s new\n- Faster scrolling\n- <script>alert(1)</script> fixed\nversionCode: 5',
    assets: [
      { name: 'notes.txt', browser_download_url: 'https://releases.example/notes.txt' },
      { name: 'app.apk', browser_download_url: 'https://releases.example/app.apk' },
    ],
  });
  assert.equal(parsed.versionCode, 5);
  assert.equal(parsed.versionName, 'v1.4.0');
  assert.deepEqual(parsed.notes, ['Faster scrolling', '<script>alert(1)</script> fixed']);
  assert.equal(parsed.downloadUrl, 'https://releases.example/app.apk');
  assert.equal(parsed.unsafeUrl, false);

  const unsafe = parseGitHubRelease({
    tag_name: 'v6',
    body: '- Fix',
    html_url: 'http://insecure.example/v6.apk',
  });
  assert.equal(unsafe.downloadUrl, '');
  assert.equal(unsafe.unsafeUrl, true);

  let fetchedUrl = '';
  const fetched = await fetchGitHubRelease({
    url: 'https://api.github.example/repos/o/r/releases/latest',
    fetchFn: async (url) => {
      fetchedUrl = url;
      return {
        ok: true,
        async json() {
          return {
            tag_name: 'v3',
            body: '- Cleaner updates',
            assets: [{ name: 'manga.apk', browser_download_url: 'https://releases.example/manga-v3.apk' }],
          };
        },
      };
    },
  });
  assert.equal(fetchedUrl, 'https://api.github.example/repos/o/r/releases/latest');
  assert.equal(fetched.versionCode, 3);

  const storage = makeStorage();
  let openedUrl = '';
  globalThis.window.open = (u) => { openedUrl = u; };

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
          body: '- Offline undo\n- <img src=x> safe',
          assets: [{ name: 'manga.apk', browser_download_url: 'https://releases.example/manga-v3.apk' }],
        };
      },
    }),
    skipGlobalListeners: true,
  });

  // Startup auto-check opened the popup
  await new Promise((r) => setTimeout(r, 15));
  const popup = panelBy('appupdate');
  assert.ok(popup, 'expected startup GitHub release check to open update popup');
  assert.match(popup.el.innerHTML, /Offline undo/);
  assert.doesNotMatch(popup.el.innerHTML, /<img src=x>/);

  // Tapping Later persists laterAt and hides automatic checks for 24h
  await dispatchAction('later', {}, null);
  assert.equal(panelBy('appupdate'), undefined);
  assert.ok(storage.mem.get('ui:updateLaterAt:v1'));
  assert.equal(await checkForAppUpdate({ manual: false }), false);

  // Manual check from Settings ignores Later 24h
  assert.equal(await checkForAppUpdate({ manual: true }), true);
  assert.ok(panelBy('appupdate'));

  // Download now opens the HTTPS link externally and never installs silently
  await dispatchAction('download', {}, null);
  assert.equal(openedUrl, 'https://releases.example/manga-v3.apk');
  assert.equal(panelBy('appupdate'), undefined);
});

test('manual update checks show a specific failure, bad answer, or confirmed current version', async (t) => {
  const prior = ui.checkRelease;
  t.after(() => { ui.checkRelease = prior; });
  ui.checkRelease = () => fetchGitHubRelease({
    url: 'https://api.github.example/releases/latest',
    online: () => true,
    fetchFn: async () => ({ ok: false, status: 429, headers: new Headers({ 'retry-after': '61' }) }),
  });
  assert.equal(await checkForAppUpdate({ manual: true }), false);
  assert.match(snackEl('app').textContent, /GitHub is busy/);
  assert.match(snackEl('app').textContent, /Try again in 2 min/);

  ui.checkRelease = async () => null;
  assert.equal(await checkForAppUpdate({ manual: true }), false);
  assert.match(snackEl('app').textContent, /unreadable update response/);
  assert.doesNotMatch(snackEl('app').textContent, /up to date/i);

  ui.checkRelease = async () => ({ versionCode: ui.appVersion });
  assert.equal(await checkForAppUpdate({ manual: true }), false);
  assert.match(snackEl('app').textContent, /You are up to date/);
});

test('BUG-20: a late update check cannot replace the current dialog or its APK', async (t) => {
  const priorCheck = ui.checkRelease;
  const priorOpen = globalThis.window.open;
  t.after(() => { ui.checkRelease = priorCheck; globalThis.window.open = priorOpen; });
  const olderReply = Promise.withResolvers();
  const olderFailure = Promise.withResolvers();
  const latest = { versionCode: 3, versionName: '3', downloadUrl: 'https://releases.example/3.apk' };
  let openedUrl;
  globalThis.window.open = (url) => { openedUrl = url; };
  ui.checkRelease = () => olderReply.promise;
  const old = checkForAppUpdate({ manual: true });
  ui.checkRelease = () => olderFailure.promise;
  const failed = checkForAppUpdate({ manual: true });
  ui.checkRelease = async () => latest;

  assert.equal(await checkForAppUpdate({ manual: true }), true);
  const dialog = panelBy('appupdate');
  assert.match(dialog.el.innerHTML, /Version 3/);
  olderReply.resolve({ versionCode: 2, versionName: '2', downloadUrl: 'https://releases.example/2.apk' });
  olderFailure.reject(new Error('Old request failed'));
  assert.equal(await old, false);
  assert.equal(await failed, false);
  assert.equal(panelBy('appupdate'), dialog);
  assert.equal(ui.availableUpdate, latest);
  assert.equal(snackEl('app'), null);
  await dispatchAction('download', {});
  assert.equal(openedUrl, latest.downloadUrl);
  assert.equal(panelBy('appupdate'), undefined);
});

test('Backup save, share, detailed restore preview, and restore execution', async () => {
  const { lockRuntime } = await import('../../app/screens/private.js');
  const storage = makeStorage();
  await startApp({ storage, demo: true, skipGlobalListeners: true });
  const store = getStore();

  const html = backupHTML();
  assert.match(html, /Save backup file/);
  assert.match(html, /Share backup file/);
  assert.match(html, /Choose a file/);

  const backupText = store.exportBackup();
  const parsed = store.readBackup(backupText);
  // Add a trashed and a private entry to verify preview counts and locked-private notice
  const withExtras = {
    ...parsed,
    entries: [
      ...parsed.entries,
      { ...parsed.entries[0], id: 'trashed-one', trashedAt: 1000 },
      { ...parsed.entries[0], id: 'priv-one', private: true, trashedAt: null },
    ],
  };

  lockRuntime.unlocked = false;
  restorePanel(withExtras, { fileName: 'my-backup.json', instant: true });
  const panel = panelBy('restorefile');
  assert.ok(panel);
  assert.match(panel.el.innerHTML, /my-backup\.json/);
  await dispatchAction('restoreYes', {}, null);
  assert.equal(panel.backupReady, undefined);
  dom.flushFrame();
  assert.equal(panel.backupReady, undefined);
  dom.flushFrame();
  const summary = panel.el.querySelector('#backupSummary');
  assert.match(summary.textContent, /1 in Trash/);
  assert.match(summary.textContent, /1 private/);
  assert.equal(panel.el.querySelector('#backupUnlockNote').hidden, false);
  closeAll();

  // Valid public restore updates library
  const newParsed = {
    ...parsed,
    entries: [...parsed.entries, { ...parsed.entries[0], id: 'restored-new', title: 'Restored Series', trashedAt: null }],
  };
  restorePanel(newParsed, { instant: true });
  dom.flushFrame();
  dom.flushFrame();
  await dispatchAction('restoreYes', {}, null);
  assert.ok(store.get().entries.some((e) => e.id === 'restored-new'));
});

test('First Run connects profileApi.loadProfile / saveProfile and handles USERNAME_TAKEN', async () => {
  const storage = makeStorage();
  let savedProfile = null;
  let rejectTakenOnce = true;

  const profileApi = {
    async loadProfile() { return null; },
    async saveProfile(p) {
      if (rejectTakenOnce) {
        rejectTakenOnce = false;
        const err = new Error('Username taken.');
        err.code = 'USERNAME_TAKEN';
        throw err;
      }
      savedProfile = p;
      return p;
    },
  };

  const api = {
    async push() { return { ok: true }; },
    async pull() { return { changes: [], cursor: 0 }; },
    ...profileApi,
  };

  await startApp({ storage, api, demo: false, skipGlobalListeners: true });
  assert.equal(ui.screen, 'firstrun');
  assert.match(dom.screenEl.innerHTML, /What should we call you\?/);

  // Step 1: Name
  dom.byIdMap.get('f-first-name').value = 'Ada';
  await firstNext();
  assert.equal(first.step, 1);

  // Step 2: Username
  dom.byIdMap.get('f-first-username').value = 'ada.reads';
  await firstNext();
  assert.equal(first.step, 2);

  // Step 3: Age
  first.adult = 'no';
  await firstNext();
  assert.equal(first.step, 3);

  // Step 4: Sites
  await firstNext();
  assert.equal(first.step, 4);

  // Step 5: Bar -> triggers saveProfile -> USERNAME_TAKEN bounces back to step 1 cleanly
  await firstNext();
  assert.equal(first.step, 1);
  assert.match(dom.byIdMap.get('e-first-username').textContent, /taken/i);

  // Fix username and advance through remaining steps
  dom.byIdMap.get('f-first-username').value = 'ada.two';
  await firstNext(); // -> step 2
  await firstNext(); // -> step 3
  await firstNext(); // -> step 4
  await firstNext(); // -> saves profile, enters library
  assert.deepEqual(savedProfile, { name: 'Ada', username: 'ada.two', adult: false });
  assert.equal(ui.screen, 'library');
  assert.equal(ui.adult, false);
  resetFirstRun(null);
});

test('For You uses core/recommend.js formula and learns from Not enjoying it feedback', async () => {
  const storage = makeStorage();
  await startApp({ storage, demo: true, skipGlobalListeners: true });
  ui.rec = 'formula';
  ui.suggestions = [
    { id: 's-act', title: 'Punch Mania', genres: ['Action'], site: 'Other', url: 'https://other.example/punch', author: 'A' },
    { id: 's-mys', title: 'Harbor Clues', genres: ['Mystery', 'Sea'], site: 'Inkharbor', url: 'https://inkharbor.example/clues', author: 'R. Aldane' },
  ];
  const before = forYouHTML();
  assert.ok(before.indexOf('Harbor Clues') < before.indexOf('Punch Mania'));

  const saveTaste = ui.saveTaste;
  try {
    ui.saveTaste = async () => { throw new Error('Storage unavailable'); };
    assert.equal(await dispatchAction('dislike', { id: 's-mys', own: '' }, null), false);
    assert.equal(ui.dislikedFeedback.length, 0);
    assert.equal(ui.dismissedRec.has('s-mys'), false);
  } finally {
    ui.saveTaste = saveTaste;
  }

  // A subsequent successful dismissal records taste feedback once.
  await dispatchAction('dislike', { id: 's-mys', own: '' }, null);
  assert.equal(ui.dislikedFeedback.length, 1);
  assert.equal(ui.dismissedRec.has('s-mys'), true);
});

const DAY = 86_400_000;

/** Starts a local For You fixture through the normal direct-open route. */
async function startTasteApp(storage, account, suggestions) {
  const previous = location.search;
  location.search = '?screen=foryou&state=fixture';
  ui.rec = 'formula';
  try {
    await startApp({ storage, account, suggestions, config: { mode: 'demo' }, demo: false, skipGlobalListeners: true });
  } finally {
    location.search = previous;
  }
}

test('BUG-16: a saved skip expires exactly 90 days after it was made', async (t) => {
  const storage = makeStorage();
  const pick = { id: 'cooldown', url: 'https://picks.example/1' };
  const at = 200 * DAY;
  let now = at;
  t.mock.method(Date, 'now', () => now);
  await startTasteApp(storage, 'skip-expiry', [pick]);
  assert.equal(await dispatchAction('dislike', { id: pick.id }), true);

  now = at + 90 * DAY - 1;
  await startTasteApp(storage, 'skip-expiry', [pick]);
  assert.match(dom.screenEl.innerHTML, /data-empty="true"/);
  now += 1;
  go('library');
  go('foryou');
  assert.match(dom.screenEl.innerHTML, /data-empty="false"/);
  await startTasteApp(storage, 'skip-expiry', [pick]);
  assert.match(dom.screenEl.innerHTML, /data-empty="false"/);
  assert.equal(await dispatchAction('dislike', { id: pick.id }), true);
});

test('BUG-17: the first direct For You render honors recent and legacy skips', async (t) => {
  const storage = makeStorage();
  const pick = { id: 'cold-open', url: 'https://picks.example/2' };
  const property = Object.getOwnPropertyDescriptor(dom.screenEl, 'innerHTML');
  const firstRenders = [];
  Object.defineProperty(dom.screenEl, 'innerHTML', {
    ...property,
    set(html) {
      if (html.includes('id="forYouSuggestions"')) firstRenders.push(html);
      property.set.call(this, html);
    },
  });
  t.after(() => Object.defineProperty(dom.screenEl, 'innerHTML', property));

  for (const taste of [
    { feedback: [{ id: pick.id }] },
    { recommended: [pick.id] },
    { feedback: [{ id: pick.id, at: Date.now() - DAY }], recommended: [pick.id] },
  ]) {
    firstRenders.length = 0;
    await storage.set('ui:disliked:v1:skip-cold', JSON.stringify(taste));
    await startTasteApp(storage, 'skip-cold', [pick]);
    assert.match(firstRenders[0], /data-empty="true"/);
  }
});

test('BUG-18: saving a 301st skip retains every active skip across restart', async () => {
  const storage = makeStorage();
  const at = Date.now() - DAY;
  const feedback = Array.from({ length: 300 }, (_, i) => ({ id: `pick-${i}`, at }));
  feedback.push({ id: 'expired', at: at - 90 * DAY });
  const key = 'ui:disliked:v1:many-skips';
  await storage.set(key, JSON.stringify({ feedback, recommended: feedback.map(({ id }) => id) }));
  const first = { id: 'pick-0', url: 'https://picks.example/3' };
  const latest = { id: 'pick-300', url: 'https://picks.example/4' };
  await startTasteApp(storage, 'many-skips', [first, latest]);
  assert.equal(await dispatchAction('dislike', { id: latest.id }), true);
  const saved = JSON.parse(await storage.get(key));
  assert.deepEqual(saved.recommended, [...feedback.slice(0, 300).map(({ id }) => id), latest.id]);
  assert.deepEqual(saved.feedback.map(({ id }) => id), saved.recommended);
  await startTasteApp(storage, 'many-skips', [first]);
  assert.match(dom.screenEl.innerHTML, /data-empty="true"/);
});

test('BUG-19: AI picks and Add both exclude an owned URL with tracking parameters', async (t) => {
  const storage = makeStorage();
  const url = 'https://picks.example/series?id=1';
  const pick = { id: 'tracking-copy', title: '2', url: `${url}&utm_source=qa` };
  await startTasteApp(storage, 'filter-duplicate', [pick]);
  const store = getStore();
  const { id } = await store.add({ title: '1', url });
  await store.setSettings({ aiKey: 'fixture' });
  assert.match(forYouHTML(), /data-empty="true"/);
  ui.rec = 'ai';
  ui.aiPicks = [{ id: pick.id, why: '' }];
  t.after(() => { ui.rec = 'formula'; ui.aiPicks = null; });
  assert.match(forYouHTML(), /data-empty="true"/);
  assert.equal(await dispatchAction('addRec', { id: pick.id }), false);
  assert.deepEqual(store.get().entries.map((entry) => entry.id), [id]);
  assert.equal(store.get().entries[0].url, url);
});

test('Font scale 2.0 CSS prevents mid-word tile breaks and keeps bottom bar on one row', () => {
  const parts = readFileSync(join(ROOT, 'app/styles/parts.css'), 'utf8');
  const screens = readFileSync(join(ROOT, 'app/styles/screens.css'), 'utf8');
  assert.match(parts, /\.tiles\s*\{[^}]*minmax\(min\(100%,\s*4\.6em\)/);
  assert.match(parts, /\.tiles\s+\.part,\s*\.tiles\s+\.solid\s*\{[^}]*overflow-wrap:\s*normal;[^}]*word-break:\s*normal;[^}]*white-space:\s*nowrap/);
  assert.match(parts, /#tabs\s*\{[^}]*grid-template-columns:\s*repeat\(4,\s*minmax\(0,\s*1fr\)\)/);
  assert.match(parts, /\.tab\s+span\s*\{[^}]*white-space:\s*nowrap;[^}]*overflow:\s*hidden/);
  assert.match(screens, /\.wide\s+\.tab\s+span\s*\{[^}]*font-size:\s*1em/);
});

test('Private screen renders clean locked state without private titles and relocks when leaving or hiding', async () => {
  const storage = makeStorage();
  await startApp({ storage, demo: true });
  ui.adult = true;
  lockRuntime.unlocked = false;
  const html = privateHTML();
  assert.match(html, /Locked\./);
  assert.equal(dom.rootEl.dataset.privateProtected, '0');

  lockRuntime.unlocked = true;
  go('private');
  go('library');
  assert.equal(lockRuntime.unlocked, false);

  // R15: hiding the app (backgrounding) locks Private immediately
  lockRuntime.unlocked = true;
  ui.screen = 'private';
  globalThis.document.hidden = true;
  await globalThis.document.dispatch('visibilitychange');
  assert.equal(lockRuntime.unlocked, false);
  globalThis.document.hidden = false;
});

test('Security & correctness fixes: CSP form-action/base-uri, heroHTML style escape, minimal edit patch, and honest match/account', async () => {
  const html = readFileSync(join(ROOT, 'app/index.html'), 'utf8');
  assert.match(html, /form-action 'none'/);
  assert.match(html, /base-uri 'none'/);

  // R14: quote/HTML injection in cover URL cannot escape style attribute
  const hero = heroHTML({ id: 'x', cover: 'https://a.example/x"></div><button data-act="deleteYes">Tap' }, false);
  assert.doesNotMatch(hero, /<button data-act="deleteYes">/);

  // R19: editing only title sends only { title } without overwriting chapter
  const storage = makeStorage();
  await startApp({ storage, demo: true, skipGlobalListeners: true });
  const store = getStore();
  const firstEntry = store.get().entries[0];
  let recordedPatch = null;
  const origEdit = store.edit;
  store.edit = async (id, patch) => { recordedPatch = patch; return origEdit(id, patch); };
  editPanel(firstEntry.id, { instant: true });
  dom.byIdMap.get('f-title').value = `${firstEntry.title} II`;
  await saveForm();
  assert.deepEqual(recordedPatch, { title: `${firstEntry.title} II` });

  // R18: checkPanel never invents fake Short Stories candidates
  await origEdit(firstEntry.id, { check: 'match' });
  checkPanel(firstEntry.id, { instant: true });
  const chk = panelBy('check');
  assert.ok(chk);
  assert.doesNotMatch(chk.el.innerHTML, /Short Stories/);
  closeAll();

  // R17 & R22: Account screen does not falsely claim twice-daily backups or fake-delete the account
  const acc = accountHTML();
  assert.doesNotMatch(acc, /backups made by the app/);
  assert.doesNotMatch(acc, /Delete account|deleteAccount|not ready yet/i);
});

test('Delete on a series asks first, and only the confirm button moves it to Trash', async () => {
  const storage = makeStorage();
  await startApp({ storage, demo: true, appVersion: 2, skipGlobalListeners: true });
  const victim = getStore().get().entries.at(-1);
  await dispatchAction('remove', { id: victim.id }, null);
  const ask = panelBy('removeSeries');
  assert.ok(ask, 'a confirmation opens');
  assert.match(ask.el.innerHTML, /Delete this series\?/);
  assert.match(ask.el.innerHTML, /Trash/);
  assert.ok(getStore().get().entries.some((e) => e.id === victim.id), 'nothing is deleted yet');
  closePanel(ask, { force: true });
  assert.ok(getStore().get().entries.some((e) => e.id === victim.id), 'cancel keeps the series');
  await dispatchAction('remove', { id: victim.id }, null);
  await dispatchAction('removeYes', { id: victim.id }, null);
  await new Promise((resolve) => setTimeout(resolve, 50));
  assert.ok(!getStore().get().entries.some((e) => e.id === victim.id), 'confirm moves it to Trash');
  assert.equal(panelBy('removeSeries'), undefined);
  closeAll();
});

test('startApp notification prompt includes entryId and background sync omits private entries', async () => {
  const calls = { prompt: [], update: [] };
  const prevCap = globalThis.Capacitor;
  globalThis.Capacitor = {
    getPlatform: () => 'android',
    Plugins: {
      MangaNotifications: {
        prompt: async (arg) => { calls.prompt.push(arg); return { ok: true }; },
        update: async (arg) => { calls.update.push(arg); return { ok: true }; },
        takeAnswers: async () => ({ answers: [] }),
      },
    },
  };
  try {
    const storage = makeStorage();
    await startApp({ storage, demo: true, appVersion: 2, skipGlobalListeners: true });
    const entry = getStore().get().entries[0];
    await ui.onReadPrompt(entry, entry.chapter + 1);
    assert.ok(calls.update.length >= 1);
    assert.equal(calls.prompt.length, 1);
    // Private entry is never passed to onReadPrompt
    await ui.onReadPrompt({ id: 'priv', title: 'Secret', private: true }, 2);
    assert.equal(calls.prompt.length, 1);
    assert.equal(calls.prompt[0].title, entry.title);
  } finally {
    globalThis.Capacitor = prevCap;
  }
});

test('Checker cards and panels give saved reasons and confirm a candidate without changing the reading link', async () => {
  await startApp({ storage: makeStorage(), demo: true, skipGlobalListeners: true });
  const store = getStore();
  const saved = { site: 'Saved', url: 'https://saved.example/entry' };
  const lastAttemptAt = Date.now();
  const { id } = await store.add({ title: 'x', ...saved, lastAttemptAt });
  const reasons = {
    bot_check: 'Site asked for browser verification.',
    http_403: 'Site blocked automatic checks.',
    rate_limited: 'Site asked us to slow down.',
    timeout: 'Site did not answer in time.',
    network: 'Site did not answer in time.',
    parse_error: 'Could not read the chapter list from this page.',
    no_chapters: 'Could not read the chapter list from this page.',
  };
  for (const [checkReason, wording] of Object.entries(reasons)) {
    await store.edit(id, { check: 'failed', checkReason });
    assert.ok(newsHTML(store.get().entries.find((e) => e.id === id)).includes(wording));
    checkPanel(id, { instant: true });
    assert.ok(panelBy('check').el.innerHTML.includes(wording));
    assert.match(panelBy('check').el.innerHTML, /Last attempted/);
    closeAll();
  }

  const tried = ['A < B', 'C', 'C'].map((site) => ({ site, status: 'empty' }));
  await store.edit(id, { check: 'missing', checkReason: 'not_found', tried });
  const notFound = 'Series not found on checked sites (A &lt; B, C).';
  assert.ok(newsHTML(store.get().entries.find((e) => e.id === id)).includes(notFound));
  checkPanel(id, { instant: true });
  assert.ok(panelBy('check').el.innerHTML.includes(notFound));
  assert.match(panelBy('check').el.innerHTML, /Enter manually/);
  assert.doesNotMatch(panelBy('check').el.innerHTML, /The page itself/);
  closeAll();

  const candidate = { title: 'x <em>', site: 'Other', url: 'https://other.example/entry', score: 0.8 };
  await store.edit(id, { check: 'match', checkReason: 'match', candidates: [candidate] });
  assert.match(newsHTML(store.get().entries.find((e) => e.id === id)), /More than one series matched this title/);
  checkPanel(id, { instant: true });
  const dialog = panelBy('check').el.innerHTML;
  assert.match(dialog, /Needs matching/);
  assert.match(dialog, /More than one series matched this title/);
  assert.match(dialog, /x &lt;em&gt;/);
  assert.match(dialog, /Enter manually/);
  const choice = /data-act="match"[^>]*data-id="([^"]+)" data-url="([^"]+)"/.exec(dialog);
  assert.ok(choice);
  await dispatchAction('match', { id: choice[1], url: choice[2] });
  const matched = store.get().entries.find((e) => e.id === id);
  assert.equal(matched.check, '');
  assert.equal(matched.site, saved.site);
  assert.equal(matched.url, saved.url);
  assert.deepEqual(matched.sources, [{ site: candidate.site, url: candidate.url, chapter: null, checkedAt: null }]);
});

test('Updates counts recent results, stale results and matches and refreshes after Check now', async () => {
  await startApp({ storage: makeStorage(), demo: true, skipGlobalListeners: true });
  const original = getStore();
  const { photoApi, syncBackground } = ui;
  const now = Date.now();
  const old = now - 2 * 864e5;
  const recent = { id: 'recent', title: 'x', chapter: 1,
    sources: [{ site: 'Site', chapter: 2, checkedAt: now - 1000 }], lastAttemptAt: now - 1000 };
  const failed = { id: 'failed', title: 'x', check: 'failed', checkReason: 'timeout', lastAttemptAt: now };
  const matching = { id: 'matching', title: 'x', check: 'match', checkReason: 'match', lastAttemptAt: old };
  const stale = { id: 'stale', title: 'x', check: 'failed', checkReason: 'bot_check', lastAttemptAt: old };
  const snapshot = { ...original.get(), entries: [recent, failed, matching, stale] };
  let checkedAt;
  try {
    ui.syncBackground = null;
    ui.photoApi = { checkNow: async () => { checkedAt = Date.now(); return { state: 'started' }; } };
    setStore({ ...original, get: () => snapshot, syncNow: async () => {
      recent.sources[0].checkedAt = checkedAt;
      recent.lastAttemptAt = checkedAt;
    } });
    updatesPanel({ instant: true });
    const panel = panelBy('updates');
    assert.match(panel.el.innerHTML, /1<\/span> checked recently/);
    assert.match(panel.el.innerHTML, /1<\/span> could not check/);
    assert.match(panel.el.innerHTML, /1<\/span> needs matching/);
    assert.match(panel.el.innerHTML, /1<\/span> not checked recently/);
    assert.match(panel.el.innerHTML, /Site did not answer in time\. Last attempted/);
    assert.match(panel.el.innerHTML, /No recent chapter check\. Site asked for browser verification\. Last attempted/);
    assert.doesNotMatch(panel.el.innerHTML, /checked now|Every series is up to date/);

    await dispatchAction('checkNow', {});
    assert.match(panel.el.querySelector('#updatesCurrent').innerHTML, /1<\/span> checked now/);
    assert.match(panel.el.querySelector('#checkText').textContent, /Checking your library/);
  } finally {
    setStore(original);
    ui.photoApi = photoApi;
    ui.syncBackground = syncBackground;
  }
});

test('Updates exposes the phone checker and explicit verification only while the phone setting is on', async () => {
  await startApp({ storage: makeStorage(), demo: true, skipGlobalListeners: true });
  const actions = [];
  const previousApi = ui.photoApi;
  ui.photoApi = { async checkNow() { actions.push('server'); return { state: 'started' }; } };
  const checker = {
    enabled: true,
    summary() { return { enabled: this.enabled, checked: 2, verify: true }; },
    verify() { actions.push('verify'); },
    async run(options) { actions.push(options); },
    async setEnabled(value) { this.enabled = value; },
  };
  ui.browserChecker = checker;
  try {
    assert.match(notificationsHTML(), /role="switch" aria-checked="true">Check chapters in the app browser/);
    assert.match(notificationsHTML(), /The app browser never loads private series/);
    updatesPanel({ instant: true });
    const panel = panelBy('updates');
    assert.match(panel.el.innerHTML, /Checked on this phone: 2/);
    assert.match(panel.el.innerHTML, /data-act="verifyChapters">Verify in browser/);
    assert.deepEqual(actions, []);
    await dispatchAction('checkNow', {});
    await dispatchAction('verifyChapters', {});
    assert.deepEqual(actions, ['server', { manual: true, id: undefined }, 'verify']);

    const attrs = new Map();
    const button = {
      getAttribute: (key) => attrs.get(key),
      setAttribute: (key, value) => attrs.set(key, value),
      removeAttribute: (key) => attrs.delete(key),
      querySelector: () => ({ toggleAttribute: () => {} }),
    };
    await dispatchAction('browserChapters', {}, button);
    assert.equal(attrs.get('aria-checked'), 'false');
    panel.refreshChecks();
    assert.doesNotMatch(panel.el.querySelector('#updatesCurrent').innerHTML, /Checked on this phone|Verify in browser/);
  } finally {
    ui.browserChecker = null;
    ui.photoApi = previousApi;
    closeAll();
  }
});

test('fitTabs shows icons only when a bottom-bar label would be cut off, and never on wide screens', async () => {
  const { fitTabs } = await import('../../app/ui/bar.js');
  const old = globalThis.document;
  const flags = new Set();
  const label = { scrollWidth: 50, clientWidth: 50 };
  const tabs = {
    classList: { remove: (c) => flags.delete(c), toggle: (c, on) => (on ? flags.add(c) : flags.delete(c)) },
    querySelectorAll: () => [label],
  };
  let wide = false;
  globalThis.document = { querySelector: () => tabs, documentElement: { classList: { contains: () => wide } } };
  try {
    fitTabs();
    assert.equal(flags.has('icons-only'), false);
    label.scrollWidth = 80;
    fitTabs();
    assert.equal(flags.has('icons-only'), true);
    wide = true;
    fitTabs();
    assert.equal(flags.has('icons-only'), false);
  } finally {
    if (old === undefined) delete globalThis.document; else globalThis.document = old;
  }
});

test('swipe: right adds, left dismisses, small or slow drags do nothing', async () => {
  const { swipeResult, REST } = await import('../../app/ui/swipe-motion.js');
  assert.equal(swipeResult(150, 0, 150, 380, REST), 1);
  assert.equal(swipeResult(-150, 0, -150, 380, REST), -1);
  assert.equal(swipeResult(70, 0, 70, 380, { x: 780, y: 0 }), 1);
  assert.equal(swipeResult(70, 0, 70, 380, REST), 0);
  assert.equal(swipeResult(-20, 0, -20, 380, { x: -2000, y: 0 }), 0);
});

test('the notice tray\'s own scroll keeps an open status menu; a person\'s scroll still closes it', async () => {
  // A second copy of start.js, because every test above booted the shared one without the page's own listeners.
  const fresh = await import('../../app/start.js?page-listeners');
  globalThis.document.defaultView = globalThis;
  await fresh.startApp({ storage: makeStorage(), demo: true });
  assert.ok(dom.scrollListenerCount() > 0, 'the app must be listening for scrolls');
  let resized;
  globalThis.ResizeObserver = class {
    constructor(callback) { resized = (height) => callback([{ contentRect: { height } }]); }
    observe() {}
  };
  const scrollBy = globalThis.scrollBy;
  // Like a browser: the page stops at its ends, and a scroll event follows only when it moved.
  globalThis.scrollBy = ({ top }) => {
    const next = Math.max(0, globalThis.scrollY + top);
    if (next === globalThis.scrollY) return;
    globalThis.scrollY = next;
    dom.fireScroll();
  };
  const host = dom.byIdMap.get('snacks');
  host.parentElement = dom.bodyEl;
  const button = dom.createEl('button');
  let buttonTop = 300;
  button.getBoundingClientRect = () => ({ left: 20, top: buttonTop, bottom: buttonTop + 48, width: 100, height: 48 });
  try {
    globalThis.scrollY = 500;
    snack({ key: 'tray', text: 'Saved', seconds: 0 });
    resized(64);
    dom.flushFrame();
    openMenu(button, 'reading', () => {});
    const menu = dom.bodyEl.children.find((node) => node.id === 'menu');
    assert.equal(menu.style.top, '352px');

    dropSnack('tray');
    resized(0);
    dom.flushFrame();
    assert.equal(getMenuOwner(), button, 'the notice ending must not close the menu');

    // At the top of the page there is nothing to scroll back, so the button moves and the menu follows it.
    snack({ key: 'tray', text: 'Saved', seconds: 0 });
    resized(64);
    dom.flushFrame();
    globalThis.scrollY = 0;
    buttonTop = 236;
    dropSnack('tray');
    resized(0);
    dom.flushFrame();
    assert.equal(getMenuOwner(), button);
    assert.equal(menu.style.top, '288px', 'the menu stays next to its button');

    globalThis.scrollY = 40;
    dom.fireScroll();
    dom.flushFrame();
    assert.equal(getMenuOwner(), null, 'a person scrolling still closes the menu');
  } finally {
    closeMenu();
    globalThis.scrollBy = scrollBy;
    globalThis.scrollY = 0;
    delete globalThis.ResizeObserver;
  }
});
