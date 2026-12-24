// Pure regression tests for the gesture gates, motion curves and For You decision history.

import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createSwipeHistory } from '../../app/ui/swipe-history.js';
import {
  releaseVelocity, REST, RETURN_SPRING, samplePointer, springAxis, stackLayers, stackReveal,
  stampOpacity, swipeMotion, swipeResult, tether, tetherVelocity, throwPath, UNDO_SPRING,
} from '../../app/ui/swipe-motion.js';

test('BUG-21: the deck grows with front copy while the card keeps every touch for swiping', () => {
  const css = readFileSync(new URL('../../app/styles/screens.css', import.meta.url), 'utf8');
  const deck = css.match(/\.swipe-deck\s*\{([^}]+)\}/)[1];
  assert.match(deck, /min-height:\s*min\(100svh,/);
  assert.doesNotMatch(deck, /(?:^|;)\s*height:|grid-template-rows:/);
  assert.match(css, /\.feature\[data-depth\]:not\(\[data-depth="0"\]\)\s*\{[^}]*position:\s*absolute/);
  assert.match(css, /\.feature\[data-swipe\]\s*\{[^}]*touch-action:\s*none;/);
  assert.match(css, /\.feature\[data-swipe\] \.feature-copy\s*\{[^}]*touch-action:\s*none/);
  assert.match(css, /\.feature\[data-swipe\] \.feature-copy\s*\{[^}]*max-block-size:\s*calc\(100svh - var\(--gap\)\);\s*overflow-y:\s*auto/);
});

test('the 38% gate requires horizontal intent and disarms on a fast centerward reversal', () => {
  assert.equal(swipeResult(151.9, 0, 151.9, 400, REST), 0);
  assert.equal(swipeResult(152, 0, 152, 400, REST), 1);
  assert.equal(swipeResult(-152, 0, -152, 400, REST), -1);
  assert.equal(swipeResult(152, 130, 152, 400, REST), 0);
  assert.equal(swipeResult(166, 0, 166, 400, { x: -251, y: 0 }), 0);
  assert.equal(swipeResult(-166, 0, -166, 400, { x: 250, y: 0 }), -1);
  assert.equal(swipeResult(60, 0, -160, 400, { x: 800, y: 0 }), 0);
});

test('flick requires 44px, 620px/s outward and 1.2x horizontal velocity dominance', () => {
  assert.equal(swipeResult(43.9, 0, 43.9, 400, { x: 1000, y: 0 }), 0);
  assert.equal(swipeResult(44, 0, 44, 400, { x: 619, y: 0 }), 0);
  assert.equal(swipeResult(44, 0, 44, 400, { x: 620, y: 0 }), 1);
  assert.equal(swipeResult(-44, 0, -44, 400, { x: -620, y: 520 }), 0);
  assert.equal(swipeResult(-44, 0, -44, 400, { x: -720, y: 600 }), -1);
});

test('only the last 80ms matter and a stationary release decays the flick', () => {
  const points = [];
  for (const [time, x, y] of [[0, -100, 0], [30, 0, 0], [80, 50, 10], [120, 90, 18]]) {
    samplePointer(points, { x, y, time });
  }
  assert.equal(points[0].time, 30);
  assert.deepEqual(releaseVelocity(points), { x: 1000, y: 200 });
  samplePointer(points, { x: 90, y: 18, time: 210 });
  assert.deepEqual(releaseVelocity(points), REST);
  assert.deepEqual(releaseVelocity([{ x: 0, y: 0, time: 0 }, { x: 90, y: 0, time: 11 }]), REST);
});

test('spring solvers preserve position and velocity across uneven frame intervals', () => {
  for (const spring of [RETURN_SPRING, UNDO_SPRING]) {
    const start = springAxis(494, -650, spring);
    assert.deepEqual(start(0), { position: 494, velocity: -650 });
    let elapsed = 0;
    let state = start(0);
    for (const dt of [.016, .047, .008, .029, .133, .004, .263]) {
      elapsed += dt;
      state = springAxis(state.position, state.velocity, spring)(dt);
      const direct = start(elapsed);
      assert.ok(Math.abs(state.position - direct.position) < 1e-9);
      assert.ok(Math.abs(state.velocity - direct.velocity) < 1e-8);
    }
    assert.ok(Math.abs(state.position) < .5);
    assert.ok(Math.abs(state.velocity) < 12);
  }
  assert.equal(tetherVelocity(0, 800), 200);
  assert.ok(tether(10_000) < 72);
  assert.ok(tether(-10_000) > -72);
});

