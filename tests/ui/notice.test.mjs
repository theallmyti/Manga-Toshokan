// Tests for notice safety: hold-to-pause while a finger is on a snackbar and 500 ms tap guard after closing.
import test from 'node:test';
import assert from 'node:assert/strict';

/** Minimal DOM stub for notice.js timing and guard verification. */
function installNoticeDom() {
  const listeners = new WeakMap();
  const byIdMap = new Map();

  /** Creates a DOM stub element with event dispatch and rect support. */
  function createEl(tag = 'div') {
    const styles = new Map();
    const attrs = new Map();
    const children = [];
    const el = {
      tagName: tag.toUpperCase(),
      id: '',
      className: '',
      innerHTML: '',
      textContent: '',
      children,
      style: {
        setProperty: (k, v) => styles.set(k, v),
        getPropertyValue: (k) => styles.get(k) || '',
        set left(v) { styles.set('left', v); },
        get left() { return styles.get('left') || ''; },
        set top(v) { styles.set('top', v); },
        get top() { return styles.get('top') || ''; },
        set width(v) { styles.set('width', v); },
        get width() { return styles.get('width') || ''; },
        set height(v) { styles.set('height', v); },
        get height() { return styles.get('height') || ''; },
      },
      setAttribute: (k, v) => attrs.set(k, String(v)),
      getAttribute: (k) => attrs.get(k) ?? null,
      addEventListener: (ev, fn) => {
        if (!listeners.has(el)) listeners.set(el, new Map());
        const map = listeners.get(el);
        if (!map.has(ev)) map.set(ev, []);
        map.get(ev).push(fn);
      },
      dispatch(ev, eventObj = {}) {
        const list = listeners.get(el)?.get(ev) || [];
        list.forEach((fn) => fn(eventObj));
      },
      append: (...nodes) => nodes.forEach((n) => { children.push(n); if (n.id) byIdMap.set(n.id, n); }),
      remove: () => {
        el._removed = true;
        const idx = bodyEl.children.indexOf(el);
        if (idx >= 0) bodyEl.children.splice(idx, 1);
        const sIdx = snacksEl.children.indexOf(el);
        if (sIdx >= 0) snacksEl.children.splice(sIdx, 1);
      },
      contains: () => false,
      closest: () => null,
      matches: () => false,
      querySelector: () => null,
      getBoundingClientRect: () => ({ left: 20, top: 700, bottom: 764, width: 372, height: 64 }),
    };
    return el;
  }

  const rootEl = createEl('html');
  rootEl.classList = { contains: () => false };
  const bodyEl = createEl('body');
  const snacksEl = createEl('div'); snacksEl.id = 'snacks';
  const liveEl = createEl('div'); liveEl.id = 'live';
  [snacksEl, liveEl].forEach((e) => byIdMap.set(e.id, e));

  globalThis.document = {
    documentElement: rootEl,
    body: bodyEl,
    activeElement: bodyEl,
    hidden: false,
    createElement: (t) => createEl(t),
    querySelector: (sel) => (sel.startsWith('#') ? byIdMap.get(sel.slice(1)) || null : null),
  };
  return { bodyEl, snacksEl };
}

const dom = installNoticeDom();
const { snack, dropSnack, hasSnack, snackEl, CLOSE_GUARD_MS } = await import('../../app/ui/notice.js');

test('notice does not auto-close while a finger is holding it', async () => {
  assert.equal(CLOSE_GUARD_MS, 500);
  snack({ key: 'hold-test', text: 'Read through ch. 6', seconds: 1 });
  const el = snackEl('hold-test');
  assert.ok(el);

  el.dispatch('pointerdown');
  await new Promise((r) => setTimeout(r, 1150));
  assert.equal(hasSnack('hold-test'), true, 'notice must stay open while held');

  el.dispatch('pointerup');
  await new Promise((r) => setTimeout(r, 1150));
  assert.equal(hasSnack('hold-test'), false, 'notice closes after finger lifts');
  // Wait for 500ms guard cleanup
  await new Promise((r) => setTimeout(r, 550));
});

test('after a notice closes, a tap guard shields its old area for 500 ms and blocks clicks', async () => {
  snack({ key: 'guard-test', text: 'Read through ch. 7', seconds: 5 });
  dropSnack('guard-test');

  const guard = dom.bodyEl.children.find((c) => c.className === 'snack-guard');
  assert.ok(guard, 'guard element must be placed over closed notice box');
  assert.equal(guard.style.left, '20px');
  assert.equal(guard.style.top, '700px');
  assert.equal(guard.style.width, '372px');
  assert.equal(guard.style.height, '64px');

  let prevented = false;
  let stopped = false;
  guard.dispatch('click', {
    cancelable: true,
    preventDefault: () => { prevented = true; },
    stopPropagation: () => { stopped = true; },
  });
  assert.equal(prevented, true);
  assert.equal(stopped, true);

  stopped = false;
  guard.dispatch('touchstart', {
    cancelable: false,
    preventDefault: () => assert.fail('scrolling touch events cannot be canceled'),
    stopPropagation: () => { stopped = true; },
  });
  assert.equal(stopped, true);

  await new Promise((r) => setTimeout(r, 560));
  assert.equal(guard._removed, true, 'guard must be removed after 500 ms');
});

test('the tray reserves only its visible height and scrolls to the newest snackbar', () => {
  const previous = globalThis.ResizeObserver;
  const previousWindow = globalThis.window;
  let observed;
  let height;
  const shifts = [];
  globalThis.window = { scrollBy: ({ top }) => shifts.push(top) };
  dom.snacksEl.parentElement = dom.bodyEl;
  document.documentElement.style.setProperty = (name, value) => {
    assert.equal(name, '--notice-space');
    height = value;
  };
  globalThis.ResizeObserver = class {
    observe(host) {
      assert.equal(host, dom.snacksEl);
      observed([{ contentRect: { height: 120.5 } }]);
    }
    constructor(callback) { observed = callback; }
  };
  dom.snacksEl.scrollHeight = 240;
  snack({ key: 'first-in-tray', text: 'Saved', seconds: 0 });
  snack({ key: 'latest-in-tray', text: 'Updated', seconds: 0 });
  assert.equal(height, '121px');
  assert.deepEqual(shifts, [121]);
  assert.equal(dom.snacksEl.scrollTop, 240);
  dropSnack('first-in-tray');
  dropSnack('latest-in-tray');
  observed([{ contentRect: { height: 0 } }]);
  assert.deepEqual(shifts, [121, -121]);
  globalThis.window = previousWindow;
  globalThis.ResizeObserver = previous;
});
