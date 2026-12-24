// Tracks page scrolling so the dock can skip SVG displacement until idle. Wired by start.js.

const IDLE_MS = 140;
const QUIET_GLASS = '(prefers-reduced-motion: reduce), (prefers-reduced-transparency: reduce), (prefers-contrast: more)';

/** Adds the scroll marker at most once per frame. Returns a cleanup for the listener and pending work. */
export function wireScrollState(doc = document, view = doc.defaultView) {
  const root = doc.documentElement;
  const screen = doc.querySelector('#screen');
  const quiet = view.matchMedia(QUIET_GLASS);
  let frame = null;
  let idle = null;

  /** Keeps the existing rendering for Solid surfaces and the system accessibility preferences. */
  const inactive = () => quiet.matches || root.dataset.surface === 'solid';

  /** Removes the marker when scrolling settles or the listener is disposed. */
  const clear = () => {
    idle = null;
    root.classList.remove('is-scrolling');
  };

  /** Coalesces page and #screen scrolls, leaving independently scrolling panels alone. */
  function onScroll(event) {
    if (event.target !== doc && event.target !== screen && event.target !== root) return;
    if (frame !== null || inactive()) return;
    view.clearTimeout(idle);
    frame = view.requestAnimationFrame(() => {
      frame = null;
      if (inactive()) { clear(); return; }
      if (!root.classList.contains('is-scrolling')) root.classList.add('is-scrolling');
      idle = view.setTimeout(clear, IDLE_MS);
    });
  }

  doc.addEventListener('scroll', onScroll, { capture: true, passive: true });
  return () => {
    doc.removeEventListener('scroll', onScroll, true);
    if (frame !== null) view.cancelAnimationFrame(frame);
    view.clearTimeout(idle);
    clear();
  };
}
