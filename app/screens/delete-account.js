// The Delete account sheet: says plainly what goes, asks for the username, shows progress, then returns to log in.
// Opened from the Account section of the Profile screen (screens/account.js). The work itself is in data/delete-account.js.

import { runDelete, deleteConfirmed, OFFLINE_TEXT } from '../data/delete-account.js';
import { submitState } from '../ui/micro.js';
import { $, esc, icon } from '../ui/dom.js';
import { fieldHTML } from '../ui/card.js';
import { closePanel, panelBy } from '../ui/panel.js';
import { profilePanel } from '../ui/profile-panel.js';
import { registerActions, state, ui } from '../ui/router.js';

let registered = false;

/** Shows or clears the red message above the buttons. Announced to screen readers (role alert). */
function showError(text) {
  const box = $('#deleteAccountError');
  if (!box) return;
  box.hidden = !text;
  box.innerHTML = text ? `${icon('alert', true)}<span>${esc(text)}</span>` : '';
}

/** Opens the sheet. The red button stays disabled until the typed text is the account's username. */
function openSheet(opener) {
  const username = ui.username || '';
  const offline = state().sync?.online === false;
  profilePanel({
    key: 'deleteAccount',
    title: 'Delete account?',
    opener,
    // While the server is working the sheet cannot be dismissed by swipe or back.
    canClose: (panel) => !panel.saving,
    body: `<div class="delete-account">
      <p class="text">This permanently deletes your account and everything synced with it: your library, trash, reading progress, settings and profile. It cannot be undone.</p>
      <p class="text">Backup files you saved yourself stay on your phone.</p>
      ${offline ? `<p class="hint" role="status">${esc(OFFLINE_TEXT)}</p>` : '<p class="hint">Deleting needs an internet connection.</p>'}
      ${fieldHTML('deleteName', `Type ${username || 'your username'} to confirm`, '', 'autocapitalize="none" autocorrect="off" spellcheck="false" aria-describedby="deleteAccountError"')}
      <div class="error" id="deleteAccountError" role="alert" hidden></div>
    </div>`,
    foot: `<div class="pair"><button type="button" class="part" data-act="panelClose" id="deleteKeep">Keep my account</button><button type="button" class="solid danger" data-act="deleteAccountYes" id="deleteYes" disabled>Delete my account</button></div>`,
  });
}

/** Registers the two actions and the typing check. Safe to call twice. */
export function registerDeleteAccount() {
  if (registered) return;
  registered = true;
  registerActions({
    deleteAccountPrompt(_d, opener) {
      if (ui.onDeleteAccount) openSheet(opener);
    },
    async deleteAccountYes() {
      const panel = panelBy('deleteAccount');
      const wired = ui.onDeleteAccount;
      const field = $('#f-deleteName');
      const yes = $('#deleteYes');
      if (!panel || panel.saving || !wired || !field) return;
      panel.saving = true;
      const result = await runDelete({
        typed: field.value,
        username: ui.username,
        api: wired.api,
        installId: wired.installId(),
        online: wired.online(),
        onState: (s) => {
          field.readOnly = s === 'busy';
          $('#deleteKeep')?.toggleAttribute('disabled', s === 'busy');
          if (yes) {
            yes.disabled = s === 'busy';
            yes.setAttribute('aria-busy', s === 'busy' ? 'true' : 'false');
            if (s === 'busy') submitState(yes, 'busy', 'Deleting…');
            else { submitState(yes, 'idle', 'Delete my account'); yes.disabled = !deleteConfirmed(field.value, ui.username); }
          }
        },
        onError: showError,
        // On success the sheet closes and start.js signs out, wipes the phone and shows Log in with the notice.
        finish: async () => { closePanel(panel, { force: true, focusOnClose: false }); await wired.finish(); },
      });
      panel.saving = false;
      if (result === 'blocked') showError('');
    },
  });
  globalThis.document?.addEventListener?.('input', (e) => {
    if (e.target?.id !== 'f-deleteName') return;
    const yes = $('#deleteYes');
    if (yes && !panelBy('deleteAccount')?.saving) yes.disabled = !deleteConfirmed(e.target.value, ui.username);
    showError('');
  });
}
