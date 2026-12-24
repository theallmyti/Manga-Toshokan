// Small shared kit of springy micro-interactions: pop, digit roll, label morph, rings, bell, lock, moon/sun, download, spin, pills.
// Everything is a class on an existing element plus one timer that removes it again (stopMicro() clears them all).
// Reduced motion: no animation classes at all, only the instant state change. Icons stay aria-hidden; the text label names the control.

import { calm, esc } from './dom.js';

/** Elements with a running effect: el -> { timer, undo }. */
const live = new Map();
/** Timers that belong to no single element (floating +1 labels). */
const loose = new Map();

/** Ends the effect on an element now: cancels its timer and runs its cleanup. */
function end(el) {
  const fx = live.get(el);
  if (!fx) return;
  clearTimeout(fx.timer);
  live.delete(el);
  fx.undo();
}

/** Starts an effect on an element, replacing a running one. `apply` sets classes, `undo` removes them after `ms`. */
function start(el, ms, apply, undo) {
  end(el);
  apply();
  live.set(el, { timer: setTimeout(() => end(el), ms), undo });
}

/** Runs `run` after `ms` unless stopMicro() ran first. */
function later(ms, run) {
  const timer = setTimeout(() => { loose.delete(timer); run(); }, ms);
  loose.set(timer, run);
  return timer;
}

/** Restarts a CSS animation class on an element so repeated taps replay it. */
function replay(el, cls) {
  el.classList.remove(cls);
  void el.offsetWidth;
  el.classList.add(cls);
}

/** Stops every running micro-interaction and leaves all elements in their final state. */
export function stopMicro() {
  for (const el of [...live.keys()]) end(el);
  for (const [timer, run] of [...loose]) { clearTimeout(timer); loose.delete(timer); run(); }
}

/** Counts effects still holding a timer (used by tests to prove nothing is left running). */
export function microPending() {
  return live.size + loose.size;
}

/** Thumbs-up style +1: a "+1" lifts from the button and fades while the button squashes to .95 and springs back. */
export function popPlus(btn, text = '+1') {
  if (!btn || calm()) return;
  start(btn, 260, () => replay(btn, 'mi-squash'), () => btn.classList.remove('mi-squash'));
  const float = (btn.ownerDocument || document).createElement('span');
  float.className = 'mi-float';
  float.setAttribute('aria-hidden', 'true');
  float.textContent = text;
  btn.classList.add('mi-host');
  btn.append(float);
  later(560, () => float.remove());
}

/** Generic spring pop for an icon or small control (heart, star, check). */
export function pop(el) {
  if (!el || calm()) return;
  start(el, 420, () => replay(el, 'mi-pop'), () => el.classList.remove('mi-pop'));
}

/** Writes `to` into `el`, rolling the digits that changed like a slot counter (up when the number grows). */
export function rollNumber(el, from, to) {
  if (!el) return;
  const next = String(to);
  const prev = String(from ?? '');
  if (calm() || prev === next) { end(el); el.textContent = next; return; }
  const dir = Number(to) >= Number(from) ? 1 : -1;
  start(el, 360, () => {
    const old = prev.slice(-next.length).padStart(next.length, ' ');
    el.classList.add('mi-roll');
    el.style.setProperty('--mi-dir', String(dir));
    el.innerHTML = [...next].map((ch, i) => {
      const was = old[i] ?? ' ';
      return was === ch
        ? `<span class="mi-d">${esc(ch)}</span>`
        : `<span class="mi-d mi-turn"><span class="mi-new">${esc(ch)}</span><span class="mi-old" aria-hidden="true">${esc(was)}</span></span>`;
    }).join('');
  }, () => {
    el.classList.remove('mi-roll');
    el.style.removeProperty('--mi-dir');
    el.textContent = next;
  });
}

/** The drawn check mark (stroke-dashoffset). */
export function drawCheck() {
  return '<svg class="mi-check" viewBox="0 0 24 24" aria-hidden="true"><path d="M5 12.5l4.5 4.5L19 7"/></svg>';
}

/** Swaps a button label to `text` with a drawn check, then back to the original label after `ms`. Returns a cancel function. */
export function morphLabel(el, text, ms = 1200) {
  if (!el) return () => {};
  const original = el.dataset?.miLabel ?? el.textContent;
  const calmNow = calm();
  start(el, ms, () => {
    if (el.dataset) el.dataset.miLabel = original;
    el.classList.add('mi-morph');
    el.innerHTML = `${drawCheck()}<span>${esc(text)}</span>`;
    if (calmNow) el.classList.add('mi-still');
  }, () => {
    el.classList.remove('mi-morph', 'mi-still');
    el.textContent = original;
    if (el.dataset) delete el.dataset.miLabel;
  });
  return () => end(el);
}

/** Markup for a ring loader: kind 'dash' (arc that breathes) or 'dot' (eight dots that fade in turn). */
export function ringHTML(kind = 'dash') {
  if (kind === 'dot') {
    const dots = Array.from({ length: 8 }, (_, i) => {
      const a = (i / 8) * Math.PI * 2;
      return `<circle cx="${(12 + Math.sin(a) * 8).toFixed(2)}" cy="${(12 - Math.cos(a) * 8).toFixed(2)}" r="1.6" style="--i:${i}"/>`;
    }).join('');
    return `<svg class="mi-ring mi-dots" viewBox="0 0 24 24" aria-hidden="true">${dots}</svg>`;
  }
  return '<svg class="mi-ring" viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="9" pathLength="100"/></svg>';
}

