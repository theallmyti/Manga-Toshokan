// Entry and settings validation shared by the store, backup and demo server.
import { compareSites, countNew, parseChapter, tidy } from '../core/chapters.js';
import { coverLimit } from '../core/covers.js';
import { readStatus } from '../core/status.js';

export const DEFAULT_SETTINGS = {
  theme: 'system', background: 'blank', bar: 'floating', vibration: 'normal',
  coverLimit: coverLimit(), quiet: { on: false, start: 0, end: 0 },
  icon: '', blurredSearch: null, sites: [], aiKey: '',
};

const ENTRY_FIELDS = {
  title: '', aliases: [], author: '', genres: [], status: 'reading', season: null,
  url: '', site: '', cover: '', newCover: '', chapter: 0, sources: [], known: [],
  check: '', candidates: [], checkReason: '', lastAttemptAt: null, tried: [], private: false,
};

const CHECK_REASONS = new Set([
  'bot_check', 'http_403', 'rate_limited', 'timeout', 'network', 'parse_error',
  'no_chapters', 'not_found', 'match',
]);

/** Whether a value is a plain data object, including objects parsed from JSON. */
export function isRecord(value) {
  return value !== null && typeof value === 'object' &&
    [Object.prototype, null].includes(Object.getPrototypeOf(value));
}

/** Checks an object's keys against a schema. Throws a generic error without echoing user input. */
function checkKeys(value, schema) {
  if (!isRecord(value) || Object.keys(value).some((key) => !Object.hasOwn(schema, key))) {
    throw new Error('Unknown or invalid fields.');
  }
}

/** Returns text or throws a generic validation error. */
function text(value) {
  if (typeof value !== 'string') throw new Error('Expected text.');
  return value;
}

/** Returns a new list of validated text or throws for invalid input. */
function texts(value) {
  if (!Array.isArray(value)) throw new Error('Expected a list.');
  return Array.from(value, text);
}

/** Returns an allowed choice or throws without exposing the input. */
function choice(value, allowed) {
  if (!allowed.includes(value)) throw new Error('Invalid choice.');
  return value;
}

/** Parses chapter input with the core rule and throws if it is invalid. */
export function chapterNumber(value) {
  const number = parseChapter(value);
  if (number === null) throw new Error('Enter a valid chapter number.');
  return number;
}

/** Returns a valid time or null. Throws for other values. */
function timestamp(value) {
  if (value !== null && (!Number.isSafeInteger(value) || value < 0)) throw new Error('Invalid date.');
  return value;
}

/** Validates a web URL or cover reference without making a request. Returns the original reference. */
function address(value, cover = false) {
  const input = text(value).trim();
  if (!input) return '';
  if (cover && (/^data:image\/(?:png|jpeg|webp|gif|avif);base64,[a-z0-9+/=]+$/i.test(input) ||
    (!/[:\\\u0000-\u001f]/.test(input) && !input.startsWith('//')))) return input;
  try {
    const url = new URL(input);
    if (['https:', 'http:'].includes(url.protocol) && !url.username && !url.password) return input;
  } catch {
    // Invalid URLs receive the same message as unsupported schemes.
  }
  throw new Error('Invalid link.');
}

/** Copies up to the requested number of usable diagnostic records, skipping malformed items. */
function diagnosticList(value, limit, read) {
  const list = [];
  if (!Array.isArray(value)) return list;
  for (const item of value) {
    if (!isRecord(item)) continue;
    const record = read(item);
    if (record) list.push(record);
    if (list.length === limit) break;
  }
  return list;
}

