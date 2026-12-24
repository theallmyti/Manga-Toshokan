// Device-only Profile settings for start.js and the Profile screen.

import { BIO_LIMIT, favouriteIds } from '../core/profile.js';

/** Validates a settings snapshot read from the device or produced by a pending update. */
function normalize(value) {
  return {
    bio: typeof value?.bio === 'string' ? value.bio.trim().slice(0, BIO_LIMIT) : '',
    favourites: favouriteIds(value?.favourites),
  };
}

/** Opens one account's settings without involving the synced store, export or backup. */
export async function openProfileSettings(storage, account) {
  const key = `ui:profile-settings:v1:${account}`;
  let value = normalize(null);
  let pending = Promise.resolve();
  try { value = normalize(JSON.parse(await storage.get(key))); } catch { /* Missing or old data uses defaults. */ }
  return {
    /** Returns a fresh copy so screen code cannot modify committed settings. */
    get() { return normalize(value); },
    /** Queues a patch against the latest saved value. A failed write leaves it untouched and later writes can retry. */
    update(makePatch) {
      const saved = pending.then(async () => {
        const patch = makePatch(normalize(value));
        if (!patch) return false;
        const next = normalize({ ...value, ...patch });
        await storage.set(key, JSON.stringify(next));
        value = next;
        return true;
      });
      pending = saved.catch(() => {});
      return saved;
    },
  };
}
