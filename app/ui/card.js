// Shared UI building blocks: series cards, headers, segmented choices, form fields, lists and animations.
// Uses core/chapters.js and core/status.js directly so no rule is duplicated.

import { checkState, compareSites, countNew, newLabel } from '../core/chapters.js';
import { LABELS } from '../core/status.js';
import { safeHref } from '../platform/links.js';
import { $, calm, esc, icon, statusIcon } from './dom.js';
import { bookHTML, leaves } from './covers.js';
import { syncPills } from './micro.js';

export const CHECK_LABELS = {
  failed: 'Could not check',
  match: 'Needs matching',
  missing: 'Could not find',
};

const CHECK_REASON_TEXT = {
  bot_check: 'Site asked for browser verification.',
  http_403: 'Site blocked automatic checks.',
  rate_limited: 'Site asked us to slow down.',
  timeout: 'Site did not answer in time.',
  network: 'Site did not answer in time.',
  parse_error: 'Could not read the chapter list from this page.',
  no_chapters: 'Could not read the chapter list from this page.',
  match: 'More than one series matched this title.',
};

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

/** Formats a real source check timestamp as "Not checked yet" or "Last checked 18 Nov". */
export function formatCheckedAt(checkedAt) {
  if (!Number.isFinite(checkedAt) || checkedAt <= 0) return 'Not checked yet';
  const d = new Date(checkedAt);
  return `Last checked ${d.getDate()} ${MONTHS[d.getMonth()]}`;
}

/** Formats an attempt in local time, including attempts that did not return chapters. */
export function formatAttemptAt(at) {
  if (!Number.isFinite(at)) return '';
  const d = new Date(at);
  const time = d.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' }).replace(/\s/g, '\u00a0');
  return `Last attempted ${d.getDate()}\u00a0${MONTHS[d.getMonth()]} at ${time}`;
}

/** Describes a saved reason using only the sites recorded by the checker. Returns plain text. */
export function checkReasonText(entry, reason) {
  if (reason === 'not_found' || (!reason && entry.check === 'missing')) {
    const sites = [...new Set((entry.tried ?? []).map(({ site }) => site))];
    return `Series not found on checked sites${sites.length ? ` (${sites.join(', ')})` : ''}.`;
  }
  if (Object.hasOwn(CHECK_REASON_TEXT, reason)) return CHECK_REASON_TEXT[reason];
  return entry.check === 'match' ? CHECK_REASON_TEXT.match : '';
}

/** Computes display chapter metrics and core checkState from a store entry. */
export function entryMetrics(entry, now = Date.now()) {
  const chapter = Number.isFinite(entry?.chapter) ? entry.chapter : 0;
  const cmp = compareSites(entry?.sources || []);
  const highest = Number.isFinite(entry?.highest) ? entry.highest : (cmp.highest ?? 0);
  const rawNew = Number.isFinite(entry?.newCount)
    ? entry.newCount
    : countNew(chapter, entry?.known || [], cmp.highest);
  const status = checkState(
    entry?.check
      ? { ...entry, newCount: 0 }
      : (Number.isFinite(entry?.newCount) ? entry : { ...entry, newCount: rawNew }),
    now,
  );
  const newCount = status.state === 'new' ? rawNew : 0;
  const disagree = typeof entry?.disagree === 'boolean' ? entry.disagree : cmp.disagree;
  return {
    chapter,
    highest,
    newCount,
    disagree,
    sites: cmp.sites,
    check: status.state,
    checkedAt: status.checkedAt,
    fresh: status.fresh,
    lastAttemptAt: status.lastAttemptAt,
    reason: status.reason,
  };
}

