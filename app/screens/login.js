// C1 login screen ported from www/: look, copy, validation, keyboard scrolling, and system bar polarity.
// Four steps share one form: log in, create account, ask for a reset code, and set a new password with it.

import { usernameProblem } from '../core/username.js';
import { MIN_PASSWORD } from '../data/accounts.js';
import { $ } from '../ui/dom.js';
import { submitState } from '../ui/micro.js';

let cleanup = null;

/** What each step shows. `links` are [step or action, label]. */
const STEPS = {
  login: { title: 'Log in', intro: 'Open your manga library.', submit: 'Log in', password: 'Password', links: [['forgot', 'Forgot password?'], ['create', 'Create account']] },
  create: { title: 'Create account', intro: `Use your email and a password of at least ${MIN_PASSWORD} characters.`, submit: 'Create account', password: 'New password', links: [['login', 'Back to log in'], ['resend', 'Send email again']] },
  forgot: { title: 'Reset password', intro: 'We email you a code.', submit: 'Send code', password: '', links: [['login', 'Back to log in'], ['reset', 'I have a code']] },
  reset: { title: 'New password', intro: `Enter the code from your email and a new password of at least ${MIN_PASSWORD} characters.`, submit: 'Set new password', password: 'New password', links: [['login', 'Back to log in'], ['forgot', 'Send a new code']] },
};

/** Syncs --vv-height and --vv-top from visualViewport for the C1 login column. */
function syncVisualViewport() {
  const vv = typeof window !== 'undefined' ? window.visualViewport : null;
  const root = document.documentElement;
  if (!vv) {
    root.style.removeProperty('--vv-height');
    root.style.removeProperty('--vv-top');
    return;
  }
  root.style.setProperty('--vv-height', `${Math.round(vv.height)}px`);
  root.style.setProperty('--vv-top', `${Math.round(vv.offsetTop)}px`);
}

/** Updates Android status/nav bar icon polarity for the C1 yellow hero vs scrolled/light states. */
export function syncLoginSystemBars() {
  const isAuth = document.body.classList.contains('auth-active');
  const isLight = document.documentElement.dataset.theme === 'light' || document.body.classList.contains('light');
  const isAuthScrolled = document.body.classList.contains('auth-scrolled');
  globalThis.AppSystemBars?.setStyle?.(isLight || (isAuth && !isAuthScrolled), isLight);
}

/** Updates .auth-scrolled based on window scroll offset and refreshes system bar polarity. */
function syncScrollChrome() {
  const isAuth = document.body.classList.contains('auth-active');
  const scrolled = isAuth && (globalThis.scrollY || 0) > 8;
  document.body.classList.toggle('auth-scrolled', scrolled);
  syncLoginSystemBars();
}

/** Scrolls the focused login input and the Log in submit button cleanly above the virtual keyboard. */
function ensureLoginControlVisible(target) {
  const host = $('#auth');
  if (!target || !target.isConnected || !host || !host.contains(target)) return;
  const vv = typeof window !== 'undefined' ? window.visualViewport : null;
  const vvTop = vv ? vv.offsetTop : 0;
  const vvHeight = vv ? vv.height : innerHeight;
  const vvBottom = vvTop + vvHeight;

  target.scrollIntoView?.({ block: 'nearest', inline: 'nearest', behavior: 'instant' });
  const submitBtn = $('#authSubmit');
  if (submitBtn) {
    const tRect = target.getBoundingClientRect();
    const sRect = submitBtn.getBoundingClientRect();
    if (sRect.bottom > vvBottom - 8) {
      const safeTop = parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--safe-area-inset-top')) || 0;
      const maxScroll = Math.max(0, tRect.top - (vvTop + safeTop + 16));
      const needed = sRect.bottom - (vvBottom - 12);
      if (needed > 0 && needed <= maxScroll) {
        scrollBy?.({ top: needed, left: 0, behavior: 'instant' });
      }
    }
  }
  syncScrollChrome();
}

