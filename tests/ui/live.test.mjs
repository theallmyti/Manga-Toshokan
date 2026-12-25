// Tests for Real library (reading only): config.js, C1 login screen, live start/sign-out, quiet line, and https lazy covers.
import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import defaultConfig from '../../app/config.js';
import { createStore } from '../../app/data/store.js';

const ROOT = fileURLToPath(new URL('../..', import.meta.url));

/** Installs interactive DOM stubs for login, library, settings, panels, and cover fallback tests. */
function installLiveDom() {
  const byIdMap = new Map();

  /** Checks if an element matches a simple CSS selector (#id, .class, tag, [data-act=...]). */
  function matchesSelector(node, sel) {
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
      const dotIdx = s.indexOf('.');
      if (dotIdx > 0) {
        const tag = s.slice(0, dotIdx).toUpperCase();
        const cls = s.slice(dotIdx + 1);
        return node.tagName === tag && node.classList.contains(cls);
      }
      return node.tagName === s.toUpperCase();
    });
  }

  /** Collects matching descendant elements in document order. */
  function findAll(rootNode, sel, out = []) {
    for (const child of rootNode.children || []) {
      if (matchesSelector(child, sel)) out.push(child);
      findAll(child, sel, out);
    }
    return out;
  }

  /** Creates a DOM stub supporting inputs, forms, queries, panels, classes, and replaceWith. */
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
      disabled: false,
      hidden: false,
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
      get className() { return Array.from(classSet).join(' '); },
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
          const child = createEl(m[1].toLowerCase());
          const idM = m[2].match(/\bid="([^"]+)"/i);
          const typeM = m[2].match(/\btype="([^"]+)"/i);
          const classM = m[2].match(/\bclass="([^"]+)"/i);
          const actM = m[2].match(/\bdata-act="([^"]+)"/i);
          if (idM) { child.id = idM[1]; byIdMap.set(child.id, child); }
          if (typeM) child.type = typeM[1];
          if (classM) child.className = classM[1];
          if (actM) child.dataset.act = actM[1];
          child.parentElement = el;
          children.push(child);
        }
        const form = byIdMap.get('authForm');
        if (form) {
          form.elements = ['authEmail', 'authPassword', 'authReveal', 'authSubmit'].map((id) => byIdMap.get(id)).filter(Boolean);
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
      click() { return this.dispatch('click'); },
      append: (...nodes) => nodes.forEach((n) => { children.push(n); n.parentElement = el; n.isConnected = true; if (n.id) byIdMap.set(n.id, n); }),
      replaceChildren: () => { children.length = 0; html = ''; },
      replaceWith: (node) => { el._replacedWith = node; },
      before: () => {},
      remove: () => {
        el._removed = true;
        el.isConnected = false;
        const idx = el.parentElement?.children?.indexOf(el) ?? -1;
        if (idx >= 0) el.parentElement.children.splice(idx, 1);
      },
      focus: () => { el._focused = true; },
      contains: (other) => Boolean(other && (other === el || children.includes(other) || children.some((c) => c.contains?.(other)))),
      closest: (sel) => {
        let cur = el;
        while (cur) {
          if (matchesSelector(cur, sel)) return cur;
          cur = cur.parentElement;
        }
        return null;
      },
      matches: (sel) => matchesSelector(el, sel),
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
    addEventListener: () => {},
    removeEventListener: () => {},
  };
  globalThis.window = globalThis;
  globalThis.location = { search: '' };
  globalThis.matchMedia = () => ({ matches: false, addEventListener: () => {} });
  globalThis.history = { replaceState: () => {}, pushState: () => {}, back: () => {}, go: () => {} };
  globalThis.addEventListener = () => {};
  globalThis.removeEventListener = () => {};
  globalThis.requestAnimationFrame = () => 0;
  globalThis.cancelAnimationFrame = () => {};
  globalThis.scrollTo = () => {};
  globalThis.scrollBy = () => {};
  globalThis.innerWidth = 412;
  globalThis.innerHeight = 915;
  globalThis.getComputedStyle = () => ({ getPropertyValue: () => '0' });
  globalThis.CSS = { escape: (s) => String(s) };
  return { rootEl, bodyEl, authEl, screenEl, byIdMap };
}

const dom = installLiveDom();
const { coverHTML, replaceBrokenCover } = await import('../../app/ui/covers.js');
const { startApp } = await import('../../app/start.js');
const { settingsPanel, signOutPanel } = await import('../../app/screens/settings.js');
const { panelBy } = await import('../../app/ui/panel.js');
const { dispatchAction, getStore, ui } = await import('../../app/ui/router.js');

