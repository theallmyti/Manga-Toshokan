// Library screen, Filter & Sort panel, Set chapter stepper, Check/Sources/Conflict panels, and +1/Undo flow.
// Reads store.get() and delegates sorting, filtering, chapter parsing and site comparison to app/core/.

import { MAX_CHAPTER, newLabel, parseChapter, tidy } from '../core/chapters.js';
import { readingLinks } from '../core/reading-links.js';
import { createReaderFlow } from './reader.js';
import { SORTS, libraryList } from '../core/sort.js';
import { LABELS, STATUSES } from '../core/status.js';
import { buzz } from '../platform/haptics.js';
import { openExternal } from '../platform/links.js';
import { canReadInApp, openReader, setReaderSeries } from '../platform/reader.js';
import * as notify from '../platform/notify.js';
import { $, calm, esc, icon } from '../ui/dom.js';
import {
  CHECK_LABELS,
  btn,
  cardHTML,
  checkReasonText,
  entryMetrics,
  fieldError,
  formatAttemptAt,
  formatCheckedAt,
  formatSourceSummary,
  headHTML,
  lineHTML,
  press,
  refreshCard,
  replaceCard,
  statusHTML,
  tickChapter,
  topSite,
  leaveCard,
} from '../ui/card.js';
import { openMenu, closeMenu, getMenuOwner } from '../ui/menu.js';
import { dropChapterSnacks, dropSnack, opening, snack, UNDO_SECONDS } from '../ui/notice.js';
import { closeAll, closePanel, openPanel, panelBy, say, settle, syncHistory, topPanel } from '../ui/panel.js';
import { busyRing, popPlus, rollNumber } from '../ui/micro.js';
import { selectBarHTML, selectHeadHTML } from './library-select-html.js';
import { skeletonHTML } from '../ui/skeleton.js';
import { patchRun, reconcileKeyed, stamp, stampOf } from '../ui/keyed-list.js';
import { byId, getStore, go, onLeaveScreen, onRenderScreen, registerActions, registerScreens, render, state, syncErrorBanner, syncUndoSnack, trySave, ui } from '../ui/router.js';

export const FRAME_BUDGET_MS = 7;
export const LIBRARY_SKELETON_DELAY_MS = 500;
let skelTimer = 0;
let skelShown = false;

/** Builds one card, marked picked when Library select mode has it chosen. */
function libCard(entry) {
  return cardHTML(entry, { selected: Boolean(ui.select?.ids.has(entry.id)) });
}
const CARD_EST_PX = 338;
const ROOMY_CARD_EST_PX = 280;

let listEntries = [];
let renderedCount = 0;
let chunkRaf = 0;
let chunkGen = 0;

/** High-resolution timestamp in milliseconds for frame time-budgeting. */
function nowMs() {
  return typeof performance?.now === 'function' ? performance.now() : Date.now();
}

/** Estimated card block height including list gap, matching CSS layout modes. */
function estCardPx() {
  return typeof document !== 'undefined' && document.documentElement?.classList?.contains('roomy') ? ROOMY_CARD_EST_PX : CARD_EST_PX;
}

/** Number of series cards needed to fill the initial screenful synchronously. */
export function firstScreenCount() {
  const vh = typeof innerHeight === 'number' && innerHeight > 0 ? innerHeight : 915;
  return Math.max(4, Math.ceil(vh / estCardPx()) + 1);
}

/** Formats a search hit summary line for a series. */
export function hitText(entry) {
  const { chapter, highest, newCount } = entryMetrics(entry);
  return `Read through ch. <b>${chapter}</b>${newCount ? `<br>${esc(newCount === 1 ? '1 new chapter' : `${newCount} new chapters`)}, Ch. ${highest}` : ''}`;
}

/** Returns the filtered and sorted Library list using core/sort.js. */
export function visibleEntries() {
  const { entries } = state();
  return libraryList(entries, { sort: ui.sort, show: ui.filter });
}

/** Returns the readable name of the active filter. */
function filterName() {
  return ui.filter === 'new' ? 'New chapters' : (LABELS[ui.filter] || 'All');
}

/** Stops any queued background card-chunk append pass. */
function stopChunks() {
  chunkGen += 1;
  if (chunkRaf && typeof cancelAnimationFrame === 'function') cancelAnimationFrame(chunkRaf);
  chunkRaf = 0;
}

const SIG_SPLIT = '\u0001';

/** What a card was built from: the part that needs a new node (title, link, cover) then the whole entry. */
export function cardSig(entry) {
  return JSON.stringify([entry.title, entry.url, entry.cover, entry.private === true]) + SIG_SPLIT + JSON.stringify(entry);
}

/** Records the entry each mounted card was built from, so a later diff can tell what changed. */
function stampMounted(listEl) {
  if (!listEl?.children?.length) return;
  const byKey = new Map(listEntries.map((e) => [e.id, e]));
  for (const node of Array.from(listEl.children)) {
    if (stampOf(node) !== undefined) continue;
    const entry = byKey.get(node.dataset?.id);
    if (entry) stamp(node, cardSig(entry));
  }
}

/** Appends cards up to index `upto` into #list without disturbing existing card elements. */
function appendSlice(listEl, upto) {
  if (!listEl || renderedCount >= upto || renderedCount >= listEntries.length) return;
  const end = Math.min(upto, listEntries.length);
  const box = document.createElement('div');
  box.innerHTML = listEntries.slice(renderedCount, end).map(libCard).join('');
  if (box.children?.length) listEl.append(...box.children);
  renderedCount = end;
  stampMounted(listEl);
}

