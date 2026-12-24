// Profile screen, identity and account sheets. The reading sections come from profile-library.js.

import { BIO_LIMIT, monogram, profileIdentity, profileShareText } from '../core/profile.js';
import { usernameProblem } from '../core/username.js';
import { canShareText, pickImageFile, saveTextFile, sharePlainText } from '../platform/files.js';
import { morphLabel } from '../ui/micro.js';
import { $, esc, icon, safeImgSrc } from '../ui/dom.js';
import { btn, fieldError, fieldHTML } from '../ui/card.js';
import { snack } from '../ui/notice.js';
import { closePanel, panelBy, topPanel } from '../ui/panel.js';
import { drawCrop, loadImage, moveCrop, wireCropGestures } from '../ui/photo.js';
import { wireProfileCollapse } from '../ui/profile-motion.js';
import { profileNumber, profilePanel, profileRow, profileTap } from '../ui/profile-panel.js';
import { registerDeleteAccount } from './delete-account.js';
import { getStore, onLeaveScreen, onRenderScreen, registerActions, registerScreens, state, trySave, ui } from '../ui/router.js';
import { profileUsageHTML, registerUsageActions } from './profile-usage.js';
import { favouriteShelfHTML, profileGenresHTML, profileStatsHTML, registerProfileLibrary } from './profile-library.js';

let picture = null;
let crop = { zoom: 1, x: 50, y: 50 };
let accountRegistered = false;
let stopCollapse;

/** Draws the cached photo or monogram at the requested intrinsic size. Settings uses the default size. */
export function avatarHTML(cls = '') {
  const src = safeImgSrc(ui.photo);
  const size = { big: 112, 'profile-large': 86, 'profile-small': 34 }[cls] ?? 60;
  return src
    ? `<img class="avatar ${cls}" src="${esc(src)}" width="${size}" height="${size}" decoding="async" alt="">`
    : `<span class="avatar letter ${cls}" aria-hidden="true">${esc(monogram(profileIdentity(ui).name))}</span>`;
}

/** Renders the photo sheet with its current picture and available actions. */
function whoBigHTML() {
  const hasPhoto = Boolean(safeImgSrc(ui.photo));
  return `${avatarHTML('big')}<div class="stack">${btn('choosePhoto', hasPhoto ? 'Change photo' : 'Add a photo')}${hasPhoto ? btn('removePhoto', 'Remove photo') : ''}</div>`;
}

/** Updates the identity in place so the scroll anchors and panel openers stay mounted during edits. */
function syncIdentity() {
  const { name, handle } = profileIdentity(ui);
  const bio = ui.profileSettings?.get().bio || '';
  for (const [selector, value] of [
    ['#profileName', name || 'Your profile'], ['#profileCompactName', name || 'Profile'],
    ['#profileHandle', handle], ['#profileBio', bio],
  ]) {
    const element = $(selector);
    if (!element) continue;
    element.textContent = value;
    element.hidden = !value;
  }
  const hero = $('#profileHeroPhoto');
  const compact = $('#profileCompactPhoto');
  const flight = $('#profileAvatarFlight');
  if (hero) hero.innerHTML = heroAvatarHTML();
  if (compact) compact.innerHTML = avatarHTML('profile-small');
  if (flight) flight.innerHTML = avatarHTML('profile-large');
  const share = $('#profileShare');
  if (share) share.disabled = !profileShareText(ui);
  const who = $('#accountWho');
  if (who) who.innerHTML = whoBigHTML();
}

/** Renders the accessible hero avatar art and its decorative camera badge. */
function heroAvatarHTML() {
  return `${avatarHTML('profile-large')}<span class="profile-camera">${icon('camera', true)}</span>`;
}

