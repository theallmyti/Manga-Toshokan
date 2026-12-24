// Tab bar scrub: drag across the bottom bar or side rail and a glass pill pulls magnetically toward the nearest tab.
// Uses one compositor-only rAF spring loop (no layout reads inside it) and keeps plain taps unchanged. Used by start.js.

import { calm as isCalmMotion } from './dom.js';

/** Fraction of finger offset from tab centre added to the magnetic spring target. */
export const PULL_FACTOR = 0.25;

/** High spring stiffness for a fast magnetic snap (s^-2). */
export const SPRING_STIFFNESS = 1200;

/** Damping ratio (~0.8) giving a crisp snap with at most one small overshoot. */
export const SPRING_DAMPING = 0.8;

/** Pointer speed (px/s) above which a flick may skip tabs and carry release momentum. */
export const FLICK_SPEED = 550;

/** Momentum lookahead window (s) on release after a fast flick. */
export const FLICK_LOOKAHEAD = 0.09;

/** The slide beyond which a touch counts as a drag and not a tap (px). */
export const DRAG_FROM = 8;

/** Keeps a point's travel inside [lo, hi]. */
export const clamp = (v, lo, hi) => Math.min(Math.max(v, lo), Math.max(lo, hi));

/** Which item the point is over, or nearest to. rects: [{left, top, width, height}]. Result: index, or -1 for none. */
export function nearestIndex(rects, x, y) {
  let best = -1, bestGap = Infinity;
  rects.forEach((r, i) => {
    const dx = Math.max(r.left - x, 0, x - (r.left + r.width));
    const dy = Math.max(r.top - y, 0, y - (r.top + r.height));
    const gap = Math.hypot(dx, dy);
    if (gap < bestGap) { bestGap = gap; best = i; }
  });
  return best;
}

/**
 * Advances a 1D spring by dt seconds toward target without mutating input state.
 * Sub-steps internally so 60 Hz and 120 Hz frames remain stable and accurate.
 */
export function springStep(state, target, dt, { stiffness = SPRING_STIFFNESS, damping = SPRING_DAMPING } = {}) {
  let x = state?.x ?? 0;
  let v = state?.v ?? 0;
  if (!Number.isFinite(dt) || dt <= 0) return { x, v };
  const c = 2 * damping * Math.sqrt(stiffness);
  let left = Math.min(0.05, dt);
  while (left > 0) {
    const d = Math.min(0.002, left);
    v += (-stiffness * (x - target) - c * v) * d;
    x += v * d;
    left -= d;
  }
  return { x, v };
}

/** Computes the magnetic spring target centre: tab centre plus a small fraction of finger offset. */
export function pullTarget(center, finger, factor = PULL_FACTOR) {
  return center + (finger - center) * factor;
}

/**
 * Computes clamped pill target coordinates { index, x, y, center, span } for a tab index and finger point.
 * Uses the nearest tab when index is omitted so between-tab drag leans toward the nearer tab without leaving the bar.
 */
export function scrubTarget(rects, box, x, y, index = nearestIndex(rects, x, y), factor = PULL_FACTOR) {
  if (!rects.length || index < 0 || index >= rects.length) {
    return { index: -1, x: 0, y: 0, center: 0, span: 0 };
  }
  const r = rects[index];
  const sideways = box.width >= box.height;
  const span = sideways ? r.width : r.height;
  const center = (sideways ? r.left : r.top) + span / 2;
  const barSpan = sideways ? box.width : box.height;
  const finger = clamp(sideways ? x : y, 0, barSpan);
  const maxReach = span * 0.65;
  const clampedFinger = center + clamp(finger - center, -maxReach, maxReach);
  const pulled = pullTarget(center, clampedFinger, factor);
  const pos = clamp(pulled - span / 2, 0, barSpan - span);
  return {
    index,
    x: sideways ? pos : r.left,
    y: sideways ? r.top : pos,
    center,
    span,
  };
}

/** Chooses the next tab index during a drag: slow drags step one tab at a time; fast flicks may skip. */
export function stepIndex(rects, x, y, hot, speed, flickSpeed = FLICK_SPEED) {
  const raw = nearestIndex(rects, x, y);
  if (raw < 0 || hot < 0) return raw;
  if (Math.abs(raw - hot) <= 1 || Math.abs(speed) >= flickSpeed) return raw;
  return hot + Math.sign(raw - hot);
}

/** Chooses the final tab index on release, projecting fast flicks while never landing between tabs. */
export function releaseIndex(rects, box, x, y, hot, velocity, flickSpeed = FLICK_SPEED, lookahead = FLICK_LOOKAHEAD) {
  if (!rects.length) return -1;
  if (Math.abs(velocity) < flickSpeed) {
    return hot >= 0 ? hot : nearestIndex(rects, x, y);
  }
  const sideways = box.width >= box.height;
  const barSpan = sideways ? box.width : box.height;
  const shift = clamp(velocity * lookahead, -barSpan, barSpan);
  return nearestIndex(rects, sideways ? x + shift : x, sideways ? y : y + shift);
}