/** Appends as many pending series cards as fit within the per-frame time budget (always at least one). */
function appendBudget(listEl, budgetMs = FRAME_BUDGET_MS) {
  if (!listEl || renderedCount >= listEntries.length) return 0;
  const start = nowMs();
  const box = document.createElement('div');
  const nodes = [];
  let added = 0;
  while (renderedCount < listEntries.length) {
    box.innerHTML = libCard(listEntries[renderedCount]);
    renderedCount += 1;
    added += 1;
    if (box.children?.length) nodes.push(...box.children);
    if (nowMs() - start >= budgetMs) break;
  }
  if (nodes.length) listEl.append(...nodes);
  stampMounted(listEl);
  return added;
}

/** Synchronously mounts cards up to `targetCount` for scroll restoration or card focus. */
function mountThrough(targetCount) {
  const listEl = $('#list');
  if (!listEl) return;
  const limit = Math.min(listEntries.length, Math.max(renderedCount, targetCount));
  appendSlice(listEl, limit);
  if (renderedCount >= listEntries.length) listEl.style.minHeight = '';
}

/** Ensures a series card is mounted in #list so returning focus finds its DOM node. */
export function ensureCard(id) {
  if (!id || $(`#screen .card[data-id="${CSS.escape(id)}"]`)) return;
  const idx = listEntries.findIndex((e) => e.id === id);
  if (idx < 0) return;
  mountThrough(idx + 1);
}

/** Streams remaining cards after the first screenful using a per-frame time budget. */
export function scheduleListChunks(targetScroll = 0) {
  stopChunks();
  const listEl = $('#list');
  if (!listEl || ui.loading) return;
  stampMounted(listEl);
  if (renderedCount >= listEntries.length) {
    listEl.style.minHeight = '';
    return;
  }
  const cardPx = estCardPx();
  if (targetScroll > 0) {
    const vh = typeof innerHeight === 'number' && innerHeight > 0 ? innerHeight : 915;
    const needed = Math.ceil((targetScroll + vh + 400) / cardPx);
    mountThrough(needed);
  }
  if (renderedCount >= listEntries.length) {
    listEl.style.minHeight = '';
    return;
  }
  listEl.style.minHeight = `${listEntries.length * cardPx}px`;
  const gen = chunkGen;
  /** Appends one time-budgeted batch of cards per animation frame while staying on Library. */
  const step = () => {
    chunkRaf = 0;
    if (gen !== chunkGen || ui.screen !== 'library') return;
    const el = $('#list');
    if (!el) return;
    appendBudget(el);
    if (renderedCount < listEntries.length && typeof requestAnimationFrame === 'function') {
      chunkRaf = requestAnimationFrame(step);
    } else {
      el.style.minHeight = '';
    }
  };
  if (typeof requestAnimationFrame === 'function') chunkRaf = requestAnimationFrame(step);
  else mountThrough(listEntries.length);
}

/** True when an entry belongs in the currently selected Library filter. */
export function matchesActiveFilter(entry) {
  if (!entry || entry.private || entry.trashedAt != null) return false;
  if (ui.filter === 'new') return entryMetrics(entry).newCount > 0;
  if (STATUSES.includes(ui.filter)) return entry.status === ui.filter;
  return true;
}

/** Renders the initial screenful of series cards synchronously or the matching empty-state card. */
export function listHTML() {
  stopChunks();
  const list = visibleEntries();
  listEntries = list;
  renderedCount = Math.min(firstScreenCount(), list.length);
  if (list.length) return list.slice(0, renderedCount).map(libCard).join('');
  listEntries = [];
  renderedCount = 0;
  if (state().entries.length) {
    return `<div class="surface empty"><p>Nothing here with “${esc(filterName())}”.</p><button type="button" class="part" data-act="clearFilter">Show all</button></div>`;
  }
  return `<div class="surface empty"><p>Your library is empty.</p><button type="button" class="solid" data-act="add">Add a series</button></div>`;
}

/** Redraws only the #list container in place and schedules remaining chunks. */
export function refreshList() {
  const list = $('#list');
  if (!list || ui.loading) return;
  list.innerHTML = listHTML();
  scheduleListChunks(0);
}

/** Builds one card element for the diff pass. */
function makeCard(entry) {
  const box = document.createElement('div');
  box.innerHTML = libCard(entry);
  return box.firstElementChild;
}

/**
 * Brings the mounted Library up to date with the store by series id instead of rebuilding the screen.
 * Unchanged cards keep their nodes (so animations, focus and scroll stay), changed cards are patched in
 * place when only their numbers or status changed, and only really new, removed or moved cards touch the DOM.
 * Returns false when the screen is not in a state it can diff (loading, empty list on either side, not
 * mounted); the caller then falls back to a full render().
 */
