// The two bars of Library select mode: the top bar (count, Cancel, All, None) and the bottom action bar.
// Used by screens/library.js; the actions live in screens/library-select.js.

import { selectedText } from '../core/select.js';
import { esc } from '../ui/dom.js';
import { ui } from '../ui/router.js';

/** Top bar: "N selected" with Cancel, All and None. */
export function selectHeadHTML() {
  const n = ui.select?.ids.size ?? 0;
  return `<header class="head veil select-head"><button type="button" class="part" data-act="selectCancel">Cancel</button><h1 tabindex="-1" id="selCount" aria-live="polite">${esc(selectedText(n))}</h1><button type="button" class="part" data-act="selectAll">All</button><button type="button" class="part" data-act="selectNone">None</button></header>`;
}

/** Bottom bar: Mark read to latest, Change status, Delete. Off while nothing is picked. */
export function selectBarHTML() {
  const off = (ui.select?.ids.size ?? 0) ? '' : ' disabled';
  return `<div class="island float" id="selbar" role="toolbar" aria-label="Selected series"><button type="button" class="part" data-act="selectLatest"${off} aria-label="Mark read to latest">To latest</button><button type="button" class="part" data-act="selectStatus"${off} aria-label="Change status">Status</button><button type="button" class="part" data-act="selectDelete"${off}>Delete</button></div>`;
}
