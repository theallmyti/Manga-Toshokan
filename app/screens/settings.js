// Settings sheet (design B), detail screens (Appearance, Bar & vibration, Notifications, Reading sites, Suggestions, Cover storage), and Background/Icon/Backup/Privacy screens.
// Reads and writes settings through store.setSettings() and uses core/covers.js for storage limits.

import { PROVIDERS, detectProvider, providerFor } from '../core/ai.js';
import { coverLimit } from '../core/covers.js';
import { buzz } from '../platform/haptics.js';
import { forgetCovers } from '../platform/covers.js';
import * as files from '../platform/files.js';
import { isSafeUrl, openExternal } from '../platform/links.js';
import { DONTKILL_URL, describeAlerts } from '../core/alerts-help.js';
import * as notify from '../platform/notify.js';
import { $, afterPaint, cssUrl, esc, icon } from '../ui/dom.js';
import { siteProblem } from '../ui/limits.js';
import { applyLook, resolvePic } from '../ui/bar.js';
import { blockHTML, btn, entryMetrics, fieldError, fieldHTML, headHTML, press, segHTML } from '../ui/card.js';
import { BACKGROUNDS, bookHTML, rememberCustomPicture } from '../ui/covers.js';
import { snack } from '../ui/notice.js';
import { closeAll, closePanel, openPanel, panelBy, say } from '../ui/panel.js';
import { avatarHTML } from './account.js';
import { usageSettingsHTML } from './profile-usage.js';
import { usageShareSettingsHTML } from './usage-share-ui.js';
import { lockRuntime } from './private.js';
import { moonSunHTML, playDownload, downloadHTML, ring, setMoonSun } from '../ui/micro.js';
import { dispatchAction, getStore, go, goBackScreen, onLeaveScreen, onRenderScreen, onRestoreSettings, preferenceState, registerActions, registerScreens, render, state, trySave, ui } from '../ui/router.js';

const MB = 1024 * 1024;
const THEME_LABELS = { system: 'System', dark: 'Dark', light: 'Light' };
const BAR_LABELS = { floating: 'Floating', attached: 'Attached' };
const VIB_LABELS = { off: 'Off', light: 'Light', medium: 'Medium', normal: 'Normal', strong: 'Strong' };
const LIMIT_PRESETS = [100 * MB, 200 * MB, 350 * MB, 500 * MB];

const BG_CSS_CACHE = new Map();
const SPLIT_BOOKS = '<span class="books split" aria-hidden="true"><span data-theme="dark"><svg aria-hidden="true"><use href="#shelf"/></svg></span><span data-theme="light"><svg aria-hidden="true"><use href="#shelf"/></svg></span></span>';
const DARK_BOOKS = '<span class="books" aria-hidden="true"><span data-theme="dark"><svg aria-hidden="true"><use href="#shelf"/></svg></span></span>';
const LIGHT_BOOKS = '<span class="books" aria-hidden="true"><span data-theme="light"><svg aria-hidden="true"><use href="#shelf"/></svg></span></span>';
const BACKUP_RESTORE_BLOCK = blockHTML('Restore', `<p>Choose a backup file. You see what is in it before anything changes.</p>${btn('restoreBackup', 'Choose a file')}`);
const BACKUP_AUTO_BLOCK = blockHTML('Automatic', '<p>Automatic backups are not set up yet. Save a backup file above when you want a copy.</p>');
const PRIVACY_PHONE_BLOCK = blockHTML('On this phone', '<p>Covers, up to your storage limit, and a +1 you made offline until it is sent.</p>');
const SERVER_CHECKS = 'Public series are checked on the server about every <span class="nowrap">3 hours</span>.';
const PRIVACY_BG_BLOCK = blockHTML('Checked in the background', `<p>Public MangaDex pages on Android to find new series matching your genres, and your saved library on this phone for chapter notification summaries. ${SERVER_CHECKS}</p>`);
const PRIVACY_AI_BLOCK = blockHTML('AI key', '<p>Optional. The key stays on this phone. When you ask for AI picks, your series titles and genres (never private ones) are sent to the company the key belongs to.</p>');

let cancelDetailFill;
let settingsRegistered = false;

/** Saves a preference and leaves the mounted controls intact on storage errors. */
function savePreference(patch) {
  return trySave(() => getStore().setSettings(patch), undefined, { redraw: false });
}

/** Counts replacement covers among visible library entries. */
function replacementCount(entries) {
  let count = 0;
  for (const entry of entries) if (entry.newCover) count += 1;
  return count;
}

/** Returns and caches a safe CSS url() string for a built-in background key. */
function cachedBgCssUrl(key) {
  if (!key || key === 'blank') return '';
  if (!BG_CSS_CACHE.has(key)) {
    const raw = resolvePic(key);
    BG_CSS_CACHE.set(key, raw ? cssUrl(raw) : '');
  }
  return BG_CSS_CACHE.get(key);
}

/** Fills the Background card preview and cached swatches after the choices can paint. */
function fillBackground() {
  const preview = $('#backgroundPreview');
  const [entry] = state().entries;
  if (preview) {
    preview.hidden = !entry;
    if (entry) preview.innerHTML = cardPreview(entry);
  }
  document.querySelectorAll('.swatch[data-bg-key]').forEach((el) => {
    const url = cachedBgCssUrl(el.dataset.bgKey);
    if (url) el.style.backgroundImage = `url('${url}')`;
  });
}

/** Fills the mounted index's library-derived values while preserving row identity and focus. */
function fillIndexSummaries(panel) {
  if (panel.closing || panelBy('settings') !== panel) return;
  const { entries, trash, settings } = state();
  const covers = replacementCount(entries);
  const trashSlot = $('[data-key="trash"] .value', panel.el);
  const coverSlot = $('[data-key="coverstorage"] .value', panel.el);
  if (trashSlot) trashSlot.textContent = trash.length ? `${trash.length} series` : 'Empty';
  if (coverSlot) coverSlot.textContent = covers ? `${covers} new ${covers === 1 ? 'cover' : 'covers'}` : formatLimitMB(settings.coverLimit);
}

/** Resolves the optional replacement-cover section after the storage controls can paint. */
function fillReplacementCovers() {
  const slot = $('#newCovers');
  if (!slot) return;
  const count = replacementCount(state().entries);
  slot.removeAttribute('aria-busy');
  if (count === 0) { slot.hidden = true; return; }
  $('p', slot).textContent = `${count} ${count === 1 ? 'series has' : 'series have'} a replacement cover to review.`;
  const review = $('button', slot);
  review.textContent = `Review ${count} new ${count === 1 ? 'cover' : 'covers'}`;
  review.disabled = false;
}

/** The name of the background in use. */
const backgroundName = (key = 'blank') => BACKGROUNDS.find(([k]) => k === key)?.[1] ?? 'Your picture';