export function patchLibrary() {
  const listEl = $('#list');
  const host = listEl?.parentElement;
  if (!listEl || !host || ui.loading || ui.searching || ui.screen !== 'library') return false;
  if (!listEntries.length || !listEl.querySelector?.(':scope > .card')) return false;
  const next = visibleEntries();
  if (!next.length) return false;
  stampMounted(listEl);
  const top = document.createElement('div');
  top.innerHTML = libraryTopHTML();
  patchRun(host, Array.from(top.children), { from: 0, to: Array.from(host.children).indexOf(listEl) });
  const mounted = new Set(Array.from(listEl.children).map((n) => n.dataset?.id));
  let lastKept = -1;
  next.forEach((e, i) => { if (mounted.has(e.id)) lastKept = i; });
  const limit = Math.min(next.length, Math.max(renderedCount, lastKept + 1));
  stopChunks();
  reconcileKeyed(listEl, next.slice(0, limit), {
    key: (e) => e.id,
    sig: cardSig,
    create: makeCard,
    keep: (node) => node.dataset?.leaving === '1',
    /** Patches numbers and status in place when title, link and cover are unchanged. */
    update: (node, entry, before, after) => {
      if (before !== undefined && String(before).split(SIG_SPLIT)[0] !== String(after).split(SIG_SPLIT)[0]) return false;
      refreshCard(entry);
      return true;
    },
  });
  listEntries = next;
  renderedCount = limit;
  const owner = getMenuOwner();
  if (owner && !owner.isConnected) closeMenu();
  scheduleListChunks(0);
  return true;
}

/** Moves focus back to a series card title link after an action or dialog. */
export function toCard(id) {
  ensureCard(id);
  $(`#screen .card[data-id="${CSS.escape(id)}"] .open`)?.focus({ preventScroll: true });
}

/** The header and notices above the list (count, offline, sync error, conflicts, active filter). */
function libraryTopHTML() {
  if (ui.select) return selectHeadHTML();
  const { sync } = state();
  const conflictBanner = sync.conflicts?.length
    ? `<div class="notice veil" role="alert"><p>${icon('alert', true)}<span>${sync.conflicts.length} series changed on two devices.</span></p><button type="button" class="part" data-act="resolveConflict" data-id="${esc(sync.conflicts[0].entryId || sync.conflicts[0].id || '')}">Choose</button></div>`
    : '';
  return headHTML(
    'Manga Toshokan',
    `<button type="button" class="part icon-only" data-act="filter" aria-label="Filter and sort" aria-haspopup="dialog">${icon('filter')}</button>`
    + `<button type="button" class="part icon-only" data-act="add" aria-label="Add a series" aria-haspopup="dialog">${icon('plus')}</button>`,
  )
    + (ui.loading ? '' : `<div class="notice veil"><p><span>${countText(state().entries)}</span></p></div>`)
    + (!sync.online && !sync.readOnly ? `<div class="notice veil"><p>${icon('offline', true)}<span>You are offline. Each +1 is saved and sent later.</span></p></div>` : '')
    + syncErrorBanner()
    + conflictBanner
    + (ui.filter === 'all' ? '' : `<div class="notice veil"><p>Showing&nbsp;<b>${esc(filterName())}</b></p><button type="button" class="part" data-act="clearFilter">Show all</button></div>`);
}

/** Forgets the pending or shown Library skeleton. */
function stopLibrarySkeleton() {
  clearTimeout(skelTimer);
  skelTimer = 0;
  skelShown = false;
}

/** Fills the blank list with the skeleton when loading outlasts LIBRARY_SKELETON_DELAY_MS. Redraws do not restart the wait. */
function scheduleLibrarySkeleton() {
  if (!ui.loading) { stopLibrarySkeleton(); return; }
  if (skelShown || skelTimer) return;
  skelTimer = setTimeout(() => {
    skelTimer = 0;
    const list = $('#list');
    if (!ui.loading || ui.screen !== 'library' || !list) return;
    skelShown = true;
    list.innerHTML = skeletonHTML();
  }, LIBRARY_SKELETON_DELAY_MS);
}

/** Draws the Library screen including header, offline/filter/conflict notices and cards. */
export function libraryHTML() {
  return libraryTopHTML()
    + `<div class="list${ui.select ? ' selecting' : ''}" id="list" ${ui.loading ? 'aria-busy="true"' : ''}>${ui.loading ? (skelShown ? skeletonHTML() : '') : listHTML()}</div>`
    + (ui.select ? selectBarHTML() : '');
}

