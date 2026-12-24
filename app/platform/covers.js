// Kept covers: on Android the native part downloads and stores them; elsewhere the web address is used as it is.
// Used by ui/covers.js (cards) and start.js (saving the whole library in the background).

import { coverIsGone } from '../core/covers.js';
import { androidPlugin } from './android.js';

const known = new Map();
const missing = new Set();

/** True when covers can be kept on this device. */
export function canKeepCovers() {
  return Boolean(androidPlugin('MangaCovers'));
}

/** True once the Android loader reports that a cover was missing or removed during this session. */
export function keptCoverMissing(url) {
  return missing.has(url);
}

/**
 * Gives a local address for a kept https cover, saving it first when needed.
 * Input: the web address and the owner's size limit in bytes. Result: a local address, or '' when it could not be saved.
 */
export async function keptCover(url, limit) {
  const plugin = androidPlugin('MangaCovers');
  if (!plugin || !/^https:\/\//i.test(url) || keptCoverMissing(url)) return '';
  if (!known.has(url)) {
    const wanted = plugin.get({ url, limit })
      .then((r) => {
        if (known.get(url) === wanted && coverIsGone(r?.status)) missing.add(url);
        return r?.path ? globalThis.Capacitor.convertFileSrc(r.path) : '';
      })
      .catch(() => '');
    known.set(url, wanted);
    wanted.then((src) => { if (!src && known.get(url) === wanted) known.delete(url); });
  }
  return known.get(url);
}

/** Warms covers a few at a time and checks shouldKeep before starting each address. */
export async function keepAll(urls, limit, atOnce = 3, shouldKeep = () => true) {
  if (!canKeepCovers()) return;
  const list = [...new Set(urls)].filter((u) => /^https:\/\//i.test(u));
  let next = 0;
  /** Takes covers from the shared list until none are left. */
  async function worker() {
    while (next < list.length) {
      const url = list[next++];
      if (shouldKeep(url)) await keptCover(url, limit);
    }
  }
  await Promise.all(Array.from({ length: atOnce }, worker));
}

/** Removes every kept cover. */
export async function forgetCovers() {
  known.clear();
  await androidPlugin('MangaCovers')?.clear();
}
