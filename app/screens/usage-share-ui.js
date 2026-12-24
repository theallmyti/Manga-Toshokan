// Everything the person sees for anonymous usage sharing: the one-time question, the Settings > Privacy rows, the preview
// and the confirms. Draws nothing and registers nothing unless the build has the feature (core/flags.js).

import { describeBatch } from '../data/usage-share.js';
import { btn } from '../ui/card.js';
import { esc } from '../ui/dom.js';
import { snack } from '../ui/notice.js';
import { closePanel, openPanel, openPanels, panelBy, say } from '../ui/panel.js';
import { registerActions, render, ui } from '../ui/router.js';

let share = null;

/** The Privacy screen block for sharing. Empty text when the build does not have the feature. */
export function usageShareSettingsHTML() {
  if (!share?.enabled()) return '';
  const on = share.consent() === 'yes';
  return `<section class="surface block"><h2>Share usage</h2>
    <button type="button" class="setting-title" data-act="usageShareToggle" role="switch" aria-checked="${on}">Share anonymous usage<span class="track" aria-hidden="true"><i><svg class="ic" aria-hidden="true"${on ? '' : ' hidden'}><use href="#i-check"/></svg></i></span></button>
    <p>Sent once a day: counts of which buttons you use, a rough time of day, how fast screens open, and yes or no facts about your setup. Never titles, links, search text, notes, your account or your exact library size. Your location and IP address are not kept.</p>
    ${on ? `${btn('usageSharePreview', 'See what is sent')}${btn('usageShareReset', 'Reset anonymous ID')}${btn('usageShareDelete', 'Delete my shared data')}` : btn('usageSharePreview', 'See what would be sent')}
  </section>`;
}

/** The preview panel body: plain lines, then the exact data as it would be sent. */
function previewBody() {
  const batch = share.buildBatch();
  if (!batch) return '<p class="text">Sharing is off, so nothing is built and nothing is sent.</p>';
  const rows = describeBatch(batch).map(([label, text]) => `<div class="row"><strong>${esc(label)}</strong><span>${esc(text)}</span></div>`).join('');
  return `<p class="text">This is the next batch, exactly as it would be sent. It travels with a random ID that is not tied to you or your account.</p>
    <div class="surface">${rows}</div>
    <details><summary>Show the exact data</summary><pre class="hint" tabindex="0">${esc(JSON.stringify(batch, null, 2))}</pre></details>`;
}

/** The one-time question, shown after the app has loaded. Closing it without a choice asks once more, then counts as no. */
export function askUsageConsent() {
  if (!share?.needsAsk() || openPanels().length) return false;
  let decided = false;
  openPanel({
    key: 'usageConsent',
    title: 'Help improve Manga Toshokan?',
    body: '<p class="text">Share anonymous counts of which buttons you use and how fast screens open. No titles, no account, no links. You can turn this off any time.</p>',
    foot: `<div class="pair choice-pair">${btn('usageShareYes', 'Share anonymously')}${btn('usageShareNo', 'No thanks')}</div>`,
    onClose() { if (!decided) share.dismissed(); },
    answer(choice) { decided = true; share.setConsent(choice); },
  });
  return true;
}

/** Redraws the Privacy screen when it is the one showing. */
const refreshScreen = () => { if (ui.screen === 'privacy') render(); };

/** Registers the actions. Safe to call only once, and only when the build has the feature. */
export function registerUsageShareActions(instance) {
  share = instance;
  if (!share?.enabled()) return;
  /** Closes the panel after the choice was stored. */
  const choose = (choice) => {
    const panel = panelBy('usageConsent');
    panel?.answer(choice);
    if (panel) closePanel(panel, { force: true });
    else share.setConsent(choice);
    say(choice === 'yes' ? 'Sharing on' : 'Sharing off');
  };
  registerActions({
    usageShareYes() { choose('yes'); share.maybeUpload(); },
    usageShareNo() { choose('no'); },
    /** Off asks whether to delete what was already shared; on needs no question. */
    usageShareToggle(_d, opener) {
      if (share.consent() !== 'yes') { share.setConsent('yes'); refreshScreen(); say('Sharing on'); return; }
      openPanel({
        key: 'usageOff', title: 'Stop sharing?', opener,
        body: '<p class="text">Sharing stops now. If you also delete, the last 14 days you shared are removed from the totals; older days are already merged and cannot be taken out. Once you turn off without deleting, the ID is erased and that data can no longer be removed.</p>',
        foot: `<div class="pair">${btn('usageShareOffKeep', 'Turn off')}${btn('usageShareOffDelete', 'Turn off and delete')}</div>`,
      });
    },
    usageShareOffKeep() { closePanel(panelBy('usageOff'), { force: true }); share.setConsent('no'); refreshScreen(); say('Sharing off'); },
    async usageShareOffDelete() {
      closePanel(panelBy('usageOff'), { force: true });
      const ok = await share.tryDeleteRemote();
      share.setConsent('no');
      refreshScreen();
      snack({ key: 'usageShare', text: ok ? 'Sharing off, shared data deleted' : 'Sharing off. Could not reach the server to delete', seconds: 4 });
    },
    usageSharePreview(_d, opener) { openPanel({ key: 'usagePreview', title: 'What is sent', opener, body: previewBody() }); },
    usageShareReset(_d, opener) {
      openPanel({
        key: 'usageReset', title: 'Reset anonymous ID?', opener,
        body: '<p class="text">This phone becomes a new anonymous install. What it shared in the last 14 days is deleted first.</p>',
        foot: `<div class="pair">${btn('panelClose', 'Cancel')}${btn('usageShareResetYes', 'Reset', true)}</div>`,
      });
    },
    async usageShareResetYes() {
      closePanel(panelBy('usageReset'), { force: true });
      await share.tryDeleteRemote();
      share.resetId();
      snack({ key: 'usageShare', text: 'Anonymous ID reset', seconds: 3 });
    },
    usageShareDelete(_d, opener) {
      openPanel({
        key: 'usageDelete', title: 'Delete my shared data?', opener,
        body: '<p class="text">This removes what this phone shared in the last 14 days from the totals and gives it a new anonymous ID. Older days are already merged and cannot be separated. Sharing stays on.</p>',
        foot: `<div class="pair">${btn('panelClose', 'Cancel')}${btn('usageShareDeleteYes', 'Delete', true)}</div>`,
      });
    },
    async usageShareDeleteYes() {
      closePanel(panelBy('usageDelete'), { force: true });
      try { await share.deleteMine(); snack({ key: 'usageShare', text: 'Shared data deleted', seconds: 3 }); } catch { snack({ key: 'usageShare', text: 'Could not reach the server. Try again later.', seconds: 4 }); }
    },
  });
}