/** Puts a ring in front of a button's label while work runs. Returns stop(), which removes it (safe to call twice). */
export function busyRing(btn) {
  if (!btn) return () => {};
  const doc = btn.ownerDocument || document;
  const holder = doc.createElement('span');
  holder.className = 'mi-busy';
  holder.setAttribute('aria-hidden', 'true');
  holder.innerHTML = ringHTML('dash');
  btn.prepend(holder);
  let done = false;
  return () => { if (!done) { done = true; holder.remove(); } };
}

/** One bell swing (call it when notifications are switched on). Works on the bell icon element. */
export function ring(bell) {
  if (!bell || calm()) return;
  start(bell, 700, () => replay(bell, 'mi-bell'), () => bell.classList.remove('mi-bell'));
}

/** Markup for the lock glyph. `locked` false lifts the shackle. */
export function lockHTML(locked = true) {
  return `<svg class="ic mi-lock" data-locked="${locked}" viewBox="0 0 24 24" aria-hidden="true"><path class="mi-shackle" d="M8 11V8a4 4 0 0 1 8 0v3"/><rect x="5" y="11" width="14" height="9" rx="2.5"/></svg>`;
}

/** Opens or closes a lock glyph made by lockHTML (the CSS transition does the motion). */
export function setLock(svg, locked) {
  svg?.setAttribute('data-locked', String(Boolean(locked)));
}

/** Markup for the moon / sun glyph. `dark` shows the moon. */
export function moonSunHTML(dark = true) {
  return `<svg class="ic mi-ms" data-mode="${dark ? 'moon' : 'sun'}" viewBox="0 0 24 24" aria-hidden="true"><path class="mi-moon" d="M19 14.5A7.5 7.5 0 0 1 9.5 5a7.5 7.5 0 1 0 9.5 9.5z"/><g class="mi-sun"><circle cx="12" cy="12" r="4"/><path d="M12 3v2M12 19v2M3 12h2M19 12h2M5.6 5.6L7 7M17 17l1.4 1.4M5.6 18.4L7 17M17 7l1.4-1.4"/></g></svg>`;
}

/** Morphs a moonSunHTML glyph to the moon (dark) or the sun (light). */
export function setMoonSun(svg, dark) {
  svg?.setAttribute('data-mode', dark ? 'moon' : 'sun');
}

/** Markup for the download glyph: an arrow that drops into a tray, then a check. */
export function downloadHTML() {
  return '<svg class="ic mi-dl" viewBox="0 0 24 24" aria-hidden="true"><path class="mi-arrow" d="M12 4v10M8 10.5l4 4 4-4"/><path class="mi-tray" d="M5 16v3h14v-3"/><path class="mi-tick" d="M8 12.5l3 3 5-6"/></svg>';
}

/** Plays the arrow-into-tray animation on a downloadHTML glyph, ending on the check for a moment. */
export function playDownload(svg) {
  if (!svg) return;
  if (calm()) { start(svg, 900, () => svg.classList.add('mi-done'), () => svg.classList.remove('mi-done')); return; }
  start(svg, 1300, () => replay(svg, 'mi-play'), () => svg.classList.remove('mi-play'));
}

/** Refresh arrow: one spin that overshoots and settles. */
export function spinOnce(el) {
  if (!el || calm()) return;
  start(el, 620, () => replay(el, 'mi-spin'), () => el.classList.remove('mi-spin'));
}

/** Slides the pill of a segmented control (.seg with aria-pressed buttons) under the pressed button. */
export function syncPill(group) {
  const on = group?.querySelector?.('[aria-pressed="true"]');
  if (!on || !on.offsetWidth) return;
  group.classList.add('mi-pill');
  group.style.setProperty('--mi-x', `${on.offsetLeft}px`);
  group.style.setProperty('--mi-y', `${on.offsetTop}px`);
  group.style.setProperty('--mi-w', `${on.offsetWidth}px`);
  group.style.setProperty('--mi-h', `${on.offsetHeight}px`);
}

/** Places every sliding pill inside `root`. Cheap: run after a screen or panel draws, and from press(). */
export function syncPills(root = globalThis.document) {
  root?.querySelectorAll?.('.seg')?.forEach(syncPill);
}

/** Submit button state: 'busy' shows a ring, 'done' a drawn check, 'idle' restores `label`. */
export function submitState(btn, state, label = '') {
  if (!btn) return;
  const text = state === 'busy' ? 'Please wait…' : label;
  btn.innerHTML = state === 'busy' ? `<span class="mi-busy" aria-hidden="true">${ringHTML('dash')}</span>${esc(text)}`
    : state === 'done' ? `${drawCheck()}<span>${esc(text)}</span>` : esc(text);
}

/** Keeps every segmented control's pill in place as screens and sheets draw. Wired once by start.js. Returns a disposer. */
export function wirePills(doc = document, view = globalThis) {
  if (typeof view.MutationObserver !== 'function') return () => {};
  let frame = 0;
  const run = () => { frame = 0; syncPills(doc); };
  const schedule = () => { if (!frame) frame = view.requestAnimationFrame(run); };
  const watch = new view.MutationObserver(schedule);
  watch.observe(doc.body, { childList: true, subtree: true });
  view.addEventListener('resize', schedule);
  schedule();
  return () => {
    watch.disconnect();
    view.removeEventListener('resize', schedule);
    if (frame) view.cancelAnimationFrame(frame);
    frame = 0;
  };
}
