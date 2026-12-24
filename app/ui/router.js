// Shared screen registry, action dispatcher, store connector and navigation state.
// Screens read store.get() through this module and hold no series data of their own.

import { UNDO_MS } from '../core/undo.js';
import { activeDislikes } from '../core/recommend.js';
import { $, calm, esc } from './dom.js';
import { applyLook, renderBar } from './bar.js';
import { refreshCard, tickChapter } from './card.js';
import { closeMenu } from './menu.js';
import { UNDO_SECONDS, dropSnack, snack } from './notice.js';
import { closeAll, getHistoryState, setHistoryState } from './panel.js';
import { setPrivateScreenProtected } from '../platform/secure.js';

const SCREENS = {};
const SOLO = new Set();
const SETTINGS_SCREENS = new Set([
  'account', 'appearance', 'barvibration', 'notifications', 'sites',
  'suggestions', 'coverstorage', 'stats', 'trash', 'backup', 'privacy',
  'background',
]);
const SETTINGS_FIELDS = {
  appearance: ['theme', 'background', 'icon'],
  barvibration: ['bar', 'vibration'],
  notifications: ['quiet'],
  sites: ['sites'],
  suggestions: ['aiKey'],
  coverstorage: ['coverLimit'],
  icons: ['icon'],
  backup: [],
  privacy: [],
};
const actions = {};
const places = {};
const screenTrail = [];

export const SCREEN_TRANSITION_MS = 180;

let store = null;
let firstBase = 0;
let onScreenLeave = [];
let onScreenRender = [];
let restoreSettingsFn = null;
let isNavigatingForward = false;
let renderedScreen = '';
let localSaveDepth = 0;
let activeScreenAnim = null;

/** Runs an interruptible Settings detail slide/fade using the screen's motion tokens when available. */
function animateScreen(host, dir) {
  activeScreenAnim?.cancel?.();
  activeScreenAnim = null;
  if (!host || !dir || calm() || typeof host.animate !== 'function') return;
  const keyframes = dir === 'forward'
    ? [{ opacity: 0, transform: 'translate3d(20px, 0, 0)' }, { opacity: 1, transform: 'translate3d(0, 0, 0)' }]
    : dir === 'restore'
      ? [{ opacity: 0.72 }, { opacity: 1 }]
      : [{ opacity: 0, transform: 'translate3d(-20px, 0, 0)' }, { opacity: 1, transform: 'translate3d(0, 0, 0)' }];
  const style = globalThis.getComputedStyle?.(host);
  const time = style?.getPropertyValue('--dur-normal').trim().match(/^(\d*\.?\d+)(ms|s)$/);
  const duration = time ? Number(time[1]) * (time[2] === 's' ? 1000 : 1) : SCREEN_TRANSITION_MS;
  const easing = style?.getPropertyValue('--ease-out').trim() || 'cubic-bezier(.23, 1, .32, 1)';
  activeScreenAnim = host.animate(keyframes, { duration, easing });
}

export const ui = {
  screen: 'library',
  query: '',
  chip: '',
  searching: false,
  filter: 'all',
  select: null,
  sort: 'title',
  rec: 'formula',
  loading: false,
  draft: null,
  base: null,
  before: '',
  pressed: null,
  scroll: 0,
  trialBg: '',
  laterAt: null,
  name: 'Mira',
  username: 'mira.reads',
  accountEmail: '',
  liveMode: false,
  synced: false,
  privatePin: null,
  photoApi: null,
  solidSurface: false,
  saveSolidSurface: null,
  onSignOut: null,
  onDeleteAccount: null,
  adult: false,
  backupPrivate: false,
  askNotifications: null,
  noted: false,
  dislikedFeedback: [],
  /** Reads active exclusions from their feedback records so they expire on time. */
  get dismissedRec() { return new Set(activeDislikes(this.dislikedFeedback, Date.now()).map(({ id }) => id)); },
  suggestions: [],
  availableUpdate: null,
  appVersion: 1,
  releaseFeedUrl: '',
  saveLaterAt: null,
  stalled: null,
  stalledAll: false,
  trackStalled: null,
  saveStalled: null,
  checkRelease: null,
  profileApi: null,
  saveFirstRun: null,
  saveCustomPicture: null,
  syncBackground: null,
  browserChecker: null,
  onReadPrompt: null,
  autofillLink: null,
  saveTaste: null,
  refresh: null,
  photo: '',
  saveProfileLocal: null,
  profileSettings: null,
  aiProvider: '',
  saveAIProvider: null,
  askAI: null,
  testAI: null,
  aiPicks: null,
  aiAsking: false,
  aiError: '',
  genres: {},
  suggestionsLoading: false,
  settingsReturn: null,
  enteringSettingsSubscreen: false,
  nextFocus: '',
  siteDraft: '',
  aiKeyDraft: null,
  notifyPermission: '',
};

