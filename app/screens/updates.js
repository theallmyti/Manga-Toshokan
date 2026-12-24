// Updates panel, New Covers chooser, App Update popup (N31) and phone notification preview.
// Uses core/chapters.js, core/updates.js and store.syncNow()/edit().

import { newLabel } from '../core/chapters.js';
import { classifyUpdateFailure, safeDownload, showUpdate } from '../core/updates.js';
import { openExternal } from '../platform/links.js';
import { allowInstalls, canUpdateSelf, installRelease, installsAllowed } from '../platform/update.js';
import { $, esc, icon, short } from '../ui/dom.js';
import { CHECK_LABELS, btn, checkReasonText, entryMetrics, formatAttemptAt, formatCheckedAt, lineHTML, topSite } from '../ui/card.js';
import { coverHTML } from '../ui/covers.js';
import { UNDO_SECONDS, dropSnack, snack } from '../ui/notice.js';
import { closeAll, closePanel, openPanel, panelBy, say, topPanel } from '../ui/panel.js';
import { setRead, toCard } from './library.js';
import { STALLED_CAP, snoozeSeries, stalledLine, stalledSeries } from '../core/stalled.js';
import { heroHTML } from './edit.js';
import { byId, getStore, go, registerActions, registerScreens, render, state, trySave, ui } from '../ui/router.js';

const DEMO_RELEASE = {
  versionCode: 2,
  versionName: '2.0',
  notes: [
    'Search opens right above the keyboard.',
    'Every panel drags up to a full page.',
    'One Undo takes back exactly the last +1.',
  ],
  downloadUrl: '',
};

let updateCheckId = 0;

/** Extracts an integer version code from a GitHub release object or tag/body metadata. */
function releaseVersionCode(release) {
  if (!release || typeof release !== 'object') return null;
  if (Number.isInteger(release.versionCode) && release.versionCode > 0) return release.versionCode;
  if (Number.isInteger(release.version_code) && release.version_code > 0) return release.version_code;
  const tag = String(release.tag_name ?? '').trim();
  const buildMatch = tag.match(/\+(\d+)$/) || tag.match(/^v?(\d+)$/i);
  if (buildMatch) return Number(buildMatch[1]);
  const bodyMatch = String(release.body ?? '').match(/^\s*version[_ ]?code\s*[:=]\s*(\d+)\s*$/im);
  if (bodyMatch) return Number(bodyMatch[1]);
  return null;
}

/** The published sha256 of the APK: the asset's digest, or a "sha256: <64 hex>" line in the release text. Empty when none. */
function releaseSha256(release, apkAsset) {
  const fromAsset = /^sha256:([0-9a-f]{64})$/i.exec(String(apkAsset?.digest ?? ''))?.[1];
  const fromBody = /^\s*sha-?256\s*[:=]\s*([0-9a-f]{64})\s*$/im.exec(String(release.body ?? ''))?.[1];
  return (fromAsset || fromBody || '').toLowerCase();
}

