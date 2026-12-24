// Add series panel: link-first partial view, full manual entry when expanded.
// Reuses the shared form, validation and link autofill from edit.js.

import { openPanel, panelBy, closePanel } from '../ui/panel.js';
import { registerActions, ui } from '../ui/router.js';
import { askFirst, formHTML, formState } from './edit.js';

/** Opens the Add a series panel; starts with link field and expands to all fields on demand. */
export function addPanel(o = {}) {
  ui.draft = {
    id: '',
    title: '',
    chapter: '',
    url: '',
    genres: [],
    author: '',
    site: '',
    status: 'reading',
    cover: '',
    newCover: '',
    sources: [],
    check: '',
  };
  openPanel({
    key: 'add',
    title: 'Add a series',
    body: formHTML(ui.draft, true),
    expand: 'Enter everything by hand',
    first: '#f-url',
    canClose: askFirst,
    foot: `<button type="submit" form="seriesForm" class="solid">Add to library</button>`,
    footGrow: true,
    ...o,
  });
  ui.before = formState();
}

/** Registers Add panel actions. */
export function registerAdd() {
  registerActions({
    add() { addPanel(); },
    cancelForm() { closePanel(panelBy('add'), { force: true }); },
  });
}
