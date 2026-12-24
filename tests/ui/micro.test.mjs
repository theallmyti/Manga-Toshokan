// Tests the micro-interaction kit: reduced motion, timers, final text, restored labels and no leftovers.
import test from 'node:test';
import assert from 'node:assert/strict';
import { busyRing, morphLabel, microPending, popPlus, pop, rollNumber, ring, ringHTML, setLock, setMoonSun,
  lockHTML, moonSunHTML, downloadHTML, playDownload, spinOnce, stopMicro, submitState, syncPill } from '../../app/ui/micro.js';

/** A tiny element with the parts of the DOM the kit touches. */
function el(tag = 'button') {
  const classes = new Set();
  const attrs = {};
  const style = {};
  const node = {
    tag, attrs, children: [], offsetWidth: 10, offsetLeft: 4, offsetTop: 2, offsetHeight: 6, dataset: {}, className: '',
    _text: 'Copy link', _html: '',
    classList: { add: (...c) => c.forEach((x) => classes.add(x)), remove: (...c) => c.forEach((x) => classes.delete(x)), contains: (c) => classes.has(c) },
    style: { setProperty: (k, v) => { style[k] = v; }, removeProperty: (k) => { delete style[k]; }, vars: style },
    setAttribute: (k, v) => { attrs[k] = v; },
    append: (c) => { c.parent = node; node.children.push(c); },
    prepend: (c) => { c.parent = node; node.children.unshift(c); },
    remove: () => { if (node.parent) node.parent.children = node.parent.children.filter((x) => x !== node); },
    get textContent() { return node._text; },
    set textContent(v) { node._text = String(v); node._html = ''; },
    get innerHTML() { return node._html; },
    set innerHTML(v) { node._html = String(v); node._text = String(v).replace(/<[^>]*>/g, ''); },
    classes,
  };
  node.ownerDocument = { createElement: (t) => el(t) };
  return node;
}

/** Fakes the reduced-motion media query. */
function motion(t, reduce) {
  const before = globalThis.matchMedia;
  globalThis.matchMedia = () => ({ matches: reduce });
  t.after(() => { globalThis.matchMedia = before; stopMicro(); });
}

test('popPlus squashes the button and floats a +1 that is removed afterwards', (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  motion(t, false);
  const b = el();
  popPlus(b);
  assert.ok(b.classes.has('mi-squash'));
  assert.equal(b.children.length, 1);
  assert.equal(b.children[0].textContent, '+1');
  assert.equal(b.children[0].attrs['aria-hidden'], 'true');
  t.mock.timers.tick(600);
  assert.equal(b.children.length, 0);
  assert.equal(b.classes.has('mi-squash'), false);
  assert.equal(microPending(), 0);
});

test('reduced motion adds no classes, no floats and no timers', (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  motion(t, true);
  const b = el();
  popPlus(b); pop(b); ring(b); spinOnce(b);
  assert.equal(b.classes.size, 0);
  assert.equal(b.children.length, 0);
  assert.equal(microPending(), 0);
  const n = el('span');
  rollNumber(n, 3, 4);
  assert.equal(n.textContent, '4');
  assert.equal(n.classes.size, 0);
  assert.equal(microPending(), 0);
});

test('rollNumber ends on the right text and clears its classes and timer', (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  motion(t, false);
  const n = el('span');
  rollNumber(n, 9, 10);
  assert.ok(n.classes.has('mi-roll'));
  assert.match(n.innerHTML, /mi-turn/);
  assert.equal(n.style.vars['--mi-dir'], '1');
  t.mock.timers.tick(400);
  assert.equal(n.textContent, '10');
  assert.equal(n.classes.has('mi-roll'), false);
  assert.equal(n.style.vars['--mi-dir'], undefined);
  rollNumber(n, 10, 9);
  assert.equal(n.style.vars['--mi-dir'], '-1');
  rollNumber(n, 9, 7); // a second call replaces the first without a leftover timer
  t.mock.timers.tick(400);
  assert.equal(n.textContent, '7');
  assert.equal(microPending(), 0);
});

