// The profile picture follows the account between phones.
import test from 'node:test';
import assert from 'node:assert/strict';
import { syncPhoto } from '../../app/data/photosync.js';

/** A server and one phone's record. Input: the server's picture and the record. */
function setup(held, record) {
  const state = { held, record };
  const api = { loadPhoto: async () => state.held, savePhoto: async (p) => { state.held = p; } };
  return { state, run: () => syncPhoto({ api, read: async () => state.record, write: async (v) => { state.record = v; } }) };
}

test('a new phone takes the server picture, and an old picture goes up once', async () => {
  const fresh = setup('A', null);
  assert.equal(await fresh.run(), 'A');
  assert.equal(fresh.state.record.photo, 'A');
  const first = setup(null, { photo: 'B' });
  assert.equal(await first.run(), 'B');
  assert.equal(first.state.held, 'B');
});

test('a change made here wins until sent, and a removal reaches other phones', async () => {
  const changed = setup('A', { photo: 'C', photoWaiting: true });
  assert.equal(await changed.run(), 'C');
  assert.equal(changed.state.held, 'C');
  assert.equal(changed.state.record.photoWaiting, false);
  const other = setup('', { photo: 'C' });
  assert.equal(await other.run(), '');
});
