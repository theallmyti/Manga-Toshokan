// Private section: DEMO device lock stand-in, lockout schedule via core/lockout.js, recovery and private list.
// Never exposes private titles while locked; enables screenshot protection marker while open.

import { freshLock, lockStatus, recovered, rightTry, wrongTry } from '../core/lockout.js';
import { buzz } from '../platform/haptics.js';
import { proveOwner, validPin } from '../data/privatepin.js';
import { isDemoLock, verifyDeviceLock } from '../platform/lock.js';
import { setPrivateScreenProtected } from '../platform/secure.js';
import { $, esc, icon, short } from '../ui/dom.js';
import { blockHTML, btn, cardHTML, entryMetrics, fieldError, fieldHTML, headHTML, lineHTML, press, segHTML } from '../ui/card.js';
import { leaves } from '../ui/covers.js';
import { dropChapterSnacks, dropSnack, snack, UNDO_SECONDS } from '../ui/notice.js';
import { closeAll, closePanel, fit, openPanel, panelBy, say, topPanel } from '../ui/panel.js';
import { getStore, go, onLeaveScreen, registerActions, registerScreens, render, state, trySave, ui } from '../ui/router.js';
import { libraryHTML } from './library.js';

export const lockRuntime = {
  state: freshLock(),
  timer: 0,
  unlocked: false,
  // Counts every relock, so an unlock still in flight when the app is hidden cannot reopen Private.
  generation: 0,
};

let pinRequest = null;
let unlocking = false;

/** Formats remaining lockout milliseconds as e.g. "5:00" or "24 hours". */
function formatWait(waitMs) {
  const secs = Math.max(0, Math.ceil(waitMs / 1000));
  return secs >= 7200 ? `${Math.ceil(secs / 3600)} hours` : `${Math.floor(secs / 60)}:${String(secs % 60).padStart(2, '0')}`;
}

/** Renders the device lock or DEMO lock prompt, or active lockout countdown from core/lockout.js. */
export function lockHTML() {
  const status = lockStatus(lockRuntime.state, Date.now());
  if (status.locked) {
    return `<div class="lockart">${icon('lock')}</div><p class="text center">Too many wrong tries. Try again in <b>${esc(formatWait(status.waitMs))}</b>.</p>`;
  }
  const demo = isDemoLock();
  const msg = lockRuntime.state.waitsUsed > 0 || lockRuntime.state.wrong > 0
    ? (status.triesLeft === 1 ? (lockRuntime.state.waitsUsed > 0 ? 'One try.' : 'Wrong. 1 try left.') : `Wrong. ${status.triesLeft} tries left.`)
    : 'Fingerprint, face, PIN or pattern';
  const lead = demo
    ? 'Your phone’s lock opens here. This is a stand-in (DEMO).'
    : 'Unlock with your phone’s lock.';
  const buttons = demo
    ? `<div class="pair">${btn('wrongTry', 'Wrong try')}${btn('unlock', 'Unlock', true)}</div>`
    : btn('unlock', 'Unlock', true);
  return `<div class="lockart">${icon('finger')}</div><p class="text center">${lead}<br><span class="muted">${esc(msg)}</span></p>${buttons}`;
}

/** Opens the Lock dialog. */
export function lockPanel(o = {}) {
  openPanel({
    key: 'lock',
    title: 'Locked',
    ...o,
    body: `<div id="lockBody">${lockHTML()}</div>`,
    foot: `${ui.privatePin ? '<button type="button" class="part wide-btn" data-act="usePin" hidden>Use Private PIN</button>' : ''}<button type="button" class="part wide-btn" data-act="recover">Forgot the lock?</button>`,
    onClose: () => clearInterval(lockRuntime.timer),
  });
  // Offered only once a PIN has been made.
  ui.privatePin?.exists().then((made) => { const b = $('[data-act="usePin"]'); if (b) b.hidden = !made; }).catch(() => {});
  watchLock();
  // On a phone the system prompt comes up by itself; the panel stays behind it in case it is cancelled.
  if (!isDemoLock() && !lockStatus(lockRuntime.state, Date.now()).locked) unlockNow();
}