/** Draws the profile from the visible library snapshot and the account's device settings. */
export function accountHTML() {
  const { entries, sync } = state();
  const { name, handle } = profileIdentity(ui);
  const bio = ui.profileSettings?.get().bio || '';
  const canSignOut = ui.liveMode || ui.onSignOut;
  const emailRow = ui.accountEmail ? `<dl><div><dt>Email</dt><dd>${esc(ui.accountEmail)}</dd></div></dl>` : '';
  const signOutBtn = canSignOut ? profileRow('signOutPrompt', 'Sign out', { glyph: 'open' }) : '';
  const deleteBtn = ui.onDeleteAccount ? profileRow('deleteAccountPrompt', 'Delete account', { glyph: 'trash', detail: 'Erase this account and everything synced' }) : '';
  const localNote = ui.liveMode && !ui.synced ? '<p class="hint">Real library: changes stay on this phone for now.</p>' : '';
  const offline = sync.online === false ? '<p class="hint">You’re offline.</p>' : '';
  const waitNote = canSignOut && sync.waiting ? `<p class="hint">${profileNumber(sync.waiting)} ${sync.waiting === 1 ? 'change' : 'changes'} waiting on this phone.</p>` : '';
  return `<header class="head profile-head" id="profileHead">
    <button type="button" class="part icon-only" data-act="back" aria-label="Back to Settings">${icon('back')}</button>
    <div class="profile-head-title">
      <h1 tabindex="-1">Profile</h1>
      <div class="profile-compact">
        <button type="button" class="part profile-compact-photo" id="profileCompactPhoto" data-act="profilePhoto" data-id="compact" aria-label="Profile photo" inert>${avatarHTML('profile-small')}</button>
        <span class="profile-compact-name" id="profileCompactName" aria-hidden="true">${esc(name || 'Profile')}</span>
      </div>
    </div>
    <div class="profile-avatar-flight" id="profileAvatarFlight" aria-hidden="true">${avatarHTML('profile-large')}</div>
  </header>
  <div class="profile-page">
    <section class="profile-identity" aria-labelledby="profileName">
      <div class="profile-identity-row">
        <button type="button" class="profile-hero-photo" id="profileHeroPhoto" data-act="profilePhoto" data-id="hero" aria-label="Profile photo">${heroAvatarHTML()}</button>
        <div class="profile-identity-text">
          <h2 id="profileName">${esc(name || 'Your profile')}</h2>
          <p class="muted" id="profileHandle"${handle ? '' : ' hidden'}>${esc(handle)}</p>
        </div>
      </div>
      <p class="profile-bio" id="profileBio"${bio ? '' : ' hidden'}>${esc(bio)}</p>
      <div class="profile-actions">${btn('editProfile', 'Edit profile', true)}${btn('profileShare', 'Share', false, `id="profileShare"${profileShareText(ui) ? '' : ' disabled'}`)}</div>
    </section>
    <section class="profile-section"><h2>Reading stats</h2>${profileStatsHTML(entries)}</section>
    <section class="profile-section">
      <div class="profile-section-head"><h2>Favourites</h2>${btn('editProfileFavourites', 'Edit', false, 'aria-label="Edit favourites"')}</div>
      <div class="profile-shelf" id="profileShelf">${favouriteShelfHTML(entries)}</div>
    </section>
    <section class="profile-section"><h2>Top genres</h2>${profileGenresHTML(entries)}</section>
    <section class="profile-section"><h2>What I use most</h2>${profileUsageHTML()}</section>
    <section class="profile-section"><h2>Your data</h2><div class="surface profile-group">
      ${profileRow('exportData', 'Export data', { glyph: 'box', detail: 'Same as Backup file' })}
      ${profileRow('goto', 'Privacy', { glyph: 'lock', data: 'data-key="privacy"' })}
    </div></section>
    ${emailRow || localNote || offline || waitNote || signOutBtn || deleteBtn ? `<section class="profile-section"><h2>Account</h2><div class="surface profile-group">${emailRow}${localNote}${offline}${waitNote}${signOutBtn}${deleteBtn}</div></section>` : ''}
  </div>`;
}

/** Opens the existing name and username fields with a separate optional device-only bio field. */
function editProfilePanel(opener) {
  const { name, handle } = profileIdentity(ui);
  const username = handle.slice(1);
  const bio = ui.profileSettings?.get().bio || '';
  // A sign-in email is not a username, so the field starts empty until one is chosen.
  const body = fieldHTML('pname', 'Name', name, 'maxlength="60" autocapitalize="words"')
      + (ui.synced ? `<dl><div><dt>Username</dt><dd>${esc(username)}</dd></div></dl><p class="hint">You can log in with this username. It cannot be changed.</p>`
        : fieldHTML('puser', 'Username', username, 'maxlength="24" spellcheck="false" autocapitalize="off" placeholder="Choose a username"'))
      + `<div class="field"><label for="f-pbio">Bio <span class="muted">(optional)</span></label><textarea class="input" id="f-pbio" maxlength="${BIO_LIMIT}" rows="2" aria-describedby="profileBioHint">${esc(bio)}</textarea><p class="hint" id="profileBioHint">Kept on this phone. Up to ${profileNumber(BIO_LIMIT)} characters.</p></div>`
      + (!ui.synced && ui.liveMode ? '<p class="hint">Your name, username and photo are kept on this phone for now.</p>' : '');
  return profilePanel({ key: 'profileEdit', title: 'Edit profile', opener, body, foot: btn('saveProfile', 'Save', true) });
}

