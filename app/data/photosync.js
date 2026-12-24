// The profile picture follows the account: a change made here is sent up, otherwise the server's picture is taken.

/**
 * Brings this phone and the server to one picture.
 * Input: api { loadPhoto, savePhoto }, read() -> the phone's profile record or null, write(record).
 * The record's photoWaiting marks a change made here that the server has not had. Result: the picture to show.
 */
export async function syncPhoto({ api, read, write }) {
  const before = (await read()) || {};
  /** True once the picture was changed here while the server was being asked. */
  const changed = async () => {
    const now = (await read()) || {};
    return now.photo !== before.photo || now.photoWaiting !== before.photoWaiting ? now : null;
  };
  // A picture chosen before it could be shared goes up when the server has never had one.
  const held = before.photoWaiting ? null : await api.loadPhoto();
  if (held === null) {
    if (before.photoWaiting || before.photo) await api.savePhoto(before.photo || '');
    const now = await changed();
    if (now) return now.photo || '';
    await write({ ...before, photo: before.photo || '', photoWaiting: false });
    return before.photo || '';
  }
  const now = await changed();
  if (now) return now.photo || '';
  if (held !== before.photo) await write({ ...before, photo: held });
  return held;
}
