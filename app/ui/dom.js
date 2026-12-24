// Small DOM, escaping, icon and formatting helpers used across ui/ and screens/.
// Keeps text from data escaped and blocks unsafe image/link URLs (N03).

const STATUS_ICONS = {
  reading: 'reading',
  on_break: 'break',
  season_ended: 'season',
  completed: 'completed',
  cancelled: 'cancelled',
};

/** Finds the first matching element under root. */
export function $(selector, root = document) {
  return root.querySelector(selector);
}

/** Finds all matching elements under root as an array. */
export function $$(selector, root = document) {
  return [...root.querySelectorAll(selector)];
}

/** Escapes user or database text so it is never interpreted as HTML (N03). */
export function esc(text) {
  return String(text ?? '').replace(/[&<>"']/g, (c) => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
  }[c]));
}

/** Makes a URL safe inside url('...') in a double-quoted style attribute (N03). Quotes and brackets are
 * percent-encoded by hand: encodeURIComponent leaves ' ( ) alone, and esc() would let ' back in as CSS. */
export function cssUrl(url) {
  const exact = { "'": '%27', '(': '%28', ')': '%29' };
  return esc(String(url ?? '').replace(/["'()\\\s<>]/g, (ch) => exact[ch] || encodeURIComponent(ch)));
}

/** Returns SVG markup for one icon from the shared symbol family. */
export function icon(name, small = false) {
  return `<svg class="ic${small ? ' s' : ''}" aria-hidden="true"><use href="#i-${esc(name)}"/></svg>`;
}

/** Maps a canonical status key from core/status.js to its SVG symbol name. */
export function statusIcon(status) {
  return STATUS_ICONS[status] || 'reading';
}

/** Returns true when the user prefers reduced motion. */
export function calm() {
  return typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;
}

/** Gives the browser a rendering opportunity before running work. Returns a cancellation callback. */
export function afterPaint(run) {
  if (typeof requestAnimationFrame !== 'function') {
    const timer = setTimeout(run, 0);
    return () => clearTimeout(timer);
  }
  let frame = requestAnimationFrame(() => { frame = requestAnimationFrame(run); });
  return () => cancelAnimationFrame(frame);
}

/** Shortens a long title for one-line messages. */
export function short(title) {
  const s = String(title ?? '');
  return s.length > 36 ? `${s.slice(0, 34).trim()}…` : s;
}

/** Repeats a builder function n times and joins the strings. */
export function times(n, fn) {
  return Array.from({ length: n }, (_, i) => fn(i)).join('');
}

/** Allows only safe https, data:image, blob, or relative local image URLs matching CSP and live cover rules. */
export function safeImgSrc(src) {
  const s = String(src ?? '').trim();
  if (!s) return '';
  if (s.startsWith('data:image/') || s.startsWith('blob:')) return s;
  if (/^[a-z0-9_./-]+$/i.test(s) && !s.startsWith('//') && !s.includes('..')) return s;
  try {
    const u = new URL(s);
    if (u.protocol === 'https:' && !u.username && !u.password) return s;
  } catch { /* ignore invalid URLs */ }
  return '';
}
