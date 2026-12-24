// The one panel component: partial/full sizing, critically damped spring, drag, focus, and Back history.
// Used by Updates, Settings, Add, Edit, Set, Filter, Private, Trash, Account and every confirmation.

import { $, calm, esc, icon } from './dom.js';
import { closeMenu, getMenuOwner, setMenuHook } from './menu.js';
import { getKeyboardHeight, getVisualHeight } from '../platform/keyboard.js';

const stack = [];
let panelNo = 0;
let hist = 0;
let base = Date.now();
const SPRING = 250;
const FRICTION = 31.6;
const FADE_MS = 150;

let hooks = {
  isSearching: () => false,
  endSearch: () => {},
  showScreen: () => {},
  getScreen: () => 'library',
  getPressed: () => null,
  checkDirtyClose: null,
  updateKb: () => {},
  onPageLock: null,
};

/** Connects panel navigation, search and dirty-form hooks from router/start. */
export function setPanelHooks(nextHooks) {
  hooks = { ...hooks, ...nextHooks };
  setMenuHook(syncHistory);
}

/** Returns the top-most open panel, if any. */
export function topPanel() {
  return stack[stack.length - 1];
}

/** Finds an open panel by its key. */
export function panelBy(key) {
  return stack.find((p) => p.key === key);
}

let lastLiveText = '';
let lastLiveAt = 0;

/** Reads a non-repeated polite status message out to screen readers within the active layer. */
export function say(text) {
  const msg = String(text ?? '');
  const now = Date.now();
  if (msg && msg === lastLiveText && now - lastLiveAt < 500) return;
  if (msg) { lastLiveText = msg; lastLiveAt = now; }
  const p = topPanel();
  const target = p ? $('.psay', p.el) : (hooks.isSearching() ? ($('#searchSay') || $('#live')) : $('#live'));
  if (target) target.textContent = msg;
}

/** Keeps the background page still while a panel or search is open. */
export function lockPage() {
  const locked = stack.length > 0 || hooks.isSearching();
  document.documentElement.classList.toggle('locked', locked);
  if (locked) hooks.onPageLock?.();
}

/** Returns all open panels (read-only snapshot for keyboard resizing). */
export function openPanels() {
  return [...stack];
}

/** Returns current history base and depth counters. */
export function getHistoryState() {
  return { base, hist };
}

/** Updates history base and depth counters when navigating screens. */
export function setHistoryState(nextBase, nextHist) {
  base = nextBase;
  hist = nextHist;
}