/** Formats minutes after midnight as local HH:MM. */
function formatTime(mins = 0) {
  const m = ((Number(mins) || 0) % 1440 + 1440) % 1440;
  return `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;
}

/** Summarizes Quiet hours for the top-level Settings row without inferring OS permission. */
function quietSummary(quiet) {
  if (!quiet?.on) return 'Quiet hours off';
  const start = quiet.start ?? 0;
  const end = quiet.end ?? 0;
  if (start === end) return 'Choose different times';
  return `Quiet ${formatTime(start)}–${formatTime(end)}`;
}

/** Formats a cover storage limit in MB. */
function formatLimitMB(bytes) {
  const mb = coverLimit(bytes) / MB;
  return `${Number.isInteger(mb) ? mb : Number(mb.toFixed(1))} MB`;
}

/** Renders one navigation or action row on Settings and Appearance. */
function rowHTML({ act, key = '', iconName, iconHTML = '', label, value = '', arrow = true, cls = '' }) {
  const keyAttr = key ? ` data-key="${esc(key)}"` : '';
  const valHtml = value ? `<span class="value">${esc(value)}</span>` : '';
  const arrowHtml = arrow ? '<svg class="ic arrow" aria-hidden="true"><use href="#i-right"/></svg>' : '';
  return `<button type="button" class="line${cls ? ` ${cls}` : ''}" data-act="${esc(act)}"${keyAttr}>${iconHTML || icon(iconName)}<span class="grow-text">${esc(label)}</span>${valHtml}${arrowHtml}</button>`;
}

/** True when the screen is showing the dark theme right now (after System is resolved). */
function isDarkNow() {
  return document.documentElement.dataset.theme !== 'light';
}

/** Morphs every moon/sun glyph to match the theme that is showing. */
function syncMoonSun() {
  document.querySelectorAll('.mi-ms').forEach((svg) => setMoonSun(svg, isDarkNow()));
}

/** Updates the check icon on the Appearance theme cards in place without losing focus. */
function syncThemeCheck(active) {
  document.querySelectorAll('[data-act="theme"]').forEach((b) => {
    const ic = $('.ic', b);
    if (ic) showCheck(ic, b.dataset.key === active);
  });
}

/** Updates an SVG's hidden attribute so the same icon can be reused across selections. */
function showCheck(iconEl, visible) {
  if (visible) iconEl.removeAttribute('hidden');
  else iconEl.setAttribute('hidden', '');
}

/** Fills the "Why no alerts?" block with what the phone reports now. Does nothing once the screen has been left. */
async function fillAlertsHelp() {
  const body = $('#alertsHelpBody');
  if (!body) return;
  const health = await notify.alertsHealth();
  const again = $('#alertsHelpBody');
  if (!again) return;
  const info = describeAlerts({ ...health, permission: ui.notifyPermission === 'granted' ? 'granted' : health.permission, now: Date.now() });
  again.innerHTML = `<dl>${info.rows.map((r) => `<div><dt>${esc(r.label)}</dt><dd>${esc(r.text)}</dd></div>`).join('')}</dl>`
    + `<p class="hint">${esc(info.hint)}</p>`
    + (info.canOpenSettings ? btn('openBattery', 'Open Android settings') : '')
    + btn('openDontKill', 'Tips for your phone maker');
}

/** Maps a notification permission response to readable guidance. */
function notifyStatusText(answer) {
  if (answer === 'granted' || answer === true) return 'Notifications are on';
  if (answer === 'unsupported') return 'Phone notifications are not available on this device.';
  return 'Notifications are off. You can allow them in Android settings.';
}

/** What the app knows about the pasted AI key: the company found from it, or a choice to make. */
export function aiStatusHTML(key) {
  if (!key) return '<p class="hint">Paste a key from Google Gemini, Claude, OpenAI, DeepSeek, OpenRouter, Groq or xAI.</p>';
  const found = detectProvider(key);
  const using = providerFor(key, ui.aiProvider);
  const choose = found ? '' : `<p class="about">This kind of key can belong to more than one company. Which one is it?</p>${segHTML('aiProvider', Object.entries(PROVIDERS).map(([id, p]) => [id, p.name]), ui.aiProvider, 'stackable', 'AI company')}`;
  const line = `<p class="hint" id="aiUsingLine" data-provider="${esc(using || '')}"${using ? '' : ' hidden'}>${found ? 'Found' : 'Chosen'}: <b>${esc(PROVIDERS[using]?.name || '')}</b>. AI picks sends your series titles and genres there, never private ones.</p>`;
  const test = ui.testAI ? `<div id="aiTestWrap"${using ? '' : ' hidden'}><div class="stack">${btn('aiTest', 'Check this key')}</div><p class="hint" id="aiResult" role="status"></p></div>` : '';
  return choose + line + test;
}

/** Identifies the status content that a key needs, with a shared company picker for ambiguous keys. */
function aiKeyKind(key) {
  return key ? detectProvider(key) || 'choose' : 'empty';
}

/** Updates detection and selection text while preserving the provider choices for the same key kind. */
function syncAIStatus(key) {
  const box = $('#aiStatus');
  if (!box) return;
  const kind = aiKeyKind(key);
  if (box.dataset.kind !== kind) {
    box.dataset.kind = kind;
    box.innerHTML = aiStatusHTML(key);
    return;
  }
  const line = $('#aiUsingLine', box);
  if (!line) return;
  const using = providerFor(key, ui.aiProvider) || '';
  if (line.dataset.provider !== using) {
    line.dataset.provider = using;
    $('b', line).textContent = PROVIDERS[using]?.name || '';
    line.hidden = !using;
    press('aiProvider', ui.aiProvider);
    const wrap = $('#aiTestWrap', box);
    if (wrap) wrap.hidden = !using;
  }
  const result = $('#aiResult', box);
  if (result) result.textContent = '';
}

/** Saves edits in input order and updates provider detection when the saved key changes. */
async function saveAIKey(input) {
  const store = getStore();
  ui.aiKeyDraft = input.value;
  const key = input.value.trim();
  ui.aiPicks = null;
  ui.aiError = '';
  let changed = false;
  const res = await savePreference(({ aiKey }) => {
    changed = key !== aiKey;
    return changed ? { aiKey: key } : {};
  });
  if (store !== getStore()) return;
  if (res !== null) {
    // A different key may belong to a different company.
    if (changed && ui.aiProvider) {
      ui.aiProvider = '';
      await ui.saveAIProvider?.('');
    }
    if (input.isConnected && input.value === key) ui.aiKeyDraft = null;
  }
  syncAIStatus(preferenceState().settings.aiKey || '');
}

/** Renders one configured reading site row. */
function siteRowHTML(s, idx) {
  let host = s.url || '';
  try { host = new URL(s.url).hostname; } catch { /* keep raw */ }
  return `<div class="line site-row" data-url="${esc(s.url)}"><span class="grow-text"><strong>${esc(s.name)}</strong><small>${esc(host)}</small></span><button type="button" class="part" data-act="removeSite" data-idx="${idx}" data-url="${esc(s.url)}" aria-label="Remove ${esc(s.name)}">Remove</button></div>`;
}

/** Renders the list of configured reading sites with remove actions. */
function siteRows(sites = []) {
  if (!sites.length) return '<p class="hint">No reading sites yet. Paste a site link below to add one.</p>';
  return sites.map(siteRowHTML).join('');
}

/** Reconciles site additions and removals by URL, leaving existing rows mounted. */
function syncSiteRows(sites) {
  const list = $('#siteList');
  if (!list) return;
  const oldRows = new Map([...list.querySelectorAll('.site-row')].map((row) => [row.dataset.url, row]));
  if (!sites.length || !oldRows.size) { list.innerHTML = siteRows(sites); return; }
  sites.forEach((site, index) => {
    const row = oldRows.get(site.url);
    if (row) {
      $('[data-act="removeSite"]', row).dataset.idx = String(index);
      oldRows.delete(site.url);
    } else {
      const box = document.createElement('div');
      box.innerHTML = siteRowHTML(site, index);
      list.append(box.children[0]);
    }
  });
  oldRows.forEach((row) => row.remove());
}

/** Renders Quiet Hours From/To steppers when quiet hours are enabled (times stored as minutes after midnight). */
function quietHTML(quiet) {
  const start = quiet.start ?? 0;
  const end = quiet.end ?? 0;
  /** Renders one time-stepper row. */
  const row = (key, label, mins) => `<div class="step"><span>${label}</span><button type="button" class="part" data-act="quietStep" data-key="${key}" data-by="-1" aria-label="${label}, one hour earlier">${icon('minus', true)}</button><b data-quiet-time="${key}">${formatTime(mins)}</b><button type="button" class="part" data-act="quietStep" data-key="${key}" data-by="1" aria-label="${label}, one hour later">${icon('plus', true)}</button></div>`;
  return row('start', 'From', start)
    + row('end', 'To', end)
    + `<p class="hint" id="quietEqualNote">${start === end ? 'Choose different times to mute alerts.' : ''}</p>`;
}

/** Reflects the saved Quiet hours settings without replacing the switch or stepper controls. */
function syncQuiet(quiet) {
  const times = $('#quietTimes');
  const sw = $('[data-act="quiet"]');
  if (!times || !sw) return;
  const checked = String(Boolean(quiet.on));
  if (sw.getAttribute('aria-checked') !== checked) {
    sw.setAttribute('aria-checked', checked);
    sw.dataset.key = quiet.on ? 'off' : 'on';
    showCheck($('.ic', sw), quiet.on);
    times.hidden = !quiet.on;
  }
  for (const key of ['start', 'end']) {
    const time = $(`[data-quiet-time="${key}"]`, times);
    const text = formatTime(quiet[key]);
    if (time.textContent !== text) time.textContent = text;
  }
  const note = $('#quietEqualNote', times);
  const text = (quiet.start ?? 0) === (quiet.end ?? 0) ? 'Choose different times to mute alerts.' : '';
  if (note.textContent !== text) note.textContent = text;
}

/** Opens the Settings sheet: Profile and Preferences in partial, Library and Storage & app on expand. */
export function settingsPanel(o = {}) {
  const { settings, waiting } = preferenceState();
  const quiet = settings.quiet || { on: false, start: 0, end: 0 };
  const accountSub = ui.accountEmail || ui.username;
  const profileName = ui.name && ui.name !== ui.accountEmail ? ui.name : 'Your profile';
  const waitLine = (ui.liveMode || ui.onSignOut) && waiting > 0
    ? `${waiting} change${waiting === 1 ? '' : 's'} waiting on this phone`
    : '';
  const localLine = ui.liveMode && !ui.synced ? 'Changes stay on this phone for now' : '';
  const profileAria = [profileName, accountSub, waitLine, localLine, 'Profile'].filter(Boolean).join(', ');
  const profileRow = `<div class="surface profile"><button type="button" class="who" data-act="goto" data-key="account" aria-label="${esc(profileAria)}">${avatarHTML()}<span class="grow-text"><strong>${esc(profileName)}</strong>${accountSub ? `<small>${esc(accountSub)}</small>` : ''}${waitLine ? `<small>${esc(waitLine)}</small>` : ''}${localLine ? `<small>${esc(localLine)}</small>` : ''}</span><svg class="ic arrow" aria-hidden="true"><use href="#i-right"/></svg></button></div>`;

  const themeName = THEME_LABELS[settings.theme || 'system'] || 'System';
  const barVibValue = `${BAR_LABELS[settings.bar || 'floating'] || 'Floating'} · ${VIB_LABELS[settings.vibration || 'normal'] || 'Normal'}`;
  const siteCount = (settings.sites || []).length;
  const sitesValue = `${siteCount} ${siteCount === 1 ? 'site' : 'sites'}`;
  const recValue = ui.rec === 'ai' ? 'AI picks' : 'Library match';
  const versionValue = ui.appVersionName ? `Version ${ui.appVersionName}` : `Build ${ui.appVersion}`;

  const callerClose = o.onClose;
  let cancelFill;
  const panel = openPanel({
    key: 'settings',
    title: 'Settings',
    expand: 'Show all settings',
    ...o,
    onClose: () => {
      cancelFill?.();
      callerClose?.();
      if (!ui.enteringSettingsSubscreen) ui.settingsReturn = null;
    },
    body: `<div class="settings-index">${profileRow}
      <section class="surface" aria-label="Preferences">
        ${rowHTML({ act: 'goto', key: 'appearance', iconName: 'look', iconHTML: moonSunHTML(isDarkNow()), label: 'Appearance', value: themeName })}
        ${rowHTML({ act: 'goto', key: 'barvibration', iconName: 'sliders', label: 'Bar & vibration', value: barVibValue })}
        ${rowHTML({ act: 'goto', key: 'notifications', iconName: 'bell', label: 'Notifications', value: quietSummary(quiet) })}
      </section>
      <div class="grow" hidden>
        <h2 class="label">Library</h2>
        <section class="surface" aria-label="Library">
          ${rowHTML({ act: 'goto', key: 'sites', iconName: 'reading', label: 'Reading sites', value: sitesValue })}
          ${rowHTML({ act: 'goto', key: 'openin', iconName: 'reading', label: 'Open series in', value: ui.openIn === 'browser' ? 'Phone browser' : 'In the app' })}
          ${rowHTML({ act: 'goto', key: 'suggestions', iconName: 'heart', label: 'Suggestions', value: recValue })}
          ${rowHTML({ act: 'goto', key: 'stats', iconName: 'stats', label: 'Statistics' })}
          ${rowHTML({ act: 'goto', key: 'trash', iconName: 'trash', label: 'Trash', value: '—' })}
        </section>
        <h2 class="label">Storage &amp; app</h2>
        <section class="surface" aria-label="Storage and app">
          ${rowHTML({ act: 'goto', key: 'coverstorage', iconName: 'image', label: 'Cover storage', value: '—' })}
          ${rowHTML({ act: 'goto', key: 'backup', iconName: 'box', label: 'Backup file' })}
          ${rowHTML({ act: 'goto', key: 'privacy', iconName: 'lock', label: 'Privacy' })}
          ${rowHTML({ act: 'tourOpen', iconName: 'reading', label: 'App tour' })}
          ${rowHTML({ act: 'tourReset', iconName: 'update', label: 'Reset tips', arrow: false })}
          ${rowHTML({ act: 'appUpdate', iconName: 'update', label: 'Check for updates', value: versionValue, arrow: false, cls: 'update' })}
        </section>
      </div></div>`,
  });
  cancelFill = afterPaint(() => fillIndexSummaries(panel));
}

/** Draws the Appearance screen with Theme mini-previews, Background and Surfaces. */
export function appearanceHTML() {
  const { settings } = preferenceState();
  const theme = settings.theme || 'system';
  const background = settings.background || 'blank';
  /** Renders one Theme preview button. */
  const themeCard = (key, label, preview) => `<button type="button" class="row" data-act="theme" data-key="${key}" aria-pressed="${theme === key}">${preview}<span class="theme-label"><svg class="ic s" aria-hidden="true"${theme === key ? '' : ' hidden'}><use href="#i-check"/></svg>${esc(label)}</span></button>`;

  return headHTML('Appearance', '', true)
    + `<div class="list settings-detail">
      <section class="surface block">
        <h2 class="theme-head">Theme ${moonSunHTML(isDarkNow())}</h2>
        <p class="explain">System follows your phone’s theme.</p>
        <div class="theme-options" role="group" aria-label="Theme">
          ${themeCard('system', 'System', SPLIT_BOOKS)}
          ${themeCard('dark', 'Dark', DARK_BOOKS)}
          ${themeCard('light', 'Light', LIGHT_BOOKS)}
        </div>
      </section>
      <section class="surface settings-nav" aria-label="Personalize">
        ${rowHTML({ act: 'goto', key: 'background', iconName: 'image', label: 'Background', value: backgroundName(background) })}
      </section>
      <section class="surface block">
        <h2>Surfaces</h2>
        <p class="explain">Solid turns off blur and makes text easier to read over pictures.</p>
        ${segHTML('solidSurface', [['off', 'Translucent'], ['on', 'Solid']], ui.solidSurface ? 'on' : 'off', 'pair', 'Surfaces')}
      </section>
    </div>`;
}

/** Draws the Bar & vibration screen with Bottom bar placement and Vibration strength choices. */
export function barVibrationHTML() {
  const { settings } = preferenceState();
  const bar = settings.bar || 'floating';
  const vib = settings.vibration || 'normal';
  return headHTML('Bar & vibration', '', true)
    + `<div class="list settings-detail">
      <section class="surface block">
        <h2>Bottom bar</h2>
        <p class="explain">Where the four buttons sit.</p>
        ${segHTML('bar', [['floating', 'Floating'], ['attached', 'Attached']], bar, 'pair', 'Bottom bar')}
      </section>
      <section class="surface block">
        <h2>Vibration</h2>
        <p class="explain">How strongly buttons answer.</p>
        ${segHTML('vibration', [['off', 'Off'], ['light', 'Light'], ['medium', 'Medium'], ['normal', 'Normal'], ['strong', 'Strong']], vib, 'vib-options', 'Vibration')}
      </section>
    </div>`;
}

/** Draws the Notifications screen with Chapter alerts permission and Quiet hours schedule. */
export function notificationsHTML() {
  const { settings } = preferenceState();
  const quiet = settings.quiet || { on: false, start: 0, end: 0 };
  const phone = ui.browserChecker;
  const permText = ui.notifyPermission
    ? notifyStatusText(ui.notifyPermission)
    : (!notify.canNotify?.() ? notifyStatusText('unsupported') : '');
  return headHTML('Notifications', '', true)
    + `<div class="list settings-detail">
      <section class="surface block">
        <h2>Chapter alerts</h2>
        <p class="explain">Get chapter summaries and answer “Did you read it?” from your phone.</p>
        <button type="button" class="solid" data-act="allowAlerts">${icon('bell')}Allow phone notifications</button>
        <p class="hint" id="alertsStatus">${esc(permText)}</p>
        <p>${SERVER_CHECKS} A summary only counts what is already saved on this phone.</p>
      </section>
      <section class="surface block" id="alertsHelp" aria-label="Why no alerts?">
        <h2>Why no alerts?</h2>
        <p class="explain">Check what can stop alerts on this phone.</p>
        <div id="alertsHelpBody" aria-live="polite"><p class="hint">Checking…</p></div>
      </section>
      ${phone ? `<section class="surface block">
        <button type="button" class="setting-title" data-act="browserChapters" role="switch" aria-checked="${phone.enabled}">Check chapters in the app browser<span class="track" aria-hidden="true"><i><svg class="ic" aria-hidden="true"${phone.enabled ? '' : ' hidden'}><use href="#i-check"/></svg></i></span></button>
        <p>The app browser never loads private series.</p>
      </section>` : ''}
      <section class="surface block schedule" aria-label="Quiet hours">
        <button type="button" class="setting-title" data-act="quiet" data-key="${quiet.on ? 'off' : 'on'}" role="switch" aria-checked="${Boolean(quiet.on)}">Quiet hours<span class="track" aria-hidden="true"><i><svg class="ic" aria-hidden="true"${quiet.on ? '' : ' hidden'}><use href="#i-check"/></svg></i></span></button>
        <p>New chapters still count. Alerts stay silent during these hours.</p>
        <svg class="night" width="356" height="94" viewBox="0 0 356 94" aria-hidden="true"><use href="#skyline"/></svg>
        <div id="quietTimes"${quiet.on ? '' : ' hidden'}>${quietHTML(quiet)}</div>
      </section>
    </div>`;
}

/** Draws the Reading sites screen for adding and removing reading websites. */
export function sitesHTML() {
  const { settings } = preferenceState();
  const draft = ui.siteDraft ?? '';
  return headHTML('Reading sites', '', true)
    + `<div class="list settings-detail">
      <section class="surface block">
        <h2>Your sites</h2>
        <p class="explain">Places you read. Autofill and suggestions use them.</p>
        <div id="siteList" class="site-list">${siteRows(settings.sites)}</div>
      </section>
      <section class="surface block">
        <h2>Add a site</h2>
        <form id="siteForm" novalidate>
          ${fieldHTML('site', 'Paste a site link', draft, 'inputmode="url" spellcheck="false" placeholder="https://…"')}
          <button type="button" class="solid wide-btn" data-act="addSite">Add site</button>
        </form>
      </section>
    </div>`;
}

/** Draws the Open series in screen: the in-app reader or the phone browser. */
export function openInHTML() {
  return headHTML('Open series in', '', true)
    + `<div class="list settings-detail">
      <section class="surface block">
        <h2>Where a series opens</h2>
        <p class="explain">In the app uses a reader built into this app. It can suggest marking a chapter as read and returns to where you stopped. Nothing is sent anywhere.</p>
        ${segHTML('openIn', [['app', 'In the app'], ['browser', 'Phone browser']], ui.openIn === 'browser' ? 'browser' : 'app', 'pair', 'Open series in')}
      </section>
    </div>`;
}

/** Draws the Suggestions screen with Library match / AI picks and optional phone-only AI key. */
export function suggestionsHTML() {
  const { settings } = preferenceState();
  const savedKey = settings.aiKey || '';
  const shownKey = ui.aiKeyDraft !== null && ui.aiKeyDraft !== undefined ? ui.aiKeyDraft : savedKey;
  return headHTML('Suggestions', '', true)
    + `<div class="list settings-detail">
      <section class="surface block">
        <h2>Where suggestions come from</h2>
        <p class="explain">Library match works by itself. AI picks needs your own key.</p>
        ${segHTML('recSet', [['formula', 'Library match'], ['ai', 'AI picks']], ui.rec, 'pair', 'Suggestions')}
      </section>
      <section class="surface block">
        <h2>AI key</h2>
        <p class="explain">Optional. It stays on this phone.</p>
        ${fieldHTML('aikey', 'Key', shownKey, 'type="password" spellcheck="false" placeholder="Paste your own key…"')}
        <div id="aiStatus" data-kind="${aiKeyKind(savedKey)}">${aiStatusHTML(savedKey)}</div>
      </section>
    </div>`;
}

/** Draws the Cover storage screen with limit presets, pending replacements and cache clearing. */
export function coverStorageHTML() {
  const { settings } = preferenceState();
  const activeLimit = coverLimit(settings.coverLimit);
  const isPreset = LIMIT_PRESETS.includes(activeLimit);
  const hasCache = Boolean(getStore()?.covers);
  return headHTML('Cover storage', '', true)
    + `<div class="list settings-detail">
      <section class="surface block">
        <h2>Storage limit</h2>
        <p class="explain">How much space saved covers may use.</p>
        ${segHTML('limit', LIMIT_PRESETS.map((b) => [b, `${Math.round(b / MB)} MB`]), activeLimit, '', 'Cover storage limit')}
        <p class="hint" id="limitNote">${isPreset ? '' : `Current saved limit: ${esc(formatLimitMB(activeLimit))}.`}</p>
      </section>
      ${hasCache ? `<section class="surface block"><h2>Saved covers</h2><p class="explain">Removes downloaded cover images from this phone. Keeps your library and reading progress.</p><button type="button" class="part" data-act="clearSavedCovers">Clear saved covers</button></section>` : ''}
      <section class="surface block" id="newCovers" aria-busy="true"><h2>New covers</h2><p class="explain">Checking for replacement covers…</p><button type="button" class="solid" data-act="covers" disabled>Review new covers</button></section>
    </div>`;
}

/** Preview card shown on the Background chooser screen. */
function cardPreview(s) {
  return `<div class="card rec surface" aria-hidden="true">${bookHTML(s, 0)}<div class="info"><p class="title">${esc(s.title)}</p><p class="read">Read through ch. <b>${entryMetrics(s).chapter}</b></p></div></div>`;
}

/** Draws the Background choice screen with live full-page preview. */
export function backgroundHTML() {
  const { settings } = preferenceState();
  if (!ui.trialBg) ui.trialBg = settings.background || 'blank';
  const items = BACKGROUNDS;
  return headHTML('Background', '', true) + `<div class="list" data-settings-controls><div id="backgroundPreview" aria-hidden="true"><div class="card rec surface skel"><div class="book"><i class="bone cover"></i></div><div class="info"><i class="bone" style="height:22px;width:75%"></i></div></div></div>
    <section class="surface block"><h2>Choose</h2><div class="swatches">${items.map(([k, l]) => `<button type="button" class="row" data-act="tryBg" data-key="${k}" aria-pressed="${ui.trialBg === k}"><span class="swatch"${k === 'blank' ? '' : ` data-bg-key="${k}"`}></span>${l}</button>`).join('')}</div>
    <div class="stack pad-t">${btn('ownPicture', 'Use your own picture')}<div class="pair">${btn('back', 'Cancel')}${btn('keepBg', 'Use this', true)}</div></div></section></div>`;
}

/** Draws the Backup File screen. */
export function backupHTML() {
  const privateNote = ui.adult
    ? '<p class="hint pad-t">Private series are omitted while Private is locked.</p>'
    : '';
  return headHTML('Backup file', '', true) + '<div class="list" data-settings-controls>'
    + blockHTML('Save', `<p>Saves your library and Trash, with chapters and statuses, as one file.</p><div class="stack"><button type="button" class="solid" data-act="saveBackup">${downloadHTML()}Save backup file</button>${btn('shareBackup', 'Share backup file')}</div>${privateNote}`)
    + BACKUP_RESTORE_BLOCK
    + BACKUP_AUTO_BLOCK + '</div>';
}

/** Summarizes the parsed backup once the confirmation panel can paint. */
function fillBackupSummary(panel, parsed) {
  const { entries } = state();
  const list = Array.isArray(parsed?.entries) ? parsed.entries : entries;
  let trashCount = 0, privateCount = 0;
  for (const entry of list) {
    if (entry?.trashedAt != null) trashCount += 1;
    else if (entry?.private) privateCount += 1;
  }
  const activeCount = list.length - trashCount - privateCount;
  const parts = [`${activeCount} in library`];
  if (trashCount) parts.push(`${trashCount} in Trash`);
  if (privateCount) parts.push(`${privateCount} private`);
  const summary = $('#backupSummary', panel.el);
  summary.textContent = `It holds ${list.length} series (${parts.join(', ')}) and your settings. Your library now has ${entries.length}. Restoring updates matching series and adds missing ones.`;
  summary.removeAttribute('aria-busy');
  $('#backupUnlockNote', panel.el).hidden = !(privateCount > 0 && !lockRuntime.unlocked);
  $('[data-act="restoreYes"]', panel.el).disabled = false;
  panel.backupReady = true;
}

/** Opens a restore confirmation immediately and fills in file counts before enabling Restore. */
export function restorePanel(parsed = null, o = {}) {
  const nameLine = o.fileName ? `<p class="muted">${esc(o.fileName)}</p>` : '';
  let cancelFill;
  const panel = openPanel({
    key: 'restorefile',
    title: 'Restore this backup?',
    ...o,
    pendingBackup: parsed,
    onClose() { cancelFill?.(); o.onClose?.(); },
    body: `${nameLine}<p class="text" id="backupSummary" role="status" aria-busy="true">Reading backup summary…</p><p class="hint" id="backupUnlockNote" hidden>Unlock the Private section first to restore private series.</p>`,
    foot: `<div class="pair">${btn('panelClose', 'Cancel')}${btn('restoreYes', 'Restore', true, 'disabled')}</div>`,
  });
  cancelFill = afterPaint(() => fillBackupSummary(panel, parsed));
}

/** Draws the Privacy screen explaining what is stored where and what this build actually checks. */
export function privacyHTML() {
  return headHTML('Privacy', '', true) + '<div class="list" data-settings-controls>'
    + blockHTML('In your account', `<p>Your library, chapters and statuses, your name and username${ui.adult ? ', and your private series' : ''}.</p>`)
    + PRIVACY_PHONE_BLOCK
    + PRIVACY_BG_BLOCK
    + PRIVACY_AI_BLOCK
    + usageSettingsHTML() + usageShareSettingsHTML() + '</div>';
}

let pendingSignOut = null;

/** Resolves any active sign-out confirmation panel once. */
function settleSignOutConfirm(confirmed) {
  const resolve = pendingSignOut;
  pendingSignOut = null;
  resolve?.(confirmed);
}

/** Asks before signing out and explicitly reports how many unsent changes will be lost. */
export function signOutPanel(o = {}) {
  const waiting = o.waiting ?? state().sync?.waiting ?? 0;
  const countText = `${waiting} ${waiting === 1 ? 'change' : 'changes'}`;
  const waitText = waiting > 0
    ? `${countText} waiting on this phone will be lost. Signing out removes your sign-in tokens and this account’s saved copy.`
    : 'Signing out removes your sign-in tokens and this account’s saved copy from this phone.';
  const callerClose = o.onClose;
  openPanel({
    key: 'signout',
    title: 'Sign out?',
    ...o,
    onClose: () => {
      callerClose?.();
      settleSignOutConfirm(false);
    },
    body: `<p class="text">${esc(waitText)}</p>`,
    foot: `<div class="pair">${btn('panelClose', 'Cancel')}${btn('signOutYes', 'Sign out', true)}</div>`,
  });
}

/** Prompts in a normal panel when changes are waiting; signs out immediately when none are waiting. */
export function confirmSignOut(waiting = 0) {
  if (waiting <= 0) return true;
  return new Promise((resolve) => {
    settleSignOutConfirm(false);
    pendingSignOut = resolve;
    signOutPanel({ waiting });
  });
}

/** Registers Settings, its detail screens, sheet restoration and actions. */
export function registerSettings() {
  if (settingsRegistered) return;
  settingsRegistered = true;
  registerScreens({
    appearance: appearanceHTML,
    barvibration: barVibrationHTML,
    notifications: notificationsHTML,
    sites: sitesHTML,
    openin: openInHTML,
    suggestions: suggestionsHTML,
    coverstorage: coverStorageHTML,
    background: backgroundHTML,
    backup: backupHTML,
    privacy: privacyHTML,
  });
  onRestoreSettings((ret) => {
    settingsPanel({
      instant: true,
      animateRestore: true,
      full: ret.stage === 'full',
      scroll: ret.scroll,
      opener: ret.opener,
      first: ret.key ? `[data-act="goto"][data-key="${CSS.escape(ret.key)}"]` : undefined,
    });
  });
  onRenderScreen((screen) => {
    cancelDetailFill?.();
    if (screen === 'background') cancelDetailFill = afterPaint(fillBackground);
    else if (screen === 'coverstorage') cancelDetailFill = afterPaint(fillReplacementCovers);
    else if (screen === 'notifications') cancelDetailFill = afterPaint(fillAlertsHelp);
  });
  onLeaveScreen((prev) => {
    cancelDetailFill?.();
    if (prev === 'sites') ui.siteDraft = '';
    if (prev === 'suggestions') ui.aiKeyDraft = null;
  });

  registerActions({
    async theme(d) {
      const res = await savePreference({ theme: d.key });
      const snap = preferenceState().settings;
      const active = snap.theme || 'system';
      applyLook(snap, ui.trialBg, ui.solidSurface);
      press('theme', active);
      syncThemeCheck(active);
      syncMoonSun();
      if (res !== null) say(`${THEME_LABELS[active] || 'System'} theme`);
    },
    async bar(d) {
      const res = await savePreference({ bar: d.key });
      const snap = preferenceState().settings;
      const active = snap.bar || 'floating';
      applyLook(snap, ui.trialBg, ui.solidSurface);
      press('bar', active);
      if (res !== null) say(`${BAR_LABELS[active] || 'Floating'} bottom bar`);
    },
    async solidSurface(d) {
      const solid = d.key === 'on';
      const prev = Boolean(ui.solidSurface);
      const res = await trySave(() => (ui.saveSolidSurface ? ui.saveSolidSurface(solid) : Promise.resolve((ui.solidSurface = solid))), undefined, { redraw: false });
      const snap = preferenceState().settings;
      if (res === null) {
        ui.solidSurface = prev;
        applyLook(snap, ui.trialBg, ui.solidSurface);
        press('solidSurface', prev ? 'on' : 'off');
        return;
      }
      if (!ui.saveSolidSurface) applyLook(snap, ui.trialBg, ui.solidSurface);
      press('solidSurface', ui.solidSurface ? 'on' : 'off');
      say(ui.solidSurface ? 'Solid surfaces on' : 'Solid surfaces off');
    },
    async vibration(d) {
      const res = await savePreference({ vibration: d.key });
      const active = preferenceState().settings.vibration || 'normal';
      press('vibration', active);
      if (res !== null) {
        buzz(active);
        say(`${VIB_LABELS[active] || 'Normal'} vibration`);
      }
    },
    async limit(d) {
      const bytes = coverLimit(Number(d.key));
      const res = await savePreference({ coverLimit: bytes });
      const active = coverLimit(preferenceState().settings.coverLimit);
      press('limit', String(active));
      const note = $('#limitNote');
      if (note) note.textContent = LIMIT_PRESETS.includes(active) ? '' : `Current saved limit: ${formatLimitMB(active)}.`;
      if (res !== null) say(`Cover limit ${formatLimitMB(active)}`);
    },
    /** Asks before saved covers are cleared; nothing changes until the confirm button. */
    clearSavedCovers(_, opener) {
      openPanel({
        key: 'clearCovers',
        title: 'Clear saved covers?',
        opener,
        body: '<p class="text">Covers download again when they are needed. Your library and reading progress are kept.</p>',
        foot: `<div class="pair">${btn('panelClose', 'Cancel')}${btn('clearSavedCoversYes', 'Clear', true)}</div>`,
      });
    },
    /** Clears only cached images and announces the outcome when the storage operation finishes. */
    async clearSavedCoversYes() {
      closePanel(panelBy('clearCovers'), { force: true });
      await forgetCovers().catch(() => {});
      const cache = getStore()?.covers;
      if (!cache) return;
      try {
        await cache.clear();
        snack({ key: 'clearSavedCovers', text: 'Saved covers cleared', seconds: 3 });
        say('Saved covers cleared');
      } catch {
        snack({ key: 'clearSavedCovers', text: 'Could not clear saved covers', seconds: 3 });
        say('Could not clear saved covers');
      }
    },
    async openIn(d) {
      const prev = ui.openIn === 'browser' ? 'browser' : 'app';
      const res = await trySave(() => (ui.saveOpenIn ? ui.saveOpenIn(d.key) : Promise.resolve((ui.openIn = d.key === 'browser' ? 'browser' : 'app'))), undefined, { redraw: false });
      if (res === null) ui.openIn = prev;
      press('openIn', ui.openIn);
      if (res !== null) say(ui.openIn === 'browser' ? 'Series open in the phone browser' : 'Series open in the app');
    },
    recSet(d) {
      ui.rec = d.key;
      press('recSet', d.key);
      if (ui.screen === 'foryou') render();
      say(d.key === 'ai' ? 'AI picks chosen' : 'Library match chosen');
    },
    async aiProvider(d) {
      ui.aiProvider = d.key;
      await ui.saveAIProvider?.(d.key);
      if (ui.aiProvider !== d.key) return;
      syncAIStatus(preferenceState().settings.aiKey || '');
      say(`${PROVIDERS[d.key]?.name ?? ''} chosen`);
    },
    async aiTest() {
      const out = $('#aiResult');
      if (!out) return;
      out.textContent = 'Checking…';
      try {
        out.textContent = `The key works. Model used: ${await ui.testAI()}`;
      } catch (err) {
        out.textContent = err.message;
      }
    },
    async allowAlerts(_d, button) {
      const answer = await notify.requestNotifyPermission?.().catch?.(() => 'denied');
      ui.notifyPermission = answer === true ? 'granted' : (answer || 'denied');
      if (ui.notifyPermission === 'granted') ring(button?.querySelector?.('.ic'));
      const msg = notifyStatusText(ui.notifyPermission);
      const statusEl = $('#alertsStatus');
      if (statusEl) statusEl.textContent = msg;
      snack({ key: 'alerts', text: msg, seconds: 5 });
      say(msg);
      fillAlertsHelp();
    },
    async openBattery() {
      const res = await notify.openBatterySettings();
      if (!res?.ok) snack({ key: 'battery', text: 'Open Android Settings, then Apps, then this app, then Battery.', seconds: 6 });
    },
    async openDontKill() {
      const res = await openExternal(DONTKILL_URL);
      if (!res?.opened) snack({ key: 'dontkill', text: res?.reason || 'Could not open the link.', seconds: 5 });
    },
    async quiet() {
      const res = await savePreference(({ quiet: cur = { on: false, start: 0, end: 0 } }) => {
        const on = !cur.on;
        const quiet = on && (cur.start ?? 0) === 0 && (cur.end ?? 0) === 0
          ? { on, start: 23 * 60, end: 7 * 60 }
          : { ...cur, on };
        return { quiet };
      });
      const saved = preferenceState().settings.quiet || { on: false, start: 0, end: 0 };
      if (res !== null) ui.syncBackground?.();
      syncQuiet(saved);
      if (res !== null) say(saved.on ? 'Quiet hours on' : 'Quiet hours off');
    },
    /** Saves the device preference and reflects it on the existing switch. */
    async browserChapters(_d, button) {
      const phone = ui.browserChecker;
      if (!phone || !button || button.getAttribute('aria-busy') === 'true') return;
      button.setAttribute('aria-busy', 'true');
      try {
        const saved = await trySave(() => phone.setEnabled(!phone.enabled), undefined, { redraw: false });
        if (saved === null) return;
        button.setAttribute('aria-checked', String(phone.enabled));
        button.querySelector('.ic').toggleAttribute('hidden', !phone.enabled);
      } finally {
        button.removeAttribute('aria-busy');
      }
    },
    async quietStep(d) {
      const key = d.key === 'end' ? 'end' : 'start';
      const focus = document.activeElement;
      const btnEl = $(`#quietTimes [data-key="${key}"][data-by="${CSS.escape(d.by)}"]`);
      const res = await savePreference(({ quiet: cur = { on: true, start: 23 * 60, end: 7 * 60 } }) => ({
        quiet: { ...cur, [key]: ((cur[key] ?? 0) + Number(d.by) * 60 + 1440) % 1440 },
      }));
      const saved = preferenceState().settings.quiet || { start: 0, end: 0 };
      if (res !== null) ui.syncBackground?.();
      syncQuiet(saved);
      if (saved.on && btnEl?.isConnected && document.activeElement === focus && focus !== btnEl) btnEl.focus({ preventScroll: true });
      if (res !== null) say(`${key === 'start' ? 'From' : 'To'} ${formatTime(saved[key])}`);
    },
    async addSite() {
      const input = $('#f-site');
      const raw = input?.value.trim() || '';
      const candidate = /^https?:\/\//i.test(raw) ? raw : (/^[^/\s]+\.[^/\s]+/i.test(raw) ? `https://${raw}` : '');
      let parsed = null;
      if (candidate && isSafeUrl(candidate)) {
        try { parsed = new URL(candidate); } catch { parsed = null; }
      }
      if (!parsed || !parsed.hostname.includes('.')) {
        fieldError('site', 'Paste a full link, such as https://inkharbor.example');
        input?.focus();
        return;
      }
      const existing = preferenceState().settings.sites || [];
      const host = parsed.hostname;
      if (existing.some((s) => { try { return new URL(s.url).hostname === host; } catch { return s.url === candidate; } })) {
        fieldError('site', 'This site is already in the list.');
        input?.focus();
        return;
      }
      const name = host.replace(/^www\./, '');
      const problem = siteProblem(name, parsed.origin, existing.length);
      if (problem) {
        fieldError('site', problem);
        input?.focus();
        return;
      }
      fieldError('site', '');
      const addedSite = { name, url: parsed.origin };
      const res = await savePreference(({ sites = [] }) => ({
        sites: sites.some((site) => site.url === addedSite.url) ? sites : [...sites, addedSite],
      }));
      if (res === null) return;
      syncSiteRows(preferenceState().settings.sites);
      if (input?.isConnected && input.value.trim() === raw) {
        ui.siteDraft = '';
        input.value = '';
        input.focus({ preventScroll: true });
      }
      say(`Added ${host}`);
    },
    /** Asks before a reading site is removed; nothing changes until the confirm button. */
    removeSite(d, opener) {
      const existing = preferenceState().settings.sites || [];
      const idx = d.url ? existing.findIndex((site) => site.url === d.url) : Number(d.idx);
      if (!Number.isInteger(idx) || idx < 0 || idx >= existing.length) return;
      const site = existing[idx];
      openPanel({
        key: 'removeSite',
        title: 'Remove this site?',
        opener,
        body: `<p class="text">${esc(site.name || site.url)}</p><p class="text">Autofill and chapter checks stop using it. Your series stay as they are.</p>`,
        foot: `<div class="pair">${btn('panelClose', 'Cancel')}${btn('removeSiteYes', 'Remove', true, `data-url="${esc(site.url)}"`)}</div>`,
      });
    },
    /** Removes the confirmed site and keeps focus on a nearby Remove button. */
    async removeSiteYes(d) {
      closePanel(panelBy('removeSite'), { force: true });
      const existing = preferenceState().settings.sites || [];
      const idx = existing.findIndex((site) => site.url === d.url);
      if (idx < 0) return;
      const removed = existing[idx];
      const button = $(`#siteList [data-act="removeSite"][data-idx="${idx}"]`);
      const res = await savePreference(({ sites = [] }) => ({ sites: sites.filter((site) => site.url !== removed.url) }));
      if (res === null) return;
      const sites = preferenceState().settings.sites;
      const moveFocus = button?.isConnected && document.activeElement === button;
      syncSiteRows(sites);
      if (moveFocus) {
        const nextBtn = $(`#siteList [data-act="removeSite"][data-idx="${Math.min(idx, sites.length - 1)}"]`) || $('#f-site');
        nextBtn?.focus({ preventScroll: true });
      }
      say(`Removed ${removed.name || 'site'}`);
    },
    goto(d) {
      const p = panelBy('settings');
      if (p && !p.closing) {
        ui.settingsReturn = {
          origin: ui.screen,
          stage: p.stage === 'full' ? 'full' : 'partial',
          scroll: p.body?.scrollTop || 0,
          key: d.key,
          opener: p.opener,
        };
        ui.enteringSettingsSubscreen = true;
      }
      try {
        go(d.key);
      } finally {
        ui.enteringSettingsSubscreen = false;
      }
    },
    async signOutPrompt() {
      try {
        await ui.onSignOut?.();
      } catch (err) {
        snack({ key: 'sync', text: 'Could not sign out', sub: err?.message || 'Try again.', seconds: 5 });
      }
    },
    async signOutYes() {
      if (pendingSignOut) {
        settleSignOutConfirm(true);
        closePanel(panelBy('signout'), { force: true });
        return;
      }
      await closeAll(async () => {
        try {
          await ui.onSignOut?.();
        } catch (err) {
          snack({ key: 'sync', text: 'Could not sign out', sub: err?.message || 'Try again.', seconds: 5 });
        }
      });
    },
    tryBg(d) {
      ui.trialBg = d.key;
      applyLook(preferenceState().settings, d.key, ui.solidSurface);
      press('tryBg', d.key);
    },
    async keepBg() {
      const chosen = ui.trialBg || 'blank';
      const res = await savePreference({ background: chosen });
      if (res === null) {
        applyLook(preferenceState().settings, ui.trialBg, ui.solidSurface);
        return;
      }
      ui.trialBg = '';
      applyLook(preferenceState().settings, ui.trialBg, ui.solidSurface);
      goBackScreen();
    },
    async ownPicture() {
      const picked = await files.pickImageFile();
      if (!picked) { snack({ key: 'file', text: 'No picture chosen', seconds: 3 }); return; }
      const id = 'custom-' + Date.now();
      rememberCustomPicture(id, picked.dataUrl);
      await ui.saveCustomPicture?.(id, picked.dataUrl);
      ui.trialBg = id;
      applyLook(preferenceState().settings, id, ui.solidSurface);
      press('tryBg', id);
      snack({ key: 'file', text: 'Picture loaded for preview', seconds: 3 });
    },
    async saveBackup(_d, button) {
      const store = getStore();
      const text = await trySave(() => store.exportBackup());
      if (text === null) return;
      const payload = typeof text === 'string' ? text : JSON.stringify(text, null, 2);
      try {
        const saved = await files.saveTextFile('manga-toshokan-backup.json', payload, 'application/json');
        if (saved !== false) playDownload(button?.querySelector?.('.mi-dl'));
        snack({ key: 'file', text: saved === false ? 'Backup not saved' : 'Saved manga-toshokan-backup.json', seconds: 4 });
      } catch (err) {
        snack({ key: 'file', text: 'Could not save backup', sub: err?.message || 'Try again.', seconds: 5 });
      }
    },
    async shareBackup() {
      const store = getStore();
      const text = await trySave(() => store.exportBackup());
      if (text === null) return;
      const payload = typeof text === 'string' ? text : JSON.stringify(text, null, 2);
      try {
        if (typeof files.shareBackupFile === 'function') {
          const shared = await files.shareBackupFile('manga-toshokan-backup.json', payload);
          snack({ key: 'file', text: shared ? 'Share sheet opened' : 'Backup share cancelled', seconds: 4 });
          return;
        }
        const saved = await files.saveTextFile('manga-toshokan-backup.json', payload, 'application/json');
        snack({ key: 'file', text: saved === false ? 'Backup not saved' : 'Saved manga-toshokan-backup.json', seconds: 4 });
      } catch (err) {
        snack({ key: 'file', text: 'Could not share backup', sub: err?.message || 'Try again.', seconds: 5 });
      }
    },
    async restoreBackup() {
      const store = getStore();
      let file = null;
      try {
        file = await files.pickTextFile('.json,application/json');
      } catch (err) {
        snack({ key: 'file', text: 'Could not open file picker', sub: err?.message || 'Try again.', seconds: 5 });
        return;
      }
      if (!file) return;
      let parsed = null;
      try {
        parsed = await store.readBackup(file.text);
      } catch (err) {
        snack({ key: 'file', text: 'Could not read backup', sub: err?.message || 'File is invalid.', seconds: 5 });
        return;
      }
      restorePanel(parsed, { fileName: file.name });
    },
    async restoreYes() {
      const panel = panelBy('restorefile');
      if (!panel?.backupReady) return;
      panel.backupReady = false;
      const button = $('[data-act="restoreYes"]', panel.el);
      button.disabled = true;
      const parsed = panel.pendingBackup;
      if (parsed) {
        const res = await trySave(() => getStore().restoreBackup(parsed));
        if (res === null) {
          panel.backupReady = true;
          button.disabled = false;
          return;
        }
      }
      closeAll(() => {
        render();
        snack({ key: 'file', text: 'Library restored', seconds: 4 });
      });
    },
  });

  document.addEventListener('input', (e) => {
    if (e.target.id === 'f-site') ui.siteDraft = e.target.value;
    if (e.target.id === 'f-aikey') return saveAIKey(e.target);
  });
  document.addEventListener('submit', (e) => {
    if (e.target.id !== 'siteForm') return;
    e.preventDefault();
    dispatchAction('addSite');
  });
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && e.target.id === 'f-site') {
      e.preventDefault();
      dispatchAction('addSite');
    }
  });
}