/** Formats source summary copy for Edit and check-feedback lines using core checkState. */
export function formatSourceSummary(entry, now = Date.now()) {
  const m = entryMetrics(entry, now);
  let summary = '';
  if (Object.hasOwn(CHECK_LABELS, m.check)) {
    summary = `${CHECK_LABELS[m.check]}. ${checkReasonText(entry, m.reason)}`.trimEnd();
  } else if (m.sites.length) {
    const prefix = m.disagree ? 'Sources differ: ' : 'Newest: ';
    const sitesText = m.sites.map((x) => `${x.site} Ch. ${x.chapter}`).join(', ');
    summary = m.check === 'unchecked' ? `${prefix}${sitesText} · ${formatCheckedAt(m.checkedAt)}` : `${prefix}${sitesText}`;
  } else if (entry?.id) {
    summary = m.lastAttemptAt === null ? formatCheckedAt(m.checkedAt) : 'No successful check yet';
  }
  return [summary, formatAttemptAt(m.lastAttemptAt)].filter(Boolean).join(' · ');
}

/** Returns the site with the highest chapter; the user's saved site wins ties. */
export function topSite(entry) {
  const sites = (entry?.sources || []).filter((s) => Number.isFinite(s.chapter));
  if (!sites.length) return entry?.site || '';
  const sorted = [...sites].sort((a, b) => b.chapter - a.chapter || (b.site === entry.site ? 1 : 0) - (a.site === entry.site ? 1 : 0));
  return sorted[0].site;
}

/** Draws the chapter status line of a card using core checkState: new, failed/match/missing, up to date, or unchecked. */
export function newsHTML(entry, now = Date.now()) {
  const { chapter, highest, newCount, check, checkedAt, lastAttemptAt, reason } = entryMetrics(entry, now);
  if (check === 'new') {
    return `<button type="button" class="news" data-act="news" data-id="${esc(entry.id)}"><strong>${esc(newLabel(newCount))}</strong><span class="muted">Ch. ${highest}</span></button>`;
  }
  const lastCheck = checkedAt === null && lastAttemptAt !== null ? 'No successful check yet' : formatCheckedAt(checkedAt);
  const dateLabel = esc(lastCheck).replace(/(\d{1,2} [A-Z][a-z]{2})$/, '<span class="nowrap">$1</span>');
  if (Object.hasOwn(CHECK_LABELS, entry.check)) {
    const label = CHECK_LABELS[check] || dateLabel;
    const detail = checkReasonText(entry, reason);
    return `<button type="button" class="news" data-act="checkInfo" data-id="${esc(entry.id)}"><span class="plain">${icon('alert', true)}<span>${label}</span></span>${detail ? `<span class="check-reason muted">${esc(detail)}</span>` : ''}</button>`;
  }
  if (check === 'uptodate') {
    return `<p class="news"><span class="plain">${icon('check', true)}<span>Up to date</span></span><span class="muted">Ch. ${Math.max(highest, chapter)}</span></p>`;
  }
  const chText = checkedAt !== null && Number.isFinite(highest) && highest > 0 ? `<span class="muted">Ch. ${Math.max(highest, chapter)}</span>` : '';
  return `<p class="news"><span class="plain"><span>${dateLabel}</span></span>${chText}</p>`;
}

/** Renders the inside of a status label pill. */
export function statusHTML(statusKey) {
  const label = LABELS[statusKey] || LABELS.reading;
  return `${icon(statusIcon(statusKey), true)}<span>${esc(label)}</span>${icon('down', true)}`;
}

/** Renders one series card: cover with unread leaves, title link, progress, status and 4 tiles.
 * In Private the last tile moves the series out instead of deleting it, and +1 shows no title. */
