// Search overlay: results sit right above the keyboard, best match closest to the thumb.
// Delegates query matching to store.search() (core/search.js) and supports blurred private hits.

import { searchChips } from '../core/search.js';
import { safeHref } from '../platform/links.js';
import { $, esc, icon } from '../ui/dom.js';
import { entryMetrics } from '../ui/card.js';
import { coverHTML } from '../ui/covers.js';
import { setKeyboardSearchHook, updateKb } from '../ui/keyboard.js';
import { dropSnack, setNoticeHooks, snack, hasSnack } from '../ui/notice.js';
import { lockPage, say, syncHistory, topPanel } from '../ui/panel.js';
import { byId, getStore, registerActions, state, trySave, ui } from '../ui/router.js';
import { searchSkeletonHTML } from '../ui/skeleton.js';
import { hitText } from './library.js';
import { lockPanel } from './private.js';

const HIT_CHUNK = 16;
export const SEARCH_SKELETON_DELAY_MS = 500;
let searchSeq = 0;
let searchSkelTimer = 0;
/** Why each shown result matched when it was not the title: id to "by <author>" or a genre. */
const whyOf = new Map();

/** Draws the chips under the field: the library's most common kinds and genres. The chosen one is pressed. */
export function showChips() {
  const host = $('#chips');
  if (!host) return;
  const names = searchChips(state().entries);
  if (ui.chip && !names.includes(ui.chip)) names.push(ui.chip);
  host.hidden = !names.length;
  host.innerHTML = names.map((n) => `<button type="button" class="part chip" data-act="searchChip" data-chip="${esc(n)}" aria-pressed="${n === ui.chip}">${esc(n)}</button>`).join('');
}

/** Cancels any pending delayed search skeleton timer. */
function stopSearchSkeleton() {
  clearTimeout(searchSkelTimer);
  searchSkelTimer = 0;
}

/** Formats one public search hit article. */
function hitRowHTML(s) {
  const why = whyOf.get(s.id);
  return `<article class="hit surface" data-hit="${esc(s.id)}">${coverHTML(s, 'mini')}<div><h2 class="title"><a class="open" href="${esc(safeHref(s.url))}" data-act="open" data-id="${esc(s.id)}">${esc(s.title)}</a></h2>${why ? `<p class="why">${esc(why)}</p>` : ''}<p>${hitText(s)}</p></div><button type="button" class="part plus" data-act="plus" data-id="${esc(s.id)}" aria-label="+1 chapter, ${esc(s.title)}">+1</button></article>`;
}

/** Keeps the best search result, closest to the input field, scrolled into view. */
export function showBest() {
  const r = $('#results');
  if (!r) return;
  r.scrollTop = r.scrollHeight;
  const first = $('#hits')?.firstElementChild;
  if (first?.offsetHeight > r.clientHeight && !first.classList.contains('empty')) {
    r.scrollTop += Math.min(0, first.getBoundingClientRect().top - r.getBoundingClientRect().top);
  }
}

/** First time a blurred private title appears in Search, asks whether to keep or hide blurred results. */
export function blurPopup() {
  snack({
    key: 'blur',
    ask: true,
    seconds: 0,
    text: 'Show private titles blurred here?',
    buttons: [
      {
        label: 'Keep',
        fn: async () => {
          dropSnack('blur', true);
          await trySave(() => getStore().setSettings({ blurredSearch: true }));
          $('#searchInput')?.focus();
        },
      },
      {
        label: 'Turn off',
        fn: async () => {
          dropSnack('blur', true);
          await trySave(() => getStore().setSettings({ blurredSearch: false }));
          await showHits();
          $('#searchInput')?.focus();
        },
      },
    ],
  });
}

