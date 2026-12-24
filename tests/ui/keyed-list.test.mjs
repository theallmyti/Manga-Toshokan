// Tests the keyed list reconciler and the Library sig helper with a tiny fake DOM (no browser needed).
import test from 'node:test';
import assert from 'node:assert/strict';
import { patchRun, reconcileKeyed, stamp, stampOf } from '../../app/ui/keyed-list.js';

/** Minimal element: just enough tree operations for the reconciler. */
class El {
  constructor(id = '', html = '') {
    this.dataset = id ? { id } : {};
    this.children = [];
    this.parentNode = null;
    this.outerHTML = html || `<x id="${id}">`;
    this.ops = [];
  }
  get isConnected() { return Boolean(this.parentNode); }
  get nextElementSibling() {
    const list = this.parentNode?.children || [];
    return list[list.indexOf(this) + 1] || null;
  }
  contains(other) { return other === this || this.children.some((c) => c.contains(other)); }
  detach() {
    if (this.parentNode) this.parentNode.children.splice(this.parentNode.children.indexOf(this), 1);
    this.parentNode = null;
  }
  remove() { this.detach(); }
  insertBefore(node, ref) {
    node.detach();
    const at = ref ? this.children.indexOf(ref) : this.children.length;
    this.children.splice(at, 0, node);
    node.parentNode = this;
    node.ops.push('insert');
    return node;
  }
  append(node) { this.insertBefore(node, null); }
  replaceWith(next) {
    const parent = this.parentNode;
    parent.insertBefore(next, this);
    this.detach();
  }
  focus() { this.focused = true; }
}

/** Builds a list container holding stamped nodes for the given ids. */
function listOf(ids) {
  const list = new El();
  for (const id of ids) {
    const n = new El(id);
    stamp(n, `${id}:v1`);
    list.append(n);
  }
  list.children.forEach((n) => { n.ops = []; });
  return list;
}
const options = {
  key: (i) => i.id,
  sig: (i) => `${i.id}:${i.v || 'v1'}`,
  create: (i) => new El(i.id),
  active: null,
};
const ids = (list) => list.children.map((n) => n.dataset.id);

test('unchanged items keep the very same nodes', () => {
  const list = listOf(['a', 'b', 'c']);
  const before = [...list.children];
  const stats = reconcileKeyed(list, [{ id: 'a' }, { id: 'b' }, { id: 'c' }], options);
  assert.deepEqual(list.children, before);
  assert.deepEqual(stats, { created: 0, removed: 0, replaced: 0, patched: 0, moved: 0, kept: 3 });
  assert.ok(list.children.every((n) => !n.ops.length), 'no node was reinserted');
});

test('a changed item is patched in place when update accepts it, otherwise replaced', () => {
  const list = listOf(['a', 'b']);
  const [a, b] = list.children;
  const seen = [];
  reconcileKeyed(list, [{ id: 'a', v: 'v2' }, { id: 'b' }], { ...options, update: (node, item) => { seen.push(item.id); return true; } });
  assert.equal(list.children[0], a);
  assert.equal(list.children[1], b);
  assert.deepEqual(seen, ['a']);
  assert.equal(stampOf(a), 'a:v2');
  const stats = reconcileKeyed(list, [{ id: 'a', v: 'v3' }, { id: 'b' }], { ...options, update: () => false });
  assert.notEqual(list.children[0], a);
  assert.equal(list.children[1], b);
  assert.equal(stats.replaced, 1);
});

test('inserts and removes only what changed and leaves neighbours alone', () => {
  const list = listOf(['a', 'b', 'c']);
  const [a, , c] = list.children;
  const stats = reconcileKeyed(list, [{ id: 'a' }, { id: 'n' }, { id: 'c' }], options);
  assert.deepEqual(ids(list), ['a', 'n', 'c']);
  assert.equal(list.children[0], a);
  assert.equal(list.children[2], c);
  assert.equal(stats.created, 1);
  assert.equal(stats.removed, 1);
  assert.equal(stats.moved, 0);
  assert.ok(!a.ops.length && !c.ops.length);
});

test('a reordered item moves without being recreated', () => {
  const list = listOf(['a', 'b', 'c', 'd']);
  const [a, b, c, d] = list.children;
  const stats = reconcileKeyed(list, ['b', 'c', 'd', 'a'].map((id) => ({ id })), options);
  assert.deepEqual(ids(list), ['b', 'c', 'd', 'a']);
  assert.ok([a, b, c, d].every((n) => list.children.includes(n)));
  assert.equal(stats.created + stats.replaced, 0);
  assert.equal(stats.moved, 1, 'only the one displaced node moves');
  assert.ok(!b.ops.length && !c.ops.length && !d.ops.length);
});

test('duplicate keys and foreign children never leave two nodes for one id', () => {
  const list = listOf(['a', 'a2']);
  list.children[1].dataset.id = 'a';
  list.append(new El());
  reconcileKeyed(list, [{ id: 'a' }, { id: 'a' }], options);
  assert.deepEqual(ids(list), ['a']);
});

test('fading nodes are left alone, and dropped if their series comes back', () => {
  const list = listOf(['a', 'b']);
  list.children[0].dataset.leaving = '1';
  const fading = list.children[0];
  reconcileKeyed(list, [{ id: 'b' }], { ...options, keep: (n) => n.dataset.leaving === '1' });
  assert.ok(list.children.includes(fading));
  reconcileKeyed(list, [{ id: 'a' }, { id: 'b' }], { ...options, keep: (n) => n.dataset.leaving === '1' });
  assert.ok(!list.children.includes(fading));
  assert.deepEqual(ids(list), ['a', 'b']);
});

test('focus returns to the same control after its node is replaced', () => {
  const list = listOf(['a']);
  const old = list.children[0];
  const button = new El();
  button.dataset = { act: 'plus', id: 'a' };
  old.children.push(button);
  button.parentNode = old;
  const made = new El('a');
  const newButton = new El();
  made.querySelector = (sel) => (sel === '[data-act="plus"][data-id="a"]' ? newButton : null);
  reconcileKeyed(list, [{ id: 'a', v: 'v2' }], { ...options, active: button, create: () => made });
  assert.equal(newButton.focused, true);
});

test('patchRun replaces only the differing notices', () => {
  const parent = new El();
  const mk = (h) => new El('', h);
  const head = mk('<h>'); const count = mk('<n 3>'); const list = mk('<list>');
  [head, count, list].forEach((n) => parent.append(n));
  assert.equal(patchRun(parent, [mk('<h>'), mk('<n 3>')], { from: 0, to: 2 }), 0);
  assert.equal(patchRun(parent, [mk('<h>'), mk('<n 4>')], { from: 0, to: 2 }), 2);
  assert.equal(parent.children[0], head, 'header node untouched');
  assert.equal(parent.children[1].outerHTML, '<n 4>');
  assert.equal(parent.children[2], list);
});