/** Ticks the lockout countdown every second while waiting. */
export function watchLock() {
  clearInterval(lockRuntime.timer);
  if (!lockStatus(lockRuntime.state, Date.now()).locked) return;
  lockRuntime.timer = setInterval(() => {
    const stillLocked = lockStatus(lockRuntime.state, Date.now()).locked;
    const body = $('#lockBody');
    if (body) body.innerHTML = lockHTML();
    if (!stillLocked) clearInterval(lockRuntime.timer);
  }, 1000);
}

/** Records a failed lock attempt using core/lockout.js. */
function handleWrongTry() {
  lockRuntime.state = wrongTry(lockRuntime.state, Date.now());
  const body = $('#lockBody');
  if (body) body.innerHTML = lockHTML();
  const top = topPanel();
  if (top) $('h2', top.el)?.focus({ preventScroll: true });
  const status = lockStatus(lockRuntime.state, Date.now());
  say(status.locked ? 'Too many wrong tries.' : 'Wrong.');
  watchLock();
}

/** Asks for the Private PIN in a panel, creating it the first time. Result: true once it is right.
 * Where there is no PIN (the browser demo), there is nothing to ask. */
async function askPin() {
  const pin = ui.privatePin;
  if (!pin) return true;
  let making;
  try { making = !await pin.exists(); } catch {
    snack({ key: 'save-err', text: 'Could not read the Private PIN', sub: 'Try again.', seconds: 5 });
    return false;
  }
  return new Promise((resolve) => {
    pinRequest = { making, first: '', done: resolve };
    const digits = 'type="password" inputmode="numeric" maxlength="8"';
    openPanel({
      key: 'pin',
      title: making ? 'Create a Private PIN' : 'Private PIN',
      first: '#f-pin',
      body: `<div class="lockart">${icon('lock')}</div><p class="text center">${making ? '4 to 8 digits. Choose one that is not your phone’s PIN.' : 'Enter your Private PIN.'}</p><form id="pinForm" novalidate>${fieldHTML('pin', 'PIN', '', digits, 'big')}${making ? fieldHTML('pinAgain', 'PIN again', '', digits, 'big') : ''}</form>`,
      foot: `<button type="submit" form="pinForm" class="solid">${making ? 'Save PIN' : 'Open'}</button>${making ? '' : '<button type="button" class="part wide-btn" data-act="pinPhone">Use fingerprint or pattern</button><button type="button" class="part wide-btn" data-act="recover">Forgot the PIN?</button>'}`,
      onClose: () => finishPin(false),
    });
  });
}

/** Answers the waiting askPin once. */
function finishPin(ok) {
  const request = pinRequest;
  pinRequest = null;
  request?.done(ok);
}

/** Checks or saves the typed PIN. */
async function submitPin() {
  const request = pinRequest;
  if (!request) return;
  const value = $('#f-pin')?.value || '';
  fieldError('pin', '');
  if (request.making) {
    fieldError('pinAgain', '');
    if (!validPin(value)) { fieldError('pin', 'Use 4 to 8 digits.'); return; }
    if ($('#f-pinAgain')?.value !== value) { fieldError('pinAgain', 'The two PINs are not the same.'); return; }
    try { await ui.privatePin.set(value); } catch { fieldError('pin', 'Could not save the PIN. Try again.'); return; }
  } else {
    let result;
    try { result = await ui.privatePin.check(value); } catch { fieldError('pin', 'Could not check the PIN. Try again.'); return; }
    if (!result.ok) {
      fieldError('pin', result.locked ? `Too many wrong tries. Try again in ${formatWait(result.waitMs)}.` : `Wrong PIN. ${result.triesLeft === 1 ? '1 try' : `${result.triesLeft} tries`} left.`);
      const input = $('#f-pin');
      if (input) input.value = '';
      return;
    }
  }
  if (pinRequest !== request) return;
  pinRequest = null;
  // From the lock panel everything closes; from elsewhere (backup) only the PIN panel does.
  if (panelBy('lock')) closeAll(() => request.done(true));
  else { closePanel(panelBy('pin'), { force: true }); request.done(true); }
}

/** The phone's lock, with the Private PIN behind it. Result: as proveOwner. */
function whoIsIt(pinFirst) {
  const phone = async () => {
    const check = await verifyDeviceLock({ mode: 'unlock' });
    // The panel may have been measured while the system prompt covered the bars: measure it again.
    setTimeout(() => { const lock = panelBy('lock'); if (lock) fit(lock); }, 350);
    return check;
  };
  return proveOwner({ phone, pin: ui.privatePin, ask: askPin, pinFirst });
}

