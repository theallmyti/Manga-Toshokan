// Wrapper for the MangaUpdate Android plugin: install a newer release of this app. Not available on the web.

import { androidPlugin } from './android.js';

/** True when this build can install updates itself (Android shell with the plugin). */
export function canUpdateSelf() {
  return Boolean(androidPlugin('MangaUpdate'));
}

/** Whether Android has been told to let this app install updates. */
export async function installsAllowed() {
  try {
    return Boolean((await androidPlugin('MangaUpdate')?.status())?.canInstall);
  } catch {
    return false;
  }
}

/** Opens Android's Install unknown apps switch for this app. */
export async function allowInstalls() {
  try {
    await androidPlugin('MangaUpdate')?.allow();
  } catch { /* the person can find the switch in Android settings */ }
}

let running = null;

/**
 * Downloads and installs a release. Input: { downloadUrl, sha256 } and onProgress(percent).
 * Result: { started: true } or { started: false, reason }.
 * A call made while one is running gets the same answer: two downloads would write over one file.
 * A failed try is made once more, as the first often fails and the next works.
 */
export function installRelease(release, onProgress = () => {}) {
  running ||= (async () => {
    const first = await attempt(release, onProgress);
    return first.started ? first : attempt(release, onProgress);
  })().finally(() => { running = null; });
  return running;
}

/** One download and install try. Input and result: as installRelease. */
async function attempt(release, onProgress) {
  let listening = null;
  try {
    listening = await androidPlugin('MangaUpdate')?.addListener?.('progress', (step) => onProgress(Number(step?.percent) || 0));
    const out = await androidPlugin('MangaUpdate')?.install({ url: release.downloadUrl, sha256: release.sha256 });
    return out?.started ? { started: true, confirm: Boolean(out.confirm) } : { started: false, reason: 'Update did not start.' };
  } catch (error) {
    return { started: false, reason: String(error?.message || 'Update failed.').slice(0, 80) };
  } finally {
    listening?.remove?.();
  }
}
