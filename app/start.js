// App entry point: connects durable IndexedDB storage, config (demo vs live), auth/live or demo store, platform, UI and screens.
// Rejects storage failures honestly (N05), shows C1 login in live mode, and never mixes demo data into live mode.

import { freshLock } from './core/lockout.js';
import { activeDislikes } from './core/recommend.js';
import defaultConfig from './config.js';
import { createStore } from './data/store.js';
import { createBrowserChecker } from './data/browser-checker.js';
import { createStorage } from './platform/storage.js';
import * as notify from './platform/notify.js';
import { isAndroid } from './platform/android.js';
import { canCheckInBrowser } from './platform/browser.js';
import { buzz as buzzTap } from './platform/haptics.js';
import { $, calm } from './ui/dom.js';
import { applyLook, applyWidth, fitTabs, melt, renderBar } from './ui/bar.js';
import { wireLens } from './ui/glass.js';
import { wireScrollState } from './ui/scroll-state.js';
import { wireScrub } from './ui/scrub.js';
import { wireTapFeedback } from './ui/tap-feedback.js';
import { usage, wireUsage } from './data/usage.js';
import { flags } from './core/flags.js';
import { createUsageShare, wireUsageShare } from './data/usage-share.js';
import { askUsageConsent, registerUsageShareActions } from './screens/usage-share-ui.js';
import { providerFor } from './core/ai.js';
import { aiPicks, modelFor } from './data/aipicks.js';
import { libraryGenres, newSeries } from './data/discover.js';
import { canAskAI, sendAI } from './platform/ai.js';
import { lookUp } from './data/lookup.js';
import { createPrivatePin } from './data/privatepin.js';
import { syncPhoto } from './data/photosync.js';
import { openProfileSettings } from './data/profile-settings.js';
import { DELETED_NOTICE, wipeLocalAccount } from './data/delete-account.js';
import { isDemoLock } from './platform/lock.js';
import { keepAll } from './platform/covers.js';
import { canReadPages, readPageText } from './platform/pages.js';
import { coverFailed, rememberCustomPicture, wireCoverErrors, wireKeptCovers } from './ui/covers.js';
import { updateKb, wireKeyboard } from './ui/keyboard.js';
import { closeMenu, getMenuOwner } from './ui/menu.js';
import { clearAllSnacks, dropChapterSnacks, isNoticeScroll, snack } from './ui/notice.js';
import { closeAll, closePanel, getHistoryState, onPop, panelBy, setPanelHooks, settle, topPanel } from './ui/panel.js';
import {
  byId,
  dispatchAction,
  getStore,
  go,
  goBackScreen,
  isLocalSaving,
  preferenceState,
  settingsNeedRefresh,
  markFirstBase,
  onRenderScreen,
  registerActions,
  render,
  setStore,
  showScreen,
  state,
  ui,
} from './ui/router.js';
import { openSeries, patchLibrary, registerLibrary, setRead } from './screens/library.js';
import { leaveSelect, registerSelect } from './screens/library-select.js';
import { checkForAppUpdate, fetchGitHubRelease, registerUpdates, updatesPanel } from './screens/updates.js';
import { registerForYou } from './screens/foryou.js';
import { registerEdit, isFormDirty, leavePanel } from './screens/edit.js';
import { registerAdd } from './screens/add.js';
import { registerSettings, settingsPanel, confirmSignOut } from './screens/settings.js';
import { registerSearch, showHits, endSearch } from './screens/search.js';
import { registerTrash } from './screens/trash.js';
import { registerPrivate, lockPrivateView, lockRuntime } from './screens/private.js';
import { registerFirstRun, first, resetFirstRun } from './screens/firstrun.js';
import { clearTourData, configureTour, offerTour, registerTour, requestLeave, tourActive } from './ui/tour.js';
import { registerAccount } from './screens/account.js';
import { registerStats } from './screens/stats.js';
import { hideLogin, showLogin } from './screens/login.js';
import { readNotes, trackHighest } from './core/stalled.js';
import { wirePills } from './ui/micro.js';
import { wirePull } from './ui/pull.js';

/** Creates a localStorage adapter whose failures reject directly so store rolls back and alerts the user (N05). */
export function makeWebStorage(area) {
  if (area === undefined) return createStorage();
  return {
    async get(key) {
      if (!area) throw new Error('Storage is unavailable on this device.');
      return area.getItem(key);
    },
    async set(key, text) {
      if (!area) throw new Error('Storage is unavailable on this device.');
      area.setItem(key, text);
    },
    async remove(key) {
      if (!area) throw new Error('Storage is unavailable on this device.');
      area.removeItem(key);
    },
  };
}

/** Handles the Android hardware/gesture Back press, returning true when one step was closed. */
export function handleAndroidBack() {
  if (typeof document !== 'undefined' && document.body?.classList?.contains('auth-active')) return false;
  if (tourActive()) { requestLeave(); return true; }
  if (getMenuOwner()) { closeMenu(true); return true; }
  const p = topPanel();
  if (p && p.stage === 'full' && !p.fullOnly) { settle(p, 'partial'); return true; }
  if (p) { closePanel(p); return true; }
  if (ui.searching) { endSearch(); return true; }
  if (ui.screen === 'firstrun' && first.step > 0) {
    first.step -= 1;
    render();
    $('#screen h1')?.focus({ preventScroll: true });
    return true;
  }
  if (ui.screen === 'library' && leaveSelect()) return true;
  if (ui.screen !== 'library') {
    goBackScreen();
    return true;
  }
  return false;
}