/** Builds the accessible error presenter matching www/app.js createAuthPresenter. */
function createAuthPresenter({ errorEl, emailInput, passwordInput }) {
  const fields = { email: emailInput, password: passwordInput };
  const baseDescribedBy = new Map();
  for (const input of [emailInput, passwordInput]) {
    const desc = input?.getAttribute?.('aria-describedby');
    if (desc) baseDescribedBy.set(input, desc.split(' ').filter(Boolean));
  }

  /** Sets or clears aria-describedby on a field. */
  function setDescribedBy(input, ids) {
    if (ids.length) input.setAttribute('aria-describedby', ids.join(' '));
    else input.removeAttribute('aria-describedby');
  }

  /** Clears current error message and invalid field flags. */
  function clearProblem() {
    errorEl.textContent = '';
    errorEl.setAttribute('role', 'alert');
    for (const input of [emailInput, passwordInput]) {
      if (!input || input.isConnected === false) continue;
      input.removeAttribute('aria-invalid');
      setDescribedBy(input, baseDescribedBy.get(input) || []);
    }
  }

  /** Shows an inline validation or sign-in error and focuses the invalid field without duplicate AT announcement. */
  function showProblem({ message, field } = {}) {
    clearProblem();
    const input = field && fields[field];
    const moveFocusToInput = Boolean(input && input.isConnected !== false);
    if (moveFocusToInput) {
      errorEl.removeAttribute('role');
      input.setAttribute('aria-invalid', 'true');
      setDescribedBy(input, [...(baseDescribedBy.get(input) || []), errorEl.id]);
    } else {
      errorEl.setAttribute('role', 'alert');
    }
    errorEl.textContent = String(message || 'Could not log in.');
    if (!moveFocusToInput) return;
    /** Focuses the field after controls re-enable. */
    const focusTarget = () => {
      if (errorEl.isConnected !== false && errorEl.textContent === errorEl.textContent) input.focus?.();
    };
    if (input.disabled) setTimeout(focusTarget, 0);
    else focusTarget();
  }

  return { clearProblem, showProblem };
}

/** Hides the login stage and restores normal app shell chrome. */
export function hideLogin() {
  cleanup?.();
  cleanup = null;
  const host = $('#auth');
  if (host) {
    host.querySelectorAll('input').forEach((input) => { input.value = ''; });
    host.replaceChildren?.();
    host.hidden = true;
  }
  document.body.classList.remove('auth-active', 'auth-scrolled');
  syncLoginSystemBars();
}