test('stamps fade smoothly and backing sheets promote with independent artwork and text reveals', () => {
  assert.equal(stampOpacity(22.8, 152), 0);
  assert.ok(Math.abs(stampOpacity(87.4, 152) - .5) < 1e-12);
  assert.equal(stampOpacity(152, 152), 1);
  assert.deepEqual(stackLayers(0), [
    { scale: .96, offset: 11, opacity: .83 }, { scale: .92, offset: 22, opacity: .60 },
  ]);
  assert.deepEqual(stackLayers(.5).map((layer) => layer.offset), [5.5, 16.5]);
  assert.deepEqual(stackLayers(1), [
    { scale: 1, offset: 0, opacity: 1 }, { scale: .96, offset: 11, opacity: .83 },
  ]);
  assert.deepEqual(stackReveal(.1), { art: 0, copy: 0 });
  assert.deepEqual(stackReveal(.6), { art: 1, copy: 0 });
  assert.ok(stackReveal(.83).copy > .49 && stackReveal(.83).copy < .51);
  assert.deepEqual(stackReveal(.94, 1), { art: 1, copy: 1 });
});

test('throw carries release velocity, promotes before exit and only fades in the final 38%', () => {
  const start = { x: 80, y: 4 };
  const path = throwPath(start, { x: 800, y: 60 }, 1, 388);
  const dt = 1e-6;
  const first = path.at(dt).pose;
  assert.ok(Math.abs((first.x - start.x) / dt - 800) < .1);
  assert.ok(Math.abs((first.y - start.y) / dt - 60) < .1);
  assert.ok(path.duration >= .14 && path.duration <= .28);
  assert.equal(path.at(path.duration * .62).opacity, 1);
  assert.equal(path.at(path.duration * .68).progress, 1);
  const end = path.at(path.duration);
  assert.ok(Math.abs(end.pose.x - 494) < 1e-9);
  assert.ok(Math.abs(end.pose.y - path.end.y) < 1e-9);
  assert.equal(end.opacity, 0);
  assert.equal(throwPath({ x: -600, y: 0 }, REST, -1, 388).end.x, -644);
});

test('reduced motion fades pointer decisions and Undo, and keyboard swaps immediately', () => {
  assert.equal(swipeMotion({ reduced: true }), 'fade');
  assert.equal(swipeMotion({ reduced: true, undo: true }), 'fade');
  assert.equal(swipeMotion({ reduced: true, instant: true, undo: true }), 'instant');
  assert.equal(swipeMotion({ reduced: false, instant: true }), 'instant');
  assert.equal(swipeMotion({ reduced: false }), 'throw');
  assert.equal(swipeMotion({ reduced: false, undo: true }), 'spring');
});

test('history keeps the presented order and the last confirmed suggestion and mutation', () => {
  const history = createSwipeHistory();
  const [a, b, c, d] = ['a', 'b', 'c', 'd'].map((id) => ({ id }));
  assert.deepEqual(history.queue([a, b, c]), [a, b, c]);
  const skip = { id: a.id, feedback: {} };
  history.remember(skip);
  assert.deepEqual(history.queue([c, d, b]), [b, c, d]);
  const add = { id: b.id, addedId: 'created-id' };
  history.remember(add);
  assert.equal(history.position(), 3);
  assert.equal(history.latest(), add);
  history.restore(skip);
  assert.equal(history.latest(), add);
  history.restore(add);
  assert.equal(history.latest(), null);
  assert.equal(history.position(), 1);
  assert.deepEqual(history.queue([a, c, d, b]), [b, a, c, d]);
});
