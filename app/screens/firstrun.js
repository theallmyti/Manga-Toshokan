// First-run setup wizard (name, username via core/username.js, age, sites, bar) and 5-step Tutorial.
// Saves chosen sites and bar style through store.setSettings().

import { usernameKey, usernameProblem } from '../core/username.js';
import { isSafeUrl } from '../platform/links.js';
import { $, esc } from '../ui/dom.js';
import { btn, fieldError, fieldHTML, press, segHTML } from '../ui/card.js';
import { snack } from '../ui/notice.js';
import { LIMITS, siteProblem } from '../ui/limits.js';
import { openPanel, panelBy, fit } from '../ui/panel.js';
import { offerTour } from '../ui/tour.js';
import { getStore, go, registerActions, registerScreens, render, trySave, ui } from '../ui/router.js';

export const STEPS = ['name', 'username', 'age', 'sites', 'bar'];
/** The steps to ask now: a server account already has its username, so it is not asked again. */
const steps = () => (ui.synced && first.username ? STEPS.filter((s) => s !== 'username') : STEPS);
const DEMO_SITES = ['Inkharbor', 'Panelyard', 'Nightpress', 'Tallpage'];
const LIVE_SITES = ['MANGA Plus', 'WEBTOON', 'Tapas', 'Tappytoon'];
/** The official sites offered, real ones in the real app. */
const official = () => (ui.liveMode ? LIVE_SITES : DEMO_SITES);
const SITE_HOSTS = {
  'MANGA Plus': 'https://mangaplus.shueisha.co.jp',
  WEBTOON: 'https://www.webtoons.com',
  Tapas: 'https://tapas.io',
  Tappytoon: 'https://www.tappytoon.com',
  Inkharbor: 'https://inkharbor.example',
  Panelyard: 'https://panelyard.example',
  Nightpress: 'https://nightpress.example',
  Tallpage: 'https://tallpage.example',
};
const TAKEN_USERNAMES = new Set(['reader', 'mira']);

export const first = {
  step: 0,
  name: '',
  username: '',
  adult: '',
  sites: ['Inkharbor'],
  extra: [],
  siteUrls: {},
  bar: 'floating',
};

/** Resets the First Run wizard state from an existing profile or blank defaults. */
export function resetFirstRun(profile = null) {
  first.step = 0;
  first.name = profile?.name || '';
  first.username = profile?.username || '';
  first.adult = typeof profile?.adult === 'boolean' ? (profile.adult ? 'yes' : 'no') : '';
  first.sites = ui.liveMode ? [] : ['Inkharbor'];
  first.extra = [];
  first.siteUrls = {};
  first.bar = 'floating';
}

/** Draws the active step of the First Run wizard. */
export function firstHTML() {
  const stepName = steps()[first.step] || 'name';
  const body = {
    name: () => `<h1 tabindex="-1">What should we call you?</h1>${fieldHTML('first-name', 'Name', first.name, 'autocapitalize="words"')}`,
    username: () => `<h1 tabindex="-1">Choose a username</h1><p class="muted">${ui.liveMode && !ui.synced ? 'Kept on this phone for now.' : 'Nobody else can have the same one.'}</p>${fieldHTML('first-username', 'Username', first.username, 'spellcheck="false" autocapitalize="off"')}`,
    age: () => `<h1 tabindex="-1">Are you 18 or older?</h1><p class="muted">Decides whether adult-only extras are offered.</p>${segHTML('firstAge', [['yes', 'Yes'], ['no', 'No']], first.adult)}<div class="error" id="e-age" role="alert" hidden></div>`,
    sites: () => `<h1 tabindex="-1">Where do you read?</h1><div class="stack">${official().concat(first.extra).map((n) => `<button type="button" class="row" data-act="firstSite" data-key="${esc(n)}" aria-pressed="${first.sites.includes(n)}"><span class="grow-text">${esc(n)}</span></button>`).join('')}</div>${fieldHTML('first-site', 'Or paste your own site', '', 'inputmode="url" spellcheck="false" placeholder="https://…"')}${btn('firstAddSite', 'Add site')}`,
    bar: () => `<h1 tabindex="-1">Choose the bottom bar</h1>${segHTML('firstBar', [['floating', 'Floating'], ['attached', 'Attached']], first.bar)}<p class="muted pad-t">You can change this in Settings.</p><div class="bar-demo ${first.bar}" aria-hidden="true"><i></i><b></b></div>`,
  }[stepName]();
  return `<div class="first"><p class="muted">Step ${first.step + 1} of ${steps().length}</p><form id="firstForm" novalidate>${body}<div class="first-nav"><button type="submit" class="solid">Continue</button>${first.step ? '<button type="button" class="first-back" data-act="firstBack">Back</button>' : ''}</div></form></div>`;
}

