// Tests for deck input and accessibility, pull-to-refresh distance and drawn backgrounds.
// Run with: node --test "tests/**/*.test.mjs"

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { wireSwipe } from '../../app/ui/swipe.js';
import { pullState } from '../../app/ui/pull.js';
import { BACKGROUNDS, pictureUrl } from '../../app/ui/covers.js';

/** Supplies a mounted deck, captured pointer and a manually advanced animation clock. */
function setup({ reduced = false, commit } = {}) {
  /** Minimal event target for dispatching directly to the registered handlers. */
  function target() {
    const handlers = new Map();
    return {
      addEventListener: (name, fn) => { handlers.set(name, fn); },
      fire: (name, event) => handlers.get(name)?.(event),
    };
  }
  const nodes = new Map();
  for (const selector of ['.stamp-add', '.stamp-skip', '.stamp-add i', '.stamp-skip i', '.feature-art', '.feature-copy']) {
    nodes.set(selector, { style: {} });
  }
  let capture = null;
  const card = {
    style: {}, dataset: { id: 'first' }, isConnected: true,
    querySelector: (selector) => nodes.get(selector),
    contains: (node) => node.inCard,
    setPointerCapture: (id) => { capture = id; },
    hasPointerCapture: (id) => capture === id,
    releasePointerCapture: () => { capture = null; },
  };
  const deck = { offsetWidth: 388, style: {}, querySelectorAll: () => [card], setAttribute() {} };
  const doc = { ...target(), body: {} };
  const commits = [];
  const cues = [];
  const root = {
    ...target(), ownerDocument: doc, isConnected: true, dataset: {},
    querySelector: () => deck, querySelectorAll: () => [], contains: (node) => node.inCard,
  };
  const frames = new Map();
  let clock = 0;
  let next = 0;
  const view = {
    ...target(),
    performance: { now: () => clock },
    matchMedia: () => ({ matches: reduced }),
    requestAnimationFrame(fn) { frames.set(++next, fn); return next; },
    cancelAnimationFrame: (id) => frames.delete(id),
  };
  const controller = wireSwipe(root, {
    blocked: () => false,
    commit: (...args) => { commits.push(args); return commit?.(...args) ?? true; },
    undo: () => false,
    canUndo: () => null,
    haptic: (cue) => cues.push(cue),
  }, view);
  /** Stores one gesture sample with matching event time and the default drag surface. */
  function pointer(name, x, y, at, changes) {
    clock = at;
    doc.fire(name, {
      pointerId: 1, isPrimary: true, button: 0, clientX: x, clientY: y, timeStamp: at,
      target: { inCard: true, closest: () => null },
      ...changes,
    });
  }
  /** Draws the next frame and flushes the transition's async handoff. */
  async function tick(at) {
    clock = at;
    const callbacks = [...frames.values()];
    frames.clear();
    for (const fn of callbacks) fn(at);
    await Promise.resolve();
    await Promise.resolve();
  }
  return { card, deck, doc, root, view, nodes, pointer, tick, cues, commits, controller };
}

test('pointer slop, capture and velocity throw share one guarded handoff', async () => {
  const { card, pointer, tick, root, nodes, commits, cues } = setup();
  pointer('pointerdown', 0, 0, 0);
  pointer('pointermove', 7, 0, 10);
  assert.equal(card.hasPointerCapture(1), false);
  pointer('pointermove', 150, 0, 160);
  assert.equal(card.hasPointerCapture(1), true);
  await tick(170);
  assert.match(card.style.transform, /150px/);
  assert.equal(nodes.get('.stamp-add i').style.opacity, 1);
  pointer('pointermove', 180, 0, 185);
  pointer('pointerup', 180, 0, 200);
  assert.equal(card.hasPointerCapture(1), false);
  assert.equal(root.dataset.phase, 'exiting');
  assert.deepEqual(cues, ['light', 'medium']);
  assert.equal(commits.length, 0);
  pointer('pointerdown', 200, 0, 240);
  await tick(500);
  assert.equal(commits.length, 1);
  assert.deepEqual(commits[0], ['first', 1, { x: 494, y: 0 }]);
  assert.equal(root.dataset.phase, 'idle');
});

test('multi-touch cancels the active pull without starting a swipe of its own', async () => {
  const { card, pointer, tick, nodes, commits } = setup();
  pointer('pointerdown', 0, 0, 0);
  pointer('pointermove', 48, 0, 50);
  await tick(60);
  assert.ok(nodes.get('.stamp-add').style.opacity > 0);
  pointer('pointerdown', 70, 0, 70, { isPrimary: false, pointerId: 2 });
  pointer('pointermove', 175, 0, 80, { isPrimary: false, pointerId: 2 });
  pointer('pointerup', 175, 0, 90);
  await tick(600);
  assert.match(card.style.transform, /translate3d\(0px, 0px, 0\)/);
  assert.equal(nodes.get('.stamp-skip').style.opacity, 0);
  assert.deepEqual(commits, []);
});

