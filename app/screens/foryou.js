// For You screen: featured discovery deck, Library match or AI picks, New series and Pick back up.
// Coordinates swipe decisions with library saves, taste feedback and the existing Undo snackbar.

import { openSeries } from './library.js';
import { PROVIDERS, providerFor } from '../core/ai.js';
import { newLabel } from '../core/chapters.js';
import { activeDislikes, eligibleSuggestions, recommendForYou } from '../core/recommend.js';
import { LABELS } from '../core/status.js';
import { buzz } from '../platform/haptics.js';
import { openExternal, safeHref } from '../platform/links.js';
import { pop } from '../ui/micro.js';
import { $, esc, icon, short } from '../ui/dom.js';
import { entryMetrics, headHTML } from '../ui/card.js';
import { bookHTML, coverHTML } from '../ui/covers.js';
import { savedCover } from '../ui/limits.js';
import { announce, dropChapterSnacks, dropSnack, opening, snack, UNDO_SECONDS } from '../ui/notice.js';
import { byId, getStore, go, onLeaveScreen, onRenderScreen, registerActions, registerScreens, render, state, trySave, ui } from '../ui/router.js';
import { duplicateOf, duplicatePanel } from './duplicate.js';
import { forYouSkeletonHTML } from '../ui/skeleton.js';
import { wireSwipe } from '../ui/swipe.js';
import { createSwipeHistory } from '../ui/swipe-history.js';

export const FOR_YOU_SKELETON_DELAY_MS = 150;

let skelTimer = 0;
let skelLoadingKey = '';
let skelShown = false;
let historyStore;
const histories = new Map();
let controller = null;
let pendingStore = null;

/** Builds the For You skeleton markup for the active loading mode ('ai' or 'suggestions'). */
function forYouSkeletonBlock(key) {
  if (key === 'ai') {
    return '<div class="notice veil"><p><span>Asking your AI. This can take a minute.</span></p></div>'
      + forYouSkeletonHTML('Asking your AI. This can take a minute.');
  }
  return forYouSkeletonHTML('Looking for new series…');
}

/** Cancels any pending skeleton reveal timer and clears tracked loading state. */
function clearSkelState() {
  clearTimeout(skelTimer);
  skelTimer = 0;
  skelLoadingKey = '';
  skelShown = false;
}

/** Reveals the delayed For You skeleton if the current loading state outlasts FOR_YOU_SKELETON_DELAY_MS. */
export function scheduleForYouSkeleton() {
  clearTimeout(skelTimer);
  skelTimer = 0;
  if (!skelLoadingKey || skelShown || ui.screen !== 'foryou') return;
  const key = skelLoadingKey;
  skelTimer = setTimeout(() => {
    skelTimer = 0;
    if (ui.screen !== 'foryou' || skelLoadingKey !== key) return;
    const host = $('#forYouSkel');
    if (!host) return;
    skelShown = true;
    host.innerHTML = forYouSkeletonBlock(key);
  }, FOR_YOU_SKELETON_DELAY_MS);
}

/** Builds the two action tiles under a suggestion or pick-back-up card. */
function recTiles(s, own) {
  const t = esc(s.title);
  const main = own
    ? `<button type="button" class="solid" data-act="resume" data-id="${esc(s.id)}" aria-label="Continue ${t}">Continue ch. ${Math.floor(s.chapter) + 1}</button>`
    : `<button type="button" class="solid" data-act="addRec" data-id="${esc(s.id)}" aria-label="Add to library: ${t}">Add to library</button>`;
  return `<div class="tiles two">${main}<button type="button" class="part" data-act="dislike" data-id="${esc(s.id)}" data-own="${own ? '1' : ''}" aria-label="Not enjoying it: ${t}">Not enjoying it</button></div>`;
}

/** Renders one suggestion or pick-back-up card. */
function recHTML(s, own) {
  const m = own ? entryMetrics(s) : { newCount: 0, chapter: 0 };
  const genresText = Array.isArray(s.genres) ? s.genres.join(', ') : String(s.genres || '');
  return `<article class="card rec surface" ${own ? '' : 'data-swipe-row'} data-id="${esc(s.id)}">
    ${bookHTML(s, own ? m.newCount : 0)}
    <div class="info"><h3 class="title"><a class="open" href="${esc(safeHref(s.url))}" data-act="open" data-id="${esc(s.id)}"><span class="clamp">${esc(s.title)}</span></a></h3>
      <p class="muted">${own ? `${esc(LABELS[s.status] || LABELS.reading)}, read through ch. ${m.chapter}` : `${esc(s.site)}, ${esc(genresText)}`}</p>
      <p class="why">${own ? (m.newCount ? `${esc(newLabel(m.newCount))} waiting.` : `You stopped at chapter ${m.chapter}.`) : esc(s.why || '')}</p></div>
    ${recTiles(s, own)}${own ? '' : decisionStamps()}</article>`;
}

