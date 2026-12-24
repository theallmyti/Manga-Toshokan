// Snackbar / message area with Undo, visible countdowns, hold-to-pause, post-close tap guard, and live announcements.
// Used by Library, Set, Edit, Trash, Search and Private screens.

import { UNDO_MS } from '../core/undo.js';
import { $, esc } from './dom.js';
import { repositionMenu } from './menu.js';

export const UNDO_SECONDS = Math.ceil(UNDO_MS / 1000);
export const CLOSE_GUARD_MS = 500;
/** At most this many notices stack; a new one pushes the oldest out. */
export const MAX_SNACKS = 2;
/** A sideways drag past this share of the notice's width (or a quick flick) removes it. */
const SWIPE_SHARE = 0.35;

const snacks = new Map();
let hooks = { onAskChange: null, onAnnounce: null };
let noticeResize;
/** Where the tray's own last scroll left the page, and when. */
let ownScroll = null;
/** How long after the tray's own scroll a scroll event may still belong to it. */
const OWN_SCROLL_MS = 500;

/** Registers callbacks from panel/search layers (e.g. showBest on search, live region announcement). */
export function setNoticeHooks(nextHooks) {
  hooks = { ...hooks, ...nextHooks };
}

let lastAnnounced = '';
let lastAnnouncedAt = 0;

/** Announces a non-repeated polite status message to screen readers. */
export function announce(text) {
  const msg = String(text ?? '');
  const now = Date.now();
  if (msg && msg === lastAnnounced && now - lastAnnouncedAt < 500) return;
  if (msg) { lastAnnounced = msg; lastAnnouncedAt = now; }
  if (hooks.onAnnounce) { hooks.onAnnounce(msg); return; }
  const openPanel = $('dialog.panel[open] .psay');
  const target = openPanel || $('#live');
  if (target) target.textContent = msg;
}

/** True when a snackbar with the given key is currently visible. */
export function hasSnack(key) {
  return snacks.has(key);
}

/** Returns the DOM element for a visible snackbar, if present. */
export function snackEl(key) {
  return snacks.get(key)?.el || null;
}

/**
 * True when the page stands where the tray's own scroll has just put it, so no person scrolled.
 * The status menu uses it to stay open. Any scroll to another place, or a later one, is the person's.
 */
export function isNoticeScroll() {
  return Boolean(ownScroll) && Date.now() - ownScroll.at < OWN_SCROLL_MS && Math.abs(window.scrollY - ownScroll.y) < 1;
}

/** Reserves the tray's visible height on the page so notices have their own space above the header. */
function trackTray(host) {
  if (noticeResize || typeof ResizeObserver !== 'function') return;
  let reserved = 0;
  noticeResize = new ResizeObserver(([entry]) => {
    const onPage = host.parentElement === document.body;
    const next = onPage ? Math.ceil(entry.contentRect.height) : 0;
    const delta = next - reserved;
    if (!delta) return;
    reserved = next;
    const root = document.documentElement;
    root.style.setProperty('--notice-space', `${next}px`);
    // Keep cards under the user's finger while the tray opens, grows or closes.
    if (onPage && !root.classList.contains('locked')) {
      window.scrollBy({ top: delta, behavior: 'instant' });
      // Read after scrolling: a shorter page can stop it early, and the scroll event arrives later.
      ownScroll = { y: window.scrollY, at: Date.now() };
    }
    // The page may not have been able to scroll the whole way, which moves the menu's button.
    repositionMenu();
  });
  noticeResize.observe(host);
}

