// The guided tour on screen: dim layer with a rounded spotlight, callout card, progress bar, Skip and Back,
// the SAMPLE card, the offer and the lesson list. The steps and rules live in core/tour.js.
// Used by start.js (Android Back, sign-out, boot), screens/firstrun.js (the offer) and screens/settings.js (entry rows).
// It never reads or writes the library store and never uses the network: the sample card lives only in the page.

import { LESSONS, SAMPLE_ID, TOUR_KEY, createProgress, createSample, createTour, holeFor, placeCallout, routeClick } from '../core/tour.js';
import { flags } from '../core/flags.js';
import { buzz } from '../platform/haptics.js';
import { $, esc, icon } from './dom.js';
import { btn, cardHTML } from './card.js';
import { closeAll, closePanel, openPanel, panelBy } from './panel.js';
import { snack } from './notice.js';
import { go, onRenderScreen, preferenceState, registerActions, ui } from './router.js';

export { TOUR_KEY };

let progress = createProgress(null);
let engine = null;
let root = null;
let sample = null;
let sampleLesson = '';
let origin = 'library';
let leaving = false;
let praiseTimer = 0;
let locateTimer = 0;
let layoutFrame = 0;
let showToken = 0;
let drag = null;
let wired = false;

/** Gives the tour the phone's storage. Called once at start-up; without it the tour still works and forgets. */
export function configureTour({ storage = null } = {}) {
  progress = createProgress(storage);
}

/** True while the tour is on screen. */
export function tourActive() {
  return Boolean(engine?.active);
}

/** Sign-out: the tour closes without touching the screen behind it and its saved progress is removed (N10). */
export async function clearTourData() {
  endTour({ restore: false });
  await progress.clear();
}

/** Reads a target safely: it must exist, be shown, and have a size. Returns the element or null. */
function findTarget(step) {
  if (!step?.target) return null;
  let el = null;
  try { el = document.querySelector(step.target); } catch { el = null; }
  if (!el || el.closest('[hidden]')) return null;
  const r = el.getBoundingClientRect();
  return r.width > 0 && r.height > 0 ? el : null;
}

/** The safe-area insets in pixels, read through a probe because they are CSS variables with env(). */
function safeInsets() {
  const probe = $('.tour-probe', root);
  const cs = probe && getComputedStyle(probe);
  const px = (v) => Number.parseFloat(v) || 0;
  return cs ? { t: px(cs.paddingTop), r: px(cs.paddingRight), b: px(cs.paddingBottom), l: px(cs.paddingLeft) } : { t: 0, r: 0, b: 0, l: 0 };
}

/** Draws the sample card above the real list. It is rebuilt from the sample object, never from saved data. */
function mountSample() {
  if (!sample) return null;
  const list = $('#list');
  if (!list || ui.screen !== 'library') return null;
  let wrap = $('[data-tour-wrap]');
  if (!wrap) {
    wrap = document.createElement('div');
    wrap.className = 'list tour-sample-wrap';
    wrap.dataset.tourWrap = '1';
    list.before(wrap);
  }
  wrap.classList.toggle('tour-gone', sample.gone());
  wrap.innerHTML = `<p class="tour-note">Sample card for the tour. Nothing here is saved.</p>${cardHTML(sample.entry()).replace('<article ', '<article data-tour-sample ')}`;
  return wrap;
}

/** Removes the sample card from the page. */
function unmountSample() {
  document.querySelectorAll('[data-tour-wrap]').forEach((n) => n.remove());
}

/**
 * Glides the spotlight from where it was drawn to its new box with transform only (translate + scale),
 * so no layout runs per frame. The new box is already in place; the animation plays from the old one.
 */
function slideHole(hole, wasPlaced, box) {
  const prev = hole.dataset.at ? JSON.parse(hole.dataset.at) : null;
  hole.dataset.at = JSON.stringify({ left: box.left, top: box.top, width: box.width, height: box.height });
  hole.getAnimations().forEach((a) => a.cancel());
  if (!wasPlaced || !prev || !hole.animate || matchMedia('(prefers-reduced-motion: reduce)').matches) return;
  if (!box.width || !box.height) return;
  const dx = prev.left - box.left;
  const dy = prev.top - box.top;
  const sx = prev.width / box.width;
  const sy = prev.height / box.height;
  if (Math.abs(dx) < 0.5 && Math.abs(dy) < 0.5 && Math.abs(sx - 1) < 0.002 && Math.abs(sy - 1) < 0.002) return;
  hole.animate([{ transform: `translate(${dx}px, ${dy}px) scale(${sx}, ${sy})` }, { transform: 'none' }], { duration: 220, easing: 'cubic-bezier(.23, 1, .32, 1)' });
}

