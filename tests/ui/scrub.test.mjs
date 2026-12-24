// scrub.test.mjs: tests magnetic spring physics, pull target math, velocity flicks, reduced motion, and wireScrub DOM/rAF behavior.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  DRAG_FROM,
  FLICK_SPEED,
  PULL_FACTOR,
  clamp,
  nearestIndex,
  pullTarget,
  releaseIndex,
  scrubTarget,
  springStep,
  stepIndex,
  wireScrub,
} from '../../app/ui/scrub.js';

const ROOT = fileURLToPath(new URL('../..', import.meta.url));
const row = [0, 1, 2, 3].map((i) => ({ left: i * 90, top: 0, width: 80, height: 56 }));
const rowBox = { left: 0, top: 0, width: 350, height: 56 };

test('finger over a tab picks it', () => {
  assert.equal(nearestIndex(row, 40, 20), 0);
  assert.equal(nearestIndex(row, 130, 30), 1);
  assert.equal(nearestIndex(row, 300, 10), 3);
});
test('finger in a gap or past the ends picks the nearest tab', () => {
  assert.equal(nearestIndex(row, 85, 20), 0);
  assert.equal(nearestIndex(row, 88, 20), 1);
  assert.equal(nearestIndex(row, -50, 20), 0);
  assert.equal(nearestIndex(row, 900, 20), 3);
  assert.equal(nearestIndex(row, 130, 400), 1);
});
test('a rail standing up works the same way', () => {
  const rail = [0, 1, 2].map((i) => ({ left: 0, top: i * 64, width: 56, height: 56 }));
  assert.equal(nearestIndex(rail, 20, 70), 1);
  assert.equal(nearestIndex(rail, 20, 190), 2);
});
test('no tabs gives -1; clamp keeps the pill inside the bar', () => {
  assert.equal(nearestIndex([], 5, 5), -1);
  assert.equal(clamp(-9, 0, 100), 0);
  assert.equal(clamp(500, 0, 100), 100);
  assert.equal(clamp(50, 0, -4), 0);
  assert.ok(DRAG_FROM >= 6 && DRAG_FROM <= 12);
});

test('springStep converges cleanly to target within ~120-180 ms with overshoot under 12%', () => {
  const start = { x: 0, v: 0 };
  let state = start;
  let max = 0;
  let settledMs = 0;
  const target = 90;
  const dt = 1 / 60;
  for (let i = 1; i <= 40; i += 1) {
    state = springStep(state, target, dt);
    if (state.x > max) max = state.x;
    if (!settledMs && Math.abs(state.x - target) < 0.8 && Math.abs(state.v) < 15) {
      settledMs = Math.round((i * 1000) / 60);
    }
  }
  assert.deepEqual(start, { x: 0, v: 0 }, 'springStep must not mutate input state');
  const overshootPct = ((max - target) / target) * 100;
  assert.ok(overshootPct < 12, `expected overshoot < 12%, got ${overshootPct.toFixed(2)}%`);
  assert.ok(settledMs >= 100 && settledMs <= 200, `expected fast settle ~120-180ms, got ${settledMs}ms`);
  assert.ok(Math.abs(state.x - target) < 0.05);

  // Even with fast flick initial velocity, overshoot remains under 12% and dt <= 0 is a no-op
  let flick = { x: 0, v: 900 };
  let flickMax = 0;
  for (let i = 0; i < 40; i += 1) {
    flick = springStep(flick, target, dt);
    if (flick.x > flickMax) flickMax = flick.x;
  }
  assert.ok(((flickMax - target) / target) * 100 < 12);
  assert.deepEqual(springStep({ x: 12, v: 34 }, target, 0), { x: 12, v: 34 });
  assert.deepEqual(springStep({ x: 12, v: 34 }, target, -0.1), { x: 12, v: 34 });
});