/** Adds the magnetic pill and the scrub gesture to the bar. Returns false when there is no bar. */
export function wireScrub({ doc = document, buzz = () => {}, calm = isCalmMotion } = {}) {
  const bar = doc.getElementById('tabs');
  if (!bar || bar.querySelector('.pill')) return Boolean(bar);
  const pill = doc.createElement('span');
  pill.className = 'pill';
  pill.setAttribute('aria-hidden', 'true');
  bar.prepend(pill);

  const tabs = () => [...bar.querySelectorAll('.tab')];
  const current = () => tabs().find((t) => t.hasAttribute('aria-current'));
  const relTo = (a, el) => {
    const b = el.getBoundingClientRect();
    return { left: b.left - a.left, top: b.top - a.top, width: b.width, height: b.height };
  };
  const nowMs = (e) => (typeof e?.timeStamp === 'number' && e.timeStamp > 0
    ? e.timeStamp
    : (typeof performance !== 'undefined' ? performance.now() : Date.now()));
  const frameNow = () => (typeof performance !== 'undefined' ? performance.now() : Date.now());

  let box = { left: 0, top: 0, width: 0, height: 0 };
  let tabEls = [];
  let rects = [];
  let sideways = true;
  let baseW = 0, baseH = 0;
  let spring = { x: 0, v: 0 };
  let goalPos = 0;
  let goalIdx = -1;
  let activeStiffness = SPRING_STIFFNESS;
  let lastCurrent = null;
  let rafId = 0;
  let lastTick = 0;
  let down = null;
  let dragging = false;
  let hot = -1;
  let vel = { pos: 0, at: 0, v: 0 };
  let lastPt = { x: 0, y: 0 };
  let swallow = false;
  let swallowTimer = 0;
  let pendingClick = null;
  let fadeTimer = 0;

  /** Reads bar and tab rects once outside the rAF loop so frame ticks perform zero layout reads. */
  const measure = () => {
    box = bar.getBoundingClientRect();
    tabEls = tabs();
    rects = tabEls.map((el) => relTo(box, el));
    sideways = box.width >= box.height;
    return rects.length > 0;
  };

  /** Sets base pill dimensions outside the rAF loop when idle or on layout change. */
  const syncSize = (r) => {
    if (!r) return;
    if (r.width !== baseW) { baseW = r.width; pill.style.width = `${baseW}px`; }
    if (r.height !== baseH) { baseH = r.height; pill.style.height = `${baseH}px`; }
  };

  /** Writes compositor-only transform to move (and subtly match size if tabs differ) without touching layout. */
  const applyTransform = (pos, r) => {
    if (!r) return;
    const maxTravel = Math.max(0, sideways ? box.width - r.width : box.height - r.height);
    const clamped = clamp(pos, 0, maxTravel);
    const tx = sideways ? clamped : r.left;
    const ty = sideways ? r.top : clamped;
    const sx = baseW > 0 ? r.width / baseW : 1;
    const sy = baseH > 0 ? r.height / baseH : 1;
    const sameSize = Math.abs(sx - 1) < 0.002 && Math.abs(sy - 1) < 0.002;
    pill.style.transform = sameSize
      ? `translate3d(${tx}px, ${ty}px, 0)`
      : `translate3d(${tx}px, ${ty}px, 0) scale(${sx}, ${sy})`;
  };

  /** Scales only the active hot tab's icon+label during scrub (disabled under reduced motion). */
  const setHotTab = (idx) => {
    const reduced = calm();
    tabEls.forEach((el, i) => {
      el.classList?.toggle?.('hot', !reduced && i === idx);
    });
  };

  /** Runs a short opacity confirmation fade when switching tabs under reduced motion. */
  const fadePill = () => {
    if (typeof pill.animate === 'function') {
      pill.animate([{ opacity: 0.25 }, { opacity: 1 }], { duration: 140, easing: 'ease' });
      return;
    }
    clearTimeout(fadeTimer);
    pill.classList?.add?.('fade');
    fadeTimer = setTimeout(() => { pill.classList?.remove?.('fade'); }, 140);
  };

  /** Cancels any queued animation frame cleanly. */
  const cancelLoop = () => {
    if (!rafId) return;
    if (typeof cancelAnimationFrame === 'function') cancelAnimationFrame(rafId);
    rafId = 0;
    lastTick = 0;
  };

  /** Runs and clears the post-settle click handler after a release snap finishes. */
  const finishRelease = () => {
    const fn = pendingClick;
    pendingClick = null;
    if (fn) fn();
  };

  /** Advances the single rAF spring loop with zero DOM layout reads inside the tick. */
  const tick = (now) => {
    rafId = 0;
    const stamp = typeof now === 'number' ? now : frameNow();
    const dt = lastTick ? (stamp - lastTick) / 1000 : 1 / 60;
    lastTick = stamp;
    const r = rects[goalIdx] || rects[0];
    if (!r) { finishRelease(); return; }
    spring = springStep(spring, goalPos, dt, { stiffness: activeStiffness, damping: SPRING_DAMPING });
    const settled = Math.abs(spring.x - goalPos) < 0.6 && Math.abs(spring.v) < 15;
    if (settled) {
      spring.x = goalPos;
      spring.v = 0;
      lastTick = 0;
      applyTransform(goalPos, r);
      if (!dragging) syncSize(r);
      finishRelease();
      return;
    }
    applyTransform(spring.x, r);
    rafId = requestAnimationFrame(tick);
  };

  /** Ensures at most one rAF spring loop is active, falling back synchronously when rAF is absent. */
  const startLoop = () => {
    if (rafId) return;
    lastTick = 0;
    if (typeof requestAnimationFrame === 'function') {
      rafId = requestAnimationFrame(tick);
      return;
    }
    const r = rects[goalIdx] || rects[0];
    spring.x = goalPos;
    spring.v = 0;
    if (r) { syncSize(r); applyTransform(goalPos, r); }
    finishRelease();
  };

  /** Cancels any running spring and places the pill cleanly at one tab index/axis position. */
  const snapTo = (idx, pos, fade = false) => {
    const r = rects[idx] || rects[0];
    if (!r) return;
    cancelLoop();
    if (fade && Math.abs(spring.x - pos) > 0.5) fadePill();
    spring.x = pos;
    spring.v = 0;
    goalIdx = idx;
    goalPos = pos;
    syncSize(r);
    applyTransform(pos, r);
  };

  /** Places or springs the pill onto the aria-current tab (or hides it when none is current). */
  const rest = (instant = false, remeasure = true) => {
    const t = current();
    if (!t) {
      cancelLoop();
      lastCurrent = null;
      if (doc.documentElement.dataset) delete doc.documentElement.dataset.pill;
      doc.documentElement.removeAttribute?.('data-pill');
      return;
    }
    const hadCurrent = Boolean(lastCurrent);
    const tabChanged = hadCurrent && t !== lastCurrent;
    lastCurrent = t;
    doc.documentElement.dataset.pill = 'on';
    if ((remeasure || !rects.length) && !measure()) return;
    const idx = tabEls.indexOf(t);
    const r = rects[idx];
    if (!r) return;
    const target = sideways ? r.left : r.top;

    if (instant || !hadCurrent || calm()) {
      snapTo(idx, target, tabChanged && calm());
      return;
    }

    if (Math.abs(spring.x - target) > 0.6) {
      activeStiffness = SPRING_STIFFNESS;
      goalIdx = idx;
      goalPos = target;
      startLoop();
      return;
    }

    snapTo(idx, target, false);
  };

  rest(true);
  if (typeof MutationObserver === 'function') {
    new MutationObserver(() => {
      if (!dragging && !pendingClick) rest(false);
    }).observe(bar, { attributes: true, subtree: true, attributeFilter: ['aria-current', 'class'] });
  }
  globalThis.addEventListener?.('resize', () => {
    if (dragging) measure();
    else rest(true);
  });
  doc.fonts?.ready?.then(() => {
    if (!dragging && !pendingClick) rest(true);
  });

  bar.addEventListener('pointerdown', (e) => {
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    if (e.isPrimary === false || down) return;
    clearTimeout(swallowTimer);
    swallow = false;
    down = { id: e.pointerId, x: e.clientX, y: e.clientY, at: nowMs(e) };
    dragging = false;
    hot = -1;
  });

  bar.addEventListener('pointermove', (e) => {
    if (!down || e.pointerId !== down.id) return;
    const stamp = nowMs(e);
    let engagedNow = false;
    if (!dragging) {
      if (Math.hypot(e.clientX - down.x, e.clientY - down.y) < DRAG_FROM) return;
      dragging = true;
      engagedNow = true;
      pendingClick = null;
      try { bar.setPointerCapture?.(e.pointerId); } catch { /* ignore */ }
      bar.classList.add('scrubbing');
      pill.classList.add('drag');
      if (!measure()) return;
      const cur = current();
      hot = cur ? tabEls.indexOf(cur) : -1;
      const startAxis = sideways ? down.x - box.left : down.y - box.top;
      vel = { pos: startAxis, at: down.at, v: 0 };
      const hadPill = doc.documentElement.dataset?.pill === 'on';
      if (!hadPill) {
        const firstIdx = nearestIndex(rects, e.clientX - box.left, e.clientY - box.top);
        const firstRect = rects[firstIdx] || rects[0];
        if (firstRect) snapTo(firstIdx >= 0 ? firstIdx : 0, sideways ? firstRect.left : firstRect.top, false);
      }
      doc.documentElement.dataset.pill = 'on';
    }
    if (!rects.length) return;
    const x = e.clientX - box.left;
    const y = e.clientY - box.top;
    lastPt = { x, y };
    const axisPos = sideways ? x : y;
    const dtMs = Math.max(1, stamp - vel.at);
    const instV = ((axisPos - vel.pos) / dtMs) * 1000;
    vel.v = dtMs > 80 ? instV : 0.7 * instV + 0.3 * vel.v;
    vel.pos = axisPos;
    vel.at = stamp;

    const next = engagedNow
      ? nearestIndex(rects, x, y)
      : stepIndex(rects, x, y, hot, vel.v);
    if (next !== hot && next >= 0) {
      hot = next;
      setHotTab(hot);
      buzz();
    } else if (engagedNow && hot >= 0) {
      setHotTab(hot);
    }

    const r = rects[hot] || rects[0];
    if (!r) return;
    if (calm()) {
      snapTo(hot, sideways ? r.left : r.top, true);
      return;
    }

    const target = scrubTarget(rects, box, x, y, hot, PULL_FACTOR);
    const distNorm = target.span > 0 ? Math.min(1, Math.abs(axisPos - target.center) / (target.span * 0.5)) : 1;
    // Stronger magnetic pull as the finger approaches the tab centre.
    activeStiffness = SPRING_STIFFNESS * (1 + 0.25 * (1 - distNorm));
    goalIdx = hot;
    goalPos = sideways ? target.x : target.y;
    startLoop();
  });

  /** Ends the pointer gesture, springs to the chosen tab centre, and clicks it on release. */
  const end = (e, cancelled) => {
    if (!down || e.pointerId !== down.id) return;
    const was = dragging;
    const stamp = nowMs(e);
    const prevHot = hot;
    const lastX = typeof e.clientX === 'number' && !Number.isNaN(e.clientX) ? e.clientX - box.left : lastPt.x;
    const lastY = typeof e.clientY === 'number' && !Number.isNaN(e.clientY) ? e.clientY - box.top : lastPt.y;
    const endAxis = sideways ? lastX : lastY;
    const upDtMs = Math.max(0, stamp - vel.at);
    let effectiveV = 0;
    if (upDtMs <= 28) {
      if (upDtMs >= 1 && Math.abs(endAxis - vel.pos) > 0.5) {
        const upInstV = ((endAxis - vel.pos) / upDtMs) * 1000;
        effectiveV = 0.7 * upInstV + 0.3 * vel.v;
      } else if (upDtMs <= 20) {
        effectiveV = vel.v;
      }
    }
    down = null;
    dragging = false;
    hot = -1;
    bar.classList.remove('scrubbing');
    pill.classList.remove('drag');
    setHotTab(-1);
    if (!was) return;

    swallow = true;
    clearTimeout(swallowTimer);
    swallowTimer = setTimeout(() => { swallow = false; }, 400);

    if (cancelled || !rects.length) {
      rest(false, false);
      return;
    }

    const pick = releaseIndex(rects, box, lastX, lastY, prevHot, effectiveV);
    if (pick < 0) { rest(false, false); return; }
    if (pick !== prevHot) buzz();

    const r = rects[pick];
    const centerPos = sideways ? r.left : r.top;
    const clickChosen = () => {
      const t = tabs()[pick];
      if (t) t.click();
      rest(false, false);
    };

    if (calm()) {
      snapTo(pick, centerPos, true);
      clickChosen();
      return;
    }

    activeStiffness = SPRING_STIFFNESS;
    goalIdx = pick;
    goalPos = centerPos;
    if (Math.abs(effectiveV) >= FLICK_SPEED) {
      const kick = clamp(effectiveV * PULL_FACTOR, -600, 600);
      if (Math.sign(kick) === Math.sign(centerPos - spring.x) || Math.abs(centerPos - spring.x) < 2) {
        spring.v = Math.sign(kick) * Math.max(Math.abs(spring.v), Math.abs(kick));
      }
    }
    if (Math.abs(spring.x - goalPos) < 0.6 && Math.abs(spring.v) < 15) {
      snapTo(pick, goalPos, false);
      clickChosen();
      return;
    }
    pendingClick = clickChosen;
    startLoop();
  };

  bar.addEventListener('pointerup', (e) => end(e, false));
  bar.addEventListener('pointercancel', (e) => end(e, true));
  // The browser sends a click after a drag. Only a real finger click is dropped; the one made above passes.
  bar.addEventListener('click', (e) => { if (swallow && e.isTrusted) { e.stopPropagation(); e.preventDefault(); swallow = false; } }, true);
  return true;
}