test('a card replaced mid-drag cannot capture a pointer or trigger a swipe', () => {
  const { card, pointer, commits } = setup();
  card.setPointerCapture = () => assert.fail('a detached card cannot capture a pointer');
  pointer('pointerdown', 0, 0, 0);
  card.isConnected = false;
  pointer('pointermove', 150, 0, 100);
  pointer('pointerup', 150, 0, 130);
  assert.deepEqual(commits, []);
});

test('native targets stay tappable, while Escape and lost capture return a pull home', async () => {
  const { card, pointer, tick, commits, doc, root } = setup();
  pointer('pointerdown', 0, 0, 0, { target: { inCard: true, closest: () => ({}) } });
  pointer('pointermove', 160, 0, 200);
  assert.equal(card.hasPointerCapture(1), false);

  pointer('pointerdown', 0, 0, 210);
  pointer('pointermove', 160, 0, 410);
  await tick(419);
  doc.fire('keydown', { key: 'Escape' });
  await tick(950);
  pointer('pointerdown', 0, 0, 1000);
  pointer('pointermove', -150, 0, 1200);
  doc.fire('lostpointercapture', { pointerId: 1, target: {} });
  assert.equal(root.dataset.phase, 'dragging');
  doc.fire('lostpointercapture', { pointerId: 1, target: card });
  await tick(1730);
  assert.deepEqual(commits, []);
  assert.equal(root.dataset.phase, 'idle');
});

test('reduced motion keeps a visible stamp, fades through touch commits and swaps immediately for keys', async () => {
  const { card, deck, nodes, pointer, tick, doc, commits, cues } = setup({ reduced: true });
  pointer('pointerdown', 0, 0, 0);
  pointer('pointermove', 160, 0, 160);
  await tick(170);
  assert.equal(card.style.transform, 'none');
  assert.equal(nodes.get('.stamp-add').style.opacity, 1);
  pointer('pointerup', 160, 0, 180);
  await tick(215);
  assert.equal(deck.style.opacity, .5);
  assert.equal(commits.length, 0);
  await tick(250);
  assert.equal(commits.length, 1);
  await tick(320);
  assert.equal(deck.style.opacity, '');
  doc.fire('keydown', { key: 'ArrowLeft', target: doc.body, preventDefault() {} });
  assert.equal(commits.length, 2);
  assert.equal(commits[1][1], -1);
  assert.deepEqual(cues, ['light', 'medium', 'medium']);
});

test('a failed save returns the same card to rest instead of exposing another item', async () => {
  const { card, pointer, tick, commits, root } = setup({ commit: () => false });
  pointer('pointerdown', 0, 0, 0);
  pointer('pointermove', 180, 0, 200);
  pointer('pointerup', 180, 0, 230);
  await tick(540);
  assert.equal(commits.length, 1);
  assert.equal(root.dataset.phase, 'returning');
  await tick(1040);
  assert.equal(root.dataset.phase, 'idle');
  assert.match(card.style.transform, /translate3d\(0px, 0px, 0\)/);
});

test('a short pull does not refresh, a long one does', () => {
  assert.equal(pullState(60).ready, false);
  assert.equal(pullState(200).ready, true);
  assert.equal(pullState(2000).shown, 110);
  assert.equal(pullState(60).fill, 0.5);
  assert.equal(pullState(2000).fill, 1);
});

test('every offered background draws its own picture', () => {
  const urls = BACKGROUNDS.filter(([key]) => key !== 'blank').map(([key]) => pictureUrl(key));
  assert.equal(urls.length, 18);
  // Four of the first pictures are larger than this; the limit holds for everything drawn since.
  const later = BACKGROUNDS.slice(BACKGROUNDS.findIndex(([key]) => key === 'sunny'));
  assert.equal(later.length, 10);
  assert.ok(later.every(([key]) => pictureUrl(key).length < 8 * 1024), 'each newer picture stays under 8 KB');
  assert.equal(new Set(BACKGROUNDS.map(([key]) => key)).size, BACKGROUNDS.length, 'keys are unique');
  assert.ok(urls.every((u) => u.startsWith('data:image/svg+xml,') && !decodeURIComponent(u).includes('undefined') && !decodeURIComponent(u).includes('NaN')));
  assert.equal(new Set(urls).size, urls.length);
  assert.equal(pictureUrl('blank'), '');
});

test('a swipe can start on the title link of the front card, and a plain tap on it is left alone', async () => {
  const link = { inCard: true, closest: (selector) => (String(selector).startsWith('a,') ? { tagName: 'A' } : null) };
  const { card, pointer, tick, root, commits } = setup();
  pointer('pointerdown', 20, 0, 0, { target: link });
  pointer('pointermove', 160, 6, 120, { target: link });
  assert.equal(card.hasPointerCapture(1), true);
  pointer('pointerup', 180, 6, 140, { target: link });
  await tick(160);
  assert.equal(root.dataset.phase, 'exiting');
  const tap = setup();
  tap.pointer('pointerdown', 20, 0, 0, { target: link });
  tap.pointer('pointerup', 21, 0, 40, { target: link });
  assert.equal(tap.card.hasPointerCapture(1), false);
  assert.equal(tap.commits.length, 0);
});