/** Renders the C1 Log in stage into #auth and connects sign-in with the provided auth adapter. */
export function showLogin({ auth, onSignedIn, notice = '' } = {}) {
  hideLogin();
  const host = $('#auth');
  if (!host) return;

  document.body.classList.add('auth-active');
  host.hidden = false;
  host.innerHTML = `<section class="auth-stage" aria-labelledby="authTitle">
    <div class="auth-backdrop" aria-hidden="true">
      <div class="auth-art-soft"></div>
      <div class="auth-art-sharp"></div>
      <div class="auth-shade"></div>
    </div>
    <div class="auth-column">
      <div class="auth-hero" aria-hidden="true">
        <div class="auth-kanji" lang="ja" aria-hidden="true">漫画図書館</div>
        <div class="auth-brand">Manga<br>Toshokan</div>
      </div>
      <section class="auth-card">
        <h1 id="authTitle" tabindex="-1">Log in</h1>
        <p id="authIntro" class="auth-note"></p>
        <form id="authForm" method="post" novalidate data-action="Log in">
          <div class="auth-field" id="emailField">
            <label for="authEmail">Email address</label>
            <input id="authEmail" name="email" type="email" inputmode="email" autocomplete="username"
              autocapitalize="none" spellcheck="false" placeholder="you@email.com" required>
          </div>
          <div class="auth-field" id="nameField" hidden>
            <label for="authUsername">Username</label>
            <input id="authUsername" name="username" autocomplete="off" autocapitalize="none" autocorrect="off"
              spellcheck="false" maxlength="24" placeholder="e.g. night.reader">
          </div>
          <div class="auth-field" id="codeField" hidden>
            <label for="authCode">Code from the email</label>
            <input id="authCode" name="code" inputmode="numeric" autocomplete="one-time-code" spellcheck="false">
          </div>
          <div class="auth-field" id="passwordField">
            <label for="authPassword">Password</label>
            <div class="auth-password">
              <input id="authPassword" name="password" type="password" autocomplete="current-password"
                autocapitalize="none" autocorrect="off" spellcheck="false" placeholder="Your password" required>
              <button id="authReveal" class="btn-text" type="button" aria-label="Show password" aria-controls="authPassword">Show</button>
            </div>
          </div>
          <p id="authError" class="auth-error" role="alert" tabindex="-1"></p>
          <div id="authHandoff" class="auth-handoff" hidden>
            <button id="authHandoffBtn" class="btn-text" type="button">New here? Create an account</button>
          </div>
          <button id="authSubmit" class="btnx primary" type="submit">Log in</button>
          <div id="authLinks" class="auth-links">
            <button id="authForgotLink" class="btn-text" type="button">Forgot password?</button>
            <button id="authCreateLink" class="btn-text" type="button">Create account</button>
          </div>
        </form>
      </section>
    </div>
  </section>`;

  const titleEl = $('#authTitle', host);
  const introEl = $('#authIntro', host);
  const form = $('#authForm', host);
  const emailInput = $('#authEmail', host);
  const passwordInput = $('#authPassword', host);
  const revealBtn = $('#authReveal', host);
  const submitBtn = $('#authSubmit', host);
  const errorEl = $('#authError', host);
  const handoff = $('#authHandoff', host);
  const handoffBtn = $('#authHandoffBtn', host);

  const introText = ['Open your manga library.', notice].filter(Boolean).join(' ');
  introEl.textContent = introText;
  titleEl.setAttribute('aria-describedby', 'authIntro');

  const presenter = createAuthPresenter({ errorEl, emailInput, passwordInput });
  let submitting = false;
  let step = 'login';
  const codeInput = $('#authCode', host);
  // Some servers take a username as well as an email, and have no emailed codes.
  const byName = auth?.accepts === 'username';
  const minPassword = auth?.minPassword || MIN_PASSWORD;
  const nameInput = $('#authUsername', host);
  const linkButtons = [$('#authForgotLink', host), $('#authCreateLink', host)];

  /** Says that something worked, without the warning mark. */
  const tell = (message) => {
    presenter.clearProblem();
    errorEl.classList?.add('info');
    errorEl.textContent = message;
  };
  const problem = (value) => {
    errorEl.classList?.remove('info');
    presenter.showProblem(value);
  };

  /** Where the quiet line under an error leads: 'create' after a failed log-in, 'login' after a taken sign-up. */
  let handoffTo = '';
  let handoffKind = '';

  /** Shows the quiet line under the error. It never says whether an account exists. */
  function offerHandoff(to, label, kind = '') {
    handoffTo = to;
    handoffKind = kind;
    if (!handoff || !handoffBtn) return;
    handoffBtn.textContent = label;
    handoff.hidden = false;
  }
  function hideHandoff() {
    handoffTo = '';
    handoffKind = '';
    if (handoff) handoff.hidden = true;
  }

  /** Redraws the shared form for one step. The email stays; passwords and codes are emptied. */
  function show(next) {
    step = next;
    const now = STEPS[step];
    presenter.clearProblem();
    hideHandoff();
    errorEl.classList?.remove('info');
    titleEl.textContent = now.title;
    introEl.textContent = step === 'login' ? [now.intro, notice].filter(Boolean).join(' ') : now.intro;
    submitBtn.textContent = now.submit;
    $('#passwordField', host).hidden = !now.password;
    $('#codeField', host).hidden = step !== 'reset';
    passwordInput.value = '';
    codeInput.value = '';
    passwordInput.type = 'password';
    revealBtn.textContent = 'Show';
    passwordInput.setAttribute('autocomplete', step === 'login' ? 'current-password' : 'new-password');
    passwordInput.setAttribute('placeholder', step === 'login' ? 'Your password' : `At least ${minPassword} characters`);
    const label = $('label[for="authPassword"]', host);
    if (label) label.textContent = now.password;
    linkButtons.forEach((button, i) => { button.textContent = now.links[i][1]; });
    if (byName) dress();
  }

  /** Words and fields for a server that signs in by email or username. */
  function dress() {
    $('#nameField', host).hidden = step !== 'create';
    const either = step === 'login';
    emailInput.type = either ? 'text' : 'email';
    emailInput.setAttribute('inputmode', 'email');
    emailInput.setAttribute('placeholder', either ? 'you@email.com or username' : 'you@email.com');
    const label = $('label[for="authEmail"]', host);
    if (label) label.textContent = either ? 'Email or username' : 'Email address';
    if (step === 'create') introEl.textContent = `Pick a username and a password of at least ${minPassword} characters.`;
    const [first, second] = linkButtons;
    if (first) first.hidden = either;
    if (second) second.hidden = step === 'create';
  }
  if (byName) dress();

  /** Disables/enables controls and hides revealed password while a sign-in request is in flight. */
  function setBusy(busy) {
    if (busy) {
      presenter.clearProblem();
      hideHandoff();
      if (passwordInput.type === 'text') {
        passwordInput.type = 'password';
        revealBtn.textContent = 'Show';
        revealBtn.setAttribute('aria-label', 'Show password');
      }
    }
    form.setAttribute('aria-busy', String(busy));
    for (const control of form.elements || []) control.disabled = busy;
    if (busy) submitState(submitBtn, 'busy'); else submitBtn.textContent = STEPS[step].submit;
  }

  revealBtn?.addEventListener('click', () => {
    const showing = passwordInput.type === 'password';
    passwordInput.type = showing ? 'text' : 'password';
    revealBtn.textContent = showing ? 'Hide' : 'Show';
    revealBtn.setAttribute('aria-label', showing ? 'Hide password' : 'Show password');
  });

  /** Runs one request with the form held still. onError(err) returns true when it already showed the problem. */
  async function run(work, onError) {
    if (submitting) return;
    if (globalThis.navigator?.onLine === false) { problem({ message: 'You are offline. Connect to the internet and try again.' }); return; }
    submitting = true;
    setBusy(true);
    try {
      await work();
      submitting = false;
      setBusy(false);
    } catch (err) {
      submitting = false;
      setBusy(false);
      if (onError?.(err)) return;
      problem({ message: String(err?.message || 'That did not work. Try again.') });
    }
  }

  /** Moves from the quiet line to the other form with what was typed. A password is never carried. */
  handoffBtn?.addEventListener('click', () => {
    const to = handoffTo;
    const kind = handoffKind;
    const typed = String(emailInput.value || '').trim();
    const typedName = String(nameInput.value || '').trim();
    if (to !== 'create' && to !== 'login') return;
    show(to);
    passwordInput.value = '';
    if (to === 'create') {
      if (typed.includes('@')) { emailInput.value = typed; (byName ? nameInput : passwordInput).focus?.(); return; }
      emailInput.value = '';
      if (byName) { nameInput.value = typed; emailInput.focus?.(); } else emailInput.focus?.();
      return;
    }
    // Back to log-in: the field that clashed is the one to carry.
    emailInput.value = kind === 'USERNAME_TAKEN' && typedName ? typedName : typed;
    passwordInput.focus?.();
  });

  /** The email field when it holds an address, otherwise '' after saying so. */
  function address() {
    const email = String(emailInput.value || '').trim();
    if (email && !emailInput.validity?.typeMismatch && /^[^\s@]+@[^\s@]+$/.test(email)) return email;
    problem({ field: 'email', message: 'Enter a valid email address.' });
    return '';
  }

  linkButtons.forEach((button, i) => button?.addEventListener('click', () => {
    const [to] = STEPS[step].links[i];
    if (to !== 'resend') {
      // Emailed codes need a server that sends them; creating by username does not.
      if (to !== 'login' && !auth?.sendCode && !(to === 'create' && byName)) { problem({ message: 'This is not available here.' }); return; }
      show(to);
      return;
    }
    const email = address();
    if (email) run(async () => { await auth.resend(email); tell('If the account still needs confirming, a new email is on its way.'); });
  }));

  form?.addEventListener('input', () => { presenter.clearProblem(); hideHandoff(); });
  form?.addEventListener('submit', async (event) => {
    event.preventDefault();
    if (submitting) return;
    const password = String(passwordInput.value || '');
    let email = '';
    if (byName && step === 'login') {
      email = String(emailInput.value || '').trim();
      if (!email) problem({ field: 'email', message: 'Enter your email or username.' });
    } else email = address();
    if (!email) return;
    errorEl.classList?.remove('info');

    if (step === 'forgot') {
      await run(async () => {
        await auth.sendCode(email);
        show('reset');
        tell('If this email has an account, a code is on its way.');
      });
      return;
    }
    if (step !== 'login' && Array.from(password).length < minPassword) {
      problem({ field: 'password', message: `Use at least ${minPassword} characters.` });
      return;
    }
    if (step === 'create' && byName) {
      const username = String(nameInput.value || '').trim();
      const wrong = usernameProblem(username);
      if (wrong) { problem({ message: wrong }); return; }
      await run(async () => {
        const { session } = await auth.signUp(email, password, username);
        hideLogin();
        await onSignedIn?.(session);
      }, (err) => {
        if (err?.code !== 'EMAIL_TAKEN' && err?.code !== 'USERNAME_TAKEN') return false;
        problem({ message: 'That email or username is already in use.' });
        offerHandoff('login', 'Log in instead', err.code);
        return true;
      });
      return;
    }
    if (step === 'create') {
      await run(async () => {
        await auth.signUp(email, password);
        passwordInput.value = '';
        tell('Check your email. Open the link in it, then come back and log in.');
      });
      return;
    }
    if (step === 'reset') {
      const code = String(codeInput.value || '').trim();
      if (!code) { problem({ message: 'Enter the code from the email.' }); return; }
      await run(async () => {
        await auth.resetPassword(email, code, password);
        show('login');
        tell('Password changed. Log in with the new one.');
      });
      return;
    }
    if (!password) {
      presenter.showProblem({ field: 'password', message: 'Enter your password.' });
      return;
    }
    if (globalThis.navigator?.onLine === false) {
      presenter.showProblem({ message: 'You are offline. Connect to the internet and try again.' });
      return;
    }
    if (!auth) {
      presenter.showProblem({ message: 'Sign-in is not configured.' });
      return;
    }

    submitting = true;
    setBusy(true);
    try {
      const signInFn = auth.signIn || auth.login || auth.signInWithPassword;
      if (typeof signInFn !== 'function') throw new Error('Sign-in is unavailable.');
      const res = signInFn.length >= 2
        ? await signInFn.call(auth, email, password)
        : await signInFn.call(auth, { email, password });
      if (res?.error) throw res.error;
      if (res?.ok === false) throw new Error(res.message || 'Wrong email or password.');
      const session = res?.session || res?.account || res?.user || (await auth.getSession?.()) || { email };
      hideLogin();
      await onSignedIn?.(session);
    } catch (err) {
      if (host.isConnected && !host.hidden) {
        submitting = false;
        setBusy(false);
        problem({ message: err?.message ? String(err.message) : 'Wrong email or password.' });
        // Same words for every failed log-in; only a stranger-friendly way forward is added.
        if (!err?.code || err.code === 'INVALID_CREDENTIALS') offerHandoff('create', 'New here? Create an account');
      }
    }
  });

  syncVisualViewport();
  syncScrollChrome();

  /** Handles focus entering an input on the login stage. */
  const onFocusIn = (e) => {
    const t = e.target;
    if (t && t.matches?.('input')) ensureLoginControlVisible(t);
  };
  /** Handles visual viewport changes from keyboard show/hide. */
  const onVvResize = () => {
    syncVisualViewport();
    if (document.activeElement) ensureLoginControlVisible(document.activeElement);
  };
  addEventListener('scroll', syncScrollChrome, { passive: true });
  document.addEventListener('focusin', onFocusIn);
  const vv = typeof window !== 'undefined' ? window.visualViewport : null;
  vv?.addEventListener('resize', onVvResize);
  vv?.addEventListener('scroll', syncVisualViewport);

  cleanup = () => {
    removeEventListener('scroll', syncScrollChrome);
    document.removeEventListener('focusin', onFocusIn);
    vv?.removeEventListener('resize', onVvResize);
    vv?.removeEventListener('scroll', syncVisualViewport);
  };
}
