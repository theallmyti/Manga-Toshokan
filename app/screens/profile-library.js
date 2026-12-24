// Profile reading summaries, favourite shelf, and their visible-library sheets.

import { changeFavourite, FAVOURITE_SLOTS, favouriteEntries, profileGenres } from '../core/profile.js';
import { plain } from '../core/search.js';
import { LABELS } from '../core/status.js';
import { btn, entryMetrics, fieldHTML } from '../ui/card.js';
import { coverHTML } from '../ui/covers.js';
import { $, esc, icon } from '../ui/dom.js';
import { closePanel, panelBy, say, topPanel } from '../ui/panel.js';
import { profileNumber, profilePanel, profileRow, profileTap } from '../ui/profile-panel.js';
import { dispatchAction, registerActions, state, trySave, ui } from '../ui/router.js';
import { addPanel } from './add.js';
import { computeStats } from './stats.js';

const PAGE_SIZE = 24;
const STATS = { series: 'Series', chapters: 'Chapters read', completed: 'Completed' };

/** Renders the profile's three stats or the first-run invitation. */
export function profileStatsHTML(entries) {
  if (!entries.length) {
    return `<div class="surface profile-empty"><p>Add a series to start tracking your reading.</p>${btn('add', 'Add a series', true)}</div>`;
  }
  const stats = computeStats(entries);
  const counts = [stats.total, stats.chaptersRead, stats.byStatus.find(([key]) => key === 'completed')[2]];
  return `<div class="surface profile-stats">${Object.entries(STATS).map(([key, label], i) => {
    const count = counts[i].toLocaleString();
    return `<button class="row" type="button" data-act="profileStats" data-id="${key}" aria-label="${label}, ${esc(count)}"><strong class="profile-number" style="--digits:${count.length}">${esc(count)}</strong><span>${label}</span></button>`;
  }).join('')}</div>`;
}

/** Returns the four saved positions resolved against the current visible library. */
function savedSlots(entries) {
  return favouriteEntries(ui.profileSettings?.get().favourites, entries);
}

/** Draws the four-position shelf and uses the shared cache and fallback for cover images. */
export function favouriteShelfHTML(entries) {
  return savedSlots(entries).map((entry, slot) => {
    const act = entry ? 'profileFavourite' : 'pickProfileFavourite';
    const label = entry ? entry.title : `Add favourite ${slot + 1}`;
    const art = entry ? coverHTML(entry, 'mini profile-cover') : `<span class="profile-cover profile-cover-empty">${icon('plus')}</span>`;
    return `<button type="button" class="profile-slot" data-act="${act}" data-id="${slot}" aria-label="${esc(label)}">${art}${entry ? `<span class="profile-slot-title">${esc(label)}</span>` : ''}</button>`;
  }).join('');
}

/** Renders the top three genres with the visible library as the denominator, or shows a first-run hint. */
export function profileGenresHTML(entries) {
  const genres = profileGenres(entries).slice(0, 3);
  if (!genres.length) return '<div class="surface profile-empty"><p>Genres appear as you add series with tags.</p></div>';
  return `<div class="surface profile-group">${genres.map(({ key, label, entries: list }) => {
    const count = list.length;
    return `<button type="button" class="row profile-genre" data-act="profileGenre" data-id="${esc(key)}"><strong>${esc(label)}</strong><span class="profile-genre-count">${profileNumber(count)}<span class="sr"> of ${entries.length.toLocaleString()} series</span></span><span class="profile-genre-track" aria-hidden="true"><i style="--share:${count / entries.length * 100}%"></i></span></button>`;
  }).join('')}</div>`;
}

/** Looks up a visible series again when an open sheet is acted on after a library change. */
function visibleSeries(id) {
  return state().entries.find((entry) => entry.id === id);
}

/** Supplies the chapter subtitle used by chapter summaries and series details. */
function progressHTML(entry) {
  return `Chapter ${profileNumber(entryMetrics(entry).chapter)}`;
}

/** Sorts a copy by title for predictable picker and summary lists. */
function byTitle(entries) {
  return [...entries].sort((a, b) => String(a.title ?? '').localeCompare(b.title ?? ''));
}

