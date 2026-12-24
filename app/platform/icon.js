// Applies the launcher icon chosen in Settings or previews it in a browser.

import { androidPlugin, isAndroid } from './android.js';
const BASE_ICONS = ['round', 'quiet', 'line'];

/** Returns allowed icon keys; the 'bold' option is included only for 18+ accounts. */
export function getAvailableIcons(isAdult) {
  return isAdult ? [...BASE_ICONS, 'bold'] : [...BASE_ICONS];
}

/** Applies the icon key and resolves with { ok, icon } or a failure if Android cannot switch. */
export async function setAppIcon(kind) {
  const chosen = BASE_ICONS.includes(kind) || kind === 'bold' ? kind : 'round';
  if (isAndroid()) {
    const icon = androidPlugin('MangaIcon');
    try {
      return { ok: Boolean(icon && (await icon.select({ kind: chosen })).ok), icon: chosen };
    } catch {
      return { ok: false, icon: chosen };
    }
  }
  if (typeof document !== 'undefined') {
    document.documentElement.dataset.icon = chosen;
  }
  return { ok: true, icon: chosen, demo: true };
}
