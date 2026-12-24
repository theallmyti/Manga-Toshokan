// "What I use most" on the Profile page, plus the Settings switch and Clear row that control it.
// Reads only the local counters from data/usage.js. Used by account.js (section) and settings.js (Privacy screen).

import { usage } from '../data/usage.js';
import { BLOCK_HEADS, MIN_TAPS, SHORT_DAYS, busiest, gridTotal, heatGrid, topActions, topScreens } from '../core/usage-summary.js';
import { btn } from '../ui/card.js';
import { esc } from '../ui/dom.js';
import { snack } from '../ui/notice.js';
import { closePanel, openPanel, panelBy, say } from '../ui/panel.js';
import { registerActions, render, ui } from '../ui/router.js';

/** One calm bar list. Rows are text and a thin track, not buttons. */
function barsHTML(rows) {
  return `<div class="surface profile-group">${rows.map(({ label, percent }) => `<div class="row profile-usage-row"><strong>${esc(label)}</strong><span class="profile-genre-count">${percent}%</span><span class="profile-genre-track" aria-hidden="true"><i style="--share:${percent}%"></i></span></div>`).join('')}</div>`;
}

/** The Mon-Sun by four-hour grid. Each cell is neutral text colour at its own opacity and carries a spoken label. */
function gridHTML(snapshot) {
  const rows = heatGrid(snapshot).map((row) => `<tr><th scope="row">${SHORT_DAYS[row.day]}</th>${row.cells.map((cell) => `<td><i class="usage-cell" style="opacity:${cell.strength}"></i><span class="sr">${esc(cell.label)}</span></td>`).join('')}</tr>`).join('');
  return `<div class="surface usage-heat"><table class="usage-grid"><caption class="sr">Taps by day and time of day</caption><thead><tr><td></td>${BLOCK_HEADS.map((head) => `<th scope="col" aria-hidden="true">${head}</th>`).join('')}</tr></thead><tbody>${rows}</tbody></table><p class="hint">${esc(busiest(snapshot))}</p></div>`;
}

/** The whole section, or a plain message while there is too little to show. */
export function profileUsageHTML(snapshot = usage.snapshot()) {
  if (!usage.isEnabled() && !gridTotal(snapshot)) {
    return '<div class="surface profile-empty"><p>Usage tracking is off. You can turn it on in Settings, Privacy.</p></div>';
  }
  if (gridTotal(snapshot) < MIN_TAPS) {
    return '<div class="surface profile-empty"><p>Use the app for a while and this fills in.</p></div>';
  }
  const screens = topScreens(snapshot);
  const acts = topActions(snapshot);
  return `<div class="profile-usage">${screens.length ? `<h3>Screens</h3>${barsHTML(screens)}` : ''}${acts.length ? `<h3>Actions</h3>${barsHTML(acts)}` : ''}<h3>When</h3>${gridHTML(snapshot)}</div>`;
}

/** The Privacy screen block: the switch and the clear row. */
export function usageSettingsHTML() {
  const on = usage.isEnabled();
  return `<section class="surface block"><h2>What I use most</h2>
    <button type="button" class="setting-title" data-act="usageToggle" role="switch" aria-checked="${on}">Track what I use on this device<span class="track" aria-hidden="true"><i><svg class="ic" aria-hidden="true"${on ? '' : ' hidden'}><use href="#i-check"/></svg></i></span></button>
    <p>Counts taps on this phone only. Nothing is sent anywhere.</p>
    ${btn('usageClear', 'Clear usage data')}
  </section>`;
}

let registered = false;

/** Registers the switch and the confirmed clear. Safe to call more than once. */
export function registerUsageActions() {
  if (registered) return;
  registered = true;
  registerActions({
    /** Flips counting and updates the existing switch in place. */
    usageToggle(_d, button) {
      usage.setEnabled(!usage.isEnabled());
      const on = usage.isEnabled();
      button?.setAttribute('aria-checked', String(on));
      button?.querySelector('.ic')?.toggleAttribute('hidden', !on);
      say(on ? 'Usage tracking on' : 'Usage tracking off');
    },
    /** Asks first. Nothing is erased until Clear is pressed. */
    usageClear(_d, opener) {
      openPanel({
        key: 'clearUsage',
        title: 'Clear usage data?',
        opener,
        body: '<p class="text">This erases the tap counts kept on this phone. Your library is not touched.</p>',
        foot: `<div class="pair">${btn('panelClose', 'Cancel')}${btn('usageClearYes', 'Clear', true)}</div>`,
      });
    },
    /** Erases the counters and says so. */
    usageClearYes() {
      closePanel(panelBy('clearUsage'), { force: true });
      usage.clear();
      if (ui.screen === 'account') render();
      snack({ key: 'usage', text: 'Usage data cleared', seconds: 3 });
    },
  });
}