/** Opens Private once the phone's lock or the Private PIN says it is the owner. */
async function unlockNow({ pinFirst = false } = {}) {
  if (unlocking || lockStatus(lockRuntime.state, Date.now()).locked) return;
  unlocking = true;
  try {
    const check = await whoIsIt(pinFirst);
    if (!check?.ok) {
      // A phone with no screen lock is not a wrong try: say what to set up.
      if (/screen lock|unavailable/i.test(check?.reason || '')) snack({ key: 'save-err', text: check.reason, seconds: 6 });
      else if (!check?.cancelled) handleWrongTry();
      return;
    }
    await performUnlock(check.proof);
  } catch {
    snack({ key: 'save-err', text: 'Could not read the Private PIN', sub: 'Try again.', seconds: 5 });
  } finally {
    unlocking = false;
  }
}

/** Completes unlocking via platform/lock.js and store.unlock(), enabling screenshot protection before drawing Private. */
async function performUnlock(proof, { recovering = false } = {}) {
  if (!recovering && lockStatus(lockRuntime.state, Date.now()).locked) return;
  const store = getStore();
  const turn = lockRuntime.generation;
  /** True once something relocked Private after this unlock started. */
  const relocked = () => turn !== lockRuntime.generation;
  const ok = await trySave(() => store.unlock(proof));
  if (!ok) {
    // The lock check itself passed, so a server or network refusal is not a wrong try (R7).
    snack({ key: 'save-err', text: 'Could not open Private', sub: 'Try again later.', seconds: 5 });
    return;
  }
  if (relocked()) { store.lockPrivate?.(); return; }
  if (recovering && ui.privatePin) {
    // The account password was right: forget the old PIN and make a new one before anything is shown.
    try { await ui.privatePin.forget(); } catch { store.lockPrivate?.(); return; }
    lockRuntime.state = recovered();
    closeAll(async () => {
      store.lockPrivate?.();
      if (await askPin()) await performUnlock({ kind: 'device', demo: true });
    });
    return;
  }
  try {
    await setPrivateScreenProtected(true);
  } catch {
    try { store.lockPrivate?.(); } catch { /* ignore */ }
    snack({ key: 'save-err', text: 'Could not protect Private screen', sub: 'Screenshot protection is unavailable.', seconds: 5 });
    return;
  }
  if (relocked()) { store.lockPrivate?.(); releaseProtection(); return; }
  lockRuntime.state = recovering ? recovered() : rightTry(lockRuntime.state, Date.now());
  lockRuntime.unlocked = true;
  try { await store.syncNow?.(); } catch { /* offline private stays cached */ }
  if (relocked()) return;
  go('private');
}

/** Turns screenshot protection off, but never while the Private screen is still the one drawn. */
function releaseProtection() {
  if (ui.screen === 'private') return;
  Promise.resolve(setPrivateScreenProtected(false)).catch(() => {});
}

/** Runs work(store) with Private unlocked just for that, then relocks (backup and restore of private series).
 * Asks for the phone lock and follows the same wrong-try schedule. Result: { ok: true, result } or
 * { ok: false, reason }. Errors thrown by work reach the caller after the relock. */
export async function withPrivateAccess(work) {
  const store = getStore();
  if (!ui.adult || !store) return { ok: false, reason: 'Private is not available.' };
  if (lockStatus(lockRuntime.state, Date.now()).locked) return { ok: false, reason: 'Too many wrong tries. Try again later.' };
  const check = await whoIsIt(false);
  if (!check?.ok) {
    if (check?.cancelled) return { ok: false, reason: 'Unlock cancelled.' };
    lockRuntime.state = wrongTry(lockRuntime.state, Date.now());
    return { ok: false, reason: check?.reason || 'Private was not unlocked.' };
  }
  const turn = lockRuntime.generation;
  let opened = null;
  try { opened = await store.unlock(check.proof); } catch { opened = null; }
  if (!opened) return { ok: false, reason: 'Could not open Private. Try again later.' };
  try {
    lockRuntime.state = rightTry(lockRuntime.state, Date.now());
    try { await store.syncNow?.(); } catch { /* offline: only what this phone already holds */ }
    if (turn !== lockRuntime.generation) return { ok: false, reason: 'Private was locked again. Try once more.' };
    return { ok: true, result: await work(store) };
  } finally {
    store.lockPrivate?.();
  }
}

