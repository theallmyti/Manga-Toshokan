// The Convex backend: sign-in, the library and the profile, over plain HTTPS with an injected fetch.
// Gives the app the same shapes as data/auth.js (login) and data/server.js (library).
import { loadOutbox } from '../core/outbox.js';
import { liveRequest, validAccount, validToken } from './live-http.js';
import { libraryKey } from './store.js';

const SESSION_KEY = 'auth:convex:v1';
const REFRESH_EARLY_MS = 60_000;
const TIMEOUT_MS = 30_000;
/** A sentence for every code the server sends. Kept under 80 characters so a notice shows all of it. */
export const SENTENCES = {
  INVALID_CREDENTIALS: 'Wrong email, username or password.',
  RATE_LIMITED: 'Too many tries. Wait a little and try again.',
  EMAIL_INVALID: 'Enter a valid email address.',
  USERNAME_INVALID: 'Usernames are 3 to 24 letters, numbers, dots or underscores.',
  NAME_INVALID: 'Enter a name of 1 to 120 characters.',
  PHOTO_INVALID: 'That picture could not be saved. Choose a different one.',
  PASSWORD_TOO_SHORT: 'That password is too short. Use at least 8 characters.',
  PASSWORD_TOO_LONG: 'That password is too long. Use at most 100 characters.',
  PASSWORD_HAS_SURROUNDING_WHITESPACE: 'Remove the spaces at the start or end of the password.',
  PASSWORD_TOO_COMMON: 'That password is too common. Choose another.',
  EMAIL_TAKEN: 'An account with this email already exists. Log in instead.',
  USERNAME_TAKEN: 'This username is already taken. Choose another.',
  NOT_SIGNED_IN: 'You are signed out. Sign in again.',
  OPERATION_REJECTED: 'The server did not accept that change. Refresh and try again.',
};

/** One sentence per way a request can fail without the server giving a code. */
export const FAILURES = {
  network: 'Could not reach the server. Check your connection and try again.',
  timeout: 'The server took too long. Check your connection and try again.',
  server: 'The server is busy or has a problem. Try again in a minute.',
  unreadable: 'Got an unreadable answer. Check your network and try again.',
  unknown: 'Something went wrong. Try again, or update the app if it keeps happening.',
};

/** An error carrying a short code the app can act on, with a sentence for the person. */
function problem(code) {
  const error = new Error(SENTENCES[code] || FAILURES.unknown);
  error.code = code;
  return error;
}

/** The server's HTTPS origin from the build settings. */
function originOf(config) {
  const url = new URL(config.url);
  if (url.protocol !== 'https:' || url.username || url.password || url.pathname !== '/' || url.search || url.hash) {
    throw new Error('Invalid server configuration.');
  }
  return url.origin;
}

/** One call to a server function. Throws a coded error when the function refuses, a plain one otherwise. */
function caller(origin, fetch) {
  return async function call(kind, path, args, token = '') {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
    try {
      /** A failure without a code, so callers keep treating it as worth another try. */
      const failure = (kind) => new Error(FAILURES[controller.signal.aborted ? 'timeout' : kind]);
      let response;
      try {
        response = await liveRequest(fetch, new URL(`/api/${kind}`, origin), {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
          body: JSON.stringify({ path, args, format: 'json' }),
          signal: controller.signal,
        });
      } catch {
        throw failure('network');
      }
      const busy = response.status >= 500 || response.status === 429;
      let reply;
      try { reply = await response.json(); } catch { throw failure(busy ? 'server' : 'unreadable'); }
      if (reply?.status === 'success') return reply.value;
      // A refusal can arrive with an error status, so the code is read before the status.
      if (typeof reply?.errorData === 'string') throw problem(reply.errorData);
      throw failure(busy || reply?.status === 'error' ? 'server' : 'unknown');
    } finally {
      clearTimeout(timer);
    }
  };
}

/** When an access token stops working, in milliseconds. */
function expiry(token) {
  const part = token.split('.')[1].replace(/-/g, '+').replace(/_/g, '/');
  const { exp } = JSON.parse(atob(part));
  if (!Number.isSafeInteger(exp)) throw new Error('Invalid sign-in response.');
  return exp * 1000;
}

