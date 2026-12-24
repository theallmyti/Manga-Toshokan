// Tests for +1, Undo and the outbox (NEVER-AGAIN N05, N06, N07, N10). Includes random runs against a fake server.
import test from 'node:test';
import assert from 'node:assert/strict';
import { makeOperation, addOperation, chapterAfter } from '../../app/core/progress.js';
import { emptyUndo, remember, takeBack, secondsLeft, UNDO_MS } from '../../app/core/undo.js';
import * as box from '../../app/core/outbox.js';

const add = (id, value = 1, entryId = 'e1') => makeOperation({ id, entryId, type: 'add', value, at: 0 });
const set = (id, value) => makeOperation({ id, entryId: 'e1', type: 'set', value, at: 0 });
const undo = (id, targetId) => makeOperation({ id, entryId: 'e1', type: 'undo', targetId, at: 0 });

test('N06: seven taps add seven, and resends of the same tap count once', () => {
  const taps = Array.from({ length: 7 }, (_, i) => add(`t${i}`));
  assert.equal(chapterAfter(140, taps), 147);
  assert.equal(chapterAfter(140, [...taps, ...taps, taps[3]]), 147);
});

test('two taps made in the same millisecond get different IDs', () => {
  const ids = new Set(Array.from({ length: 2000 }, () => makeOperation({ entryId: 'e1', type: 'add', value: 1, at: 5 }).id));
  assert.equal(ids.size, 2000);
});

test('N07: undo removes exactly its own tap', () => {
  const list = [add('a'), add('b'), add('c')];
  assert.equal(chapterAfter(10, [...list, undo('u', 'c')]), 12);
  assert.equal(chapterAfter(10, [add('a'), set('s', 50), undo('u', 'a')]), 50);
  assert.equal(chapterAfter(10, [add('a'), set('s', 50), add('b'), undo('u', 's')]), 12);
  assert.equal(chapterAfter(10, [add('a'), undo('u', 'a'), undo('u2', 'a')]), 10);
  assert.equal(chapterAfter(10, [add('a'), undo('u', 'unknown')]), 11);
});

test('decimals stay clean', () => {
  assert.equal(chapterAfter(10.1, Array.from({ length: 10 }, (_, i) => add(`d${i}`))), 20.1);
});

test('an ID reused with other content, a mixed series or a bad value is refused', () => {
  assert.throws(() => chapterAfter(1, [add('a'), add('a', 2)]), /reused/);
  assert.throws(() => addOperation([add('a')], add('a', 2)), /reused/);
  assert.throws(() => chapterAfter(1, [add('a'), add('b', 1, 'e2')]), /mixed/);
  for (const value of [NaN, Infinity, -1, '1', null]) assert.throws(() => makeOperation({ entryId: 'e', type: 'add', value, at: 0 }));
  assert.throws(() => makeOperation({ entryId: 'e', type: 'undo', at: 0 }));
  assert.throws(() => makeOperation({ entryId: 'e', type: 'drop', value: 1, at: 0 }));
});

test('addOperation ignores a resend, even with a new time', () => {
  const list = [add('a')];
  assert.equal(addOperation(list, makeOperation({ id: 'a', entryId: 'e1', type: 'add', value: 1, at: 999 })), list);
});

test('undo stack: newest first, renewed by each press, gone after the time', () => {
  let s = emptyUndo();
  s = remember(s, 'one', 0); s = remember(s, 'two', 1000);
  assert.equal(secondsLeft(s, 1000), UNDO_MS / 1000);
  let r = takeBack(s, 2000); assert.equal(r.action, 'two');
  r = takeBack(r.stack, 2000 + UNDO_MS - 1); assert.equal(r.action, 'one');
  assert.equal(takeBack(r.stack, 3000).action, null);
  assert.equal(takeBack(s, 1000 + UNDO_MS).action, null);
  assert.equal(secondsLeft(s, 1000 + UNDO_MS), 0);
  assert.deepEqual(remember(s, 'late', 1000 + UNDO_MS).items, ['late']);
});

