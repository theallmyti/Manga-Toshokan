// Create account, send the confirmation again, and set a new password with an emailed code.
// Used by data/auth.js. Same server calls as the current app. Never keeps a session: the person logs in afterwards.

import { liveRequest } from './live-http.js';

export const MIN_PASSWORD = 12;

/** One sentence for a failed answer, without saying whether an account exists. */
async function sentence(response, step) {
  let code = '';
  try { code = String((await response.json())?.error_code ?? ''); } catch { /* no readable body */ }
  if (response.status === 429 || /rate_limit/.test(code)) return 'Too many requests. Wait a minute and try again.';
  if (code === 'signup_disabled') return 'New account sign-ups are currently disabled.';
  if (code === 'weak_password') return 'Choose a stronger password.';
  if (code === 'same_password') return 'Choose a password you have not used for this account.';
  if (step === 'code') return 'That code is wrong or has expired. Ask for a new one.';
  return 'That did not work. Check what you typed and try again.';
}

/** Builds the account calls. Input: { origin, key, fetch }. Each call rejects with a readable sentence. */
export function accountCalls({ origin, key, fetch }) {
  /** One JSON request. Result: the response. */
  const request = (path, body, { method = 'POST', token = '' } = {}) => liveRequest(fetch, new URL(path, origin), {
    method,
    headers: { apikey: key, 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    ...(body ? { body: JSON.stringify(body) } : {}),
  });

  /** Sends a request that must succeed. An address that is already taken is treated like success. */
  async function must(path, body, step, options) {
    const response = await request(path, body, options);
    if (response.ok) return response;
    throw new Error(await sentence(response, step));
  }

  return {
    async signUp(email, password) {
      await must('/auth/v1/signup', { email, password }, 'create');
    },
    async resend(email) {
      await must('/auth/v1/resend', { type: 'signup', email }, 'create');
    },
    async sendCode(email) {
      await must('/auth/v1/recover', { email }, 'forgot');
    },
    /** Trades the emailed code for a short session, changes the password, then ends every other session. */
    async resetPassword(email, code, password) {
      const verified = await must('/auth/v1/verify', { type: 'recovery', email, token: code }, 'code');
      const token = (await verified.json())?.access_token;
      if (typeof token !== 'string' || !token) throw new Error('That code is wrong or has expired. Ask for a new one.');
      await must('/auth/v1/user', { password }, 'update', { method: 'PUT', token });
      // The password is changed from here on; failing to end sessions must not read as a failure.
      await request('/auth/v1/logout?scope=global', null, { token }).catch(() => {});
    },
  };
}