/** Gives a dragged deck card or list suggestion the same neutral decision cues. */
function decisionStamps() {
  return '<span class="stamp stamp-add" aria-hidden="true">Add<i></i></span><span class="stamp stamp-skip" aria-hidden="true">Skip<i></i></span>';
}

/** Returns suggestions ranked by core/recommend.js, excluding owned or dismissed items. */
function availableSuggestions(recResult, entries, disliked) {
  const list = recResult?.suggestions || [];
  if (ui.rec !== 'ai' || !ui.aiPicks) return list;
  // The AI chose from every new series, so look them up there and keep only what is still wanted.
  const excludedIds = new Set(disliked.map(({ id }) => id));
  const known = new Map(ui.suggestions.map((s) => [s.id, s]));
  const suggestions = ui.aiPicks.flatMap(({ id, why }) => {
    const found = known.get(id);
    return found ? [{ ...found, why }] : [];
  });
  return eligibleSuggestions({ entries, suggestions, excludedIds });
}

/** Keeps deck order and Undo scoped to the account and recommendation source. */
function historyFor(mode = ui.rec) {
  const store = getStore();
  if (historyStore !== store) {
    histories.clear();
    historyStore = store;
  }
  if (!histories.has(mode)) histories.set(mode, createSwipeHistory());
  return histories.get(mode);
}

/** Reads current ranking and eligibility while preserving the order already shown in this queue. */
function suggestionsView() {
  const { settings, entries: library } = state();
  const entries = library.map((e) => (!e.genres?.length && ui.genres?.[e.id] ? { ...e, genres: ui.genres[e.id] } : e));
  const now = Date.now();
  const disliked = activeDislikes(ui.dislikedFeedback, now);
  const ranked = recommendForYou({
    entries,
    suggestions: ui.suggestions,
    sites: settings.sites,
    disliked,
    now,
    seed: Math.floor(now / 86_400_000),
    limit: 4,
  });
  const history = historyFor();
  return { list: history.queue(availableSuggestions(ranked, entries, disliked)), own: ranked.pickBackUp || [], position: history.position(), last: history.latest() };
}

/** Draws one sheet. Only the top sheet exposes links, buttons and the recommendation copy to assistive technology. */
function featureHTML(item, depth) {
  const id = esc(item.id);
  const title = esc(item.title);
  const link = `href="${esc(safeHref(item.url))}" data-act="open" data-id="${id}"`;
  const genres = Array.isArray(item.genres) ? item.genres.join(', ') : String(item.genres || '');
  const cover = coverHTML(item);
  const heading = depth ? title : `<a class="feature-title" ${link}>${title}</a>`;
  return `<article class="feature surface" data-depth="${depth}" data-id="${id}" ${depth ? 'inert aria-hidden="true"' : 'data-swipe="rec"'}>
      <div class="feature-art" aria-hidden="true">${coverHTML(item, 'art', '', { eager: true })}</div>
      <div class="feature-copy">
        <div class="feature-row">
          ${depth ? `<div class="feature-cover">${cover}</div>` : `<a class="feature-cover" aria-label="Open ${title}" ${link}>${cover}</a>`}
          <div><p class="muted">${esc(genres || item.site || '')}</p><h2 class="title">${heading}</h2>
            ${item.author || (genres && item.site) ? `<p class="muted">${[item.author, genres && item.site].filter(Boolean).map(esc).join(', ')}</p>` : ''}
            ${item.why ? `<p class="why">${esc(item.why)}</p>` : ''}
          </div>
        </div>
        ${depth ? '<span class="feature-forum-space"></span>' : `<button type="button" class="part" data-act="forum" data-id="${id}">${icon('open', true)}Search on Reddit</button>`}
      </div>
      ${depth ? '' : decisionStamps()}
    </article>`;
}

/** Shows the deck's visible queue position, with the full phrase available to screen readers. */
function guideHTML({ list, position }) {
  if (!list.length) return '';
  return `<p>Swipe left to skip, right to add.</p><p class="swipe-count">${position} of ${position + list.length - 1}</p>`;
}

