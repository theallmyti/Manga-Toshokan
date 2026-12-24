// Pull down at the top of a screen to refresh it. Used by start.js for Library, For You and the other screens.
// Does nothing while a panel or Search is open. The screen still scrolls normally everywhere else.

import { calm } from './dom.js';

const NEEDED = 80;
const HELD = 76;
const SPIN_AT_LEAST = 600;
const BADGE = '<svg viewBox="0 0 72 72" aria-hidden="true"><circle cx="36" cy="36" r="33"/></svg><span aria-hidden="true">読</span><b class="sr"></b>';

/** How far the indicator has come for a finger distance. Input: px pulled. Result: { shown (px), ready, fill (0 to 1 of the ring) }. */
export function pullState(distance) {
  const shown = Math.max(0, Math.min(110, distance * 0.5));
  const full = NEEDED * 0.75;
  return { shown, ready: distance * 0.5 >= full, fill: Math.max(0, Math.min(1, (distance * 0.5) / full)) };
}

/**
 * Watches for a downward pull at the very top. Input: document, refresh() returning a promise, and blocked() true when a panel is open.
 * Adds a round stamp whose ring fills as the page is pulled down and spins while refreshing.
 */
export function wirePull(doc, refresh, blocked) {
  const tip = doc.createElement('div');
  tip.id = 'pull';
  tip.setAttribute('role', 'status');
  tip.innerHTML = BADGE;
  const words = tip.querySelector('.sr');
  doc.body.append(tip);
  let start = null;
  let ready = false;
  let busy = false;
  let active = false;
  let pending = null;
  let rafId = 0;
  let releaseTransition;

  /** Reads the screen's release timing once, with its original timing if the stylesheet is absent. */
  const readReleaseTransition = (page) => {
    const style = globalThis.getComputedStyle?.(page);
    const duration = style?.getPropertyValue('--dur-normal').trim() || '.25s';
    const easing = style?.getPropertyValue('--ease-out').trim() || 'ease';
    return `transform ${duration} ${easing}`;
  };

  /** Cancels any queued animation-frame pull write so stale frames cannot overwrite release or cancel. */
  const cancelFrame = () => {
    pending = null;
    if (!rafId) return;
    if (typeof cancelAnimationFrame === 'function') cancelAnimationFrame(rafId);
    rafId = 0;
  };

  /** Moves the page down with the finger and returns it to rest, with a stationary page in reduced motion. */
  const lower = (px, slide) => {
    const page = doc.getElementById('screen');
    if (!page) return;
    const reduced = calm();
    const transition = slide && !reduced ? (releaseTransition ??= readReleaseTransition(page)) : 'none';
    if (page.style.transition !== transition) page.style.transition = transition;
    const transform = px && !reduced ? `translateY(${px}px)` : '';
    if (page.style.transform !== transform) page.style.transform = transform;
  };

  /** Writes the latest queued pull visual state once per animation frame. */
  const flush = () => {
    rafId = 0;
    const next = pending;
    pending = null;
    if (!next || !start || busy) return;
    if (!active) {
      active = true;
      tip.classList.add('show');
    }
    tip.style.setProperty('--p', String(next.fill));
    lower(next.shown, false);
    const say = next.ready ? 'Release to refresh' : 'Pull to refresh';
    if (words.textContent !== say) words.textContent = say;
  };

  /** Puts the stamp and the page back. */
  const hide = () => {
    cancelFrame();
    if (!active) return;
    active = false;
    tip.classList.remove('show', 'busy');
    tip.style.removeProperty('--p');
    if (words.textContent) words.textContent = '';
    lower(0, true);
  };
  const atTop = () => (doc.scrollingElement?.scrollTop ?? 0) <= 0;

  doc.addEventListener('touchstart', (e) => {
    start = !busy && e.touches.length === 1 && atTop() && !blocked(e.target) ? { x: e.touches[0].clientX, y: e.touches[0].clientY } : null;
    ready = false;
  }, { passive: true });

  doc.addEventListener('touchmove', (e) => {
    if (!start) return;
    const dy = e.touches[0].clientY - start.y;
    const dx = Math.abs(e.touches[0].clientX - start.x);
    if (dy <= 10 || dx > dy || !atTop()) {
      ready = false;
      hide();
      if (dx > Math.abs(dy)) start = null;
      return;
    }
    const next = pullState(dy);
    ready = next.ready;
    pending = next;
    if (typeof requestAnimationFrame === 'function') {
      if (!rafId) rafId = requestAnimationFrame(flush);
    } else {
      flush();
    }
  }, { passive: true });

  const end = async () => {
    if (!start) return;
    start = null;
    cancelFrame();
    if (!ready) { hide(); return; }
    ready = false;
    busy = true;
    active = true;
    tip.classList.add('show', 'busy');
    tip.style.setProperty('--p', '1');
    words.textContent = 'Refreshing…';
    lower(HELD, true);
    const seen = new Promise((done) => setTimeout(done, SPIN_AT_LEAST));
    try { await refresh(); } catch { /* the screen keeps what it had */ }
    await seen;
    busy = false;
    hide();
  };
  doc.addEventListener('touchend', end);
  doc.addEventListener('touchcancel', () => {
    if (busy) return;
    start = null;
    ready = false;
    hide();
  });
}
