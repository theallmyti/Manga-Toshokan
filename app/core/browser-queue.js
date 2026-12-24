// Selects and rotates public series links for the foreground browser checker.

import { parsePublicHttpsUrl } from './addresses.js';
import { checkState } from './chapters.js';
import { readStatus } from './status.js';

export const BROWSER_RUN_LIMIT = 20;
export const BROWSER_LOAD_GAP_MS = 4_000;
const DAY = 86_400_000;
const RETRY_REASONS = new Set(['bot_check', 'http_403', 'no_chapters']);

/** Selects one usable public link, preferring the reader's link over the highest known source. */
export function browserTarget(entry) {
  if (!entry || entry.private || entry.trashedAt != null) return null;
  const status = readStatus(entry.status)?.status;
  if (status === 'completed' || status === 'cancelled' || entry.status === 'dropped') return null;
  const sources = [...(entry.sources ?? [])];
  sources.sort((a, b) => (b.chapter ?? -1) - (a.chapter ?? -1));
  for (const source of [entry, ...sources]) {
    const url = parsePublicHttpsUrl(source.url);
    if (!url) continue;
    const hostname = new URL(url).hostname.replace(/\.+$/, '');
    return { id: entry.id, url, site: source.site || hostname, host: hostname.replace(/^www\./, '') };
  }
  return null;
}

/** Lists due candidates in least recently attempted order, optionally restricted to one series. */
export function browserQueue(entries, now, id = '') {
  const queue = [];
  for (const entry of entries) {
    if (id && entry.id !== id) continue;
    const target = browserTarget(entry);
    if (!target) continue;
    const { checkedAt, lastAttemptAt, reason } = checkState(entry, now);
    if (!RETRY_REASONS.has(reason) && checkedAt !== null && now - checkedAt <= DAY) continue;
    queue.push({ ...target, lastActivity: Math.max(checkedAt ?? -1, lastAttemptAt ?? -1) });
  }
  return queue.sort((a, b) => a.lastActivity - b.lastActivity);
}

/** Finds the next eligible queue index, leaving same-host candidates in place for a later turn. */
export function nextBrowserCheck(queue, previousHost, blockedHosts, preferredHost = '') {
  /** Checks whether a host can load now without repeating the last host or retrying a block. */
  const allowed = ({ host }) => host !== previousHost && !blockedHosts.has(host);
  const preferred = preferredHost ? queue.findIndex((item) => item.host === preferredHost && allowed(item)) : -1;
  return preferred >= 0 ? preferred : queue.findIndex(allowed);
}