/** Requests a server check, then checks due public links on the phone and reports the saved results. */
async function runCheckNow(d) {
  const panel = topPanel();
  const note = panel ? $('#checkText, #fillHint', panel.el) : null;
  /** Writes check feedback into the active panel and announces it. */
  const tell = (text) => { if (note?.isConnected) note.textContent = text; say(text); };
  const store = getStore();
  const phone = ui.browserChecker;
  if (!state().sync.online && (!phone?.enabled || globalThis.navigator?.onLine === false)) {
    tell('You are offline. Nothing was checked.');
    return;
  }
  tell('Checking…');
  const startedAt = Date.now();
  // The server looks at the sites. If it cannot (old server, no connection to it), the sync below still runs.
  let asked = null;
  try { asked = await ui.photoApi?.checkNow?.(d.id || null); } catch { asked = null; }
  if (getStore() !== store) return;
  const res = await trySave(() => store.syncNow());
  if (getStore() !== store) return;
  if (panel === topPanel()) panel?.refreshChecks?.(asked ? startedAt : null);
  const pendingPhone = phone?.run({ manual: true, id: d.id });
  if (pendingPhone) {
    tell('Checking on this phone…');
    await pendingPhone;
    if (getStore() !== store) return;
  }
  if (res === null) { tell(pendingPhone ? 'Could not sync with the server.' : 'Could not check right now.'); return; }
  try { await notify.checkSavedLibrary?.(); } catch { /* background stand-in */ }
  ui.syncBackground?.();
  const entry = d.id ? byId(d.id) : null;
  if (entry) {
    refreshCard(entry, hitText);
    if ($('#sourceText') && ui.draft?.id === entry.id) {
      ui.draft.check = entry.check;
      ui.draft.sources = entry.sources;
      ui.draft.checkReason = entry.checkReason;
      ui.draft.lastAttemptAt = entry.lastAttemptAt;
      ui.draft.tried = entry.tried;
      $('#sourceText').textContent = formatSourceSummary(entry);
    }
  }
  if (asked?.state === 'started') {
    tell(d.id ? 'Check requested. Results appear after the server finishes.' : 'Checking your library. New chapters appear here when found.');
  } else if (!state().sync.online) {
    tell('Could not sync check results.');
  } else if (!asked) {
    tell('Could not start a server check. Saved results refreshed.');
  } else if (!d.id) {
    tell('Library refreshed.');
  } else if (entry) {
    const m = entryMetrics(entry);
    const msg = checkReasonText(entry, m.reason) || CHECK_LABELS[m.check] ||
      (m.check === 'new' ? newLabel(m.newCount) :
        (m.check === 'uptodate' ? 'Up to date' : formatCheckedAt(m.checkedAt)));
    tell(msg.endsWith('.') ? msg : `${msg}.`);
  }
}

/** Handles +1 chapter tap: persists through store, updates card in place, buzzes and shows Undo +1. */
export async function plusOne(id) {
  const entry = byId(id);
  if (!entry) return;
  dropChapterSnacks(id);
  const store = getStore();
  const res = await trySave(() => store.plusOne(id));
  if (res === null) return;
  const updated = byId(id);
  if (updated) {
    refreshCard(updated, hitText);
    tickChapter(id);
    popPlus($(`[data-act="plus"][data-id="${CSS.escape(id)}"]`));
  }
  buzz(state().settings.vibration);
  syncUndoSnack(updated ? `Read through ch. ${updated.chapter}` : 'Saved');
}

/** Rolls the digits of the Set stepper over its input (the input keeps the real value and is only hidden while it rolls). */
function rollInput(input, from, to) {
  let over = input.parentElement?.querySelector?.('.mi-roll-over');
  if (!over) {
    over = document.createElement('span');
    over.className = 'mi-roll-over';
    over.setAttribute('aria-hidden', 'true');
    input.after(over);
  }
  if (calm() || from === to) { over.textContent = ''; input.classList.remove('mi-hide'); return; }
  input.classList.add('mi-hide');
  rollNumber(over, from, to);
  clearTimeout(over.hideTimer);
  over.hideTimer = setTimeout(() => { input.classList.remove('mi-hide'); over.textContent = ''; }, 380);
}

/** Sets chapter directly via store.setChapter and offers Undo. */
export async function setRead(id, value) {
  const entry = byId(id);
  if (!entry) return;
  dropChapterSnacks(id);
  const store = getStore();
  const res = await trySave(() => store.setChapter(id, value));
  if (res === null) return;
  const updated = byId(id);
  if (updated) refreshCard(updated, hitText);
  if (ui.screen === 'foryou') render();
  const s = state();
  snack({
    key: 'set-' + id,
    text: `Read through ch. ${value}`,
    sub: updated && !updated.private ? (updated.title.length > 36 ? `${updated.title.slice(0, 34).trim()}…` : updated.title) : '',
    seconds: s.undo?.seconds || UNDO_SECONDS,
    buttons: [{
      label: 'Undo',
      fn: async () => {
        dropSnack('set-' + id, true);
        const undone = await trySave(() => store.undo());
        if (undone === null) return;
        const after = byId(id);
        if (after) refreshCard(after, hitText);
        if (ui.screen === 'foryou') render();
      },
    }],
  });
}

/** Asks in the notice tray whether a newly opened chapter was read. */
export function askRead(entry, n) {
  const key = 'ask-' + entry.id;
  snack({
    key,
    ask: true,
    seconds: 0,
    text: `Did you read chapter ${n}?`,
    sub: entry.title,
    buttons: [
      { label: 'Yes', fn: async () => { dropSnack(key, true); await setRead(entry.id, n); toCard(entry.id); } },
      { label: 'No', fn: () => { dropSnack(key, true); toCard(entry.id); } },
    ],
  });
}

/** Opens a reading source URL safely (own site directly, other sites after confirming). */
export function openSource(entry, siteName) {
  const { chapter, sites } = entryMetrics(entry);
  const next = Math.floor(chapter) + 1;
  // A saved link with no chapter number yet is not in `sites`, but it still has its own address.
  const srcObj = sites.find((x) => x.site === siteName) || (entry.sources || []).find((x) => x.site === siteName);
  const targetUrl = srcObj?.url || entry.url;
  const newCount = entryMetrics(entry).newCount;

  /** Opens the site and asks on return if the next chapter was read. */
  const run = () => closeAll(async () => {
    if (ui.searching) ui.endSearch?.();
    // The in-app reader has its own Mark as read chip, so the "did you read it" prompt is only for the phone browser.
    if (await readerFlow.read(entry, { urls: [targetUrl] })) return;
    const opened = await openExternal(targetUrl);
    if (opened?.opened === false) {
      snack({ key: 'open', text: opened.reason || 'Could not open link', seconds: 4 });
      return;
    }
    opening(siteName);
    if (newCount && srcObj && srcObj.chapter >= next) {
      ui.onReadPrompt?.(entry, next);
      setTimeout(() => {
        const cur = byId(entry.id);
        if (cur && cur.chapter < next) askRead(cur, next);
      }, 3200);
    }
  });
  if (siteName === entry.site) { run(); return; }
  otherSitePanel(entry, siteName, run);
}