test('config.js defaults to demo mode with no real addresses or keys, and art/login.css are self-contained', () => {
  assert.deepEqual(defaultConfig, { mode: 'demo' });
  assert.equal(existsSync(new URL('../../app/art/logo.jpg', import.meta.url)), true);
  const css = readFileSync(fileURLToPath(new URL('../../app/styles/login.css', import.meta.url)), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
  assert.match(css, /url\('\.\.\/art\/logo\.jpg'\)/);
  assert.doesNotMatch(css, /bootstrap|fonts\.googleapis|https?:\/\//i);
});

test('covers allow https with lazy + no-referrer, refuse http, and broken images render drawn placeholder', () => {
  const ok = coverHTML({ cover: 'https://covers.example/img.jpg' });
  assert.match(ok, /src="https:\/\/covers\.example\/img\.jpg"/);
  assert.match(ok, /loading="lazy"/);
  assert.match(ok, /referrerpolicy="no-referrer"/);

  const bad = coverHTML({ cover: 'http://insecure.example/img.jpg' });
  assert.doesNotMatch(bad, /<img/);
  assert.match(bad, /Cover did not load/);

  const img = dom.document?.createElement?.('img') || globalThis.document.createElement('img');
  img.className = 'cover';
  img.classList = { contains: (c) => c === 'cover' };
  replaceBrokenCover(img);
  assert.ok(img._replacedWith);
  assert.equal(img._replacedWith.className, 'cover dead');
  assert.match(img._replacedWith.innerHTML, /Cover did not load/);
});

test('live mode shows C1 login, validates without auth, blocks forgot/create, signs in without demo data, shows quiet line and signs out', async () => {
  const mem = new Map();
  const storage = {
    async get(k) { return mem.get(k) ?? null; },
    async set(k, v) { mem.set(k, v); },
    async remove(k) { mem.delete(k); },
  };
  let session = null;
  let signInCalls = 0;
  let signOutCalls = 0;
  const auth = {
    async load() { return session; },
    async getSession() { return session; },
    async signIn({ email, password }) {
      signInCalls++;
      if (password !== 'correct-horse-battery') throw new Error('Wrong email or password.');
      session = { account: 'acct-1', email };
      return { session };
    },
    async signOut({ store, confirm } = {}) {
      signOutCalls++;
      const waiting = store?.get().sync.waiting ?? 0;
      if (confirm && !(await confirm(waiting))) return { ok: false, waiting };
      await store?.dispose?.();
      session = null;
      return { ok: true, waiting };
    },
  };
  const liveApi = {
    readOnly: true,
    async push() { throw new Error('Read-only library.'); },
    async pull() {
      return {
        changes: [{
          id: 'real-1',
          version: 1,
          base: 42,
          progress: [],
          applied: [],
          entry: {
            id: 'real-1',
            title: 'Real Owner Manga',
            aliases: [],
            author: 'A. Writer',
            genres: ['Action'],
            status: 'reading',
            season: null,
            url: 'https://reader.example/real-1',
            site: 'Reader',
            cover: 'https://covers.example/real-1.jpg',
            newCover: '',
            chapter: 42,
            sources: [{ site: 'Reader', url: 'https://reader.example/real-1', chapter: 44, checkedAt: 1000 }],
            known: [43, 44],
            check: '',
            private: false,
            trashedAt: null,
            addedAt: 1000,
            updatedAt: 1000,
            version: 1,
          },
        }],
        cursor: 1,
      };
    },
  };

  await startApp({
    config: { mode: 'live', url: 'https://live.example', key: 'public-anon' },
    storage,
    auth,
    api: liveApi,
    skipGlobalListeners: true,
  });

  // 1. Login screen shown, auth-active set, demo data absent
  assert.equal(dom.authEl.hidden, false);
  assert.equal(dom.bodyEl.classList.contains('auth-active'), true);
  assert.match(dom.authEl.innerHTML, /Log in/);
  assert.match(dom.byIdMap.get('authIntro').textContent, /Open your manga library\./);
  assert.doesNotMatch(dom.screenEl.innerHTML, /Gull Point/);

  // 2. Without the account calls the other two steps say so; nothing is sent
  await dom.byIdMap.get('authForgotLink').click();
  assert.match(dom.byIdMap.get('authError').textContent, /not available/i);
  await dom.byIdMap.get('authCreateLink').click();
  assert.match(dom.byIdMap.get('authError').textContent, /not available/i);
  assert.equal(signInCalls, 0);

  // 3. Invalid email focuses email without calling auth
  dom.byIdMap.get('authEmail').value = 'bad-email';
  dom.byIdMap.get('authPassword').value = 'secret';
  await dom.byIdMap.get('authForm').dispatch('submit');
  assert.equal(signInCalls, 0);
  assert.equal(dom.byIdMap.get('authEmail')._focused, true);

  // 4. Password Show/Hide toggle works and hides again on submit
  const pwInput = dom.byIdMap.get('authPassword');
  const revealBtn = dom.byIdMap.get('authReveal');
  await revealBtn.click();
  assert.equal(pwInput.type, 'text');
  assert.equal(revealBtn.textContent, 'Hide');

  // 5. Valid credentials sign in, show Real Owner Manga + quiet line (no demo data); first run already answered
  await storage.set('ui:firstRun:acct-1:v1', JSON.stringify({ completed: true, name: 'Reader', username: 'reader.one', adult: false }));
  dom.byIdMap.get('authEmail').value = 'reader@example.com';
  dom.byIdMap.get('authPassword').value = 'correct-horse-battery';
  await dom.byIdMap.get('authForm').dispatch('submit');
  await new Promise((r) => setTimeout(r, 30));

  assert.equal(signInCalls, 1);
  assert.equal(dom.authEl.hidden, true);
  assert.equal(dom.bodyEl.classList.contains('auth-active'), false);
  assert.match(dom.screenEl.innerHTML, /Real Owner Manga/);
  assert.match(dom.screenEl.innerHTML, /<span>1 series<\/span>/);
  assert.doesNotMatch(dom.screenEl.innerHTML, /Lamp Keeper/);

  // 6. With 0 waiting changes, Sign out proceeds immediately without confirmation panel
  assert.equal(ui.accountEmail, 'reader@example.com');
  assert.equal(getStore().get().sync.waiting, 0);
  // N10: tap counts are per phone, so the next account must not see this one's "What I use most".
  const { usage } = await import('../../app/data/usage.js');
  for (let i = 0; i < 5; i++) usage.record('library', 'plus');
  assert.equal(usage.snapshot().acts['library:plus'], 5);
  const immediateDone = await ui.onSignOut();
  assert.deepEqual(usage.snapshot().acts, {});
  assert.deepEqual(usage.snapshot().screens, {});
  assert.equal(usage.snapshot().grid.flat().reduce((a, b) => a + b, 0), 0);
  assert.equal(immediateDone, true);
  assert.equal(panelBy('signout'), undefined);
  assert.equal(signOutCalls, 1);
  assert.equal(dom.authEl.hidden, false);
  assert.equal(dom.bodyEl.classList.contains('auth-active'), true);
  assert.equal(dom.screenEl.innerHTML, '');

  // Sign back in and make 1 waiting change on the phone
  dom.byIdMap.get('authEmail').value = 'reader@example.com';
  dom.byIdMap.get('authPassword').value = 'correct-horse-battery';
  await dom.byIdMap.get('authForm').dispatch('submit');
  await new Promise((r) => setTimeout(r, 30));
  assert.equal(dom.authEl.hidden, true);

  const { plusOne } = await import('../../app/screens/library.js');
  await plusOne('real-1');
  assert.equal(getStore().get().sync.waiting, 1);

  // 7. With waiting changes, Sign out asks in a normal panel naming the count, with Cancel and Sign out
  const pendingCancel = dispatchAction('signOutPrompt', {}, null) || Promise.resolve(false);
  await new Promise((r) => setTimeout(r, 10));
  const ask = panelBy('signout');
  assert.ok(ask, 'expected signout confirmation panel to open');
  assert.match(ask.el.innerHTML, /1 change waiting on this phone will be lost/);
  assert.match(ask.el.innerHTML, />Cancel<\/button>/);
  assert.match(ask.el.innerHTML, />Sign out<\/button>/);

  // Clicking Cancel closes the panel and keeps session/store intact
  const cancelBtn = ask.el.querySelector('[data-act="panelClose"]');
  assert.ok(cancelBtn);
  dispatchAction('panelClose', {}, cancelBtn);
  await new Promise((r) => setTimeout(r, 10));
  await pendingCancel;
  assert.equal(panelBy('signout'), undefined);
  assert.equal(dom.authEl.hidden, true);
  assert.ok(getStore(), 'store must still be open after cancelling sign-out');
  assert.equal(getStore().get().sync.waiting, 1);

  // Opening Sign out again and confirming with Sign out proceeds to login screen
  const pendingConfirm = ui.onSignOut();
  await new Promise((r) => setTimeout(r, 10));
  const askAgain = panelBy('signout');
  assert.ok(askAgain, 'expected signout panel on retry');
  const confirmBtn = askAgain.el.querySelector('[data-act="signOutYes"]');
  assert.ok(confirmBtn);
  dispatchAction('signOutYes', {}, confirmBtn);
  const confirmedDone = await pendingConfirm;
  assert.equal(confirmedDone, true);
  assert.equal(signOutCalls, 3);
  assert.equal(panelBy('signout'), undefined);
  assert.equal(dom.authEl.hidden, false);
  assert.equal(dom.bodyEl.classList.contains('auth-active'), true);
  assert.equal(dom.screenEl.innerHTML, '');
});


test('a server that takes usernames opens Create account without emailed codes', async () => {
  const { showLogin } = await import('../../app/screens/login.js');
  showLogin({ auth: { accepts: 'username', minPassword: 8 }, onSignedIn: () => {} });
  await dom.byIdMap.get('authCreateLink').click();
  assert.doesNotMatch(dom.byIdMap.get('authError').textContent, /not available/i);
  assert.equal(dom.byIdMap.get('authSubmit').textContent, 'Create account');
});

test('a server that takes usernames never shows Forgot password, also after Back to log in', async () => {
  const { showLogin } = await import('../../app/screens/login.js');
  showLogin({ auth: { accepts: 'username', minPassword: 8 }, onSignedIn: () => {} });
  const forgot = dom.byIdMap.get('authForgotLink');
  assert.equal(forgot.hidden, true);
  await dom.byIdMap.get('authCreateLink').click();
  assert.equal(forgot.hidden, false);
  assert.equal(forgot.textContent, 'Back to log in');
  await forgot.click();
  assert.equal(dom.byIdMap.get('authSubmit').textContent, 'Log in');
  assert.equal(forgot.hidden, true);
});

/** Fills the log-in form of a username server and submits it; returns the handles tests need. */
async function tryLogin(login, password, signInError) {
  const { showLogin } = await import('../../app/screens/login.js');
  const auth = {
    accepts: 'username', minPassword: 8,
    async signIn() { throw signInError; },
    async signUp() { throw signInError; },
  };
  showLogin({ auth, onSignedIn: () => {} });
  const el = (id) => dom.byIdMap.get(id);
  el('authEmail').value = login;
  el('authPassword').value = password;
  await el('authForm').dispatch('submit');
  return { el, auth };
}
const wrong = () => Object.assign(new Error('Wrong email, username or password.'), { code: 'INVALID_CREDENTIALS' });

test('a failed log-in keeps the generic message and offers Create an account', async () => {
  const { el } = await tryLogin('ghost@example.com', 'whatever1', wrong());
  assert.equal(el('authError').textContent, 'Wrong email, username or password.');
  assert.equal(el('authHandoff').hidden, false);
  assert.match(el('authHandoffBtn').textContent, /Create an account/);
});

test('Create an account carries an email, never the password, and focuses the username', async () => {
  const { el } = await tryLogin('ghost@example.com', 'secret-pass-1', wrong());
  await el('authHandoffBtn').click();
  assert.equal(el('authSubmit').textContent, 'Create account');
  assert.equal(el('authEmail').value, 'ghost@example.com');
  assert.equal(el('authUsername').value, '');
  assert.equal(el('authPassword').value, '');
  assert.equal(el('authHandoff').hidden, true);
  assert.equal(el('authUsername')._focused, true);
});

test('Create an account carries a typed username into the username field and focuses email', async () => {
  const { el } = await tryLogin('night.reader', 'secret-pass-1', wrong());
  await el('authHandoffBtn').click();
  assert.equal(el('authUsername').value, 'night.reader');
  assert.equal(el('authEmail').value, '');
  assert.equal(el('authPassword').value, '');
  assert.equal(el('authEmail')._focused, true);
});

test('rate limiting does not offer the sign-up shortcut', async () => {
  const { el } = await tryLogin('ghost@example.com', 'whatever1', Object.assign(new Error('Too many tries. Wait a little and try again.'), { code: 'RATE_LIMITED' }));
  assert.equal(el('authHandoff').hidden, true);
});

test('a taken email on sign-up offers Log in instead, with the email filled in and focus on the password', async () => {
  const taken = Object.assign(new Error('An account with this email already exists.'), { code: 'EMAIL_TAKEN' });
  const el = (id) => dom.byIdMap.get(id);
  const { showLogin } = await import('../../app/screens/login.js');
  showLogin({ auth: { accepts: 'username', minPassword: 8, async signUp() { throw taken; } }, onSignedIn: () => {} });
  await el('authCreateLink').click();
  el('authEmail').value = 'ghost@example.com';
  el('authUsername').value = 'night.reader';
  el('authPassword').value = 'longenough1';
  await el('authForm').dispatch('submit');
  assert.equal(el('authError').textContent, 'That email or username is already in use.');
  assert.equal(el('authHandoffBtn').textContent, 'Log in instead');
  await el('authHandoffBtn').click();
  assert.equal(el('authSubmit').textContent, 'Log in');
  assert.equal(el('authEmail').value, 'ghost@example.com');
  assert.equal(el('authPassword').value, '');
  assert.equal(el('authPassword')._focused, true);
});