/** Renders up to three sheets or the empty state in the same deck footprint. */
function cardsHTML({ list, last }) {
  if (list.length) return list.slice(0, 3).map(featureHTML).join('');
  return `<div class="surface swipe-empty"><h2>You’re all caught up</h2><p>${last ? 'Undo to bring back your last suggestion.' : 'Nothing to suggest right now.'}</p></div>`;
}

/** Keeps the current featured slot and action rail together. The rail survives each card swap. */
function deckHTML(view) {
  return `<section id="forYouSuggestions" class="swipe-section" aria-label="Suggested series" data-empty="${!view.list.length}">
    <div class="swipe-guide">${guideHTML(view)}</div>
    <div class="swipe-area"><div class="swipe-deck">${cardsHTML(view)}</div></div>
    <div class="swipe-rail" role="group" aria-label="Suggestion actions">
      <button type="button" class="part" data-swipe-action="skip" aria-label="Skip, not interested" aria-keyshortcuts="ArrowLeft" aria-disabled="${!view.list.length}"><span aria-hidden="true">←</span> Skip</button>
      <button type="button" class="part" data-act="recUndo" data-swipe-action="undo" aria-label="Undo last decision" aria-keyshortcuts="Z" aria-disabled="${!view.last}"><span aria-hidden="true">↶</span> Undo</button>
      <button type="button" class="solid" data-swipe-action="add" aria-label="Add to library" aria-keyshortcuts="ArrowRight" aria-disabled="${!view.list.length}"><span aria-hidden="true">+</span> Add</button>
    </div>
  </section>`;
}

/** Preserves the existing New series and Pick back up lists below the featured deck. */
function feedHTML({ list, own }) {
  const rest = list.slice(1, 20);
  return (rest.length ? `<h2 class="group veil">New series for you</h2><div class="list">${rest.map((item) => recHTML(item, false)).join('')}</div>` : '')
    + (own.length ? `<h2 class="group veil">Pick back up</h2><div class="list">${own.map((item) => recHTML(item, true)).join('')}</div>` : '');
}

/** Draws For You: source switch, AI key prompt if missing, featured pick, pick back up and newly launched. */
export function forYouHTML() {
  const { settings } = state();
  const top = headHTML('For You')
    + (ui.liveMode && !ui.askAI ? '' : `<div class="switch surface" role="group" aria-label="Where suggestions come from">${[['formula', 'Library match'], ['ai', 'AI picks']].map(([k, l]) => `<button type="button" class="row" data-act="recMode" data-key="${k}" aria-pressed="${ui.rec === k}">${l}</button>`).join('')}</div>`);
  /** A message with one button, in place of the picks. */
  const notice = (text, act, label) => {
    clearSkelState();
    return top + `<div class="surface empty"><p>${esc(text)}</p>${act ? `<button type="button" class="solid" data-act="${act}">${label}</button>` : ''}</div>`;
  };
  if (ui.rec === 'ai') {
    if (!settings.aiKey) return notice('Add your own AI key in Settings to use AI picks.', 'openKey', 'Add AI key');
    if (ui.askAI) {
      if (!providerFor(settings.aiKey, ui.aiProvider)) return notice('Say which company your key is from, in Settings.', 'openKey', 'Choose company');
      if (ui.aiError) return notice(ui.aiError, 'aiAsk', 'Try again');
      if (ui.aiAsking) {
        if (skelLoadingKey !== 'ai') {
          clearTimeout(skelTimer);
          skelTimer = 0;
          skelLoadingKey = 'ai';
          skelShown = false;
        }
        return top + `<div id="forYouSkel" aria-busy="true">${skelShown ? forYouSkeletonBlock('ai') : ''}</div>`;
      }
      if (!ui.aiPicks) return notice(`AI picks sends your series titles and genres to ${PROVIDERS[providerFor(settings.aiKey, ui.aiProvider)].name}. Private series are never sent.`, 'aiAsk', 'Get AI picks');
    }
  }
  const view = suggestionsView();
  const loadingSuggestions = Boolean(ui.suggestionsLoading && !view.list.length && !view.last);
  if (loadingSuggestions) {
    if (skelLoadingKey !== 'suggestions') {
      clearTimeout(skelTimer);
      skelTimer = 0;
      skelLoadingKey = 'suggestions';
      skelShown = false;
    }
  } else {
    clearSkelState();
  }
  const featured = loadingSuggestions
    ? `<div id="forYouSkel" aria-busy="true">${skelShown ? forYouSkeletonBlock('suggestions') : ''}</div>`
    : deckHTML(view);
  return top + featured + `<div id="forYouFeed">${feedHTML(view)}</div>`;
}

