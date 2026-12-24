// Shared detents, feedback, rows and number formatting for the Profile screen and its sheets.

import { buzz } from '../platform/haptics.js';
import { esc, icon } from './dom.js';
import { openPanel } from './panel.js';
import { preferenceState } from './router.js';

const numbers = new Intl.NumberFormat(undefined, { maximumFractionDigits: 3 });

/** Formats a count using the reader's locale and keeps its digits together at narrow widths. */
export function profileNumber(value) {
  return `<span class="profile-number">${esc(numbers.format(value))}</span>`;
}

/** Plays a short Profile tap at the reader's configured strength when feedback is enabled. */
export function profileTap() {
  buzz(preferenceState().settings.vibration);
}

/** Opens a Profile sheet (only long lists pass an expand label) using the shared panel stack and its reduced-motion spring. */
export function profilePanel(options) {
  return openPanel({
    panelClass: 'profile-sheet',
    partialRatio: 0.72,
    onDetent: profileTap,
    ...options,
  });
}

/** Draws one app row with trusted label markup, an optional leading icon and a chevron. */
export function profileRow(act, label, { glyph = '', data = '', detail = '' } = {}) {
  return `<button type="button" class="row profile-row" data-act="${esc(act)}" ${data}>${glyph ? icon(glyph) : ''}<span class="grow-text"><strong>${label}</strong>${detail ? `<small>${detail}</small>` : ''}</span>${icon('right', true)}</button>`;
}
