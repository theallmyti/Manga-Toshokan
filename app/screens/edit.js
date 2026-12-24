// Edit series panel and shared Add/Edit form, validation (core/chapters.js + links.js), link autofill and unsaved guard.
// Used by both Edit and Add; reads and writes through store.edit() and store.add().

import { parseChapter } from '../core/chapters.js';
import { isSafeUrl } from '../platform/links.js';
import { $, cssUrl, esc, icon, short } from '../ui/dom.js';
import { linkProblem, savedCover, textProblems } from '../ui/limits.js';
import { CHECK_LABELS, entryMetrics, fieldError, fieldHTML, formatSourceSummary, replaceCard, statusHTML } from '../ui/card.js';
import { coverHTML, coverSrc } from '../ui/covers.js';
import { dropChapterSnacks, dropSnack, snack, UNDO_SECONDS } from '../ui/notice.js';
import { closeAll, closePanel, openPanel, panelBy, say, settle, syncHistory } from '../ui/panel.js';
import { duplicateOf, duplicatePanel } from './duplicate.js';
import { confirmRemove, lookedPanel, matchesActiveFilter, toCard } from './library.js';
import { byId, getStore, go, registerActions, render, state, trySave, ui } from '../ui/router.js';

const FIELDS = ['url', 'read', 'title', 'author', 'genres', 'saved'];

/** Builds the cover hero block with ambient background art, cover preview and action pills. */
export function heroHTML(s, isNew) {
  const art = coverSrc(s.cover);
  const sources = s.sources || [];
  const buttons = (s.newCover ? `<button type="button" class="part" data-act="covers" data-id="${esc(s.id)}">${icon('image', true)}New cover available</button>` : '')
    + (sources.length > 1 ? `<button type="button" class="part" data-act="sources" data-id="${esc(s.id)}">Sources (${sources.length})</button>` : '');
  const cover = art ? coverHTML(s) : `<div class="cover dead">${icon('noimage')}<span>${isNew ? 'No cover yet' : 'Cover did not load'}</span></div>`;
  return `<div class="ed-hero">${art ? `<div class="ed-amb" style="background-image:url('${cssUrl(art)}')"></div>` : ''}<div class="ed-cover">${cover}</div>${buttons ? `<div class="ed-btns">${buttons}</div>` : ''}</div>`;
}

/** Summarizes source chapter sightings or current check/last-checked state via core checkState. */
export function sourceText(s) {
  return formatSourceSummary(s);
}

/** Builds the Add/Edit form HTML. Partial Edit shows chapter, status and link; partial Add shows link first. */
export function formHTML(s, isNew) {
  const genresVal = Array.isArray(s.genres) ? s.genres.join(', ') : String(s.genres || '');
  const link = fieldHTML('url', 'Reading link', s.url, 'inputmode="url" spellcheck="false" placeholder="https://inkharbor.example/series…"');
  const fill = isNew
    ? `<div class="pair gap-b"><button type="button" class="solid" data-act="fill">Find details</button><button type="button" class="part" data-act="cancelForm">Cancel</button></div>`
    : `<div class="grow" hidden><button type="button" class="part wide-btn gap-b" data-act="fill">Fill details</button></div>`;
  const details = `${fieldHTML('title', 'Title', s.title)}${fieldHTML('author', 'Author', s.author)}${fieldHTML('genres', 'Genres', genresVal)}`;
  const progress = `<div class="cols">${fieldHTML('read', 'Chapter read', s.chapter === '' ? '' : String(s.chapter ?? ''), 'inputmode="decimal"', 'big')}<div class="field"><span class="label" id="statusLabel">Status</span><button type="button" class="choice" id="draftStatus" data-act="status" aria-haspopup="menu" aria-labelledby="statusLabel draftStatus">${statusHTML(s.status)}</button></div></div>`;
  const site = `<p class="hint gap-b" id="sourceText">${esc(sourceText(s))}</p>${fieldHTML('saved', 'Saved reading site', s.site)}`;
  const end = isNew ? '' : `<div class="pair gap-b"><button type="button" class="part" data-act="checkNow" data-id="${esc(s.id)}">Check now</button><button type="button" class="part" data-act="removeForm" data-id="${esc(s.id)}">${icon('trash', true)}Delete</button></div>`;
  const note = `<p class="hint gap-b" id="fillHint"></p>`;
  return `<form id="seriesForm" novalidate>
    <div class="grow" hidden id="hero">${heroHTML(s, isNew)}</div>
    ${isNew ? `${link}${fill}${note}<div class="grow" hidden>${details}${progress}${site}</div>` : `${progress}${link}${fill}${note}<div class="grow" hidden>${details}${site}${end}</div>`}
  </form>`;
}

