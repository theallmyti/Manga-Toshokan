// Native Safe-Area Insets (Pre-paint): reads AppSystemBars.getSafeAreaInsets() before first paint and sets --safe-area-inset-*.
// Loaded synchronously in <head> of index.html and exposes window.__applySafeAreaInsets for native inset updates.

(function () {
  const DEFAULT_INSETS = Object.freeze({ top: 0, right: 0, bottom: 0, left: 0 });

  /** Clamps and rounds one inset pixel value to a non-negative number. */
  function sanitizeInset(value) {
    const n = typeof value === 'number' ? value : Number(value);
    if (!Number.isFinite(n) || n <= 0) return 0;
    return Math.round(n * 100) / 100;
  }

  /** Parses raw JSON string or object into { top, right, bottom, left } px values. */
  function parseInsets(raw) {
    if (!raw) return DEFAULT_INSETS;
    let obj = raw;
    if (typeof raw === 'string') {
      try { obj = JSON.parse(raw); }
      catch { return DEFAULT_INSETS; }
    }
    if (!obj || typeof obj !== 'object') return DEFAULT_INSETS;
    return {
      top: sanitizeInset(obj.top),
      right: sanitizeInset(obj.right),
      bottom: sanitizeInset(obj.bottom),
      left: sanitizeInset(obj.left),
    };
  }

  /** Applies sanitized safe-area inset CSS variables onto :root. */
  function applySafeAreaInsets(raw, doc = globalThis.document) {
    const root = doc?.documentElement;
    const insets = parseInsets(raw);
    if (!root || !root.style) return insets;
    root.style.setProperty('--safe-area-inset-top', `${insets.top}px`);
    root.style.setProperty('--safe-area-inset-right', `${insets.right}px`);
    root.style.setProperty('--safe-area-inset-bottom', `${insets.bottom}px`);
    root.style.setProperty('--safe-area-inset-left', `${insets.left}px`);
    return insets;
  }

  /** Pulls initial insets synchronously from Android's AppSystemBars bridge when available. */
  function syncFromNative() {
    const raw = globalThis.AppSystemBars?.getSafeAreaInsets?.();
    if (raw) applySafeAreaInsets(raw);
  }

  if (typeof globalThis.window !== 'undefined') {
    globalThis.window.__applySafeAreaInsets = applySafeAreaInsets;
    syncFromNative();
    globalThis.window.addEventListener('pageshow', syncFromNative);
  }
})();
