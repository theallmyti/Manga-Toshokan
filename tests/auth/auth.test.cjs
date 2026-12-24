const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { createAuthFlow, createTemporaryAuth, authProblem, passwordProblem, createAuthPresenter, extractHashNotice } = require("../../www/app.js");

const email = "reader@example.test";
const password = "  a long passphrase  ";
const code = "012345";
const account = { id: "reader", email };
const session = { user: account, access_token: "mock-access", refresh_token: "mock-refresh" };
const ok = { data: {}, error: null };
const failure = (code, status = 400) => ({ error: { code, status, message: "private provider detail" } });
function deferred() {
  let resolve;
  const promise = new Promise(done => { resolve = done; });
  return { promise, resolve };
}

// Only persistent clients restore sessions and receive events from the app's
// storage key. Each temporary client has its own in-memory session like auth-js.
function setup(handlers = {}, disk = {}) {
  const calls = [], views = [], issues = [], pending = [], library = [], configs = [];
  let time = 0, cleared = 0;
  function makeAuth(transient) {
    let active = transient ? null : disk.session;
    function saveSession(next) {
      active = next;
      if (!transient) {
        disk.session = active;
        if (active) library.push(active.user.id);
      }
    }
    async function invoke(name, args, normal) {
      calls.push({ name, args, transient });
      return handlers[name] ? handlers[name](...args) : normal;
    }
    return {
      async setSession(tokens) {
        assert.equal(transient, false);
        assert.deepEqual(tokens, { access_token: session.access_token, refresh_token: session.refresh_token });
        const result = await invoke("install", [tokens], { data: { session } });
        if (result.data?.session) saveSession(result.data.session);
        return result;
      },
      async signInWithPassword(input) {
        const result = await invoke("login", [input], { data: { session } });
        if (result.data?.session) saveSession(result.data.session);
        return result;
      },
      async signUp(input) {
        const result = await invoke("create", [input], { data: { user: account, session: null } });
        if (result.data?.session) saveSession(result.data.session);
        return result;
      },
      resetPasswordForEmail: (...args) => invoke("mail", args, ok),
      resend: (...args) => invoke("resend", args, ok),
      async verifyOtp(input) {
        const result = await invoke("verify", [input], { data: { session } });
        if (result.data?.session) saveSession(result.data.session);
        return result;
      },
      updateUser(input) {
        assert.equal(active?.user.id, account.id);
        return invoke("update", [input], { data: { user: account } });
      },
      async signOut({ scope }) {
        const result = await invoke(scope, [], ok);
        if (scope === "local" && !result.error) saveSession(null);
        return result;
      },
      async stopAutoRefresh() {},
    };
  }
  const primary = makeAuth(false);
  if (disk.session) library.push(disk.session.user.id);
  const flow = createAuthFlow({
    auth: primary, now: () => time,
    temporaryAuth: () => createTemporaryAuth((_url, _key, { auth }) => {
      configs.push(auth);
      return { auth: makeAuth(auth.persistSession === false) };
    }),
    render: (view, email, note) => views.push({ view, email, note }),
    busy: value => pending.push(value), problem: issue => issues.push(issue),
    clearFields: () => { cleared++; },
  });
  flow.open("login");
  return { flow, calls, views, issues, pending, library, disk, configs,
    current: () => views.at(-1), cleared: () => cleared, tick: ms => { time += ms; } };
}

test("new password rules count Unicode code points and UTF-8 bytes, preserving spaces", () => {
  assert.match(passwordProblem("🐈".repeat(11), email), /12/);
  assert.equal(passwordProblem("🐈".repeat(18), email), "");
  assert.match(passwordProblem("🐈".repeat(19), email), /72/);
  assert.equal(passwordProblem("é".repeat(36), email), "");
  assert.equal(passwordProblem("a".repeat(72), email), "");
  assert.match(passwordProblem("a".repeat(73), email), /72/);
  assert.ok(passwordProblem("my-" + email.toUpperCase(), email));
  assert.ok(passwordProblem("PASSWORD1234", email));
  assert.equal(passwordProblem(password, email), "");
});