/** Captures current form input values as a comparable string for dirty-checking. */
export function formState() {
  if (!$('#seriesForm') || !ui.draft) return '';
  return JSON.stringify([...FIELDS.map((n) => $(`#f-${n}`)?.value.trim()), ui.draft.status]);
}

/** True when an open Add or Edit form has unsaved user edits. */
export function isFormDirty() {
  return Boolean(panelBy('edit') || panelBy('add')) && formState() !== ui.before;
}

/** Prevents closing a dirty Add/Edit form directly, opening the Save/Discard confirmation first. */
export function askFirst(p) {
  if (!isFormDirty()) return true;
  leavePanel(p);
  return false;
}

/** Opens the unsaved-changes confirmation dialog before leaving Add or Edit. */
export function leavePanel(form, next) {
  openPanel({
    key: 'leave',
    title: form.key === 'add' ? 'Leave this series?' : 'Save your changes?',
    body: `<div class="stack">${form.key === 'add' ? '' : '<button type="button" class="solid" id="leaveSave">Save changes</button>'}<button type="button" class="part" id="leaveDrop">Discard</button><button type="button" class="part" data-act="panelClose">Keep editing</button></div>`,
  });
  /** Discards edits and continues any pending navigation. */
  const done = () => {
    closePanel(panelBy('leave'), { force: true });
    closePanel(form, { force: true });
    if (next) closeAll(next);
  };
  $('#leaveDrop')?.addEventListener('click', done);
  $('#leaveSave')?.addEventListener('click', async () => {
    closePanel(panelBy('leave'), { force: true });
    const saved = await saveForm();
    if (saved && next) closeAll(next);
  });
}

/** Opens the Edit panel for one series from store. */
export function editPanel(id, o = {}) {
  const s = byId(id);
  if (!s) return;
  dropSnack('status-' + id, true);
  ui.draft = { ...s, genres: [...(s.genres || [])], sources: [...(s.sources || [])] };
  // What the form showed when it opened. Save compares with this, so a sync meanwhile is not overwritten (R19).
  ui.base = {
    id: s.id,
    url: String(s.url || '').trim(),
    chapter: s.chapter,
    title: String(s.title || '').trim(),
    author: String(s.author || '').trim(),
    genres: (s.genres || []).map((g) => g.trim()).filter(Boolean),
    status: s.status,
    site: String(s.site || '').trim(),
  };
  openPanel({
    key: 'edit',
    title: short(s.title),
    body: formHTML(ui.draft, false),
    expand: 'Show all details',
    canClose: askFirst,
    foot: `<button type="submit" form="seriesForm" class="solid">Save changes</button>`,
    ...o,
  });
  ui.before = formState();
}