/** Renders search results using store.search(query) when typing, or unread-first library entries when empty. */
export async function showHits() {
  const seq = ++searchSeq;
  stopSearchSkeleton();
  const host = $('#hits');
  if (!host) return;
  const { entries, privateEntries, settings } = state();
  const trimmed = ui.query.trim();

  let normalHits = [];
  let blurredHits = [];

  whyOf.clear();
  if (!trimmed && !ui.chip) {
    host.removeAttribute('aria-busy');
    normalHits = [...entries].sort((a, b) => (entryMetrics(b).newCount ? 1 : 0) - (entryMetrics(a).newCount ? 1 : 0));
  } else {
    const store = getStore();
    if (store) {
      let pending = true;
      searchSkelTimer = setTimeout(() => {
        searchSkelTimer = 0;
        if (!pending || seq !== searchSeq || !ui.searching) return;
        const curHost = $('#hits');
        if (!curHost) return;
        curHost.setAttribute('aria-busy', 'true');
        curHost.innerHTML = searchSkeletonHTML();
        showBest();
      }, SEARCH_SKELETON_DELAY_MS);
      let results = [];
      try {
        results = await Promise.resolve(store.search(ui.query, { chip: ui.chip || '' }));
      } finally {
        pending = false;
        if (seq === searchSeq) stopSearchSkeleton();
      }
      if (seq !== searchSeq) return;
      for (const hit of results) {
        if (hit.blurred) {
          const priv = privateEntries.find((e) => e.id === hit.id);
          blurredHits.push({ id: hit.id, title: priv?.title || hit.title || 'Private series', cover: priv?.cover || hit.cover || '' });
        } else {
          const entry = byId(hit.id);
          if (entry) {
            normalHits.push(entry);
            if (hit.why) whyOf.set(hit.id, hit.why);
          }
        }
      }
    }
    if (!ui.adult) blurredHits = [];
  }
  showChips();
  host.removeAttribute('aria-busy');

  const firstNormals = normalHits.slice(0, HIT_CHUNK);
  const normalHTML = firstNormals.map(hitRowHTML).join('');
  const blurredHTML = blurredHits.map((s) => `<article class="hit surface"><div class="mini blur">${coverHTML(s, 'mini')}</div><div><h2 class="title"><button type="button" class="open" data-act="lock" aria-label="Private series, locked"><span class="blur" aria-hidden="true">${esc(s.title)}</span></button></h2><p>Private</p></div>${icon('lock')}</article>`).join('');

  host.innerHTML = normalHTML + blurredHTML
    + (normalHits.length || blurredHits.length ? '' : `<div class="surface empty"><p>${trimmed ? `No series called “${esc(trimmed)}”.` : `No series in ${esc(ui.chip)}.`}</p><button type="button" class="part" data-act="searchClear">Clear search</button></div>`);

  if (blurredHits.length && settings.blurredSearch === null && !hasSnack('blur')) blurPopup();
  showBest();

  if (normalHits.length > HIT_CHUNK) {
    let offset = HIT_CHUNK;
    const insertBefore = blurredHits.length ? host.children[firstNormals.length] : null;
    /** Appends remaining search hits in batches of 16 without resetting the bottom scroll position. */
    const step = () => {
      if (seq !== searchSeq || !ui.searching) return;
      const box = document.createElement('div');
      box.innerHTML = normalHits.slice(offset, offset + HIT_CHUNK).map(hitRowHTML).join('');
      offset += HIT_CHUNK;
      while (box.firstElementChild) {
        if (insertBefore && insertBefore.parentElement === host) host.insertBefore(box.firstElementChild, insertBefore);
        else host.append(box.firstElementChild);
      }
      if (offset < normalHits.length && typeof requestAnimationFrame === 'function') requestAnimationFrame(step);
    };
    if (typeof requestAnimationFrame === 'function') requestAnimationFrame(step);
    else while (offset < normalHits.length) step();
  }
  return normalHits.length + blurredHits.length;
}

/** Opens the Search layer and focuses the input inside the same user gesture so the keyboard opens immediately. */
export function startSearch() {
  if (ui.searching) return;
  ui.scroll = scrollY;
  ui.searching = true;
  const layer = $('#search');
  const input = $('#searchInput');
  if (layer) layer.hidden = false;
  if (input) {
    input.value = ui.query;
    input.focus({ preventScroll: true });
  }
  const liveEl = $('#live');
  if (liveEl) liveEl.textContent = '';
  if ($('#screen')) $('#screen').inert = true;
  if ($('#dock')) $('#dock').inert = true;
  if ($('#snackSlot') && $('#snacks')) $('#snackSlot').append($('#snacks'));
  lockPage();
  showHits();
  updateKb();
  syncHistory();
}

/** Closes Search, restoring scroll offset and returning focus to the Search button. */
export function endSearch() {
  if (!ui.searching) return;
  searchSeq += 1;
  stopSearchSkeleton();
  $('#hits')?.removeAttribute('aria-busy');
  ui.searching = false;
  ui.query = '';
  ui.chip = '';
  dropSnack('blur', true);
  if ($('#search')) $('#search').hidden = true;
  if ($('#screen')) $('#screen').inert = false;
  if ($('#dock')) $('#dock').inert = false;
  if ($('#live') && $('#snacks')) $('#live').before($('#snacks'));
  lockPage();
  updateKb();
  scrollTo(0, ui.scroll);
  $('#searchOpen')?.focus({ preventScroll: true });
}

/** Connects Search listeners and actions. */
export function registerSearch() {
  ui.endSearch = endSearch;
  setKeyboardSearchHook(() => { if (ui.searching) showBest(); });
  setNoticeHooks({
    onAskChange: () => { if (ui.searching) showBest(); },
    onAnnounce: (text) => say(text),
  });

  registerActions({
    searchOpen() { startSearch(); },
    searchClose() { endSearch(); },
    searchRefresh() { showHits(); },
    searchChip(d) {
      ui.chip = ui.chip === d.chip ? '' : d.chip;
      showHits();
      $('#searchInput')?.focus();
    },
    searchClear() {
      ui.query = '';
      const input = $('#searchInput');
      if (input) {
        input.value = '';
        input.focus();
      }
      showHits();
    },
  });

  const field = $('#searchInput');
  if (field) {
    field.addEventListener('input', async () => {
      ui.query = field.value;
      const total = await showHits();
      if (typeof total === 'number') say(`${total} series`);
    });
    field.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' && field.value.trim() === '..' && ui.adult) {
        endSearch();
        lockPanel();
      }
    });
  }
  $('#search')?.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && !topPanel()) {
      e.preventDefault();
      endSearch();
      return;
    }
    if (e.key === 'Tab' && ui.searching && !topPanel()) {
      const layer = $('#search');
      if (!layer) return;
      const list = [...layer.querySelectorAll('a[href], button:not(:disabled), input:not(:disabled), [tabindex]:not([tabindex="-1"])')]
        .filter((el) => !el.hidden && !el.closest('[hidden]') && (el.offsetWidth > 0 || el.offsetHeight > 0 || el.getClientRects?.().length));
      if (!list.length) return;
      const first = list[0];
      const last = list[list.length - 1];
      if (e.shiftKey && (document.activeElement === first || !layer.contains(document.activeElement))) {
        e.preventDefault();
        last.focus();
      } else if (!e.shiftKey && document.activeElement === last) {
        e.preventDefault();
        first.focus();
      }
    }
  });
}