/** Keeps the fields needed to confirm a match, rejecting malformed links and non-HTTPS addresses. */
function matchCandidate({ title, site, url, score }) {
  if (typeof title !== 'string' || !title.trim() || typeof site !== 'string' || !site.trim() ||
      !Number.isFinite(score) || typeof url !== 'string') return null;
  const link = url.trim();
  const authority = /^https:\/\/([^/?#]+)/i.exec(link)?.[1];
  if (!authority || authority.includes('@') || /[\\\u0000-\u001f\u007f]/.test(link)) return null;
  try {
    return { title: title.trim(), site: site.trim(), url: address(link), score };
  } catch {
    return null;
  }
}

/** Keeps only the site and status of a check attempt, both as non-empty strings. */
function triedSite({ site, status }) {
  if (typeof site !== 'string' || !site.trim() || typeof status !== 'string' || !status.trim()) return null;
  return { site: site.trim(), status: status.trim() };
}

/** Validates and copies user-editable fields. Throws for unknown fields or invalid values. */
export function entryPatch(value) {
  checkKeys(value, ENTRY_FIELDS);
  const patch = { ...value };
  for (const key of ['title', 'author', 'site']) if (Object.hasOwn(patch, key)) patch[key] = text(patch[key]);
  if (patch.title !== undefined && !patch.title.trim()) throw new Error('Enter a title.');
  for (const key of ['aliases', 'genres']) if (Object.hasOwn(patch, key)) patch[key] = texts(patch[key]);
  for (const key of ['url', 'cover', 'newCover']) {
    if (Object.hasOwn(patch, key)) patch[key] = address(patch[key], key !== 'url');
  }
  if (Object.hasOwn(patch, 'status')) {
    const parsed = readStatus(text(patch.status));
    if (!parsed) throw new Error('Invalid status.');
    patch.status = parsed.status;
    if (!Object.hasOwn(patch, 'season') && parsed.season !== null) patch.season = parsed.season;
  }
  if (Object.hasOwn(patch, 'season')) timestamp(patch.season);
  if (Object.hasOwn(patch, 'chapter')) patch.chapter = chapterNumber(patch.chapter);
  if (Object.hasOwn(patch, 'private')) choice(patch.private, [true, false]);
  if (Object.hasOwn(patch, 'check')) choice(patch.check, ['', 'failed', 'match', 'missing']);
  if (Object.hasOwn(patch, 'candidates')) patch.candidates = diagnosticList(patch.candidates, 5, matchCandidate);
  if (Object.hasOwn(patch, 'checkReason') && !CHECK_REASONS.has(patch.checkReason)) patch.checkReason = '';
  if (Object.hasOwn(patch, 'lastAttemptAt') && !Number.isFinite(patch.lastAttemptAt)) patch.lastAttemptAt = null;
  if (Object.hasOwn(patch, 'tried')) patch.tried = diagnosticList(patch.tried, 8, triedSite);
  if (Object.hasOwn(patch, 'known')) {
    if (!Array.isArray(patch.known)) throw new Error('Expected a list.');
    patch.known = Array.from(patch.known, chapterNumber);
  }
  if (Object.hasOwn(patch, 'sources')) {
    if (!Array.isArray(patch.sources)) throw new Error('Expected a list.');
    patch.sources = Array.from(patch.sources, (source) => {
      checkKeys(source, { site: '', url: '', chapter: null, checkedAt: null });
      return {
        site: text(source.site), url: address(source.url),
        chapter: source.chapter == null ? null : chapterNumber(source.chapter),
        checkedAt: timestamp(source.checkedAt ?? null),
      };
    });
  }
  return patch;
}

/** Builds a complete entry from user fields, an ID and a clock time. Throws for invalid data. */
export function makeEntry(data, id, now) {
  if (typeof id !== 'string' || !id || timestamp(now) === null) throw new Error('Invalid entry.');
  const fields = entryPatch({ ...ENTRY_FIELDS, ...entryPatch(data) });
  return { id, ...fields, trashedAt: null, addedAt: now, updatedAt: now, version: 0 };
}

/** Validates a complete stored or backup entry, removing inherited references. Throws for invalid data. */
export function readEntry(value) {
  if (!isRecord(value)) throw new Error('Invalid entry.');
  const { id, trashedAt, addedAt, updatedAt, version, chapter, ...fields } = value;
  const entry = makeEntry(fields, id, addedAt);
  if (timestamp(updatedAt) === null || timestamp(version) === null ||
      !Number.isFinite(chapter) || chapter < 0 || tidy(chapter) !== chapter) throw new Error('Invalid entry.');
  return { ...entry, chapter, trashedAt: timestamp(trashedAt), updatedAt, version };
}

/** Computes card fields without changing the saved copy. Returns a detached view entry. */
export function derive(entry) {
  const { highest, disagree } = compareSites(entry.sources);
  return { ...structuredClone(entry), highest, disagree, newCount: countNew(entry.chapter, entry.known, highest) };
}

/** Validates a partial settings update and merges quiet hours with the existing values. */
export function settingsPatch(value, current = DEFAULT_SETTINGS) {
  checkKeys(value, DEFAULT_SETTINGS);
  const patch = { ...value };
  if (Object.hasOwn(patch, 'theme')) choice(patch.theme, ['system', 'dark', 'light']);
  if (Object.hasOwn(patch, 'bar')) choice(patch.bar, ['floating', 'attached']);
  if (Object.hasOwn(patch, 'vibration')) choice(patch.vibration, ['off', 'light', 'medium', 'normal', 'strong']);
  if (Object.hasOwn(patch, 'blurredSearch')) choice(patch.blurredSearch, [true, false, null]);
  if (Object.hasOwn(patch, 'coverLimit')) patch.coverLimit = coverLimit(patch.coverLimit);
  for (const key of ['background', 'icon', 'aiKey']) if (Object.hasOwn(patch, key)) patch[key] = text(patch[key]);
  if (Object.hasOwn(patch, 'quiet')) {
    checkKeys(patch.quiet, DEFAULT_SETTINGS.quiet);
    patch.quiet = { ...current.quiet, ...patch.quiet };
    choice(patch.quiet.on, [true, false]);
    for (const minute of [patch.quiet.start, patch.quiet.end]) {
      if (!Number.isInteger(minute) || minute < 0 || minute >= 1440) throw new Error('Invalid quiet hours.');
    }
  }
  if (Object.hasOwn(patch, 'sites')) {
    if (!Array.isArray(patch.sites)) throw new Error('Expected a list.');
    patch.sites = Array.from(patch.sites, (site) => {
      checkKeys(site, { name: '', url: '' });
      return { name: text(site.name), url: address(site.url) };
    });
  }
  return patch;
}