/** Asks in the notice tray, once, whether to save the chapter that was open when the reader closed. */
function askMarkChapter(entry, n) {
  const key = 'ask-' + entry.id;
  snack({
    key,
    ask: true,
    seconds: 0,
    text: `Mark ch. ${n} as read?`,
    sub: entry.private ? '' : entry.title,
    buttons: [
      { label: 'Mark', fn: async () => { dropSnack(key, true); await setRead(entry.id, n); toCard(entry.id); } },
      { label: 'Dismiss', fn: () => dropSnack(key, true) },
    ],
  });
}

/** Adds the Comix or Aqua Manga page the person landed on to the series' sources and offers Undo (which removes just that link). Returns true when saved. */
async function saveFoundLink(id, source) {
  const entry = byId(id);
  if (!entry || entry.sources.some((s) => s.url === source.url)) return false;
  const store = getStore();
  const add = { site: source.site, url: source.url, chapter: null, checkedAt: null };
  const res = await trySave(() => store.edit(id, (e) => (e.sources.some((s) => s.url === source.url) ? {} : { sources: [...e.sources, add] })));
  if (res === null) return false;
  const key = 'link-' + id;
  snack({
    key, text: `Saved the ${source.site} link for next time`, seconds: UNDO_SECONDS,
    buttons: [{
      label: 'Undo',
      fn: async () => {
        dropSnack(key, true);
        await trySave(() => store.edit(id, (e) => ({ sources: e.sources.filter((s) => s.url !== source.url) })));
      },
    }],
  });
  return true;
}

/** The in-app reader flow: opens the right page, offers "Mark as read" and remembers the last page per series. */
const readerFlow = createReaderFlow({
  mode: () => ui.openIn || 'app',
  canRead: canReadInApp,
  open: openReader,
  setSeries: setReaderSeries,
  savedChapter: (id) => byId(id)?.chapter ?? 0,
  status: (id) => byId(id)?.status,
  async markRead(id, n) { await setRead(id, n); return byId(id)?.chapter === n; },
  askMark: askMarkChapter,
  sourcesOf: (id) => byId(id)?.sources ?? [],
  saveLink: saveFoundLink,
  get storage() { return ui.readerStorage; },
});

/** Opens a series in the in-app reader when it is on and available; else its Comix page, then MangaDex, then its own link in the phone browser. */
export async function openSeries(entry) {
  if (await readerFlow.read(entry)) return true;
  const links = readingLinks(entry);
  let failure = '';
  for (const link of links) {
    const opened = await openExternal(link.url);
    if (opened?.opened === false) { failure = opened.reason || failure; continue; }
    opening(link.site || 'site');
    return true;
  }
  snack({ key: 'open', text: failure || 'Could not open link', seconds: 4 });
  return false;
}

/** Handles tapping the new-chapters line: opens directly or lists disagreeing sites. */
export async function openNews(id) {
  const entry = byId(id);
  if (!entry) return;
  const { chapter, sites } = entryMetrics(entry);
  const ahead = sites.filter((s) => s.chapter > chapter);
  if (!ahead.length) {
    if (await readerFlow.read(entry, { urls: [entry.url] })) return;
    const opened = await openExternal(entry.url);
    if (opened?.opened === false) snack({ key: 'open', text: opened.reason || 'Could not open link', seconds: 4 });
    else opening(entry.site || 'site');
  } else if (ahead.length === 1) {
    openSource(entry, ahead[0].site);
  } else if (ahead.every((x) => x.chapter === ahead[0].chapter) && ahead.some((x) => x.site === entry.site)) {
    openSource(entry, entry.site);
  } else {
    sourcesPanel(entry);
  }
}

/** Explains invalid Set chapter input, identifying numbers above the accepted limit. */
export function setChapterError(input) {
  const text = String(input ?? '').trim();
  return /^\d+(\.\d+)?$/.test(text) && Number(text) > MAX_CHAPTER
    ? `The highest chapter you can enter is ${MAX_CHAPTER.toLocaleString('en-US')}.`
    : 'Type a chapter number, such as 12.';
}