/** Opens one series summary and links to the app's existing reading and edit actions. */
function seriesPanel(entry, opener, slot = null) {
  const series = `data-id="${esc(entry.id)}"`;
  const position = `data-id="${slot}"`;
  const genres = profileGenres([entry]).map(({ label }) => label).join(', ');
  profilePanel({
    key: 'profileSeries',
    title: entry.title,
    opener,
    body: `<div class="profile-series-summary">${coverHTML(entry, 'mini profile-cover')}<div><p>${progressHTML(entry)}<br>${esc(LABELS[entry.status] || '')}</p>${genres ? `<p class="hint">${esc(genres)}</p>` : ''}</div></div><div class="stack">${profileRow('profileRead', 'Open reading link', { glyph: 'open', data: series })}${profileRow('profileEditSeries', 'Edit series', { glyph: 'edit', data: series })}</div>`,
    foot: slot === null ? '' : `<div class="pair">${btn('pickProfileFavourite', 'Replace', false, position)}${btn('removeProfileFavourite', 'Remove', false, position)}</div>`,
  });
}

/** Fills only one page of a sheet's results so large libraries never mount hundreds of controls at once. */
function paintSeriesList(panel, entries, limit, action, empty, detail) {
  const results = $('.profile-results', panel.el);
  results.innerHTML = entries.length
    ? entries.slice(0, limit).map((entry) => profileRow(action, esc(entry.title), {
      data: `data-id="${esc(entry.id)}"`, detail: detail?.(entry),
    })).join('')
    : `<p class="hint">${esc(empty)}</p>`;
}

/** Opens a breakdown with up to 24 rows and a button to reveal successive pages. */
function summaryPanel(title, entries, opener, detail, description = `${profileNumber(entries.length)} series`) {
  const panel = profilePanel({
    key: 'profileBreakdown', expand: 'Show more',
    title,
    opener,
    body: `<div class="stack"><p class="muted">${description}</p><div class="stack profile-results"></div></div>`,
    foot: entries.length > PAGE_SIZE ? btn('profileMore', 'Show more') : '',
  });
  panel.list = { entries, detail, limit: PAGE_SIZE };
  paintSeriesList(panel, entries, PAGE_SIZE, 'profileSeries', 'No series here yet.', detail);
}

/** Draws the picker positions by slot so removing a favourite never shifts the others. */
function manageRows(entries) {
  return savedSlots(entries).map((entry, slot) => profileRow('pickProfileFavourite', `Position ${profileNumber(slot + 1)}`, {
    glyph: entry ? 'heart' : 'plus',
    detail: entry ? esc(entry.title) : 'Add a favourite',
    data: `data-id="${slot}"`,
  })).join('');
}

/** Filters picker results in place and excludes IDs already assigned to another position. */
function paintPicker(panel) {
  const { entries } = state();
  const taken = new Set(savedSlots(entries).filter((_, slot) => slot !== panel.slot).map((entry) => entry?.id));
  const query = plain($('#f-profile-find', panel.el).value);
  const matches = byTitle(entries.filter((entry) => !taken.has(entry.id) && (!query || plain(entry.title).includes(query))));
  paintSeriesList(panel, matches, PAGE_SIZE, 'assignProfileFavourite', entries.length ? 'No matches.' : 'Add a series to your library first.');
  const count = $('.profile-picker-count', panel.el);
  count.innerHTML = matches.length > PAGE_SIZE
    ? `Showing ${profileNumber(PAGE_SIZE)} of ${profileNumber(matches.length)}. Search to narrow the list.`
    : `${profileNumber(matches.length)} available`;
}

/** Saves a visible selection (or clears a slot), then updates the shelf and restores focus. */
async function saveFavourite(slot, id, panel) {
  const settings = ui.profileSettings;
  if (!settings || !panel || panel.saving) return;
  panel.saving = true;
  const saved = await trySave(() => settings.update(({ favourites }) => {
    if (ui.profileSettings !== settings || (id !== null && !visibleSeries(id))) return null;
    const next = changeFavourite(favourites, slot, id);
    return next && { favourites: next };
  }), undefined, { redraw: false });
  panel.saving = false;
  if (!saved || ui.profileSettings !== settings || ui.screen !== 'account') return;

  const { entries } = state();
  const shelf = $('#profileShelf');
  if (shelf) shelf.innerHTML = favouriteShelfHTML(entries);
  const manage = panelBy('profileFavourites');
  if (manage) $('.profile-results', manage.el).innerHTML = manageRows(entries);
  if (topPanel() === panel) {
    closePanel(panel, { focusOnClose: false });
    const details = panelBy('profileSeries');
    if (details && panel.key === 'profilePicker') closePanel(details, { focusOnClose: false });
    const root = manage?.el || shelf;
    if (root) $(`[data-id="${slot}"]`, root)?.focus({ preventScroll: true });
  }
  profileTap();
  say(id === null ? 'Favourite removed.' : 'Favourite saved.');
}

