// Triggers tactile feedback from Library, Set, Settings and Private.

import { androidPlugin, isAndroid } from './android.js';

const DURATIONS = { off: 0, light: 6, medium: 12, normal: 18, strong: 32 };

/** Triggers a short haptic tap for the chosen strength ('off' | 'light' | 'medium' | 'normal' | 'strong'). */
export function buzz(strength = 'normal') {
  const ms = Object.hasOwn(DURATIONS, strength) ? DURATIONS[strength] : 0;
  if (!ms) return;
  if (isAndroid()) {
    // Feedback is optional, so a device without a vibrator never interrupts a tap.
    androidPlugin('MangaHaptics')?.buzz({ strength }).catch(() => {});
    return;
  }
  if (!ms || typeof navigator === 'undefined' || typeof navigator.vibrate !== 'function') return;
  if (navigator.userActivation && !navigator.userActivation.hasBeenActive) return;
  navigator.vibrate(ms);
}