/** Opens the Set Chapter panel with +/- repeat stepper and decimal input. */
export function setPanel(id, o = {}) {
  const entry = byId(id);
  if (!entry) return;
  openPanel({
    key: 'set',
    title: 'Set chapter',
    seriesId: id,
    first: '#f-setread',
    ...o,
    body: `<form id="setForm" novalidate><p class="text">${esc(entry.title)}</p><div class="field"><label for="f-setread">Chapter read</label><div class="stepper"><button type="button" class="part" data-step="-1" aria-label="One chapter less">${icon('minus')}</button><input class="input big" id="f-setread" name="setread" value="${entry.chapter}" inputmode="decimal" enterkeyhint="done" autocomplete="off"><button type="button" class="part" data-step="1" aria-label="One chapter more">${icon('plus')}</button></div><div class="error" id="e-setread" role="alert" hidden></div></div></form>`,
    foot: `<button type="submit" form="setForm" class="solid">Save</button>`,
  });
  const input = $('#f-setread');
  /** Adjusts the input by `by` within the accepted chapter range. */
  const step = (by) => {
    const parsed = parseChapter(input.value);
    const n = Math.min(MAX_CHAPTER, Math.max(0, tidy((parsed ?? entry.chapter) + by)));
    rollInput(input, input.value, String(n));
    input.value = String(n);
    fieldError('setread', '');
    buzz(state().settings.vibration);
  };
  document.querySelectorAll('[data-step]').forEach((b) => {
    let timer = 0;
    let held = false;
    let wait = 0;
    /** Repeats faster while held. */
    const again = () => {
      step(Number(b.dataset.step));
      wait = Math.max(35, wait * 0.86);
      timer = setTimeout(again, wait);
    };
    /** Stops hold-repeat timer. */
    const stop = () => { clearTimeout(timer); timer = 0; };
    b.addEventListener('pointerdown', (e) => {
      if (e.button) return;
      held = true;
      step(Number(b.dataset.step));
      wait = 170;
      clearTimeout(timer);
      timer = setTimeout(again, 420);
      try { b.setPointerCapture(e.pointerId); } catch { /* ignore */ }
    });
    ['pointerup', 'pointercancel', 'lostpointercapture'].forEach((n) => b.addEventListener(n, stop));
    b.addEventListener('pointercancel', () => { held = false; });
    b.addEventListener('contextmenu', (e) => e.preventDefault());
    b.addEventListener('click', () => {
      if (!held) step(Number(b.dataset.step));
      held = false;
      say(`Chapter ${input.value}`);
    });
  });
}

/** Opens the Filter and Sort panel (first 4 sorts in partial, full adds status/added and Show filters). */
export function filterPanel(o = {}) {
  /** Builds a stack of choice rows. */
  const rows = (act, items, now) => `<div class="stack">${items.map(([k, l]) => `<button type="button" class="row" data-act="${act}" data-key="${esc(k)}" aria-pressed="${k === now}">${esc(l)}</button>`).join('')}</div>`;
  const allSorts = Object.entries(SORTS).map(([k, v]) => [k, v.label]);
  const filterItems = [['all', 'All'], ['new', 'New chapters'], ...STATUSES.map((k) => [k, LABELS[k]])];
  openPanel({
    key: 'filter',
    title: 'Filter and sort',
    expand: 'Show every filter',
    ...o,
    body: `<div class="grp"><button type="button" class="row" data-act="selectStart">Select series</button></div>
      <div class="grp"><h3>Sort by</h3>${rows('setSort', allSorts.slice(0, 4), ui.sort)}
      <div class="grow" hidden><div class="pad-t">${rows('setSort', allSorts.slice(4), ui.sort)}</div></div></div>
      <div class="grow" hidden><div class="grp"><h3>Show</h3>${rows('setFilter', filterItems, ui.filter)}</div></div>`,
  });
}

/** Lists sites that disagree on the newest chapter so the user can pick. With o.all, saved sites with no chapter number are listed too. */
export function sourcesPanel(entry, o = {}) {
  const { sites } = entryMetrics(entry);
  const listed = o.all ? sites.concat((entry.sources || []).filter((s) => !Number.isFinite(s.chapter))) : sites;
  openPanel({
    key: 'sources',
    title: 'Sites disagree',
    ...o,
    body: `<p class="text muted">Choose where to read ${esc(entry.title)}.</p>`
      + listed.map((src) => lineHTML('source', esc(src.site), `${Number.isFinite(src.chapter) ? `Ch. ${src.chapter}` : 'No chapter number yet'}${src.site === entry.site ? ', your saved site' : ''}`, `data-id="${esc(entry.id)}" data-site="${esc(src.site)}"`)).join(''),
  });
}

/** Asks before opening a chapter on a site different from the user's saved site. */
export function otherSitePanel(entry, siteName, run, o = {}) {
  const srcObj = entryMetrics(entry).sites.find((x) => x.site === siteName);
  const what = srcObj ? `Ch. ${srcObj.chapter} of ${esc(entry.title)}` : esc(entry.title);
  openPanel({
    key: 'other',
    title: `Open ${siteName}?`,
    ...o,
    body: `<p class="text">${what} is on ${esc(siteName)}, not on your saved site ${esc(entry.site)}.</p>`,
    foot: `<div class="pair"><button type="button" class="part" data-act="panelClose">Cancel</button><button type="button" class="solid" id="goSite">Open ${esc(siteName)}</button></div>`,
  });
  $('#goSite')?.addEventListener('click', run);
}

/** Explains where the checker looked when a series could not be found. */
export function lookedPanel(title, lead, id = '', o = {}) {
  // Autofill searches these catalogues; without it (web or demo) the saved sites are listed.
  const places = ui.autofillLink ? ['MangaDex', 'MangaUpdates', 'AniList'] : (state().settings.sites || []).map((s) => s.name);
  openPanel({
    key: 'looked',
    title,
    ...o,
    body: `<div class="text"><p>${lead}</p><ul><li>The page itself</li>${places.map((name) => `<li>${esc(name)}</li>`).join('')}</ul></div>`,
    foot: `<div class="pair"><button type="button" class="part" data-act="panelClose">Cancel</button><button type="button" class="solid" data-act="manual" data-id="${esc(id)}">Enter manually</button></div>`,
  });
}

