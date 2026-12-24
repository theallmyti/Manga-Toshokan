// Account isolation, grants, private proofs and the server wait ladder.
import test from 'node:test';
import assert from 'node:assert/strict';
import { A, B, S1, S2, actor, database, op, pull, push } from './helpers.mjs';

const denied = { code: '42501' };
const readTables = ['profiles', 'settings', 'series_entries', 'progress', 'source_links', 'sightings',
  'match_candidates', 'discoveries', 'feedback'];
const internalTables = ['operations', 'private_unlocks'];
const serverTables = ['entry_versions', 'library_clocks', 'legacy_imports', 'private_proofs', 'private_grants'];

/** Calls a one-column RPC and unwraps its result. */
async function value(read, sql, params = []) { return (await read(sql, params))[0].result; }

/** Creates two series and a checker row, candidate, and discovery for the first account. */
async function seed(owner, other, service) {
  await push(owner, op('create-a', 'series-a', 'create', { entry: { title: 'Visible to its owner', chapter: 5 } }));
  await push(other, op('create-b', 'series-b', 'create', { entry: { title: 'Other series' } }));
  await owner("select public.save_profile('Owner A', 'reader_a', true)");
  await other("select public.save_profile('Owner B', 'reader_b', false)");
  await push(owner, op('prefs-a', null, 'settings', { patch: { theme: 'dark' } }));
  const source = await value(service, "select public.record_source($1, 'series-a', 'Checker', 'https://reader.example/a', 9) as result", [A]);
  await service("select public.record_sighting($1, 'series-a', $2, 9.1)", [A, source]);
  const match = await value(service, "select public.propose_match($1, 'series-a', 'Checker', 'https://reader.example/other', 'Candidate') as result", [A]);
  const discovery = await value(service, "select public.record_discovery($1, 'Discovery', 'https://reader.example/d') as result", [A]);
  await owner('select public.give_discovery_feedback($1, true)', [discovery]);
  return { source, match, discovery };
}

test('every table has forced RLS, no direct writes, and authenticated reads are owner-scoped', async (t) => {
  const db = await database(t);
  const anon = actor(db, 'anon');
  const owner = actor(db, 'authenticated', A);
  const other = actor(db, 'authenticated', B);
  const service = actor(db, 'service_role');
  await seed(owner, other, service);
  const { rows } = await db.query(`
    select n.nspname, c.relname, c.relrowsecurity, c.relforcerowsecurity from pg_class c
    join pg_namespace n on n.oid = c.relnamespace where c.relkind = 'r' and n.nspname in ('public', 'library_internal')
  `);
  assert.equal(rows.length, readTables.length + internalTables.length + serverTables.length);
  assert.ok(rows.every((r) => r.relrowsecurity && r.relforcerowsecurity));
  for (const table of readTables) {
    await assert.rejects(anon(`select * from public.${table}`), denied);
    await assert.rejects(service(`select * from public.${table}`), denied);
    assert.ok((await owner(`select user_id from public.${table}`)).some(({ user_id }) => user_id === A), table);
    assert.deepEqual(await other(`select user_id from public.${table} where user_id = $1`, [A]), [], table);
    await assert.rejects(owner(`insert into public.${table} default values`), denied);
    await assert.rejects(other(`update public.${table} set user_id = $1`, [A]), denied);
    await assert.rejects(owner(`delete from public.${table}`), denied);
    await assert.rejects(service(`truncate public.${table}`), denied);
  }
  for (const table of [...internalTables.map((name) => `public.${name}`), ...serverTables.map((name) => `library_internal.${name}`)]) {
    for (const request of [anon, owner, other, service]) await assert.rejects(request(`select * from ${table}`), denied);
    await assert.rejects(owner(`insert into ${table} default values`), denied);
  }
  const badFunctions = await db.query(`
    select p.proname from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname in ('public', 'library_internal') and not ('search_path=""' = any (coalesce(p.proconfig, '{}')))
  `);
  assert.deepEqual(badFunctions.rows, []);
});