/** Builds the recovery input field for either account password or 6-digit email code. */
function recoverField(way) {
  return way === 'code'
    ? `<p class="text">A 6-digit code was sent to your account’s email.</p>${fieldHTML('code', 'Code', '', 'inputmode="numeric" maxlength="6"', 'big')}`
    : fieldHTML('password', 'Account password', '', 'type="password"');
}

/** Opens the lock recovery panel. */
export function recoverPanel(way = 'password', o = {}) {
  if (!isDemoLock()) {
    // On the phone the account password is the way back; an emailed code needs the server part, not built yet.
    openPanel({
      key: 'recover',
      title: ui.privatePin ? 'Forgot the PIN or lock?' : 'Forgot the lock?',
      ...o,
      body: `<p class="text">Type your account password. Then you make a new Private PIN.</p><form id="recoverForm" novalidate>${recoverField('password')}</form>`,
      foot: '<button type="submit" form="recoverForm" class="solid">Continue</button>',
    });
    return;
  }
  openPanel({
    key: 'recover',
    title: 'Forgot the lock?',
    ...o,
    body: `<div class="gap-b">${segHTML('recoverWay', [['password', 'Account password'], ['code', 'Emailed code']], way)}</div><form id="recoverForm" novalidate>${recoverField(way)}</form>`,
    foot: `<button type="submit" form="recoverForm" class="solid">Continue</button>`,
  });
}

/** Draws the Private section (only when unlocked and 18+; otherwise locked view or Library). */
export function privateHTML() {
  if (!ui.adult) return libraryHTML();
  const { privateEntries, settings } = state();
  // Drawing never touches screenshot protection: a redraw must not undo the one performUnlock is awaiting.
  if (!lockRuntime.unlocked) {
    return headHTML('Private', '', true) + `<div class="surface empty">${icon('lock')}<p>Locked.</p>${btn('lock', 'Unlock', true)}</div>`;
  }
  const blurredOn = settings.blurredSearch !== false;
  return headHTML('Private', `<button type="button" class="part icon-only" data-act="moveIn" aria-label="Move a series in" aria-haspopup="dialog">${icon('plus')}</button>`, true)
    + '<p class="lead-text veil">Screenshots are off in this section.</p>'
    + (ui.liveMode && !ui.synced ? '<p class="lead-text veil">Kept on this phone only. Signing out puts these back in your library.</p>' : '')
    + `<div class="list">${privateEntries.map((s) => cardHTML(s, { inPrivate: true })).join('') || '<div class="surface empty"><p>Nothing here yet.</p></div>'}
      ${blockHTML('Blurred search results', segHTML('blurSet', [['on', 'On'], ['off', 'Off']], blurredOn ? 'on' : 'off') + '<p class="hint pad-t">Searching a private title shows it blurred.</p>')}</div>`;
}

/** Opens the dialog to choose a library series to move into Private. */
export function moveInPanel(o = {}) {
  const { entries } = state();
  openPanel({
    key: 'movein',
    title: 'Move a series in',
    ...o,
    body: entries.map((s) => lineHTML('moveInYes', esc(s.title), `Read through ch. ${s.chapter}`, `data-id="${esc(s.id)}"`)).join('') || '<p class="text">Your library is empty.</p>',
  });
}

/** Moves a series between Library and Private via store.setPrivate, with Undo. */
async function movePrivacy(id, into) {
  const store = getStore();
  const s = into
    ? state().entries.find((e) => e.id === id)
    : state().privateEntries.find((e) => e.id === id);
  const title = s?.title || '';
  dropChapterSnacks(id);
  const res = await trySave(() => store.setPrivate(id, into));
  if (res === null) return;
  render();
  $('#screen h1')?.focus({ preventScroll: true });
  snack({
    key: 'move-' + id,
    text: into ? 'Moved in' : 'Moved to Library',
    sub: into ? '' : short(title),
    seconds: UNDO_SECONDS,
    buttons: [{
      label: 'Undo',
      fn: async () => {
        dropSnack('move-' + id, true);
        await trySave(() => store.setPrivate(id, !into));
        render();
      },
    }],
  });
}

