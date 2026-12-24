// Account-bound transport for the new library, private access and profile. App startup does not use it yet.
import { usernameProblem } from '../core/username.js';
import { liveConfig, liveRequest, validAccount, validToken } from './live-http.js';
import { isCapability, isUint, operationBody, profileResult, pullResult, pushResult } from './server-wire.js';

const REQUEST_TIMEOUT_MS = 30_000;
const WRITE_REFUSALS = new Set(['22023', '23502', '23503', '23514', '54000']);

/** Bounds the entire request, including body decoding. Rejects even if injected fetch ignores abort. */
async function withinDeadline(send) {
  const controller = new AbortController();
  let timer;
  const deadline = new Promise((_, reject) => {
    timer = setTimeout(() => {
      reject(new Error('The configured server did not respond in time.'));
      controller.abort();
    }, REQUEST_TIMEOUT_MS);
  });
  try {
    return await Promise.race([send(controller.signal), deadline]);
  } finally {
    clearTimeout(timer);
  }
}

/** Converts a nullable grant to a wire UUID. Throws on malformed tokens to avoid ambiguous writes. */
function capability(value) {
  if (value == null) return null;
  if (!isCapability(value)) throw new Error('Invalid private access token.');
  return value;
}

/** Creates the DataApi for one account. Auth supplies getSession() and fetch is always injected. */
export function createServerApi({ config, auth, fetch, account }) {
  const { origin, key } = liveConfig(config);
  if (!validAccount(account) || typeof auth?.getSession !== 'function' || typeof fetch !== 'function') {
    throw new Error('Invalid library connection.');
  }

  /** Checks the active account before sending any data and again before exposing a reply. */
  async function credentials() {
    try {
      const session = await auth.getSession();
      if (session?.account === account && validToken(session.accessToken)) return session.accessToken;
    } catch { /* Auth details never escape into a library error. */ }
    throw new Error('The library account is no longer signed in.');
  }

  /** Sends a fixed request and decodes its reply. Untrusted server or fetch errors are never surfaced. */
  function request(url, body, read, kind) {
    return withinDeadline((signal) => send(url, body, read, kind, signal));
  }

  /** Verifies the session and maps only recognized SQL refusals to stable client codes. */
  async function send(url, body, read, kind, signal) {
    const accessToken = await credentials();
    signal.throwIfAborted();
    const headers = { apikey: key, Authorization: `Bearer ${accessToken}`, Accept: 'application/json' };
    const options = body === undefined ? { method: 'GET', headers } : {
      method: 'POST', headers: { ...headers, 'Content-Type': 'application/json' }, body: JSON.stringify(body),
    };
    const response = await liveRequest(fetch, url, { ...options, signal });
    if (response.ok !== true) {
      if ((kind === 'profile' && response.status === 409) ||
          (kind === 'operation' && [400, 409, 413, 500].includes(response.status))) {
        let code;
        try { code = (await response.json())?.code; } catch { /* A malformed error is handled below. */ }
        if (kind === 'profile' && code === '23505') {
          const error = new Error('This username is already taken.');
          error.code = 'USERNAME_TAKEN';
          throw error;
        }
        if (kind === 'operation' && WRITE_REFUSALS.has(code)) {
          const error = new Error('The configured server refused this library change.');
          error.code = 'OPERATION_REJECTED';
          throw error;
        }
      }
      throw new Error('The configured server rejected the library request.');
    }
    let result;
    try { result = read ? read(await response.json()) : undefined; } catch {
      throw new Error('Invalid library server response.');
    }
    await credentials();
    return result;
  }

  /** Sends an immutable operation with its original ID, so retries can reuse the server receipt. */
  async function push(op, { privateAccess } = {}) {
    let operation;
    try { operation = operationBody(op); } catch (error) {
      error.code = 'OPERATION_REJECTED';
      throw error;
    }
    const access = capability(privateAccess);
    return request(new URL('/rest/v1/rpc/apply_operation', origin), { op: operation, private_access: access },
      (value) => pushResult(value, operation.entryId, access), 'operation');
  }

  /** Reads an account's changes or a full snapshot when since is null. Rejects invalid cursors or replies. */
  async function pull(since = null, { privateAccess } = {}) {
    if (since !== null && !isUint(since)) throw new Error('Invalid library cursor.');
    const access = capability(privateAccess);
    return request(new URL('/rest/v1/rpc/pull_library', origin), { since_cursor: since, private_access: access },
      (value) => pullResult(value, since, access));
  }

  /** Exchanges an issuer's single-use proof for a grant, or returns null if denied. Device proofs stay local. */
  async function unlock(proof, { recovering = false } = {}) {
    if (!['password', 'code'].includes(proof?.kind) || !isCapability(proof.token)) return null;
    return request(new URL('/rest/v1/rpc/try_private_unlock', origin), {
      proof_token: proof.token, require_recovery: recovering === true,
    }, (value) => {
      if (value?.ok === false) return null;
      if (value?.ok !== true || !isCapability(value.token)) throw new Error();
      return value.token;
    });
  }

  /** Revokes a grant on the authenticated session. An absent token needs no remote action. */
  async function lock(token) {
    const access = capability(token);
    if (access !== null) await request(new URL('/rest/v1/rpc/lock_private', origin), { access_token: access });
  }

  /** Reads the caller's RLS-protected profile or null before first run. Rejects mismatched ownership. */
  async function loadProfile() {
    const url = new URL('/rest/v1/profiles', origin);
    url.searchParams.set('select', 'user_id,name,username,adult');
    url.searchParams.set('limit', '2');
    return request(url, undefined, (rows) => {
      if (!Array.isArray(rows) || rows.length > 1) throw new Error();
      return rows.length ? profileResult(rows[0], account) : null;
    });
  }

  /** Saves the profile through its RPC. Unique-username conflicts reject with USERNAME_TAKEN. */
  async function saveProfile({ name, username, adult = null } = {}) {
    if (typeof name !== 'string' || !name.trim() || typeof username !== 'string' ||
        ![null, true, false].includes(adult)) throw new Error('Invalid profile.');
    const problem = usernameProblem(username);
    if (problem) throw new Error(problem);
    return request(new URL('/rest/v1/rpc/save_profile', origin), {
      display_name: name.trim(), desired_username: username.trim(), is_adult: adult,
    }, profileResult, 'profile');
  }

  return { push, pull, unlock, lock, loadProfile, saveProfile };
}