test("login accepts an existing short password verbatim and trims only email", async () => {
  const ui = setup();
  await ui.flow.submit({ email: " " + email + " ", password: " x " });
  assert.deepEqual(ui.calls[0].args, [{ email, password: " x " }]);
  assert.equal(ui.cleared(), 1);
  assert.deepEqual(ui.library, ["reader"]);
});

test("invalid inputs focus the first problem without contacting Auth", async () => {
  const ui = setup();
  await ui.flow.submit({ email: "abc" });
  await ui.flow.submit({ email, password: "" });
  ui.flow.open("create");
  await ui.flow.submit({ email, password: "short" });
  ui.flow.open("reset", email);
  for (const bad of ["12345", "12345a", "12345678901"]) await ui.flow.submit({ code: bad, password });
  await ui.flow.submit({ code, password: email });
  assert.deepEqual(ui.issues.map(i => i.field), ["email", "password", "password", "code", "code", "code", "password"]);
  assert.equal(ui.calls.length, 0);
});

test("login errors are fixed and enumeration-safe, including legacy error messages", async () => {
  const a = authProblem(failure("invalid_credentials").error, "login");
  assert.deepEqual(a, authProblem(failure("user_not_found").error, "login"));
  assert.deepEqual(a, authProblem({ message: "Invalid login credentials" }, "login"));
  assert.match(authProblem({ message: "Email not confirmed" }, "login").message, /confirmation link/);
  assert.match(authProblem(failure("email_not_confirmed").error, "login").message, /confirmation link/);
  assert.match(authProblem(failure("anything", 429).error, "login").message, /Wait/);
  assert.match(authProblem(new TypeError("private network detail"), "login").message, /connection/);
  assert.match(authProblem({ name: "AuthRetryableFetchError", status: 0 }, "forgot").message, /connection/);
  assert.doesNotMatch(a.message, /private/);
});

test("create shows the same confirmation for new, obfuscated, already registered and auto-confirmed users", async () => {
  let baseline;
  for (const result of [ok, { data: { user: { identities: [] } } }, failure("user_already_exists"),
    { error: { message: "User already registered" } }, { data: { session } }]) {
    const ui = setup({ create: () => result });
    ui.flow.open("create");
    await ui.flow.submit({ email, password });
    assert.equal(ui.current().view, "check");
    assert.deepEqual(ui.issues, []);
    assert.deepEqual(ui.library, []);
    assert.equal(ui.disk.session, undefined);
    assert.equal(ui.flow.cooldown(), 60);
    baseline ??= ui.current();
    assert.deepEqual(ui.current(), baseline);
  }
});

test("resend enforces the deadline, keeps over_email_send_rate_limit neutral, and shows over_request_rate_limit", async () => {
  let mode = "mail-limit";
  const ui = setup({
    resend: () => mode === "mail-limit" ? failure("over_email_send_rate_limit", 429)
      : mode === "req-limit" ? failure("over_request_rate_limit", 429)
      : failure("user_not_found"),
  });
  ui.flow.open("create");
  await ui.flow.submit({ email, password }, { captchaToken: "mock" });
  assert.deepEqual(ui.calls[0].args[0].options, { captchaToken: "mock" });
  await ui.flow.resend();
  assert.equal(ui.calls.filter(c => c.name === "resend").length, 0);
  ui.tick(60000);
  await ui.flow.resend();
  assert.deepEqual(ui.issues, []);
  assert.equal(ui.current().view, "check");
  assert.equal(ui.flow.cooldown(), 60);
  mode = "req-limit";
  ui.tick(60000);
  await ui.flow.resend();
  assert.match(ui.issues.at(-1).message, /Wait/);
  assert.equal(ui.flow.cooldown(), 60);
  mode = "not-found";
  ui.tick(60000);
  await ui.flow.resend();
  assert.deepEqual(ui.calls.at(-1).args, [{ type: "signup", email }]);
  assert.equal(ui.current().view, "check");
  assert.equal(ui.flow.cooldown(), 60);
});

