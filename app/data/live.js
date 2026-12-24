// Read-only transport for the signed-in account's legacy manga table.
import { currentAddress } from '../core/addresses.js';
import { parseChapter } from '../core/chapters.js';
import { readStatus } from '../core/status.js';
import { isRecord, makeEntry } from './model.js';
import { initialRow } from './replica.js';
import { liveConfig, liveRequest, UnreadableLibraryRow, validAccount, validToken } from './live-http.js';

const COLUMNS = 'id,user_id,title,chapter,status,url,cover_url,source,last_known_chapter,last_checked_at,created_at';
const UUID = /^[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}$/i;

/** Normalizes the legacy primary key. Unsafe numeric IDs are refused to avoid merging two rows. */
function legacyId(value) {
  if (typeof value === 'number' && !Number.isSafeInteger(value)) return null;
  if (!['number', 'string'].includes(typeof value)) return null;
  const id = String(value);
  if (UUID.test(id)) return id.toLowerCase();
  if (!/^(0|[1-9]\d{0,18})$/.test(id) || BigInt(id) > 9223372036854775807n) return null;
  return id;
}

/** Tests the increasing primary-key order supplied by the table. */
function follows(id, previous) {
  if (previous === null) return true;
  const uuid = UUID.test(id);
  if (uuid !== UUID.test(previous)) return false;
  return uuid ? id > previous : BigInt(id) > BigInt(previous);
}

/** Reads an optional absolute link with the specified allowed protocols. */
function link(value, protocols) {
  if (value == null || value === '') return '';
  if (typeof value !== 'string' || !/^https?:\/\//i.test(value.trim())) return null;
  try {
    const url = new URL(value);
    if (protocols.includes(url.protocol) && !url.username && !url.password) return url.href;
  } catch { /* The caller reports the field without the invalid value. */ }
  return null;
}

/** Reads a legacy timestamp or returns null for an absent or invalid value. The old created_at column has no time zone and means UTC. */
function date(value) {
  if (typeof value !== 'string') return null;
  const parts = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})(?:\.\d+)?(Z|[+-]\d{2}:\d{2})?$/.exec(value);
  if (!parts) return null;
  const [year, month, day, hour, minute, second] = parts.slice(1, 7).map(Number);
  if (month < 1 || month > 12 || day < 1 || day > new Date(Date.UTC(year, month, 0)).getUTCDate() ||
      hour > 23 || minute > 59 || second > 59) return null;
  const result = Date.parse(parts[7] ? value : `${value}Z`);
  return Number.isSafeInteger(result) && result >= 0 ? result : null;
}

/** Reads a scalar chapter using the core rule. Other JSON types are invalid. */
function legacyChapter(value) {
  return ['string', 'number'].includes(typeof value) ? parseChapter(value) : null;
}

/** Maps a legacy row using the core rules and reports any invalid field without including row content. */
function mapRow(row, id, position) {
  const chapter = legacyChapter(row.chapter);
  const status = typeof row.status === 'string' ? readStatus(row.status) : null;
  const url = link(currentAddress(row.url), ['http:', 'https:']);
  const cover = link(currentAddress(row.cover_url), ['https:']);
  const addedAt = date(row.created_at);
  const checkedAt = date(row.last_checked_at);
  const hasLatest = row.last_known_chapter != null && row.last_known_chapter !== '';
  const latest = hasLatest ? legacyChapter(row.last_known_chapter) : null;
  const problems = [
    ['title', typeof row.title !== 'string' || !row.title.trim()],
    ['chapter', chapter === null], ['status', status === null],
    ['series link', url === null], ['cover', cover === null],
    ['site', row.source != null && typeof row.source !== 'string'],
    ['latest chapter', hasLatest && latest === null],
    ['date added', addedAt === null],
    ['last checked', row.last_checked_at != null && checkedAt === null],
  ];
  const invalid = problems.find(([, failed]) => failed);
  if (invalid) throw new UnreadableLibraryRow(position, invalid[0]);
  const site = currentAddress(row.source?.trim()) || (url ? new URL(url).hostname : '');
  const sources = site || url || latest !== null || checkedAt !== null ? [{ site, url, chapter: latest, checkedAt }] : [];
  const entry = makeEntry({ title: row.title, chapter, ...status, site, url, cover, sources }, id, addedAt);
  return { ...initialRow(entry), applied: [] };
}

