// Rules for app update prompts, safe downloads and release-check failures.
// Used at start and in Settings. No screen, no network.

const LATER_MS = 24 * 3_600_000;

/** True when the available version is newer. Input: whole version codes. Anything else is not newer, so a broken reply never asks to install. */
export function isNewer(current, available) {
  return Number.isInteger(current) && Number.isInteger(available) && available > current;
}

/** Should the popup open? Input: { current, available, laterAt, now, manual }. manual is a check from Settings, which ignores Later. */
export function showUpdate({ current, available, laterAt = null, now, manual = false }) {
  if (!isNewer(current, available)) return false;
  if (manual || laterAt == null || laterAt > now) return true;
  return now - laterAt >= LATER_MS;
}

/** A download address is accepted only over https and without a name or password in it. Input: text. Result: true or false. */
export function safeDownload(url) {
  try {
    const u = new URL(url);
    return u.protocol === 'https:' && !u.username && !u.password;
  } catch {
    return false;
  }
}

/** Gets the wait in minutes from GitHub's Retry-After or rate-limit reset header, measured against the supplied clock. */
function retryMinutes(headers, now) {
  const after = headers?.get?.('retry-after')?.trim();
  const reset = headers?.get?.('x-ratelimit-reset')?.trim();
  const retryAt = /^\d+$/.test(after) ? now + Number(after) * 1000 : Date.parse(after);
  const resetAt = /^\d+$/.test(reset) ? Number(reset) * 1000 : NaN;
  const until = [retryAt, resetAt].filter((at) => Number.isFinite(at) && at >= now);
  return until.length ? Math.max(1, Math.ceil((Math.max(...until) - now) / 60_000)) : null;
}

/** Maps a release-check failure to a reason, a next step and whether one automatic retry is worthwhile. */
export function classifyUpdateFailure({ online, error, status, headers, now, badAnswer, timedOut } = {}) {
  if (timedOut || error?.name === 'TimeoutError') {
    return { kind: 'timeout', reason: 'The update check timed out.', next: 'Check your connection or try mobile data.', retry: true };
  }
  if (status === 403 || status === 429) {
    const minutes = retryMinutes(headers, now);
    const next = minutes ? `Try again in ${minutes} min.` : 'Try again later.';
    return { kind: 'busy', reason: 'GitHub is busy or limiting update checks.', next, retry: false };
  }
  if (status >= 500 && status < 600) {
    return { kind: 'server', reason: 'GitHub had a server error.', next: 'Try checking again in a few minutes.', retry: true };
  }
  if (badAnswer) {
    return { kind: 'bad-answer', reason: 'GitHub sent an unreadable update response.', next: 'Try checking again later.', retry: false };
  }
  if (online === false) {
    return { kind: 'offline', reason: 'Your device is offline.', next: 'Connect to Wi-Fi or mobile data, then check again.', retry: true };
  }
  const detail = [error?.code, error?.message, error?.cause?.code, error?.cause?.message].join(' ');
  if (/\b(?:ENOTFOUND|EAI_AGAIN|EHOSTUNREACH|ECONNREFUSED|DNS|ERR_NAME_NOT_RESOLVED|ERR_ADDRESS_UNREACHABLE|ERR_CONNECTION_REFUSED|ERR_BLOCKED_BY_CLIENT|UnknownHostException)\b|could not resolve|not resolve host/i.test(detail)) {
    return { kind: 'unreachable', reason: 'Could not reach GitHub.', next: 'Try mobile data. Private DNS may block github.com.', retry: true };
  }
  if (error?.name === 'TypeError' || error?.name === 'NetworkError') {
    return { kind: 'offline', reason: 'Could not connect to GitHub.', next: 'Check your connection or try mobile data. Private DNS may block github.com.', retry: true };
  }
  return { kind: 'unavailable', reason: 'The update check is unavailable.', next: 'Try checking again later.', retry: false };
}