/** Validates and saves the Add/Edit form via store.edit() or store.add(). A series already saved asks first; anyway skips that question. */
export async function saveForm({ anyway = false } = {}) {
  const p = panelBy('edit') || panelBy('add');
  if (!p || !ui.draft) return false;
  /** Reads and trims a named input field. */
  const val = (n) => $(`#f-${n}`)?.value.trim() || '';
  const urlVal = val('url');
  const read = parseChapter(val('read'));
  const genres = val('genres').split(',').map((g) => g.trim()).filter(Boolean);
  const existing = ui.draft.id ? byId(ui.draft.id) : null;
  const base = existing && ui.base?.id === existing.id ? ui.base : existing;
  /** True for a new series, or when the owner changed this value, so old data never blocks another edit. */
  const typed = (value, old) => !base || JSON.stringify(value) !== JSON.stringify(old);
  const tooBig = textProblems({
    ...(typed(val('title'), base?.title) && { title: val('title') }),
    ...(typed(val('author'), base?.author || '') && { author: val('author') }),
    ...(typed(genres, base?.genres || []) && { genres }),
    ...(typed(val('saved'), base?.site || '') && { saved: val('saved') }),
  });

  const problems = {
    url: isSafeUrl(urlVal) && /^https?:\/\/\S+\.\S+/i.test(urlVal)
      ? (typed(urlVal, base?.url) ? linkProblem(urlVal) : '')
      : 'Paste the full link, starting with https://',
    title: val('title') ? (tooBig.title || '') : 'Type a title.',
    author: tooBig.author || '',
    genres: tooBig.genres || '',
    saved: tooBig.saved || '',
    read: read === null ? 'Type a chapter number, such as 12.' : '',
  };
  Object.entries(problems).forEach(([n, text]) => fieldError(n, text));
  const bad = Object.keys(problems).find((n) => problems[n]);
  if (bad) {
    const inside = $(`#f-${bad}`)?.closest('.grow');
    if (inside && p.stage !== 'full') { settle(p, 'full'); syncHistory(); }
    $(`#f-${bad}`)?.focus();
    return false;
  }

  const d = ui.draft;
  const knownSites = state().settings.sites || [];
  const matchedSite = knownSites.find((k) => {
    try { return new URL(urlVal).hostname === new URL(k.url).hostname; } catch { return false; }
  });
  const hostName = (() => { try { return new URL(urlVal).hostname; } catch { return ''; } })();
  const site = val('saved') && val('saved') !== d.site ? val('saved') : (matchedSite?.name || d.site || hostName);
  const store = getStore();

  if (existing) {
    const titleVal = val('title');
    const authorVal = val('author');
    const patch = {};
    if (urlVal !== base.url) patch.url = urlVal;
    if (read !== base.chapter) patch.chapter = read;
    if (titleVal !== base.title) patch.title = titleVal;
    if (authorVal !== (base.author || '')) patch.author = authorVal;
    if (JSON.stringify(genres) !== JSON.stringify(base.genres || [])) patch.genres = genres;
    if (d.status !== base.status) patch.status = d.status;
    if ((patch.url !== undefined || val('saved') !== (base.site || '')) && site !== (existing.site || '')) patch.site = site;

    if (!Object.keys(patch).length) {
      closePanel(p, { force: true });
      toCard(existing.id);
      return true;
    }
    const res = await trySave(() => store.edit(existing.id, patch));
    if (res === null) return false;
    if (patch.chapter !== undefined) dropChapterSnacks(existing.id);
    const updated = byId(existing.id);
    closePanel(p, { force: true });
    if (ui.screen !== 'library' || !updated || !matchesActiveFilter(updated) || !replaceCard(updated)) render();
    toCard(existing.id);
    snack({ key: 'saved', text: 'Saved', sub: updated?.private ? '' : short(titleVal), seconds: 3 });
    return true;
  }

  const newData = {
    title: val('title'),
    aliases: [],
    author: val('author'),
    genres,
    status: d.status,
    season: null,
    url: urlVal,
    site,
    cover: savedCover(d.cover),
    newCover: '',
    chapter: read,
    sources: [],
    known: [],
    check: '',
  };
  if (!anyway) {
    const found = duplicateOf(newData);
    if (found) {
      duplicatePanel(found, () => saveForm({ anyway: true }));
      return false;
    }
  }
  const created = await trySave(() => store.add(newData));
  if (created === null) return false;
  const addedId = typeof created === 'string' ? created : (created?.id || '');
  closePanel(p, { force: true });
  ui.filter = 'all';
  if (ui.screen !== 'library') go('library');
  else { render(); scrollTo(0, 0); }
  if (addedId) toCard(addedId);
  snack({
    key: 'rec-' + (addedId || 'new'),
    text: 'Added',
    sub: short(newData.title),
    seconds: state().undo?.seconds || UNDO_SECONDS,
    buttons: [{
      label: 'Undo',
      fn: async () => {
        dropSnack('rec-' + (addedId || 'new'), true);
        if (addedId) dropChapterSnacks(addedId);
        await trySave(() => store.undo());
        render();
      },
    }],
  });
  return true;
}

