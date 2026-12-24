// Tests for create account, resend, and password reset with an emailed code. The server is a stand-in.
// Run with: node --test "tests/**/*.test.mjs"

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { accountCalls } from '../../app/data/accounts.js';

/** A server that records requests and answers from a list of [status, body]. */
function server(...answers) {
  const seen = [];
  const fetch = async (url, options) => {
    seen.push({ path: new URL(url).pathname, ...options });
    const [status, body] = answers.shift() ?? [200, {}];
    return { ok: status < 300, status, redirected: false, url: '', json: async () => body };
  };
  return { seen, calls: accountCalls({ origin: 'https://x.supabase.co', key: 'public-key', fetch }) };
}

test('create and resend use the sign-up addresses', async () => {
  const { seen, calls } = server();
  await calls.signUp('a@b.co', 'twelve-characters');
  await calls.resend('a@b.co');
  await calls.sendCode('a@b.co');
  assert.deepEqual(seen.map((r) => r.path), ['/auth/v1/signup', '/auth/v1/resend', '/auth/v1/recover']);
});

test('a reset checks the code, changes the password, then ends sessions', async () => {
  const { seen, calls } = server([200, { access_token: 't' }]);
  await calls.resetPassword('a@b.co', '123456', 'a-new-long-password');
  assert.deepEqual(seen.map((r) => `${r.method} ${r.path}`), ['POST /auth/v1/verify', 'PUT /auth/v1/user', 'POST /auth/v1/logout']);
  assert.equal(seen[1].headers.Authorization, 'Bearer t');
});

test('a wrong code changes nothing and failures read as sentences', async () => {
  const wrong = server([403, { error_code: 'otp_expired' }]);
  await assert.rejects(wrong.calls.resetPassword('a@b.co', '000000', 'a-new-long-password'), /wrong or has expired/);
  assert.equal(wrong.seen.length, 1);
  await assert.rejects(server([429, {}]).calls.sendCode('a@b.co'), /Too many requests/);
  await assert.rejects(server([422, { error_code: 'signup_disabled' }]).calls.signUp('a@b.co', 'x'), /disabled/);
});