test('outbox keeps order per series and waits longer after each failure', () => {
  let b = box.emptyOutbox('me');
  b = box.enqueue(b, add('a')); b = box.enqueue(b, add('b')); b = box.enqueue(b, add('x', 1, 'e2')); b = box.enqueue(b, add('a'));
  assert.equal(b.items.length, 3);
  assert.deepEqual(box.ready(b, 0).map((o) => o.id), ['a', 'x']);
  b = box.failed(b, 'a', 0);
  assert.deepEqual(box.ready(b, 29_999).map((o) => o.id), ['x']);
  assert.deepEqual(box.ready(b, 30_000).map((o) => o.id), ['a', 'x']);
  for (let i = 0; i < 60; i++) b = box.failed(b, 'a', 0);
  assert.equal(b.items[0].notBefore, 3_600_000);
  assert.deepEqual(box.ready(box.tryNow(b), 0).map((o) => o.id), ['a', 'x']);
  b = box.confirmed(b, 'a');
  assert.deepEqual(box.ready(b, 0).map((o) => o.id), ['b', 'x']);
});

test('a conflict pauses only its series until the person chooses', () => {
  let b = box.enqueue(box.enqueue(box.emptyOutbox('me'), add('a')), add('x', 1, 'e2'));
  b = box.conflicted(box.conflicted(b, 'e1'), 'e1');
  assert.deepEqual(box.ready(b, 0).map((o) => o.id), ['x']);
  assert.deepEqual(box.ready(box.resolved(b, 'e1'), 0).map((o) => o.id), ['a', 'x']);
  assert.deepEqual(box.ready(box.resolved(b, 'e1', ['a', 'x']), 0).map((o) => o.id), ['x']);
});

test('N10: an outbox survives a restart and never opens for another account', () => {
  const b = box.failed(box.enqueue(box.emptyOutbox('me'), add('a')), 'a', 5);
  assert.deepEqual(box.loadOutbox(box.saveOutbox(b), 'me'), b);
  assert.throws(() => box.loadOutbox(box.saveOutbox(b), 'other'), /another account/);
  assert.throws(() => box.loadOutbox('{"v":1,"account":"me"}', 'me'), /damaged/);
  assert.throws(() => box.loadOutbox('{broken', 'me'));
  assert.throws(() => box.emptyOutbox(''));
  assert.deepEqual(box.loadOutbox(null, 'me'), box.emptyOutbox('me'));
});

/** Small repeatable random numbers, so a failing run can be repeated. */
function random(seed) { let a = seed; return () => { a = (a * 1664525 + 1013904223) >>> 0; return a / 2 ** 32; }; }

test('N06, N07: 400 random runs with lost replies, restarts and undo end at the same chapter on phone and server', () => {
  for (let seed = 1; seed <= 400; seed++) {
    const r = random(seed); let b = box.emptyOutbox('me'); let local = []; const server = []; let stack = emptyUndo(); let now = 0; let expected = 100; const effects = new Map();
    for (let i = 0; i < 60; i++) {
      now += Math.floor(r() * 3000); const pick = r();
      if (pick < 0.5) { const op = makeOperation({ entryId: 'e1', type: 'add', value: 1, at: now }); local = addOperation(local, op); b = box.enqueue(b, op); stack = remember(stack, op.id, now); expected += 1; effects.set(op.id, 1); }
      else if (pick < 0.65) { const t = takeBack(stack, now); stack = t.stack; if (t.action) { const op = makeOperation({ entryId: 'e1', type: 'undo', targetId: t.action, at: now }); local = addOperation(local, op); b = box.enqueue(b, op); expected -= effects.get(t.action); } }
      else if (pick < 0.75) b = box.loadOutbox(box.saveOutbox(b), 'me');
      else for (const op of box.ready(b, now)) { const x = r(); if (x < 0.35) { b = box.failed(b, op.id, now); continue; } server.push(op); if (x < 0.6) { b = box.failed(b, op.id, now); } else b = box.confirmed(b, op.id); }
    }
    for (let guard = 0; b.items.length && guard < 500; guard++) for (const op of box.ready(box.tryNow(b), now)) { server.push(op); b = box.confirmed(b, op.id); }
    assert.equal(chapterAfter(100, local), expected, `phone, seed ${seed}`);
    assert.equal(chapterAfter(100, server), expected, `server, seed ${seed}`);
  }
});