/** Opens a panel with content, focus, sizing, detent and dismissal options. */
export function openPanel(o) {
  document.querySelectorAll('dialog.closing').forEach((old) => finishPanel(old.panel));
  closeMenu();
  const p = Object.assign({ stage: 'partial', h: 0, v: 0, raf: 0, moving: false, id: ++panelNo }, o);
  const active = document.activeElement;
  p.opener = o.opener || (active && active !== document.body ? active : hooks.getPressed());
  p.openerKey = p.opener?.dataset ? { act: p.opener.dataset.act, id: p.opener.dataset.id } : {};
  p.settledStage = 'partial';
  const prev = topPanel();
  if (prev?.el) {
    if (prev.drag) cancelDrag(prev);
    prev.el.inert = true;
  }
  const el = p.el = document.createElement('dialog');
  el.className = ['panel', o.instant ? '' : 'faded', o.panelClass].filter(Boolean).join(' ');
  if (o.key) el.dataset.panel = o.key;
  el.setAttribute('aria-modal', 'true');
  el.setAttribute('aria-labelledby', 'pt' + p.id);
  el.innerHTML = `<div class="scrim"></div><section class="box"><div class="skin"></div>
    ${o.expand ? '<button type="button" class="handle" aria-expanded="false" aria-label="Make larger"><i></i></button>' : '<div class="handle" aria-hidden="true"><i></i></div>'}
    <header class="phead"><h2 id="pt${p.id}" tabindex="-1">${esc(o.title)}</h2><button type="button" class="part icon-only" data-act="panelClose" aria-label="Close">${icon('close')}</button></header>
    <div class="pclip"><div class="pbody"><div class="pcontent">${o.body}</div></div></div>
    ${o.expand || o.foot ? `<div class="pactions">
      ${o.expand ? `<div class="pexpand shrink"><div><button type="button" class="part" data-act="panelExpand">${icon('up', true)}<span>${esc(o.expand)}</span></button></div></div>` : ''}
      ${o.foot ? `<div class="pfoot${o.footGrow ? ' grow' : ''}"${o.footGrow ? ' hidden' : ''}><div>${o.foot}</div></div>` : ''}
    </div>` : ''}
    <div class="sr psay" role="status" aria-live="polite"></div></section>`;
  document.body.append(el);
  p.box = $('.box', el);
  p.body = $('.pbody', el);
  p.scrim = $('.scrim', el);
  p.content = $('.pcontent', el);
  el.panel = p;
  el.showModal();
  stack.push(p);
  lockPage();
  fit(p);
  if (o.full && o.expand) {
    settle(p, 'full', 0, o.instant);
  } else if (!o.instant && !calm()) {
    startMoving(p, false);
    place(p, Math.max(0, p.partial - 36));
    settle(p, 'partial');
  }
  if (!o.instant) {
    el.offsetWidth;
    el.classList.remove('faded');
  }
  if (Number.isFinite(o.scroll) && o.scroll > 0 && p.body) p.body.scrollTop = o.scroll;
  const first = o.first && $(o.first, el);
  (first || $('h2', el)).focus({ preventScroll: true });
  if (first && first.select) first.select();
  if (o.animateRestore && !calm() && typeof p.box?.animate === 'function') {
    p.restoreAnim = p.box.animate(
      [{ opacity: 0, transform: 'translate3d(-18px, 0, 0)' }, { opacity: 1, transform: 'translate3d(0, 0, 0)' }],
      { duration: 180, easing: 'cubic-bezier(.23, 1, .32, 1)' },
    );
  }
  hooks.updateKb();
  syncHistory();
  wirePanel(p);
  return p;
}

/** Connects drag, keys, scrim click and content resize changes of one panel. */
function wirePanel(p) {
  const { el, body } = p;
  p.scrim.addEventListener('click', () => closePanel(p));
  const handle = p.expand ? $('.handle', el) : null;
  handle?.addEventListener('click', () => {
    if (p.dragEnded != null && performance.now() - p.dragEnded < 350) return;
    settle(p, p.stage === 'full' ? 'partial' : 'full');
    syncHistory();
  });
  el.addEventListener('keydown', (e) => {
    if (e.key !== 'Escape') return;
    e.preventDefault();
    if (getMenuOwner()) closeMenu(true);
    else closePanel(p);
  });
  el.addEventListener('cancel', (e) => { e.preventDefault(); stepBack(); });
  el.addEventListener('close', () => { if (!p.closing) closePanel(p, { force: true }); });

  let from = null;
  [handle, $('.phead', el)].filter(Boolean).forEach((zone) => {
    zone.addEventListener('pointerdown', (e) => {
      if (e.isPrimary && e.button === 0) {
        from = { y: e.clientY, id: e.pointerId, on: false };
        if (p.raf) {
          try { zone.setPointerCapture(from.id); } catch { /* The pointer may already be gone. */ }
          beginDrag(p, e.clientY);
        }
      }
    });
    zone.addEventListener('pointermove', (e) => {
      if (!from || e.pointerId !== from.id) return;
      if (!from.on) {
        if (Math.abs(e.clientY - from.y) < 4) return;
        from.on = true;
        try { zone.setPointerCapture(from.id); } catch { /* ignore */ }
        beginDrag(p, e.clientY);
      }
      dragTo(p, e.clientY);
    });
    /** Ends pointer drag for handle/header zones. */
    const up = (e) => {
      if (!from || e.pointerId !== from.id) return;
      const moved = from.on;
      from = null;
      if (e.type === 'pointerup') endDrag(p, moved);
      else cancelDrag(p);
    };
    zone.addEventListener('pointerup', up);
    zone.addEventListener('pointercancel', up);
    zone.addEventListener('lostpointercapture', up);
  });

  let touch = null;
  body.addEventListener('touchstart', (e) => {
    if (e.touches.length !== 1) {
      if (touch?.mode === 'drag') cancelDrag(p);
      touch = null;
      return;
    }
    touch = { x: e.touches[0].clientX, y: e.touches[0].clientY, mode: '' };
  }, { passive: true });
  body.addEventListener('touchmove', (e) => {
    if (!touch || e.touches.length !== 1) {
      if (touch?.mode === 'drag') cancelDrag(p);
      touch = null;
      return;
    }
    const { clientX: x, clientY: y } = e.touches[0];
    const dx = x - touch.x;
    const dy = y - touch.y;
    if (!touch.mode) {
      if (Math.abs(dy) < 2 && Math.abs(dx) < 2) return;
      const atTop = body.scrollTop <= 0;
      const atEnd = body.scrollTop + body.clientHeight >= body.scrollHeight - 1;
      const pulls = dy > 0 ? atTop : p.expand && p.stage === 'partial' && atEnd;
      touch.mode = Math.abs(dy) > Math.abs(dx) && pulls ? 'drag' : 'scroll';
      if (touch.mode === 'drag') beginDrag(p, y);
    }
    if (touch.mode === 'drag') { e.preventDefault(); dragTo(p, y); }
  }, { passive: false });
  /** Ends touch drag inside scrollable panel body. */
  const lift = () => { if (touch?.mode === 'drag') endDrag(p, true); touch = null; };
  body.addEventListener('touchend', lift);
  body.addEventListener('touchcancel', () => { if (touch?.mode === 'drag') cancelDrag(p); touch = null; });

  if (typeof ResizeObserver === 'function') {
    p.watch = new ResizeObserver(() => { if (!p.moving && !p.raf && !p.drag && !p.closing) fit(p); });
    p.watch.observe(p.content);
  }
}