/** Moves the spotlight, the blockers and the callout to the current target. Runs again on scroll, resize and redraw. */
function layout() {
  if (!root || !engine?.active) return;
  const step = engine.step();
  const target = engine.finished ? null : findTarget(step);
  const vp = { w: document.documentElement.clientWidth || innerWidth, h: innerHeight };
  const hole = $('.tour-hole', root);
  const dim = $('.tour-dim', root);
  const catcher = $('.tour-catch', root);
  const card = $('.tour-card', root);
  const rect = target ? target.getBoundingClientRect() : null;
  const box = rect ? holeFor(rect, vp) : null;
  hole.hidden = !box;
  if (!box) delete hole.dataset.placed;
  dim.hidden = Boolean(box);
  const blocks = root.querySelectorAll('.tour-block');
  blocks.forEach((b) => { b.hidden = !box; });
  if (box) {
    const radius = (Number.parseFloat(getComputedStyle(target).borderTopLeftRadius) || 0) + 6;
    const wasPlaced = Boolean(hole.dataset.placed);
    Object.assign(hole.style, { left: `${box.left}px`, top: `${box.top}px`, width: `${box.width}px`, height: `${box.height}px`, borderRadius: `${Math.min(radius, box.height / 2)}px` });
    hole.dataset.placed = '1';
    slideHole(hole, wasPlaced, box);
    const [t, b, l, r] = blocks;
    Object.assign(t.style, { left: '0px', top: '0px', width: `${vp.w}px`, height: `${box.top}px` });
    Object.assign(b.style, { left: '0px', top: `${box.top + box.height}px`, width: `${vp.w}px`, height: `${Math.max(0, vp.h - box.top - box.height)}px` });
    Object.assign(l.style, { left: '0px', top: `${box.top}px`, width: `${box.left}px`, height: `${box.height}px` });
    Object.assign(r.style, { left: `${box.left + box.width}px`, top: `${box.top}px`, width: `${Math.max(0, vp.w - box.left - box.width)}px`, height: `${box.height}px` });
  }
  const swipe = Boolean(box) && step?.action === 'swipe' && !engine.finished;
  catcher.hidden = !swipe;
  if (swipe) Object.assign(catcher.style, { left: `${box.left}px`, top: `${box.top}px`, width: `${box.width}px`, height: `${box.height}px` });
  const at = placeCallout({ rect: box, vp, safe: safeInsets(), card: { w: card.offsetWidth || 320, h: card.offsetHeight || 200 } });
  Object.assign(card.style, { left: `${at.left}px`, top: `${at.top}px` });
  card.dataset.side = at.side;
}

/** Asks for one layout pass on the next frame, so scroll and resize never pile up work. */
function scheduleLayout() {
  if (layoutFrame || !engine?.active) return;
  layoutFrame = requestAnimationFrame(() => { layoutFrame = 0; layout(); });
}

/** The words for the current step; a missing target says so instead of pretending. */
function cardText(step) {
  const lost = engine.fallback;
  const hint = lost ? 'That control is not on screen right now, so just read on.'
    : step.action === 'tap' ? 'Tap the highlighted button to continue.'
      : step.action === 'swipe' ? (step.expect.dir === 'right' ? 'Drag the card to the right →' : '← Drag the card to the left') : '';
  return { hint, lost };
}

