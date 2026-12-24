// Legacy copy, complete error reports, repeatability and safe rollback.
import test from 'node:test';
import assert from 'node:assert/strict';
import { parseChapter } from '../../app/core/chapters.js';
import { readStatus } from '../../app/core/status.js';
import { A, actor, database, migrate, migrations, op, pull, push, script } from './helpers.mjs';

const statuses = ['ongoing', 'Ongoing', 'Completed', 'Season 1 Ended', 'Season 2 Ended',
  'Season 2 ended', 'Season 1 completed', 'Axed'];

/** Loads the historical text chapter and zone-less date layout into the legacy tables. */
async function legacyFixture(db) {
  await db.exec(`
    alter table public.manga alter column chapter drop default;
    alter table public.manga alter column chapter type text using chapter::text;
    alter table public.manga alter column created_at type timestamp using created_at at time zone 'UTC';
    alter table public.manga alter column last_checked_at type timestamp using last_checked_at at time zone 'UTC';
    alter table public.chapters alter column release_date type timestamp using release_date at time zone 'UTC';
  `);
  await db.query(`
    insert into public.manga (id,user_id,title,status,chapter,url,cover_url,source,mangadex_id,
      created_at,last_known_chapter,last_checked_at)
    select n,$1,case when n=1 then $3 else 'Story ' || n end,($2::text[])[(n-1)%8+1],
      case when n%2=0 then ' 00012.125 ' else '12' end,
      'https://reader.example/' || n, 'https://images.example/' || n, 'Legacy site', 'external-' || n,
      timestamp '2026-11-18 10:11:12',case when n%2=0 then '14.5' end,timestamp '2026-11-20 06:00:00'
    from generate_series(1,291) as n
  `, [A, statuses, "<script>alert('literal')</script>"]);
  await db.exec(`
    insert into public.chapters (manga_id,chapter_number,title,release_date)
      select n, '13.125', 'Sighted ' || n, timestamp '2026-11-19 10:11:12'
      from generate_series(1,139) as n;
    set timezone to 'America/New_York';
  `);
}

/** Reads a deterministic fingerprint of the exact untouched legacy source rows. */
async function fingerprint(db) {
  return (await db.query(`select
    (select md5(string_agg(m::text, '' order by m.id)) from public.manga m) as entries,
    (select md5(string_agg(c::text, '' order by c.id)) from public.chapters c) as sightings`)).rows;
}

test('291 entries and 139 sightings move, undo and move again without touching the old tables', async (t) => {
  const db = await database(t, { old: true });
  const service = actor(db, 'service_role');
  const owner = actor(db, 'authenticated', A);
  await legacyFixture(db);
  await push(owner, op('native', 'native', 'create', { entry: { title: 'Preexisting new library' } }));
  const old = await fingerprint(db);
  const expected = { entries: 291, sightings: 139, createdEntries: 291, createdSightings: 139 };
  assert.deepEqual(await service('select public.move_old_library(291,139) as result'), [{ result: expected }]);
  assert.deepEqual(await service('select public.move_old_library(291,139) as result'),
    [{ result: { ...expected, createdEntries: 0, createdSightings: 0 } }]);
  const { rows } = await db.query(`select i.legacy_id,e.title,e.id,e.status,e.season,e.cover,p.chapter,s.latest_chapter,
    s.external_id,s.checked_at,extract(epoch from e.added_at) as added,extract(epoch from c.released_at) as released
    from library_internal.legacy_imports i join public.series_entries e on e.user_id=i.user_id and e.id=i.entry_id
    join public.progress p on p.user_id=i.user_id and p.entry_id=i.entry_id
    join public.source_links s on s.user_id=i.user_id and s.entry_id=i.entry_id
    left join public.sightings c on c.user_id=i.user_id and c.entry_id=i.entry_id
    order by i.legacy_id::int`);
  assert.equal(rows.length, 291);
  assert.equal(rows.filter(({ released }) => released !== null).length, 139);
  assert.equal(rows[0].title, "<script>alert('literal')</script>");
  assert.equal(rows[0].cover, 'https://images.example/1');
  assert.equal(rows[0].external_id, 'external-1');
  assert.equal(rows[0].checked_at, null);
  assert.equal(Number(rows[1].latest_chapter), 14.5);
  assert.equal(Number(rows[0].added) * 1000, Date.parse('2026-11-18T10:11:12Z'));
  assert.equal(Number(rows[0].released) * 1000, Date.parse('2026-11-19T10:11:12Z'));
  for (const [index, row] of rows.entries()) {
    assert.deepEqual({ status: row.status, season: row.season }, readStatus(statuses[index % 8]), row.legacy_id);
    assert.equal(Number(row.chapter), parseChapter(index % 2 ? ' 00012.125 ' : '12'), row.legacy_id);
  }
  const snapshot = await pull(owner);
  assert.deepEqual(await service('select public.undo_old_library() as result'), [{ result: 291 }]);
  assert.deepEqual(await owner('select id from public.series_entries'), [{ id: 'native' }]);
  assert.equal((await pull(owner, snapshot.cursor)).changes.filter(({ entry }) => entry === null).length, 291);
  assert.deepEqual(await service('select public.undo_old_library() as result'), [{ result: 0 }]);
  assert.deepEqual(await service('select public.move_old_library() as result'), [{ result: expected }]);
  assert.deepEqual(await fingerprint(db), old);
  const [{ entry_id: imported }] = (await db.query("select entry_id from library_internal.legacy_imports where legacy_id='1'")).rows;
  await service("select public.record_source($1,$2,'Legacy site','https://reader.example/1',15)", [A, imported]);
  await assert.rejects(service('select public.undo_old_library()'), /imported series has changed/);
  assert.equal((await pull(owner)).changes.find(({ id }) => id === imported).entry.sources[0].chapter, 15);
});