/** Attaches the data store implementation and initializes firstBase. */
export function setStore(nextStore) {
  if (store !== nextStore) {
    renderedScreen = '';
    ui.settingsReturn = null;
    ui.enteringSettingsSubscreen = false;
    ui.nextFocus = '';
    ui.siteDraft = '';
    ui.aiKeyDraft = null;
    ui.profileSettings = null;
    ui.saveProfileLocal = null;
    if (!nextStore) ui.notifyPermission = '';
  }
  store = nextStore;
}

/** Returns the active store instance. */
export function getStore() {
  return store;
}

/** Returns the current store snapshot safely. */
export function state() {
  return store ? store.get() : {
    entries: [],
    trash: [],
    privateEntries: [],
    settings: {
      theme: 'system',
      background: 'blank',
      bar: 'floating',
      vibration: 'normal',
      coverLimit: 100 * 1024 * 1024,
      quiet: { on: false, start: 23 * 60, end: 7 * 60 },
      icon: 'round',
      blurredSearch: null,
      sites: [],
      aiKey: '',
    },
    sync: { online: true, waiting: 0, error: null, conflicts: [], readOnly: false },
    undo: { seconds: 0, action: null },
  };
}

/** Reads settings and the pending sync count without materializing library entries when supported. */
export function preferenceState() {
  if (store?.getPreferences) return store.getPreferences();
  const { settings, sync } = state();
  return { settings, waiting: sync?.waiting ?? 0 };
}

/** Allows store notifications to leave preference controls mounted when their displayed values agree. */
export function settingsNeedRefresh(previous, next) {
  if (!previous) return true;
  if (ui.screen === 'trash') {
    return previous.trash.length !== next.trash.length || next.trash.some((entry, index) => {
      const before = previous.trash[index];
      return ['id', 'trashedAt', 'title', 'chapter', 'cover'].some((key) => entry[key] !== before[key]);
    });
  }
  if (ui.screen === 'coverstorage') {
    if (previous.entries.length !== next.entries.length || next.entries.some((entry, index) => (
      Boolean(entry.newCover) !== Boolean(previous.entries[index].newCover)
    ))) return true;
  }
  const fields = SETTINGS_FIELDS[ui.screen];
  if (!fields) return true;
  return fields.some((key) => {
    const before = previous.settings[key];
    const after = next.settings[key];
    return before !== after && JSON.stringify(before) !== JSON.stringify(after);
  });
}

/** Registers screen renderers and marks any solo (bar-less) screens. */
export function registerScreens(map, soloNames = []) {
  Object.assign(SCREENS, map);
  soloNames.forEach((n) => SOLO.add(n));
}

/** Registers action handlers keyed by data-act. */
export function registerActions(map) {
  Object.assign(actions, map);
}

/** Registers a callback invoked when navigating away from a screen. */
export function onLeaveScreen(fn) {
  onScreenLeave.push(fn);
}

/** Registers a callback invoked right after a screen renders into #screen. */
export function onRenderScreen(fn) {
  onScreenRender.push(fn);
}

/** Registers the Settings sheet restoration callback used when stepping back to its origin screen. */
export function onRestoreSettings(fn) {
  restoreSettingsFn = fn;
}

/** Dispatches a registered action if present. */
export function dispatchAction(act, dataset, el) {
  if (act === 'tab' || act === 'searchOpen') ui.settingsReturn = null;
  return actions[act]?.(dataset, el);
}

