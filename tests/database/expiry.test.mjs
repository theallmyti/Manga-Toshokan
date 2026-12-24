// Regression and mutation checks for the server's proof and private grant expiration.
import test from 'node:test';
import assert from 'node:assert/strict';
import { A, S1, actor, database, migrate, op, pull, push } from './helpers.mjs';

/** Issues a proof as the trusted service and returns the token. */
async function issue(db, kind = 'signin') {
  const service = actor(db, 'service_role');
  return (await service('select public.issue_private_proof($1,$2,$3) as token', [A, S1, kind]))[0].token;
}

/** Tries a proof as the signed-in owner. */
async function unlock(db, proof) {
  const owner = actor(db, 'authenticated', A);
  return (await owner('select public.try_private_unlock($1) as result', [proof]))[0].result;
}

/** Reads the same wall clock used by the tested SQL functions, with microsecond precision. */
async function clock(db) {
  return (await db.query('select extract(epoch from clock_timestamp())::double precision as seconds')).rows[0].seconds;
}

/** Checks the stored lifetime against the time before and after creation, without sleeps. */
async function assertLifetime(db, table, create, seconds) {
  const before = await clock(db);
  const token = await create();
  const after = await clock(db);
  const [{ expiry }] = (await db.query(`select extract(epoch from expires_at)::double precision as expiry
    from library_internal.${table} where token = $1`, [token])).rows;
  assert.ok(expiry >= before + seconds - 0.000001 && expiry <= after + seconds + 0.000001,
    `expected ${seconds}-second lifetime, observed ${expiry - before}`);
  return token;
}

/** Checks the life of an issued private proof, using the actual issuance path. */
async function proofLifetime(db) { return assertLifetime(db, 'private_proofs', () => issue(db), 120); }

/** Checks the life of a grant from the actual unlock path. */
async function grantLifetime(db) {
  const proof = await issue(db);
  return assertLifetime(db, 'private_grants', async () => (await unlock(db, proof)).token, 300);
}

/** Checks that an unconsumed proof past its deadline fails as a wrong attempt. */
async function rejectExpiredProof(db) {
  const proof = await issue(db, 'email_code');
  await db.query("update library_internal.private_proofs set expires_at = clock_timestamp() - interval '1 second' where token=$1", [proof]);
  const result = await unlock(db, proof);
  assert.equal(result.ok, false);
  assert.equal(result.triesLeft, 2);
  assert.equal(result.token, undefined);
}

/** Checks that a previously valid grant expires for direct SELECT, pull and push. */
async function rejectExpiredGrant(db) {
  const owner = actor(db, 'authenticated', A);
  const grant = await unlock(db, await issue(db));
  assert.equal(grant.ok, true);
  const authorized = actor(db, 'authenticated', A, S1, grant.token);
  assert.deepEqual(await push(owner, op('private-creation', 'private-entry', 'create', {
    entry: { title: 'Private fixture', private: true },
  }), grant.token), { ok: true });
  assert.deepEqual(await authorized('select title from public.series_entries'), [{ title: 'Private fixture' }]);
  assert.equal((await pull(owner, null, grant.token)).changes[0].entry.title, 'Private fixture');

  await db.query("update library_internal.private_grants set expires_at = clock_timestamp() - interval '1 second' where token=$1", [grant.token]);
  assert.deepEqual(await authorized('select title from public.series_entries'), []);
  assert.deepEqual((await pull(owner, null, grant.token)).changes,
    [{ id: 'private-entry', version: 1, entry: null, hidden: true, applied: [] }]);
  assert.deepEqual(await push(owner, op('late-tap', 'private-entry', 'add', { value: 1 }), grant.token),
    { conflict: true, entry: null });
}

/** Removes only this fixture account's unlock records before the next probe. */
async function clearUnlocks(db) {
  for (const relation of ['public.private_unlocks', 'library_internal.private_proofs', 'library_internal.private_grants']) {
    await db.query(`delete from ${relation} where user_id=$1`, [A]);
  }
}

/** Installs one deliberate mutation in the disposable database, then restores the original function. */
async function killMutation(db, signature, originalText, mutantText, probe) {
  const [{ definition }] = (await db.query('select pg_get_functiondef($1::regprocedure) as definition', [signature])).rows;
  assert.equal(definition.split(originalText).length, 2, 'mutation must replace exactly one expression');
  await migrate(db, `${definition.replace(originalText, mutantText)};`);
  try {
    await assert.rejects(() => probe(db), { name: 'AssertionError' });
  } finally {
    await migrate(db, `${definition};`);
  }
}

/** Resets the fixture series so it can be created against the next test's implementation. */
async function clearPrivateEntry(db) {
  await db.query('delete from public.series_entries where user_id=$1 and id=$2', [A, 'private-entry']);
  await db.query('delete from public.operations where user_id=$1', [A]);
  await db.query('delete from library_internal.entry_versions where user_id=$1', [A]);
}

test('private proofs last two minutes and cannot be used after expiry, including for recovery', async (t) => {
  const db = await database(t);
  await proofLifetime(db);
  await rejectExpiredProof(db);
});

test('private grants last five minutes and lose all read/write access after expiry', async (t) => {
  const db = await database(t);
  await grantLifetime(db);
  await rejectExpiredGrant(db);
});

test('expiration checks kill all four proof and grant mutations', async (t) => {
  const db = await database(t);
  await killMutation(db, 'public.issue_private_proof(uuid,uuid,text)',
    "interval '2 minutes'", "interval '20 minutes'", proofLifetime);
  await clearUnlocks(db);
  await killMutation(db, 'public.try_private_unlock(uuid,boolean)',
    ' AND p.expires_at > checked_at', '', rejectExpiredProof);
  await clearUnlocks(db);
  await killMutation(db, 'public.try_private_unlock(uuid,boolean)',
    "expiry := checked_at + interval '5 minutes'", "expiry := checked_at + interval '50 minutes'", grantLifetime);
  await clearUnlocks(db);
  await killMutation(db, 'library_internal.has_private_access(uuid,uuid)',
    ' AND g.expires_at > clock_timestamp()', '', rejectExpiredGrant);
  await clearPrivateEntry(db);
  await clearUnlocks(db);
  // Run a healthy probe after restoration to reject a false positive from leftover fixture state.
  await rejectExpiredGrant(db);
});
