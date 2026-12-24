// Gesture thresholds, stack interpolation and trajectories shared by the For You deck and its tests.

export const SWIPE = Object.freeze({
  slop: 8, distance: .38, alignment: 1.2, flickTravel: 44, flickSpeed: 620,
  reversal: 250, window: 80, minSample: 12, tilt: 17, fadeMs: 70,
});
export const REST = Object.freeze({ x: 0, y: 0 });
export const RETURN_SPRING = Object.freeze({ mass: 1, stiffness: 420, damping: 36 });
export const UNDO_SPRING = Object.freeze({ mass: 1, stiffness: 330, damping: 32 });

/** Clamps a scalar to an interval, defaulting to unit progress. */
export const clamp = (value, min = 0, max = 1) => Math.min(max, Math.max(min, value));
/** Interpolates between two scalar endpoints. */
const mix = (from, to, t) => from + (to - from) * t;
/** Eases unit progress at both ends of a reveal. */
const smooth = (t) => t * t * (3 - 2 * t);

/** Adds a timestamped point, retaining one sample before the start of the rolling window. */
export function samplePointer(points, point) {
  const last = points.at(-1);
  if (last && point.time < last.time) return;
  if (last?.time === point.time) points[points.length - 1] = point;
  else points.push(point);
  while (points.length > 2 && points[1].time <= point.time - SWIPE.window) points.shift();
}

/** Returns recent pointer velocity in px/s, interpolating the window boundary and incorporating pauses. */
export function releaseVelocity(points) {
  const first = points[0];
  const last = points.at(-1);
  if (points.length < 2 || last.time - first.time < SWIPE.minSample) return REST;
  const start = Math.max(first.time, last.time - SWIPE.window);
  const second = points[1];
  const t = clamp((start - first.time) / (second.time - first.time));
  const elapsed = (last.time - start) / 1000;
  return { x: (last.x - mix(first.x, second.x, t)) / elapsed, y: (last.y - mix(first.y, second.y, t)) / elapsed };
}

/** Checks horizontal intent and requires the pull to push the card toward its current side. */
export function alignedPull(dx, dy, x) {
  return Math.abs(dx) >= Math.max(SWIPE.slop, SWIPE.alignment * Math.abs(dy)) && Math.sign(dx) === Math.sign(x);
}

/** Returns -1 for Skip, 1 for Add, or 0 when neither release gate is met. */
export function swipeResult(dx, dy, x, width, velocity) {
  if (width <= 0 || !alignedPull(dx, dy, x)) return 0;
  const side = Math.sign(x);
  const outward = velocity.x * side;
  const distance = Math.abs(x) >= width * SWIPE.distance && outward >= -SWIPE.reversal;
  const flick = Math.abs(dx) >= SWIPE.flickTravel && outward >= Math.max(SWIPE.flickSpeed, SWIPE.alignment * Math.abs(velocity.y));
  return distance || flick ? side : 0;
}

/** Tethers vertical distance so a pull starts at quarter speed and approaches 72 px. */
export const tether = (dy) => dy * .25 / (1 + Math.abs(dy) / 288);
/** Uses the tether's derivative so the vertical release speed matches the visual pull. */
export const tetherVelocity = (dy, vy) => vy * .25 / (1 + Math.abs(dy) / 288) ** 2;

/** Fades a stamp from 15% to the distance gate. */
export const stampOpacity = (distance, threshold) => smooth(clamp((distance / threshold - .15) / .85));

/** Returns backing sheet scale, visible bottom offset and opacity at the current promotion. */
export function stackLayers(progress) {
  const t = clamp(progress);
  return [
    { scale: mix(.96, 1, t), offset: mix(11, 0, t), opacity: mix(.83, 1, t) },
    { scale: mix(.92, .96, t), offset: mix(22, 11, t), opacity: mix(.60, .83, t) },
  ];
}

/** Reveals artwork early and readable text only once the outgoing text has cleared it. */
export function stackReveal(separation, dissolve = 0) {
  return {
    art: Math.max(smooth(clamp((separation - .10) / .48)), dissolve),
    copy: Math.max(smooth(clamp((separation - .72) / .22)), dissolve),
  };
}

/** Solves one underdamped spring axis from its initial pose and velocity, with time in seconds. */
export function springAxis(position, velocity, { mass, stiffness, damping }) {
  const decay = damping / (2 * mass);
  const frequency = Math.sqrt(stiffness / mass - decay ** 2);
  const sineWeight = (velocity + decay * position) / frequency;
  return (time) => {
    const sin = Math.sin(frequency * time);
    const cos = Math.cos(frequency * time);
    const wave = position * cos + sineWeight * sin;
    const envelope = Math.exp(-decay * time);
    return {
      position: wave * envelope,
      velocity: ((-position * sin + sineWeight * cos) * frequency - decay * wave) * envelope,
    };
  };
}

/** Plans an exit that starts at the bounded release velocity and meets its offscreen endpoint. */
export function throwPath(start, velocity, direction, width) {
  const x = direction * Math.max(width + 106, direction * start.x + 44);
  const distance = Math.abs(x - start.x);
  const duration = clamp(distance / (1900 + .7 * Math.max(0, direction * velocity.x)), .14, .28);
  const limit = Math.min(2600, 1.5 * distance / duration);
  const vx = clamp(velocity.x, -limit, limit);
  const vy = clamp(velocity.y, -550, 550);
  const end = { x, y: start.y + vy * duration * .58 };
  const depth = clamp(Math.abs(start.x) / (width * SWIPE.distance));
  return {
    duration,
    end,
    at(time) {
      const t = clamp(time / duration);
      const elapsed = t * duration;
      return {
        pose: {
          x: start.x + vx * elapsed + (x - start.x - vx * duration) * t ** 2,
          y: start.y + vy * elapsed * (1 - .42 * t),
        },
        progress: mix(depth, 1, smooth(clamp(t / .68))),
        opacity: 1 - smooth(clamp((t - .62) / .38)),
        dissolve: smooth(clamp((t - .72) / .28)),
      };
    },
  };
}

/** Chooses how a decision swaps cards based on input and the current motion preference. */
export function swipeMotion({ instant, reduced, undo = false }) {
  if (instant) return 'instant';
  if (reduced) return 'fade';
  return undo ? 'spring' : 'throw';
}