test('nearest-tab magnetic pull leans toward the nearer tab by ~0.25 of finger offset and stays inside bar', () => {
  assert.equal(PULL_FACTOR, 0.25);
  assert.equal(pullTarget(40, 40), 40);
  assert.equal(pullTarget(40, 80), 50);

  // At tab 0 centre (x = 40): target is exact tab 0 left (0)
  assert.deepEqual(scrubTarget(row, rowBox, 40, 20), { index: 0, x: 0, y: 0, center: 40, span: 80 });
  // Between tab 0 and tab 1, still nearer tab 0 (x = 80): leans +10px toward tab 1 instead of 1:1 (40px)
  const leanRight = scrubTarget(row, rowBox, 80, 20);
  assert.equal(leanRight.index, 0);
  assert.equal(leanRight.x, 10);
  // Just past midpoint toward tab 1 (x = 88): flips to tab 1, leaning slightly back toward tab 0
  const leanLeft = scrubTarget(row, rowBox, 88, 20);
  assert.equal(leanLeft.index, 1);
  assert.equal(leanLeft.x, 79.5);
  // Past ends clamps neatly inside the bar
  assert.equal(scrubTarget(row, rowBox, -100, 20).x, 0);
  assert.equal(scrubTarget(row, rowBox, 900, 20).x, 270);

  // Vertical rail mirrors the same magnetic pull along Y
  const rail = [0, 1, 2].map((i) => ({ left: 8, top: 8 + i * 64, width: 56, height: 56 }));
  const railBox = { left: 0, top: 0, width: 72, height: 200 };
  const railPull = scrubTarget(rail, railBox, 30, 80);
  assert.equal(railPull.index, 1);
  assert.equal(railPull.x, 8);
  assert.equal(railPull.y, 67);
});

test('velocity rules: slow drags step one tab at a time; fast flicks may skip tabs and never land between two', () => {
  // Slow drag jumping from tab 0 straight to tab 2 steps one tab at a time (0 -> 1)
  assert.equal(stepIndex(row, 220, 20, 0, FLICK_SPEED - 100), 1);
  assert.equal(stepIndex(row, 220, 20, 1, FLICK_SPEED - 100), 2);
  // Fast flick may skip directly from tab 0 to tab 2
  assert.equal(stepIndex(row, 220, 20, 0, FLICK_SPEED + 200), 2);

  // Release with fast rightward velocity while over tab 1 projects ahead to tab 2/3, never fractional/invalid
  const skipped = releaseIndex(row, rowBox, 120, 20, 1, 1100);
  assert.ok(skipped >= 2 && skipped <= 3 && Number.isInteger(skipped));
  // Release past the right edge clamps to the last tab (never out of bounds or between tabs)
  assert.equal(releaseIndex(row, rowBox, 310, 20, 3, 2000), 3);
  // Slow release keeps the hot tab
  assert.equal(releaseIndex(row, rowBox, 130, 20, 1, 100), 1);
});