test('all malformed legacy rows are named, the move is atomic, and an altered import cannot be erased by undo', async (t) => {
  const db = await database(t, { old: true });
  await legacyFixture(db);
  const service = actor(db, 'service_role');
  const owner = actor(db, 'authenticated', A);
  await assert.rejects(service('select public.move_old_library(290,139)'), /counts do not match/);
  await db.exec("update public.manga set chapter='Season 2 17' where id=2; update public.manga set status='Mystery' where id=290");
  const [{ id: chapterId }] = (await db.query("update public.chapters set chapter_number='twelve' where manga_id=12 returning id")).rows;
  await assert.rejects(service('select public.move_old_library()'), (error) => {
    assert.equal(error.message, 'Unreadable legacy library rows');
    const problems = JSON.parse(error.detail).map(({ table, id, field }) => [table, id, field]);
    assert.ok(problems.some((record) => JSON.stringify(record) === JSON.stringify(['manga', '2', 'chapter'])));
    assert.ok(problems.some((record) => JSON.stringify(record) === JSON.stringify(['manga', '290', 'status'])));
    assert.ok(problems.some((record) => JSON.stringify(record) === JSON.stringify(['chapters', chapterId, 'chapter number'])));
    return true;
  });
  assert.deepEqual(await pull(owner), { cursor: 0, changes: [] });
  await db.exec("update public.manga set chapter='12.125' where id=2; update public.manga set status='Ongoing' where id=290; update public.chapters set chapter_number='13.125' where manga_id=12");
  await service('select public.move_old_library()');
  const first = (await pull(owner)).changes[0];
  await push(owner, op('later-entry-edit', first.id, 'edit', { version: first.version, patch: { title: 'User addition' } }));
  await assert.rejects(service('select public.undo_old_library()'), /imported series has changed/);
  assert.equal((await pull(owner)).changes.length, 291);
  assert.equal((await pull(owner)).changes.find(({ id }) => id === first.id).entry.title, 'User addition');
});

test('all numbered undo scripts and reapplication preserve the old database', async (t) => {
  const db = await database(t, { old: true });
  await db.query("insert into public.manga (user_id,title) values ($1,'Legacy remains')", [A]);
  const old = await fingerprint(db);
  await actor(db, 'service_role')('select public.move_old_library(1,0)');
  for (const file of [...migrations].reverse()) await migrate(db, await script(`${file}.undo`));
  assert.equal((await db.query("select to_regclass('public.series_entries') as entries")).rows[0].entries, null);
  assert.deepEqual(await fingerprint(db), old);
  for (const file of migrations) await migrate(db, await script(file));
  assert.deepEqual(await actor(db, 'service_role')('select public.move_old_library(1,0) as result'),
    [{ result: { entries: 1, sightings: 0, createdEntries: 1, createdSightings: 0 } }]);
});
