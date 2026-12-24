// Tests delegated taps and verifies Library +1 still owns its existing vibration.
import test from 'node:test';
import assert from 'node:assert/strict';
import { wireTapFeedback } from '../../app/ui/tap-feedback.js';
import { plusOne } from '../../app/screens/library.js';
import { setStore } from '../../app/ui/router.js';

/** Creates event targets that match their respective selectors in the delegated handler. */
function button(scope, act, disabled = false) {
  const control = { dataset: { act }, disabled };
  return { closest: (selectors) => selectors.split(', ').includes(scope) ? control : null };
}

/** Installs the delegate on a fake document and drives it using browser-like event sequences. */
function setup(t, { getStrength = () => 'medium', platform = false } = {}) {
  const events = new Map();
  const pulses = [];
  const doc = {
    querySelector: () => null,
    addEventListener: (type, handler) => events.set(type, handler),
    removeEventListener: (type, handler) => { if (events.get(type) === handler) events.delete(type); },
  };
  const dispose = wireTapFeedback({ doc, getStrength, buzz: platform ? undefined : (strength) => pulses.push(strength) });
  t.after(dispose);

  /** Supplies touch as the default input, with overrides for keyboard and synthetic clicks. */
  function emit(type, target, extra) {
    events.get(type)?.({ target, isPrimary: true, isTrusted: true, button: 0, pointerId: 1,
      pointerType: 'touch', clientX: 10, clientY: 10, detail: 1, ...extra });
  }

  /** Completes a press on the same control, like a browser-generated touch click. */
  function tap(target) {
    emit('pointerdown', target);
    emit('pointerup', target);
    emit('click', target);
  }

  return { doc, pulses, emit, tap };
}

test('a tab tap buzzes once at the current strength and Off is silent', (t) => {
  let strength = 'medium';
  const ui = setup(t, { getStrength: () => strength });
  const tab = button('#dock button.tab', 'tab');
  ui.tap(tab);
  ui.emit('click', tab);
  assert.deepEqual(ui.pulses, ['medium']);
  strength = 'off';
  ui.tap(tab);
  assert.deepEqual(ui.pulses, ['medium']);
});

test('menu choices, Settings controls and sheet close buzz, excluding the existing vibration preview', (t) => {
  const ui = setup(t);
  ui.tap(button('#menu button'));
  ui.tap(button('.settings-index button', 'goto'));
  ui.tap(button('.settings-detail button', 'quiet'));
  ui.tap(button('[data-settings-controls] button', 'tryBg'));
  ui.tap(button('dialog.panel button[data-act="panelClose"]', 'panelClose'));
  ui.tap(button('.settings-detail button', 'vibration'));
  ui.tap(button('.settings-detail button', 'covers', true));
  assert.deepEqual(ui.pulses, Array(5).fill('medium'));
});

test('scroll, drag, cancel and scrub-generated clicks stay silent while keyboard activation buzzes', (t) => {
  const ui = setup(t);
  const tab = button('#dock button.tab', 'tab');
  for (const [type, extra] of [['scroll'], ['pointercancel'], ['pointermove', { clientX: 18 }], ['dragstart']]) {
    ui.emit('pointerdown', tab);
    ui.emit(type, tab, extra);
    ui.emit('pointerup', tab);
    ui.emit('click', tab);
  }
  ui.emit('pointerdown', tab);
  ui.emit('pointerup', tab, { clientY: 40 });
  ui.emit('click', tab);
  ui.emit('click', tab, { isTrusted: false, detail: 0, pointerType: '' });
  assert.deepEqual(ui.pulses, []);
  ui.emit('click', tab, { detail: 0, pointerType: '' });
  assert.deepEqual(ui.pulses, ['medium']);
});

test('Library +1 increments the chapter and buzzes exactly once through its action', async (t) => {
  const ui = setup(t, { getStrength: () => 'strong', platform: true });
  const pulses = [];
  const entry = { id: 'series', chapter: 1 };
  const store = {
    get: () => ({ entries: [entry], settings: { vibration: 'strong' } }),
    async plusOne(id) { assert.equal(id, entry.id); entry.chapter += 1; },
  };
  globalThis.document = ui.doc;
  globalThis.CSS = { escape: (id) => id };
  globalThis.Capacitor = {
    getPlatform: () => 'android',
    Plugins: { MangaHaptics: { buzz: async ({ strength }) => { pulses.push(strength); } } },
  };
  t.after(() => {
    delete globalThis.document;
    delete globalThis.CSS;
    delete globalThis.Capacitor;
    setStore(null);
  });
  setStore(store);

  ui.tap(button('.card button', 'plus'));
  assert.deepEqual(pulses, []);
  await plusOne(entry.id);
  assert.equal(entry.chapter, 2);
  assert.deepEqual(pulses, ['strong']);
});