/** Fills the callout for the current step (or the final card, or the Leave question). */
function paintCard(praise = '') {
  const card = $('.tour-card', root);
  const bar = $('.tour-bar', root);
  const { n, total } = engine.progress();
  bar.setAttribute('aria-valuenow', String(n));
  bar.setAttribute('aria-valuemax', String(total));
  bar.setAttribute('aria-valuetext', engine.finished ? 'Tour finished' : `Step ${n} of ${total}`);
  $('i', bar).style.transform = `scaleX(${Math.round(((engine.finished ? total : n - 1) / total) * 100) / 100})`;
  const praiseEl = $('.tour-praise', card);
  clearTimeout(praiseTimer);
  praiseEl.hidden = !praise;
  $('span', praiseEl).textContent = praise;
  if (praise) praiseTimer = setTimeout(() => { praiseEl.hidden = true; }, 2600);
  const nav = $('.tour-nav', card);
  if (leaving) {
    $('.tour-eyebrow', card).textContent = '';
    $('h2', card).textContent = 'Leave the tour?';
    $('.tour-body', card).textContent = 'You can pick it up again in Settings, App tour.';
    $('.tour-hint', card).textContent = '';
    nav.innerHTML = '<button type="button" class="part" data-tour="keep">Keep going</button><button type="button" class="part" data-tour="leave">Leave</button>';
    return;
  }
  if (engine.finished) {
    const next = engine.nextLesson();
    $('.tour-eyebrow', card).textContent = '';
    $('h2', card).textContent = 'You’re set';
    $('.tour-body', card).textContent = `Try this next: add your first series, then tap +1 after each chapter you read.${next ? ` Another lesson waits in Settings, App tour: ${next.title}.` : ''}`;
    $('.tour-hint', card).textContent = '';
    nav.innerHTML = '<button type="button" class="solid" data-tour="close">Finish</button>';
    return;
  }
  const step = engine.step();
  const { hint } = cardText(step);
  $('.tour-eyebrow', card).textContent = `${engine.lesson().title} · ${n} of ${total}`;
  $('h2', card).textContent = step.title;
  $('.tour-body', card).textContent = step.body;
  $('.tour-hint', card).textContent = hint;
  const needNext = engine.canNext();
  nav.innerHTML = `${engine.hasPrev() ? '<button type="button" class="part" data-tour="back">Back</button>' : ''}${needNext ? '<button type="button" class="solid" data-tour="next">Next</button>' : ''}`;
  card.classList.toggle('lone', !engine.hasPrev() && !needNext);
}

/** Says the step out loud for screen readers, once. */
function announce(praise) {
  const live = $('#tourSay', root);
  if (!live) return;
  if (engine.finished) { live.textContent = 'You’re set. Tour finished.'; return; }
  const step = engine.step();
  const { n, total } = engine.progress();
  live.textContent = `${praise ? `${praise} ` : ''}Step ${n} of ${total}. ${step.title}. ${step.body}`;
}

/**
 * Shows the current step: opens its screen, puts the sample card there when asked, finds the real control
 * (a few short tries while the screen draws) and falls back to a centred card when it is not there.
 */
function show(praise = '') {
  if (!engine?.active) return;
  const token = ++showToken;
  clearTimeout(locateTimer);
  leaving = false;
  const step = engine.finished ? null : engine.step();
  if (step) {
    if (step.sample) {
      // Each lesson starts with a fresh sample.
      if (!sample) sample = createSample(Date.now());
      if (sampleLesson !== engine.lesson().id) { sampleLesson = engine.lesson().id; sample.reset(); }
    } else unmountSample();
    if (step.screen && ui.screen !== step.screen) go(step.screen);
  } else unmountSample();
  paintCard(praise);
  announce(praise);
  let tries = 0;
  /** Looks for the control, then lays out; retries while the new screen is still being drawn. */
  const locate = () => {
    if (token !== showToken || !engine?.active) return;
    if (step?.sample) mountSample();
    const el = findTarget(step);
    if (el) {
      engine.setFallback(false);
      try { el.scrollIntoView({ block: 'center', behavior: 'auto' }); } catch { /* old webview */ }
    } else if (step?.target && tries < 12) {
      tries += 1;
      locateTimer = setTimeout(locate, 60);
      layout();
      return;
    } else if (step?.target) {
      engine.setFallback(true);
      paintCard(praise);
    }
    layout();
    $('h2', root)?.focus({ preventScroll: true });
  };
  locate();
}

/** Closes the tour. `restore` brings back the screen the tour started from. */
export function endTour({ restore = true } = {}) {
  clearTimeout(praiseTimer);
  clearTimeout(locateTimer);
  showToken += 1;
  if (layoutFrame) { cancelAnimationFrame(layoutFrame); layoutFrame = 0; }
  const was = engine?.active;
  if (was) engine.skip();
  unmountSample();
  sample = null;
  if (root) {
    removeEventListener('click', onClick, true);
    removeEventListener('keydown', onKey, true);
    removeEventListener('resize', scheduleLayout);
    removeEventListener('orientationchange', scheduleLayout);
    removeEventListener('scroll', scheduleLayout, true);
    root.remove();
    root = null;
  }
  leaving = false;
  drag = null;
  engine = null;
  if (was && restore && ui.screen !== origin) go(origin);
  if (was) $('#screen')?.focus?.({ preventScroll: true });
}

/** Success feedback for a finished step: a tick on the haptic motor, honouring the vibration setting. */
function tick() {
  try { buzz(preferenceState().settings.vibration); } catch { /* haptics are optional */ }
}

/** The user did what the step wanted. */
function done(kind, key) {
  const res = engine.perform(kind, key);
  if (!res.advanced) return false;
  tick();
  show(res.praise);
  return true;
}

