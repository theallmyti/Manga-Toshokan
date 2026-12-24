// Reading flow for the in-app reader: which page to open, the sheet's "Mark as read" button and the snackbar after closing.
// Used by screens/library.js (openSeries). Everything is injected, so tests need no phone; nothing leaves the device.

import { isSearchPage, linkToSave, openOrder } from '../core/find-link.js';
import { comixMirrors, readingLinks } from '../core/reading-links.js';
import { guessChapter, nextChapter, parseLastPages, readerSeries, rememberPage, suggestChapter } from '../core/reader-tracking.js';
import { LABELS } from '../core/status.js';

/** Highest chapter the reader's Set chapter dialog may save. */
export const MAX_SET_CHAPTER = 100000;

/** True for a chapter number the Set chapter dialog may save: finite, not negative, at most MAX_SET_CHAPTER. */
export function validSetChapter(value) {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0 && value <= MAX_SET_CHAPTER;
}

/** Storage key for the map of series id to last page address (no titles, at most 200 entries). */
export const LAST_PAGES_KEY = 'reader:lastPages:v1';

/**
 * Builds the reader flow.
 * deps: mode() returns 'app' or 'browser'; canRead() says whether the reader exists; open(url, handlers) shows it;
 * setSeries(details) updates the sheet's saved chapter and detected chapter; savedChapter(id) gives the saved chapter; status(id) (optional) gives its status; markRead(id, chapter) saves it
 * through the normal store call (the same one the Library's Set chapter panel uses, so Set chapter in the reader reuses it) and returns false when the save failed; askMark(entry, chapter) shows the snackbar; sourcesOf(id) (optional) gives the series' saved sources and saveLink(id, { site, url }) (optional) saves a found Comix or Aqua Manga link with its Undo snackbar; storage { get, set } is optional text storage.
 * Result: { read(entry) } where read resolves true when the reader showed the series and false when the caller should
 * open the phone browser instead.
 */
export function createReaderFlow(deps) {
  let pages = null;

  /** Loads the remembered pages once; a broken or missing value starts empty. */
  async function loadPages() {
    if (pages) return pages;
    let text = null;
    try { text = await deps.storage?.get?.(LAST_PAGES_KEY); } catch { /* start empty */ }
    pages = parseLastPages(text);
    return pages;
  }

  /** Remembers the newest page for a series and writes the map; a failed write only loses the shortcut. */
  async function remember(id, url) {
    pages = rememberPage(await loadPages(), id, url);
    try { await deps.storage?.set?.(LAST_PAGES_KEY, JSON.stringify(pages)); } catch { /* shortcut only */ }
  }

  /** True when two addresses are on the same site, so a remembered page only stands in for a link on that site. */
  function sameHost(a, b) {
    try { return new URL(a).hostname === new URL(b).hostname; } catch { return false; }
  }

  /**
   * Opens a series in the reader. Returns false when the reader is off or cannot open any link.
   * options.urls: open exactly these links (a source the person picked) instead of the series' best links.
   */
  async function read(entry, options = {}) {
    if (!entry || deps.mode() !== 'app' || !deps.canRead()) return false;
    const picked = Array.isArray(options.urls) ? options.urls.filter((u) => typeof u === 'string' && /^https?:\/\//i.test(u)) : null;
    const tracked = !entry.private;
    // A tracked series with no Comix link opens Comix's search page, where the person taps the series; its link is then saved.
    const links = picked ? picked.map((url) => ({ url })) : (tracked ? openOrder(entry).map((url) => ({ url })) : readingLinks(entry));
    if (!links.length) return false;
    const saved = tracked ? (await loadPages())[entry.id] : '';
    const last = saved && !isSearchPage(saved) && (!picked || sameHost(saved, picked[0])) ? saved : '';
    // A remembered comix.to page opens on a live Comix domain; then the series' links, without repeats.
    const candidates = [...new Set([...(last ? comixMirrors(last) : []), ...links.map((l) => l.url)])];

    /** The entry as the store holds it now (saved chapter and status change while reading). */
    const current = () => ({ ...entry, chapter: deps.savedChapter(entry.id), status: deps.status?.(entry.id) ?? entry.status });

    let offered = null; // newer chapter the sheet's button currently offers
    let best = null;    // highest chapter detected in this session
    let marking = false;
    let linkOffered = false; // the found-link snackbar is shown once per reader session

    /** Looks at a new page: remembers it and offers a chapter only when it is a chapter above the saved one. */
    const onPage = ({ url, title }) => {
      if (!tracked) return;
      if (!isSearchPage(url)) remember(entry.id, url);
      if (!linkOffered && deps.saveLink) {
        const found = linkToSave({ ...entry, sources: deps.sourcesOf?.(entry.id) ?? entry.sources }, { url, title });
        if (found) { linkOffered = true; Promise.resolve(deps.saveLink(entry.id, found)).catch(() => { linkOffered = false; }); }
      }
      const chapter = suggestChapter(guessChapter(url, title), deps.savedChapter(entry.id));
      if (chapter !== null && (best === null || chapter > best)) best = chapter;
      if (chapter !== offered) {
        offered = chapter;
        deps.setSeries(readerSeries(current(), LABELS, chapter));
      }
    };

    /** The sheet's button was tapped: saves the offered chapter (or saved + 1) once through the store, then refreshes the sheet. */
    const onMark = async (chapter) => {
      if (!tracked || marking) return;
      if (chapter !== offered && chapter !== nextChapter(deps.savedChapter(entry.id))) return;
      marking = true;
      try {
        if (await deps.markRead(entry.id, chapter) === false) return; // save failed: keep the sheet so a retry is one tap
        offered = null;
        deps.setSeries(readerSeries(current(), LABELS, null));
      } finally {
        marking = false;
      }
    };

    /** The sheet's "Set chapter" dialog: saves exactly the typed chapter through the Library's set-chapter store call. Private series never track. */
    const onSet = async (chapter) => {
      if (!tracked || marking || !validSetChapter(chapter)) return;
      marking = true;
      try {
        if (await deps.markRead(entry.id, chapter) === false) return; // save failed: the dialog can be opened again
        offered = null;
        deps.setSeries(readerSeries(current(), LABELS, null));
      } finally {
        marking = false;
      }
    };

    for (const [i, url] of candidates.entries()) {
      // fallbacks: the reader tries these itself when this site does not answer at all (site down or blocked).
      const res = await deps.open(url, { onPage, onMark, onSet, series: readerSeries(current(), LABELS, null), fallbacks: candidates.slice(i + 1) });
      if (!res?.opened) continue;
      if (tracked && res.url && !isSearchPage(res.url)) await remember(entry.id, res.url);
      const higher = suggestChapter(best, deps.savedChapter(entry.id));
      if (tracked && higher !== null) deps.askMark(entry, higher);
      return true;
    }
    return false;
  }

  return { read };
}