test("reset mail is neutral for known, unknown and over_email_send_rate_limit, and reports request rate or connection failures", async () => {
  for (const [response, expected] of [
    [() => ok, null],
    [() => failure("user_not_found"), null],
    [() => failure("over_email_send_rate_limit", 429), null],
    [() => failure("over_request_rate_limit", 429), /Wait/],
    [() => ({ error: { status: 429, message: "rate limited" } }), /Wait/],
    [() => { throw new TypeError("network"); }, /connection/],
  ]) {
    const ui = setup({ mail: response });
    ui.flow.open("forgot");
    await ui.flow.submit({ email });
    if (expected) {
      assert.equal(ui.current().view, "forgot");
      assert.match(ui.issues[0].message, expected);
    } else {
      assert.deepEqual(ui.issues, []);
      assert.deepEqual(ui.current(), { view: "reset", email, note: "" });
    }
    assert.deepEqual(ui.library, []);
  }
});

test("a double submit sends one request, and stale errors cannot change a newer view or session", async () => {
  for (const next of ["create", null]) {
    const reply = deferred();
    const ui = setup({ login: () => reply.promise });
    const first = ui.flow.submit({ email, password });
    await ui.flow.submit({ email, password });
    assert.equal(ui.calls.length, 1);
    assert.deepEqual(ui.pending, [true]);
    ui.flow.open(next);
    reply.resolve(failure("invalid_credentials"));
    await first;
    assert.equal(ui.current().view, next);
    assert.deepEqual(ui.issues, []);
    assert.deepEqual(ui.pending, [true]);
  }
});

test("a stale successful login cannot replace a newer account, and a failed session handoff is cleaned up", async () => {
  const reply = deferred();
  const ui = setup({ login: () => reply.promise });
  const first = ui.flow.submit({ email, password });
  ui.flow.open(null);
  ui.disk.session = { user: { id: "another-reader" } };
  reply.resolve({ data: { session } });
  await first;
  assert.deepEqual(ui.calls.map(c => c.name), ["login", "local"]);
  assert.equal(ui.disk.session.user.id, "another-reader");
  const rejected = setup({ install: () => failure("invalid_token") });
  await rejected.flow.submit({ email, password });
  assert.equal(rejected.current().view, "login");
  assert.equal(rejected.issues.length, 1);
  assert.deepEqual(rejected.calls.map(c => c.name), ["login", "install", "local"]);
  assert.deepEqual(rejected.library, []);
});

test("recovery isolates verification, saves the exact password, revokes others, then disposes the reset session", async () => {
  const ui = setup();
  ui.flow.open("forgot");
  await ui.flow.submit({ email });
  await ui.flow.submit({ code: "0012345678", password });
  assert.deepEqual(ui.calls.map(c => c.name), ["mail", "verify", "update", "others", "local"]);
  assert.deepEqual(ui.calls[1].args[0], { email, token: "0012345678", type: "recovery" });
  assert.deepEqual(ui.calls[2].args[0], { password });
  assert.match(ui.configs[0].storageKey, /^manga-transient-auth-/);
  assert.equal(ui.configs[0].persistSession, false);
  assert.equal(ui.configs[0].autoRefreshToken, false);
  assert.equal(ui.configs[0].detectSessionInUrl, false);
  assert.equal(typeof ui.configs[0].lock, "function");
  assert.equal(ui.current().view, "done");
  assert.deepEqual(ui.library, []);
  await ui.flow.submit();
  assert.equal(ui.current().view, "login");
});

test("verification error, missing session and rejected request leave the code form usable", async () => {
  for (const verify of [() => failure("otp_expired"), () => ok, () => { throw new TypeError(); }]) {
    const ui = setup({ verify });
    ui.flow.open("reset", email);
    await ui.flow.submit({ code, password });
    assert.deepEqual(ui.calls.map(c => c.name), ["verify", "local"]);
    assert.ok(ui.issues.length);
    assert.equal(ui.current().view, "reset");
    assert.deepEqual(ui.library, []);
  }
});

test("update failure consumes the code and returns to a fresh request; cleanup failures are disclosed", async () => {
  for (const update of [() => failure("weak_password"), () => ok, () => { throw new TypeError(); }]) {
    const ui = setup({ update, local: () => failure("network") });
    ui.flow.open("reset", email);
    await ui.flow.submit({ code, password });
    assert.deepEqual(ui.calls.map(c => c.name), ["verify", "update", "local"]);
    assert.equal(ui.current().view, "forgot");
    assert.match(ui.current().note, /fresh code/);
    assert.match(ui.current().note, /temporary reset session/);
    assert.deepEqual(ui.library, []);
  }
});