/** A tap inside the SAMPLE card: it changes the sample only and never reaches the store or the real action. */
function sampleTap(act, el) {
  const step = engine.step();
  // Decide whether this was the step's target BEFORE the sample card is redrawn: the redraw replaces the tapped node.
  const onTarget = step?.target && (() => { try { const t = document.querySelector(step.target); return Boolean(t && (t === el || t.contains(el) || el.contains(t))); } catch { return false; } })();
  const note = sample.apply(act);
  if (note) mountSample();
  if (step?.action === 'tap' && onTarget && step.expect.act === act) {
    done('tap', act);
    if (note) { const live = $('#tourSay', root); if (live) live.textContent = note; }
  } else scheduleLayout();
}

/** Every click while the tour is on goes through here first, so nothing real can happen by accident. */
function onClick(e) {
  if (!root || !engine?.active) return;
  const el = e.target?.closest ? e.target : null;
  const inTour = Boolean(el?.closest('.tour'));
  const actEl = el?.closest('[data-act]');
  const act = actEl?.dataset.act || '';
  const step = engine.finished ? null : engine.step();
  const inSample = Boolean(el?.closest('[data-tour-sample], [data-tour-wrap]'));
  let onTarget = false;
  if (step?.target && actEl) {
    try { const t = document.querySelector(step.target); onTarget = Boolean(t && (t === actEl || t.contains(actEl) || actEl.contains(t))); } catch { onTarget = false; }
  }
  const route = routeClick({ step, act, inSample, inTour, onTarget });
  if (route === 'tour') {
    const key = el.closest('[data-tour]')?.dataset.tour;
    if (key) { e.preventDefault(); e.stopImmediatePropagation(); tourButton(key); }
    return;
  }
  if (route === 'sample') { e.preventDefault(); e.stopImmediatePropagation(); if (actEl) sampleTap(act, actEl); return; }
  if (route === 'advance') {
    if (!step.passThrough) { e.preventDefault(); e.stopImmediatePropagation(); }
    done('tap', act);
    return;
  }
  e.preventDefault();
  e.stopImmediatePropagation();
}

/** Back, Next, Skip, Leave, Keep going and Finish. */
function tourButton(key) {
  if (key === 'skip') { endTour(); return; }
  if (key === 'close') { engine.close(); endTour(); return; }
  if (key === 'leave') { endTour(); return; }
  if (key === 'keep') { leaving = false; show(); return; }
  if (key === 'next') { if (engine.next()) show(); return; }
  if (key === 'back') { if (engine.back()) show(); }
}

/** Escape asks to leave; arrow keys stand in for the swipe so keyboard and switch users can finish the step. */
function onKey(e) {
  if (!root || !engine?.active) return;
  const inTour = e.target?.closest?.('.tour');
  const step = engine.finished ? null : engine.step();
  if (e.key === 'Escape') { e.preventDefault(); e.stopImmediatePropagation(); requestLeave(); return; }
  if (['ArrowLeft', 'ArrowRight', 'z', 'Z'].includes(e.key) && !inTour && !(e.target?.matches?.('input, textarea'))) {
    e.stopImmediatePropagation();
    if (step?.action === 'swipe') {
      e.preventDefault();
      done('swipe', e.key === 'ArrowRight' ? 'right' : (e.key === 'ArrowLeft' ? 'left' : ''));
    }
  }
}

/** Android Back and Escape: leave straight away at the very start, otherwise ask first. */
export function requestLeave() {
  if (!engine?.active) return false;
  if (leaving) { leaving = false; show(); return true; }
  if (engine.isMidLesson()) { leaving = true; paintCard(); announceLeave(); layout(); $('h2', root)?.focus({ preventScroll: true }); return true; }
  endTour();
  return true;
}

/** Reads the question out. */
function announceLeave() {
  const live = $('#tourSay', root);
  if (live) live.textContent = 'Leave the tour? Keep going or Leave.';
}

/** Reads a horizontal drag on the highlighted card as the swipe. Pointer events reach only the catcher, not the real card. */
function wireCatcher(catcher) {
  catcher.addEventListener('pointerdown', (e) => { drag = { x: e.clientX, y: e.clientY }; catcher.setPointerCapture?.(e.pointerId); });
  catcher.addEventListener('pointerup', (e) => {
    const d = drag; drag = null;
    if (!d || !engine?.active) return;
    const dx = e.clientX - d.x;
    const dy = e.clientY - d.y;
    if (Math.abs(dx) >= 56 && Math.abs(dx) > Math.abs(dy) * 1.2) done('swipe', dx > 0 ? 'right' : 'left');
  });
  catcher.addEventListener('pointercancel', () => { drag = null; });
}