/** Works out the partial and full heights for the space above the keyboard. */
export function fit(p) {
  if (!p || p.closing) return;
  const view = Math.max(0, Math.min(innerHeight - getKeyboardHeight(), getVisualHeight()));
  const width = innerWidth;
  if (p.moving || p.raf || p.drag) {
    if (view === p.view && width === p.width) return;
    if (!cancelDrag(p)) settled(p);
    return;
  }
  p.view = view;
  p.width = width;
  p.el.classList.toggle('tight', view < 420);
  const scroll = p.body.scrollTop;
  if (p.stage === 'partial') {
    p.el.dataset.stage = 'partial';
    p.el.classList.add('measuring');
    p.box.style.height = 'auto';
    p.natural = p.box.offsetHeight;
    p.el.classList.remove('measuring');
  }
  sizePanel(p, view);
  if (p.stage === 'partial') p.body.scrollTop = scroll;
  const focused = document.activeElement;
  if (p.el.contains(focused) && (focused.matches('input') || focused.matches('textarea'))) {
    focused.scrollIntoView({ block: 'nearest' });
  }
}

/** Sets the real height and resting scrim after measuring the available viewport. */
function sizePanel(p, view) {
  const ratio = view >= 420 ? p.partialRatio ?? 1 : 1;
  p.partial = Math.max(0, Math.min(p.natural || view * 0.6, view - 16, view * ratio));
  p.full = p.expand ? view : p.partial;
  p.h = goal(p);
  p.box.style.height = `${p.h}px`;
  p.box.style.transform = '';
  p.scrim.style.opacity = 1;
}

/** Returns the target resting height for the panel's current stage. */
function goal(p) {
  return p.closing ? 0 : p.stage === 'full' ? p.full : p.partial;
}

/** Draws one frame at visible height h using only translation and opacity. */
export function place(p, h) {
  p.h = h;
  if (!p.moving) return;
  const visible = Math.max(0, Math.min(h, p.full + 24));
  const t = p.expand ? Math.min(1, Math.max(0, (h - p.partial) / Math.max(1, p.full - p.partial))) : 0;
  p.box.style.transform = `translateY(${p.motionHeight - visible}px)`;
  p.box.style.setProperty('--panel-floor', `${Math.max(0, p.motionHeight - Math.max(h, p.partial))}px`);
  p.box.style.setProperty('--panel-progress', t);
  p.scrim.style.opacity = Math.min(1, Math.max(0, h / Math.max(1, p.partial)));
  for (const [g, grows] of p.parts) g.style.opacity = grows ? t : 1 - t;
  for (const [node, gap] of p.offsets) node.style.translate = `0 ${gap * (t - 1)}px`;
}