/** Fills form fields from the pasted reading link without saving; user always confirms. */
export async function fillFromLink() {
  const p = panelBy('edit') || panelBy('add');
  const urlInput = $('#f-url');
  if (!p || !urlInput) return;
  const url = urlInput.value.trim();
  if (!isSafeUrl(url) || !/^https?:\/\/\S+\.\S+/i.test(url)) {
    fieldError('url', 'Paste the full link, starting with https://');
    urlInput.focus();
    return;
  }
  fieldError('url', '');
  if (typeof ui.autofillLink === 'function') {
    const out = await ui.autofillLink(url, state().settings.sites || []);
    const filled = out?.draft || out?.match;
    const unsure = out?.status === 'needs_matching' && Boolean(filled);
    if ((out?.status === 'filled' || out?.status === 'found' || unsure) && filled) {
      if (filled.title) $('#f-title').value = filled.title;
      if (filled.genres) $('#f-genres').value = Array.isArray(filled.genres) ? filled.genres.join(', ') : String(filled.genres || '');
      if (filled.author) $('#f-author').value = filled.author;
      if (filled.site) $('#f-saved').value = filled.site;
      if (!ui.draft.id && filled.cover) {
        ui.draft.cover = filled.cover;
        const hero = $('#hero');
        if (hero) hero.innerHTML = heroHTML(ui.draft, true);
      }
      const hint = $('#fillHint');
      if (hint) hint.textContent = unsure ? 'Not sure this is right: only the words in the link were used. Check before saving.' : 'Is this right? Check the details before you save.';
      if (p.stage !== 'full') { settle(p, 'full'); syncHistory(); }
      say('Details filled in. Check them before you save.');
      return;
    }
    if (out?.status === 'missing') {
      lookedPanel('Nothing found', 'No details were found for this link. Looked at:');
      return;
    }
    if (out?.status === 'invalid_url') {
      fieldError('url', out.message || 'Paste the full link, starting with https://');
      urlInput.focus();
      return;
    }
    if (['ambiguous', 'needs_matching', 'blocked', 'failed'].includes(out?.status)) {
      const hint = $('#fillHint');
      if (hint) {
        hint.textContent = (out.status === 'ambiguous' || out.status === 'needs_matching')
          ? 'More than one match was found. Check details before saving.'
          : (out.message || 'Could not check that link right now.');
      }
      if (p.stage !== 'full') { settle(p, 'full'); syncHistory(); }
      return;
    }
  }
  let hostname = '';
  try { hostname = new URL(url).hostname; } catch { hostname = ''; }
  const sites = state().settings.sites || [];
  const known = sites.find((s) => {
    try { return new URL(s.url).hostname === hostname; } catch { return false; }
  });
  const slug = url.replace(/[?#].*$/, '').replace(/\/+$/, '').split('/').slice(3).pop() || '';
  if (!known || !slug) {
    lookedPanel('Nothing found', 'No details were found for this link. Looked at:');
    return;
  }
  const allKnown = state().entries.concat(ui.suggestions);
  const same = allKnown.find((s) => s.id === slug || s.url === url);
  if (!ui.draft.id && same && byId(same.id)) {
    fieldError('url', 'This series is already in your library.');
    urlInput.focus();
    return;
  }
  $('#f-title').value = same ? same.title : slug.replace(/[-_]+/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase());
  if (same) {
    $('#f-genres').value = Array.isArray(same.genres) ? same.genres.join(', ') : String(same.genres || '');
    $('#f-author').value = same.author || '';
  }
  $('#f-saved').value = known.name;
  if (!ui.draft.id) {
    ui.draft.cover = same ? same.cover : '';
    const hero = $('#hero');
    if (hero) hero.innerHTML = heroHTML(ui.draft, true);
  }
  const hint = $('#fillHint');
  if (hint) hint.textContent = 'Is this right? Check the details before you save.';
  if (p.stage !== 'full') { settle(p, 'full'); syncHistory(); }
  say('Details filled in. Check them before you save.');
}

/** Registers Edit actions and form submit/paste listeners. */
export function registerEdit() {
  registerActions({
    edit(d) { editPanel(d.id); },
    fill() { fillFromLink(); },
    removeForm(d) { confirmRemove(d.id); },
    manual(d, el) {
      closePanel(el.closest('dialog.panel')?.panel, { force: true });
      const form = panelBy('add') || panelBy('edit');
      if (form) { settle(form, 'full'); syncHistory(); $('#f-title')?.focus(); }
      else editPanel(d.id, { full: true, first: '#f-read' });
    },
  });

  document.addEventListener('submit', (e) => {
    if (e.target.id !== 'seriesForm') return;
    e.preventDefault();
    if (panelBy('add')?.stage === 'partial') fillFromLink();
    else saveForm();
  });
  document.addEventListener('paste', (e) => {
    if (e.target.id === 'f-url') setTimeout(() => { if (panelBy('add')) fillFromLink(); }, 0);
  });
}
