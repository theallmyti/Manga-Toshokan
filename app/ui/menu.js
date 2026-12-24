// Status menu anchored next to its label, using canonical statuses from core/status.js.
// Supports mouse, touch and keyboard navigation (ArrowUp/Down/Home/End/Escape/Tab).

import { STATUSES, LABELS } from '../core/status.js';
import { $, esc, icon, statusIcon } from './dom.js';
import { getKeyboardHeight } from '../platform/keyboard.js';

let menuOwner = null;
let onOpenHook = null;

/** Registers a callback run after the menu opens (e.g. history sync). */
export function setMenuHook(fn) {
  onOpenHook = fn;
}

/** Returns the button that currently owns the open menu, or null. */
export function getMenuOwner() {
  return menuOwner;
}

/** Puts the menu under its button, or above it when there is no room below, inside the screen. */
function placeMenu(button, menu) {
  const kb = getKeyboardHeight();
  const r = button.getBoundingClientRect();
  const h = menu.offsetHeight;
  const w = menu.offsetWidth;
  const below = r.bottom + h + 16 < innerHeight - kb;
  menu.style.left = Math.max(8, Math.min(r.left, innerWidth - w - 8)) + 'px';
  menu.style.top = Math.max(8, below ? r.bottom + 4 : Math.min(r.top - h - 4, innerHeight - h - 8)) + 'px';
  menu.style.transformOrigin = below ? 'top left' : 'bottom left';
}

/** Moves an open menu back to its button after the page shifted under it. Does nothing when no menu is open. */
export function repositionMenu() {
  const menu = menuOwner?.isConnected ? $('#menu') : null;
  if (menu) placeMenu(menuOwner, menu);
}

/** Opens the status menu next to its trigger button and invokes `pick(statusKey)` on selection. */
export function openMenu(button, current, pick) {
  closeMenu();
  menuOwner = button;
  button.setAttribute('aria-expanded', 'true');
  const host = button.closest('dialog.panel') || document.body;
  const guard = document.createElement('div');
  guard.id = 'menuGuard';
  guard.addEventListener('click', () => closeMenu(true));

  const menu = document.createElement('div');
  menu.id = 'menu';
  menu.className = 'float';
  menu.setAttribute('role', 'menu');
  menu.setAttribute('aria-label', 'Status');
  menu.innerHTML = STATUSES.map((k) => `<button type="button" class="row" role="menuitemradio" aria-checked="${k === current}" data-key="${esc(k)}" tabindex="-1">${icon(statusIcon(k))}<span class="grow-text">${esc(LABELS[k])}</span></button>`).join('');
  host.append(guard, menu);

  placeMenu(button, menu);

  const items = [...menu.children];
  (items.find((i) => i.getAttribute('aria-checked') === 'true') || items[0])?.focus({ preventScroll: true });
  onOpenHook?.();

  menu.addEventListener('click', (e) => {
    const item = e.target.closest('[data-key]');
    if (!item) return;
    closeMenu(true);
    pick(item.dataset.key);
  });
  menu.addEventListener('keydown', (e) => {
    const at = items.indexOf(document.activeElement);
    const to = { ArrowDown: at + 1, ArrowUp: at - 1, Home: 0, End: items.length - 1 }[e.key];
    if (to !== undefined) {
      e.preventDefault();
      items[(to + items.length) % items.length].focus();
    }
    if (e.key === 'Escape') {
      e.preventDefault();
      e.stopPropagation();
      closeMenu(true);
    }
    if (e.key === 'Tab') closeMenu(true);
  });
}

/** Closes the status menu and optionally returns focus to its trigger button. */
export function closeMenu(refocus = false) {
  $('#menu')?.remove();
  $('#menuGuard')?.remove();
  if (!menuOwner) return;
  const owner = menuOwner;
  menuOwner = null;
  owner.removeAttribute('aria-expanded');
  if (refocus) owner.focus({ preventScroll: true });
}