/** Registers the Profile library actions and search input using the app's shared dispatcher. */
export function registerProfileLibrary() {
  registerActions({
    profileStats({ id }, opener) {
      if (!Object.hasOwn(STATS, id)) return;
      let entries = byTitle(state().entries);
      if (id === 'completed') entries = entries.filter((entry) => entry.status === 'completed');
      profileTap();
      if (id === 'chapters') {
        const { chaptersRead } = computeStats(entries);
        const read = entries.filter((entry) => entryMetrics(entry).chapter > 0)
          .sort((a, b) => entryMetrics(b).chapter - entryMetrics(a).chapter);
        summaryPanel(STATS[id], read, opener, progressHTML, `${profileNumber(chaptersRead)} chapters read across your library.`);
        return;
      }
      summaryPanel(STATS[id], entries, opener, (entry) => esc(LABELS[entry.status] || ''));
    },
    profileGenre({ id }, opener) {
      const genre = profileGenres(state().entries).find(({ key }) => key === id);
      if (!genre) return;
      profileTap();
      summaryPanel(genre.label, byTitle(genre.entries), opener);
    },
    profileMore(_, opener) {
      const panel = panelBy('profileBreakdown');
      if (!panel) return;
      const { entries, detail, limit } = panel.list;
      panel.list.limit += PAGE_SIZE;
      paintSeriesList(panel, entries, panel.list.limit, 'profileSeries', 'No series here yet.', detail);
      if (entries[limit]) $('.profile-results', panel.el).children[limit]?.focus();
      opener.hidden = panel.list.limit >= entries.length;
    },
    profileSeries({ id }, opener) {
      const entry = visibleSeries(id);
      if (entry) seriesPanel(entry, opener);
    },
    profileRead(data) { if (visibleSeries(data.id)) return dispatchAction('open', data); },
    profileEditSeries(data) { if (visibleSeries(data.id)) return dispatchAction('edit', data); },
    profileFavourite({ id }, opener) {
      const slot = Number(id);
      const entry = savedSlots(state().entries)[slot];
      if (entry) seriesPanel(entry, opener, slot);
    },
    editProfileFavourites(_, opener) {
      const { entries } = state();
      if (!entries.length) { addPanel({ opener }); return; }
      profilePanel({
        key: 'profileFavourites',
        title: 'Edit favourites',
        opener,
        body: `<div class="stack profile-results">${manageRows(entries)}</div>`,
      });
    },
    pickProfileFavourite({ id }, opener) {
      const slot = Number(id);
      if (!Number.isInteger(slot) || slot < 0 || slot >= FAVOURITE_SLOTS) return;
      if (!state().entries.length) { addPanel({ opener }); return; }
      const panel = profilePanel({
        key: 'profilePicker', expand: 'Show more',
        title: 'Choose a favourite',
        opener,
        body: `<div class="stack">${fieldHTML('profile-find', 'Search your library', '', 'type="search" enterkeyhint="search"')}<p class="hint profile-picker-count" role="status"></p><div class="stack profile-results"></div></div>`,
      });
      panel.slot = slot;
      paintPicker(panel);
    },
    assignProfileFavourite({ id }) {
      const panel = panelBy('profilePicker');
      if (panel) return saveFavourite(panel.slot, id, panel);
    },
    removeProfileFavourite({ id }) {
      return saveFavourite(Number(id), null, panelBy('profileSeries'));
    },
  });
  globalThis.document?.addEventListener?.('input', (event) => {
    if (event.target?.id !== 'f-profile-find') return;
    const panel = panelBy('profilePicker');
    if (panel) paintPicker(panel);
  });
}