/**
 * Private series of the read-only library live only on this phone, so nothing is asked of the server:
 * the phone's own lock opens them, and after too many wrong tries the account password does.
 */
function privateAccess(auth) {
  return {
    async unlock(proof, { recovering = false } = {}) {
      if (proof?.kind === 'device' && !recovering) return 'device';
      if (proof?.kind === 'password' && await auth.checkPassword?.(proof.value)) return 'password';
      return null;
    },
    async lock() {},
  };
}

/** Creates a live API. The injected auth supplies { account, accessToken } from getSession(). */
export function createLiveApi({ config, auth, fetch, pageSize = 500 }) {
  const { origin, key } = liveConfig(config);
  if (!Number.isInteger(pageSize) || pageSize < 1 || pageSize > 1000) throw new Error('Invalid library page size.');
  /** Refuses uploads and remote settings changes without issuing a request. */
  async function readOnly() { throw new Error('Real library is read-only. Changes stay on this phone.'); }

  /** Verifies the active account before and after reading the complete library. */
  async function credentials(expected) {
    const session = await auth.getSession();
    if (!validAccount(session?.account) || !validToken(session?.accessToken) ||
        (expected != null && expected !== session.account)) {
      throw new Error('The library account is no longer signed in.');
    }
    return session;
  }

  /** Reads one ordered page. No caller or response can choose its path or method. */
  async function getPage(session, after) {
    const url = new URL('/rest/v1/manga', origin);
    url.searchParams.set('select', COLUMNS);
    url.searchParams.set('user_id', `eq.${session.account}`);
    url.searchParams.set('order', 'id.asc');
    url.searchParams.set('limit', String(pageSize));
    if (after !== null) url.searchParams.set('id', `gt.${after}`);
    const response = await liveRequest(fetch, url, {
      method: 'GET', headers: { apikey: key, Authorization: `Bearer ${session.accessToken}` },
    });
    if (!response.ok) throw new Error('Could not read the real library.');
    let rows;
    try { rows = await response.json(); } catch { throw new Error('Invalid library response.'); }
    if (!Array.isArray(rows) || rows.length > pageSize) throw new Error('Invalid library response.');
    return rows;
  }

  /** Returns a complete snapshot and tombstones. Any failed page leaves the previous cursor intact. */
  async function pull(since, { account } = {}) {
    const { account: owner } = await credentials(account);
    if (since != null && (since.account !== owner || !Array.isArray(since.ids) ||
        since.ids.some((id) => typeof id !== 'string' || legacyId(id) !== id))) {
      throw new Error('Invalid library cursor.');
    }
    const changes = [];
    const ids = new Set();
    let previous = null;
    for (;;) {
      const session = await credentials(owner);
      const page = await getPage(session, previous);
      if (!page.length) break;
      for (const row of page) {
        const position = ids.size + 1;
        if (!isRecord(row)) throw new UnreadableLibraryRow(position, 'record');
        if (row.user_id !== owner) throw new Error('Could not verify library ownership.');
        const id = legacyId(row.id);
        if (!id || !follows(id, previous)) throw new UnreadableLibraryRow(position, 'ID or order');
        changes.push(mapRow(row, id, position));
        previous = id;
        ids.add(id);
      }
    }
    await credentials(owner);
    for (const id of new Set(since?.ids)) {
      if (!ids.has(id)) changes.push({ id, entry: null, version: 0, applied: [] });
    }
    return { changes, cursor: { account: owner, ids: [...ids] } };
  }

  return { readOnly: true, pull, push: readOnly, setSettings: readOnly, ...privateAccess(auth) };
}
