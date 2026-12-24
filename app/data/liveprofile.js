// The signed-in person's profile (name, username, 18+) for the real library: kept in the database, with a copy on this phone.
// If the database tables are not set up yet, or there is no connection, the phone's copy is used so the questions are asked only once.

/** Wraps the database profile calls (remote, may be null) with the phone's copy (local: { read, write }). */
export function createLiveProfile({ remote, local }) {
  /** The phone's copy when the person has finished first run, else null. */
  async function mine() {
    try {
      const saved = await local.read();
      return saved?.completed && saved.name && saved.username ? saved : null;
    } catch {
      return null;
    }
  }

  /** Keeps the answers on this phone; a failure here never blocks the person. */
  async function keep(profile) {
    try { await local.write({ completed: true, name: profile.name, username: profile.username, adult: profile.adult === true }); } catch { /* phone copy is a bonus */ }
  }

  /** Reads the profile from the database, else the phone's copy, else null (first run is needed). */
  async function loadProfile() {
    let row = null;
    let reached = false;
    try {
      row = await remote?.loadProfile();
      reached = Boolean(remote);
    } catch { /* tables missing or offline: use the phone's copy */ }
    if (row) {
      await keep(row);
      return row;
    }
    const copy = await mine();
    if (copy && reached) {
      // Answers given before the database could hold them are sent up now. A failure is tried again next time.
      try { await remote.saveProfile({ name: copy.name, username: copy.username, adult: copy.adult === true }); } catch { /* later */ }
    }
    return copy ? { name: copy.name, username: copy.username, adult: copy.adult === true } : null;
  }

  /** Saves to the database and the phone. A taken username is refused; any other database problem keeps the phone's copy. */
  async function saveProfile(profile) {
    let saved = profile;
    try {
      saved = (await remote?.saveProfile(profile)) || profile;
    } catch (error) {
      if (error?.code === 'USERNAME_TAKEN') throw error;
    }
    await keep(saved);
    return saved;
  }

  return { loadProfile, saveProfile };
}