/** Builds the tour layer once per run. */
function buildRoot() {
  const el = document.createElement('div');
  el.className = 'tour';
  el.id = 'tour';
  el.innerHTML = `<div class="tour-probe" aria-hidden="true"></div>
    <div class="tour-dim" hidden></div><div class="tour-hole" hidden></div>
    <i class="tour-block" hidden></i><i class="tour-block" hidden></i><i class="tour-block" hidden></i><i class="tour-block" hidden></i>
    <div class="tour-catch" hidden></div>
    <div class="tour-top"><div class="tour-bar" role="progressbar" aria-label="Tour progress" aria-valuemin="0"><i></i></div></div>
    <section class="tour-card" role="dialog" aria-labelledby="tourTitle">
      <div class="tour-praise" role="presentation" hidden>${icon('check', true)}<span></span></div>
      <div class="tour-head"><p class="tour-eyebrow"></p><button type="button" class="tour-skip" data-tour="skip">Skip tour</button></div><h2 id="tourTitle" tabindex="-1"></h2><p class="tour-body"></p><p class="tour-hint"></p>
      <div class="tour-nav"></div>
    </section>
    <div class="sr" id="tourSay" role="status" aria-live="polite"></div>`;
  document.body.append(el);
  wireCatcher($('.tour-catch', el));
  return el;
}

/** Starts the tour: all lessons, or the listed lesson ids. Returns false when it cannot run. */
export async function startTour(ids) {
  if (tourActive()) return false;
  await progress.load();
  engine = createTour({ env: { adult: ui.adult === true, usageSharing: flags.usageSharing === true }, progress });
  if (!engine.start(ids)) { engine = null; return false; }
  origin = ui.screen === 'library' ? 'library' : ui.screen;
  leaving = false;
  sample = null;
  sampleLesson = '';
  root = buildRoot();
  addEventListener('click', onClick, true);
  addEventListener('keydown', onKey, true);
  addEventListener('resize', scheduleLayout);
  addEventListener('orientationchange', scheduleLayout);
  addEventListener('scroll', scheduleLayout, true);
  if (!wired) { wired = true; onRenderScreen(() => { if (engine?.active) { const s = engine.finished ? null : engine.step(); if (s?.sample) mountSample(); scheduleLayout(); } }); }
  if (ui.screen !== 'library') go('library');
  show();
  return true;
}

/** The lesson list: pick one lesson, or run them all. Done lessons carry a tick. */
export async function tourPanel(opener) {
  await progress.load();
  const rows = LESSONS.map((l) => `<button type="button" class="line" data-act="tourLesson" data-key="${esc(l.id)}"><span class="grow-text"><strong>${esc(l.title)}</strong><small>${esc(l.summary)}</small></span>${progress.isDone(l.id) ? `${icon('check')}<span class="sr">Done</span>` : icon('right')}</button>`).join('');
  openPanel({
    key: 'tour',
    title: 'App tour',
    opener,
    body: `<p class="text">Pick a lesson, or take them all. Nothing you do in the tour changes your library.</p><div class="surface tour-lessons">${rows}</div>`,
    foot: `<div class="pair">${btn('panelClose', 'Close')}${btn('tourAll', 'Start the full tour', true)}</div>`,
  });
}

/** Shows “Take a 2-minute tour?” once, after setup. Start and Not now are equal buttons. */
export async function offerTour() {
  await progress.load();
  if (progress.offered() || tourActive()) return false;
  try {
    openPanel({
      key: 'tourOffer',
      title: 'Take a 2-minute tour?',
      body: '<p class="text">A quick walk through the app, one button at a time. Nothing you do in it changes your library. You can replay it any time in Settings, App tour.</p>',
      foot: `<div class="pair choice-pair">${btn('tourStart', 'Start')}${btn('tourLater', 'Not now')}</div>`,
    });
  } catch { return false; } // the offer is optional; the app works without it
  await progress.markOffered();
  return true;
}

/** Registers the actions the offer, the lesson list and the Settings rows use. Safe to call once at start-up. */
export function registerTour() {
  registerActions({
    tourOpen(_d, opener) { tourPanel(opener); },
    tourStart() { closeAll(() => startTour()); },
    tourAll() { closeAll(() => startTour()); },
    tourLesson(d) { closeAll(() => startTour([d.key])); },
    tourLater() { closePanel(panelBy('tourOffer'), { force: true }); },
    async tourReset() {
      await progress.reset();
      snack({ key: 'tour', text: 'Tips will show again', seconds: 3 });
    },
  });
}
