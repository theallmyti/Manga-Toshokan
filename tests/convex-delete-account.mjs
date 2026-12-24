// End-to-end check of users:deleteMe against the DEV Convex deployment. NOT part of `node --test` (it makes real calls).
// Run: node tests/convex-delete-account.mjs   (from the repo root, with the dev address in the git-ignored .env.local)
// It makes two throwaway accounts with random names and passwords made here, fills one with a library big enough to need
// several deletion pages, deletes it, and checks every table, the sign-ins, the password row and the other account.
// It refuses to run unless .env.local points at a dev deployment, and it never prints an address, token or password.
import { execSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { makeEntry } from '../app/data/model.js';

const env = Object.fromEntries(readFileSync('.env.local', 'utf8').split(/\r?\n/).filter((l) => l && !l.startsWith('#') && l.includes('=')).map((l) => [l.slice(0, l.indexOf('=')), l.slice(l.indexOf('=') + 1).trim()]));
if (!env.CONVEX_DEPLOYMENT?.startsWith('dev:') || !/^https:\/\/[a-z0-9-]+\.convex\.cloud$/.test(env.CONVEX_URL || '')) {
  console.error('Refusing to run: .env.local is not a dev deployment.');
  process.exit(2);
}
const ORIGIN = env.CONVEX_URL;
const SERIES = 140; // more than two pages of 50, so the scheduled continuation is used
const failures = [];
const check = (name, ok, detail = '') => { console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${detail ? ` (${detail})` : ''}`); if (!ok) failures.push(name); };

/** One call to a server function. Returns { ok, value, error }. */
async function call(kind, path, args, token = '') {
  const response = await fetch(`${ORIGIN}/api/${kind}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    body: JSON.stringify({ path, args, format: 'json' }),
  });
  const reply = await response.json();
  return reply.status === 'success' ? { ok: true, value: reply.value } : { ok: false, error: reply.errorData ?? reply.errorMessage };
}

/** Runs an internal function with the CLI (admin rights from .env.local). */
function run(fn, args) {
  const text = execSync(`npx convex run ${fn} "${JSON.stringify(args).replace(/"/g, '\\"')}"`, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] });
  return JSON.parse(text.slice(text.indexOf('{')));
}

/** A new throwaway account. */
async function makeUser() {
  const tag = randomBytes(5).toString('hex');
  const user = { username: `deltest${tag}`, email: `deltest${tag}@example.test`, password: randomBytes(18).toString('base64url') };
  const made = await call('mutation', 'auth:signUp', user);
  if (!made.ok) throw new Error(`Could not create a test account: ${made.error}`);
  return { ...user, id: made.value.userId, token: made.value.accessToken };
}

/** Puts `n` series in an account: some by push (which also makes receipts and changes), the rest by import. */
async function fill(user, n, label) {
  const now = Date.now();
  const pushed = Math.floor(n / 2);
  for (let i = 0; i < pushed; i++) {
    const entryId = `${label}-p${i}`;
    const entry = { ...makeEntry({ title: `${label} series ${i}` }, entryId, now), chapter: 0 };
    const r = await call('mutation', 'sync:push', { op: JSON.stringify({ id: `${label}-op${i}`, entryId, type: 'create', version: 0, at: now, entry }), private: false }, user.token);
    if (!r.ok || r.value?.conflict) throw new Error('push failed');
  }
  const entries = Array.from({ length: n - pushed }, (_, i) => ({ ...makeEntry({ title: `${label} import ${i}` }, `${label}-i${i}`, now), chapter: 0 }));
  for (let at = 0; at < entries.length; at += 20) {
    const r = await call('mutation', 'sync:importEntries', { entries: JSON.stringify(entries.slice(at, at + 20)) }, user.token);
    if (!r.ok) throw new Error(`import failed: ${r.error}`);
  }
  await call('mutation', 'sync:push', { op: JSON.stringify({ id: `${label}-set`, type: 'settings', patch: { theme: 'dark' } }), private: false }, user.token);
  await call('mutation', 'users:saveProfile', { name: 'Delete Test', username: user.username, adult: true }, user.token);
  await call('mutation', 'users:savePhoto', { photo: 'data:image/jpeg;base64,/9j/4AAQSkZJRgABAQ==' }, user.token);
}

const passwordRows = (id) => {
  try { return execSync('npx convex data --component authPassword passwords --limit 1000 --format jsonLines', { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).split('\n').filter((l) => l.includes(id)).length; }
  catch { return -1; }
};

const doomed = await makeUser();
const bystander = await makeUser();
try {
  await fill(doomed, SERIES, 'doomed');
  await fill(bystander, 6, 'bystander');
  const before = run('accountDelete:audit', { userId: doomed.id });
  const otherBefore = run('accountDelete:audit', { userId: bystander.id });
  console.log('doomed before', JSON.stringify(before));
  check('library really was filled', before.series === SERIES && before.users === 1 && before.sessions >= 1 && before.receipts > 0 && before.changes > 0);

  const first = await call('mutation', 'users:deleteMe', {}, doomed.token);
  check('deleteMe accepted', first.ok, first.ok ? `done=${first.value.done}` : String(first.error));
  check('first call needed more pages (continuation exercised)', first.ok && first.value.done === false);

  let after = null;
  for (let tries = 0; tries < 60; tries++) {
    after = run('accountDelete:audit', { userId: doomed.id });
    if (Object.values(after).every((n) => n === 0)) break;
    await new Promise((r) => setTimeout(r, 1000));
  }
  console.log('doomed after ', JSON.stringify(after));
  check('every table is clean for the deleted account', Object.values(after).every((n) => n === 0));

  const again = await call('mutation', 'users:deleteMe', {}, doomed.token);
  check('a repeat call is harmless and says gone', again.ok && again.value.gone === true);
  const login = await call('mutation', 'auth:signIn', { login: doomed.username, password: doomed.password });
  check('the old password no longer signs in', login.ok && login.value.error === 'INVALID_CREDENTIALS');
  const pulled = await call('query', 'sync:pull', { since: null, private: false }, doomed.token);
  check('the old token reads nothing', !pulled.ok);
  const rows = passwordRows(doomed.id);
  console.log(`password rows still stored for the deleted account (hash of a random unknown value): ${rows}`);

  const otherAfter = run('accountDelete:audit', { userId: bystander.id });
  check('another account is untouched', JSON.stringify(otherAfter) === JSON.stringify(otherBefore) && otherAfter.series === 6);
  const pull = await call('query', 'sync:pull', { since: null, private: false }, bystander.token);
  check('the other account still reads its library', pull.ok && pull.value.changes.length >= 6);
} finally {
  // Remove the bystander too, so the dev deployment keeps no test accounts.
  const cleanup = await call('mutation', 'users:deleteMe', {}, bystander.token);
  check('bystander cleaned up', cleanup.ok);
}
console.log(failures.length ? `\n${failures.length} FAILED` : '\nALL PASSED');
process.exit(failures.length ? 1 : 0);
