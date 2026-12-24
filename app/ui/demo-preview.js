// Demo seed data, demo discovery suggestions, and URL ?state= preview runner for the demo build.
// Loaded by start.js only in demo mode so production builds carry no demo fixtures.

import { compareSites } from '../core/chapters.js';
import { createDemoApi } from '../data/demo.js';
import { $ } from './dom.js';
import { closeAll, panelBy } from './panel.js';
import { opening } from './notice.js';
import { byId, dispatchAction, getStore, render, state, ui } from './router.js';
import { askRead, checkPanel, filterPanel, plusOne, removeSeries, setPanel, setRead, sourcesPanel, otherSitePanel } from '../screens/library.js';
import { appUpdatePanel, coversPanel, updatesPanel } from '../screens/updates.js';
import { editPanel, fillFromLink, leavePanel } from '../screens/edit.js';
import { addPanel } from '../screens/add.js';
import { restorePanel, settingsPanel } from '../screens/settings.js';
import { showHits, startSearch } from '../screens/search.js';
import { foreverPanel } from '../screens/trash.js';
import { lockPanel, lockRuntime, moveInPanel, recoverPanel } from '../screens/private.js';
import { STEPS, first, firstNext, tipPanel } from '../screens/firstrun.js';

/** Creates the demo seed entries matching final-1 in canonical ENTRY_FIELDS format (or N generated entries for ?many=N). */
export function demoSeedEntries(many = 0) {
  const now = Date.now();
  const DAY = 86_400_000;
  /** Builds one seed entry containing only ENTRY_FIELDS for data/model.js. */
  const mk = (id, title, chapter, status, site, sourcesList, genres, extra = {}) => ({
    title,
    aliases: [],
    author: extra.author || '',
    genres,
    status,
    season: null,
    url: `https://${site.toLowerCase()}.example/${id}`,
    site,
    cover: extra.cover !== undefined ? extra.cover : id,
    newCover: extra.newCover || '',
    chapter,
    sources: sourcesList.map(([s, ch, at = now]) => ({ site: s, url: `https://${s.toLowerCase()}.example/${id}`, chapter: ch, checkedAt: at })),
    known: [],
    check: extra.check || '',
    private: Boolean(extra.private),
  });
  const base = [
    mk('lamp', 'The Lamp Keeper of Gull Point', 140, 'reading', 'Inkharbor', [['Inkharbor', 152]], ['Mystery', 'Sea'], { author: 'R. Aldane' }),
    mk('mugwort', 'Mugwort', 87, 'reading', 'Panelyard', [['Panelyard', 88]], ['Slice of life', 'Fantasy'], { author: 'Ines Vold' }),
    mk('baker', 'I Was Reborn as the Village Baker and My Bread Keeps Defeating Demon Lords', 12, 'reading', 'Inkharbor', [['Inkharbor', 140]], ['Comedy', 'Fantasy'], { author: 'Tomas Reed' }),
    mk('foxes', 'Paper Foxes', 214, 'reading', 'Nightpress', [['Nightpress', 215], ['Panelyard', 217]], ['Folklore', 'Drama'], { author: 'M. Okarin' }),
    mk('bell', 'Ninth Bell of the Drowned City', 60, 'season_ended', 'Panelyard', [['Panelyard', 60]], ['Adventure', 'Sea'], { author: 'Lio Marsh' }),
    mk('tideglass', 'Tideglass', 18, 'reading', 'Nightpress', [['Nightpress', 18], ['Inkharbor', 19]], ['Fantasy', 'Sea'], { cover: '', newCover: 'tideglass', author: 'E. Solano' }),
    mk('orchard', 'Rust Orchard', 76, 'reading', 'Inkharbor', [], ['Science fiction'], { check: 'failed', author: 'Dana Wirth' }),
    mk('thread', 'Red Thread Courier', 45, 'on_break', 'Nightpress', [['Nightpress', 45]], ['Romance', 'Action'], { author: 'K. Yarrow' }),
    mk('alley', 'Halfmoon Alley', 112, 'completed', 'Inkharbor', [['Inkharbor', 112]], ['Mystery', 'Slice of life'], { newCover: 'alley2', author: 'P. Lindqvist' }),
    mk('radio', 'Snowline Radio', 8, 'reading', 'Panelyard', [], ['Drama', 'Slice of life'], { check: 'match', author: 'Noor Hale' }),
    mk('kitchen', 'Kitchen at the Far End of the Sea', 31, 'cancelled', 'Panelyard', [['Panelyard', 31]], ['Food', 'Sea'], { author: 'Abel Croft' }),
    mk('crane', 'Crane Street Detectives', 5, 'reading', 'Nightpress', [], ['Mystery', 'Drama'], { check: 'missing', author: 'J. Temple' }),
    mk('glasshour', 'The Glasshouse Hours', 22, 'reading', 'Nightpress', [['Nightpress', 24]], ['Drama', 'Romance'], { author: 'V. Arden', private: true }),
  ];
  if (!(many > 0)) return base;

  const covers = ['lamp', 'mugwort', 'baker', 'foxes', 'bell', 'tideglass', 'orchard', 'thread', 'alley', 'radio', 'kitchen', 'crane'];
  const sites = ['Inkharbor', 'Panelyard', 'Nightpress'];
  const statuses = ['reading', 'reading', 'reading', 'on_break', 'season_ended', 'completed'];
  const genresPool = [['Mystery', 'Drama'], ['Fantasy', 'Adventure'], ['Slice of life'], ['Comedy', 'Action'], ['Sea', 'Folklore']];
  const out = [...base];
  for (let i = base.length; i < many; i++) {
    const ch = 10 + (i * 7) % 180;
    const site = sites[i % sites.length];
    const st = statuses[i % statuses.length];
    const cov = covers[i % covers.length];
    let sources = [];
    let check = '';
    if (i % 7 === 0) sources = [[site, ch + 2, now - 3600_000]];
    else if (i % 5 === 0) sources = [[site, ch, now - 6 * 3600_000]];
    else if (i % 4 === 0) sources = [[site, ch, now - 45 * DAY]];
    else if (i % 11 === 0) check = 'failed';
    else sources = [[site, null, now - 120 * DAY]];
    out.push(mk(`series-${i + 1}`, `Harbor Chronicle Vol. ${i + 1}`, ch, st, site, sources, genresPool[i % genresPool.length], { cover: i % 9 === 0 ? '' : cov, check }));
  }
  return out.slice(0, many);
}

