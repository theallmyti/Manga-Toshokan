// Reading public pages for autofill. Only the Android app can do it; web pages are blocked by most sites.
// Used by start.js, which hands readPageText to data/lookup.js.

import { androidPlugin } from './android.js';

/** True when this device can read other websites for autofill. */
export function canReadPages() {
  return Boolean(androidPlugin('MangaPages'));
}

/** Gives the text of an https page or catalogue answer (body makes it a question). Result: text, '' when unreadable. */
export async function readPageText(url, body) {
  const plugin = androidPlugin('MangaPages');
  if (!plugin) return '';
  const out = await plugin.text(body === undefined ? { url } : { url, body });
  return out?.text ?? '';
}
