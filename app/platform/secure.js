// Controls screenshot protection when Private is visible.

import { androidPlugin, isAndroid } from './android.js';

/** Sets protection and resolves once Android applied it; rejects if the Android bridge fails. */
export async function setPrivateScreenProtected(on) {
  if (isAndroid()) {
    const secure = androidPlugin('MangaSecure');
    if (!secure) throw new Error('Screenshot protection is unavailable.');
    await secure.setProtected({ on: Boolean(on) });
  }
  if (typeof document !== 'undefined') {
    document.documentElement.dataset.privateProtected = on ? '1' : '0';
  }
}

/** Returns whether this app can ask Android to block screenshots. */
export function isSecureFlagSupported() {
  return Boolean(androidPlugin('MangaSecure'));
}
