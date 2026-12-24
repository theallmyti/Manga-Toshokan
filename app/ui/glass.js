// Glass lens: the bottom dock bends what is behind its edges, like looking through a thick pane of glass.
// It uses an SVG displacement filter inside backdrop-filter, which only Chromium draws (Android's web view is
// Chromium). Everywhere else nothing is added and the dock keeps its plain blur. Used by start.js.

const NS = 'http://www.w3.org/2000/svg';
/** How far in from each edge the bend reaches (px), how strong it is at the very edge (0 to 127), and how far it moves the picture (px). */
export const LENS = { bevel: 22, strength: 120, scale: 70 };
const TARGETS = ['#tabs', '#finder'];

/** True when this web view can draw the lens: a Chromium engine of a version that has reference filters in backdrop-filter. */
export function lensWanted(userAgent = '', supports = () => false) {
  const version = Number(/\bChrome\/(\d+)/.exec(userAgent)?.[1] ?? 0);
  return version >= 100 && !/\b(Edg|OPR|SamsungBrowser)\//.test(userAgent) && supports('url(#lens) blur(1px)');
}

/** The colour stops of one axis: neutral grey (128) in the middle, bending harder toward each edge. Input: band as a fraction of the length. */
export function bendStops(band, strength = LENS.strength, steps = 6) {
  const stops = [];
  for (let i = 0; i <= steps; i++) stops.push([band * (i / steps), 128 + strength * (1 - i / steps) ** 2]);
  for (let i = 0; i <= steps; i++) stops.push([1 - band + band * (i / steps), 128 - strength * (i / steps) ** 2]);
  return stops;
}

/** One gradient picture as a data address: channel 'r' bends sideways (left to right), 'g' bends up and down. */
function gradientImage(w, h, stops, channel) {
  const horizontal = channel === 'r';
  const colour = (v) => (horizontal ? `rgb(${Math.round(v)},0,0)` : `rgb(0,${Math.round(v)},0)`);
  const list = stops.map(([o, v]) => `<stop offset="${o.toFixed(4)}" stop-color="${colour(v)}"/>`).join('');
  const svg = `<svg xmlns="${NS}" width="${w}" height="${h}"><defs><linearGradient id="g" x1="0" y1="0" x2="${horizontal ? 1 : 0}" y2="${horizontal ? 0 : 1}">${list}</linearGradient></defs><rect width="${w}" height="${h}" fill="url(#g)"/></svg>`;
  return `data:image/svg+xml,${encodeURIComponent(svg)}`;
}

/** The filter for an element of w x h px: two gradient pictures joined into one displacement map. Result: markup for one <filter>. */
export function lensFilter(id, w, h, { bevel, strength, scale } = LENS) {
  const band = Math.min(bevel, w / 2.5, h / 2.5);
  const x = gradientImage(w, h, bendStops(band / w, strength), 'r');
  const y = gradientImage(w, h, bendStops(band / h, strength), 'g');
  return `<filter id="${id}" filterUnits="userSpaceOnUse" x="0" y="0" width="${w}" height="${h}" color-interpolation-filters="sRGB">`
    + `<feImage href="${x}" x="0" y="0" width="${w}" height="${h}" preserveAspectRatio="none" result="x"/>`
    + `<feImage href="${y}" x="0" y="0" width="${w}" height="${h}" preserveAspectRatio="none" result="y"/>`
    + `<feBlend in="x" in2="y" mode="screen" result="map"/>`
    + `<feDisplacementMap in="SourceGraphic" in2="map" scale="${scale}" xChannelSelector="R" yChannelSelector="G"/></filter>`;
}

/** Makes the filters for the dock islands and keeps them the size of their islands. Result: true when the lens is on. */
export function wireLens({
  doc = document,
  userAgent = globalThis.navigator?.userAgent ?? '',
  supports = (value) => globalThis.CSS?.supports?.('backdrop-filter', value) === true,
  observe = (callback) => (typeof ResizeObserver === 'function' ? new ResizeObserver(callback) : null),
} = {}) {
  if (!lensWanted(userAgent, supports)) return false;
  const defs = doc.createElementNS(NS, 'svg');
  defs.setAttribute('width', '0');
  defs.setAttribute('height', '0');
  defs.setAttribute('aria-hidden', 'true');
  defs.style.position = 'absolute';
  doc.body.append(defs);
  const made = new Map();
  /** Rebuilds one island's filter when its size changed. */
  const fit = (el, index) => {
    const box = el.getBoundingClientRect();
    const w = Math.round(box.width), h = Math.round(box.height);
    if (w < 8 || h < 8 || made.get(el) === `${w}x${h}`) return;
    made.set(el, `${w}x${h}`);
    const id = `lens-${index}`;
    doc.getElementById(id)?.remove();
    defs.insertAdjacentHTML('beforeend', lensFilter(id, w, h));
    el.style.setProperty('--lens', `url(#${id})`);
    doc.documentElement.dataset.lens = 'on';
  };
  const els = TARGETS.map((s) => doc.querySelector(s)).filter(Boolean);
  els.forEach(fit);
  const watcher = observe(() => els.forEach(fit));
  els.forEach((el) => watcher?.observe(el));
  return true;
}