/** Looks up a series in unlocked entries, private entries or suggestions by ID. */
export function findSeries(id) {
  const s = state();
  return s.entries.find((e) => e.id === id)
    || s.privateEntries.find((e) => e.id === id)
    || ui.suggestions.find((e) => e.id === id)
    || null;
}

/** Looks up a series in the main unlocked library entries by ID. */
export function byId(id) {
  // The store lists private series only while Private is open, so locked ones are never found.
  return state().entries.find((e) => e.id === id) || state().privateEntries?.find((e) => e.id === id) || null;
}

/** Runs a store mutation safely, alerting the user cleanly if saving fails (N05). */
export async function trySave(fn, onFail, { redraw = true } = {}) {
  localSaveDepth += 1;
  try {
    return await fn();
  } catch (err) {
    if (redraw) render();
    snack({ key: 'save-err', text: 'Could not save', sub: err?.message ? String(err.message).slice(0, 80) : 'Your changes were not kept.', seconds: 5 });
    onFail?.(err);
    return null;
  } finally {
    localSaveDepth -= 1;
  }
}

/** True while a UI-initiated store mutation is running so subscribe avoids redundant full re-renders. */
export function isLocalSaving() {
  return localSaveDepth > 0;
}

/** Shows the Undo snackbar reflecting store.get().undo, or drops it when empty. */
export function syncUndoSnack(customLabel) {
  const s = state();
  if (!s.undo || !s.undo.seconds || !s.undo.action) {
    dropSnack('plus', true);
    return;
  }
  const act = s.undo.action;
  const targetId = act.entryId;
  const entry = targetId ? byId(targetId) : null;
  const subParts = [];
  if (entry && !entry.private) subParts.push(entry.title.length > 36 ? `${entry.title.slice(0, 34).trim()}…` : entry.title);
  if (!s.sync.online) subParts.push('Sent when you are online.');
  snack({
    key: 'plus',
    text: customLabel || (entry ? `Read through ch. ${entry.chapter}` : 'Saved'),
    sub: subParts.join('. '),
    seconds: s.undo.seconds || UNDO_SECONDS || Math.ceil(UNDO_MS / 1000),
    buttons: [{
      label: 'Undo +1',
      fn: async () => {
        const res = await trySave(() => store.undo());
        if (res === null) { dropSnack('plus', true); return; }
        syncUndoSnack();
        if (ui.searching) {
          actions.searchRefresh?.();
        } else if (ui.screen === 'library' && targetId && byId(targetId)) {
          refreshCard(byId(targetId));
          tickChapter(targetId);
        } else {
          render();
        }
      },
    }],
  });
}

/** Draws the current screen and updates the navigation dock. */
export function render(targetScroll = 0) {
  closeMenu();
  const host = $('#screen');
  if (!host) return;
  const sameScreen = renderedScreen === ui.screen;
  let focusInfo = null;
  if (sameScreen && typeof document !== 'undefined' && host.contains?.(document.activeElement)) {
    const active = document.activeElement;
    const sel = active.id
      ? `#${CSS.escape(active.id)}`
      : (active.dataset?.act
        ? `[data-act="${CSS.escape(active.dataset.act)}"]${active.dataset.key ? `[data-key="${CSS.escape(active.dataset.key)}"]` : ''}${active.dataset.id ? `[data-id="${CSS.escape(active.dataset.id)}"]` : ''}`
        : '');
    if (sel) {
      focusInfo = {
        sel,
        start: typeof active.selectionStart === 'number' ? active.selectionStart : null,
        end: typeof active.selectionEnd === 'number' ? active.selectionEnd : null,
        dir: active.selectionDirection || 'none',
      };
    }
  }
  const draw = SCREENS[ui.screen] || SCREENS.library;
  renderedScreen = ui.screen;
  host.classList.toggle('settings-screen', SETTINGS_SCREENS.has(ui.screen));
  host.innerHTML = draw ? draw() : '';
  if (focusInfo) {
    const target = $(focusInfo.sel, host);
    if (target) {
      target.focus?.({ preventScroll: true });
      if (focusInfo.start !== null && typeof target.setSelectionRange === 'function') {
        try { target.setSelectionRange(focusInfo.start, focusInfo.end, focusInfo.dir); } catch { /* ignore */ }
      }
    }
  }
  onScreenRender.forEach((fn) => fn(ui.screen, targetScroll));
  renderBar(ui.screen, SOLO.has(ui.screen));
  applyLook(preferenceState().settings, ui.trialBg, ui.solidSurface);
}

