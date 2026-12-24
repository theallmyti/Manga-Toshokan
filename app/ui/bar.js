// Bottom navigation islands, side rail on wide screens, look tokens, and scroll header melt.
// Used by router.js and Settings/Background screens.

import { $, $$ } from './dom.js';
import { BACKGROUNDS, pictureUrl } from './covers.js';

const BUILTIN_BG = new Set(BACKGROUNDS.map(([key]) => key));
const BG_CACHE = new Map();
const backdropPics = new WeakMap();

/** Returns a cached data URI for built-in backgrounds so SVG strings are not regenerated on every render. */
export function resolvePic(bg) {
  if (!bg || bg === 'blank') return '';
  if (BUILTIN_BG.has(bg)) {
    if (!BG_CACHE.has(bg)) BG_CACHE.set(bg, pictureUrl(bg));
    return BG_CACHE.get(bg);
  }
  return pictureUrl(bg);
}

/** Updates active tab state and solo bar visibility for the current screen. */
export function renderBar(screen, isSolo) {
  document.documentElement.classList.toggle('solo', Boolean(isSolo));
  $$('#tabs .tab').forEach((b) => {
    if (b.dataset.tab === screen) b.setAttribute('aria-current', 'page');
    else b.removeAttribute('aria-current');
  });
}

/** Applies theme ('system'|'dark'|'light'), background ('blank'|id|uri), bar ('floating'|'attached'), and solid surface mode. */
export function applyLook(settings = {}, trialBg = '', solid = false) {
  const root = document.documentElement;
  const pref = settings.theme || 'system';
  const theme = pref === 'system'
    ? (typeof matchMedia === 'function' && matchMedia('(prefers-color-scheme: light)').matches ? 'light' : 'dark')
    : pref;
  const bg = trialBg || settings.background || 'blank';
  const bar = settings.bar === 'attached' ? 'attached' : 'floating';
  const pic = resolvePic(bg);
  const nextBg = pic ? 'photo' : '';
  const nextSurface = solid ? 'solid' : '';

  if (root.dataset.theme !== theme) root.dataset.theme = theme;
  if (root.dataset.bar !== bar) root.dataset.bar = bar;
  if (root.dataset.bg !== nextBg) root.dataset.bg = nextBg;
  if (root.dataset.surface !== nextSurface) root.dataset.surface = nextSurface;

  const lightBackground = theme === 'light';
  const isAuth = typeof document !== 'undefined' && document.body?.classList?.contains('auth-active');
  const isAuthScrolled = isAuth && Boolean(document.body?.classList?.contains('auth-scrolled'));
  if (isAuth) globalThis.AppSystemBars?.setStyle?.(lightBackground || !isAuthScrolled, lightBackground);
  else globalThis.AppSystemBars?.setStyle?.(lightBackground, lightBackground);

  const meta = $('meta[name="theme-color"]');
  const themeColor = lightBackground ? '#e4e4e4' : '#222222';
  if (meta && meta.content !== themeColor) meta.content = themeColor;
  const backdrop = $('#backdrop');
  if (backdrop && backdropPics.get(backdrop) !== pic) {
    backdrop.style.backgroundImage = pic ? `url("${pic.replace(/"/g, '%22')}")` : '';
    backdropPics.set(backdrop, pic);
  }
}

/** Sets .wide (>= 720px or &wide=1) and .roomy (>= 1040px) layout classes. */
export function applyWidth() {
  const q = typeof location !== 'undefined' ? new URLSearchParams(location.search) : new URLSearchParams();
  document.documentElement.classList.toggle('wide', innerWidth >= 720 || q.get('wide') === '1');
  document.documentElement.classList.toggle('roomy', innerWidth >= 1040);
  fitTabs();
}

/**
 * Large text: when any bottom-bar label would be cut off, shows icons only. The words stay for TalkBack.
 * Called after fonts load, after a resize and after the text size changes. Does nothing without a screen.
 */
export function fitTabs() {
  const tabs = typeof document !== 'undefined' ? $('#tabs') : null;
  if (!tabs || !tabs.classList) return;
  tabs.classList.remove('icons-only');
  if (document.documentElement.classList.contains('wide')) return;
  const cut = $$('.tab span', tabs).some((label) => label.scrollWidth > label.clientWidth + 1);
  tabs.classList.toggle('icons-only', cut);
}

/** Masks content as soon as it scrolls underneath the sticky header. */
export function melt() {
  const root = document.documentElement;
  const value = scrollY > 0 ? '1' : '0';
  if (root.style.getPropertyValue('--melt') !== value) {
    root.style.setProperty('--melt', value);
  }
}