/** Updates one unlocked Private card in place after +1 or Undo. */
function refreshHidden(s) {
  const card = $(`#screen .card[data-id="${CSS.escape(s.id)}"]`);
  if (!card || !s) return;
  const m = entryMetrics(s);
  const b = $('.read b', card);
  if (b) b.textContent = String(m.chapter);
  const book = $('.book', card);
  if (book) book.dataset.n = String(leaves(m.newCount));
}

/** Shows Undo +1 for the Private section without displaying the private title. */
function hiddenSnack(s) {
  snack({
    key: 'hplus',
    text: `Read through ch. ${s.chapter}`,
    seconds: state().undo?.seconds || UNDO_SECONDS,
    buttons: [{
      label: 'Undo +1',
      fn: async () => {
        const store = getStore();
        const undone = await trySave(() => store.undo());
        if (undone === null) { dropSnack('hplus', true); return; }
        const after = state().privateEntries.find((x) => x.id === s.id);
        if (after) refreshHidden(after);
        const u = state().undo;
        if (u?.seconds > 0 && u?.action) hiddenSnack(after || s);
        else dropSnack('hplus', true);
      },
    }],
  });
}

/** Registers Private screen, lock/recovery panels and actions. */
export function registerPrivate() {
  registerScreens({ private: privateHTML });
  onLeaveScreen((prev, next) => {
    if (prev === 'private' && next !== 'private') lockPrivateView();
  });
  registerActions({
    lock() { lockPanel(); },
    async wrongTry() {
      await verifyDeviceLock({ mode: 'wrong' });
      try { await getStore()?.unlock?.({ mode: 'wrong' }); } catch { /* ignore */ }
      handleWrongTry();
    },
    unlock() { return unlockNow(); },
    usePin() { return unlockNow({ pinFirst: true }); },
    pinPhone() {
      const request = pinRequest;
      pinRequest = null;
      closePanel(panelBy('pin'), { force: true });
      request?.done('phone');
    },
    recover() { recoverPanel(); },
    recoverWay(d) {
      press('recoverWay', d.key);
      const form = $('#recoverForm');
      if (form) form.innerHTML = recoverField(d.key);
    },
    moveIn() { moveInPanel(); },
    moveInYes(d) { closeAll(() => movePrivacy(d.id, true)); },
    moveOut(d) { movePrivacy(d.id, false); },
    async hiddenPlus(d) {
      const store = getStore();
      const res = await trySave(() => store.plusOne(d.id));
      if (res === null) return;
      buzz(state().settings.vibration);
      const updated = state().privateEntries.find((x) => x.id === d.id);
      if (updated) {
        refreshHidden(updated);
        hiddenSnack(updated);
      }
    },
    async blurSet(d) {
      await trySave(() => getStore().setSettings({ blurredSearch: d.key === 'on' }));
      press('blurSet', d.key);
    },
  });

  document.addEventListener('submit', async (e) => {
    if (e.target.id === 'pinForm') { e.preventDefault(); await submitPin(); return; }
    if (e.target.id !== 'recoverForm') return;
    e.preventDefault();
    const codeInput = $('#f-code');
    if (codeInput) {
      const res = await verifyDeviceLock({ mode: 'code', value: codeInput.value });
      if (!res?.ok) { fieldError('code', res?.reason || 'Could not verify.'); codeInput.focus(); return; }
      await performUnlock(res.proof, { recovering: true });
      return;
    }
    const passInput = $('#f-password');
    if (!isDemoLock()) {
      const value = passInput?.value || '';
      if (!value) { fieldError('password', 'Type your account password.'); passInput?.focus(); return; }
      await performUnlock({ kind: 'password', value }, { recovering: true });
      return;
    }
    const res = await verifyDeviceLock({ mode: 'password', value: passInput?.value || '' });
    if (!res?.ok) { fieldError('password', res?.reason || 'Could not verify.'); passInput?.focus(); return; }
    await performUnlock(res.proof, { recovering: true });
  });
}

/** Resets private lock state and clears private snacks when leaving Private. */
export function lockPrivateView() {
  lockRuntime.generation += 1;
  lockRuntime.unlocked = false;
  dropSnack('hplus', true);
  // While Private is still drawn, protection stays on; router.showScreen clears it after the swap.
  releaseProtection();
}
