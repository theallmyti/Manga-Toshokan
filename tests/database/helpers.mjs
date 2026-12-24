// PGlite fixture setup. Every request runs with a role and transaction-local gateway claims.
import { PGlite } from '@electric-sql/pglite';
import { readFile } from 'node:fs/promises';

export const A = '10000000-0000-4000-8000-000000000001';
export const B = '10000000-0000-4000-8000-000000000002';
export const S1 = '20000000-0000-4000-8000-000000000001';
export const S2 = '20000000-0000-4000-8000-000000000002';

export const migrations = ['001_library', '002_library_rpc', '003_move_old_library'];

/** Reads a migration or shim within the allowed database directory. */
export async function script(name) {
  return readFile(new URL(`../../database/${name}.sql`, import.meta.url), 'utf8');
}

/** Applies a migration as a non-superuser owner to exercise FORCE RLS on the RPC path. */
export async function migrate(db, sql) {
  await db.exec(`set role library_test_owner;\n${sql}\nreset role;`);
}

/** Initializes a disposable in-memory Postgres instance and two synthetic accounts. */
export async function database(t, { old = false } = {}) {
  const db = await PGlite.create();
  t.after(() => db.close());
  await db.exec(await script('test-supabase'));
  await db.exec(`
    create role library_test_owner nologin nobypassrls;
    grant usage, create on schema public to library_test_owner;
    grant usage on schema auth to library_test_owner;
    grant select, references on auth.users to library_test_owner;
    do $$ begin execute format('grant create on database %I to library_test_owner', current_database()); end $$;
  `);
  if (old) await migrate(db, await readFile(new URL('../../supabase_schema.sql', import.meta.url), 'utf8'));
  for (const file of migrations) await migrate(db, await script(file));
  await db.query('insert into auth.users values ($1), ($2)', [A, B]);
  return db;
}

/** Runs as a simulated Supabase identity, then clears the transaction-local role and claims. */
export function actor(db, role, account = null, session = S1, privateAccess = null) {
  if (!['anon', 'authenticated', 'service_role'].includes(role)) throw new Error('Unknown test role');
  return (sql, params = []) => db.transaction(async (tx) => {
    await tx.exec(`set local role ${role}`);
    await tx.query("select set_config('request.jwt.claims', $1, true), set_config('request.headers', $2, true)", [
      JSON.stringify({ sub: account, session_id: session }), JSON.stringify({ 'x-private-access': privateAccess }),
    ]);
    return (await tx.query(sql, params)).rows;
  });
}

/** Builds operations in the app's documented wire shape. */
export function op(id, entryId, type, details = {}) {
  return { id, entryId, type, at: 1_700_000_000_000, version: 0, after: null, ...details };
}

/** Calls the write RPC using a bound JSON parameter. */
export async function push(read, operation, token = null) {
  return (await read('select public.apply_operation($1::jsonb, $2::uuid) as result', [operation, token]))[0].result;
}

/** Pulls one account's snapshot using its opaque cursor and optional capability. */
export async function pull(read, cursor = null, token = null) {
  return (await read('select public.pull_library($1::bigint, $2::uuid) as result', [cursor, token]))[0].result;
}
