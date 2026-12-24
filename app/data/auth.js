// Email/password sessions for the live library using injected HTTPS, storage and time.
import { accountCalls } from './accounts.js';
import { loadOutbox } from '../core/outbox.js';
import { liveConfig, liveRequest, validAccount, validToken } from './live-http.js';
import { libraryKey } from './store.js';

const SESSION_KEY = 'auth:live:v1';
const REFRESH_EARLY_MS = 30_000;

/** Validates the persisted session or a normalized response. Throws without echoing credentials. */
function checkSession(session) {
  if (!validAccount(session?.account) || !validToken(session?.accessToken) ||
      !validToken(session?.refreshToken) || !Number.isSafeInteger(session?.expiresAt) ||
      session.expiresAt <= 0 || typeof session.email !== 'string') {
    throw new Error('Invalid sign-in session.');
  }
  const { account, email, accessToken, refreshToken, expiresAt } = session;
  return { account, email, accessToken, refreshToken, expiresAt };
}

/** Creates the live auth adapter. load/get return account details. getSession provides a fresh access token. */
export function createAuth({ config, fetch, storage, clock = Date.now }) {
  const { origin, key } = liveConfig(config);
  let current = null;
  let loaded = false;
  let loading = null;
  let signingIn = false;
  let signingOut = false;
  let refreshing = null;
  let leaving = null;
  let lane = Promise.resolve();

  /** Runs session storage writes in order, even after an earlier write failed. */
  function serial(work) {
    const result = lane.then(work);
    lane = result.catch(() => {});
    return result;
  }

  /** Returns detached identity details or null. Safe to hand to the UI. */
  function get() {
    if (!current || signingOut) return null;
    const { account, email } = current;
    return { account, email, user: { id: account, email } };
  }

  /** Reads the existing session without contacting the server. An unreadable copy is preserved. */
  function load() {
    if (loaded) return Promise.resolve(get());
    if (!loading) {
      loading = serial(async () => {
        try {
          const saved = await storage.get(SESSION_KEY);
          if (saved != null) {
            const value = JSON.parse(saved);
            if (value.v !== 1 || value.origin !== origin) throw new Error();
            current = checkSession(value.session);
          }
        } catch {
          throw new Error('Could not open the saved sign-in session.');
        }
        loaded = true;
        return get();
      }).finally(() => { loading = null; });
    }
    return loading;
  }

  /** Saves a session before exposing it. Credentials are never included in errors. */
  async function save(session) {
    try {
      await storage.set(SESSION_KEY, JSON.stringify({ v: 1, origin, session }));
    } catch {
      throw new Error('Could not save the sign-in session.');
    }
    current = session;
  }

  /** Requests password sign-in or refresh from the configured auth endpoint. */
  async function token(grant, body, expected = null) {
    const url = new URL('/auth/v1/token', origin);
    url.searchParams.set('grant_type', grant);
    const response = await liveRequest(fetch, url, {
      method: 'POST', headers: { apikey: key, 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
    if (!response.ok) throw new Error(grant === 'password' ? 'Could not sign in. Check your email and password.' : 'Could not refresh the sign-in session.');
    try {
      const value = await response.json();
      const seconds = value.expires_at === undefined ? value.expires_in : value.expires_at;
      if (!Number.isSafeInteger(seconds) || seconds <= 0) throw new Error();
      const expiresAt = (value.expires_at === undefined ? clock() : 0) + seconds * 1000;
      const session = checkSession({
        account: value.user?.id, email: value.user?.email ?? expected?.email ?? '',
        accessToken: value.access_token, refreshToken: value.refresh_token, expiresAt,
      });
      if (expiresAt <= clock() || (expected && session.account !== expected.account)) throw new Error();
      return session;
    } catch {
      throw new Error('Invalid sign-in response.');
    }
  }

  /** Signs in with email and password. Accepts an object or two strings and returns { session } without tokens. */
  async function signIn(email, password) {
    if (email && typeof email === 'object') ({ email, password } = email);
    if (typeof email !== 'string' || !email.trim() || typeof password !== 'string' || !password) {
      throw new Error('Enter your email and password.');
    }
    if (signingIn) throw new Error('Sign-in is already in progress.');
    signingIn = true;
    try {
      await load();
      if (current || signingOut) throw new Error('Sign out before signing in again.');
      const session = await token('password', { email: email.trim(), password });
      return await serial(async () => {
        await save(session);
        return { session: get() };
      });
    } finally {
      signingIn = false;
    }
  }

  /** True when the password belongs to the signed-in account. The extra session it makes is ended at once. */
  async function checkPassword(password) {
    await load();
    const mine = current;
    if (!mine?.email || typeof password !== 'string' || !password) return false;
    let extra;
    try { extra = await token('password', { email: mine.email, password }, mine); } catch { return false; }
    const url = new URL('/auth/v1/logout', origin);
    url.searchParams.set('scope', 'local');
    await liveRequest(fetch, url, { method: 'POST', headers: { apikey: key, Authorization: `Bearer ${extra.accessToken}` } }).catch(() => {});
    return true;
  }

  /** Returns the minimal credential needed by the library transport. */
  function access() {
    if (!current || signingOut) return null;
    const { account, accessToken, expiresAt } = current;
    return { account, accessToken, expiresAt };
  }

  /** Refreshes the active session once for all concurrent callers. A sign-out invalidates late replies. */
  function refresh() {
    if (!refreshing) {
      const flight = (async () => {
        await load();
        const previous = current;
        if (!previous || signingOut) return null;
        const next = await token('refresh_token', { refresh_token: previous.refreshToken }, previous);
        return serial(async () => {
          if (previous !== current || signingOut) return null;
          await save(next);
          return access();
        });
      })().finally(() => { if (refreshing === flight) refreshing = null; });
      refreshing = flight;
    }
    return refreshing;
  }

  /** Returns a live access credential or null, refreshing shortly before expiry. */
  async function getSession() {
    await load();
    const session = access();
    return session && session.expiresAt - clock() <= REFRESH_EARLY_MS ? refresh() : session;
  }

  /** Counts pending work from disk if the caller has no open store. Refuses to discard an unreadable copy. */
  async function savedWaiting(account) {
    try {
      const saved = await storage.get(libraryKey(account, true));
      if (saved == null) return 0;
      const value = JSON.parse(saved);
      if (value.account !== account || typeof value.outbox !== 'string') throw new Error();
      return loadOutbox(value.outbox, account).items.length;
    } catch {
      throw new Error('Could not check changes waiting on this device.');
    }
  }

  /** Clears only the signed-in account after confirmation, then attempts server revocation. */
  async function finishSignOut(account, waiting, store, confirm) {
    if (confirm ? (await confirm(waiting)) !== true : waiting > 0) return { ok: false, waiting };
    signingOut = true;
    try {
      const previous = await serial(async () => {
        try {
          await storage.remove(libraryKey(account, true));
          await storage.remove(SESSION_KEY);
        } catch {
          throw new Error('Could not clear the signed-in account on this device.');
        }
        const session = current;
        current = null;
        refreshing = null;
        store?.dispose();
        return session;
      });
      let remote = false;
      try {
        const url = new URL('/auth/v1/logout', origin);
        url.searchParams.set('scope', 'local');
        const response = await liveRequest(fetch, url, {
          method: 'POST', headers: { apikey: key, Authorization: `Bearer ${previous.accessToken}` },
        });
        remote = response.ok === true;
      } catch { /* Local sign-out also works offline. */ }
      return { ok: true, waiting, remote };
    } finally {
      signingOut = false;
    }
  }

  /** Signs out after confirm(waiting) approves discarding local work. Pass the active store to freeze its write queue. */
  function signOut({ store, confirm } = {}) {
    if (!leaving) {
      leaving = (async () => {
        await load();
        if (signingIn) throw new Error('Sign-in is in progress.');
        if (!current) return { ok: true, waiting: 0, remote: false };
        const { account } = current;
        if (store && (store.account !== account || store.get().sync.readOnly !== true)) {
          throw new Error('The library account does not match the signed-in account.');
        }
        if (store) return store.withSignOut((waiting) => finishSignOut(account, waiting, store, confirm));
        return finishSignOut(account, await savedWaiting(account), null, confirm);
      })().finally(() => { leaving = null; });
    }
    return leaving;
  }

  return { load, get, signIn, getSession, refresh, signOut, checkPassword, ...accountCalls({ origin, key, fetch }) };
}