/** Validates the current first-run step and advances or saves into store. */
export async function firstNext() {
  const step = steps()[first.step];
  /** Reads and trims a first-run field. */
  const val = (n) => $(`#f-${n}`)?.value.trim() || '';

  if (step === 'name') {
    first.name = val('first-name');
    if (!first.name || first.name.length > LIMITS.name) {
      fieldError('first-name', first.name ? `Use at most ${LIMITS.name} characters.` : 'Type a name.');
      $('#f-first-name')?.focus();
      return;
    }
  }
  if (step === 'username') {
    const raw = val('first-username');
    const problem = usernameProblem(raw)
      || (!ui.liveMode && TAKEN_USERNAMES.has(usernameKey(raw)) ? 'This username is taken. Try another one.' : '');
    first.username = usernameKey(raw);
    if (problem) {
      fieldError('first-username', problem);
      $('#f-first-username')?.focus();
      return;
    }
  }
  if (step === 'age' && !first.adult) {
    const err = $('#e-age');
    if (err) { err.hidden = false; err.textContent = 'Choose Yes or No.'; }
    return;
  }
  if (first.step < steps().length - 1) {
    first.step += 1;
    render();
    $('#screen h1')?.focus({ preventScroll: true });
    return;
  }

  const adult = first.adult === 'yes';
  if (typeof ui.profileApi?.saveProfile === 'function') {
    try {
      const saved = await ui.profileApi.saveProfile({
        name: first.name,
        username: first.username,
        adult,
      });
      if (saved?.name) first.name = saved.name;
      if (saved?.username) first.username = saved.username;
      if (typeof saved?.adult === 'boolean') first.adult = saved.adult ? 'yes' : 'no';
    } catch (err) {
      if (err?.code === 'USERNAME_TAKEN') {
        first.step = 1;
        render();
        fieldError('first-username', 'This username is taken. Try another one.');
        $('#f-first-username')?.focus();
        return;
      }
      fieldError('first-site', '');
      $('#screen h1')?.focus({ preventScroll: true });
      snack({ key: 'save-err', text: 'Could not save profile', sub: err?.message || 'Try again.', seconds: 5 });
      return;
    }
  }

  const sites = first.sites.map((n) => ({
    name: n,
    url: SITE_HOSTS[n] || first.siteUrls[n] || (n.includes('.') ? `https://${n.replace(/^https?:\/\//i, '')}` : `https://${n.toLowerCase()}.example`),
  }));
  const savedSettings = await trySave(() => getStore().setSettings({ bar: first.bar, sites }));
  if (savedSettings === null) return;

  ui.name = first.name || ui.name;
  ui.username = first.username || ui.username;
  ui.adult = first.adult === 'yes';
  await ui.saveFirstRun?.({ completed: true, name: ui.name, username: ui.username, adult: ui.adult });
  first.step = 0;
  go('library');
  offerTour().catch(() => {});
  ui.askNotifications?.();
}