/** Creates a controllable DOM + rAF environment to test wireScrub end-to-end. */
function installScrubHarness({ reducedMotion = false, initialCurrent = 0 } = {}) {
  const rafQueue = [];
  let nextRaf = 1;
  let nowMs = 1000;
  let layoutReads = 0;

  const origRAF = globalThis.requestAnimationFrame;
  const origCAF = globalThis.cancelAnimationFrame;
  const origPerf = globalThis.performance;

  globalThis.requestAnimationFrame = (fn) => {
    const id = nextRaf++;
    rafQueue.push({ id, fn, cancelled: false });
    return id;
  };
  globalThis.cancelAnimationFrame = (id) => {
    const item = rafQueue.find((q) => q.id === id);
    if (item) item.cancelled = true;
  };
  globalThis.performance = { now: () => nowMs };

  /** Builds a minimal DOM element stub with style, classList, attributes, and rect tracking. */
  function makeEl(tag, rect = { left: 0, top: 0, width: 0, height: 0 }) {
    const attrs = new Map();
    const classes = new Set();
    const listeners = new Map();
    const children = [];
    const styleWrites = [];
    let widthWrites = 0;
    let transformWrites = 0;
    const style = {
      _width: '',
      _height: '',
      _transform: '',
      _opacity: '',
      get width() { return this._width; },
      set width(v) { widthWrites += 1; styleWrites.push(['width', v]); this._width = v; },
      get height() { return this._height; },
      set height(v) { styleWrites.push(['height', v]); this._height = v; },
      get transform() { return this._transform; },
      set transform(v) { transformWrites += 1; styleWrites.push(['transform', v]); this._transform = v; },
      get opacity() { return this._opacity; },
      set opacity(v) { styleWrites.push(['opacity', v]); this._opacity = v; },
    };
    const el = {
      tagName: tag.toUpperCase(),
      id: '',
      dataset: {},
      children,
      style,
      _clicks: 0,
      _animations: [],
      get _widthWrites() { return widthWrites; },
      get _transformWrites() { return transformWrites; },
      resetWriteCounters() { widthWrites = 0; transformWrites = 0; styleWrites.length = 0; },
      get className() { return [...classes].join(' '); },
      set className(v) {
        classes.clear();
        String(v || '').split(/\s+/).filter(Boolean).forEach((n) => classes.add(n));
      },
      classList: {
        add: (...names) => names.filter(Boolean).forEach((n) => classes.add(n)),
        remove: (...names) => names.filter(Boolean).forEach((n) => classes.delete(n)),
        toggle: (n, f) => {
          const on = f === undefined ? !classes.has(n) : Boolean(f);
          if (on) classes.add(n); else classes.delete(n);
        },
        contains: (n) => classes.has(n),
      },
      setAttribute: (k, v) => attrs.set(k, String(v)),
      removeAttribute: (k) => {
        attrs.delete(k);
        if (k === 'data-pill') delete el.dataset.pill;
      },
      hasAttribute: (k) => attrs.has(k),
      getAttribute: (k) => attrs.get(k) ?? null,
      prepend: (...nodes) => {
        children.unshift(...nodes);
        nodes.forEach((n) => { n.parentElement = el; });
      },
      addEventListener: (ev, fn, capture = false) => {
        const key = `${ev}:${capture ? 'cap' : 'bub'}`;
        if (!listeners.has(key)) listeners.set(key, []);
        listeners.get(key).push(fn);
      },
      setPointerCapture: () => {},
      getBoundingClientRect: () => {
        layoutReads += 1;
        return rect;
      },
      animate: (keyframes, opts) => {
        el._animations.push({ keyframes, opts });
        return { cancel: () => {} };
      },
      click() {
        el._clicks += 1;
        if (el.dataset.tab === 'library' || el.dataset.tab === 'foryou') {
          bar.querySelectorAll('.tab').forEach((t) => {
            if (t === el) t.setAttribute('aria-current', 'page');
            else t.removeAttribute('aria-current');
          });
        }
        el.dispatch('click', { isTrusted: false });
      },
      dispatch(ev, extra = {}) {
        let stopped = false;
        let prevented = false;
        const event = {
          target: el,
          pointerId: 1,
          pointerType: 'touch',
          button: 0,
          isPrimary: true,
          isTrusted: true,
          timeStamp: nowMs,
          preventDefault() { prevented = true; },
          stopPropagation() { stopped = true; },
          get defaultPrevented() { return prevented; },
          get propagationStopped() { return stopped; },
          ...extra,
        };
        for (const fn of listeners.get(`${ev}:cap`) || []) fn(event);
        if (!stopped) {
          for (const fn of listeners.get(`${ev}:bub`) || []) fn(event);
        }
        return event;
      },
      querySelector(sel) {
        if (sel === '.pill') return children.find((c) => c.classList.contains('pill')) || null;
        return null;
      },
      querySelectorAll(sel) {
        if (sel === '.tab') return children.filter((c) => c.classList.contains('tab'));
        return [];
      },
    };
    return el;
  }

  const root = makeEl('html');
  const bar = makeEl('nav', { left: 0, top: 0, width: 350, height: 56 });
  bar.id = 'tabs';
  const tabs = ['library', 'updates', 'foryou', 'settings'].map((name, i) => {
    const btn = makeEl('button', row[i]);
    btn.classList.add('tab');
    btn.dataset.tab = name;
    if (i === initialCurrent) btn.setAttribute('aria-current', 'page');
    bar.children.push(btn);
    return btn;
  });

  const doc = {
    documentElement: root,
    getElementById: (id) => (id === 'tabs' ? bar : null),
    createElement: (tag) => makeEl(tag),
  };

  let buzzCount = 0;
  const ok = wireScrub({
    doc,
    buzz: () => { buzzCount += 1; },
    calm: () => reducedMotion,
  });
  assert.equal(ok, true);
  const pill = bar.querySelector('.pill');

  return {
    root,
    bar,
    tabs,
    pill,
    getBuzzCount: () => buzzCount,
    getLayoutReads: () => layoutReads,
    resetLayoutReads: () => { layoutReads = 0; },
    pendingRafCount: () => rafQueue.filter((q) => !q.cancelled).length,
    stepTime(ms) { nowMs += ms; },
    flushOneRaf() {
      const batch = rafQueue.splice(0, rafQueue.length);
      let ran = 0;
      for (const item of batch) {
        if (!item.cancelled) { ran += 1; item.fn(nowMs); }
      }
      return ran;
    },
    drainRaf(maxFrames = 60, stepMs = 1000 / 60) {
      let frames = 0;
      while (rafQueue.some((q) => !q.cancelled) && frames < maxFrames) {
        nowMs += stepMs;
        frames += this.flushOneRaf();
      }
      return frames;
    },
    cleanup() {
      globalThis.requestAnimationFrame = origRAF;
      globalThis.cancelAnimationFrame = origCAF;
      globalThis.performance = origPerf;
    },
  };
}