export function cardHTML(entry, { inPrivate = false, selected = false } = {}) {
  const t = esc(entry.title);
  const { chapter, newCount } = entryMetrics(entry);
  const label = LABELS[entry.status] || LABELS.reading;
  return `<article class="card surface" data-id="${esc(entry.id)}"${selected ? ' data-selected="true"' : ''}>
    <span class="pick" aria-hidden="true"></span>
    ${bookHTML(entry, newCount)}
    <div class="info">
      <h2 class="title"><a class="open" href="${esc(safeHref(entry.url))}" data-act="open" data-id="${esc(entry.id)}"><span class="clamp">${t}</span></a></h2>
      <p class="read">Read through ch. <b>${chapter}</b></p>
      <button type="button" class="status" data-act="status" data-id="${esc(entry.id)}" aria-haspopup="menu" aria-label="Status: ${esc(label)}. Change it for ${t}">${statusHTML(entry.status)}</button>
      <div class="news-slot">${newsHTML(entry)}</div>
    </div>
    <div class="tiles">
      <button type="button" class="part tile plus" data-act="${inPrivate ? 'hiddenPlus' : 'plus'}" data-id="${esc(entry.id)}" aria-label="+1 chapter, ${t}">+1</button>
      <button type="button" class="part tile" data-act="set" data-id="${esc(entry.id)}" aria-label="Set chapter, ${t}">${icon('set')}<span>Set</span></button>
      <button type="button" class="part tile" data-act="edit" data-id="${esc(entry.id)}" aria-label="Edit ${t}">${icon('edit')}<span>Edit</span></button>
      ${inPrivate
        ? `<button type="button" class="part tile" data-act="moveOut" data-id="${esc(entry.id)}" aria-label="Move out: ${t}">${icon('back')}<span>Move out</span></button>`
        : `<button type="button" class="part tile" data-act="remove" data-id="${esc(entry.id)}" aria-label="Delete ${t}">${icon('trash')}<span>Delete</span></button>`}
    </div>
  </article>`;
}

/** Updates one card on the Library screen in place without losing focus or scroll position. */
export function refreshCard(entry, hitTextFn) {
  if (!entry) return;
  const hit = $(`#hits [data-hit="${CSS.escape(entry.id)}"] p`);
  if (hit && hitTextFn) hit.innerHTML = hitTextFn(entry);
  const card = $(`#screen .card[data-id="${CSS.escape(entry.id)}"]`);
  if (!card) return;
  const { chapter, newCount } = entryMetrics(entry);
  const read = $('.read b', card);
  const slot = $('.news-slot', card);
  const statusBtn = $('.status', card);
  const html = newsHTML(entry);
  if (read) read.textContent = String(chapter);
  const book = $('.book', card);
  if (book) book.dataset.n = String(leaves(newCount));
  if (slot && slot.dataset.html !== html) {
    const hadFocus = slot.contains(document.activeElement);
    slot.innerHTML = html;
    slot.dataset.html = html;
    if (hadFocus) ($('button', slot) || $('.open', card))?.focus({ preventScroll: true });
  }
  if (statusBtn) {
    statusBtn.innerHTML = statusHTML(entry.status);
    const label = LABELS[entry.status] || LABELS.reading;
    statusBtn.setAttribute('aria-label', `Status: ${label}. Change it for ${entry.title}`);
  }
}

/** Replaces a single rendered Library card in place when fields like title or cover change. */
export function replaceCard(entry) {
  if (!entry) return false;
  const card = $(`#screen .card[data-id="${CSS.escape(entry.id)}"]`);
  if (!card) return false;
  const box = document.createElement('div');
  box.innerHTML = cardHTML(entry);
  const next = box.firstElementChild;
  if (!next) return false;
  card.replaceWith(next);
  return true;
}

/** Animates the chapter number roll on +1 or Undo. */
export function tickChapter(id) {
  const b = $(`#hits [data-hit="${CSS.escape(id)}"] p b`) || $(`#list .card[data-id="${CSS.escape(id)}"] .read b`);
  if (!b || !b.animate) return;
  b.animate(
    calm() ? [{ opacity: 0.4 }, { opacity: 1 }] : [{ transform: 'translateY(9px)', opacity: 0.2 }, { transform: 'none', opacity: 1 }],
    { duration: 180, easing: 'cubic-bezier(.23,1,.32,1)' },
  );
}

