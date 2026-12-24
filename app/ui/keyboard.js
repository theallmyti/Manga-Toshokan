// Keyboard coordination: updates --kb/--vt insets, resizes open panels and scrolls search hits.
// Bridges platform/keyboard.js with ui/panel.js and ui/menu.js.

import { measureKeyboard } from '../platform/keyboard.js';
import { closeMenu } from './menu.js';
import { fit, openPanels } from './panel.js';

let searchHook = () => {};

/** Registers a callback run when keyboard visibility changes (e.g. scrolling search results). */
export function setKeyboardSearchHook(fn) {
  searchHook = fn;
}

/** Measures the keyboard and adjusts open panels and search results above it. */
export function updateKb() {
  measureKeyboard();
  openPanels().forEach(fit);
  searchHook();
}

/** Connects focus, resize, visualViewport and mousedown listeners so fields stay above the keyboard (N19). */
export function wireKeyboard() {
  /** Defers keyboard measurement until focus settles. */
  const later = () => setTimeout(updateKb, 0);
  document.addEventListener('focusin', later);
  document.addEventListener('focusout', later);
  addEventListener('resize', () => { closeMenu(); updateKb(); });
  if (window.visualViewport) {
    visualViewport.addEventListener('resize', updateKb);
    visualViewport.addEventListener('scroll', updateKb);
  }
  /* Pressing a button beside an input keeps the input focused so the keyboard stays put. */
  document.addEventListener('mousedown', (e) => {
    if (document.activeElement?.matches?.('input') && e.target.closest('button') && e.target.closest('.panel, #search')) {
      e.preventDefault();
    }
  });
}