test("revocation and local sign-out failures do not misreport a saved password as unsaved", async () => {
  for (const others of [() => failure("network"), () => { throw new TypeError(); }]) {
    const ui = setup({ others, local: () => { throw new TypeError(); } });
    ui.flow.open("reset", email);
    await ui.flow.submit({ code, password });
    assert.equal(ui.current().view, "done");
    assert.match(ui.current().note, /Other sessions may still be active/);
    assert.match(ui.current().note, /temporary reset session/);
    assert.deepEqual(setup({}, ui.disk).library, []);
  }
});

test("local cleanup failure alone is distinct from failed revocation, including an uncertain verify", async () => {
  const ui = setup({ local: () => failure("network") });
  ui.flow.open("reset", email);
  await ui.flow.submit({ code, password });
  assert.equal(ui.current().view, "done");
  assert.match(ui.current().note, /temporary reset session/);
  assert.doesNotMatch(ui.current().note, /Other sessions/);
  const uncertain = setup({ verify: () => { throw new TypeError(); }, local: () => failure("network") });
  uncertain.flow.open("reset", email);
  await uncertain.flow.submit({ code, password });
  assert.equal(uncertain.current().view, "forgot");
  assert.match(uncertain.current().note, /fresh code/);
  assert.deepEqual(setup({}, uncertain.disk).library, []);
});

test("an exit during verification skips the password change and closes the temporary session", async () => {
  const reply = deferred();
  const ui = setup({ verify: () => reply.promise });
  ui.flow.open("reset", email);
  const first = ui.flow.submit({ code, password });
  ui.flow.open("login");
  reply.resolve({ data: { session } });
  await first;
  assert.deepEqual(ui.calls.map(c => c.name), ["verify", "local"]);
  assert.equal(ui.current().view, "login");
  assert.deepEqual(ui.library, []);
});

test("reload after OTP verification cannot restore the recovery session; an in-flight save still revokes others", async () => {
  const updating = deferred(), reply = deferred();
  const ui = setup({ update() { updating.resolve(); return reply.promise; } });
  ui.flow.open("reset", email);
  const first = ui.flow.submit({ code, password });
  await updating.promise;
  const reloaded = setup({}, ui.disk);
  assert.deepEqual(reloaded.library, []);
  assert.equal(reloaded.current().view, "login");
  ui.flow.open(null); // a separate primary account took over
  reply.resolve({ data: { user: account } });
  await first;
  assert.deepEqual(ui.calls.map(c => c.name), ["verify", "update", "others", "local"]);
  assert.equal(ui.current().view, null);
  assert.equal(ui.cleared(), 0);
});

function stubEl(id, attrs = {}) {
  const map = new Map(Object.entries(attrs));
  let focused = 0;
  return {
    id,
    value: "",
    textContent: "",
    disabled: false,
    isConnected: true,
    getAttribute: k => (map.has(k) ? map.get(k) : null),
    setAttribute: (k, v) => map.set(k, String(v)),
    removeAttribute: k => map.delete(k),
    focus: () => { focused++; },
    focusedCount: () => focused,
  };
}