test('anon and the wrong role cannot call any RPC, and owner RPCs cannot use another owner’s IDs', async (t) => {
  const db = await database(t);
  const anon = actor(db, 'anon');
  const owner = actor(db, 'authenticated', A);
  const other = actor(db, 'authenticated', B);
  const service = actor(db, 'service_role');
  const { source, match, discovery } = await seed(owner, other, service);
  const clientCalls = [
    ['public.save_profile($1, $2)', ['Name', 'someone']],
    ['public.apply_operation($1::jsonb)', [op('q', 'series-a', 'add', { value: 1 })]],
    ['public.pull_library()', []],
    ['public.try_private_unlock($1)', [S1]],
    ['public.lock_private($1)', [S1]],
    ['public.decide_match($1, $2, $3)', ['series-a', match, 'accepted']],
    ['public.give_discovery_feedback($1, $2)', [discovery, false]],
  ];
  for (const [call, args] of clientCalls) {
    await assert.rejects(anon(`select ${call}`, args), denied);
    await assert.rejects(service(`select ${call}`, args), denied);
  }
  const serverCalls = [
    ['public.issue_private_proof($1,$2,$3)', [A, S1, 'signin']],
    ["public.record_source($1,'series-a','Check','https://reader.example',1)", [A]],
    ["public.record_sighting($1, 'series-a', $2, 1)", [A, source]],
    ["public.propose_match($1,'series-a','Check','https://reader.example','Match')", [A]],
    ["public.record_discovery($1, 'Discovery', 'https://reader.example')", [A]],
    ['public.clear_old_trash()', []],
    ['public.move_old_library()', []],
    ['public.undo_old_library()', []],
  ];
  for (const [call, args] of serverCalls) {
    await assert.rejects(anon(`select ${call}`, args), denied);
    await assert.rejects(other(`select ${call}`, args), denied);
  }

  for (const [type, changes] of [['add', { value: 1 }], ['edit', { patch: { title: 'Attempt' } }], ['delete', {}]]) {
    assert.deepEqual(await push(other, op(`bad-${type}`, 'series-a', type, changes)), { conflict: true, entry: null });
  }
  assert.ok((await pull(other)).changes.every(({ id }) => id === 'series-b'));
  assert.equal(await value(other, "select public.decide_match('series-a',$1,'accepted') as result", [match]), false);
  assert.equal(await value(other, 'select public.give_discovery_feedback($1, false) as result', [discovery]), false);
  assert.deepEqual(await owner('select decision from public.match_candidates'), [{ decision: null }]);
  assert.deepEqual(await owner('select interested from public.feedback'), [{ interested: true }]);
  for (const [call, args] of serverCalls.slice(1, 4)) {
    await assert.rejects(service(`select ${call}`, [B, ...args.slice(1)]), denied);
  }
  await assert.rejects(service("select public.record_sighting($1, 'series-b', $2, 2)", [B, source]), denied);
  assert.equal(await value(owner, "select public.decide_match('series-a',$1,'accepted') as result", [match]), true);
  assert.deepEqual(await owner('select decision from public.match_candidates'), [{ decision: 'accepted' }]);
  assert.equal(await value(service, "select public.record_source($1,'series-a','Uncertain','https://reader.example/match',null,'match') as result", [A]), null);
  assert.equal((await owner('select id from public.source_links')).length, 1);
  assert.deepEqual(await owner('select url, check_state from public.series_entries'), [{ url: '', check_state: 'match' }]);
  const lastGood = await owner('select latest_chapter, checked_at from public.source_links');
  await service("select public.record_source($1,'series-a','Checker','https://reader.example/a',null,'failed')", [A]);
  assert.deepEqual(await owner('select latest_chapter, checked_at from public.source_links'), lastGood);

  const proof = await value(service, "select public.issue_private_proof($1,$2,'signin') as result", [A, S1]);
  assert.equal((await value(other, 'select public.try_private_unlock($1) as result', [proof])).ok, false);
  const grant = await value(owner, 'select public.try_private_unlock($1) as result', [proof]);
  assert.equal(grant.ok, true);
  await other('select public.lock_private($1)', [grant.token]);
  assert.equal(await value(owner, 'select library_internal.can_read_private($1) as result', [B]), false);
  const unlocked = actor(db, 'authenticated', A, S1, grant.token);
  assert.equal(await value(unlocked, 'select library_internal.can_read_private($1) as result', [A]), true);
});

