// The server's sign-in checks, run in node with the same password library the server uses.
import './wasm-loader.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import { DUMMY_HASH, passwordFormatError, signUpRefusal, unknownName } from '../../convex/authRules.ts';

const { hashPassword, verifyPassword } = await import('password-hash-wasm/argon2id');

test('the stand-in hash is a real hash with the current settings and matches nothing typed', async () => {
  assert.equal(await verifyPassword('x'.repeat(8), DUMMY_HASH), false);
  const settings = (hash) => hash.split('$').slice(1, 4).join('$');
  assert.equal(settings(DUMMY_HASH), settings(await hashPassword('a made up password')));
});

test('password form: length in characters, no space at either end', () => {
  assert.equal(passwordFormatError('1234567'), 'PASSWORD_TOO_SHORT');
  assert.equal(passwordFormatError('😀'.repeat(4)), 'PASSWORD_TOO_SHORT');
  assert.equal(passwordFormatError('a'.repeat(101)), 'PASSWORD_TOO_LONG');
  assert.equal(passwordFormatError(' 12345678'), 'PASSWORD_HAS_SURROUNDING_WHITESPACE');
  assert.equal(passwordFormatError('12345678\u00a0'), 'PASSWORD_HAS_SURROUNDING_WHITESPACE');
  assert.equal(passwordFormatError('a'.repeat(100)), null);
});

test('a name with no account: counted, then form, then the hash check, and never a success', async () => {
  const run = async (allowed, password) => {
    const steps = [];
    const answer = await unknownName({
      limit: async () => { steps.push('limit'); return allowed; },
      verify: async (given, hash) => { steps.push('verify'); assert.equal(hash, DUMMY_HASH); assert.equal(given, password.normalize('NFC')); return true; },
    }, password);
    return [answer, ...steps];
  };
  assert.deepEqual(await run(true, 'cafe\u0301 and more'), ['INVALID_CREDENTIALS', 'limit', 'verify']);
  assert.deepEqual(await run(true, 'short'), ['INVALID_CREDENTIALS', 'limit']);
  assert.deepEqual(await run(false, 'a made up password'), ['RATE_LIMITED', 'limit']);
});

test('sign-up: counted before anything is looked up, and the common password before the names', async () => {
  const run = async (answers) => {
    const steps = [];
    const step = (name, value) => async () => { steps.push(name); return value; };
    const refused = await signUpRefusal({
      limit: step('limit', answers.allowed ?? true),
      commonPassword: step('common', answers.common ?? false),
      emailTaken: step('email', answers.email ?? false),
      usernameTaken: step('username', answers.username ?? false),
    });
    return [refused, ...steps];
  };
  assert.deepEqual(await run({ allowed: false }), ['RATE_LIMITED', 'limit']);
  assert.deepEqual(await run({ common: true, email: true }), ['PASSWORD_TOO_COMMON', 'limit', 'common']);
  assert.deepEqual(await run({ email: true, username: true }), ['EMAIL_TAKEN', 'limit', 'common', 'email']);
  assert.deepEqual(await run({ username: true }), ['USERNAME_TAKEN', 'limit', 'common', 'email', 'username']);
  assert.deepEqual(await run({}), [null, 'limit', 'common', 'email', 'username']);
});
