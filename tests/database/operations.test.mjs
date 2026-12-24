// Replay, conflicts, bounds, Trash and complete account deletion in PostgreSQL.
import test from 'node:test';
import assert from 'node:assert/strict';
import { chapterAfter } from '../../app/core/progress.js';
import { A, B, S1, S2, actor, database, op, pull, push } from './helpers.mjs';

test('seven taps from two devices survive lost replies, and undo replays only its target', async (t) => {
  const db = await database(t);
  const first = actor(db, 'authenticated', A, S1);
  const second = actor(db, 'authenticated', A, S2);
  const other = actor(db, 'authenticated', B);
  await push(first, op('create', 'series', 'create', { entry: { title: 'Seven taps', chapter: 10.125 } }));
  await push(other, op('create', 'series', 'create', { entry: { title: 'Different owner', chapter: 40 } }));
  await push(other, op('foreign-tap', 'series', 'add', { value: 1 }));
  assert.equal((await push(first, op('foreign-undo', 'series', 'undo', { targetId: 'foreign-tap' }))).conflict, true);
  const initial = await pull(first);
  const ordered = [];
  for (let n = 1; n <= 7; n++) {
    const operation = op(`tap-${n}`, 'series', 'add', { value: 1, targetId: null, version: 1 });
    ordered.push(operation);
    // The transaction commits but the first reply is discarded. The same ID is resent.
    await push(n % 2 ? first : second, operation);
    assert.deepEqual(await push(n % 2 ? first : second, operation), { ok: true });
  }
  const reading = await pull(first, initial.cursor);
  assert.equal(reading.changes[0].entry.chapter, 17.125);
  assert.deepEqual(reading.changes[0].applied, ordered.map(({ id }) => id));
  assert.equal((await pull(other)).changes[0].entry.chapter, 41);
  await assert.rejects(push(first, { ...ordered[0], value: 2 }), { code: '22023', message: 'Operation ID reused' });

  const staleSet = op('absolute', 'series', 'set', { value: 50, targetId: null, version: 1 });
  assert.equal((await push(second, staleSet)).entry.chapter, 17.125);
  ordered.push({ ...staleSet, version: 8, after: 'tap-7' });
  assert.deepEqual(await push(second, ordered.at(-1)), { ok: true });
  ordered.push(op('later-tap', 'series', 'add', { value: 1 }), op('undo-one', 'series', 'undo', { targetId: 'tap-1' }));
  await push(first, ordered.at(-2));
  await push(second, ordered.at(-1));
  assert.equal((await pull(first)).changes[0].entry.chapter, 51);
  const undoSet = op('undo-absolute', 'series', 'undo', { targetId: 'absolute' });
  await push(first, undoSet);
  await push(second, undoSet);
  assert.equal((await pull(first)).changes[0].entry.chapter, chapterAfter(10.125, [...ordered, undoSet]));
  assert.equal((await pull(second)).changes[0].entry.chapter, 17.125);
  assert.deepEqual((await db.query('select id from public.operations where user_id=$1 and undone order by id', [A])).rows,
    [{ id: 'absolute' }, { id: 'tap-1' }]);
});

test('version conflicts and invalid combined operations commit neither progress nor receipts', async (t) => {
  const db = await database(t);
  const first = actor(db, 'authenticated', A, S1);
  const second = actor(db, 'authenticated', A, S2);
  await push(first, op('create', 'series', 'create', { entry: { title: 'Original', chapter: 4 } }));
  await push(first, op('create-else', 'different', 'create', { entry: { title: 'Separate' } }));
  await push(second, op('other-tap', 'different', 'add', { value: 1 }));
  await push(first, op('tap', 'series', 'add', { value: 1 }));
  assert.equal((await push(second, op('wrong-target', 'series', 'undo', { targetId: 'other-tap' }))).conflict, true);
  const before = await pull(first);
  const edit = op('combined', 'series', 'edit', { version: 1, patch: { title: 'New title' } });
  edit.progress = { id: edit.id, entryId: edit.entryId, at: edit.at, type: 'set', value: 29 };
  assert.equal((await push(second, edit)).entry.chapter, 5);
  await assert.rejects(push(second, { ...edit, version: 2, patch: { url: 'javascript:bad' } }), { code: '23514' });
  assert.deepEqual(await pull(first, before.cursor), { changes: [], cursor: before.cursor });
  assert.deepEqual(await push(second, { ...edit, version: 2 }), { ok: true });
  const result = await pull(first, before.cursor);
  assert.equal(result.changes[0].entry.title, 'New title');
  assert.equal(result.changes[0].entry.chapter, 29);
  assert.deepEqual(result.changes[0].applied, ['combined']);
  await push(first, op('delete-now', 'series', 'delete', { version: 3 }));
  assert.deepEqual(await push(second, { ...edit, version: 2 }), { ok: true });
  await push(first, op('recreate', 'series', 'create', { version: 4, entry: { title: 'Replacement', chapter: 80 } }));
  assert.equal((await push(second, op('undo-incarnation', 'series', 'undo', { targetId: 'tap' }))).conflict, true);
  assert.equal((await pull(first)).changes.find(({ id }) => id === 'series').entry.chapter, 80);
});