/** Creates the demo For You discovery suggestions list. */
export function demoSuggestions() {
  const now = Date.now();
  /** Builds one discovery suggestion. */
  const mk = (id, title, site, highest, genres, author, why) => ({
    id,
    title,
    site,
    url: `https://${site.toLowerCase()}.example/${id}`,
    cover: id,
    genres,
    author,
    why,
    status: 'reading',
    sources: [{ site, url: `https://${site.toLowerCase()}.example/${id}`, chapter: highest, checkedAt: now }],
  });
  return [
    mk('rain', 'The Cartographer of Rain', 'Panelyard', 41, ['Mystery', 'Sea'], 'S. Merrow', 'Mystery by the sea, like The Lamp Keeper of Gull Point.'),
    mk('colossus', 'Goodnight, Colossus', 'Inkharbor', 3, ['Fantasy', 'Slice of life'], 'Bea Lund', 'Newly launched on Inkharbor. Quiet fantasy about small daily things, like Mugwort.'),
    mk('kite', 'Kitefall', 'Nightpress', 6, ['Folklore', 'Drama'], 'O. Varga', 'Newly launched on Nightpress. Folklore and family drama, like Paper Foxes.'),
    mk('thorn', 'Thornwick Evening School', 'Panelyard', 2, ['Mystery', 'Drama'], 'Hugh Pell', 'Newly launched on Panelyard. You have three mystery series in your library.'),
  ];
}

/** Creates the demo transport and isolated preview storage when ?state= or ?many= is requested. */
export function createDemoSetup(account, query, realStorage) {
  const many = Math.max(0, Math.min(2000, parseInt(query.get('many') || '0', 10) || 0));
  const api = createDemoApi(account, {
    seed: demoSeedEntries(many),
    verifyPrivate: (proof) => proof?.mode !== 'wrong',
  });
  const isFreshStatePreview = Boolean(query.get('state') || many > 0);
  const storage = isFreshStatePreview ? {
    _m: new Map(),
    async get(k) { return this._m.get(k) ?? null; },
    async set(k, v) { this._m.set(k, v); },
    async remove(k) { this._m.delete(k); },
  } : realStorage;
  return { api, storage, suggestions: demoSuggestions() };
}

/** Seeds default demo reading sites if none are configured yet. */
export async function ensureDemoSites(store) {
  if (!store.get().settings.sites?.length) {
    await store.setSettings({
      sites: [
        { name: 'Inkharbor', url: 'https://inkharbor.example' },
        { name: 'Panelyard', url: 'https://panelyard.example' },
        { name: 'Nightpress', url: 'https://nightpress.example' },
      ],
    });
  }
}

/** Finds an entry by ID, cover key or partial URL slug so preview states work with generated IDs. */
function findByKey(key) {
  if (!key) return null;
  const entries = state().entries;
  return byId(key)
    || entries.find((e) => e.cover === key || e.newCover === key || (e.url && e.url.endsWith('/' + key)))
    || null;
}

