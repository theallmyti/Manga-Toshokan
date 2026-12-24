// Loading skeletons shaped like real Library, For You and Search cards while data loads.
// Used by library.js, foryou.js and search.js.

import { esc, times } from './dom.js';

/** Renders 3 placeholder cards matching the real Library card grid and an accessible status announcement. */
export function skeletonHTML() {
  return `<p class="sr" role="status">Loading your library…</p>`
    + times(3, () => `<div class="card surface skel" aria-hidden="true"><div class="book"><i class="bone cover"></i></div><div class="info"><i class="bone" style="height:22px;width:92%"></i><i class="bone" style="height:22px;width:64%"></i><i class="bone" style="height:16px;width:78%"></i><i class="bone" style="height:18px;width:60%;margin-top:auto"></i><i class="bone" style="height:18px;width:40%"></i></div><div class="tiles">${'<i class="bone t"></i>'.repeat(4)}</div></div>`);
}

/** Renders the static three-sheet stack and inactive rail in the same space as the For You deck. */
export function forYouSkeletonHTML(label = 'Looking for new series…') {
  return `<p class="sr" role="status">${esc(label)}</p>`
    + `<div class="swipe-section" data-empty="true" aria-hidden="true">
        <div class="swipe-guide"><p>${esc(label)}</p></div>
        <div class="swipe-area"><div class="swipe-deck">
          <article class="feature surface skel" data-depth="0"><i class="skeleton-art bone"></i>
            <div class="feature-copy"><i class="bone"></i><i class="bone"></i><i class="bone"></i></div>
          </article>
          <article class="feature surface skel" data-depth="1"></article>
          <article class="feature surface skel" data-depth="2"></article>
        </div></div>
        <div class="swipe-rail">
          <button type="button" class="part" aria-disabled="true" disabled>Skip</button>
          <button type="button" class="part" aria-disabled="true" disabled>Undo</button>
          <button type="button" class="part" aria-disabled="true" disabled>Add</button>
        </div>
      </div>`;
}

/** Renders 3 placeholder rows matching Search hit cards while an async search takes over 150 ms. */
export function searchSkeletonHTML() {
  return `<p class="sr" role="status">Searching…</p>`
    + times(3, () => `<article class="hit surface skel" aria-hidden="true"><i class="bone mini"></i><div class="info"><i class="bone" style="height:18px;width:78%"></i><i class="bone" style="height:15px;width:54%"></i></div><i class="bone t hit-btn"></i></article>`);
}
