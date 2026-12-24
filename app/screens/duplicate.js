// The "Already in your library" panel shown before a series is added twice. Never blocks and never merges.
// Used by edit.js (Add form) and foryou.js (Add to library). Reads the library and Trash through the router.

import { findDuplicate } from '../core/duplicates.js';
import { $, esc } from '../ui/dom.js';
import { closeAll, closePanel, openPanel, panelBy } from '../ui/panel.js';
import { go, render, state, ui } from '../ui/router.js';
import { toCard } from './library.js';

/** Looks for a candidate series in the library and Trash. Input: { title, aliases, url, sources }. Result: { entry, inTrash, why } or null. */
export function duplicateOf(candidate) {
  const { entries, trash } = state();
  return findDuplicate({ entries, trash }, candidate);
}

/** Shows what was found: the title and where it is. Input: { entry, inTrash }. Result: the sentence for the panel. */
export function duplicateText({ entry, inTrash }) {
  return `Already ${inTrash ? 'in Trash' : 'in your library'} as ${entry.title}`;
}

/** Takes the person to the existing series: its card in the Library, or the Trash screen. */
function openExisting({ entry, inTrash }) {
  closeAll();
  if (inTrash) { go('trash'); return; }
  ui.filter = 'all';
  if (ui.screen !== 'library') go('library');
  else render();
  toCard(entry.id);
}

/**
 * Asks before adding a series that is already saved. Input: the match from duplicateOf, and what to do on "Add anyway".
 * "Open it" goes to the existing series; closing the panel adds nothing.
 */
export function duplicatePanel(found, addAnyway) {
  openPanel({
    key: 'duplicate',
    title: found.inTrash ? 'Already in Trash' : 'Already in your library',
    body: `<div class="stack"><p>${esc(duplicateText(found))}</p><button type="button" class="solid" id="dupOpen">Open it</button><button type="button" class="part" id="dupAnyway">Add anyway</button></div>`,
    first: '#dupOpen',
  });
  $('#dupOpen')?.addEventListener('click', () => openExisting(found));
  $('#dupAnyway')?.addEventListener('click', () => {
    closePanel(panelBy('duplicate'), { force: true });
    addAnyway();
  });
}