/** Returns the tutorial cards; the 5th tip is only shown to 18+ accounts. */
function tipsList() {
  const baseTips = [
    ['One tap per chapter', 'Tap +1 after each chapter. A wrong tap? Undo +1 takes back exactly that one.'],
    ['Tap a card to read', 'The whole card opens your reading site. Tap the new chapters line to open the new chapter.'],
    ['Drag panels up', 'Panels open small. Drag up, or press the button, to see everything. Drag down to close.'],
    ['Search is at the bottom', 'Results sit right above the keyboard, with the best one closest to your thumb.'],
    ['Swipe in For You', 'Swipe a new series right to add it, or left if you are not interested. Undo brings it back.'],
  ];
  return ui.adult
    ? [...baseTips, ['A private place', 'Open Search, type two dots, and press the search key. Your phone’s lock and a Private PIN protect it.']]
    : baseTips;
}

/** Shows a tutorial step, updating the existing dialog in place on Previous/Next. */
export function tipPanel(n, o = {}) {
  const list = tipsList();
  const at = Math.max(0, Math.min(n, list.length - 1));
  const [title, text] = list[at];
  const foot = `<div class="three">${btn('panelClose', 'Skip')}${btn('tip', 'Previous', false, at ? `data-n="${at - 1}"` : 'disabled')}${at < list.length - 1 ? btn('tip', 'Next', true, `data-n="${at + 1}"`) : btn('panelClose', 'Done', true)}</div>`;
  const p = panelBy('tip');
  const body = `<p class="text">${esc(text)}</p>`;
  if (!p) { openPanel({ key: 'tip', title, body, foot, ...o }); return; }
  $('h2', p.el).textContent = title;
  $('.pcontent', p.el).innerHTML = body;
  $('.pfoot > div', p.el).innerHTML = foot;
  fit(p);
  $('h2', p.el).focus({ preventScroll: true });
}

/** Registers First Run screen and tutorial actions. */
export function registerFirstRun() {
  registerScreens({ firstrun: firstHTML }, ['firstrun']);
  registerActions({
    firstBack() { first.step = Math.max(0, first.step - 1); render(); $('#screen h1')?.focus({ preventScroll: true }); },
    firstAge(d) { first.adult = d.key; press('firstAge', d.key); const e = $('#e-age'); if (e) e.hidden = true; },
    firstSite(d, el) {
      first.sites = first.sites.includes(d.key) ? first.sites.filter((n) => n !== d.key) : first.sites.concat(d.key);
      el.setAttribute('aria-pressed', String(first.sites.includes(d.key)));
    },
    firstAddSite() {
      const input = $('#f-first-site');
      const raw = input?.value.trim() || '';
      const candidate = /^https?:\/\//i.test(raw) ? raw : (/^[^/\s]+\.[^/\s]+/i.test(raw) ? `https://${raw}` : '');
      let parsed = null;
      if (candidate && isSafeUrl(candidate)) {
        try { parsed = new URL(candidate); } catch { parsed = null; }
      }
      if (!parsed || !parsed.hostname.includes('.')) {
        fieldError('first-site', 'Paste a full link, such as https://inkharbor.example');
        input?.focus();
        return;
      }
      const label = parsed.hostname.replace(/^www\./, '');
      const problem = siteProblem(label, parsed.origin, first.sites.includes(label) ? 0 : first.sites.length);
      if (problem) {
        fieldError('first-site', problem);
        input?.focus();
        return;
      }
      first.siteUrls[label] = parsed.origin;
      if (!first.extra.includes(label) && !official().includes(label)) first.extra.push(label);
      if (!first.sites.includes(label)) first.sites.push(label);
      render();
      $('#f-first-site')?.focus();
    },
    firstBar(d) {
      first.bar = d.key;
      render();
      $(`[data-act="firstBar"][data-key="${CSS.escape(d.key)}"]`)?.focus({ preventScroll: true });
    },
    tip(d) { tipPanel(Number(d.n)); },
  });

  document.addEventListener('submit', (e) => {
    if (e.target.id === 'firstForm') {
      e.preventDefault();
      firstNext();
    }
  });
}
