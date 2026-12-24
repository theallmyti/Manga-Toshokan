// Keyed list reconciler: updates a container's child nodes to match a list of items without rebuilding it.
// Used by screens/library.js so a store update keeps unchanged cards, their animations, focus and scroll.

const signatures = new WeakMap();

/** Remembers what a node was built from, so a later pass can tell if the item changed. */
export function stamp(node, signature) {
  if (node) signatures.set(node, signature);
}

/** Reads the signature stored by stamp(), or undefined when the node was never stamped. */
export function stampOf(node) {
  return signatures.get(node);
}

/** Describes the focused element inside `node` so it can be found again after the node is replaced. */
function focusPath(node, active) {
  if (!active || !node.contains?.(active)) return null;
  const { act, id, key } = active.dataset || {};
  if (act) return `[data-act="${act}"]${id ? `[data-id="${id}"]` : ''}${key ? `[data-key="${key}"]` : ''}`;
  return active.classList?.contains?.('open') ? '.open' : null;
}

/** Indices of one longest strictly increasing run in `values`; -1 entries (new nodes) never join it. */
function longestIncreasing(values) {
  const tails = [];
  const prev = new Array(values.length).fill(-1);
  values.forEach((v, i) => {
    if (v < 0) return;
    let lo = 0;
    let hi = tails.length;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (values[tails[mid]] < v) lo = mid + 1; else hi = mid;
    }
    if (lo > 0) prev[i] = tails[lo - 1];
    tails[lo] = i;
  });
  const out = [];
  for (let i = tails.length ? tails[tails.length - 1] : -1; i >= 0; i = prev[i]) out.push(i);
  return out;
}

/**
 * Makes `container`'s element children match `items` in order, touching only what differs.
 * Input: items (any objects), options:
 *   key(item) -> string id; attr: dataset name holding it (default 'id');
 *   sig(item) -> string, changes when the node must change;
 *   create(item) -> new Element; update(node, item, oldSig, newSig) -> true if the node was patched in place (else it is replaced);
 *   keep(node) -> true for nodes that must stay where they are and untouched (e.g. fading out);
 *   active: the focused element (default document.activeElement), restored after a replace.
 * Result: { created, removed, replaced, patched, moved, kept } counts.
 * Failure modes: a child without the key attribute is treated as foreign and removed. Duplicate keys in
 * `items` are ignored after the first so the DOM never holds two nodes for one id.
 */
export function reconcileKeyed(container, items, options) {
  const { key, sig, create, update, keep, attr = 'id' } = options;
  const active = options.active ?? globalThis.document?.activeElement ?? null;
  const stats = { created: 0, removed: 0, replaced: 0, patched: 0, moved: 0, kept: 0 };
  const existing = new Map();
  const pinned = [];
  for (const node of Array.from(container.children || [])) {
    if (keep?.(node)) { pinned.push(node); continue; }
    const id = node.dataset?.[attr];
    if (id === undefined || existing.has(id)) { node.remove(); stats.removed += 1; continue; }
    existing.set(id, node);
  }
  const wanted = [];
  const seen = new Set();
  for (const item of items) {
    const id = String(key(item));
    if (seen.has(id)) continue;
    seen.add(id);
    wanted.push({ id, item });
  }
  // A fading-out node whose series came back would otherwise leave two nodes for one id.
  for (let i = pinned.length - 1; i >= 0; i -= 1) {
    if (seen.has(pinned[i].dataset?.[attr])) { pinned[i].remove(); pinned.splice(i, 1); stats.removed += 1; }
  }
  for (const [id, node] of existing) {
    if (!seen.has(id)) { node.remove(); existing.delete(id); stats.removed += 1; }
  }
  let refocus = null;
  const nodes = wanted.map(({ id, item }) => {
    const node = existing.get(id);
    const next = sig(item);
    if (!node) { stats.created += 1; const made = create(item); stamp(made, next); return made; }
    const before = stampOf(node);
    if (before === next) { stats.kept += 1; return node; }
    if (update?.(node, item, before, next)) { stamp(node, next); stats.patched += 1; return node; }
    const made = create(item);
    stamp(made, next);
    const path = focusPath(node, active);
    node.replaceWith(made);
    if (path) refocus = { made, path };
    stats.replaced += 1;
    return made;
  });
  // Keep the longest run of nodes that is already in the right relative order; move only the others.
  const current = Array.from(container.children || []);
  const slots = nodes.map((n) => current.indexOf(n));
  const stable = new Set(longestIncreasing(slots).map((i) => nodes[i]));
  let ref = null;
  for (let i = nodes.length - 1; i >= 0; i -= 1) {
    const node = nodes[i];
    if (!stable.has(node)) {
      const moving = node.parentNode === container;
      container.insertBefore(node, ref);
      if (moving) stats.moved += 1;
    }
    ref = node;
  }
  if (refocus) refocus.made.querySelector?.(refocus.path)?.focus?.({ preventScroll: true });
  else if (active && globalThis.document && globalThis.document.activeElement !== active && active.isConnected && nodes.some((n) => n.contains?.(active))) {
    // Moving a node can drop focus in some browsers; give it back to the same control.
    active.focus?.({ preventScroll: true });
  }
  return stats;
}

/**
 * Positional patch for a short fixed list of nodes (headers, notices): replaces only children whose
 * markup differs from `html`, so unchanged buttons keep focus. Returns how many children changed.
 * Input: parent Element, html string for the whole run, `from`/`to` child index range to compare.
 */
export function patchRun(parent, nextNodes, { from = 0, to } = {}) {
  const children = Array.from(parent.children || []);
  const end = to ?? children.length;
  const current = children.slice(from, end);
  let changed = 0;
  const same = current.length === nextNodes.length && current.every((n, i) => n.outerHTML === nextNodes[i].outerHTML);
  if (same) return 0;
  const anchor = children[end] || null;
  let i = 0;
  while (i < current.length && i < nextNodes.length && current[i].outerHTML === nextNodes[i].outerHTML) i += 1;
  for (let j = i; j < current.length; j += 1) { current[j].remove(); changed += 1; }
  for (let j = i; j < nextNodes.length; j += 1) { parent.insertBefore(nextNodes[j], anchor); changed += 1; }
  return changed;
}
