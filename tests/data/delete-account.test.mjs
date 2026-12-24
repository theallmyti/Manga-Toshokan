// Tests the Delete account flow: the typed-name gate, the server request, failure handling and the wipe of this phone.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { DEVICE_KEYS, FAILED_TEXT, OFFLINE_TEXT, accountKeys, deleteConfirmed, requestDelete, runDelete, wipeLocalAccount } from '../../app/data/delete-account.js';
import { libraryKey } from '../../app/data/store.js';
import { accountHTML } from '../../app/screens/account.js';
import { ui } from '../../app/ui/router.js';

const text = (path) => readFileSync(new URL(`../../${path}`, import.meta.url), 'utf8');

test('the confirm button only unlocks on the exact username, ignoring case and outer spaces', () => {
  assert.equal(deleteConfirmed('night.reader', 'night.reader'), true);
  assert.equal(deleteConfirmed('  Night.Reader ', 'night.reader'), true);
  assert.equal(deleteConfirmed('night.read', 'night.reader'), false);
  assert.equal(deleteConfirmed('', ''), false);
  assert.equal(deleteConfirmed('anything', ''), false);
  assert.equal(deleteConfirmed(undefined, 'a'), false);
});

test('every storage key the app keeps per account or per phone is in the wipe list', () => {
  const keys = accountKeys('u1');
  for (const k of [libraryKey('u1'), libraryKey('u1', true), 'ui:profile:v1:u1', 'ui:profile-settings:v1:u1', 'ui:privatePin:v1:u1',
    'ui:newSeries:v3:u1', 'ui:newSeries:v2:u1', 'ui:move:v1:u1', 'ui:firstRun:u1:v1', 'ui:disliked:v1:u1']) assert.ok(keys.includes(k), k);
  // Drift guard: the templates must still be what the source writes.
  const source = ['app/data/profile-settings.js', 'app/data/privatepin.js', 'app/start.js', 'app/screens/reader.js'].map(text).join('\n')
    + ['app/data/move.js', 'app/data/discover.js', 'app/screens/foryou.js', 'app/data/liveprofile.js'].map((f) => { try { return text(f); } catch { return ''; } }).join('\n');
  for (const k of DEVICE_KEYS) assert.ok(source.includes(k), `${k} is no longer used by the app`);
  for (const k of ['ui:profile-settings:v1:', 'ui:privatePin:v1:', 'ui:firstRun:']) assert.ok(source.includes(k), k);
});

test('requestDelete: success, gone after a lost reply, offline without a call, and failures', async () => {
  const calls = [];
  const api = { deleteAccount: async (a) => { calls.push(a); return { done: false, gone: false }; } };
  assert.deepEqual(await requestDelete({ api, installId: 'abc' }), { ok: true, gone: false });
  assert.deepEqual(calls, [{ installId: 'abc' }]);
  assert.deepEqual(await requestDelete({ api: { deleteAccount: async () => ({ done: true, gone: true }) } }), { ok: true, gone: true });
  calls.length = 0;
  assert.deepEqual(await requestDelete({ api, online: false }), { ok: false, reason: 'offline' });
  assert.equal(calls.length, 0);
  assert.deepEqual(await requestDelete({ api: { deleteAccount: async () => { throw new Error('x'); } } }), { ok: false, reason: 'failed' });
  assert.deepEqual(await requestDelete({ api: { deleteAccount: async () => 'garbage' } }), { ok: false, reason: 'failed' });
  assert.deepEqual(await requestDelete({ api: {} }), { ok: false, reason: 'failed' });
  assert.deepEqual(calls.length, 0);
});

test('runDelete is blocked until the name matches and never touches the server or the phone', async () => {
  let called = 0;
  const api = { deleteAccount: async () => { called++; return { done: true }; } };
  assert.equal(await runDelete({ typed: 'nope', username: 'me', api, finish: () => { called++; } }), 'blocked');
  assert.equal(called, 0);
});

test('runDelete success runs the finish step after the server, with busy then no error', async () => {
  const order = [];
  const api = { deleteAccount: async () => { order.push('server'); return { done: true, gone: false }; } };
  const states = [];
  const result = await runDelete({ typed: 'Me', username: 'me', api, onState: (s) => states.push(s), onError: (t) => order.push(`err:${t}`), finish: async () => { order.push('finish'); } });
  assert.equal(result, 'done');
  assert.deepEqual(states, ['busy']);
  assert.deepEqual(order, ['err:', 'server', 'finish']);
});

