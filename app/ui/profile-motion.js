// Scroll handoff between the Profile hero and sticky toolbar, with a reduced-motion swap.

const START = 16;
const END = 132;

/** Returns interpolation and focus state for a scroll offset, including reduced-motion hysteresis. */
export function profileCollapse(scroll, { reduced = false, compact = false } = {}) {
  if (reduced) {
    const settled = compact ? scroll >= 84 : scroll >= 100;
    return { compact: settled, progress: Number(settled), name: Number(settled), title: Number(!settled), flying: false };
  }
  const progress = Math.max(0, Math.min(1, (scroll - START) / (END - START)));
  return {
    compact: progress === 1,
    progress,
    name: Math.min(1, Math.max(0, (progress - 0.7) / 0.3)),
    title: Math.max(0, 1 - progress * 1.4),
    flying: progress > 0 && progress < 1,
  };
}

/** Wires one mounted Profile's anchors and returns cleanup for screen replacement or navigation. */
export function wireProfileCollapse(head, hero, view = head?.ownerDocument?.defaultView) {
  if (!head || !hero || !view?.requestAnimationFrame) return () => {};
  const small = head.querySelector('#profileCompactPhoto');
  const flight = head.querySelector('#profileAvatarFlight');
  const media = view.matchMedia('(prefers-reduced-motion: reduce)');
  let frame = 0;
  let compact = head.dataset.compact === 'true';

  /** Reads both anchor rectangles before changing compositor styles and keyboard focus. */
  function paint() {
    frame = 0;
    const scroll = Math.max(0, view.scrollY);
    const next = profileCollapse(scroll, { reduced: media.matches, compact });
    const prior = compact ? small : hero;
    const moveFocus = next.compact !== compact && head.ownerDocument.activeElement === prior;
    if (next.flying) {
      const header = head.getBoundingClientRect();
      const source = hero.getBoundingClientRect();
      const target = small.firstElementChild.getBoundingClientRect();
      const startY = source.top + scroll - START;
      const x = source.left + (target.left - source.left) * next.progress - header.left;
      const y = startY + (target.top - startY) * next.progress - header.top;
      const scale = 1 + (target.width / source.width - 1) * next.progress;
      flight.style.transform = `translate3d(${x}px, ${y}px, 0) scale(${scale})`;
    }
    head.style.setProperty('--profile-name', next.name);
    head.style.setProperty('--profile-title', next.title);
    head.dataset.flying = String(next.flying);
    head.dataset.compact = String(next.compact);
    hero.dataset.flying = String(next.flying);
    small.inert = !next.compact;
    hero.inert = next.compact;
    // Moving focus keeps a keyboard user on the same action after the handoff.
    if (moveFocus) (next.compact ? small : hero).focus({ preventScroll: true });
    compact = next.compact;
  }

  /** Schedules at most one paint per frame regardless of scroll event frequency. */
  function schedule() {
    if (!frame) frame = view.requestAnimationFrame(paint);
  }

  view.addEventListener('scroll', schedule, { passive: true });
  view.addEventListener('resize', schedule);
  media.addEventListener('change', schedule);
  schedule();
  return () => {
    view.cancelAnimationFrame(frame);
    view.removeEventListener('scroll', schedule);
    view.removeEventListener('resize', schedule);
    media.removeEventListener('change', schedule);
  };
}
