// Delegates haptic ticks for navigation, Settings and sheet dismissal. Wired by start.js.

import { buzz as platformBuzz } from '../platform/haptics.js';

const CONTROLS = '#dock button.tab, #menu button, .settings-index button, .settings-detail button, '
  + '[data-settings-controls] button, dialog.panel button[data-act="panelClose"]';
const TAP_SLOP = 8;

/** Finds a supported control. Vibration choices already preview the new preference after saving. */
function controlAt(target) {
  const button = target?.closest?.(CONTROLS);
  return button && !button.disabled && button.dataset.act !== 'vibration' ? button : null;
}

/** Buzzes at the current strength on a trusted activation that was a tap or came from keyboard/assistive input. */
export function wireTapFeedback({ doc = document, getStrength, buzz = platformBuzz }) {
  let press = null;

  /** Drops any pending activation when scrolling or pointer cancellation takes over. */
  function cancel() { press = null; }

  /** Remembers the origin of a single primary press on a supported control. */
  function down(event) {
    const button = controlAt(event.target);
    press = event.isPrimary !== false && event.button === 0 && button
      ? { button, id: event.pointerId, x: event.clientX, y: event.clientY, released: false }
      : null;
  }

  /** Cancels when the pointer leaves the tap radius, even if it later returns. */
  function move(event) {
    if (!press || press.id !== event.pointerId) return;
    if (Math.hypot(event.clientX - press.x, event.clientY - press.y) >= TAP_SLOP) cancel();
  }

  /** Checks the final pointer position as the last move event may have been coalesced. */
  function up(event) {
    if (!press || press.id !== event.pointerId) return;
    move(event);
    if (press && controlAt(event.target) === press.button) press.released = true;
    else cancel();
  }

  /** Uses one click per activation and ignores programmatic clicks from dock scrubbing. */
  function click(event) {
    if (!event.isTrusted) return;
    const button = controlAt(event.target);
    const tap = press?.released && press.button === button;
    const nonPointer = event.detail === 0 && !event.pointerType;
    cancel();
    if (!button || event.defaultPrevented || (!tap && !nonPointer)) return;
    const strength = getStrength();
    if (strength !== 'off') buzz(strength);
  }

  const observations = { pointerdown: down, pointermove: move, pointerup: up, pointercancel: cancel, scroll: cancel, dragstart: cancel };
  for (const [type, handler] of Object.entries(observations)) {
    doc.addEventListener(type, handler, { capture: true, passive: true });
  }
  doc.addEventListener('click', click);
  return () => {
    for (const [type, handler] of Object.entries(observations)) doc.removeEventListener(type, handler, true);
    doc.removeEventListener('click', click);
    cancel();
  };
}
