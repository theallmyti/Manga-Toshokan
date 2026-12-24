// Cropping a chosen profile photo: which square of the picture to keep, and drawing it small.
// Used by screens/account.js. cropRect is pure so it can be tested without a screen.

export const PHOTO_SIZE = 320;

/**
 * The square of the original picture to keep. Input: width, height, zoom (1 to 4), and x, y from 0 (left/top)
 * to 100 (right/bottom). Result: { sx, sy, size } inside the picture.
 */
export function cropRect(width, height, zoom = 1, x = 50, y = 50) {
  const z = Math.min(4, Math.max(1, Number(zoom) || 1));
  const size = Math.min(width, height) / z;
  const part = (v) => Math.min(100, Math.max(0, Number(v))) / 100;
  return { sx: (width - size) * part(x), sy: (height - size) * part(y), size };
}

/** Loads a data URL as an image. */
export function loadImage(src) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error('This picture could not be read.'));
    img.src = src;
  });
}

/** Draws the kept square onto a canvas. */
export function drawCrop(canvas, img, zoom, x, y) {
  canvas.width = PHOTO_SIZE;
  canvas.height = PHOTO_SIZE;
  const { sx, sy, size } = cropRect(img.naturalWidth, img.naturalHeight, zoom, x, y);
  canvas.getContext('2d').drawImage(img, sx, sy, size, size, 0, 0, PHOTO_SIZE, PHOTO_SIZE);
}

/**
 * The crop after a gesture, so the picture follows the finger. Input: crop { zoom, x, y } as for cropRect, picture
 * width and height, and the move: dx, dy dragged and fx, fy the pinch's middle (all as parts of the frame, 0 to 1),
 * zoom the new zoom. The picture point under fx, fy stays there. Result: a new { zoom, x, y }.
 */
export function moveCrop(crop, width, height, { dx = 0, dy = 0, zoom = crop.zoom, fx = 0.5, fy = 0.5 } = {}) {
  const old = cropRect(width, height, crop.zoom, crop.x, crop.y);
  const z = Math.min(4, Math.max(1, zoom));
  const size = Math.min(width, height) / z;
  /** Position 0 to 100 along one side for a wanted left or top edge. */
  const place = (edge, room, was) => (room > 0 ? Math.min(100, Math.max(0, (edge / room) * 100)) : was);
  return {
    zoom: z,
    x: place(old.sx + (fx - dx) * old.size - fx * size, width - size, crop.x),
    y: place(old.sy + (fy - dy) * old.size - fy * size, height - size, crop.y),
  };
}

/** Lets one finger drag the picture and two fingers zoom it. Input: the frame element, move(change) as for moveCrop. */
export function wireCropGestures(frame, move) {
  const fingers = new Map();
  /** Middle and spread of the fingers, as parts of the frame. */
  const read = () => {
    const box = frame.getBoundingClientRect();
    const all = [...fingers.values()];
    const x = all.reduce((sum, f) => sum + f.x, 0) / all.length;
    const y = all.reduce((sum, f) => sum + f.y, 0) / all.length;
    const spread = all.length > 1 ? Math.hypot(all[0].x - all[1].x, all[0].y - all[1].y) : 0;
    return { fx: (x - box.left) / box.width, fy: (y - box.top) / box.height, spread };
  };
  frame.addEventListener('pointerdown', (e) => {
    fingers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    frame.setPointerCapture?.(e.pointerId);
  });
  frame.addEventListener('pointermove', (e) => {
    if (!fingers.has(e.pointerId)) return;
    const was = read();
    fingers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    const now = read();
    move({ dx: now.fx - was.fx, dy: now.fy - was.fy, grow: was.spread && now.spread ? now.spread / was.spread : 1, fx: now.fx, fy: now.fy });
  });
  for (const type of ['pointerup', 'pointercancel']) frame.addEventListener(type, (e) => fingers.delete(e.pointerId));
  // The panel must not read a drag on the picture as a pull to close it.
  for (const type of ['touchstart', 'touchmove']) frame.addEventListener(type, (e) => e.stopPropagation(), { passive: true });
  frame.addEventListener('keydown', (e) => {
    const step = { ArrowLeft: [-0.05, 0], ArrowRight: [0.05, 0], ArrowUp: [0, -0.05], ArrowDown: [0, 0.05] }[e.key];
    if (!step) return;
    e.preventDefault();
    move({ dx: step[0], dy: step[1] });
  });
}
