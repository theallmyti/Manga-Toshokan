// Library select mode: long-press or "Select series" picks cards, then Mark read to latest, Change status or Delete
// run on all of them in one save (store.batch), with one Undo for the whole batch. Android Back leaves it.
// Registered once by start.js; reads and writes ui.select = { ids: Set } (null when not selecting).

import { kept, latestPlan, selectedText, seriesCount, skippedText, toggled } from '../core/select.js';
import { LABELS } from '../core/status.js';
import { buzz } from '../platform/haptics.js';
import { $ } from '../ui/dom.js';
import { openMenu } from '../ui/menu.js';
import { dropChapterSnacks, dropSnack, snack, UNDO_SECONDS } from '../ui/notice.js';
import { btn } from '../ui/card.js';
import { closeAll, openPanel, panelBy, closePanel } from '../ui/panel.js';
import { getStore, render, state, trySave, ui } from '../ui/router.js';
import { visibleEntries } from './library.js';

export const HOLD_MS = 500;
const MOVE_PX = 10;

/** True while Library select mode is on. */
export function selecting() {
  return Boolean(ui.select) && ui.screen === 'library';
}

/** Turns select mode on (optionally with one series picked) and redraws Library, keeping the scroll place. */
export function enterSelect(id = null) {
  if (ui.screen !== 'library') return;
  ui.select = { ids: new Set(id ? [id] : []) };
  render(globalThis.scrollY || 0);
  if (id) buzz(state().settings.vibration);
}

/** Turns select mode off and redraws Library. Returns true when it was on (for Android Back). */
export function leaveSelect() {
  if (!ui.select) return false;
  ui.select = null;
  render(globalThis.scrollY || 0);
  return true;
}

/** Brings the cards, the count and the bottom buttons in line with ui.select without redrawing. */
function paint() {
  const ids = ui.select?.ids;
  if (!ids) return;
  document.querySelectorAll('#list > .card').forEach((card) => {
    if (ids.has(card.dataset.id)) card.dataset.selected = 'true';
    else delete card.dataset.selected;
  });
  const count = $('#selCount');
  if (count) count.textContent = selectedText(ids.size);
  document.querySelectorAll('#selbar button').forEach((b) => { b.disabled = !ids.size; });
}

/** Picks or un-picks one series. */
export function toggleSelect(id) {
  if (!ui.select || !id) return;
  ui.select.ids = toggled(ui.select.ids, id);
  paint();
}

/** The picked series that still exist in Library, in list order. */
function picked() {
  const ids = kept(ui.select?.ids || new Set(), state().entries);
  return state().entries.filter((e) => ids.has(e.id));
}

/** Takes back a whole batch, and only it, in one save. */
async function undoBatch(opIds) {
  await trySave(() => getStore().undoMany(opIds));
  render(globalThis.scrollY || 0);
}

/**
 * Applies the changes in one save, leaves select mode and shows the one Undo snack. text(count) words the result.
 * A failed save changes nothing and only "Could not save" shows. The text never names a series.
 */
async function runBatch(changes, text, sub = '') {
  const opIds = await trySave(() => getStore().batch(changes));
  ui.select = null;
  render(globalThis.scrollY || 0);
  if (opIds === null) return;
  // An older "+1" Undo would now take back part of this batch instead of its own tap.
  if (opIds.length) dropSnack('plus', true);
  const key = 'bulk';
  snack({
    key, text: text(opIds.length), sub, seconds: state().undo?.seconds || UNDO_SECONDS,
    buttons: opIds.length ? [{ label: 'Undo', fn: async () => { dropSnack(key, true); await undoBatch(opIds); } }] : [],
  });
}

/** Sets each picked series to its latest known chapter; says how many had none and were skipped. */
async function markLatest() {
  const { moves, skipped } = latestPlan(picked());
  moves.forEach((m) => dropChapterSnacks(m.id));
  await runBatch(moves.map((m) => ({ type: 'chapter', id: m.id, value: m.chapter })),
    (done) => (done ? `Marked ${seriesCount(done)} read to latest` : 'Nothing to mark'), skippedText(skipped));
}