/** Saves an Add through the library store and keeps the created entry's Undo callback. */
async function saveAdded(store, s) {
  return trySave(() => store.add({
    title: s.title,
    aliases: s.aliases || [],
    author: s.author || '',
    genres: Array.isArray(s.genres) ? s.genres : [],
    status: s.status || 'reading',
    season: null,
    url: s.url,
    site: s.site,
    cover: savedCover(s.cover),
    newCover: '',
    chapter: 0,
    sources: [],
    known: [],
    check: '',
  }, { retainUndo: true }), null, { redraw: false });
}

/** Dismisses this item and keeps its exact feedback, rolling back if local storage fails. */
async function saveSkipped(store, item) {
  const feedback = {
    id: item.id,
    genres: Array.isArray(item.genres) ? [...item.genres] : [],
    author: item.author || '',
    site: item.site || '',
    at: Date.now(),
  };
  const list = ui.dislikedFeedback;
  list.push(feedback);
  return trySave(async () => {
    await ui.saveTaste?.();
    return feedback;
  }, () => {
    if (getStore() !== store) return;
    const index = list.indexOf(feedback);
    if (index >= 0) list.splice(index, 1);
  }, { redraw: false });
}

/** Removes just the recorded feedback and restores it at its former position if saving fails. */
async function restoreSkipped({ store, feedback }) {
  const list = ui.dislikedFeedback;
  const index = list.indexOf(feedback);
  if (index >= 0) list.splice(index, 1);
  return trySave(async () => {
    await ui.saveTaste?.();
    return true;
  }, () => {
    if (getStore() !== store) return;
    if (index >= 0) list.splice(index, 0, feedback);
  }, { redraw: false });
}

/** Updates the mounted deck and lists in place so the rail keeps keyboard focus. */
function refreshSuggestions() {
  if (ui.screen !== 'foryou') { render(); return null; }
  const root = $('#forYouSuggestions');
  const feed = $('#forYouFeed');
  if (!root || !feed || !controller) { render(); return null; }
  const view = suggestionsView();
  const focusInFeed = feed.contains(root.ownerDocument.activeElement);
  root.querySelector('.swipe-guide').innerHTML = guideHTML(view);
  root.querySelector('.swipe-deck').innerHTML = cardsHTML(view);
  feed.innerHTML = feedHTML(view);
  controller.refresh();
  if (focusInFeed) $('#screen h1')?.focus({ preventScroll: true });
  return view;
}

/** Includes the next active card and its queue position in the app's polite announcement. */
function announceDecision(message, view) {
  if (!view) { announce(message); return; }
  const next = view.list[0];
  announce(next
    ? `${message} ${next.title}, ${view.position} of ${view.position + view.list.length - 1}.`
    : `${message} No more suggestions.`);
}

/** Uses the same saved Add or Skip for the deck, the secondary list and Pick back up. */
async function recordDecision(id, direction, { own = false, exit = null, anyway = false } = {}) {
  const store = getStore();
  if (!store || pendingStore === store || (!exit && controller?.busy())) return false;
  const item = own ? byId(id) : ui.suggestions.find((s) => s.id === id);
  if (!item || ui.dismissedRec.has(id)) return false;
  if (direction > 0 && !eligibleSuggestions({ entries: state().entries, suggestions: [item] }).length) return false;
  if (direction > 0 && !own && !anyway) {
    const found = duplicateOf(item);
    if (found) {
      duplicatePanel(found, () => recordDecision(id, direction, { own, anyway: true }));
      return false;
    }
  }
  const mode = ui.rec;
  pendingStore = store;
  try {
    const added = direction > 0 ? await saveAdded(store, item) : null;
    const addedId = added?.id;
    const feedback = direction < 0 ? await saveSkipped(store, item) : null;
    if (getStore() !== store || (!addedId && !feedback)) return false;
    const key = 'rec-' + (addedId || id);
    const record = { id, title: item.title, store, mode, exit, direction, addedId, undoAdd: added?.undoAdd, feedback, key, used: false };
    if (exit) {
      const history = historyFor(mode);
      histories.forEach((source) => source.forget());
      history.remember(record);
    }
    const view = refreshSuggestions();
    snack({
      key,
      text: `${addedId ? 'Added' : 'Fewer like'} ${short(item.title)}`,
      seconds: (addedId && state().undo?.seconds) || UNDO_SECONDS,
      buttons: [{ label: 'Undo', fn: () => undoFromSnack(record) }],
    });
    if (exit) announceDecision(`${addedId ? 'Added' : 'Skipped'} ${item.title}.`, view);
    return true;
  } finally {
    if (pendingStore === store) pendingStore = null;
  }
}