test('case-folded uniqueness accepts just one of two submitted claims and enforces username rules', async (t) => {
  const db = await database(t);
  const first = actor(db, 'authenticated', A);
  const second = actor(db, 'authenticated', B);
  const sql = 'select public.save_profile($1, $2)';
  const attempts = await Promise.allSettled([first(sql, ['First', 'Shared.Name']), second(sql, ['Second', 'shared.name'])]);
  assert.equal(attempts.filter(({ status }) => status === 'fulfilled').length, 1);
  assert.equal(attempts.find(({ status }) => status === 'rejected').reason.code, '23505');
  for (const name of ['ab', 'a..b', '.reader', 'reader-', '名見', 'x'.repeat(25)]) {
    await assert.rejects(second(sql, ['Name', name]), { code: '23514' });
  }
});

test('hostile text stays literal, text/list/row limits apply, and the AI key is refused', async (t) => {
  const db = await database(t);
  const owner = actor(db, 'authenticated', A);
  const hostilities = "<script>alert('X')</script>'); DROP TABLE public.series_entries; --";
  await push(owner, op('create', 'series', 'create', { entry: { title: hostilities, aliases: ['<img src=x>'] } }));
  assert.equal((await pull(owner)).changes[0].entry.title, hostilities);
  for (const fields of [{ title: 'x'.repeat(301) }, { aliases: Array(21).fill('word') },
    { cover: 'data:text/html,bad' }, { url: 'https://reader.example@other.example' }]) {
    await assert.rejects(push(owner, op('invalid', 'bad', 'create', { entry: { title: 'Test', ...fields } })));
  }
  await assert.rejects(push(owner, op('secret', null, 'settings', { patch: { aiKey: 'phone-only' } })), { code: '22023' });
  await assert.rejects(push(owner, op('guess', null, 'settings', { patch: { quiet: { on: true, start: 0, end: 1440 } } })), { code: '22023' });
  assert.deepEqual(await push(owner, op('pref', null, 'settings', { patch: { blurredSearch: null, theme: 'light' } })), { ok: true });
  await db.query(`insert into public.series_entries (user_id,id,title,status,added_at,updated_at,version)
    select $1, 'fixture-' || i, 'Fixture', 'reading', now(), now(), 1 from generate_series(1,1999) as i`, [A]);
  await assert.rejects(push(owner, op('over-cap', 'over-cap', 'create', { entry: { title: 'Too many' } })), { code: '54000' });
  assert.equal((await db.query("select count(*) as n from public.operations where id in ('invalid','secret','guess','over-cap')")).rows[0].n, 0);
});

test('Trash cleanup is service-only and account deletion cascades through all owned records', async (t) => {
  const db = await database(t);
  const owner = actor(db, 'authenticated', A);
  const other = actor(db, 'authenticated', B);
  const service = actor(db, 'service_role');
  const day = 86_400_000;
  for (const [id, age] of [['old-trash', 31], ['new-trash', 29]]) {
    await push(owner, op(`create-${id}`, id, 'create', { entry: { title: id, trashedAt: Date.now() - age * day } }));
  }
  await push(other, op('other-create', 'keep', 'create', { entry: { title: 'Other library stays' } }));
  await owner("select public.save_profile('Reader', 'profile')");
  await push(owner, op('pref', null, 'settings', { patch: { theme: 'dark' } }));
  const [{ proof }] = await service("select public.issue_private_proof($1,$2,'signin') as proof", [A, S1]);
  await owner('select public.try_private_unlock($1)', [proof]);
  await service("select public.issue_private_proof($1,$2,'signin')", [A, S1]);
  const before = await pull(owner);
  await assert.rejects(owner('select public.clear_old_trash()'), { code: '42501' });
  assert.deepEqual(await service('select public.clear_old_trash() as count'), [{ count: 1 }]);
  const after = await pull(owner, before.cursor);
  assert.equal(after.changes[0].id, 'old-trash');
  assert.equal(after.changes[0].entry, null);
  assert.deepEqual(await owner('select id from public.series_entries'), [{ id: 'new-trash' }]);
  const [{ key: source }] = await service("select public.record_source($1,'new-trash','Site','',1) as key", [A]);
  await service("select public.record_sighting($1,'new-trash',$2,1)", [A, source]);
  await service("select public.propose_match($1,'new-trash','Site','https://reader.example/a','Candidate')", [A]);
  const [{ key: discovery }] = await service("select public.record_discovery($1,'Candidate','https://reader.example/b') as key", [A]);
  await owner('select public.give_discovery_feedback($1, true)', [discovery]);
  await db.query('delete from auth.users where id=$1', [A]);
  for (const table of ['public.profiles', 'public.settings', 'public.series_entries', 'public.progress', 'public.operations',
    'public.source_links', 'public.sightings', 'public.match_candidates', 'public.discoveries', 'public.feedback',
    'public.private_unlocks', 'library_internal.private_proofs', 'library_internal.private_grants',
    'library_internal.library_clocks', 'library_internal.entry_versions', 'library_internal.legacy_imports']) {
    assert.equal((await db.query(`select count(*) as n from ${table} where user_id=$1`, [A])).rows[0].n, 0, table);
  }
  assert.equal((await pull(other)).changes[0].entry.title, 'Other library stays');
});