/** Opens the existing status menu next to the button and applies the choice to every picked series. */
function changeStatusAll(button) {
  openMenu(button, '', async (key) => {
    const list = picked().filter((e) => e.status !== key);
    list.forEach((e) => dropSnack('status-' + e.id, true));
    await runBatch(list.map((e) => ({ type: 'status', id: e.id, status: key })),
      (done) => (done ? `Status is now ${LABELS[key]} for ${seriesCount(done)}` : `Already ${LABELS[key]}`));
  });
}

/** Asks once, with a count and no titles, before the picked series move to Trash. */
function confirmDelete() {
  const n = picked().length;
  if (!n) return;
  openPanel({
    key: 'removeBatch',
    title: `Delete ${seriesCount(n)}?`,
    body: '<p class="text">They move to Trash for 30 days, so you can restore them.</p>',
    foot: `<div class="pair">${btn('panelClose', 'Cancel')}${btn('selectDeleteYes', 'Delete', true)}</div>`,
  });
}

/** Moves every picked series to Trash, then shows one Undo for all of them. */
async function deleteAll() {
  const list = picked();
  for (const e of list) {
    dropChapterSnacks(e.id);
    dropSnack('status-' + e.id, true);
    dropSnack('rec-' + e.id, true);
  }
  await runBatch(list.map((e) => ({ type: 'trash', id: e.id })),
    (done) => (done ? `Deleted ${seriesCount(done)}` : 'Nothing deleted'));
}

/** Long-press on a card starts select mode; while selecting, any tap on a card picks or un-picks it. */
function wireCards() {
  let timer = 0;
  let held = false;
  let x = 0;
  let y = 0;
  /** Stops the pending long-press. */
  const cancel = () => { clearTimeout(timer); timer = 0; };
  const cardOf = (t) => (ui.screen === 'library' ? t?.closest?.('#list > .card') : null);
  document.addEventListener('pointerdown', (e) => {
    held = false;
    cancel();
    if (e.button || ui.select || ui.searching || ui.loading || document.querySelector('dialog[open]')) return;
    const card = cardOf(e.target);
    if (!card) return;
    x = e.clientX; y = e.clientY;
    timer = setTimeout(() => { timer = 0; held = true; enterSelect(card.dataset.id); }, HOLD_MS);
  }, { passive: true });
  document.addEventListener('pointermove', (e) => {
    if (timer && Math.hypot(e.clientX - x, e.clientY - y) > MOVE_PX) cancel();
  }, { passive: true });
  ['pointerup', 'pointercancel', 'scroll'].forEach((n) => document.addEventListener(n, cancel, { passive: true, capture: true }));
  document.addEventListener('contextmenu', (e) => {
    const card = cardOf(e.target);
    if (!card) return;
    e.preventDefault();
    // Android's own long-press can beat the timer: treat it as the same hold.
    if (!ui.select && !held && !ui.searching && !ui.loading && !document.querySelector('dialog[open]')) { cancel(); held = true; enterSelect(card.dataset.id); }
  });
  document.addEventListener('click', (e) => {
    const card = cardOf(e.target);
    if (held) { held = false; if (card) { e.preventDefault(); e.stopImmediatePropagation(); return; } }
    if (!card || !ui.select) return;
    e.preventDefault();
    e.stopImmediatePropagation();
    toggleSelect(card.dataset.id);
    buzz(state().settings.vibration);
  }, true);
}

/** Registers the select-mode actions and the card gestures. */
export function registerSelect(registerActions) {
  registerActions({
    selectStart() { closeAll(() => enterSelect()); },
    selectCancel() { leaveSelect(); },
    selectAll() { if (ui.select) { ui.select.ids = new Set(visibleEntries().map((e) => e.id)); paint(); } },
    selectNone() { if (ui.select) { ui.select.ids = new Set(); paint(); } },
    selectLatest() { if (picked().length) markLatest(); },
    selectStatus(d, el) { if (picked().length) changeStatusAll(el); },
    selectDelete() { confirmDelete(); },
    selectDeleteYes() { closePanel(panelBy('removeBatch'), { force: true }); deleteAll(); },
  });
  wireCards();
}