/** Shows a screen without adding a history entry (used by Back), restoring its scroll offset. */
export function showScreen(screen) {
  const prev = ui.screen;
  places[prev] = scrollY;
  if (prev === 'background' && screen !== 'background') ui.trialBg = '';
  onScreenLeave.forEach((fn) => fn(prev, screen));
  if (prev === 'private' && screen !== 'private') {
    try { store?.lockPrivate?.(); } catch { /* ignore */ }
  }
  ui.screen = SCREENS[screen] ? screen : 'library';
  const restoringSettings = !isNavigatingForward && ui.settingsReturn && ui.settingsReturn.origin === ui.screen && SETTINGS_SCREENS.has(prev);
  const targetScroll = isNavigatingForward ? 0 : (places[ui.screen] || 0);
  render(targetScroll);
  if (prev !== ui.screen && (SETTINGS_SCREENS.has(ui.screen) || SETTINGS_SCREENS.has(prev))) {
    const dir = isNavigatingForward ? 'forward' : (restoringSettings ? 'restore' : 'back');
    animateScreen($('#screen'), dir);
  } else {
    animateScreen($('#screen'), '');
  }
  if (prev === 'private' && ui.screen !== 'private') {
    Promise.resolve(setPrivateScreenProtected(false)).catch(() => {});
  }
  scrollTo(0, targetScroll);
  const nextSel = ui.nextFocus;
  ui.nextFocus = '';
  const focusEl = nextSel ? $(nextSel, $('#screen')) : null;
  (focusEl || $('#screen h1'))?.focus({ preventScroll: true });
  if (restoringSettings) {
    const ret = ui.settingsReturn;
    ui.settingsReturn = null;
    restoreSettingsFn?.(ret);
  }
}

/** Navigates to a screen from its top, closing panels and search first. */
export function go(screen) {
  if (!SETTINGS_SCREENS.has(screen)) ui.settingsReturn = null;
  const closeOpts = ui.enteringSettingsSubscreen ? { drill: true, focusOnClose: false } : undefined;
  closeAll(() => {
    if (ui.searching) actions.searchClose?.();
    const prev = ui.screen;
    isNavigatingForward = true;
    try {
      showScreen(screen);
    } finally {
      isNavigatingForward = false;
    }
    if (ui.screen !== prev && screenTrail[screenTrail.length - 1] !== prev) {
      screenTrail.push(prev);
    }
    if (globalThis.AppSystemBars) return;
    const { base, hist } = getHistoryState();
    const reuse = hist > 0;
    const q = new URLSearchParams(location.search);
    ['state', 'step', 'tip', 'panel', 'q'].forEach((k) => q.delete(k));
    q.set('screen', ui.screen);
    const nextBase = base + 1;
    setHistoryState(nextBase, 0);
    const histState = { screen: ui.screen, base: nextBase, depth: 0 };
    try {
      history[reuse ? 'replaceState' : 'pushState'](histState, '', '?' + q);
    } catch {
      history[reuse ? 'replaceState' : 'pushState'](histState, '');
    }
  });
}

/** Sets the initial history base on startup and disables browser auto-scroll fighting showScreen. */
export function markFirstBase(val) {
  firstBase = val;
  if (typeof history !== 'undefined' && 'scrollRestoration' in history) {
    history.scrollRestoration = 'manual';
  }
}

/** Steps back cleanly when Back button inside a secondary screen is pressed. */
export function goBackScreen() {
  if (globalThis.AppSystemBars) {
    const prev = screenTrail.pop() || 'library';
    showScreen(prev);
    return;
  }
  const { base } = getHistoryState();
  if (base > firstBase) history.back();
  else go('library');
}

/** Escapes and builds a status error banner for sync errors if present. */
export function syncErrorBanner() {
  const { sync } = state();
  if (!sync.error) return '';
  return `<div class="notice veil" role="alert"><p><span>${esc(sync.error)}</span></p><button type="button" class="part" data-act="syncNow">Retry</button></div>`;
}