test('wireScrub uses one rAF loop with zero layout reads inside frames, fires one haptic per change, scales hot tab, and clicks only on release', () => {
  const h = installScrubHarness();
  try {
    assert.equal(h.root.dataset.pill, 'on');
    assert.equal(h.pill.style.transform, 'translate3d(0px, 0px, 0)');
    assert.equal(h.pendingRafCount(), 0);

    // Drag starts on tab 0 (current), moves within tab 0 -> 0 buzzes, tab 0 gets .hot
    h.bar.dispatch('pointerdown', { clientX: 40, clientY: 20 });
    h.stepTime(16);
    h.bar.dispatch('pointermove', { clientX: 60, clientY: 20 });
    assert.equal(h.getBuzzCount(), 0, 'staying on initial tab must not fire haptic');
    assert.equal(h.tabs[0].classList.contains('hot'), true);
    assert.equal(h.pendingRafCount(), 1, 'at most one rAF queued');

    // Reset counters after drag engage; rAF loop frames must perform 0 layout reads and 0 width writes
    h.resetLayoutReads();
    h.pill.resetWriteCounters();
    h.stepTime(16);
    h.flushOneRaf();
    assert.equal(h.getLayoutReads(), 0, 'zero layout reads inside rAF tick');
    assert.equal(h.pill._widthWrites, 0, 'only transform changes inside rAF tick');
    assert.equal(h.pill._transformWrites, 1);

    // Move multiple times inside tab 1 (Updates): exactly ONE haptic fires, Updates gets .hot, panel does NOT open yet
    h.stepTime(160);
    h.bar.dispatch('pointermove', { clientX: 110, clientY: 20 });
    h.stepTime(40);
    h.bar.dispatch('pointermove', { clientX: 130, clientY: 20 });
    h.stepTime(40);
    h.bar.dispatch('pointermove', { clientX: 145, clientY: 20 });
    assert.equal(h.getBuzzCount(), 1, 'exactly one haptic when entering Updates');
    assert.equal(h.tabs[0].classList.contains('hot'), false);
    assert.equal(h.tabs[1].classList.contains('hot'), true);
    assert.equal(h.tabs[1]._clicks, 0, 'Updates panel must NOT open while dragging');

    // Move to tab 2 (For You): second haptic fires, pill leans/pulls rather than tracking 1:1
    h.stepTime(160);
    h.bar.dispatch('pointermove', { clientX: 250, clientY: 20 });
    assert.equal(h.getBuzzCount(), 2, 'one haptic when entering For You');
    assert.equal(h.tabs[1].classList.contains('hot'), false);
    assert.equal(h.tabs[2].classList.contains('hot'), true);
    assert.equal(h.tabs[2]._clicks, 0);

    // Release at x=250 (leaning right of tab 2 centre 220): clears .hot, springs to tab 2 centre (180), THEN clicks
    h.stepTime(120);
    h.bar.dispatch('pointerup', { clientX: 250, clientY: 20 });
    assert.equal(h.tabs[2].classList.contains('hot'), false);
    assert.equal(h.tabs[2]._clicks, 0, 'click waits for release spring to settle onto chosen tab centre');

    // Trusted browser click right after drag release is swallowed
    const trustedPostDrag = h.bar.dispatch('click', { isTrusted: true });
    assert.equal(trustedPostDrag.defaultPrevented, true);
    assert.equal(trustedPostDrag.propagationStopped, true);

    // Drain rAF spring -> snaps to tab 2 (left=180) and clicks tab 2
    h.resetLayoutReads();
    const frames = h.drainRaf();
    assert.ok(frames >= 1);
    assert.equal(h.tabs[2]._clicks, 1, 'chosen tab clicked once release spring settles');
    assert.equal(h.pill.style.transform, 'translate3d(180px, 0px, 0)');
    assert.equal(h.getLayoutReads(), 0, 'zero layout reads during release rAF frames');

    // Tap with no drag (< DRAG_FROM) leaves trusted clicks untouched
    h.bar.dispatch('pointerdown', { clientX: 40, clientY: 20 });
    h.stepTime(16);
    h.bar.dispatch('pointermove', { clientX: 43, clientY: 20 });
    h.bar.dispatch('pointerup', { clientX: 43, clientY: 20 });
    const normalClick = h.bar.dispatch('click', { isTrusted: true });
    assert.equal(normalClick.defaultPrevented, false);

    // Scrubbing to Updates (panel tab) clicks only after release settle, then pill springs back to active screen (For You = 180px)
    h.bar.dispatch('pointerdown', { clientX: 220, clientY: 20 });
    h.stepTime(40);
    h.bar.dispatch('pointermove', { clientX: 130, clientY: 20 });
    assert.equal(h.tabs[1]._clicks, 0, 'Updates click count unchanged while dragging');
    h.stepTime(30);
    h.bar.dispatch('pointerup', { clientX: 130, clientY: 20 });
    h.drainRaf();
    assert.equal(h.tabs[1]._clicks, 1, 'Updates clicked after release settle');
    assert.equal(h.pill.style.transform, 'translate3d(180px, 0px, 0)', 'pill returns to current page tab after panel tab release');

    // pointercancel does not click any tab and springs pill back to current tab
    h.bar.dispatch('pointerdown', { clientX: 220, clientY: 20 });
    h.stepTime(40);
    h.bar.dispatch('pointermove', { clientX: 310, clientY: 20 });
    assert.equal(h.tabs[3]._clicks, 0);
    h.stepTime(20);
    h.bar.dispatch('pointercancel', { clientX: 310, clientY: 20 });
    h.drainRaf();
    assert.equal(h.tabs[3]._clicks, 0, 'cancelled gesture never clicks tab');
    assert.equal(h.pill.style.transform, 'translate3d(180px, 0px, 0)');
  } finally {
    h.cleanup();
  }
});

