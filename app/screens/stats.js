// Statistics screen: counts total series, chapters read, waiting chapters, statuses and genres.
// Derived live from store.get().entries and core/status.js, computed after first paint.

import { paceLines, readingPace } from '../core/pace.js';
import { LABELS, STATUSES } from '../core/status.js';
import { $, afterPaint, esc } from '../ui/dom.js';
import { blockHTML, entryMetrics, headHTML } from '../ui/card.js';
import { getStore, onLeaveScreen, onRenderScreen, registerScreens, state, ui } from '../ui/router.js';

let cancelStats;
let registered = false;

/** Formats label-value definition rows. */
function statsRowsHTML(list, dataAttr = '') {
  return list.map(([k, n, key]) => {
    const valAttr = dataAttr && key !== undefined ? ` ${dataAttr}="${esc(key)}"` : '';
    return `<div><dt>${esc(k)}</dt><dd${valAttr}>${n}</dd></div>`;
  }).join('');
}

const LIB_PLACEHOLDER = statsRowsHTML([
  ['Series', '—', 'total'],
  ['Chapters read', '—', 'chapters'],
  ['New chapters waiting', '—', 'waiting'],
], 'data-stat');
const STATUS_PLACEHOLDER = statsRowsHTML(STATUSES.map((k) => [LABELS[k], '—', k]), 'data-stat-status');
const GENRE_PLACEHOLDER = '<div><dt>Loading…</dt><dd>—</dd></div><div><dt>—</dt><dd>—</dd></div><div><dt>—</dt><dd>—</dd></div>';

/** Computes library, status, and genre totals in a single pass over entries. */
export function computeStats(entries = [], now = Date.now()) {
  let chapters = 0;
  let waitingChapters = 0;
  const statusCounts = Object.fromEntries(STATUSES.map((k) => [k, 0]));
  const genres = new Map();

  for (const s of entries) {
    const m = entryMetrics(s, now);
    chapters += m.chapter;
    waitingChapters += m.newCount;
    if (Object.hasOwn(statusCounts, s.status)) statusCounts[s.status] += 1;
    const list = Array.isArray(s.genres)
      ? s.genres
      : String(s.genres || '').split(',').map((g) => g.trim()).filter(Boolean);
    for (const g of list) genres.set(g, (genres.get(g) || 0) + 1);
  }

  return {
    total: entries.length,
    chaptersRead: Math.round(chapters),
    waitingChapters,
    byStatus: STATUSES.map((k) => [k, LABELS[k], statusCounts[k]]),
    byGenre: [...genres].sort((a, b) => b[1] - a[1]),
  };
}

/** Shows the reading pace block when there is enough data; otherwise it stays hidden. Never throws. */
function fillPace(listEl) {
  const slot = $('#statsPace', listEl);
  if (!slot) return;
  let lines = [];
  try { lines = paceLines(readingPace(getStore()?.readingLog?.() ?? [], Date.now())); } catch { lines = []; }
  slot.hidden = lines.length === 0;
  slot.innerHTML = lines.length ? blockHTML('Reading pace', `<p>${lines.map(esc).join('</p><p>')}</p><p class="hint">Counted over the last 4 weeks.</p>`) : '';
}

/** Fills the Statistics screen blocks in place using the provided entries snapshot. */
function fillStats(entries = state().entries) {
  const listEl = $('#statsList');
  if (!listEl) return;
  const stats = computeStats(entries);
  /** Replaces the text of one reserved stat slot. */
  const setStat = (sel, value) => {
    const el = $(sel, listEl);
    if (el) el.textContent = String(value);
  };
  setStat('[data-stat="total"]', stats.total);
  setStat('[data-stat="chapters"]', stats.chaptersRead);
  setStat('[data-stat="waiting"]', stats.waitingChapters);
  for (const [k, , count] of stats.byStatus) {
    setStat(`[data-stat-status="${k}"]`, count);
  }
  const genreEl = $('#statsGenres', listEl);
  if (genreEl) genreEl.innerHTML = statsRowsHTML(stats.byGenre);
  fillPace(listEl);
  listEl.removeAttribute('aria-busy');
}

/** Draws the Statistics screen shell with size-reserving placeholders; numbers fill in after first paint. */
export function statsHTML() {
  return headHTML('Statistics', '', true) + '<div class="list stats-list" id="statsList" aria-busy="true">'
    + blockHTML('Library', `<dl id="statsLib">${LIB_PLACEHOLDER}</dl>`)
    + '<div id="statsPace" hidden></div>'
    + blockHTML('By status', `<dl id="statsStatus">${STATUS_PLACEHOLDER}</dl>`)
    + blockHTML('By genre', `<dl id="statsGenres" class="stats-genres">${GENRE_PLACEHOLDER}</dl>`) + '</div>';
}

/** Registers Statistics screen and post-paint computation hooks. */
export function registerStats() {
  if (registered) return;
  registered = true;
  registerScreens({ stats: statsHTML });
  onRenderScreen((screen) => {
    cancelStats?.();
    if (screen === 'stats') cancelStats = afterPaint(() => {
      if (ui.screen === 'stats') fillStats();
    });
  });
  onLeaveScreen((prev) => { if (prev === 'stats') cancelStats?.(); });
}