/** The photo editor: drag the picture inside the round frame, pinch or slide to zoom. */
function photoPanel() {
  crop = { zoom: 1, x: 50, y: 50 };
  profilePanel({
    key: 'photo',
    title: 'Adjust your photo',
    body: `<div class="crop-frame" id="cropFrame" tabindex="0" role="group" aria-label="Photo position. Drag or use the arrow keys."><canvas id="cropView" aria-hidden="true"></canvas></div><p class="hint center">Drag to move. Pinch to zoom.</p><div class="field"><label for="cropZoom">Zoom</label><input class="range" type="range" id="cropZoom" min="1" max="4" step="0.01" value="1"></div>`,
    foot: `<div class="pair">${btn('panelClose', 'Cancel')}${btn('usePhoto', 'Use photo', true)}</div>`,
    onClose: () => { picture = null; },
  });
  const frame = $('#cropFrame');
  if (frame) wireCropGestures(frame, ({ grow = 1, ...change }) => reframe({ ...change, zoom: crop.zoom * grow }));
  redraw();
}

/** Applies one drag, pinch or slider change and shows it. */
function reframe(change) {
  if (!picture) return;
  crop = moveCrop(crop, picture.naturalWidth, picture.naturalHeight, change);
  const slider = $('#cropZoom');
  if (slider) slider.value = String(crop.zoom);
  redraw();
}

/** Draws the kept square. */
function redraw() {
  const canvas = $('#cropView');
  if (canvas && picture) drawCrop(canvas, picture, crop.zoom, crop.x, crop.y);
}

/** Keeps the profile on this device and says so if it could not. */
async function keep(changes) {
  const store = getStore();
  const saveLocal = ui.saveProfileLocal;
  const next = { name: ui.name, username: ui.username, photo: ui.photo, ...changes };
  try {
    if (ui.profileApi?.saveProfile && ('name' in changes || 'username' in changes)) {
      await ui.profileApi.saveProfile({ name: next.name, username: next.username, adult: ui.adult === true });
    }
    if (getStore() !== store) return false;
    await saveLocal?.(next);
  } catch (error) {
    if (getStore() !== store) return false;
    if (error?.code === 'USERNAME_TAKEN') {
      snack({ key: 'profile', text: 'This username is taken. Try another one.', seconds: 5 });
      return false;
    }
    snack({ key: 'profile', text: 'Could not save your profile on this phone', seconds: 5 });
    return false;
  }
  if (getStore() !== store) return false;
  Object.assign(ui, changes);
  return true;
}

