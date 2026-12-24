// Trash screen: 30-day retention countdown via core/trash.js, Restore with Undo, and Delete forever.
// Reads store.get().trash and updates via store.restore() and store.deleteForever().

import { clearsAt, daysLeft } from '../core/trash.js';
import { $, afterPaint, esc, short } from '../ui/dom.js';
import { btn, headHTML } from '../ui/card.js';
import { coverHTML } from '../ui/covers.js';
import { dropChapterSnacks, dropSnack, snack, UNDO_SECONDS } from '../ui/notice.js';
import { closeAll, openPanel } from '../ui/panel.js';
import { FRAME_BUDGET_MS } from './library.js';
import { getStore, onLeaveScreen, onRenderScreen, registerActions, registerScreens, render, state, trySave, ui } from '../ui/router.js';

const TRASH_CARD_EST_PX = 272;
const CLEAR_DATE_FMT = new Intl.DateTimeFormat('en', { day: 'numeric', month: 'short', year: 'numeric' });

let trashEntries = [];
let renderedTrashCount = 0;
let trashRaf = 0;
let cancelTrashFill;
let registered = false;

/** Formats a clear timestamp as e.g. "31 Dec 2026". */
function clearDateText(entry, now) {
  const at = clearsAt(entry);
  const ts = at ?? (now + 30 * 864e5);
  return CLEAR_DATE_FMT.format(new Date(ts));
}

/** Renders one Trash series card. */
function trashCardHTML(s, now = Date.now()) {
  const left = daysLeft(s, now) ?? 30;
  const dateStr = clearDateText(s, now);
  return `<article class="card rec surface" data-id="${esc(s.id)}"><div class="book" data-n="0">${coverHTML(s)}</div><div class="info"><h2 class="title"><span class="clamp">${esc(s.title)}</span></h2><p class="read">Read through ch. <b>${s.chapter}</b></p><p class="why">Cleared in ${left} day${left === 1 ? '' : 's'}, on ${esc(dateStr)}</p></div><div class="tiles two">${btn('restore', 'Restore', true, `data-id="${esc(s.id)}" aria-label="Restore ${esc(s.title)}"`)}${btn('forever', 'Delete forever', false, `data-id="${esc(s.id)}" aria-label="Delete forever: ${esc(s.title)}"`)}</div></article>`;
}

/** Stops any queued background Trash card-chunk append pass. */
function stopTrashChunks() {
  cancelTrashFill?.();
  if (trashRaf && typeof cancelAnimationFrame === 'function') cancelAnimationFrame(trashRaf);
  trashRaf = 0;
}

/** Appends as many pending Trash cards as fit within the per-frame time budget. */
function appendTrashBudget(listEl, budgetMs = FRAME_BUDGET_MS) {
  const now = Date.now();
  const start = typeof performance?.now === 'function' ? performance.now() : now;
  const box = document.createElement('div');
  const nodes = [];
  while (renderedTrashCount < trashEntries.length) {
    box.innerHTML = trashCardHTML(trashEntries[renderedTrashCount], now);
    renderedTrashCount += 1;
    if (box.children?.length) nodes.push(...box.children);
    const elapsed = (typeof performance?.now === 'function' ? performance.now() : Date.now()) - start;
    if (elapsed >= budgetMs) break;
  }
  if (nodes.length) listEl.append(...nodes);
}

/** Keeps the empty state within the mounted Trash screen when there are no cards to show. */
function showEmptyTrash(listEl) {
  $('#trashLead').hidden = true;
  listEl.hidden = true;
  listEl.removeAttribute('aria-busy');
  $('#trashEmpty').hidden = false;
}