/** Applies URL preview state flags from final-1/states.js for screenshot/regression checks. */
export async function openStateFromQuery(asked, stateName, query, demoApi) {
  const store = getStore();
  const o = { instant: true, full: query.get('panel') === 'full' };
  const all = state().entries;
  const pick = findByKey(query.get('id')) || all[0] || null;
  const pickId = pick?.id || '';

  if (stateName === 'empty') {
    for (const e of [...state().entries]) await store.trash(e.id);
    for (const e of [...state().trash]) await store.deleteForever(e.id);
  }
  if (stateName === 'nomatch') {
    for (const e of state().entries.filter((x) => x.status === 'cancelled')) await store.trash(e.id);
    ui.filter = 'cancelled';
  }
  if (stateName === 'allread') {
    for (const e of state().entries) {
      const hi = Math.max(e.chapter, compareSites(e.sources || []).highest || 0);
      if (e.check) await store.edit(e.id, { check: '' });
      if (hi > e.chapter) await store.setChapter(e.id, hi);
    }
  }
  if (stateName === 'trash' || (asked === 'trash' && stateName !== 'trashempty')) {
    const candidates = state().entries.slice(8, 11);
    for (const e of candidates) await store.trash(e.id);
    ui.screen = 'trash';
  }
  if (stateName === 'wait') lockRuntime.state = { waitsUsed: 1, wrong: 0, until: Date.now() + 5 * 60000 };
  if (stateName === 'waitday') lockRuntime.state = { waitsUsed: 4, wrong: 0, until: Date.now() + 864e5 };
  if (stateName === 'wrong') lockRuntime.state = { waitsUsed: 0, wrong: 1, until: 0 };
  if (stateName === 'loading') ui.loading = true;
  if (stateName === 'offline' && demoApi?.setOffline) {
    demoApi.setOffline(true);
    try { await store.syncNow(); } catch { /* expected offline */ }
  }
  if (stateName === 'filtered') ui.filter = 'reading';
  if (stateName === 'none') ui.suggestions = [];
  if (stateName === 'ai' || stateName === 'aikey') ui.rec = 'ai';
  if (stateName === 'aikey') await store.setSettings({ aiKey: 'sample-key' });
  if (stateName === 'blurred') {
    await store.unlock({ mode: 'unlock', demo: true });
    await store.syncNow();
    store.lockPrivate();
    await store.setSettings({ blurredSearch: true });
  }
  if (stateName === 'blurpopup') await store.setSettings({ blurredSearch: null });
  if (asked === 'private' && (!stateName || stateName === 'movein')) {
    await store.unlock({ mode: 'unlock', demo: true });
    await store.syncNow();
    lockRuntime.unlocked = true;
  }
  if (stateName === 'notify') ui.screen = 'notify';
  if (asked === 'firstrun') first.step = Math.max(0, STEPS.indexOf(query.get('step')));
  if (stateName === 'taken') { first.step = 1; first.username = 'reader'; }

  render();

  if (asked === 'edit' && pickId) editPanel(pickId, o);
  if (asked === 'add') addPanel(o);
  if (asked === 'updates') updatesPanel(o);
  if (asked === 'settings') settingsPanel(o);
  if (asked === 'search') { ui.query = query.get('q') || ''; startSearch(); await showHits(); }

  const handlers = {
    filter: () => filterPanel(o),
    set: () => pickId && setPanel(pickId, o),
    statusmenu: () => pickId && dispatchAction('status', { id: pickId }, $(`.card[data-id="${CSS.escape(pickId)}"] .status`)),
    undo: async () => { if (pickId) { await plusOne(pickId); await plusOne(pickId); } },
    setundo: () => pickId && setRead(pickId, 145),
    deleted: () => { const m = findByKey('mugwort'); if (m) return removeSeries(m.id); },
    didread: () => { if (pick) askRead(pick, Math.floor(pick.chapter) + 1); },
    othersite: () => { const s = findByKey('tideglass'); if (s) otherSitePanel(s, 'Inkharbor', () => closeAll(() => opening('Inkharbor')), o); },
    sources: () => { const s = findByKey('foxes'); if (s) sourcesPanel(s, o); },
    newcover: () => coversPanel('', o),
    onecover: () => { const s = findByKey('tideglass'); coversPanel(s?.id || '', o); },
    failed: () => { const s = findByKey('orchard'); if (s) checkPanel(s.id, o); },
    match: () => { const s = findByKey('radio'); if (s) checkPanel(s.id, o); },
    missing: () => { const s = findByKey('crane'); if (s) checkPanel(s.id, o); },
    unsaved: () => { const r = $('#f-read'); if (r) r.value = '150'; leavePanel(panelBy('edit')); },
    found: () => { const u = $('#f-url'); if (u) u.value = 'https://inkharbor.example/colossus'; fillFromLink(); },
    nothing: () => { const u = $('#f-url'); if (u) u.value = 'https://unknown.example/series'; fillFromLink(); },
    badlink: () => fillFromLink(),
    forever: () => { const t = state().trash[0]; if (t) foreverPanel(t.id, o); },
    appupdate: () => appUpdatePanel(o),
    restorefile: () => restorePanel(null, o),
    tutorial: () => tipPanel(Number(query.get('tip') || 1) - 1, o),
    lock: () => lockPanel(o),
    wrong: () => lockPanel(o),
    wait: () => lockPanel(o),
    waitday: () => lockPanel(o),
    recover: () => recoverPanel('password', o),
    code: () => recoverPanel('code', o),
    movein: () => moveInPanel(o),
    taken: () => firstNext(),
  };
  if (handlers[stateName]) await handlers[stateName]();
}