/** Explains a series check issue ('missing' | 'failed' | 'match') and offers the next action. */
export function checkPanel(id, o = {}) {
  const entry = byId(id);
  if (!entry || !Object.hasOwn(CHECK_LABELS, entry.check)) return;
  const m = entryMetrics(entry);
  const detail = checkReasonText(entry, m.reason) || 'The checker could not confirm a chapter number.';
  const attempted = formatAttemptAt(m.lastAttemptAt);
  const summary = `<p class="text">${esc(detail)}</p>${attempted ? `<p class="hint">${esc(attempted)}</p>` : ''}`;
  if (entry.check === 'missing') {
    openPanel({
      key: 'check',
      title: CHECK_LABELS.missing,
      ...o,
      body: summary,
      foot: `<div class="pair"><button type="button" class="part" data-act="panelClose">Cancel</button><button type="button" class="solid" data-act="manual" data-id="${esc(id)}">Enter manually</button></div>`,
    });
    return;
  }
  if (entry.check === 'failed') {
    openPanel({
      key: 'check',
      title: CHECK_LABELS.failed,
      ...o,
      body: `${summary}<p class="hint" id="checkText">${state().sync.online ? '' : 'You are offline.'}</p>`,
      foot: `<div class="pair"><button type="button" class="part" data-act="panelClose">Cancel</button><button type="button" class="solid" data-act="checkNow" data-id="${esc(id)}">Check now</button></div>`,
    });
    return;
  }
  const candidates = entry.candidates ?? [];
  openPanel({
    key: 'check',
    title: CHECK_LABELS.match,
    ...o,
    body: summary + (candidates.length
      ? candidates.map((c) => lineHTML('match', esc(c.title), `${esc(c.site)} · ${esc(c.url)}`, `data-id="${esc(id)}" data-url="${esc(c.url)}"`)).join('')
      : '<p class="text">No candidate matches are available yet. Enter the details manually or check again later.</p>'),
    foot: `<button type="button" class="part wide-btn" data-act="manual" data-id="${esc(id)}">Enter manually</button>`,
  });
}

/** Lets the user resolve a sync conflict between local and remote versions via store.answerConflict. */
export function conflictPanel(entryId, o = {}) {
  const conflict = (state().sync.conflicts || []).find((c) => (c.entryId || c.id) === entryId) || state().sync.conflicts?.[0];
  if (!conflict) return;
  const id = conflict.entryId || conflict.id;
  const local = byId(id) || conflict.mine || null;
  const remote = conflict.entry || conflict.theirs || {};
  openPanel({
    key: 'conflict',
    title: 'Two versions found',
    ...o,
    body: `<p class="text">${esc(local?.title || remote.title || 'This series')} was changed on another device.</p>
      <div class="stack">
        <button type="button" class="row" data-act="pickConflict" data-id="${esc(id)}" data-choice="mine"><span class="grow-text">Keep mine</span><span class="end">Ch. ${local?.chapter ?? 0}</span></button>
        <button type="button" class="row" data-act="pickConflict" data-id="${esc(id)}" data-choice="theirs"><span class="grow-text">Use other device</span><span class="end">Ch. ${remote.chapter ?? 0}</span></button>
      </div>`,
  });
}

/** Deletes a series to Trash immediately, with an 8-second countdown Undo snackbar. */
/** Asks before a series is moved to Trash; the delete itself still has its Undo. */
export function confirmRemove(id, o = {}) {
  const entry = byId(id);
  if (!entry) return;
  openPanel({
    key: 'removeSeries',
    title: 'Delete this series?',
    seriesId: id,
    ...o,
    body: `<p class="text">${esc(entry.title)}</p><p class="text">It moves to Trash for 30 days, so you can restore it.</p>`,
    foot: `<div class="pair">${btn('panelClose', 'Cancel')}${btn('removeYes', 'Delete', true, `data-id="${esc(id)}"`)}</div>`,
  });
}

/** Moves a series to Trash. Callers that act on a tap ask first with confirmRemove. */
export async function removeSeries(id) {
  const entry = byId(id);
  if (!entry) return;
  const title = entry.title;
  const store = getStore();
  const card = $(`#list .card[data-id="${CSS.escape(id)}"]`);
  dropChapterSnacks(id);
  dropSnack('status-' + id, true);
  dropSnack('rec-' + id, true);
  const res = await trySave(() => store.trash(id));
  if (res === null) return;
  if (card) leaveCard(card, () => !byId(id), refreshList);
  else render();
  snack({
    key: 'del-' + id,
    text: 'Deleted',
    sub: title.length > 36 ? `${title.slice(0, 34).trim()}…` : title,
    seconds: state().undo?.seconds || UNDO_SECONDS,
    count: true,
    buttons: [{
      label: 'Undo',
      fn: async () => {
        dropSnack('del-' + id, true);
        const undone = await trySave(() => store.undo());
        if (undone === null) return;
        render();
        toCard(id);
      },
    }],
  });
}

