// Pointer input and compositor motion for the featured For You deck. The screen owns decisions and persistence.

import {
  alignedPull, clamp, releaseVelocity, REST, RETURN_SPRING, samplePointer, springAxis,
  stackLayers, stackReveal, stampOpacity, SWIPE, swipeMotion, swipeResult, tether, tetherVelocity,
  throwPath, UNDO_SPRING,
} from './swipe-motion.js';

const NATIVE_TARGET = 'a, button, input, select, textarea, [contenteditable], [role="button"]';

/** Binds one mounted deck and rail. Callbacks confirm decisions and replace only the deck contents. */
export function wireSwipe(root, { commit, undo, canUndo, blocked, haptic, feed }, view = root.ownerDocument.defaultView) {
  const deck = root.querySelector('.swipe-deck');
  const buttons = [...root.querySelectorAll('[data-swipe-action]')];
  const media = view.matchMedia('(prefers-reduced-motion: reduce)');
  const listeners = new AbortController();
  let layers = [];
  let row = null;
  let width = Math.max(1, deck.offsetWidth);
  let pose = REST;
  let painted = REST;
  let phase = 'idle';
  let gesture = null;
  let frame = 0;
  let stopAnimation = null;
  let swallow = null;

  /** Keeps input guarded through the swap, including while waiting for a save. */
  const busy = () => phase === 'exiting' || phase === 'dragging';
  /** Rejects events after detach or while an overlay owns the screen. */
  const active = () => root.isConnected && !listeners.signal.aborted;
  /** Updates controls without replacing the buttons or blurring keyboard focus. */
  function sync() {
    root.dataset.phase = phase;
    root.dataset.row = String(Boolean(row));
    if (row) row.card.dataset.swipePhase = phase;
    root.dataset.empty = layers[0] ? 'false' : 'true';
    deck.setAttribute('aria-busy', String(phase === 'exiting'));
    for (const button of buttons) {
      const available = button.dataset.swipeAction === 'undo' ? canUndo() : Boolean(layers[0]);
      button.setAttribute('aria-disabled', String(busy() || !available));
    }
  }
  /** Changes phase at input boundaries, outside the animation frames. */
  function setPhase(next) {
    phase = next;
    sync();
  }
  /** Tracks dimensions outside the frame loop, so a drag never needs a synchronous geometry read. */
  const resize = typeof view.ResizeObserver === 'function' ? new view.ResizeObserver(([entry]) => {
    width = Math.max(1, entry.contentRect.width);
    if (!frame && !busy()) paint();
  }) : null;
  resize?.observe(deck);

  /** Paints transforms and opacity for the top and the two backing sheets. */
  function paint({
    progress = Math.abs(pose.x) / (width * SWIPE.distance),
    direction = 0, stamp = 0, armed = false, opacity = 1, dissolve = 0,
  } = {}) {
    const [top, ...back] = row ? [row] : layers;
    if (!top) return;
    const reduced = media.matches;
    const rotation = clamp(pose.x / (width * SWIPE.distance), -1, 1) * SWIPE.tilt;
    painted = reduced ? REST : pose;
    top.card.style.transform = reduced ? 'none' : `translate3d(${pose.x}px, ${pose.y}px, 0) rotate(${rotation}deg)`;
    top.card.style.opacity = opacity;
    top.add.style.opacity = direction > 0 ? stamp : 0;
    top.skip.style.opacity = direction < 0 ? stamp : 0;
    top.addRim.style.opacity = Number(armed && direction > 0);
    top.skipRim.style.opacity = Number(armed && direction < 0);

    const depth = stackLayers(reduced ? 0 : progress);
    const reveal = stackReveal(reduced ? 0 : Math.abs(pose.x) / width, dissolve);
    back.forEach((layer, index) => {
      const { scale, offset, opacity: alpha } = depth[index];
      layer.card.style.transform = `translateY(${offset}px) scale(${scale})`;
      layer.card.style.opacity = alpha;
      layer.art.style.opacity = index === 0 ? reveal.art : 0;
      layer.copy.style.opacity = index === 0 ? reveal.copy : 0;
    });
  }

  /** Reads the new layer elements after a confirmed swap and resets their visual pose. */
  function refresh() {
    if (phase === 'returning') { stop(); phase = 'idle'; }
    clearRow();
    layers = [...deck.querySelectorAll('[data-depth]')].map(layerFor);
    pose = REST;
    painted = REST;
    sync();
    paint();
  }

  /** Caches one card's animation elements for the frame loop. */
  function layerFor(card) {
    return {
      card,
      art: card.querySelector('.feature-art'),
      copy: card.querySelector('.feature-copy'),
      add: card.querySelector('.stamp-add'),
      skip: card.querySelector('.stamp-skip'),
      addRim: card.querySelector('.stamp-add i'),
      skipRim: card.querySelector('.stamp-skip i'),
    };
  }

  /** Settles an active feed row before the deck or a different row takes over. */
  function clearRow() {
    if (!row) return;
    row.card.style.transform = row.card.style.opacity = '';
    row.add.style.opacity = row.skip.style.opacity = row.addRim.style.opacity = row.skipRim.style.opacity = 0;
    delete row.card.dataset.swipePhase;
    row = null;
  }

  /** Stops the single frame loop. Any awaiting handoff sees a canceled result. */
  function stop() {
    view.cancelAnimationFrame(frame);
    frame = 0;
    stopAnimation?.(false);
    stopAnimation = null;
  }

  /** Draws normalized frame progress and returns false if the deck was detached or interrupted. */
  function animate(ms, draw) {
    stop();
    const start = view.performance.now();
    return new Promise((resolve) => {
      stopAnimation = resolve;
      /** Updates the latest frame and lets completed transitions hand off to the screen. */
      function tick(now) {
        frame = 0;
        const elapsed = Math.max(0, now - start);
        const mounted = active();
        if (!mounted || draw(clamp(elapsed / ms), elapsed / 1000) || elapsed >= ms) {
          stopAnimation = null;
          resolve(mounted);
        } else {
          frame = view.requestAnimationFrame(tick);
        }
      }
      frame = view.requestAnimationFrame(tick);
    });
  }

  /** Brings the card home from its current pose, allowing immediate re-grab during the spring. */
  async function springHome(velocity = REST, spring = RETURN_SPRING, initialStamp = 0) {
    if (!active()) return;
    if (!media.matches && (pose.x || pose.y)) {
      setPhase('returning');
      const x = springAxis(pose.x, velocity.x, spring);
      const y = springAxis(pose.y, velocity.y, spring);
      const direction = Math.sign(pose.x);
      let stamp = initialStamp;
      paint({ direction, stamp });
      const finished = await animate(500, (_, seconds) => {
        if (media.matches) return true;
        const horizontal = x(seconds);
        const vertical = y(seconds);
        pose = { x: horizontal.position, y: vertical.position };
        stamp = Math.sign(pose.x) === direction
          ? Math.min(stamp, stampOpacity(Math.abs(pose.x), width * SWIPE.distance)) : 0;
        paint({ direction, stamp });
        return Math.hypot(pose.x, pose.y) < .5 && Math.hypot(horizontal.velocity, vertical.velocity) < 12;
      });
      if (!finished) return;
    }
    pose = REST;
    clearRow();
    setPhase('idle');
    paint();
  }

  /** Fades just the deck, leaving the rail visible and still throughout each reduced-motion half. */
  function fade(from, to) {
    deck.style.opacity = from;
    return animate(SWIPE.fadeMs, (t) => { deck.style.opacity = from + (to - from) * t; });
  }

  /** Sends the current card out, then asks the screen to confirm and display the specific decision. */
  async function decide(direction, velocity, instant, initialStamp = 0) {
    const card = row?.card || layers[0]?.card;
    if (!card || !active() || busy() || blocked()) return;
    stop();
    setPhase('exiting');
    haptic('medium');
    const path = throwPath(pose, velocity, direction, width);
    const motion = swipeMotion({ instant, reduced: media.matches });
    let saved = false;
    try {
      if (motion === 'fade' && !await fade(1, 0)) return;
      if (motion === 'throw' && !await animate(path.duration * 1000, (t, seconds) => {
        if (media.matches) return true;
        const { pose: position, ...visual } = path.at(seconds);
        pose = position;
        const stamp = Math.max(initialStamp, stampOpacity(Math.max(direction * pose.x, t * width * SWIPE.distance * 2), width * SWIPE.distance));
        paint({ ...visual, direction, stamp });
      })) return;
      if (!active() || blocked()) return;
      saved = await commit(card.dataset.id, direction, path.end);
      if (active() && motion === 'fade') await fade(0, 1);
    } finally {
      if (active()) {
        deck.style.opacity = '';
        if (!saved && motion === 'throw') void springHome();
        else {
          pose = REST;
          clearRow();
          setPhase('idle');
          paint();
        }
      }
    }
  }

  /** Restores the specific recorded suggestion through the rail or its original snackbar. */
  async function rewind(record, instant = false) {
    if (!active() || busy() || blocked()) return false;
    stop();
    clearRow();
    const motion = swipeMotion({ instant, reduced: media.matches, undo: true });
    setPhase('exiting');
    haptic('medium');
    let restored = false;
    try {
      if (motion === 'fade' && !await fade(1, 0)) return false;
      if (!active() || blocked()) return false;
      restored = Boolean(await undo(record));
      if (active() && motion === 'fade') await fade(0, 1);
      return restored;
    } finally {
      if (active()) {
        deck.style.opacity = '';
        if (restored && motion === 'spring' && layers[0]?.card.dataset.id === record?.id) {
          const { direction, exit } = record;
          pose = { x: direction * Math.min(Math.abs(exit.x), width + 106), y: exit.y };
          void springHome({ x: -direction * 650, y: 0 }, UNDO_SPRING);
        } else {
          pose = REST;
          setPhase('idle');
          paint();
        }
      }
    }
  }

  /** Captures one primary pointer after slop and leaves links and buttons to native clicks. */
  function start(event) {
    if (!event.isPrimary) { end(null, true); return; }
    swallow = null;
    if (busy() || blocked() || event.button !== 0) return;
    const front = layers[0]?.card;
    const listCard = event.target.closest('[data-swipe-row]');
    const card = front?.contains(event.target) ? front : (feed?.contains(listCard) ? listCard : null);
    if (!card) return;
    // Feed links stretch over their rows. Keep their tap until horizontal motion clears slop.
    const link = event.target.closest(NATIVE_TARGET);
    // The front deck card is mostly a link (its title), so a drag may start on it; a plain tap still opens it.
    const dragLink = card === front && String(link?.tagName ?? '').toUpperCase() === 'A';
    if (link && !dragLink && !(card === listCard && link.matches('a.open'))) return;
    stop();
    const previous = row?.card || front;
    if (previous !== card) {
      clearRow();
      pose = REST;
      paint();
    }
    if (card === listCard && !row) row = layerFor(card);
    pose = previous === card ? painted : REST;
    gesture = {
      card, id: event.pointerId, x: event.clientX, y: event.clientY, base: pose,
      points: [], dx: 0, dy: 0, moved: false, ticked: false, stamp: 0, armed: false,
    };
    sample(event);
    setPhase('dragging');
  }

  /** Keeps recent untransformed coordinates for velocity and reports the latest point. */
  function sample(event) {
    const point = { x: event.clientX, y: event.clientY, time: event.timeStamp };
    samplePointer(gesture.points, point);
    return point;
  }

  /** Samples movement now and coalesces visual updates into one frame. */
  function move(event, capture = true) {
    if (!gesture || event.pointerId !== gesture.id) return;
    if (!active() || !gesture.card.isConnected || blocked()) { end(null, true); return; }
    const point = sample(event);
    const dx = point.x - gesture.x;
    const dy = point.y - gesture.y;
    if (!gesture.moved) {
      if (Math.hypot(dx, dy) < SWIPE.slop) return;
      try { if (capture) gesture.card.setPointerCapture(event.pointerId); }
      catch { end(null, true); return; }
      gesture.moved = true;
    }
    gesture.dx = dx;
    gesture.dy = dy;
    pose = { x: gesture.base.x + dx, y: gesture.base.y + tether(dy) };
    const distance = alignedPull(dx, dy, pose.x) ? Math.abs(pose.x) : 0;
    const threshold = width * SWIPE.distance;
    gesture.stamp = stampOpacity(distance, threshold);
    gesture.armed = distance >= threshold;
    if (gesture.armed && !gesture.ticked) {
      gesture.ticked = true;
      haptic('light');
    }
    if (!frame) frame = view.requestAnimationFrame(() => {
      frame = 0;
      if (active() && gesture) paint({ direction: Math.sign(pose.x), stamp: gesture.stamp, armed: gesture.armed });
    });
  }

  /** Evaluates release once. Canceled, detached and multi-touch pulls only return to rest. */
  function end(event, canceled = false) {
    if (!gesture || (event && event.pointerId !== gesture.id)) return;
    if (!canceled) move(event, false);
    if (!gesture) return;
    const { card, id, points, dx, dy, moved, stamp } = gesture;
    gesture = null;
    stop();
    if (card.hasPointerCapture?.(id)) card.releasePointerCapture(id);
    if (moved) swallow = id;
    if (!active() || !card.isConnected) return;
    const recent = canceled ? REST : releaseVelocity(points);
    const velocity = { x: clamp(recent.x, -2600, 2600), y: clamp(tetherVelocity(dy, recent.y), -550, 550) };
    const direction = !canceled && moved ? swipeResult(dx, dy, pose.x, width, recent) : 0;
    if (!direction) { void springHome(velocity, RETURN_SPRING, stamp); return; }
    phase = 'idle';
    void decide(direction, velocity, false, stamp);
  }

  /** Routes pointer buttons and keyboard shortcuts through the same guarded action. */
  function choose(action, instant) {
    if (busy() || blocked()) return;
    if (action === 'undo') {
      const record = canUndo();
      if (record) void rewind(record, instant);
    } else {
      if (row) {
        clearRow();
        pose = REST;
      }
      const direction = action === 'add' ? 1 : -1;
      void decide(direction, { x: direction * 680, y: 0 }, instant);
    }
  }

  /** Releases listeners, pointer capture and animation frames when the router replaces the screen. */
  function destroy() {
    listeners.abort();
    end(null, true);
    stop();
    clearRow();
    resize?.disconnect();
  }

  const options = { signal: listeners.signal };
  // The document sees another finger even when it lands outside the card's capture bounds.
  const doc = root.ownerDocument;
  doc.addEventListener('pointerdown', start, options);
  doc.addEventListener('pointermove', move, options);
  doc.addEventListener('pointerup', end, options);
  doc.addEventListener('pointercancel', (event) => end(event, true), options);
  // Touch first captures on the pressed child. Transferring capture to the card can end that child's capture.
  doc.addEventListener('lostpointercapture', (event) => {
    if (event.target === gesture?.card) end(event, true);
  }, options);
  view.addEventListener('blur', () => end(null, true), options);
  doc.addEventListener('click', (event) => {
    if (!root.contains(event.target) && !feed?.contains(event.target)) return;
    if (swallow !== null && event.detail && (event.pointerId === undefined || event.pointerId === swallow)) {
      swallow = null;
      event.preventDefault();
      event.stopImmediatePropagation();
      return;
    }
    const button = event.target.closest('[data-swipe-action]');
    if (!button || !root.contains(button)) return;
    event.preventDefault();
    event.stopPropagation();
    choose(button.dataset.swipeAction, event.detail === 0);
  }, { ...options, capture: true });
  doc.addEventListener('keydown', (event) => {
    if (!active() || event.defaultPrevented) return;
    if (event.key === 'Escape' && gesture) { end(null, true); return; }
    if (event.ctrlKey || event.metaKey || event.altKey || event.shiftKey || blocked()) return;
    const target = event.target;
    if (target.closest?.(NATIVE_TARGET) && !target.closest('[data-swipe-action]')) return;
    if (!root.contains(target) && target !== doc.body && !target.matches?.('#screen, #screen h1')) return;
    const action = { ArrowLeft: 'skip', ArrowRight: 'add', z: 'undo', Z: 'undo' }[event.key];
    if (!action) return;
    event.preventDefault();
    if (!event.repeat) choose(action, true);
  }, options);

  refresh();
  return { busy, refresh, rewind, destroy };
}