/** Shows a plain error screen when the saved library cannot be opened, without deleting anything, with Try again. */
export function renderLoadError(onRetry) {
  const host = $('#screen');
  renderBar('error', true);
  if (!host) return;
  host.innerHTML = `<div class="first"><section class="surface block" role="alert"><h1 tabindex="-1">Could not open your library</h1><p class="muted">The saved copy on this device could not be read. Nothing was deleted.</p><button type="button" class="solid" id="retryLoad">Try again</button></section></div>`;
  const btn = $('#retryLoad');
  btn?.addEventListener('click', () => onRetry?.());
  $('h1', host)?.focus({ preventScroll: true });
}

let usageShare = null;

/** Registers all screen modules, navigation tabs, and global browser listeners once. */
function initShell(options) {
  registerLibrary();
  registerSelect(registerActions);
  registerUpdates();
  registerForYou();
  registerEdit();
  registerAdd();
  registerSettings();
  registerSearch();
  registerTrash();
  registerPrivate();
  registerFirstRun();
  registerAccount();
  registerStats();
  registerTour();

  registerActions({
    tab(d) {
      if (d.tab === 'updates') updatesPanel();
      else if (d.tab === 'settings') settingsPanel();
      else if (d.tab !== ui.screen) go(d.tab);
      else scrollTo({ top: 0, behavior: calm() ? 'auto' : 'smooth' });
    },
    back() { goBackScreen(); },
  });

  setPanelHooks({
    isSearching: () => ui.searching,
    endSearch,
    showScreen,
    getScreen: () => ui.screen,
    getPressed: () => ui.pressed,
    updateKb,
    checkDirtyClose: (next) => {
      const form = panelBy('edit') || panelBy('add');
      if (form && isFormDirty()) { leavePanel(form, next); return true; }
      return false;
    },
  });

  if (typeof globalThis.window !== 'undefined') {
    globalThis.window.__onAndroidBack = handleAndroidBack;
  }

  if (!options.skipGlobalListeners) {
    matchMedia('(prefers-color-scheme: light)').addEventListener('change', () => applyLook(preferenceState().settings, ui.trialBg, ui.solidSurface));
    addEventListener('resize', applyWidth);
    document.fonts?.ready?.then(() => { fitTabs(); wireLens(); wireScrub({ buzz: () => buzzTap(state().settings.vibration) }); });
    wireScrollState();
    wirePills();
    wireTapFeedback({ getStrength: () => preferenceState().settings.vibration });
    wireUsage({ getScreen: () => ui.screen });
    wireKeyboard();
    const retryCovers = wireCoverErrors(document, () => getStore()?.get().settings.coverLimit);
    /** Gives failed covers another chance on Library and For You pulls, alongside the existing data refresh. */
    const pullRefresh = () => {
      if (ui.screen === 'library' || ui.screen === 'foryou') retryCovers();
      return ui.refresh?.();
    };
    wirePull(document, pullRefresh, (target) => ui.searching || !getStore() || target?.closest('[data-swipe], [data-swipe-row]')
      || document.body.classList.contains('auth-active') || Boolean(document.querySelector('dialog[open]')));
    wireKeptCovers(document, () => getStore()?.get().settings.coverLimit);

    document.addEventListener('click', (e) => {
      const el = e.target.closest('[data-act]');
      if (!el) return;
      if (el.tagName === 'A') e.preventDefault();
      ui.pressed = el;
      dispatchAction(el.dataset.act, el.dataset, el);
    });
    let scrollFrame = 0;
    addEventListener('scroll', () => {
      if (scrollFrame) return;
      scrollFrame = requestAnimationFrame(() => {
        scrollFrame = 0;
        melt();
        // The notice tray scrolls the page itself to keep cards still; only the person's scroll closes the menu.
        if (getMenuOwner() && !isNoticeScroll() && !document.querySelector('dialog.panel[open]')) closeMenu(true);
      });
    }, { passive: true });
    $('.skip')?.addEventListener('click', (e) => { e.preventDefault(); $('#screen')?.focus(); });
    addEventListener('popstate', onPop);
  }
}

let shellReady = false;
let activeUnsubscribe = null;
let activeResumeHandler = null;
let stopSending = null;

const LATER_AT_KEY = 'ui:updateLaterAt:v1';
const STALLED_KEY = 'ui:stalled:v1';
const NOTIFY_PROMPTS_KEY = 'ui:notifyPrompts:v1';
const CUSTOM_BG_KEY = 'ui:customBackground:v1';
const NOTIFY_ASKED_KEY = 'ui:notifyAsked:v1';
const TUTORIAL_KEY = 'ui:tutorialSeen:v1';

/** Reads JSON safely from promise storage, returning fallback on missing or corrupt text. */
async function readJsonKey(storage, key, fallback) {
  try {
    const raw = await storage?.get?.(key);
    return raw ? JSON.parse(raw) : fallback;
  } catch {
    return fallback;
  }
}