/** Streams Trash after its loading shell can paint, preserving room for an existing scroll offset. */
function scheduleTrashChunks(targetScroll = 0) {
  stopTrashChunks();
  const listEl = $('#trashList');
  if (!listEl) return;
  trashEntries = [];
  renderedTrashCount = 0;
  if (targetScroll > 0) listEl.style.minHeight = `${targetScroll + innerHeight}px`;
  /** Appends one batch per frame and clears the reserved space on completion. */
  const step = () => {
    trashRaf = 0;
    appendTrashBudget(listEl, typeof requestAnimationFrame === 'function' ? FRAME_BUDGET_MS : Infinity);
    listEl.style.minHeight = `${trashEntries.length * TRASH_CARD_EST_PX}px`;
    if (renderedTrashCount < trashEntries.length) {
      trashRaf = requestAnimationFrame(step);
    } else {
      listEl.style.minHeight = '';
      listEl.removeAttribute('aria-busy');
    }
  };
  cancelTrashFill = afterPaint(() => {
    trashEntries = state().trash.slice();
    $('.trash-loading', listEl)?.remove();
    if (trashEntries.length) step();
    else showEmptyTrash(listEl);
  });
}

/** Removes one Trash card in place without redrawing remaining cards or losing scroll position. */
function removeTrashCard(id) {
  if (ui.screen !== 'trash') return;
  const listEl = $('#trashList');
  const card = listEl ? $(`.card[data-id="${CSS.escape(id)}"]`, listEl) : null;
  const near = card?.nextElementSibling || card?.previousElementSibling;
  const hadFocus = card?.contains(document.activeElement);
  card?.remove();
  const prevIdx = trashEntries.findIndex((x) => x.id === id);
  if (prevIdx >= 0) {
    trashEntries.splice(prevIdx, 1);
    if (prevIdx < renderedTrashCount) renderedTrashCount = Math.max(0, renderedTrashCount - 1);
  }
  if (prevIdx >= 0 && !trashEntries.length) {
    stopTrashChunks();
    showEmptyTrash(listEl);
  }
  if (hadFocus) ((near && $('[data-act="restore"]', near)) || $('#screen h1'))?.focus({ preventScroll: true });
}

/** Draws the Trash shell with one card-sized placeholder and a reusable empty state. */
export function trashHTML() {
  return headHTML('Trash', '', true)
    + `<p id="trashLead" class="lead-text veil">Series stay here for 30 days.</p>
      <div id="trashList" class="list" aria-busy="true"><div class="surface trash-loading" role="status">Loading Trash…</div></div>
      <div class="surface empty" id="trashEmpty" hidden><p>Trash is empty.</p><p class="muted">Deleted series stay here for 30 days.</p></div>`;
}

/** Opens the Delete forever confirmation dialog naming the series (N26). */
export function foreverPanel(id, o = {}) {
  const s = state().trash.find((x) => x.id === id);
  if (!s) return;
  openPanel({
    key: 'forever',
    title: 'Delete forever?',
    ...o,
    body: `<p class="text">${esc(s.title)} and its chapter cannot be brought back.</p>`,
    foot: `<div class="pair">${btn('panelClose', 'Cancel')}${btn('foreverYes', 'Delete forever', true, `data-id="${esc(id)}"`)}</div>`,
  });
}

/** Registers Trash screen and actions. */
export function registerTrash() {
  if (registered) return;
  registered = true;
  registerScreens({ trash: trashHTML });
  onRenderScreen((screen, targetScroll) => { if (screen === 'trash') scheduleTrashChunks(targetScroll); });
  onLeaveScreen((prev) => {
    if (prev !== 'trash') return;
    stopTrashChunks();
    trashEntries = [];
  });
  registerActions({
    async restore(d) {
      const s = state().trash.find((x) => x.id === d.id);
      if (!s) return;
      const store = getStore();
      const res = await trySave(() => store.restore(d.id));
      if (res === null) return;
      removeTrashCard(s.id);
      snack({
        key: 'back-' + s.id,
        text: 'Restored',
        sub: short(s.title),
        seconds: UNDO_SECONDS,
        buttons: [{
          label: 'Undo',
          fn: async () => {
            dropSnack('back-' + s.id, true);
            dropChapterSnacks(s.id);
            await trySave(() => store.trash(s.id));
            render();
          },
        }],
      });
    },
    forever(d) { foreverPanel(d.id); },
    async foreverYes(d) {
      const res = await trySave(() => getStore().deleteForever(d.id));
      if (res === null) return;
      closeAll(() => {
        removeTrashCard(d.id);
        snack({ key: 'gone', text: 'Deleted forever', seconds: 3 });
      });
    },
  });
}