/** Sign-in for the Convex backend. Accepts an email or a username. */
export function createConvexAuth({ config, fetch, storage, clock = Date.now, onEnded = () => {} }) {
  const origin = originOf(config);
  const call = caller(origin, fetch);
  let current = null;
  let loading = null;
  let loaded = false;
  let refreshing = null;
  let busy = false;

  const get = () => current && { account: current.account, email: current.email, username: current.username,
    user: { id: current.account, email: current.email } };

  /** Reads the saved session without contacting the server. */
  function load() {
    if (loaded) return Promise.resolve(get());
    loading ||= (async () => {
      const saved = await storage.get(SESSION_KEY);
      if (saved != null) {
        const value = JSON.parse(saved);
        // A session for another server is not usable here; the person signs in again.
        if (value.v === 1 && value.origin === origin && validAccount(value.session?.account)) current = value.session;
      }
      loaded = true;
      return get();
    })().finally(() => { loading = null; });
    return loading;
  }

  /** Saves a session before the app sees it. */
  async function keep(session) {
    await storage.set(SESSION_KEY, JSON.stringify({ v: 1, origin, session }));
    current = session;
  }

  /** Turns a token bundle into a session. */
  function sessionFrom(tokens, who) {
    const { userId, accessToken, refreshToken } = tokens || {};
    if (!validAccount(userId) || !validToken(accessToken) || !validToken(refreshToken)) throw new Error('Invalid sign-in response.');
    return { account: userId, accessToken, refreshToken, expiresAt: expiry(accessToken), ...who };
  }

  /** Keeps a new sign-in, with the email and username the server holds for it. */
  async function enter(tokens) {
    const me = await call('query', 'users:me', {}, tokens.accessToken);
    await keep(sessionFrom(tokens, { email: me?.email ?? '', username: me?.username ?? '' }));
    return { session: get() };
  }

  /** Runs one sign-in or sign-up at a time. */
  async function once(work) {
    if (busy) throw new Error('Sign-in is already in progress.');
    busy = true;
    try {
      await load();
      if (current) throw new Error('Sign out before signing in again.');
      return await work();
    } finally {
      busy = false;
    }
  }

  function signIn(login, password) {
    return once(async () => {
      const result = await call('mutation', 'auth:signIn', { login: String(login).trim(), password });
      if (result?.error) throw problem(result.error);
      return enter(result);
    });
  }

  function signUp(email, password, username) {
    return once(async () => {
      const result = await call('mutation', 'auth:signUp', { email, username, password });
      if (result?.error) throw problem(result.error);
      return enter(result);
    });
  }

  /** A fresh access token, shared by everyone who asks at the same moment. Refresh tokens are used once. */
  function refresh() {
    refreshing ||= (async () => {
      const previous = current;
      if (!previous) return null;
      const result = await call('mutation', 'auth:refreshSession', { refreshToken: previous.refreshToken });
      if (previous !== current) return null;
      if (result?.kind !== 'rotated') {
        await storage.remove(SESSION_KEY);
        current = null;
        // The server no longer knows this sign-in. The saved library and unsent changes stay on the phone.
        onEnded();
        return null;
      }
      await keep(sessionFrom(result.tokens, { email: previous.email, username: previous.username }));
      return access();
    })().finally(() => { refreshing = null; });
    return refreshing;
  }

  const access = () => current && { account: current.account, accessToken: current.accessToken, expiresAt: current.expiresAt };

  async function getSession() {
    await load();
    return current && current.expiresAt - clock() <= REFRESH_EARLY_MS ? refresh() : access();
  }

  async function checkPassword(password) {
    try {
      const session = await getSession();
      return Boolean(session) && await call('mutation', 'auth:checkPassword', { password }, session.accessToken) === true;
    } catch {
      return false;
    }
  }

  /** Counts unsent changes on disk when no library is open. */
  async function savedWaiting(account) {
    const saved = await storage.get(libraryKey(account));
    return saved == null ? 0 : loadOutbox(JSON.parse(saved).outbox, account).items.length;
  }

  /** Signs out after confirm(waiting) approves losing unsent changes. Removes this account's copy from the phone. */
  async function signOut({ store, confirm } = {}) {
    await load();
    if (!current) return { ok: true, waiting: 0, remote: false };
    const previous = current;
    if (store && store.account !== previous.account) throw new Error('The library account does not match the signed-in account.');
    const leave = async (waiting) => {
      if (confirm ? (await confirm(waiting)) !== true : waiting > 0) return { ok: false, waiting };
      await storage.remove(libraryKey(previous.account));
      await storage.remove(SESSION_KEY);
      current = null;
      store?.dispose();
      let remote = false;
      try { await call('mutation', 'auth:signOut', { refreshToken: previous.refreshToken }); remote = true; } catch { /* works offline too */ }
      return { ok: true, waiting, remote };
    };
    return store ? store.withSignOut(leave) : leave(await savedWaiting(previous.account));
  }

  return { load, get, signIn, signUp, getSession, refresh, signOut, checkPassword, accepts: 'username', minPassword: 8 };
}

/** The library and profile of one signed-in account. */
export function createConvexApi({ config, auth, fetch, account }) {
  const call = caller(originOf(config), fetch);

  /** Sends only while the same account is signed in. */
  async function mine(kind, path, args) {
    const session = await auth.getSession();
    if (session?.account !== account) throw new Error('The library account is no longer signed in.');
    return call(kind, path, args, session.accessToken);
  }

  /** Opens Private. The phone's own lock was already checked by the app; an account password is checked by the server. */
  async function unlock(proof) {
    if (proof?.kind === 'password' && !await auth.checkPassword(proof.value)) return null;
    return (await auth.getSession())?.account === account ? crypto.randomUUID() : null;
  }

  return {
    unlock,
    lock() {},
    push: (op, { privateAccess } = {}) => mine('mutation', 'sync:push', { op: JSON.stringify(op), private: privateAccess != null }),
    pull: (since = null, { privateAccess } = {}) => mine('query', 'sync:pull', { since, private: privateAccess != null }),
    importEntries: (entries) => mine('mutation', 'sync:importEntries', { entries: JSON.stringify(entries) }),
    loadPhoto: () => mine('query', 'users:photo', {}),
    savePhoto: (photo) => mine('mutation', 'users:savePhoto', { photo }),
    // Asks the server to look for new chapters: one series (waits for the answer) or the whole library (runs on its own).
    checkNow: (id) => mine('action', 'watch:checkNow', id ? { id } : {}),
    async loadProfile() {
      const me = await mine('query', 'users:me', {});
      return me?.name ? { name: me.name, username: me.username, adult: me.adult === true } : null;
    },
    saveProfile: ({ name, username, adult = null }) => mine('mutation', 'users:saveProfile', { name, username, adult }),
    // Erases this account on the server for good (see convex/accountDelete.ts). The caller wipes the phone afterwards.
    deleteAccount: (args = {}) => mine('mutation', 'users:deleteMe', args),
  };
}