/** Shields the area where a notice just closed for CLOSE_GUARD_MS so late taps cannot hit controls behind it. */
function guardClosedArea(el) {
  if (typeof document === 'undefined' || !el) return;
  const rect = el.getBoundingClientRect?.();
  if (!rect) return;
  const tray = el.parentElement?.getBoundingClientRect?.();
  const top = tray ? Math.max(tray.top, rect.top) : rect.top;
  const bottom = tray ? Math.min(tray.top + tray.height, rect.top + rect.height) : rect.top + rect.height;
  const height = bottom - top;
  if (rect.width <= 0 || height <= 0 || $('dialog.panel[open]:not(.closing)')) return;
  const host = el.closest?.('#search') || document.body;
  const guard = document.createElement('div');
  guard.className = 'snack-guard';
  guard.setAttribute('aria-hidden', 'true');
  guard.style.left = `${rect.left}px`;
  guard.style.top = `${top}px`;
  guard.style.width = `${rect.width}px`;
  guard.style.height = `${height}px`;
  /** Blocks pointer/touch/click events from reaching elements beneath the closed notice. */
  const swallow = (e) => {
    if (e.cancelable) e.preventDefault();
    e.stopPropagation();
  };
  ['pointerdown', 'pointerup', 'touchstart', 'touchend', 'mousedown', 'click'].forEach((ev) => {
    guard.addEventListener(ev, swallow, { passive: false });
  });
  host.append(guard);
  setTimeout(() => guard.remove(), CLOSE_GUARD_MS);
}

/** Shows a small message. `seconds` counts down visibly when `count` is set; 0 means it stays until answered. */
export function snack({ key, text, sub = '', buttons = [], seconds = UNDO_SECONDS, count = false, ask = false, onEnd }) {
  const host = $('#snacks');
  if (!host) return;
  trackTray(host);
  const same = snacks.get(key);
  if (same) clearInterval(same.timer);
  else while (snacks.size >= MAX_SNACKS) dropSnack(snacks.keys().next().value);

  /* A repeated message changes in place, so quick taps do not make it slide in again. */
  const el = same ? same.el : document.createElement('div');
  const hadFocus = el.contains(document.activeElement);
  el.className = 'snack float' + (ask ? ' ask' : '');
  const answers = buttons.map((b, i) => `<button type="button" class="${ask && !i ? 'solid' : 'part'}" data-i="${i}">${esc(b.label)}${count ? ` <span class="left" aria-hidden="true">${seconds}</span>` : ''}</button>`).join('');
  el.innerHTML = `<span class="grow-text">${esc(text)}${sub ? `<small>${esc(sub)}</small>` : ''}</span>` + (ask ? `<span class="acts">${answers}</span>` : answers);
  buttons.forEach((b, i) => $(`[data-i="${i}"]`, el)?.addEventListener('click', () => b.fn()));

  const item = { el, left: seconds, held: same ? same.held : false, onEnd, timer: 0 };
  el._itemRef = item;
  if (!same) {
    /** Marks the notice as held so auto-close waits until the finger lifts. */
    const hold = () => { if (el._itemRef) el._itemRef.held = true; };
    /** Clears the held mark when the finger/pointer leaves or lifts. */
    const release = () => { if (el._itemRef) el._itemRef.held = false; };
    ['pointerdown', 'touchstart'].forEach((ev) => el.addEventListener(ev, hold, { passive: true }));
    ['pointerup', 'pointercancel', 'lostpointercapture', 'touchend', 'touchcancel'].forEach((ev) => el.addEventListener(ev, release, { passive: true }));
    swipeAway(el, () => dropSnack(el._snackKey));
  }
  el._snackKey = key;

  if (seconds) {
    item.timer = setInterval(() => {
      const cur = el._itemRef || item;
      const hasModal = Boolean($('dialog.panel[open]'));
      if (document.hidden || hasModal || cur.held || (el.contains(document.activeElement) && document.activeElement.matches(':focus-visible'))) return;
      cur.left -= 1;
      const counter = $('.left', el);
      if (count && counter) counter.textContent = String(Math.max(0, cur.left));
      if (cur.left <= 0) dropSnack(key);
    }, 1000);
  }
  snacks.set(key, item);
  if (!same) host.append(el);
  if (!host.contains(document.activeElement)) host.scrollTop = host.scrollHeight;
  if (hadFocus) $('button', el)?.focus({ preventScroll: true });
  hooks.onAskChange?.();
  announce(sub ? `${text} ${sub}` : text);
}

