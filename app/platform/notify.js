// Wraps local Android notifications and a browser notification stand-in for screens.

import { androidPlugin, isAndroid } from './android.js';
import { isQuiet, SUMMARY_MS } from '../core/quiet.js';

/** Encodes the core quiet-hours rule as a day of local minutes for the offline Android job. */
function quietMinutes(quiet) {
  if (!quiet?.on || ![quiet.start, quiet.end].every((time) => Number.isInteger(time) && time >= 0 && time < 1440)) return '';
  return Array.from({ length: 1440 }, (_, minute) => isQuiet(minute, quiet) ? '1' : '0').join('');
}

/** Returns whether Android or the browser exposes a notification API. */
export function canNotify() {
  return isAndroid() ? Boolean(androidPlugin('MangaNotifications')) : typeof Notification !== 'undefined';
}

/** Requests notification permission and resolves to the platform's permission status. */
export async function requestNotifyPermission() {
  if (!canNotify()) return 'unsupported';
  if (isAndroid()) return (await androidPlugin('MangaNotifications').request()).status;
  return Notification.requestPermission();
}

/** Posts an ordinary alert when granted. Android checks the saved quiet schedule. */
export function showNotification({ title, body }) {
  if (isAndroid()) {
    const notifications = androidPlugin('MangaNotifications');
    return notifications ? notifications.show({ title, body }) : Promise.resolve({ ok: false });
  }
  if (!canNotify() || Notification.permission !== 'granted') {
    return { ok: false, demo: true };
  }
  new Notification(String(title || 'Manga Toshokan'), { body: String(body || '') });
  return { ok: true, demo: false };
}

/** Queues an Android Yes/No prompt identified by the caller's opaque ID and account. */
export async function showReadPrompt({ id, title, body, quiet, account, entryId = '', cover = '' }) {
  const notifications = androidPlugin('MangaNotifications');
  if (!notifications || !id || !account) return { ok: false };
  return notifications.prompt({
    id, entryId, title: entryId ? title : '', body: entryId ? body : '', cover: entryId && /^https:\/\//.test(cover) ? cover : '', quietMinutes: quietMinutes(quiet), account,
  });
}

/** Series ID the last "Open" button on a notification asked for (once), or ''. Never throws. */
export async function takeOpenRequest() {
  try { return (await androidPlugin('MangaNotifications')?.takeOpen?.())?.entryId || ''; } catch { return ''; }
}

/** Takes stored Yes/No answers for this account, or returns an empty list in the browser. */
export async function takeNotificationAnswers({ account } = {}) {
  const notifications = androidPlugin('MangaNotifications');
  if (!notifications || !account) return [];
  const { answers } = await notifications.takeAnswers({ account });
  return answers;
}

/** Sends public series IDs and an unread count for summaries and prompt revocation. */
export async function updateBackgroundCheck({ account, entries = [], quiet, intervalHours = 3, enabled = true } = {}) {
  const notifications = androidPlugin('MangaNotifications');
  if (!notifications) return { ok: false };
  if (!enabled) return notifications.update(account ? { enabled: false, account } : { enabled: false });
  if (!account) return { ok: false };
  const publicEntries = entries.filter((entry) => entry && !entry.private && entry.trashedAt == null);
  const publicIds = publicEntries.map((entry) => entry.id).filter((id) => typeof id === 'string' && id.length > 0).sort();
  const waiting = publicEntries.filter((entry) => Number.isFinite(entry.newCount) && entry.newCount > 0).length;
  return notifications.update({
    account, publicIds, waiting, quietMinutes: quietMinutes(quiet), summaryIntervalMs: SUMMARY_MS, intervalHours, enabled: true,
  });
}

/** Runs the local notification check now. Browser stand-in reports that no job ran. */
export async function checkSavedLibrary() {
  return await androidPlugin('MangaNotifications')?.check() ?? { ok: false, waiting: 0 };
}

/**
 * Reads what decides whether alerts arrive: { permission, battery: 'on'|'off'|'unknown', lastCheck: ms or null }.
 * The browser and old app shells answer unknown. Never throws.
 */
export async function alertsHealth() {
  const out = { permission: canNotify() ? '' : 'unsupported', battery: 'unknown', lastCheck: null };
  if (!isAndroid()) {
    if (canNotify() && typeof Notification !== 'undefined') out.permission = Notification.permission === 'granted' ? 'granted' : 'denied';
    return out;
  }
  const notifications = androidPlugin('MangaNotifications');
  if (!notifications?.status) return out;
  try {
    const answer = await notifications.status();
    out.permission = answer.allowed ? 'granted' : 'denied';
    if (typeof answer.batteryOptimized === 'boolean') out.battery = answer.batteryOptimized ? 'on' : 'off';
    if (Number.isFinite(answer.lastCheck) && answer.lastCheck > 0) out.lastCheck = answer.lastCheck;
  } catch { /* Unknown stays unknown. */ }
  return out;
}

/** Opens the Android page where battery saving is changed for this app. Result: { ok }. Browser and old shells: { ok: false }. */
export async function openBatterySettings() {
  const notifications = androidPlugin('MangaNotifications');
  if (!notifications?.openBatterySettings) return { ok: false };
  try { return await notifications.openBatterySettings(); } catch { return { ok: false }; }
}