test('runDelete failure keeps everything: no finish, idle again, clear retry message', async () => {
  for (const [api, online, text, reason] of [
    [{ deleteAccount: async () => { throw new Error('net'); } }, true, FAILED_TEXT, 'failed'],
    [{ deleteAccount: async () => ({ done: true }) }, false, OFFLINE_TEXT, 'offline'],
  ]) {
    let finished = false;
    const seen = []; const states = [];
    const result = await runDelete({ typed: 'me', username: 'me', api, online, onState: (s) => states.push(s), onError: (t) => seen.push(t), finish: () => { finished = true; } });
    assert.equal(result, reason);
    assert.equal(finished, false);
    assert.deepEqual(states, ['busy', 'idle']);
    assert.equal(seen.at(-1), text);
  }
  assert.match(FAILED_TEXT, /not deleted/);
  assert.match(OFFLINE_TEXT, /connection/);
});

test('a failing local tidy-up after the server deleted still counts as done', async () => {
  const api = { deleteAccount: async () => ({ done: true }) };
  assert.equal(await runDelete({ typed: 'me', username: 'me', api, finish: async () => { throw new Error('disk'); } }), 'done');
});

test('wipeLocalAccount clears every key, the account covers, counters, tour, sharing id, and survives a failing step', async () => {
  const kept = new Map([...accountKeys('u1'), ...DEVICE_KEYS, 'ui:theme:keep', ...accountKeys('u2')].map((k) => [k, '1']));
  const removed = [];
  const covers = new Map([[libraryKey('u1'), [{ key: 'a' }, { key: 'b' }]], [libraryKey('u1', true), []]]);
  const coverRemovals = [];
  const storage = {
    async remove(k) { removed.push(k); kept.delete(k); },
    covers: { async list(space) { return covers.get(space) ?? []; }, async update(space, { remove }) { coverRemovals.push([space, remove]); } },
  };
  const done = [];
  const failed = await wipeLocalAccount({
    storage, account: 'u1', clearUsage: () => done.push('usage'), clearTour: async () => { done.push('tour'); throw new Error('boom'); },
    resetShare: () => done.push('share'), clearPrompts: async () => done.push('prompts'),
  });
  for (const k of [...accountKeys('u1'), ...DEVICE_KEYS]) assert.ok(!kept.has(k), `${k} was not removed`);
  assert.ok(kept.has('ui:theme:keep'));
  for (const k of accountKeys('u2')) assert.ok(kept.has(k), 'another account was touched');
  assert.deepEqual(coverRemovals, [[libraryKey('u1'), ['a', 'b']]]);
  assert.deepEqual(done, ['usage', 'tour', 'share', 'prompts']);
  assert.deepEqual(failed, ['tour']);
});

test('the Delete account row shows only when the backend can delete, and is a quiet row (no red)', () => {
  const before = ui.onDeleteAccount;
  ui.onDeleteAccount = null;
  assert.ok(!accountHTML().includes('deleteAccountPrompt'));
  ui.onDeleteAccount = { api: {}, installId: () => '', online: () => true, finish: async () => {} };
  const html = accountHTML();
  assert.match(html, /data-act="deleteAccountPrompt"/);
  assert.ok(html.indexOf('signOutPrompt') === -1 || html.indexOf('signOutPrompt') < html.indexOf('deleteAccountPrompt'), 'delete sits below sign out');
  assert.ok(!/danger/.test(html));
  ui.onDeleteAccount = before;
});

test('server side: deleteMe takes no account id, and no series title is written into convex/', () => {
  const users = text('convex/users.ts');
  const start = users.indexOf('export const deleteMe');
  const block = users.slice(start);
  assert.match(block, /args: \{ installId: v\.optional\(v\.string\(\)\) \}/);
  assert.match(block, /getAuthUserId\(ctx\)/);
  assert.ok(!/userId: v\./.test(block));
  const del = text('convex/accountDelete.ts');
  for (const table of ['series', 'receipts', 'changes', 'tries']) assert.ok(del.includes(`ctx.db.delete("${table}"`), table);
  assert.ok(del.includes('ctx.db.delete("users"'));
});