test("password guidance avoids repeating the error message, keeps ARIA attributes accurate, and announces once", () => {
  const html = fs.readFileSync(path.join(__dirname, "../../www/index.html"), "utf8");
  const hintMatch = html.match(/<p id="passwordHint"[^>]*>([\s\S]*?)<\/p>/);
  assert.ok(hintMatch);
  assert.doesNotMatch(hintMatch[1], /Use at least 12 characters/i);
  assert.match(html, /<p id="passwordFeedback"[^>]*role="status"/);
  assert.match(html, /<p id="authError"[^>]*role="alert"/);
  assert.match(html, /id="authPassword"[^>]*autocapitalize="none"[^>]*autocorrect="off"[^>]*spellcheck="false"/);

  const errorEl = stubEl("authError", { role: "alert" });
  const emailInput = stubEl("authEmail");
  const passwordInput = stubEl("authPassword", { "aria-describedby": "passwordHint passwordFeedback" });
  const passwordFeedback = stubEl("passwordFeedback", { role: "status" });
  const presenter = createAuthPresenter({ errorEl, emailInput, passwordInput, codeInput: null, passwordFeedback });

  passwordInput.value = "short";
  presenter.syncPasswordFeedback();
  assert.equal(passwordFeedback.textContent, "Use at least 12 characters.");
  assert.equal(errorEl.textContent, "");

  presenter.showProblem({ field: "password", message: "Use at least 12 characters." });
  assert.equal(passwordFeedback.textContent, "");
  assert.equal(errorEl.textContent, "Use at least 12 characters.");
  assert.equal(errorEl.getAttribute("role"), null);
  assert.equal(passwordInput.getAttribute("aria-invalid"), "true");
  assert.equal(passwordInput.getAttribute("aria-describedby"), "passwordHint authError");
  assert.equal(passwordInput.focusedCount(), 1);

  passwordInput.value = "shorter";
  presenter.clearProblem();
  presenter.syncPasswordFeedback();
  assert.equal(errorEl.textContent, "");
  assert.equal(errorEl.getAttribute("role"), "alert");
  assert.equal(passwordInput.getAttribute("aria-invalid"), null);
  assert.equal(passwordInput.getAttribute("aria-describedby"), "passwordHint passwordFeedback");
  assert.equal(passwordFeedback.textContent, "Use at least 12 characters.");

  presenter.showProblem({ field: "email", message: "Enter a valid email address." });
  assert.equal(passwordFeedback.textContent, "Use at least 12 characters.");
  assert.equal(errorEl.getAttribute("role"), null);
  assert.equal(emailInput.getAttribute("aria-invalid"), "true");
  assert.equal(emailInput.getAttribute("aria-describedby"), "authError");
  assert.equal(emailInput.focusedCount(), 1);

  presenter.showProblem({ message: "Too many requests. Wait a minute and try again." });
  assert.equal(errorEl.getAttribute("role"), "alert");
  assert.equal(errorEl.focusedCount(), 0);

  const loginError = stubEl("authError", { role: "alert" });
  const loginPassword = stubEl("authPassword");
  const loginPresenter = createAuthPresenter({
    errorEl: loginError, emailInput: stubEl("authEmail"), passwordInput: loginPassword, codeInput: null, passwordFeedback: null,
  });
  loginPresenter.showProblem({ field: "password", message: "Enter your password." });
  assert.equal(loginError.getAttribute("role"), null);
  assert.equal(loginPassword.getAttribute("aria-invalid"), "true");
  assert.equal(loginPassword.getAttribute("aria-describedby"), "authError");
  loginPresenter.clearProblem();
  assert.equal(loginError.getAttribute("role"), "alert");
  assert.equal(loginPassword.getAttribute("aria-invalid"), null);
  assert.equal(loginPassword.getAttribute("aria-describedby"), null);
});

test("5xx and gateway errors on create, forgot and resend show a fixed server error and keep email", async () => {
  const gatewayErrors = [
    { error: { name: "AuthRetryableFetchError", status: 502, message: "bad gateway" } },
    { error: { name: "AuthRetryableFetchError", status: 503, message: "service unavailable" } },
    { error: { name: "AuthRetryableFetchError", status: 504, message: "gateway timeout" } },
    { error: { status: 500, message: "Internal Server Error" } },
    { error: { status: 503, message: "upstream unavailable" } },
  ];
  for (const reply of gatewayErrors) {
    const createUi = setup({ create: () => reply });
    createUi.flow.open("create");
    await createUi.flow.submit({ email, password });
    assert.equal(createUi.current().view, "create");
    assert.equal(createUi.issues.at(-1).message, "Couldn’t reach the server. Try again.");
    assert.equal(createUi.flow.cooldown(), 0);

    const forgotUi = setup({ mail: () => reply });
    forgotUi.flow.open("forgot");
    await forgotUi.flow.submit({ email });
    assert.equal(forgotUi.current().view, "forgot");
    assert.equal(forgotUi.issues.at(-1).message, "Couldn’t reach the server. Try again.");

    const resendUi = setup({ resend: () => reply });
    resendUi.flow.open("check", email);
    resendUi.tick(60000);
    await resendUi.flow.resend();
    assert.equal(resendUi.current().view, "check");
    assert.equal(resendUi.current().email, email);
    assert.equal(resendUi.issues.at(-1).message, "Couldn’t reach the server. Try again.");
  }
});