/** Parses a GitHub release JSON object or release list into { versionCode, versionName, notes, downloadUrl }. */
export function parseGitHubRelease(raw) {
  const release = Array.isArray(raw)
    ? raw.find((r) => r && !r.draft && !r.prerelease) || raw[0]
    : raw;
  if (!release || typeof release !== 'object' || release.draft) return null;
  const versionCode = releaseVersionCode(release);
  if (!Number.isSafeInteger(versionCode) || versionCode < 1) return null;

  const notes = String(release.body ?? '')
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line && !/^#{1,6}\s*what'?s new/i.test(line) && !/^(version[_ ]?code|sha-?256)\s*[:=]/i.test(line))
    .map((line) => line.replace(/^[-*•]\s+/, '').replace(/^#{1,6}\s+/, '').trim())
    .filter(Boolean)
    .slice(0, 6);

  const assets = Array.isArray(release.assets) ? release.assets : [];
  const apkAsset = assets.find((a) => /\.apk$/i.test(String(a?.name || '')) && safeDownload(a?.browser_download_url));
  const anyAsset = assets.find((a) => safeDownload(a?.browser_download_url));
  const rawUrl = apkAsset?.browser_download_url || anyAsset?.browser_download_url || release.download_url || release.html_url || '';
  const downloadUrl = safeDownload(rawUrl) ? String(rawUrl) : '';

  return {
    versionCode,
    versionName: String(release.name || release.tag_name || versionCode),
    notes,
    sha256: releaseSha256(release, apkAsset),
    downloadUrl,
    unsafeUrl: Boolean(rawUrl) && !downloadUrl,
  };
}

/** Reads one GitHub response and its body within a deadline. Expected failures carry their display text and retry policy. */
async function fetchReleaseOnce({ url, fetchFn, online, now, timeoutMs }) {
  if (online() === false) return { failure: classifyUpdateFailure({ online: false }) };
  const controller = new AbortController();
  let timer;
  const deadline = new Promise((_, reject) => {
    timer = setTimeout(() => {
      controller.abort();
      reject(controller.signal.reason);
    }, timeoutMs);
  });
  try {
    const response = await Promise.race([deadline, fetchFn(url, {
      method: 'GET',
      headers: { Accept: 'application/vnd.github+json' },
      signal: controller.signal,
    })]);
    if (!response?.ok) {
      return { failure: classifyUpdateFailure({
        status: response?.status, headers: response?.headers, now: now(), badAnswer: !response?.status,
      }) };
    }
    if (typeof response.json !== 'function') return { failure: classifyUpdateFailure({ badAnswer: true }) };
    const json = await Promise.race([deadline, response.json()]);
    let release;
    try { release = parseGitHubRelease(json); } catch { /* malformed metadata */ }
    return release ? { release } : { failure: classifyUpdateFailure({ badAnswer: true }) };
  } catch (error) {
    return { failure: classifyUpdateFailure({
      error, online: online(), timedOut: controller.signal.aborted, badAnswer: error?.name === 'SyntaxError',
    }) };
  } finally {
    clearTimeout(timer);
  }
}

/** Checks an HTTPS release feed, with one backed-off retry for transient failures. Throws with a readable reason on failure. */
export async function fetchGitHubRelease({
  url, fetchFn, online = () => globalThis.navigator?.onLine, now = Date.now, timeoutMs = 10_000, retryMs = 2_000,
}) {
  let answer = { failure: classifyUpdateFailure() };
  if (safeDownload(url) && typeof fetchFn === 'function') {
    const options = { url, fetchFn, online, now, timeoutMs };
    answer = await fetchReleaseOnce(options);
    if (answer.failure?.retry) {
      await new Promise((resolve) => setTimeout(resolve, retryMs));
      answer = await fetchReleaseOnce(options);
    }
  }
  if (answer.failure) throw Object.assign(new Error(answer.failure.reason), { failure: answer.failure });
  return answer.release;
}

/** Summarizes current results and the last known attempt, including series without a fresh result. */
function updatesLeadHTML(items, checkedSince) {
  if (!items.length) return 'Your library is empty.';
  let checked = 0;
  let checkedNow = 0;
  let failed = 0;
  let match = 0;
  let latestAttempt = null;
  let latestCheck = null;
  for (const { m } of items) {
    if (m.check === 'match') match += 1;
    if (m.check === 'failed' || m.check === 'missing') failed += 1;
    if (m.check === 'uptodate' || (m.check === 'new' && m.fresh)) {
      checked += 1;
      if (checkedSince !== null && m.checkedAt >= checkedSince) checkedNow += 1;
    }
    if (m.lastAttemptAt !== null && (latestAttempt === null || m.lastAttemptAt > latestAttempt)) latestAttempt = m.lastAttemptAt;
    if (m.checkedAt !== null && (latestCheck === null || m.checkedAt > latestCheck)) latestCheck = m.checkedAt;
  }
  const unchecked = items.length - checked - failed - match;
  if (unchecked === items.length && latestCheck === null && latestAttempt === null) return 'Not checked yet.';
  const upToDate = items.every(({ m }) => m.check === 'uptodate') ? 'Every series is up to date. ' : '';
  const stale = unchecked ? ` · <span class="nowrap">${unchecked}</span> not checked recently` : '';
  const latest = latestAttempt === null
    ? (latestCheck === null ? '' : ` ${esc(formatCheckedAt(latestCheck))}.`)
    : ` ${esc(formatAttemptAt(latestAttempt))}.`;
  const recent = `<span class="nowrap">${checked - checkedNow}</span> checked recently`;
  const success = checkedNow
    ? `<span class="nowrap">${checkedNow}</span> checked now${checked > checkedNow ? ` · ${recent}` : ''}` : recent;
  return `${upToDate}${success} · <span class="nowrap">${failed}</span> could not check · <span class="nowrap">${match}</span> ${match === 1 ? 'needs' : 'need'} matching${stale}.${latest}`;
}

/** The calm "No new chapter in a while" section: up to 5 rows (all with Show all), each with one tap to On break. Empty text when none. */
function stalledHTML() {
  if (!ui.stalled) return '';
  const all = stalledSeries(state().entries, ui.stalled, Date.now());
  if (!all.length) return '';
  const shown = ui.stalledAll ? all : all.slice(0, STALLED_CAP);
  const rows = shown.map((s) => `<div class="stall" data-stall="${esc(s.id)}"><span class="grow-text"><strong>${esc(s.title)}</strong><small>${esc(stalledLine(s.months))}</small></span><div class="pair"><button type="button" class="part" data-act="stallLater" data-id="${esc(s.id)}" aria-label="Not now for ${esc(s.title)}">Not now</button><button type="button" class="solid" data-act="stallBreak" data-id="${esc(s.id)}" aria-label="Move ${esc(s.title)} to On break">Move to On break</button></div></div>`).join('');
  const more = !ui.stalledAll && all.length > STALLED_CAP ? `<button type="button" class="part" data-act="stallAll">Show all ${all.length}</button>` : '';
  return `<div class="grp sub"><h3>No new chapter in a while</h3>${rows}${more}</div>`;
}

/** Builds both sections of Updates from the same public snapshot, with optional fresh manual results. */
function updatesContent(entries, checkedSince = null) {
  const now = Date.now();
  const items = entries.map((e) => ({ entry: e, m: entryMetrics(e, now) }));
  const list = items.filter((x) => x.m.check === 'new');
  /** Builds one row in the Updates list. */
  const row = ({ entry: s, m }) => {
    const time = formatAttemptAt(m.lastAttemptAt) || (m.checkedAt === null ? '' : formatCheckedAt(m.checkedAt));
    return lineHTML('news', esc(s.title), `${esc(newLabel(m.newCount))}, <span class="nowrap">Ch. ${m.highest}</span> on ${esc(topSite(s))}${time ? `. ${esc(time)}` : ''}`, `data-id="${esc(s.id)}"`);
  };
  /** Explains an issue with its saved reason and attempt time, even after the result gets old. */
  const attentionRow = ({ entry: s, m }) => {
    const label = m.check === 'unchecked' ? 'No recent chapter check' : CHECK_LABELS[m.check];
    const attempt = formatAttemptAt(m.lastAttemptAt);
    const detail = [`${label}.`, checkReasonText(s, m.reason), attempt && `${attempt}.`].filter(Boolean).join(' ');
    return lineHTML('checkInfo', esc(s.title), esc(detail), `data-id="${esc(s.id)}"`);
  };
  const odd = items.filter(({ entry }) => Object.hasOwn(CHECK_LABELS, entry.check));
  const covers = entries.filter((s) => Boolean(s.newCover));
  const phone = ui.browserChecker?.summary(entries);
  const phoneLine = phone?.enabled ? `<p class="text">Checked on this phone: ${phone.checked}</p>${
    phone.verify ? '<button type="button" class="part" data-act="verifyChapters">Verify in browser</button>' : ''
  }` : '';
  return {
    current: `<p class="text">${updatesLeadHTML(items, checkedSince)}</p>${phoneLine}${list.slice(0, 3).map(row).join('')}${stalledHTML()}`,
    more: `${list.slice(3).map(row).join('')}
      ${odd.length ? `<div class="grp sub"><h3>Needs attention</h3>${odd.map(attentionRow).join('')}</div>` : ''}
      <div class="grp sub"><h3>Also new</h3>${covers.length ? lineHTML('covers', 'New covers', `<span class="nowrap">${covers.length}</span> series`) : ''}${lineHTML('appUpdate', 'App update', 'See what is new')}</div>`,
  };
}

/** Opens Updates with three new chapter rows in the partial panel and all rows in the full panel. */
export function updatesPanel(o = {}) {
  const { current, more } = updatesContent(state().entries);
  const panel = openPanel({
    key: 'updates',
    title: 'Updates',
    expand: 'Show all updates',
    ...o,
    body: `<div id="updatesCurrent">${current}</div><div id="updatesMore" class="grow" hidden>${more}</div>
      <p class="hint" id="checkText"></p>`,
    foot: `<button type="button" class="solid" data-act="checkNow">Check now</button>`,
  });
  let checkedSince = null;
  /** Refreshes counts and rows, preserving the last manual check time and verification focus. */
  panel.refreshChecks = (since = checkedSince) => {
    checkedSince = since;
    const next = updatesContent(state().entries, since);
    const restoreFocus = document.activeElement?.dataset?.act === 'verifyChapters' && panel.el.contains(document.activeElement);
    $('#updatesCurrent', panel.el).innerHTML = next.current;
    $('#updatesMore', panel.el).innerHTML = next.more;
    if (restoreFocus) ($('[data-act="verifyChapters"]', panel.el) || $('[data-act="checkNow"]', panel.el))?.focus();
  };
}

/** Opens the New Covers comparison panel so the user can Keep or Update cover art one by one. */
export function coversPanel(id = '', o = {}) {
  const list = state().entries.filter((s) => s.newCover && (!id || s.id === id));
  openPanel({
    key: 'covers',
    title: list.length === 1 ? 'A new cover is available' : 'New covers are available',
    ...o,
    body: list.map((s) => `<div class="swap" data-swap="${esc(s.id)}"><h3>${esc(s.title)}</h3><div class="pics"><figure><div class="pic">${coverHTML(s)}</div><figcaption>Now</figcaption></figure><figure><div class="pic">${coverHTML({ cover: s.newCover })}</div><figcaption>New</figcaption></figure></div><div class="pair"><button type="button" class="part" data-act="keepCover" data-id="${esc(s.id)}" aria-label="Keep the cover of ${esc(s.title)}">Keep</button><button type="button" class="solid" data-act="newCover" data-id="${esc(s.id)}" aria-label="Update the cover of ${esc(s.title)}">Update</button></div></div>`).join('') || '<p class="text">No new covers.</p>',
  });
}

/** Finalizes a cover decision in the UI after saving via store. */
function coverDone(id) {
  const updated = byId(id);
  if (ui.draft && ui.draft.id === id && updated) {
    ui.draft.cover = updated.cover;
    ui.draft.newCover = '';
    const hero = $('#hero');
    if (hero) hero.innerHTML = heroHTML(ui.draft, false);
  }
  $(`[data-swap="${CSS.escape(id)}"]`)?.remove();
  const top = topPanel();
  if (!top) { render(); return; }
  if (!$('.swap', top.el)) closePanel(top, { force: true });
  else $('.swap button', top.el)?.focus();
  render();
}

/** Opens the App Update popup (Later hides 24h via core/updates.js; Settings can always check). */
export function appUpdatePanel(o = {}) {
  const release = o.release || ui.availableUpdate || (!ui.checkRelease && !ui.releaseFeedUrl ? DEMO_RELEASE : null);
  if (!release) return false;
  const current = Number.isInteger(ui.appVersion) ? ui.appVersion : 1;
  const canShow = showUpdate({
    current,
    available: release.versionCode,
    laterAt: ui.laterAt,
    now: Date.now(),
    manual: o.manual !== false,
  });
  if (!canShow) return false;
  ui.availableUpdate = release;
  const notes = release.notes?.length ? release.notes : ['Bug fixes and stability improvements.'];
  const verLine = plainVersion(release.versionName) ? `<p class="muted">Version ${esc(plainVersion(release.versionName))}</p>` : '';
  openPanel({
    key: 'appupdate',
    title: 'App update available',
    ...o,
    release,
    body: `<div class="text">${verLine}<p>What’s new</p><ul>${notes.map((n) => `<li>${esc(n)}</li>`).join('')}</ul></div><p class="hint">Later hides this for 24 hours. You can update any time from Settings.</p>`,
    foot: `<div class="pair"><button type="button" class="part" data-act="later">Later</button><button type="button" class="solid" data-act="download">Download now</button></div>`,
  });
  return true;
}

/** A release name as a plain version: 'Toshokan 0.1.11' becomes '0.1.11'. */
const plainVersion = (name) => String(name || '').replace(/^\s*toshokan\s*/i, '').trim();

/** The update popup body: a real progress bar, the percent, and one line saying what is happening. */
function progressHTML() {
  return `<div class="upd"><p class="upd-say" id="upSay">Getting ready…</p>
    <div class="bar" role="progressbar" aria-label="Update download" aria-valuemin="0" aria-valuemax="100" aria-valuenow="0"><i id="upBar" style="--p:0"></i></div>
    <p class="upd-pct" id="upPct">0%</p></div>`;
}

/** Moves the bar. percent: 0 to 100, or null while the phone installs and there is nothing to count. */
function showProgress(percent, say) {
  const bar = $('#upBar');
  if (!bar) return;
  const track = bar.parentElement;
  const known = Number.isFinite(percent);
  track.classList.toggle('busy', !known);
  if (known) {
    bar.style.setProperty('--p', String(Math.min(100, Math.max(0, percent)) / 100));
    track.setAttribute('aria-valuenow', String(Math.round(percent)));
  } else {
    track.removeAttribute('aria-valuenow');
  }
  $('#upPct').textContent = known ? `${Math.round(percent)}%` : '';
  $('#upSay').textContent = say;
}

/** Installs a release in a popup that shows where it has got to, and the reason and a retry if it fails. */
async function installShowingSteps(release) {
  dropSnack('app', true);
  const name = plainVersion(release.versionName) ? ` ${plainVersion(release.versionName)}` : '';
  openPanel({
    key: 'appprogress',
    title: `Updating to${name || ' the new version'}`,
    release,
    body: progressHTML(),
    foot: `<div class="pair"><button type="button" class="part" data-act="panelClose">Hide</button><button type="button" class="solid" data-act="download" id="upRetry" hidden>Try again</button></div>`,
  });
  showProgress(0, 'Downloading the update…');
  const res = await installRelease(release, (percent) => {
    if (percent < 100) showProgress(percent, 'Downloading the update…');
    else showProgress(null, 'Installing the update…');
  });
  if (!$('#upBar')) {
    if (!res.started) snack({ key: 'app', text: `Update failed: ${res.reason}`, seconds: 12 });
    return;
  }
  if (!res.started) {
    showProgress(0, `Update failed: ${res.reason}`);
    $('#upBar').parentElement.classList.add('failed');
    $('#upPct').textContent = '';
    $('#upRetry').hidden = false;
    $('.pfoot .part')?.replaceChildren('Close');
    return;
  }
  showProgress(100, res.confirm ? 'Tap Update on the Android screen' : 'Installing the update…');
}

/** Checks the GitHub feed. Only the latest check can open a popup or report a failure. */
export async function checkForAppUpdate({ manual = false } = {}) {
  const checkId = ++updateCheckId;
  let release = ui.availableUpdate;
  if (typeof ui.checkRelease === 'function') {
    try {
      release = await ui.checkRelease();
    } catch (error) {
      if (checkId !== updateCheckId) return false;
      const failure = error?.failure || classifyUpdateFailure({ error, online: globalThis.navigator?.onLine });
      if (manual) snack({ key: 'app', text: failure.reason, sub: failure.next, seconds: 8 });
      return false;
    }
  } else if (manual && !release && !ui.releaseFeedUrl && !ui.liveMode) {
    release = DEMO_RELEASE;
  }
  if (checkId !== updateCheckId) return false;
  if (!Number.isSafeInteger(release?.versionCode) || release.versionCode < 1) {
    const failure = classifyUpdateFailure({ badAnswer: typeof ui.checkRelease === 'function' });
    if (manual) snack({ key: 'app', text: failure.reason, sub: failure.next, seconds: 8 });
    return false;
  }
  ui.availableUpdate = release;
  dropSnack('app', true);
  const opened = appUpdatePanel({ manual, release });
  if (!opened && manual) snack({ key: 'app', text: 'You are up to date', seconds: 3 });
  return opened;
}

/** Draws the phone notification preview screen (summary + Yes/No quick-read prompt). */
export function notifyHTML() {
  const { entries } = state();
  const list = entries.filter((e) => entryMetrics(e).newCount > 0);
  const s = byId('lamp') || list[0];
  return `<div class="phone"><h1 class="sr" tabindex="-1">Notifications</h1>
    <section class="surface note"><p class="muted">${icon('library', true)}Manga Toshokan</p><p><b>${list.length} series have new chapters</b></p><p>${list.slice(0, 3).map((x) => `${esc(short(x.title))}, Ch. ${entryMetrics(x).highest}`).join('<br>')}</p></section>
    ${s && !ui.noted ? `<section class="surface note"><p class="muted">${icon('library', true)}Manga Toshokan</p><p><b>Did you read chapter ${Math.floor(s.chapter) + 1}?</b></p><p>${esc(s.title)}</p><div class="pair pad-t">${btn('noteNo', 'No')}${btn('noteYes', 'Yes', true, `data-id="${esc(s.id)}"`)}</div></section>` : ''}</div>`;
}

/** Registers Updates, New Covers, App Update and Notify screen actions. */
export function registerUpdates() {
  registerScreens({ notify: notifyHTML }, ['notify']);
  registerActions({
    /** Opens the native sheet only after the reader taps Verify. */
    verifyChapters() { return ui.browserChecker?.verify(); },
    covers(d) { coversPanel(d.id); },
    /** Moves one stalled series to On break after the tap, with one Undo. */
    async stallBreak(d) {
      const entry = byId(d.id);
      if (!entry) return;
      const store = getStore();
      const res = await trySave(() => store.setStatus(d.id, 'on_break'));
      if (res === null) return;
      panelBy('updates')?.refreshChecks();
      snack({
        key: 'status-' + d.id,
        text: 'Moved to On break',
        sub: entry.private ? '' : short(entry.title),
        seconds: state().undo?.seconds || UNDO_SECONDS,
        buttons: [{ label: 'Undo', fn: async () => {
          dropSnack('status-' + d.id, true);
          await trySave(() => store.undo());
          panelBy('updates')?.refreshChecks();
          render();
        } }],
      });
      render();
    },
    /** Hides one stalled row for 60 days on this phone only. */
    async stallLater(d) {
      ui.stalled = snoozeSeries(ui.stalled, d.id, Date.now());
      await ui.saveStalled?.();
      panelBy('updates')?.refreshChecks();
    },
    /** Shows every stalled row instead of the first 5. */
    stallAll() {
      ui.stalledAll = true;
      panelBy('updates')?.refreshChecks();
    },
    async newCover(d) {
      const s = byId(d.id);
      if (!s) return;
      const res = await trySave(() => getStore().edit(d.id, { cover: s.newCover, newCover: '' }));
      if (res === null) return;
      coverDone(d.id);
      say('Cover updated');
    },
    async keepCover(d) {
      const res = await trySave(() => getStore().edit(d.id, { newCover: '' }));
      if (res === null) return;
      coverDone(d.id);
      say('Cover kept');
    },
    appUpdate() {
      // Messages are drawn under an open sheet, so the sheet is closed before anything is said.
      closeAll(() => {
        snack({ key: 'app', text: 'Checking for update…', seconds: 23 });
        checkForAppUpdate({ manual: true });
      });
    },
    async later() {
      ui.laterAt = Date.now();
      await ui.saveLaterAt?.(ui.laterAt);
      closeAll(() => snack({ key: 'app', text: 'Hidden for 24 hours', seconds: 4 }));
    },
    /** Downloads the release offered by the active popup, including retries from its progress panel. */
    async download() {
      const release = topPanel()?.release;
      const candidateUrl = release?.downloadUrl || '';
      if (release?.unsafeUrl || (candidateUrl && !safeDownload(candidateUrl))) {
        closeAll(() => snack({ key: 'app', text: 'Update link refused', seconds: 4 }));
        return;
      }
      if (!candidateUrl) {
        closeAll(() => snack({ key: 'app', text: 'No download link in demo', seconds: 4 }));
        return;
      }
      if (canUpdateSelf() && release?.sha256) {
        if (!(await installsAllowed())) {
          await allowInstalls();
          closeAll(() => snack({ key: 'app', text: 'Turn on Allow from this source, then press Check for updates again', seconds: 6 }));
          return;
        }
        closeAll(() => installShowingSteps(release));
        return;
      }
      const res = await openExternal(candidateUrl);
      closeAll(() => snack({
        key: 'app',
        text: res?.opened === false ? (res.reason || 'Could not open download') : 'Opening download',
        seconds: 4,
      }));
    },
    async noteYes(d) {
      ui.noted = true;
      const s = byId(d.id) || byId('lamp');
      if (!s) { go('library'); return; }
      const n = Math.floor(s.chapter) + 1;
      go('library');
      await setRead(s.id, n);
      toCard(s.id);
    },
    noteNo() {
      ui.noted = true;
      render();
      $('#screen h1')?.focus({ preventScroll: true });
    },
  });
}