test('rollNumber with an unchanged number only sets the text', (t) => {
  motion(t, false);
  const n = el('span');
  rollNumber(n, 5, 5);
  assert.equal(n.textContent, '5');
  assert.equal(microPending(), 0);
});

test('morphLabel shows Copied with a check and restores the label, also in reduced motion', (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  for (const reduce of [false, true]) {
    motion(t, reduce);
    const b = el();
    morphLabel(b, 'Copied', 1200);
    assert.match(b.innerHTML, /mi-check/);
    assert.match(b.textContent, /Copied/);
    assert.equal(b.classes.has('mi-still'), reduce);
    t.mock.timers.tick(1300);
    assert.equal(b.textContent, 'Copy link');
    assert.equal(b.classes.size, 0);
    assert.equal(microPending(), 0);
  }
});

test('morphLabel twice in a row still restores the original label, and cancel restores it at once', (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  motion(t, false);
  const b = el();
  morphLabel(b, 'Copied');
  morphLabel(b, 'Copied');
  const cancel = morphLabel(b, 'Copied');
  cancel();
  assert.equal(b.textContent, 'Copy link');
  assert.equal(microPending(), 0);
});

test('stopMicro leaves every element in its final state with no timers left', (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  motion(t, false);
  const b = el();
  const c = el();
  popPlus(b);
  spinOnce(c);
  assert.ok(microPending() > 0);
  stopMicro();
  assert.equal(b.classes.size, 1); // only the host marker stays
  assert.equal(c.classes.size, 0);
  assert.equal(b.children.length, 0); // the floating +1 is removed too
  assert.equal(microPending(), 0);
});

test('busyRing adds an aria-hidden ring and removes it once, even when stopped twice', (t) => {
  motion(t, false);
  const b = el();
  const stop = busyRing(b);
  assert.equal(b.children.length, 1);
  assert.equal(b.children[0].attrs['aria-hidden'], 'true');
  stop(); stop();
  assert.equal(b.children.length, 0);
});

test('markup helpers are aria-hidden and carry their state', () => {
  assert.match(ringHTML('dash'), /aria-hidden="true"/);
  assert.equal((ringHTML('dot').match(/<circle/g) || []).length, 8);
  assert.match(lockHTML(false), /data-locked="false"/);
  assert.match(moonSunHTML(false), /data-mode="sun"/);
  assert.match(downloadHTML(), /mi-tray/);
  const svg = el('svg');
  setLock(svg, true); assert.equal(svg.attrs['data-locked'], 'true');
  setMoonSun(svg, true); assert.equal(svg.attrs['data-mode'], 'moon');
});

test('playDownload plays then clears; reduced motion shows the final check instantly', (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  motion(t, false);
  const d = el('svg');
  playDownload(d);
  assert.ok(d.classes.has('mi-play'));
  t.mock.timers.tick(1400);
  assert.equal(d.classes.size, 0);
  motion(t, true);
  playDownload(d);
  assert.ok(d.classes.has('mi-done'));
  assert.equal(d.classes.has('mi-play'), false);
  t.mock.timers.tick(1000);
  assert.equal(d.classes.size, 0);
});

test('submitState busy keeps the accessible text and idle restores the label', () => {
  const b = el();
  submitState(b, 'busy');
  assert.match(b.innerHTML, /mi-ring/);
  assert.match(b.textContent, /Please wait/);
  submitState(b, 'idle', 'Log in');
  assert.equal(b.textContent, 'Log in');
  assert.doesNotMatch(b.innerHTML, /mi-ring/);
});

test('syncPill measures the pressed button', () => {
  const on = el(); on.offsetLeft = 40; on.offsetWidth = 90;
  const group = el('div');
  group.querySelector = () => on;
  syncPill(group);
  assert.ok(group.classes.has('mi-pill'));
  assert.equal(group.style.vars['--mi-x'], '40px');
  assert.equal(group.style.vars['--mi-w'], '90px');
});