/** Reverses only this save or feedback item. Failed saves leave both Undo controls available for retry. */
async function restoreDecision(record) {
  const { store, addedId, undoAdd, mode, key, title, exit } = record;
  if (record.used || getStore() !== store || pendingStore === store) return false;
  pendingStore = store;
  try {
    if (addedId) {
      if (!await trySave(undoAdd, null, { redraw: false }) || getStore() !== store) return false;
      dropChapterSnacks(addedId);
    } else if (!await restoreSkipped(record) || getStore() !== store) return false;
    record.used = true;
    if (exit) historyFor(mode).restore(record);
    dropSnack(key, true);
    const view = refreshSuggestions();
    if (exit && mode === ui.rec) announceDecision(`Restored ${title}.`, view);
    return true;
  } finally {
    if (pendingStore === store) pendingStore = null;
  }
}

/** Older snackbar actions remain individually reversible while only the last deck action animates back in. */
function undoFromSnack(record) {
  if (getStore() !== record.store || controller?.busy()) return;
  if (controller && record.mode === ui.rec && historyFor().latest() === record) return controller.rewind(record);
  return restoreDecision(record);
}

/** Maps the deck's crossing and confirmation cues onto the selected app vibration strength. */
function swipeHaptic(cue) {
  const preference = state().settings.vibration;
  if (preference === 'off') return;
  buzz(cue === 'light' ? (preference === 'strong' ? 'medium' : 'light') : preference);
}

/** Binds the featured slot when mounted and gives the async loading state its usual delay. */
function mountForYou() {
  controller?.destroy();
  controller = null;
  scheduleForYouSkeleton();
  const root = $('#forYouSuggestions');
  if (!root?.ownerDocument?.defaultView) return;
  controller = wireSwipe(root, {
    feed: $('#forYouFeed'),
    blocked: () => ui.searching || Boolean($('dialog[open]')) || pendingStore === getStore(),
    canUndo: () => historyFor().latest(),
    commit: (id, direction, exit) => recordDecision(id, direction, { exit }),
    undo: restoreDecision,
    haptic: swipeHaptic,
  });
}

/** Registers For You screen and actions. */
export function registerForYou() {
  registerScreens({ foryou: forYouHTML });
  onRenderScreen((screen) => { if (screen === 'foryou') mountForYou(); });
  onLeaveScreen((prev) => {
    if (prev !== 'foryou') return;
    controller?.destroy();
    controller = null;
    clearSkelState();
  });
  registerActions({
    recMode(d) {
      ui.rec = d.key;
      render();
      $(`[data-act="recMode"][data-key="${CSS.escape(d.key)}"]`)?.focus({ preventScroll: true });
    },
    openKey() {
      ui.settingsReturn = null;
      const key = state().settings.aiKey;
      ui.nextFocus = key && !providerFor(key, ui.aiProvider) ? '[data-act="aiProvider"]' : '#f-aikey';
      go('suggestions');
    },
    aiAsk() { ui.askAI?.(); },
    async resume(d) {
      const s = byId(d.id);
      if (s) await openSeries(s);
    },
    addRec(d, el) { pop(el); return recordDecision(d.id, 1); },
    dislike(d) { return recordDecision(d.id, -1, { own: Boolean(d.own) }); },
    recUndo() {
      const record = historyFor().latest();
      if (record) return controller ? controller.rewind(record) : restoreDecision(record);
    },
    async forum(d) {
      const item = ui.suggestions.find((x) => x.id === d.id) || byId(d.id);
      if (!item) return;
      const res = await openExternal(`https://www.reddit.com/search/?q=${encodeURIComponent(`${item.title} manhwa`)}`);
      if (res?.opened === false) snack({ key: 'open', text: res.reason || 'Could not open link', seconds: 4 });
      else opening('Reddit');
    },
  });
}