/** Registers the Profile screen and actions. */
export function registerAccount() {
  if (accountRegistered) return;
  accountRegistered = true;
  registerScreens({ account: accountHTML });
  registerProfileLibrary();
  registerUsageActions();
  registerDeleteAccount();
  onRenderScreen((screen) => {
    stopCollapse?.();
    stopCollapse = screen === 'account' ? wireProfileCollapse($('#profileHead'), $('#profileHeroPhoto')) : null;
  });
  onLeaveScreen((prev) => {
    if (prev === 'account') {
      stopCollapse?.();
      stopCollapse = null;
    }
  });
  registerActions({
    profilePhoto(_, opener) {
      profileTap();
      profilePanel({ key: 'profilePhoto', title: 'Profile photo', opener, body: `<div class="who-big" id="accountWho">${whoBigHTML()}</div>` });
    },
    editProfile(_, opener) { editProfilePanel(opener); },
    profileShare(_, opener) {
      const text = profileShareText(ui);
      if (!text) return;
      profilePanel({
        key: 'profileShare',
        title: 'Share profile',
        opener,
        body: `<textarea class="input profile-share-text" id="profileShareText" aria-label="Text to share" rows="2" readonly>${esc(text)}</textarea>`,
        foot: `<div class="pair">${btn('copyProfile', 'Copy')}${canShareText() ? btn('sendProfile', 'Share', true) : ''}</div>`,
      });
    },
    async sendProfile() {
      const text = $('#profileShareText')?.value;
      if (!text) return;
      try { await sharePlainText(text); }
      catch { snack({ key: 'profile', text: 'Could not open sharing. You can copy the text.', seconds: 5 }); }
    },
    async copyProfile(_d, button) {
      const preview = $('#profileShareText');
      if (!preview?.value) return;
      try {
        if (globalThis.navigator?.clipboard?.writeText) {
          await navigator.clipboard.writeText(preview.value);
        } else {
          preview.focus();
          preview.select();
          if (!document.execCommand?.('copy')) throw new Error('Clipboard unavailable');
        }
        morphLabel(button, 'Copied');
        snack({ key: 'profile', text: 'Profile copied', seconds: 3 });
      } catch {
        preview.focus();
        preview.select();
        snack({ key: 'profile', text: 'Use your device’s Copy command for the selected text.', seconds: 5 });
      }
    },
    async choosePhoto() {
      const sheet = panelBy('profilePhoto');
      const picked = await pickImageFile();
      if (!picked || !sheet || topPanel() !== sheet) return;
      try {
        const image = await loadImage(picked.dataUrl);
        if (topPanel() !== sheet) return;
        picture = image;
      } catch (err) {
        snack({ key: 'profile', text: err.message, seconds: 4 });
        return;
      }
      photoPanel();
    },
    async usePhoto() {
      const panel = panelBy('photo');
      const canvas = $('#cropView');
      if (!canvas || !panel || panel.saving) return;
      let photo;
      try { photo = canvas.toDataURL('image/jpeg', 0.86); }
      catch { snack({ key: 'profile', text: 'Could not read the adjusted photo', seconds: 4 }); return; }
      panel.saving = true;
      const saved = await keep({ photo });
      panel.saving = false;
      if (!saved) return;
      if (topPanel() === panel) closePanel(panel, { force: true, focusOnClose: false });
      syncIdentity();
      if (topPanel()?.key === 'profilePhoto') $('#accountWho [data-act="choosePhoto"]')?.focus({ preventScroll: true });
      profileTap();
    },
    async removePhoto() {
      const panel = panelBy('profilePhoto');
      if (!panel || panel.saving) return;
      panel.saving = true;
      const saved = await keep({ photo: '' });
      panel.saving = false;
      if (!saved) return;
      syncIdentity();
      if (topPanel() === panel) $('#accountWho [data-act="choosePhoto"]')?.focus({ preventScroll: true });
      profileTap();
    },
    async saveProfile() {
      const panel = panelBy('profileEdit');
      if (!panel || panel.saving) return;
      const nameField = $('#f-pname');
      const userField = $('#f-puser');
      const bioField = $('#f-pbio');
      const name = nameField?.value.trim() ?? '';
      const username = ui.synced ? ui.username : userField?.value.trim() ?? '';
      fieldError('pname', '');
      fieldError('puser', '');
      const trouble = !name ? 'Enter your name.' : ui.synced ? '' : usernameProblem(username);
      if (trouble) {
        const field = name ? userField : nameField;
        fieldError(name ? 'puser' : 'pname', trouble);
        field?.focus({ preventScroll: true });
        field?.scrollIntoView?.({ block: 'center' });
        return;
      }
      const settings = ui.profileSettings;
      const bio = bioField?.value.trim() ?? '';
      const fields = [nameField, userField, bioField].filter(Boolean);
      panel.saving = true;
      fields.forEach((field) => { field.readOnly = true; });
      try {
        if ((name !== ui.name || username !== ui.username) && !await keep({ name, username })) return;
        if (ui.profileSettings !== settings) return;
        if (settings && bio !== settings.get().bio) {
          try { await settings.update(() => ({ bio })); }
          catch {
            if (ui.profileSettings === settings) {
              syncIdentity();
              snack({ key: 'profile', text: 'Could not save your bio on this phone', seconds: 5 });
            }
            return;
          }
        }
        if (ui.profileSettings !== settings) return;
        if (topPanel() === panel) closePanel(panel, { force: true });
        syncIdentity();
        profileTap();
        snack({ key: 'profile', text: 'Profile saved', seconds: 3 });
      } finally {
        panel.saving = false;
        fields.forEach((field) => { field.readOnly = false; });
      }
    },
    async exportData() {
      const text = await trySave(() => getStore().exportBackup());
      if (text === null) return;
      try {
        const saved = await saveTextFile('manga-toshokan-export.json', typeof text === 'string' ? text : JSON.stringify(text, null, 2));
        snack({ key: 'file', text: saved === false ? 'Export not saved' : 'Saved manga-toshokan-export.json', seconds: 4 });
      } catch (err) {
        snack({ key: 'file', text: 'Could not save export', sub: err?.message || 'Try again.', seconds: 5 });
      }
    },
  });
  globalThis.document?.addEventListener?.('input', (e) => {
    if (e.target?.id === 'cropZoom') reframe({ zoom: Number(e.target.value) });
  });
}