/**
 * Lets the person slide a notice left or right to remove it, like phone notifications.
 * The notice follows the finger sideways and fades; past SWIPE_SHARE of its width, or after a quick flick,
 * it slides out and is removed (same as running out of time). Otherwise it springs back.
 * Vertical moves are left to the page (touch-action: pan-y), and a tap on a button still works.
 */
function swipeAway(el, remove) {
  let startX = 0, startY = 0, startT = 0, dx = 0, id = null, sideways = false;
  const reset = () => { id = null; sideways = false; dx = 0; };
  el.addEventListener('pointerdown', (e) => {
    if (e.button > 0) return;
    id = e.pointerId; startX = e.clientX; startY = e.clientY; startT = e.timeStamp; dx = 0; sideways = false;
  });
  el.addEventListener('pointermove', (e) => {
    if (e.pointerId !== id) return;
    const mx = e.clientX - startX, my = e.clientY - startY;
    if (!sideways) {
      if (Math.abs(my) > 10 && Math.abs(my) > Math.abs(mx)) { reset(); return; }
      if (Math.abs(mx) < 10) return;
      sideways = true;
      el.classList?.add('swiping');
      try { el.setPointerCapture(e.pointerId); } catch { /* capture is a nicety */ }
    }
    dx = mx;
    const width = el.offsetWidth || 1;
    if (el.style) el.style.transform = `translateX(${dx}px)`;
    if (el.style) el.style.opacity = String(Math.max(0.15, 1 - Math.abs(dx) / width));
  });
  const end = (e) => {
    if (e.pointerId !== id) return;
    const wasSideways = sideways;
    const width = el.offsetWidth || 1;
    const speed = Math.abs(dx) / Math.max(1, e.timeStamp - startT); // px per ms
    const gone = wasSideways && (Math.abs(dx) > width * SWIPE_SHARE || (speed > 0.6 && Math.abs(dx) > 30));
    const dir = dx < 0 ? -1 : 1;
    reset();
    el.classList?.remove('swiping');
    if (!wasSideways) return;
    // A drag is not a tap: stop the click that follows from pressing a button under the finger.
    const block = (c) => { c.stopPropagation(); c.preventDefault(); };
    el.addEventListener('click', block, { capture: true, once: true });
    setTimeout(() => el.removeEventListener('click', block, { capture: true }), 400); // never eat a later real tap
    if (gone) {
      el.classList?.add('leaving');
      if (el.style) el.style.transform = `translateX(${dir * (width + 24)}px)`;
      if (el.style) el.style.opacity = '0';
      const quick = typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;
      setTimeout(remove, quick ? 0 : 180);
    } else {
      if (el.style) el.style.transform = '';
      if (el.style) el.style.opacity = '';
    }
  };
  el.addEventListener('pointerup', end);
  el.addEventListener('pointercancel', (e) => {
    if (e.pointerId !== id) return;
    reset(); el.classList?.remove('swiping'); if (el.style) el.style.transform = ''; if (el.style) el.style.opacity = '';
  });
}

/** Removes a message by key and guards its old screen area for 500 ms. `cancelled` skips its expiration callback. */
export function dropSnack(key, cancelled = false) {
  const item = snacks.get(key);
  if (!item) return;
  clearInterval(item.timer);
  snacks.delete(key);
  guardClosedArea(item.el);
  item.el.remove();
  hooks.onAskChange?.();
  if (!cancelled && item.onEnd) item.onEnd();
}

/** Removes chapter messages for a series that a newer action replaced or removed. */
export function dropChapterSnacks(id) {
  dropSnack('set-' + id, true);
  dropSnack('ask-' + id, true);
}

/** Removes all active snacks (used e.g. on lock/account reset). */
export function clearAllSnacks(cancelled = true) {
  for (const key of [...snacks.keys()]) dropSnack(key, cancelled);
}

/** Shows the calm stand-in message for opening a reading site. */
export function opening(site) {
  snack({ key: 'open', text: `Opening ${site}`, seconds: 3 });
}
