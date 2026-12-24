// Tests the scroll marker and the floating dock filter it controls.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { wireScrollState } from '../../app/ui/scroll-state.js';

/** Builds a page with controllable animation frames and mocked idle timers. */
function setup(t) {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const root = { dataset: {}, classList: new Set() };
  root.classList.contains = root.classList.has.bind(root.classList);
  root.classList.remove = root.classList.delete.bind(root.classList);
  const screen = {};
  const media = { matches: false };
  let onScroll;
  const doc = {
    documentElement: root,
    querySelector: (selector) => selector === '#screen' ? screen : null,
    addEventListener(type, handler, options) {
      assert.equal(type, 'scroll');
      assert.deepEqual(options, { capture: true, passive: true });
      onScroll = handler;
    },
    removeEventListener(type, handler, capture) {
      assert.equal(type, 'scroll');
      assert.equal(handler, onScroll);
      assert.equal(capture, true);
      onScroll = null;
    },
  };
  const frames = new Map();
  let nextFrame = 0;
  const view = {
    matchMedia: (query) => {
      assert.match(query, /\(prefers-reduced-motion: reduce\)/);
      return media;
    },
    setTimeout,
    clearTimeout,
    requestAnimationFrame(callback) { frames.set(++nextFrame, callback); return nextFrame; },
    cancelAnimationFrame(id) { frames.delete(id); },
  };
  const dispose = wireScrollState(doc, view);
  return {
    dispose, root, screen, media, frames,
    scroll: (target = doc) => onScroll?.({ target }),
    paint() { const pending = [...frames.values()]; frames.clear(); pending.forEach((callback) => callback()); },
    marked: () => root.classList.has('is-scrolling'),
  };
}

test('page and #screen scrolls mark the next frame and extend the 140 ms idle deadline', (t) => {
  const page = setup(t);
  page.scroll({});
  assert.equal(page.frames.size, 0, 'a scrolling panel should not affect the dock');
  page.scroll();
  page.scroll(page.screen);
  assert.equal(page.frames.size, 1);
  assert.equal(page.marked(), false);
  page.paint();
  assert.equal(page.marked(), true);

  t.mock.timers.tick(139);
  page.scroll(page.screen);
  t.mock.timers.tick(1);
  assert.equal(page.marked(), true, 'the previous idle timer cannot clear the marker before the next frame');
  page.paint();
  t.mock.timers.tick(139);
  assert.equal(page.marked(), true);
  t.mock.timers.tick(1);
  assert.equal(page.marked(), false);
  page.dispose();
});

test('Solid surfaces and reduced motion bypass the marker', (t) => {
  const page = setup(t);
  page.root.dataset.surface = 'solid';
  page.scroll();
  assert.equal(page.frames.size, 0);
  page.root.dataset.surface = '';
  page.media.matches = true;
  page.scroll();
  assert.equal(page.frames.size, 0);
  page.media.matches = false;
  page.scroll();
  page.media.matches = true;
  page.paint();
  assert.equal(page.marked(), false);
  page.dispose();
});

test('disposal clears the marker, cancels pending work and removes the capturing listener', (t) => {
  const page = setup(t);
  page.scroll();
  page.paint();
  assert.equal(page.marked(), true);
  page.scroll();
  assert.equal(page.frames.size, 1);
  page.dispose();
  page.scroll();
  assert.equal(page.frames.size, 0);
  t.mock.timers.tick(140);
  assert.equal(page.marked(), false);
});

test('while scrolling only the dock displacement filter slot changes', () => {
  const parts = readFileSync(new URL('../../app/styles/parts.css', import.meta.url), 'utf8');
  const screens = readFileSync(new URL('../../app/styles/screens.css', import.meta.url), 'utf8');
  const dock = parts.match(/^html\[data-lens\]\[data-bar="floating"\] #dock \.island\s*\{([^}]+)\}/m)?.[1];
  assert.ok(dock);
  assert.match(dock, /--dock-lens: var\(--lens\);/);
  assert.match(dock, /background: var\(--float-lens, var\(--float\)\);/);
  assert.equal((dock.match(/backdrop-filter: blur\(1\.5px\) var\(--dock-lens,\) saturate\(1\.4\);/g) ?? []).length, 2);
  const whileScrolling = [...(parts + screens).matchAll(/\.is-scrolling[^{}]*\{([^}]+)\}/g)];
  assert.deepEqual(whileScrolling.map((rule) => rule[1].trim()), ['--dock-lens: initial;']);
});