/** Changes status of a Library series through store.setStatus, offering Undo. */
async function changeStatus(id, key) {
  const entry = byId(id);
  if (!entry || entry.status === key) return;
  const store = getStore();
  const res = await trySave(() => store.setStatus(id, key));
  if (res === null) return;
  const updated = byId(id);
  if (updated && matchesActiveFilter(updated)) refreshCard(updated, hitText);
  else render();
  snack({
    key: 'status-' + id,
    text: `Status is now ${LABELS[key]}`,
    sub: entry.private ? '' : entry.title.length > 36 ? `${entry.title.slice(0, 34).trim()}…` : entry.title,
    seconds: state().undo?.seconds || UNDO_SECONDS,
    buttons: [{
      label: 'Undo',
      fn: async () => {
        dropSnack('status-' + id, true);
        await trySave(() => store.undo());
        const after = byId(id);
        if (ui.screen === 'library' && after && matchesActiveFilter(after) && $(`#list .card[data-id="${CSS.escape(id)}"]`)) {
          refreshCard(after, hitText);
        } else {
          render();
        }
      },
    }],
  });
}

/** Registers Library screen and actions. */
/** How many series are saved, for the line under the Library title. Private and Trash are not counted. */
export function countText(entries) {
  const n = entries.filter((e) => !e.private && e.trashedAt == null).length;
  return n === 1 ? '1 series' : `${n} series`;
}

/** Registers the Library screen and the actions of its cards and panels. */
export function registerLibrary() {
  registerScreens({ library: libraryHTML });
  onRenderScreen((screen, targetScroll) => { if (screen === 'library') scheduleListChunks(targetScroll); });
  onRenderScreen((screen) => { if (screen === 'library') scheduleLibrarySkeleton(); });
  onLeaveScreen((prev) => { if (prev === 'library') { stopChunks(); stopLibrarySkeleton(); ui.select = null; } });
  onRenderScreen((screen) => { document.documentElement.classList.toggle('selecting', screen === 'library' && Boolean(ui.select)); });
  registerActions({
    async open(d) {
      const s = byId(d.id) || state().privateEntries.find((e) => e.id === d.id) || ui.suggestions.find((e) => e.id === d.id);
      if (s) await openSeries(s);
    },
    news(d) { openNews(d.id); },
    source(d) { const s = byId(d.id); if (s) openSource(s, d.site); },
    // The Edit panel's "Sources (N)" button: opens on top of Edit, so Close and Back return to the form.
    sources(d) { const s = byId(d.id); if (s) sourcesPanel(s, { title: 'Sources', all: true }); },
    checkInfo(d) { checkPanel(d.id); },
    status(d, el) {
      if (getMenuOwner() === el) { closeMenu(true); return; }
      if (d.id) {
        const entry = byId(d.id);
        if (entry) openMenu(el, entry.status, (key) => changeStatus(d.id, key));
      } else if (ui.draft) {
        openMenu(el, ui.draft.status, (key) => { ui.draft.status = key; el.innerHTML = statusHTML(key); });
      }
    },
    plus(d) { plusOne(d.id); },
    set(d) { setPanel(d.id); },
    remove(d) { confirmRemove(d.id); },
    removeYes(d) {
      closePanel(panelBy('removeSeries'), { force: true });
      closePanel(panelBy('edit'), { force: true });
      removeSeries(d.id);
    },
    filter() { filterPanel(); },
    clearFilter() { ui.filter = 'all'; render(); $('[data-act="filter"]')?.focus(); },
    setSort(d) { ui.sort = d.key; press('setSort', d.key); render(); },
    setFilter(d) { ui.filter = d.key; press('setFilter', d.key); render(); },
    panelClose(d, el) { closePanel(el.closest('dialog.panel')?.panel); },
    panelExpand(d, el) {
      const p = el.closest('dialog.panel')?.panel;
      if (!p) return;
      settle(p, 'full');
      syncHistory();
      $('h2', p.el)?.focus({ preventScroll: true });
    },
    syncNow() { trySave(() => getStore().syncNow()).then(() => render()); },
    resolveConflict(d) { conflictPanel(d.id); },
    async pickConflict(d) {
      await trySave(() => getStore().answerConflict(d.id, d.choice));
      closeAll(() => render());
    },
    /** Saves the chosen checker candidate through the store and refreshes the matched card. */
    async match(d) {
      const s = byId(d.id);
      if (!s) return;
      const res = await trySave(() => getStore().matchSource(d.id, d.url));
      if (res === null) return;
      const next = byId(s.id);
      closeAll(() => {
        if (ui.screen !== 'library' || !next || !matchesActiveFilter(next) || !replaceCard(next)) render();
        toCard(s.id);
        snack({ key: 'check', text: 'Matched', sub: s.title.length > 36 ? `${s.title.slice(0, 34).trim()}…` : s.title, seconds: 4 });
      });
    },
    /** Requests a server check, then checks due public links on the phone and reports the saved results. */
    async checkNow(d, button) {
      const stopRing = busyRing(button);
      try { await runCheckNow(d); } finally { stopRing(); }
    },
  });

  document.addEventListener('submit', async (e) => {
    if (e.target.id !== 'setForm') return;
    e.preventDefault();
    const p = panelBy('set');
    if (!p) return;
    const input = $('#f-setread');
    const n = parseChapter(input?.value);
    const id = p.seriesId;
    if (n === null) {
      fieldError('setread', setChapterError(input?.value));
      input?.focus();
      return;
    }
    const cur = byId(id);
    closePanel(p, { force: true });
    if (cur && n !== cur.chapter) await setRead(id, n);
  });
}
