// Shared trust checks for injected live authentication and library requests.

/** Validates the configured HTTPS origin and public key. No path or credentials are accepted. */
export function liveConfig(config) {
  try {
    const url = new URL(config.url);
    if (url.protocol === 'https:' && !url.username && !url.password && url.pathname === '/' &&
        !url.search && !url.hash && typeof config.key === 'string' && /^[!-~]+$/.test(config.key)) {
      return { origin: url.origin, key: config.key };
    }
  } catch { /* Configuration errors must not echo the address or key. */ }
  throw new Error('Invalid live configuration.');
}

/** Checks an account identifier before it is used as a key or a query operand. */
export function validAccount(account) {
  return typeof account === 'string' && /^[a-zA-Z0-9_-]{1,128}$/.test(account);
}

/** Checks a token before putting it in a request header or saving the session. */
export function validToken(token) {
  return typeof token === 'string' && /^[A-Za-z0-9._~+\/=-]+$/.test(token);
}

/** Sends an injected request with redirect following disabled. Throws without exposing request details. */
export async function liveRequest(fetch, url, options) {
  try {
    const response = await fetch(url.href, { ...options, redirect: 'error', credentials: 'omit', cache: 'no-store' });
    if (!response || response.redirected || (response.url && new URL(response.url).href !== url.href)) throw new Error();
    return response;
  } catch {
    throw new Error('Could not reach the configured server.');
  }
}

/** A row validation error whose message contains only a row number and a fixed field label. */
export class UnreadableLibraryRow extends Error {
  /** Identifies the row's position without copying any values from the server. */
  constructor(position, field) {
    super(`Could not read library row ${position} (${field}).`);
  }
}
