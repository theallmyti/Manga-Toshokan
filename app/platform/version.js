// Supplies the installed package version to the app update screen.

import { androidPlugin } from './android.js';

/** Returns Android versionCode and versionName, or null on web or if unavailable. */
export async function getAppVersion() {
  try {
    return await androidPlugin('MangaVersion')?.getVersion() ?? null;
  } catch {
    return null;
  }
}
