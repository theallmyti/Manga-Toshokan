// Normalizes moved reading-site addresses and validates public HTTPS links for the in-app browser.

const MOVED = { 'aquareader.org': 'aquamanga.io', 'aquareader.net': 'aquamanga.io' };

/**
 * Gives the address a saved link or site name should use now.
 * Input: a link or a bare site name. Result: the same text with a moved host replaced; anything else is returned unchanged.
 */
export function currentAddress(value) {
  if (typeof value !== 'string' || !value) return value;
  return value.replace(/^((?:https?:\/\/)?)(?:www\.)?([a-z0-9.-]+)(?=$|[/:?#])/i, (all, scheme, host) => {
    const to = MOVED[host.toLowerCase()];
    return to ? scheme + to : all;
  });
}

const LOCAL_HOSTS = new Set(['localhost', 'local', 'internal', 'lan']);

/** Validates an https URL pointing to a public hostname (no IPs, localhost, private suffixes, or credentials). */
export function parsePublicHttpsUrl(url) {
  if (typeof url !== 'string') return null;
  const text = url.trim();
  const authority = /^https:\/\/([^/?#]+)/i.exec(text)?.[1];
  if (!authority || /[\\\u0000-\u001f\u007f]/.test(text) || authority.includes('@')) return null;
  try {
    const parsed = new URL(text);
    if (parsed.protocol !== 'https:' || parsed.username || parsed.password) return null;
    const host = parsed.hostname.toLowerCase().replace(/\.+$/, '');
    if (!host || !host.includes('.') || host.startsWith('[') || host.includes(':')) return null;
    if (LOCAL_HOSTS.has(host) || /\.(?:localhost|local|internal|home\.arpa|lan)$/i.test(host)) return null;
    if (/^\d{1,3}(?:\.\d{1,3}){3}$/.test(host)) return null;
    if (/^(?:\d+|0x[0-9a-f]+|0[0-7]+)(?:\.(?:\d+|0x[0-9a-f]+|0[0-7]+))*$/i.test(host)) return null;
    return parsed.href;
  } catch {
    return null;
  }
}
