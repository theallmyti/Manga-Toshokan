// The new database's size and link limits, with the plain messages forms show before saving.
// Used by Add/Edit, For You, Settings sites and First Run so the phone never queues a value the database refuses.

import { COVERS } from './covers.js';

export const LIMITS = { name: 120, title: 300, author: 200, site: 160, genre: 80, genres: 20, url: 2048, sites: 20 };

// Same shape as library_internal.web_link in database/001_library.sql.
const WEB_LINK = /^https?:\/\/[a-z0-9.-]+(:[0-9]{1,5})?([/?#][^\u0000- \u007f]*)?$/i;

/** Input: a link. Result: '' when the database accepts it, otherwise one sentence to show under the field. */
export function linkProblem(url) {
  const text = String(url ?? '').trim();
  if (text.length > LIMITS.url) return 'This link is too long to save.';
  return WEB_LINK.test(text) ? '' : 'This link cannot be saved. Check for spaces or unusual letters in the site name.';
}

/** Keeps a cover only if it can be saved: an https link or a built-in drawing. Result: the cover or ''. */
export function savedCover(cover) {
  const text = String(cover ?? '');
  if (Object.hasOwn(COVERS, text)) return text;
  return /^https:/i.test(text) && !linkProblem(text) ? text : '';
}

/** Input: any of { title, author, genres, saved }. Result: messages by form field name for values that are too big. */
export function textProblems({ title, author, genres, saved } = {}) {
  const out = {};
  if (title !== undefined && title.length > LIMITS.title) out.title = `Use at most ${LIMITS.title} characters.`;
  if (author !== undefined && author.length > LIMITS.author) out.author = `Use at most ${LIMITS.author} characters.`;
  if (genres !== undefined && (genres.length > LIMITS.genres || genres.some((g) => g.length > LIMITS.genre))) {
    out.genres = `Use at most ${LIMITS.genres} genres of ${LIMITS.genre} characters each.`;
  }
  if (saved !== undefined && saved.length > LIMITS.site) out.saved = `Use at most ${LIMITS.site} characters.`;
  return out;
}

/** Checks one more reading site against the list. Result: '' when it can be added, otherwise a sentence. */
export function siteProblem(name, url, count) {
  if (count >= LIMITS.sites) return `You can save at most ${LIMITS.sites} sites.`;
  if (name.length > LIMITS.site) return 'This site name is too long to save.';
  return linkProblem(url);
}