/** Freezes a layout for the gesture. Measure space added before common form fields once. */
function startMoving(p, fullLayout) {
  if (p.moving && (!fullLayout || p.motionFull)) return;
  p.restoreAnim?.cancel?.();
  p.fadeAnim?.cancel?.();
  p.moving = true;
  p.motionFull = fullLayout;
  p.motionHeight = fullLayout ? p.full : p.partial;
  p.box.style.height = `${p.motionHeight}px`;
  p.box.style.setProperty('--p', fullLayout ? 1 : 0);
  p.box.style.setProperty('--panel-skin', p.settledStage === 'full' ? 1 : 0);
  p.parts = fullLayout ? detentParts(p) : [];
  p.offsets = new Map();
  for (const [g] of p.parts) {
    g.hidden = false;
  }
  p.el.dataset.stage = 'moving';
  p.el.classList.add('moving');
  p.el.classList.toggle('moving-full', fullLayout);
  for (const [g, grows] of p.parts) {
    if (!grows || !p.content?.contains(g)) continue;
    const gap = g.offsetHeight;
    for (let node = g.nextElementSibling; node; node = node.nextElementSibling) {
      p.offsets.set(node, (p.offsets.get(node) || 0) + gap);
    }
  }
  place(p, p.h);
}

/** Collects the sections shown at only one detent, including its footer. */
function detentParts(p) {
  return [...p.box.querySelectorAll('.grow, .shrink')].map((g) => [g, g.classList.contains('grow')]);
}

/** Cancels scheduled spring work before retargeting, finishing or removing a panel. */
function stopSpring(p) {
  cancelAnimationFrame(p.raf);
  clearTimeout(p.late);
  p.raf = 0;
}

/** Commits the target detent, releasing the motion layout and returning focus from hidden sections. */
function settled(p, fade = false) {
  stopSpring(p);
  if (p.closing === 'slide') { finishPanel(p); return; }
  const handle = $('.handle', p.el);
  const full = p.stage === 'full';
  for (const [g, grows] of detentParts(p)) {
    if (grows !== full && g.contains(document.activeElement)) handle?.focus({ preventScroll: true });
    g.hidden = grows !== full;
    g.inert = false;
    g.style.opacity = '';
  }
  for (const node of p.offsets?.keys() || []) node.style.translate = '';
  p.offsets = null;
  p.parts = null;
  p.moving = false;
  p.motionFull = false;
  p.el.classList.remove('moving', 'moving-full');
  p.el.dataset.stage = p.stage;
  p.box.style.setProperty('--p', full ? 1 : 0);
  p.box.style.removeProperty('--panel-progress');
  p.box.style.removeProperty('--panel-floor');
  p.box.style.removeProperty('--panel-skin');
  if (p.expand && handle) {
    handle.setAttribute('aria-expanded', String(full));
    handle.setAttribute('aria-label', full ? 'Make smaller' : 'Make larger');
  }
  fit(p);
  const changed = p.stage !== p.settledStage;
  p.settledStage = p.stage;
  if (fade && changed) p.fadeAnim = p.box.animate?.([{ opacity: 0.75 }, { opacity: 1 }], { duration: FADE_MS });
  if (changed) p.onDetent?.(p.stage);
}

