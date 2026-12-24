// "Why no alerts?" helper: turns what the phone reports into plain lines and the one action that helps.
// Used by Settings > Notifications (screens/settings.js) with the answer of platform/notify.js alertsHealth(). No screen, no network.

/** Where to read about phone makers that stop apps in the background. */
export const DONTKILL_URL = 'https://dontkillmyapp.com/';
const HOUR_MS = 3_600_000;

/** Plain age of a time: "just now", "20 minutes ago", "5 hours ago", "3 days ago". Future or bad times read "just now". */
export function ago(at, now) {
  const diff = now - at;
  if (!(diff >= 60_000)) return 'just now';
  const minutes = Math.floor(diff / 60_000);
  if (minutes < 60) return `${minutes} ${minutes === 1 ? 'minute' : 'minutes'} ago`;
  const hours = Math.floor(diff / HOUR_MS);
  if (hours < 48) return `${hours} ${hours === 1 ? 'hour' : 'hours'} ago`;
  return `${Math.floor(hours / 24)} days ago`;
}

/**
 * Describes the state. Input: { permission: 'granted'|'denied'|'unsupported'|'', battery: 'on'|'off'|'unknown', lastCheck: ms or null, now: ms }.
 * Result: { rows: [{ label, text, ok }], hint, canOpenSettings }. ok is true, false or null (unknown). The hint names the most likely cause.
 */
export function describeAlerts({ permission = '', battery = 'unknown', lastCheck = null, now } = {}) {
  const allowed = permission === 'granted';
  const permText = allowed ? 'Allowed' : permission === 'unsupported' ? 'Not available here' : 'Off';
  const batText = battery === 'on' ? 'On, may stop alerts' : battery === 'off' ? 'Off' : 'Unknown';
  const hasCheck = Number.isFinite(lastCheck) && lastCheck > 0;
  const stale = hasCheck && now - lastCheck > 12 * HOUR_MS;
  const checkText = hasCheck ? `${ago(lastCheck, now)}${stale ? '. That is longer than expected.' : ''}` : 'No check has run yet';
  let hint;
  if (permission === 'unsupported') hint = 'This device cannot show phone notifications.';
  else if (!allowed) hint = 'Allow phone notifications above, or in Android settings.';
  else if (battery === 'on' && (stale || !hasCheck)) hint = 'Battery saving is likely stopping the check. Choose "Don\'t optimise" for this app.';
  else if (stale || !hasCheck) hint = 'The check has not run for a while. Open the app once, and check again later.';
  else if (battery === 'on') hint = 'Alerts work now. Battery saving can still stop them later.';
  else hint = 'Nothing looks wrong. Alerts only come when a new chapter is found and it is not quiet hours.';
  return {
    rows: [
      { label: 'Notifications', text: permText, ok: allowed },
      { label: 'Battery saving for this app', text: batText, ok: battery === 'unknown' ? null : battery === 'off' },
      { label: 'Last background check', text: checkText, ok: hasCheck ? !stale : false },
    ],
    hint,
    canOpenSettings: permission !== 'unsupported',
  };
}