/** Boots the application in live mode (auth + read-only real library) or demo mode based on config.js. */
export async function startApp(options = {}) {
  const query = new URLSearchParams(typeof location !== 'undefined' ? location.search : '');

  if (!shellReady) {
    initShell(options);
    shellReady = true;
  }
  applyWidth();

  const cfg = options.config || defaultConfig || { mode: 'demo' };
  const isLive = cfg.mode === 'live' && options.demo !== true;
  const isDemoBuild = !isLive && (options.demo !== undefined ? Boolean(options.demo) : (!options.api && !options.store));
  const demoMod = isDemoBuild ? await import('./ui/demo-preview.js') : null;
  const fetchFn = options.fetch || (typeof globalThis.fetch === 'function' ? globalThis.fetch.bind(globalThis) : null);

  // Only the demo build, with its made-up owner, starts as 18+. Everyone else must say so first (R20).
  ui.adult = isDemoBuild && query.get('adult') !== '0';
  ui.backupPrivate = false;
  ui.liveMode = isLive;
  ui.synced = isLive && cfg.backend === 'convex';
  ui.suggestions = options.suggestions ?? (demoMod ? demoMod.demoSuggestions() : []);
  // Autofill from a pasted link: only where the phone can read other websites.
  ui.autofillLink = options.autofillLink
    || (canReadPages() ? (url, sites) => lookUp(url, sites, readPageText).catch(() => ({ status: 'failed' })) : null);
  const baseStorage = options.storage || createStorage();
  configureTour({ storage: baseStorage });
  const clock = options.clock || (() => Date.now());
  const ids = options.ids || (() => crypto.randomUUID());
  const SOLID_SURFACE_KEY = 'ui:solidSurface:v1';
  const OPEN_IN_KEY = 'ui:openIn:v1';
  // The first screen waits on these reads, so they run together and not one after another.
  const [savedSolid, savedLater, savedBg, savedOpenIn, nativeVer] = await Promise.all([
    query.get('solid') === '1' ? null : (Promise.resolve(baseStorage.get?.(SOLID_SURFACE_KEY)).catch(() => null)),
    Promise.resolve(baseStorage.get?.(LATER_AT_KEY)).catch(() => null),
    readJsonKey(baseStorage, CUSTOM_BG_KEY, null),
    Promise.resolve(baseStorage.get?.(OPEN_IN_KEY)).catch(() => null),
    options.appVersion == null ? import('./platform/version.js').then((m) => m.getAppVersion?.()).catch(() => null) : null,
  ]);
  ui.solidSurface = query.get('solid') === '1' || savedSolid === '1';
  // Anonymous usage sharing exists only in a dev-server build (flags.usageSharing). Otherwise none of this runs.
  if (flags.usageSharing && isLive && !usageShare) {
    const shareFacts = { version: nativeVer?.versionName ?? options.appVersion?.versionName ?? '' };
    usageShare = createUsageShare({ url: cfg.url, context: () => {
      const settings = getStore()?.get().settings || {};
      return {
        appVersion: shareFacts.version, os: /android/i.test(globalThis.navigator?.userAgent || '') ? 'android' : 'web',
        osMajor: Number((/Android (\d+)/.exec(globalThis.navigator?.userAgent || '') || [])[1]) || undefined,
        locale: String(globalThis.navigator?.language || '').slice(0, 2).toLowerCase(), width: globalThis.innerWidth,
        libraryCount: (getStore()?.get().entries || []).filter((e) => !e.private).length,
        flags: { dark: settings.theme === 'dark' || (settings.theme === 'system' && Boolean(globalThis.matchMedia?.('(prefers-color-scheme: dark)').matches)),
          vibration: settings.vibration !== 'off', checker: Boolean(ui.browserChecker) },
      };
    } });
    registerUsageShareActions(usageShare);
    if (!options.skipGlobalListeners) wireUsageShare({ share: usageShare, onRender: onRenderScreen, getScreen: () => ui.screen });
  }
  ui.saveSolidSurface = async (val) => {
    ui.solidSurface = Boolean(val);
    await baseStorage.set?.(SOLID_SURFACE_KEY, ui.solidSurface ? '1' : '0');
    applyLook(preferenceState().settings, ui.trialBg, ui.solidSurface);
  };

  // Where a tapped series opens: the in-app reader (default) or the phone browser.
  ui.openIn = savedOpenIn === 'browser' ? 'browser' : 'app';
  ui.saveOpenIn = async (val) => {
    const next = val === 'browser' ? 'browser' : 'app';
    await baseStorage.set?.(OPEN_IN_KEY, next);
    ui.openIn = next;
  };
  ui.readerStorage = baseStorage; // last page per series, read by screens/reader.js

  ui.laterAt = savedLater != null && Number.isFinite(Number(savedLater)) ? Number(savedLater) : null;
  ui.saveLaterAt = async (ts) => {
    await baseStorage.set?.(LATER_AT_KEY, String(ts));
  };

  if (savedBg?.id && savedBg?.dataUrl) rememberCustomPicture(savedBg.id, savedBg.dataUrl);
  ui.saveCustomPicture = async (id, dataUrl) => {
    await baseStorage.set?.(CUSTOM_BG_KEY, JSON.stringify({ id, dataUrl }));
  };
  /** Asks Android for notification permission once; without it no Yes/No prompt or summary is ever shown. */
  ui.askNotifications = async () => {
    if (!isAndroid()) return;
    try {
      if (await baseStorage.get?.(NOTIFY_ASKED_KEY)) return;
      await baseStorage.set?.(NOTIFY_ASKED_KEY, '1');
      await notify.requestNotifyPermission();
    } catch { /* the app works without notifications */ }
  };

  ui.appVersion = Number.isInteger(options.appVersion)
    ? options.appVersion
    : (Number.isInteger(nativeVer?.versionCode) ? nativeVer.versionCode : 1);
  // The person sees the version name (like 0.1.16); the build number is only for update comparison.
  ui.appVersionName = typeof options.appVersionName === 'string' && options.appVersionName
    ? options.appVersionName
    : (typeof nativeVer?.versionName === 'string' ? nativeVer.versionName.trim() : '');
  ui.releaseFeedUrl = options.releaseFeedUrl || cfg.releaseFeedUrl || '';
  ui.checkRelease = options.checkRelease || (ui.releaseFeedUrl && fetchFn
    ? () => fetchGitHubRelease({ url: ui.releaseFeedUrl, fetchFn })
    : null);
  ui.availableUpdate = null;

  /** Fills For You with new series. The last answer is shown at once and renewed after 12 hours. */
  async function findNewSeries(store, account, now = false) {
    if (!canReadPages()) return;
    const key = `ui:newSeries:v3:${account}`;
    try {
      const saved = await readJsonKey(baseStorage, key, null);
      const show = (data) => {
        ui.suggestions = data.suggestions;
        ui.genres = data.genres;
        if (ui.screen === 'foryou') render();
      };
      if (saved?.suggestions?.length) show(saved);
      if (!now && saved && clock() - saved.at < 12 * 3_600_000) return;
      ui.suggestionsLoading = !saved;
      if (ui.screen === 'foryou') render();
      const entries = store.get().entries;
      const genres = await libraryGenres(entries, readPageText);
      const suggestions = await newSeries(entries, readPageText, clock());
      ui.suggestionsLoading = false;
      if (!suggestions.length) { if (ui.screen === 'foryou') render(); return; }
      const data = { at: clock(), genres, suggestions };
      show(data);
      await baseStorage.set?.(key, JSON.stringify(data));
    } catch {
      ui.suggestionsLoading = false;
    }
  }

  /** Pushes only public non-trashed library entries and quiet hours to the native background check scheduler. */
  function syncBackgroundFor(store, account, snap = store?.get()) {
    if (!store || typeof notify.updateBackgroundCheck !== 'function') return;
    const publicEntries = (snap.entries || []).filter((e) => !e.private && e.trashedAt == null).map((e) => ({
      id: e.id,
      title: e.title,
      chapter: e.chapter,
      status: e.status,
      url: e.url,
      site: e.site,
      sources: e.sources,
      known: e.known,
      newCount: e.newCount,
      highest: e.highest,
    }));
    ui.trackStalled?.(snap.entries || []);
    notify.updateBackgroundCheck({
      account,
      entries: publicEntries,
      quiet: snap.settings?.quiet,
      intervalHours: 3,
      enabled: true,
    }).catch?.(() => {});
  }

  /** Opens the series a notification's Open button asked for. Only public series in the unlocked library qualify. */
  async function openFromNotification() {
    const id = await notify.takeOpenRequest?.();
    const entry = id ? byId(id) : null;
    if (entry && !entry.private && entry.trashedAt == null) await openSeries(entry);
  }

  /** Consumes any pending Yes/No notification answers for the current account and applies chapter reads. */
  async function drainNotificationAnswers(store, account) {
    if (!store || typeof notify.takeNotificationAnswers !== 'function') return;
    let answers = [];
    try { answers = (await notify.takeNotificationAnswers({ account })) || []; } catch { return; }
    if (!answers.length) return;
    const prompts = await readJsonKey(baseStorage, NOTIFY_PROMPTS_KEY, {});
    let changed = false;
    for (const item of answers) {
      const rec = item?.id ? prompts[item.id] : null;
      if (!rec || rec.account !== account) continue;
      delete prompts[item.id];
      changed = true;
      dropChapterSnacks(rec.entryId);
      if (item.answer === 'yes') {
        const entry = byId(rec.entryId);
        if (entry && entry.chapter < rec.chapter) {
          await setRead(rec.entryId, rec.chapter);
        }
      }
    }
    if (changed) await baseStorage.set?.(NOTIFY_PROMPTS_KEY, JSON.stringify(prompts)).catch(() => {});
  }

  /** Connects a loaded store instance to the UI subscriber and renders the requested or Library screen. */
  async function attachStoreAndRender(store, demoApi = null, profileApi = null) {
    const account = store.account;
    const tasteKey = `ui:disliked:v1:${account}`;
    const taste = await readJsonKey(baseStorage, tasteKey, null);
    const feedback = Array.isArray(taste?.feedback) ? taste.feedback.filter((item) => item?.id) : [];
    const recorded = new Set(feedback.map(({ id }) => id));
    // Older saves can contain an ID without a corresponding feedback record.
    const legacy = new Set(Array.isArray(taste?.recommended) ? taste.recommended : []);
    for (const id of legacy) {
      if (typeof id === 'string' && id && !recorded.has(id)) feedback.push({ id });
    }
    ui.dislikedFeedback = activeDislikes(feedback, Date.now());
    /** Saves both lists from the same active feedback so age is the only eviction criterion. */
    ui.saveTaste = () => {
      const feedback = activeDislikes(ui.dislikedFeedback, Date.now());
      const recommended = [...new Set(feedback.map(({ id }) => id))];
      return baseStorage.set?.(tasteKey, JSON.stringify({ feedback, recommended }));
    };
    ui.browserChecker?.dispose();
    ui.browserChecker = null;
    setStore(store);
    if (isLive && !options.skipGlobalListeners && canCheckInBrowser() && !store.get().sync.readOnly) {
      ui.browserChecker = await createBrowserChecker({
        store, storage: baseStorage, now: clock,
        onChange: () => panelBy('updates')?.refreshChecks(),
        onError: () => snack({ key: 'browser-check', text: 'Could not finish checking on this phone', seconds: 5 }),
      });
    }
    ui.profileApi = options.profileApi || profileApi || null;
    ui.saveFirstRun = async (profile) => {
      await baseStorage.set?.(`ui:firstRun:${account}:v1`, JSON.stringify(profile)).catch(() => {});
    };
    ui.syncBackground = () => syncBackgroundFor(store, account);
    // The "No new chapter in a while" note is local to this phone and this account.
    const stalledKey = `${STALLED_KEY}:${account}`;
    ui.stalled = readNotes(await readJsonKey(baseStorage, stalledKey, null));
    ui.stalledAll = false;
    ui.saveStalled = () => Promise.resolve(baseStorage.set?.(stalledKey, JSON.stringify(ui.stalled))).catch(() => {});
    ui.trackStalled = (entries) => {
      const next = trackHighest(ui.stalled || readNotes(null), entries.filter((e) => !e.private && e.trashedAt == null), clock());
      if (!next.changed) return;
      ui.stalled = next.notes;
      ui.saveStalled();
    };
    /** Warms fresh library covers in the background, leaving known failures to the bounded retry queue. */
    const warmCovers = () => {
      const { entries, settings } = store.get();
      return keepAll(entries.map((e) => e.cover), settings.coverLimit, undefined, (url) => !coverFailed(url));
    };
    // What pulling down does: read the library again, then fill in what the open screen shows.
    ui.refresh = async () => {
      await store.syncNow().catch(() => {});
      if (ui.screen === 'foryou') await findNewSeries(store, account, true);
      else if (isLive) warmCovers();
      render();
    };
    ui.onReadPrompt = async (entry, chapter) => {
      if (!entry || entry.private || typeof notify.showReadPrompt !== 'function') return;
      const promptId = `${account}:${entry.id}:${chapter}:${clock()}`;
      const prompts = await readJsonKey(baseStorage, NOTIFY_PROMPTS_KEY, {});
      prompts[promptId] = { account, entryId: entry.id, chapter };
      await baseStorage.set?.(NOTIFY_PROMPTS_KEY, JSON.stringify(prompts)).catch(() => {});
      await notify.showReadPrompt({
        id: promptId,
        entryId: entry.id,
        title: entry.title,
        body: `Did you read chapter ${chapter}?`,
        cover: entry.cover,
        quiet: store.get().settings?.quiet,
        account,
      }).catch?.(() => {});
    };

    // Filled in once the profile is read; returning to the app before then has nothing to share.
    let sharePhoto = async () => {};
    if (activeResumeHandler && typeof document !== 'undefined') {
      document.removeEventListener('visibilitychange', activeResumeHandler);
      activeResumeHandler = null;
    }
    if (!options.skipGlobalListeners && typeof document !== 'undefined') {
      activeResumeHandler = () => {
        if (document.hidden) {
          if (getStore() === store) {
            const wasOpen = lockRuntime.unlocked;
            lockPrivateView();
            try { store.lockPrivate?.(); } catch { /* ignore */ }
            // Redraw at once: the private list must be gone before Android pictures the app for Recents.
            if (ui.screen === 'private' && wasOpen) { render(); closeAll(() => render()); }
          }
          return;
        }
        if (getStore() === store) { drainNotificationAnswers(store, account); openFromNotification().catch(() => {}); }
        sharePhoto();
      };
      document.addEventListener('visibilitychange', activeResumeHandler);
    }

    // A server that takes changes gets each one soon after it is made, and is read again on return.
    const writes = cfg.backend === 'convex' && isLive;
    let waiting = writes ? store.get().sync.waiting : 0;
    let sendTimer = null;
    const sendSoon = (delay = 800) => {
      clearTimeout(sendTimer);
      sendTimer = setTimeout(() => { if (getStore() === store) store.syncNow().catch(() => {}); }, delay);
    };
    stopSending?.();
    stopSending = null;
    if (writes && !options.skipGlobalListeners && typeof globalThis.addEventListener === 'function') {
      const back = () => { if (!globalThis.document?.hidden) { sendSoon(0); sharePhoto(); } };
      const retry = setInterval(() => { if (getStore() === store && store.get().sync.waiting) sendSoon(0); }, 30_000);
      globalThis.addEventListener('online', back);
      globalThis.document?.addEventListener('visibilitychange', back);
      stopSending = () => {
        clearInterval(retry);
        clearTimeout(sendTimer);
        globalThis.removeEventListener('online', back);
        globalThis.document?.removeEventListener('visibilitychange', back);
      };
    }

    activeUnsubscribe?.();
    let previousSnapshot;
    activeUnsubscribe = store.subscribe?.((snap = store.get()) => {
      // Only a new change starts a send, so a failing server is not asked again and again.
      const count = writes ? snap.sync.waiting : 0;
      if (count > waiting) sendSoon();
      waiting = count;
      syncBackgroundFor(store, account, snap);
      const before = previousSnapshot;
      previousSnapshot = snap;
      if (isLocalSaving()) return;
      if (ui.searching) showHits();
      else if (settingsNeedRefresh(before, snap)) {
        // Library diffs by series id so cards, scroll, focus and open menus survive a store update.
        // Other screens (Updates, For You, Settings, Private, Trash) still redraw whole.
        if (ui.screen === 'library' && patchLibrary()) applyLook(snap.settings, ui.trialBg, ui.solidSurface);
        else render();
      } else if (['theme', 'background', 'bar'].some((key) => before.settings[key] !== snap.settings[key])) {
        applyLook(snap.settings, ui.trialBg, ui.solidSurface);
      }
    }) || null;

    let needsFirstRun = false;
    if (typeof ui.profileApi?.loadProfile === 'function') {
      try {
        const profile = await ui.profileApi.loadProfile();
        if (profile) {
          ui.name = profile.name || ui.name;
          ui.username = profile.username || ui.username;
          ui.adult = profile.adult === true;
          resetFirstRun(profile);
        } else {
          // A synced account already has a username; offer that one.
          resetFirstRun(ui.synced ? { username: ui.username } : null);
          needsFirstRun = true;
        }
      } catch { /* offline profile load keeps local defaults */ }
    } else {
      const savedFirst = await readJsonKey(baseStorage, `ui:firstRun:${account}:v1`, null);
      if (savedFirst?.completed) {
        if (savedFirst.name) ui.name = savedFirst.name;
        if (savedFirst.username) ui.username = savedFirst.username;
        if (typeof savedFirst.adult === 'boolean') ui.adult = savedFirst.adult;
      } else if (isLive) {
        // The first sign-in on this phone asks name, username and age.
        resetFirstRun(null);
        needsFirstRun = true;
      }
    }

    // Name, username and photo edited on the Profile screen are kept on this device.
    const profileKey = `ui:profile:v1:${account}`;
    const [mine, profileSettings] = await Promise.all([
      readJsonKey(baseStorage, profileKey, null),
      openProfileSettings(baseStorage, account),
    ]);
    ui.profileSettings = profileSettings;
    ui.photo = typeof mine?.photo === 'string' ? mine.photo : '';
    // A server account's name and username come from the server, so a change on another phone shows here.
    if (mine?.name && !ui.synced) ui.name = mine.name;
    if (mine?.username && !ui.synced) ui.username = mine.username;
    const photos = ui.synced ? ui.photoApi : null;
    const myPhoto = { read: () => readJsonKey(baseStorage, profileKey, null), write: (v) => baseStorage.set(profileKey, JSON.stringify(v)) };
    /** Sends or fetches the profile picture; a failure is tried again on return. */
    sharePhoto = async () => {
      if (!photos || getStore() !== store) return;
      const photo = await syncPhoto({ api: photos, ...myPhoto }).catch(() => null);
      if (photo === null || getStore() !== store || photo === ui.photo) return;
      ui.photo = photo;
      render();
    };
    ui.saveProfileLocal = async ({ name, username, photo }) => {
      const had = await myPhoto.read();
      const changed = photo !== (had?.photo || '');
      await myPhoto.write({ name, username, photo, photoWaiting: Boolean(had?.photoWaiting || (photos && changed)) });
      if (changed) sharePhoto();
    };

    // Private has its own PIN on the phone, on top of the phone's lock.
    ui.privatePin = isDemoLock() ? null : createPrivatePin({ storage: baseStorage, account, clock });

    // AI picks: only with the person's own key, only when they ask, only to that key's company.
    const send = options.sendAI || (canAskAI() ? sendAI : null);
    ui.aiPicks = null;
    ui.aiError = '';
    ui.aiAsking = false;
    ui.aiProvider = (await baseStorage.get?.('ui:aiProvider:v1').catch(() => '')) || '';
    ui.saveAIProvider = (id) => baseStorage.set?.('ui:aiProvider:v1', id)?.catch?.(() => {});
    ui.testAI = send ? () => modelFor(providerFor(store.get().settings.aiKey, ui.aiProvider), store.get().settings.aiKey, send) : null;
    ui.askAI = send ? async () => {
      if (ui.aiAsking) return;
      const key = store.get().settings.aiKey;
      ui.aiAsking = true;
      ui.aiError = '';
      render();
      try {
        const entries = store.get().entries.map((e) => (!e.genres?.length && ui.genres?.[e.id] ? { ...e, genres: ui.genres[e.id] } : e));
        const out = await aiPicks(providerFor(key, ui.aiProvider), key, entries, ui.suggestions, send);
        // An answer for a key that has since been changed is thrown away.
        if (key === store.get().settings.aiKey) ui.aiPicks = out.picks;
      } catch (err) {
        ui.aiError = err.message;
      }
      ui.aiAsking = false;
      if (ui.screen === 'foryou') render();
    } : null;

    if (demoMod) {
      if (!store.get().entries.length && !store.get().trash.length) {
        await store.syncNow().catch(() => {});
      } else if (query.get('state') !== 'offline') {
        await store.syncNow().catch(() => {});
      }
      await demoMod.ensureDemoSites(store).catch(() => {});
    }

    const patch = {};
    if (['dark', 'light'].includes(query.get('theme'))) patch.theme = query.get('theme');
    if (query.get('bg') === 'photo') patch.background = 'street';
    if (query.get('bar') === 'attached') patch.bar = 'attached';
    if (Object.keys(patch).length) await store.setSettings(patch).catch(() => {});

    applyLook(state().settings, ui.trialBg, ui.solidSurface);

    const asked = query.get('screen') || (needsFirstRun ? 'firstrun' : 'library');
    const validInitial = ['library', 'foryou', 'trash', 'stats', 'backup', 'privacy', 'account', 'background', 'firstrun', 'private', 'notify'];
    ui.screen = validInitial.includes(asked) ? asked : 'library';
    const { base } = getHistoryState();
    history.replaceState({ screen: ui.screen, base, depth: 0 }, '');
    markFirstBase(base);

    if (ui.screen !== 'private') lockPrivateView();

    if (demoMod) {
      await demoMod.openStateFromQuery(asked, query.get('state') || '', query, demoApi);
    } else {
      render();
      // After reading the real library, save every cover on the phone in the background.
      if (isLive) store.syncNow().catch(() => {}).then(() => {
        if (getStore() !== store) return;
        ui.browserChecker?.run();
        findNewSeries(store, account);
        return warmCovers();
      });
    }

    sharePhoto();

    // The walkthrough appears the first time the app is opened on this device.
    if (!demoMod && ui.screen === 'firstrun') await baseStorage.set?.(TUTORIAL_KEY, '1')?.catch?.(() => {});
    if (!demoMod && ui.screen !== 'firstrun' && !query.get('state')) {
      try {
        if (!(await baseStorage.get?.(TUTORIAL_KEY))) {
          offerTour().catch(() => {});
          await baseStorage.set?.(TUTORIAL_KEY, '1');
        }
      } catch { /* the app works without the walkthrough */ }
    }

    // The one-time sharing question, only in a dev build and only once the app is up and nothing else is open.
    if (usageShare && ui.screen !== 'firstrun' && !query.get('state')) askUsageConsent();

    syncBackgroundFor(store, account);
    ui.browserChecker?.run();
    await drainNotificationAnswers(store, account);
    openFromNotification().catch(() => {});
    if (ui.checkRelease && ui.screen !== 'firstrun' && !query.get('state')) {
      checkForAppUpdate({ manual: false }).catch(() => {});
    }
    return true;
  }

  if (isLive) {
    hideLogin();
    // Two backends: Convex saves changes to the server; the older one only reads.
    const convex = cfg.backend === 'convex' ? await import('./data/convex.js') : null;
    const auth = options.auth || (convex
      ? convex.createConvexAuth({ config: cfg, storage: baseStorage, fetch: fetchFn, clock, onEnded: () => globalThis.location?.reload() })
      : (await import('./data/auth.js')).createAuth({ config: cfg, storage: baseStorage, fetch: fetchFn, clock }));
    const liveApi = convex ? null : options.api || (await import('./data/live.js')).createLiveApi({ config: cfg, auth, fetch: fetchFn });

    /** Opens the signed-in account's store after login or existing session load. */
    async function openLiveSession(session) {
      const account = session.account || session.userId || session.id || session.email;
      ui.accountEmail = session.email || account;
      ui.username = session.username || session.email || account;
      ui.name = session.name || session.username || session.email || account;
      let signingOutNow = false;
      // { deleted: true } is the end of Delete account: the server already erased it, so no question and a full wipe of this phone.
      ui.onSignOut = async ({ deleted = false } = {}) => {
        if (signingOutNow) return false;
        signingOutNow = true;
        try {
          const cur = getStore();
          const signOutFn = auth.signOut || auth.logout;
          const res = signOutFn
            ? await signOutFn.call(auth, { store: cur, confirm: deleted ? () => true : (waiting) => confirmSignOut(waiting) })
            : { ok: true };
          if (res?.ok === false) return false;
          ui.browserChecker?.dispose();
          ui.browserChecker = null;
          await notify.updateBackgroundCheck?.({ account, enabled: false }).catch?.(() => {});
          const prompts = await readJsonKey(baseStorage, NOTIFY_PROMPTS_KEY, {});
          for (const [k, v] of Object.entries(prompts)) {
            if (v?.account === account) delete prompts[k];
          }
          await baseStorage.set?.(NOTIFY_PROMPTS_KEY, JSON.stringify(prompts)).catch(() => {});
          if (activeResumeHandler && typeof document !== 'undefined') {
            document.removeEventListener('visibilitychange', activeResumeHandler);
            activeResumeHandler = null;
          }
          closeAll();
          setStore(null);
          // Remove the old account view before awaiting cleanup of its device settings.
          const host = $('#screen');
          if (host) host.innerHTML = '';
          activeUnsubscribe?.();
          activeUnsubscribe = null;
          stopSending?.();
          stopSending = null;
          ui.accountEmail = '';
          ui.onDeleteAccount = null;
          ui.name = '';
          ui.username = '';
          ui.adult = false;
          ui.backupPrivate = false;
          ui.pendingBackup = null;
          ui.base = null;
          // The kept background and first-run answers belong to the account that is leaving.
          await baseStorage.remove?.(CUSTOM_BG_KEY)?.catch?.(() => {});
          // The tour and its done ticks belong to this phone's last user, so they go too (N10).
          await clearTourData().catch(() => {});
          // Name, username and age stay for the next sign-in on this phone; only the photo leaves with the account.
          const left = await readJsonKey(baseStorage, `ui:profile:v1:${account}`, null);
          if (left) await baseStorage.set?.(`ui:profile:v1:${account}`, JSON.stringify({ ...left, photo: '', photoWaiting: false }))?.catch?.(() => {});
          await baseStorage.remove?.('ui:aiProvider:v1')?.catch?.(() => {});
          // Tap counts are per phone, so they must not outlive the account. The on/off choice stays; the counts go.
          usage.clear();
          ui.photo = '';
          ui.aiPicks = null;
          ui.aiProvider = '';
          ui.askAI = null;
          ui.testAI = null;
          ui.suggestions = [];
          ui.dislikedFeedback = [];
          ui.saveTaste = null;
          ui.profileApi = null;
          ui.photoApi = null;
          ui.draft = null;
          lockRuntime.state = freshLock();
          resetFirstRun(null);
          clearAllSnacks(true);
          if (deleted) {
            await wipeLocalAccount({
              storage: baseStorage, account, clearUsage: () => usage.clear(), clearTour: clearTourData,
              resetShare: () => usageShare?.resetId?.(),
            });
            ui.onDeleteAccount = null;
          }
          // Relock only after the old screen is gone, so protection is cleared over an empty page.
          ui.screen = 'library';
          lockPrivateView();
          showLogin({ auth, onSignedIn: openLiveSession, notice: deleted ? DELETED_NOTICE : '' });
          return true;
        } finally {
          signingOutNow = false;
        }
      };

      const api = convex ? options.api || convex.createConvexApi({ config: cfg, auth, fetch: fetchFn, account }) : liveApi;
      // Only the Convex backend can erase an account; the row on the Profile screen shows only when this is set.
      ui.onDeleteAccount = flags.deleteAccount && typeof api?.deleteAccount === 'function' ? {
        api,
        installId: () => usageShare?.installId?.() || '',
        online: () => getStore()?.get().sync?.online,
        finish: () => ui.onSignOut({ deleted: true }),
      } : null;
      const store = options.store || createStore({ account, storage: baseStorage, api, clock, ids });
      try {
        await store.load();
      } catch {
        renderLoadError(() => openLiveSession(session));
        return false;
      }
      // The profile lives in the database when its tables exist, with a copy on this phone.
      const firstKey = `ui:firstRun:${store.account}:v1`;
      if (convex) await offerOldLibrary(store, api, session.username);
      const remote = convex ? api : (await import('./data/server.js')).createServerApi({ config: cfg, auth, fetch: fetchFn, account: store.account });
      const profile = (await import('./data/liveprofile.js')).createLiveProfile({
        remote,
        local: { read: () => readJsonKey(baseStorage, firstKey, null), write: (v) => baseStorage.set(firstKey, JSON.stringify(v)) },
      });
      ui.photoApi = convex ? api : null;
      return attachStoreAndRender(store, null, profile);
    }

    /** On an empty new account, asks whether to copy the library this phone holds from the old server. */
    async function offerOldLibrary(store, api, username) {
      const marker = `ui:move:v1:${store.account}`;
      const mark = await baseStorage.get?.(marker).catch(() => null);
      // A copy that stopped part way is offered again. Series already there are left alone.
      const unfinished = mark === 'started';
      const filled = () => store.get().entries.length || store.get().trash.length;
      // Decided from this phone first, so a normal start never waits for the network.
      if (mark === 'done' || (!unfinished && filled())) return;
      const { oldLibrary, moveLibrary } = await import('./data/move.js');
      const old = await oldLibrary(baseStorage);
      if (!old) return;
      await store.syncNow().catch(() => {});
      // Only after the server answered: an unreachable server also looks empty.
      if (!store.get().sync.online || (!unfinished && filled())) return;
      const ask = options.confirmMove || ((text) => globalThis.confirm?.(text));
      if (!old || !ask(`Copy the ${old.entries.length} series saved on this phone into this account?`)) return;
      let screen = null;
      try {
        await baseStorage.set(marker, 'started');
        const { openCopying } = await import('./screens/copying.js');
        screen = openCopying(document, old.entries.length);
        await moveLibrary({ old, api, store, storage: baseStorage, username, onProgress: screen.show });
        await baseStorage.set(marker, 'done');
      } catch {
        globalThis.alert?.('The copy stopped part way. Your old library is still on this phone; open the app again to retry.');
      } finally {
        screen?.close();
      }
    }

    let existing = null;
    try {
      existing = (await auth.load?.()) || (await auth.getSession?.()) || null;
    } catch {
      renderLoadError(() => startApp(options));
      return false;
    }
    if (!existing) {
      applyLook({ theme: ['dark', 'light'].includes(query.get('theme')) ? query.get('theme') : 'system' }, ui.trialBg, ui.solidSurface);
      showLogin({ auth, onSignedIn: openLiveSession });
      return true;
    }
    return openLiveSession(existing);
  }

  hideLogin();
  ui.accountEmail = '';
  ui.onSignOut = null;
  ui.onDeleteAccount = null;
  const account = options.account || 'demo';

  /** Opens and loads the demo/non-live store; on load failure shows the plain error screen with Try again. */
  async function openAndStart() {
    let store = options.store || null;
    let demoApi = options.api || null;
    let activeStorage = baseStorage;

    if (!store) {
      let api = options.api;
      if (demoMod && !api) {
        const setup = demoMod.createDemoSetup(account, query, baseStorage);
        api = setup.api;
        demoApi = setup.api;
        activeStorage = setup.storage;
      }
      store = createStore({
        account,
        storage: activeStorage,
        api: api || { push: async () => { throw new Error('Offline.'); }, pull: async () => { throw new Error('Offline.'); } },
        clock,
        ids,
      });
    }

    try {
      await store.load();
    } catch {
      renderLoadError(openAndStart);
      return false;
    }
    return attachStoreAndRender(store, demoApi, demoApi);
  }

  return openAndStart();
}

if (typeof document !== 'undefined' && !globalThis.__MANGA_SKIP_AUTOSTART__) {
  addEventListener('DOMContentLoaded', () => { startApp(); });
}