/** Moves softly via critically damped spring to target stage ('partial' | 'full' | 'closed'). */
export function settle(p, stage, v = 0, instant = false) {
  if (!p || p.closing === 'fade') return;
  if (!p.closing) p.stage = stage;
  releaseDrag(p, true);
  stopSpring(p);
  p.fadeAnim?.cancel?.();
  if (instant || calm()) {
    settled(p, !instant);
    return;
  }
  startMoving(p, Boolean(p.expand && (stage === 'full' || p.settledStage === 'full')));
  for (const [g, grows] of p.parts) {
    g.inert = grows !== (stage === 'full') && !g.contains(document.activeElement);
  }
  let last = performance.now();
  p.v = v;
  /** Runs one spring integration step. */
  const step = (now) => {
    if (calm()) { settled(p, true); return; }
    const target = goal(p);
    let left = Math.min(0.05, Math.max(0.001, (now - last) / 1000));
    last = now;
    let h = p.h;
    while (left > 0) {
      const d = Math.min(0.004, left);
      p.v += (-SPRING * (h - target) - FRICTION * p.v) * d;
      h += p.v * d;
      left -= d;
    }
    if (Math.abs(h - target) < 0.6 && Math.abs(p.v) < 12) { settled(p); return; }
    place(p, h);
    p.raf = requestAnimationFrame(step);
  };
  p.raf = requestAnimationFrame(step);
  p.late = setTimeout(() => settled(p, calm()), 1400);
}

/** Begins dragging a panel at pointer Y coordinate. */
function beginDrag(p, y) {
  if (p.drag || p.closing) return;
  stopSpring(p);
  if (!calm()) {
    startMoving(p, Boolean(p.expand));
    for (const [g, grows] of p.parts) {
      g.inert = grows !== (p.settledStage === 'full') && !g.contains(document.activeElement);
    }
  } else if (p.moving) {
    settled(p);
  }
  p.drag = { y, h: p.h, last: y, at: performance.now(), v: 0 };
  p.el.classList.add('dragging');
}

/** Tracks drag distance and velocity, applying resistance above the top detent. */
function dragTo(p, y) {
  if (!p.drag) return;
  const d = p.drag;
  const now = performance.now();
  const dt = Math.max(1, now - d.at);
  d.v = 0.7 * (d.last - y) / dt + 0.3 * d.v;
  d.last = y;
  d.at = now;
  let h = d.h + d.y - y;
  if (h > p.full) h = p.full + (h - p.full) / (1 + (h - p.full) / 60) * 0.4;
  place(p, Math.max(0, h));
}

/** Clears the active pointer gesture and suppresses its synthetic handle click after movement. */
function releaseDrag(p, moved) {
  if (!p.drag) return;
  p.drag = null;
  if (moved) p.dragEnded = performance.now();
  p.el.classList.remove('dragging');
}

/** Returns a canceled pointer gesture to its last committed detent, with no fling. */
function cancelDrag(p) {
  if (!p.drag) return false;
  settle(p, p.settledStage, 0, true);
  return true;
}

/** Releases drag and snaps to nearest stop or flick direction. */
function endDrag(p, moved) {
  if (!p.drag) return;
  const v = performance.now() - p.drag.at > 90 ? 0 : p.drag.v;
  releaseDrag(p, moved);
  if (!moved) { settle(p, p.stage); return; }
  const stops = [['closed', 0], ['partial', p.partial]];
  if (p.expand) stops.push(['full', p.full]);
  let pick = stops.reduce((a, b) => (Math.abs(b[1] - p.h) < Math.abs(a[1] - p.h) ? b : a));
  if (v > 0.5) pick = stops.find((s) => s[1] > p.h + 1) || stops[stops.length - 1];
  if (v < -0.5) pick = [...stops].reverse().find((s) => s[1] < p.h - 1) || stops[0];
  if (pick[0] === 'closed') closePanel(p, { slide: true, v: v * 1000 });
  else { settle(p, pick[0], v * 1000); syncHistory(); }
}