test("offline navigator on create, forgot and resend stays on the form with email kept", async () => {
  const originalDescriptor = Object.getOwnPropertyDescriptor(globalThis, "navigator");
  Object.defineProperty(globalThis, "navigator", { value: { onLine: false }, configurable: true });
  try {
    const createUi = setup();
    createUi.flow.open("create");
    await createUi.flow.submit({ email, password });
    assert.equal(createUi.current().view, "create");
    assert.match(createUi.issues.at(-1).message, /connection/);
    assert.equal(createUi.calls.length, 0);

    const forgotUi = setup();
    forgotUi.flow.open("forgot");
    await forgotUi.flow.submit({ email });
    assert.equal(forgotUi.current().view, "forgot");
    assert.match(forgotUi.issues.at(-1).message, /connection/);
    assert.equal(forgotUi.calls.length, 0);

    const resendUi = setup();
    resendUi.flow.open("check", email);
    await resendUi.flow.resend();
    assert.equal(resendUi.current().view, "check");
    assert.equal(resendUi.current().email, email);
    assert.match(resendUi.issues.at(-1).message, /connection/);
    assert.equal(resendUi.calls.length, 0);
  } finally {
    if (originalDescriptor) Object.defineProperty(globalThis, "navigator", originalDescriptor);
    else delete globalThis.navigator;
  }
});

test("account-dependent 500 mail/DB errors and account-state errors stay on the neutral path", async () => {
  for (const result of [
    { error: { status: 500, code: "unexpected_failure", message: "Error sending recovery email" } },
    failure("email_address_not_authorized", 400),
    failure("user_banned", 400),
  ]) {
    const forgotUi = setup({ mail: () => result });
    forgotUi.flow.open("forgot");
    await forgotUi.flow.submit({ email });
    assert.deepEqual(forgotUi.issues, []);
    assert.deepEqual(forgotUi.current(), { view: "reset", email, note: "" });
  }

  for (const result of [
    { error: { status: 500, code: "unexpected_failure", message: "Error sending confirmation email" } },
    { error: { status: 500, code: "unexpected_failure", message: "Database error saving new user" } },
    failure("email_address_not_authorized", 400),
  ]) {
    const createUi = setup({ create: () => result });
    createUi.flow.open("create");
    await createUi.flow.submit({ email, password });
    assert.deepEqual(createUi.issues, []);
    assert.equal(createUi.current().view, "check");
    assert.equal(createUi.current().email, email);

    const resendUi = setup({ resend: () => result });
    resendUi.flow.open("check", email);
    await resendUi.flow.resend();
    assert.deepEqual(resendUi.issues, []);
    assert.equal(resendUi.current().view, "check");
    assert.equal(resendUi.current().email, email);
  }
});