test('wireScrub fast flick skips across tabs and always lands on a valid tab centre', () => {
  const h = installScrubHarness();
  try {
    h.bar.dispatch('pointerdown', { clientX: 40, clientY: 20 });
    h.stepTime(25);
    // High-speed swipe from x=40 to x=115 in 25ms (~3000 px/s) -> projects past tab 1 to tab 2/3
    h.bar.dispatch('pointermove', { clientX: 115, clientY: 20 });
    h.stepTime(10);
    h.bar.dispatch('pointerup', { clientX: 135, clientY: 20 });
    h.drainRaf();
    const totalClicks = h.tabs.reduce((sum, t) => sum + t._clicks, 0);
    assert.equal(totalClicks, 1);
    assert.equal(h.tabs[2]._clicks + h.tabs[3]._clicks, 1, 'fast flick skips ahead past tab 1');
    const expectedLand = h.tabs[2]._clicks === 1 ? 'translate3d(180px, 0px, 0)' : 'translate3d(0px, 0px, 0)';
    assert.equal(h.pill.style.transform, expectedLand);
  } finally {
    h.cleanup();
  }
});

test('wireScrub reduced-motion path skips spring rAF and scale, runs short opacity fade, and fires one haptic per change', () => {
  const h = installScrubHarness({ reducedMotion: true });
  try {
    h.bar.dispatch('pointerdown', { clientX: 40, clientY: 20 });
    h.stepTime(16);
    h.bar.dispatch('pointermove', { clientX: 60, clientY: 20 });
    assert.equal(h.pendingRafCount(), 0, 'reduced motion must not run spring rAF');
    assert.equal(h.tabs[0].classList.contains('hot'), false, 'reduced motion must not scale tab');
    assert.equal(h.getBuzzCount(), 0);

    h.stepTime(160);
    h.bar.dispatch('pointermove', { clientX: 130, clientY: 20 });
    assert.equal(h.pendingRafCount(), 0);
    assert.equal(h.pill.style.transform, 'translate3d(90px, 0px, 0)', 'snaps straight to tab centre without overshoot');
    assert.equal(h.pill._animations.length, 1, 'plays short fade animation on tab change');
    assert.equal(h.pill._animations[0].opts.duration, 140);
    assert.equal(h.getBuzzCount(), 1);
    assert.equal(h.tabs[1]._clicks, 0);

    // Staying on tab 1 does not repeat haptic or fade
    h.stepTime(40);
    h.bar.dispatch('pointermove', { clientX: 140, clientY: 20 });
    assert.equal(h.getBuzzCount(), 1);
    assert.equal(h.pill._animations.length, 1);

    // Release clicks immediately with no spring lag
    h.stepTime(20);
    h.bar.dispatch('pointerup', { clientX: 140, clientY: 20 });
    assert.equal(h.tabs[1]._clicks, 1);
  } finally {
    h.cleanup();
  }
});

test('parts.css pill rules animate only transform/opacity and respect solid surfaces, high contrast, and reduced motion', () => {
  const parts = readFileSync(join(ROOT, 'app/styles/parts.css'), 'utf8');
  assert.match(parts, /\.pill\s*\{[^}]*will-change:\s*transform/s);
  assert.match(parts, /\.pill\s*\{[^}]*transition:\s*opacity var\(--dur-fast\) var\(--ease-out\)/s);
  assert.doesNotMatch(parts, /\.pill\s*\{[^}]*transition:[^;]*(width|transform)/s);
  assert.match(parts, /#tabs\.scrubbing\s+\.tab\.hot\s*\{\s*transform:\s*scale\(1\.08\)/);
  assert.match(parts, /\[data-surface="solid"\]\s+\.pill[\s\S]*box-shadow:\s*none/);
  assert.match(parts, /@media\s*\(prefers-reduced-motion:\s*reduce\)[\s\S]*#tabs\.scrubbing\s+\.tab\.hot\s*\{\s*transform:\s*none/);
});