/** Closes a panel and returns focus to its opener while fading or sliding away. */
export function closePanel(p, { force = false, slide = false, v = 0, drill = false, focusOnClose = true } = {}) {
  if (!p || p.closing) return true;
  if (!force && p.canClose && !p.canClose(p)) { settle(p, p.stage); return false; }
  const reducedMotion = calm();
  slide = slide && !reducedMotion;
  releaseDrag(p, true);
  stopSpring(p);
  while (topPanel() && topPanel() !== p && stack.includes(p)) closePanel(topPanel(), { force: true });
  closeMenu();
  if (stack.includes(p)) stack.splice(stack.indexOf(p), 1);
  if (topPanel()?.el) topPanel().el.inert = false;
  p.el.inert = true;
  p.closing = slide ? 'slide' : 'fade';
  p.box.style.bottom = getKeyboardHeight() + 'px';
  if (p.el.open) p.el.close();
  p.el.setAttribute('open', '');
  p.el.classList.add('closing');
  lockPage();
  if (focusOnClose) giveFocus(p);
  hooks.updateKb();
  p.onClose?.();
  p.restoreAnim?.cancel?.();
  p.restoreAnim = null;
  p.fadeAnim?.cancel?.();
  p.fadeAnim = null;
  if (drill && reducedMotion) { finishPanel(p); return true; }
  if (slide) { settle(p, 'closed', v); return true; }
  p.el.classList.add('faded');
  if (drill) {
    p.box.style.transition = 'transform .18s var(--ease), opacity var(--dur-normal) var(--ease-out)';
    p.box.style.transform = 'translate3d(-18px, 0, 0)';
    p.closeTimer = setTimeout(() => finishPanel(p), 200);
    return true;
  }
  if (!reducedMotion) {
    p.box.style.transition = 'transform .22s var(--ease), opacity var(--dur-normal) var(--ease-out)';
    const layout = p.moving ? p.motionHeight : p.h;
    p.box.style.transform = `translateY(${layout - p.h + 32}px)`;
  }
  p.closeTimer = setTimeout(() => finishPanel(p), reducedMotion ? FADE_MS : 230);
  return true;
}

/** Removes a finished panel element and disconnects its observer. */
function finishPanel(p) {
  stopSpring(p);
  clearTimeout(p.closeTimer);
  p.moving = false;
  p.parts = null;
  p.offsets = null;
  p.restoreAnim?.cancel?.();
  p.restoreAnim = null;
  p.fadeAnim?.cancel?.();
  p.watch?.disconnect();
  p.el.remove();
}

/** Returns focus to the button that opened the panel, or to its replacement copy after redraw. */
function giveFocus(p) {
  const { act, id } = p.openerKey;
  const copy = act && $(`#screen [data-act="${CSS.escape(act)}"]${id ? `[data-id="${CSS.escape(id)}"]` : ''}`);
  const target = p.opener?.isConnected ? p.opener : copy || (topPanel() ? $('h2', topPanel().el) : $('#screen h1'));
  target?.focus({ preventScroll: true });
}

/** Closes all open panels (confirming dirty forms if needed) and then runs `next`. */
export function closeAll(next, opts = {}) {
  if (hooks.checkDirtyClose && hooks.checkDirtyClose(next)) return;
  [...stack].reverse().forEach((p) => closePanel(p, { force: true, ...opts }));
  if (next) next();
}

/** Counts how many overlay steps Back can step through on the current screen. */
export function layers() {
  return (hooks.isSearching() ? 1 : 0) + (getMenuOwner() ? 1 : 0) + stack.reduce((n, p) => n + (p.stage === 'full' ? 2 : 1), 0);
}

/** Pushes missing history entries so browser Back steps cleanly through open layers. */
export function syncHistory() {
  if (globalThis.AppSystemBars) return;
  while (hist < layers()) {
    hist += 1;
    history.pushState({ screen: hooks.getScreen(), base, depth: hist }, '');
  }
}

/** Steps back one layer: menu -> full-to-partial -> closed -> search. */
export function stepBack() {
  const p = topPanel();
  if (getMenuOwner()) closeMenu(true);
  else if (p && p.stage === 'full' && !p.fullOnly) settle(p, 'partial');
  else if (p) closePanel(p);
  else if (hooks.isSearching()) hooks.endSearch();
}

/** Handles browser/Android popstate events across panels, search and screens. */
export function onPop(e) {
  const s = e.state || { screen: 'library', base, depth: 0 };
  if (s.base !== base) {
    [...stack].reverse().forEach((p) => closePanel(p, { force: true }));
    if (hooks.isSearching()) hooks.endSearch();
    base = s.base;
    hist = s.depth;
    hooks.showScreen(s.screen);
    return;
  }
  const back = s.depth < hist;
  hist = s.depth;
  if (!back) return;
  if (layers()) { stepBack(); syncHistory(); }
  else history.go(-(s.depth + 1));
}