test("signup_disabled and invalid email address show honest messages without revealing accounts", async () => {
  for (const err of [failure("signup_disabled", 400), { error: { message: "Signups not allowed for this instance" } }]) {
    const ui = setup({ create: () => err });
    ui.flow.open("create");
    await ui.flow.submit({ email, password });
    assert.equal(ui.current().view, "create");
    assert.match(ui.issues.at(-1).message, /disabled/i);
  }

  for (const err of [
    { error: { status: 400, code: "validation_failed", message: "Unable to validate email address: invalid format" } },
  ]) {
    const createUi = setup({ create: () => err });
    createUi.flow.open("create");
    await createUi.flow.submit({ email, password });
    assert.equal(createUi.current().view, "create");
    assert.deepEqual(createUi.issues.at(-1), { field: "email", message: "Enter a valid email address." });

    const forgotUi = setup({ mail: () => err });
    forgotUi.flow.open("forgot");
    await forgotUi.flow.submit({ email });
    assert.equal(forgotUi.current().view, "forgot");
    assert.deepEqual(forgotUi.issues.at(-1), { field: "email", message: "Enter a valid email address." });

    const resendUi = setup({ resend: () => err });
    resendUi.flow.open("check", email);
    await resendUi.flow.resend();
    assert.equal(resendUi.current().view, "check");
    assert.equal(resendUi.current().email, email);
    assert.deepEqual(resendUi.issues.at(-1), { field: "email", message: "Enter a valid email address." });
  }

  // L5: email_address_invalid can be returned post-lookup from sendEmail; keep forgot/resend neutral.
  const createAddrErr = setup({ create: () => failure("email_address_invalid", 400) });
  createAddrErr.flow.open("create");
  await createAddrErr.flow.submit({ email, password });
  assert.equal(createAddrErr.current().view, "create");
  assert.deepEqual(createAddrErr.issues.at(-1), { field: "email", message: "Enter a valid email address." });

  const forgotAddrErr = setup({ mail: () => failure("email_address_invalid", 400) });
  forgotAddrErr.flow.open("forgot");
  await forgotAddrErr.flow.submit({ email });
  assert.deepEqual(forgotAddrErr.issues, []);
  assert.deepEqual(forgotAddrErr.current(), { view: "reset", email, note: "" });

  const resendAddrErr = setup({ resend: () => failure("email_address_invalid", 400) });
  resendAddrErr.flow.open("check", email);
  await resendAddrErr.flow.resend();
  assert.deepEqual(resendAddrErr.issues, []);
  assert.equal(resendAddrErr.current().view, "check");
});

test("M1: AuthUnknownError from non-JSON error pages reports a server failure across every step", async () => {
  const unknown = { error: { name: "AuthUnknownError", message: "Unexpected token < in JSON" } };
  for (const step of ["create", "forgot", "resend", "login", "verify", "logout"]) {
    const issue = authProblem(unknown.error, step);
    assert.equal(issue.message, "Couldn’t reach the server. Try again.");
  }
  assert.match(authProblem(unknown.error, "update").message, /Couldn’t confirm the password change/);

  const createUi = setup({ create: () => unknown });
  createUi.flow.open("create");
  await createUi.flow.submit({ email, password });
  assert.equal(createUi.current().view, "create");
  assert.equal(createUi.issues.at(-1).message, "Couldn’t reach the server. Try again.");

  const forgotUi = setup({ mail: () => unknown });
  forgotUi.flow.open("forgot");
  await forgotUi.flow.submit({ email });
  assert.equal(forgotUi.current().view, "forgot");
  assert.equal(forgotUi.issues.at(-1).message, "Couldn’t reach the server. Try again.");

  const loginUi = setup({ login: () => unknown });
  await loginUi.flow.submit({ email, password });
  assert.equal(loginUi.current().view, "login");
  assert.equal(loginUi.issues.at(-1).message, "Couldn’t reach the server. Try again.");
});

test("M2: forgot enforces a 60s per-email local cooldown", async () => {
  const ui = setup();
  ui.flow.open("forgot");
  await ui.flow.submit({ email });
  assert.equal(ui.current().view, "reset");
  assert.equal(ui.flow.forgotCooldown(email), 60);

  ui.flow.open("forgot");
  await ui.flow.submit({ email });
  assert.equal(ui.calls.filter(c => c.name === "mail").length, 1);
  assert.match(ui.issues.at(-1).message, /Wait 60s/);

  // A different email is not blocked by the first address's cooldown.
  await ui.flow.submit({ email: "other@example.test" });
  assert.equal(ui.calls.filter(c => c.name === "mail").length, 2);
  assert.equal(ui.current().view, "reset");

  ui.tick(60000);
  ui.flow.open("forgot");
  await ui.flow.submit({ email });
  assert.equal(ui.calls.filter(c => c.name === "mail").length, 3);
});

test("L1: a lost or uncertain updateUser response during recovery tells the reader the change may have saved", async () => {
  for (const update of [
    () => { throw new TypeError("network"); },
    () => ({ error: { name: "AuthRetryableFetchError", status: 504 } }),
    () => ({ error: { status: 500, message: "Internal Server Error" } }),
    () => ({ error: { name: "AuthUnknownError" } }),
  ]) {
    const ui = setup({ update });
    ui.flow.open("reset", email);
    await ui.flow.submit({ code, password });
    assert.equal(ui.current().view, "forgot");
    assert.match(ui.current().note, /Couldn’t confirm the password change/);
    assert.match(ui.current().note, /Request a fresh code/);
  }
});

