// Sends a request to the person's own AI service. Only the Android app can; the native side allows only known AI hosts.
// Used by start.js, which hands sendAI to data/aipicks.js.

import { androidPlugin } from './android.js';

/** True when this device can talk to an AI service. */
export function canAskAI() {
  return Boolean(androidPlugin('MangaAI'));
}

/** One request. Input: { url, key, body } (no body means a list request). Result: { status, text }. */
export async function sendAI({ url, key, body }) {
  const plugin = androidPlugin('MangaAI');
  if (!plugin) return { status: 0, text: '' };
  return plugin.send(body === undefined ? { url, key } : { url, key, body });
}