test('a private entry and every child are hidden without a live session-bound grant', async (t) => {
  const db = await database(t);
  const owner = actor(db, 'authenticated', A);
  const other = actor(db, 'authenticated', B);
  const service = actor(db, 'service_role');
  await seed(owner, other, service);
  const original = await pull(owner);
  const hidden = op('privatize', 'series-a', 'edit', { patch: { private: true },
    version: original.changes.find(({ id }) => id === 'series-a').version });
  assert.deepEqual(await push(owner, hidden), { ok: true });
  const locked = await pull(owner, original.cursor);
  assert.deepEqual(locked.changes, [{ id: 'series-a', version: hidden.version + 1, entry: null, hidden: true, applied: [] }]);
  assert.doesNotMatch(JSON.stringify(locked), /Visible to its owner|Candidate|progress/);
  for (const table of ['series_entries', 'progress', 'source_links', 'sightings', 'match_candidates']) {
    assert.deepEqual(await owner(`select * from public.${table}`), []);
  }
  assert.deepEqual(await push(owner, op('private-edit', 'series-a', 'edit', { patch: { title: 'Local' } })),
    { conflict: true, entry: null });
  const proof = await value(service, "select public.issue_private_proof($1,$2,'signin') as result", [A, S1]);
  const anotherSession = actor(db, 'authenticated', A, S2);
  assert.equal((await value(anotherSession, 'select public.try_private_unlock($1) as result', [proof])).ok, false);
  const grant = await value(owner, 'select public.try_private_unlock($1) as result', [proof]);
  assert.equal((await value(owner, 'select public.try_private_unlock($1) as result', [proof])).ok, false);
  assert.equal((await pull(anotherSession, null, grant.token)).changes.find(({ id }) => id === 'series-a').hidden, true);
  const unlocked = actor(db, 'authenticated', A, S1, grant.token);
  for (const table of ['series_entries', 'progress', 'source_links', 'sightings', 'match_candidates']) {
    assert.equal((await unlocked(`select * from public.${table}`)).length, 1);
  }
  assert.equal((await pull(owner, null, grant.token)).changes.find(({ id }) => id === 'series-a').entry.title, 'Visible to its owner');
  await db.query("update library_internal.private_grants set expires_at = clock_timestamp() - interval '1 second' where token = $1", [grant.token]);
  assert.deepEqual(await unlocked('select * from public.series_entries'), []);
  await owner('select public.lock_private($1)', [grant.token]);
  assert.equal((await db.query('select count(*) as n from library_internal.private_grants')).rows[0].n, 0);
});

test('server lockouts persist across sessions and follow the core ladder, including recovery', async (t) => {
  const db = await database(t);
  const owner = actor(db, 'authenticated', A);
  const otherDevice = actor(db, 'authenticated', A, S2);
  const service = actor(db, 'service_role');
  const wrong = 'select public.try_private_unlock() as result';
  assert.equal((await value(owner, wrong)).triesLeft, 2);
  assert.equal((await value(otherDevice, wrong)).triesLeft, 1);
  let wait = await value(owner, wrong);
  for (const minutes of [5, 15, 30, 1440, 1440]) {
    assert.equal(wait.triesLeft, 0);
    assert.ok(Math.abs(Date.parse(wait.waitUntil) - Date.now() - minutes * 60_000) < 1500);
    assert.deepEqual(await value(otherDevice, wrong), wait);
    await db.query("update public.private_unlocks set locked_until = clock_timestamp() - interval '1 second' where user_id = $1", [A]);
    wait = await value(otherDevice, wrong);
  }
  const freshProof = await value(service, "select public.issue_private_proof($1,$2,'signin') as result", [A, S1]);
  assert.equal((await value(owner, 'select public.try_private_unlock($1) as result', [freshProof])).ok, false);
  const recovery = await value(service, "select public.issue_private_proof($1,$2,'email_code') as result", [A, S1]);
  assert.equal((await value(owner, 'select public.try_private_unlock($1) as result', [recovery])).ok, true);
  assert.equal((await value(otherDevice, wrong)).triesLeft, 2);
});

test('removing the entry policy makes the owner visibility regression check fail', async (t) => {
  const db = await database(t);
  const owner = actor(db, 'authenticated', A);
  await push(owner, op('create', 'one', 'create', { entry: { title: 'Expected' } }));
  /** The visibility assertion shared by the healthy and deliberately broken policy. */
  async function assertOwnerCanRead() {
    assert.deepEqual(await owner('select title from public.series_entries'), [{ title: 'Expected' }]);
  }
  await assertOwnerCanRead();
  await db.exec('drop policy library_own_entries on public.series_entries');
  await assert.rejects(assertOwnerCanRead, { name: 'AssertionError' });
});