test("L4: reset step uses the flow's destination email even if form values omit or alter email", async () => {
  const ui = setup();
  ui.flow.open("reset", email);
  await ui.flow.submit({ email: "tampered@example.test", code, password });
  assert.equal(ui.calls[0].args[0].email, email);
  assert.equal(ui.current().view, "done");
});

test("L7: captcha_failed and HTTP 401 show honest errors on create, forgot and resend", async () => {
  for (const err of [failure("captcha_failed", 400), failure("invalid_api_key", 401)]) {
    const createUi = setup({ create: () => err });
    createUi.flow.open("create");
    await createUi.flow.submit({ email, password });
    assert.equal(createUi.current().view, "create");
    assert.equal(createUi.issues.length, 1);

    const forgotUi = setup({ mail: () => err });
    forgotUi.flow.open("forgot");
    await forgotUi.flow.submit({ email });
    assert.equal(forgotUi.current().view, "forgot");
    assert.equal(forgotUi.issues.length, 1);

    const resendUi = setup({ resend: () => err });
    resendUi.flow.open("check", email);
    await resendUi.flow.resend();
    assert.equal(resendUi.current().view, "check");
    assert.equal(resendUi.issues.length, 1);
  }
});

test("L8: each temporary client gets a unique storageKey and a pass-through lock", async () => {
  const configs = [];
  const makeClient = (_url, _key, { auth }) => {
    configs.push(auth);
    return { auth: {} };
  };
  createTemporaryAuth(makeClient, "https://example.test", "anon");
  createTemporaryAuth(makeClient, "https://example.test", "anon");
  assert.notEqual(configs[0].storageKey, configs[1].storageKey);
  assert.match(configs[0].storageKey, /^manga-transient-auth-/);
  assert.equal(configs[0].persistSession, false);
  assert.equal(await configs[0].lock("k", 10, async () => "ok"), "ok");
});

test("L9: hash fragments strip tokens/errors and otp_expired produces a login notice with resend", async () => {
  assert.deepEqual(extractHashNotice("#access_token=abc&refresh_token=def"), { strip: true, notice: "" });
  const expired = extractHashNotice("#error=access_denied&error_code=otp_expired");
  assert.equal(expired.strip, true);
  assert.match(expired.notice, /expired/);
  assert.deepEqual(extractHashNotice("#section"), { strip: false, notice: "" });

  const ui = setup();
  await ui.flow.resendSignup("invalid");
  assert.equal(ui.issues.at(-1).field, "email");
  assert.equal(ui.calls.length, 0);

  await ui.flow.resendSignup(" " + email + " ");
  assert.deepEqual(ui.calls.at(-1).args, [{ type: "signup", email }]);
  assert.equal(ui.current().view, "check");
  assert.equal(ui.current().email, email);
  assert.equal(ui.flow.cooldown(), 60);
});

test("C1 markup and CSP constraints remain intact", () => {
  const html = fs.readFileSync(path.join(__dirname, "../../www/index.html"), "utf8");
  const css = fs.readFileSync(path.join(__dirname, "../../www/style.css"), "utf8");
  assert.match(html, /family=Dela\+Gothic\+One&text=Manga%20Toshokan%E6%BC%AB%E7%94%BB%E5%9B%B3%E6%9B%B8%E9%A4%A8/);
  assert.match(html, /class="auth-kanji" lang="ja" aria-hidden="true">漫画図書館</);
  assert.match(html, /style-src 'self' https:\/\/cdn\.jsdelivr\.net https:\/\/fonts\.googleapis\.com/);
  assert.doesNotMatch(html, /<aside id="sidebar"[^>]*\binert\b/);
  assert.match(css, /body\.auth-active \.topbar \{ display: none; \}/);
  assert.match(css, /--accent:\s*#f2b41b/);
  assert.match(css, /--control-radius:\s*18px/);
  assert.match(css, /--auth-control-height:\s*52px/);
  assert.match(css, /--auth-gap:\s*1rem/);
});