/** Fades a deleted card out and removes it if still gone, preserving nearby focus. */
export function leaveCard(card, stillGone, whenEmpty) {
  const list = card.parentElement;
  const near = card.nextElementSibling || card.previousElementSibling;
  /** Removes the card after its fade completes unless Undo restored it. */
  const done = () => {
    if (!stillGone() || !card.isConnected) return;
    const focused = card.contains(document.activeElement);
    card.remove();
    if (list && !list.children.length) whenEmpty();
    if (focused) ((near && $('.open', near)) || $('#screen h1'))?.focus({ preventScroll: true });
  };
  if (!card.animate) { done(); return; }
  card.style.pointerEvents = 'none';
  card.dataset.leaving = '1';
  card.animate(
    calm() ? [{ opacity: 1 }, { opacity: 0 }] : [{ opacity: 1, transform: 'none' }, { opacity: 0, transform: 'scale(.96)' }],
    { duration: 160, easing: 'ease-out' },
  );
  setTimeout(done, 150);
}

/** Renders a segmented choice group. `items` are [key, label]. */
export function segHTML(act, items, now, cls = '', label = '') {
  return `<div class="seg ${cls}"${label ? ` role="group" aria-label="${esc(label)}"` : ''}>${items.map(([k, l]) => `<button type="button" class="row" data-act="${esc(act)}" data-key="${esc(k)}" aria-pressed="${String(k) === String(now)}">${esc(l)}</button>`).join('')}</div>`;
}

/** Updates aria-pressed on a segmented group without redrawing so focus stays intact. */
export function press(act, key) {
  document.querySelectorAll(`[data-act="${CSS.escape(act)}"]`).forEach((b) => {
    b.setAttribute('aria-pressed', String(b.dataset.key === String(key)));
  });
  syncPills();
}

/** Renders the shared sticky screen header. */
export function headHTML(title, buttons = '', back = false) {
  return `<header class="head veil">${back ? `<button type="button" class="part icon-only" data-act="back" aria-label="Back">${icon('back')}</button>` : ''}<h1 tabindex="-1"${title === 'Manga Toshokan' ? ' class="brand"' : ''}>${esc(title)}</h1>${buttons}</header>`;
}

/** Renders a list action line with bold title, optional subtitle, and trailing arrow. */
export function lineHTML(act, title, small = '', data = '') {
  return `<button type="button" class="line" data-act="${esc(act)}" ${data}><span class="grow-text"><strong>${title}</strong>${small ? `<small>${small}</small>` : ''}</span>${icon('right')}</button>`;
}

/** Renders one labelled text field with an inline alert error container. */
export function fieldHTML(name, label, value = '', attrs = '', cls = '') {
  return `<div class="field"><label for="f-${esc(name)}">${esc(label)}</label><input class="input ${cls}" id="f-${esc(name)}" name="${esc(name)}" value="${esc(value)}" autocomplete="off" ${attrs}><div class="error" id="e-${esc(name)}" role="alert" hidden></div></div>`;
}

/** Shows or clears an inline validation message under a form field. */
export function fieldError(name, text = '') {
  const box = $(`#e-${CSS.escape(name)}`);
  const input = $(`#f-${CSS.escape(name)}`);
  if (!box || !input) return;
  box.hidden = !text;
  box.innerHTML = text ? `${icon('alert', true)}<span>${esc(text)}</span>` : '';
  if (text) {
    input.setAttribute('aria-invalid', 'true');
    input.setAttribute('aria-describedby', box.id);
  } else {
    input.removeAttribute('aria-invalid');
    input.removeAttribute('aria-describedby');
  }
}

/** Renders one quiet content section block on secondary screens. */
export function blockHTML(title, body) {
  return `<section class="surface block">${title ? `<h2>${esc(title)}</h2>` : ''}${body}</section>`;
}

/** Renders a large primary (.solid) or secondary (.part) button. */
export function btn(act, label, solid = false, data = '') {
  return `<button type="button" class="${solid ? 'solid' : 'part'}" data-act="${esc(act)}" ${data}>${esc(label)}</button>`;
}
