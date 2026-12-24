// =====================================
// Supabase Client Setup
// =====================================
(function () {
  // Node tests use the same controller and client configuration as the WebView.
  if (typeof module !== "undefined" && module.exports && typeof window === "undefined") {
    module.exports = {
      createAuthFlow,
      createTemporaryAuth,
      passwordProblem,
      authProblem,
      createAuthPresenter,
      extractHashNotice,
      headerByName,
      isMangaDexHost,
      createNativeCoverFetcher,
    };
    return;
  }
  const SUPABASE_URL = "https://qdbfokgiwrococaxifkn.supabase.co";
  const SUPABASE_KEY = "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6InFkYmZva2dpd3JvY29jYXhpZmtuIiwicm9sZSI6ImFub24iLCJpYXQiOjE3NjIzNDU0MTcsImV4cCI6MjA3NzkyMTQxN30.rQz9t-NnU_Ahn-8avkUlhry4BFYyw6PVfgZNo-KFK1A";

  const $ = (s, p = document) => p.querySelector(s);

  // Phase 1 confirms email in the browser and logs in explicitly in the app.
  // Strip tokens and error fragments before SDK check so a failed CDN load
  // never leaves tokens in the address bar or history.
  const hashState = extractHashNotice(location.hash);
  if (hashState.strip) {
    history.replaceState(history.state, "", location.pathname + location.search);
  }
  let pendingLoginNotice = hashState.notice;

  if (!window.supabase) {
    const authBox = $("#auth");
    if (authBox) {
      const box = document.createElement("div");
      box.className = "glass p-3 mt-3";
      box.textContent = "Could not load the Supabase SDK. Please check your internet connection and reload.";
      authBox.append(box);
    }
    throw new Error("Supabase SDK not loaded");
  }
  const supabase = window.supabase.createClient(SUPABASE_URL, SUPABASE_KEY, {
    auth: { detectSessionInUrl: false },
  });

  // Platform helpers
  const isNative = () =>
    !!(window.Capacitor && typeof Capacitor.isNativePlatform === "function" && Capacitor.isNativePlatform());
  const isAndroid = () =>
    !!(window.Capacitor && typeof Capacitor.getPlatform === "function" && Capacitor.getPlatform() === "android");

  // Cached Elements
  const el = {
    sidebar: $("#sidebar"),
    scrim: $("#scrim"),
    openSidebar: $("#openSidebar"),
    themeSwitch: $("#themeSwitch"),
    userPanel: $("#userPanel"),
    userEmail: $("#userEmail"),
    logoutBtn: $("#logoutBtn"),
    addPanel: $("#addPanel"),
    openAdd: $("#openAdd"),
    modalScrim: $("#modalScrim"),
    addModal: $("#addModal"),
    saveAdd: $("#saveAdd"),
    cancelAdd: $("#cancelAdd"),
    m_title: $("#m_title"),
    m_chapter: $("#m_chapter"),
    m_status: $("#m_status"),
    m_url: $("#m_url"),
    m_cover: $("#m_cover"),
    delScrim: $("#delScrim"),
    delModal: $("#delModal"),
    delCancel: $("#delCancel"),
    delConfirm: $("#delConfirm"),
    toastWrap: $("#toastWrap"),
    auth: $("#auth"),
    app: $("#app"),
    grid: $("#grid"),
    search: $("#searchInput"),
    status: $("#statusFilter"),
    refresh: $("#refreshBtn"),
    resultCount: $("#resultCount"),

    // Inline status popup
    statusPopup: $("#statusPopup"),
    statusDropdown: $("#statusDropdown"),
    statusCustomInput: $("#statusCustomInput"),
    statusCancel: $("#statusCancel"),
    statusSave: $("#statusSave"),

    // Edit modal (right click / long press)
    editScrim: $("#editScrim"),
    editModal: $("#editModal"),
    edit_title: $("#edit_title"),
    edit_chapter: $("#edit_chapter"),
    edit_status: $("#edit_status"),
    edit_custom_container: $("#edit_custom_container"),
    edit_custom_status: $("#edit_custom_status"),
    edit_url: $("#edit_url"),
    edit_cover: $("#edit_cover"),
    editCancel: $("#editCancel"),
    editSave: $("#editSave"),

    // Set chapter modal
    setScrim: $("#setScrim"),
    setModal: $("#setModal"),
    setInput: $("#setInput"),
    setCancel: $("#setCancel"),
    setSave: $("#setSave"),
  };

  // State
  let cache = [],
    userId = null,
    authRendered = false,
    pendingDelete = null,
    activeStatusId = null,
    editingId = null,
    activeSetId = null,
    wired = false,
    searchTimer = null,
    session = 0, // bumped on every account change; stale async work checks it
    loadSeq = 0; // only the latest loadData() may update the UI

  // Footer Year
  $("#year").textContent = new Date().getFullYear();

  // =====================================
  // Status helpers (contract §1)
  // Known statuses are stored lowercase; anything else is a custom status
  // stored as typed. Known ones are displayed in Title Case.
  // =====================================
  const KNOWN_STATUS = {
    ongoing: "Ongoing",
    completed: "Completed",
    "on hold": "On hold",
  };
  const CUSTOM = "__custom";
  const OTHER = "__other";

  function statusKey(s) {
    const k = String(s == null ? "" : s).trim().toLowerCase();
    return k || "ongoing";
  }
  function isKnownStatus(s) {
    return Object.prototype.hasOwnProperty.call(KNOWN_STATUS, statusKey(s));
  }
  // Value to store in the DB.
  function normStatus(s) {
    const trimmed = String(s == null ? "" : s).trim();
    if (!trimmed) return "ongoing";
    return isKnownStatus(trimmed) ? statusKey(trimmed) : trimmed;
  }
  // Value to show in the UI.
  function showStatus(s) {
    return isKnownStatus(s) ? KNOWN_STATUS[statusKey(s)] : String(s).trim();
  }

  // =====================================
  // URL helpers
  // =====================================
  // Returns a normalised http(s) URL string, or null.
  function safeHttp(u, { addScheme = false, httpsOnly = false } = {}) {
    if (u == null) return null;
    let s = String(u).trim();
    if (!s) return null;
    if (addScheme) {
      if (s.startsWith("//")) s = "https:" + s;
      else if (!/^[a-z][a-z0-9+.-]*:/i.test(s)) s = "https://" + s;
    }
    try {
      const parsed = new URL(s);
      const ok = httpsOnly ? parsed.protocol === "https:" : parsed.protocol === "http:" || parsed.protocol === "https:";
      return ok ? parsed.href : null;
    } catch {
      return null;
    }
  }
  function hostOf(u) {
    try {
      return new URL(u).hostname || null;
    } catch {
      return null;
    }
  }
  // Reads a URL form field. Returns { ok, value } where value is null for empty.
  function readUrlField(input, label, httpsOnly = false) {
    const raw = input.value.trim();
    if (!raw) return { ok: true, value: null };
    const v = safeHttp(raw, { addScheme: true });
    if (!v) {
      toast(`${label} must be an http(s) link`, "danger");
      return { ok: false };
    }
    if (httpsOnly && !v.startsWith("https:")) {
      toast(`${label} must use https:// (plain http images are blocked by the app)`, "danger");
      return { ok: false };
    }
    return { ok: true, value: v };
  }
  // Reads a chapter field. Blank is allowed only when allowBlank (-> 0).
  function readChapter(input, allowBlank) {
    // A number input reports "" while holding unparseable text (e.g. "-" or
    // "1e"); that must not be mistaken for an intentional blank.
    if (input.validity && input.validity.badInput) return { ok: false };
    const raw = String(input.value).trim();
    if (raw === "") return allowBlank ? { ok: true, value: 0 } : { ok: false };
    const n = Number(raw);
    if (!Number.isFinite(n) || n < 0) return { ok: false };
    return { ok: true, value: n };
  }

  // =====================================
  // Writes: every insert/update/delete goes through here
  // =====================================
  async function write(query, okMsg, okType = "success") {
    try {
      const { data, error } = await query;
      if (error) {
        console.error(error);
        toast("Couldn’t save the change. Try again.", "danger");
        return false;
      }
      if (Array.isArray(data) && data.length === 0) {
        toast("Couldn’t change this series. Refresh your library and try again.", "danger");
        return false;
      }
      if (okMsg) toast(okMsg, okType);
      return true;
    } catch (err) {
      console.error(err);
      toast("Network error, please try again", "danger");
      return false;
    }
  }
  const mangaUpdate = (id, fields) =>
    supabase.from("manga").update(fields).eq("id", id).eq("user_id", userId).select("id");
  const mangaDelete = (id) =>
    supabase.from("manga").delete().eq("id", id).eq("user_id", userId).select("id");

  // =====================================
  // Sidebar
  // =====================================
  function openSidebar() {
    el.sidebar.inert = false;
    el.openSidebar.setAttribute("aria-expanded", "true");
    el.sidebar.classList.add("open");
    el.scrim.classList.add("show");
    el.themeSwitch.focus();
  }
  function closeSidebar() {
    if (el.sidebar.contains(document.activeElement)) el.openSidebar.focus();
    el.sidebar.inert = true;
    el.openSidebar.setAttribute("aria-expanded", "false");
    el.sidebar.classList.remove("open");
    el.scrim.classList.remove("show");
  }
  if (el.sidebar) {
    el.sidebar.inert = true;
    el.sidebar.addEventListener("keydown", (event) => {
      if (event.key === "Escape") closeSidebar();
    });
  }
  if (el.openSidebar) el.openSidebar.onclick = openSidebar;
  if (el.scrim) el.scrim.onclick = closeSidebar;
  const closeSidebarBtn = $("#closeSidebar");
  if (closeSidebarBtn) closeSidebarBtn.onclick = closeSidebar;

  function syncSystemBars() {
    const isAuth = document.body.classList.contains("auth-active");
    const isLight = document.body.classList.contains("light");
    const isAuthScrolled = document.body.classList.contains("auth-scrolled");
    window.AppSystemBars?.setStyle(isLight || (isAuth && !isAuthScrolled), isLight);
  }

  function syncScrollChrome() {
    const isAuth = document.body.classList.contains("auth-active");
    const scrolled = isAuth && (window.scrollY || 0) > 8;
    const prevScrolled = document.body.classList.contains("auth-scrolled");
    if (scrolled !== prevScrolled) {
      document.body.classList.toggle("auth-scrolled", scrolled);
    }
    syncSystemBars();
  }

  function syncVisualViewport() {
    const vv = window.visualViewport;
    const root = document.documentElement;
    if (!vv) {
      root.style.removeProperty("--vv-height");
      root.style.removeProperty("--vv-top");
      return;
    }
    root.style.setProperty("--vv-height", `${Math.round(vv.height)}px`);
    root.style.setProperty("--vv-top", `${Math.round(vv.offsetTop)}px`);
  }

  function ensureControlVisible(target) {
    if (!target || !target.isConnected) return;
    const vv = window.visualViewport;
    const vvTop = vv ? vv.offsetTop : 0;
    const vvHeight = vv ? vv.height : window.innerHeight;
    const vvBottom = vvTop + vvHeight;

    const modal = target.closest(".modalx.show, .del-modal.show");
    if (modal) {
      target.scrollIntoView({ block: "nearest", inline: "nearest", behavior: "instant" });
      const saveBtn = modal.querySelector(".primary, .btn-dangerx");
      if (saveBtn) {
        const tRect = target.getBoundingClientRect();
        const bRect = saveBtn.getBoundingClientRect();
        if (bRect.bottom > modal.getBoundingClientRect().bottom - 4 && bRect.bottom - tRect.top < modal.clientHeight - 16) {
          saveBtn.scrollIntoView({ block: "nearest", inline: "nearest", behavior: "instant" });
        }
      }
      return;
    }

    if (!el.statusPopup.classList.contains("hidden") && el.statusPopup.contains(target)) {
      const popup = el.statusPopup.getBoundingClientRect();
      const sy = window.scrollY || document.documentElement.scrollTop;
      if (popup.bottom > vvBottom - 8) {
        const shifted = Math.max(sy + vvTop + 8, sy + vvBottom - popup.height - 8);
        el.statusPopup.style.top = `${shifted}px`;
      }
      target.scrollIntoView({ block: "nearest", inline: "nearest", behavior: "instant" });
      return;
    }

    if (el.auth.contains(target)) {
      target.scrollIntoView({ block: "nearest", inline: "nearest", behavior: "instant" });
      const submitBtn = $("#authSubmit");
      if (submitBtn) {
        const tRect = target.getBoundingClientRect();
        const sRect = submitBtn.getBoundingClientRect();
        if (sRect.bottom > vvBottom - 8) {
          const safeTop = parseFloat(getComputedStyle(document.documentElement).getPropertyValue("--safe-area-inset-top")) || 0;
          const maxScroll = Math.max(0, tRect.top - (vvTop + safeTop + 16));
          const needed = sRect.bottom - (vvBottom - 12);
          if (needed > 0 && needed <= maxScroll) {
            window.scrollBy({ top: needed, left: 0, behavior: "instant" });
          }
        }
      }
      syncScrollChrome();
    }
  }

  syncVisualViewport();
  window.addEventListener("scroll", syncScrollChrome, { passive: true });
  if (window.visualViewport) {
    window.visualViewport.addEventListener("resize", () => {
      syncVisualViewport();
      if (document.activeElement) ensureControlVisible(document.activeElement);
    });
    window.visualViewport.addEventListener("scroll", syncVisualViewport);
  }
  document.addEventListener("focusin", (e) => {
    const t = e.target;
    if (t && t.matches?.("input, select, textarea")) ensureControlVisible(t);
  });

  // =====================================
  // Theme Persistence
  // =====================================
  (function () {
    let t = "dark";
    try {
      t = localStorage.getItem("theme") || "dark";
    } catch { }
    setTheme(t);
    el.themeSwitch.checked = t === "light";
    el.themeSwitch.onchange = () => {
      const m = el.themeSwitch.checked ? "light" : "dark";
      setTheme(m);
      try {
        localStorage.setItem("theme", m);
      } catch { }
    };
    function setTheme(m) {
      if (m === "light") document.body.classList.add("light");
      else document.body.classList.remove("light");
      syncSystemBars();
    }
  })();

  // =====================================
  // Add Modal
  // =====================================
  function resetAddModal() {
    el.m_title.value = "";
    el.m_chapter.value = "";
    el.m_status.value = "ongoing";
    el.m_url.value = "";
    el.m_cover.value = "";
  }

  function openAddModal() {
    el.modalScrim.classList.add("show");
    el.addModal.classList.add("show");
  }

  function closeAddModal() {
    el.modalScrim.classList.remove("show");
    el.addModal.classList.remove("show");
  }

  el.cancelAdd.onclick = closeAddModal;
  el.modalScrim.onclick = closeAddModal;
  el.openAdd.onclick = openAddModal;

  el.saveAdd.onclick = async () => {
    if (!userId) return toast("Please log in first", "danger");
    const title = el.m_title.value.trim();
    if (!title) return toast("Title is required", "danger");

    const chap = readChapter(el.m_chapter, true);
    if (!chap.ok) return toast("Chapter must be 0 or more", "danger");

    const url = readUrlField(el.m_url, "URL");
    if (!url.ok) return;
    const cover = readUrlField(el.m_cover, "Cover URL", true);
    if (!cover.ok) return;

    el.saveAdd.disabled = true;
    const ok = await write(
      supabase.from("manga").insert({
        user_id: userId,
        title,
        chapter: chap.value,
        status: normStatus(el.m_status.value),
        url: url.value,
        cover_url: cover.value,
        source: url.value ? hostOf(url.value) : null,
      }),
      "Series added"
    );
    el.saveAdd.disabled = false;
    if (!ok) return;

    closeAddModal();
    resetAddModal();
    loadData();
  };

  // =====================================
  // Update System (contract §5)
  // Installed version comes from www/version.json; only runs in the
  // Android APK.
  // =====================================
  async function checkUpdate() {
    if (!isAndroid()) return;
    try {
      const res = await fetch("version.json", { cache: "no-store" });
      if (!res.ok) return;
      const installed = await res.json();
      const installedCode = Number(installed && installed.versionCode);
      if (!Number.isFinite(installedCode)) return;

      const { data, error } = await supabase
        .from("app_versions")
        .select("version_code, version_name, download_url, is_mandatory")
        .order("version_code", { ascending: false })
        .limit(1)
        .maybeSingle();

      if (error || !data) return;

      if (Number(data.version_code) > installedCode) {
        const url = safeHttp(data.download_url, { httpsOnly: true });
        if (!url) return console.warn("Update has no valid https download_url");
        showUpdateModal(data, url);
      }
    } catch (err) {
      console.error("Update check failed", err);
    }
  }

  function showUpdateModal(versionData, downloadUrl) {
    const modal = $("#updateModal");
    const scrim = $("#updateScrim");
    const versionSpan = $("#newVersionNum");
    const btn = $("#updateNowBtn");
    const later = $("#updateLaterBtn");

    if (!modal) return;

    versionSpan.textContent = versionData.version_name || String(versionData.version_code);

    const mandatory = !!versionData.is_mandatory;
    later.classList.toggle("hidden", mandatory);

    modal.classList.add("show");
    scrim.classList.add("show");

    btn.onclick = () => {
      // A main-frame navigation to an external host is handed to the system
      // browser by Capacitor's WebView client.
      window.location.href = downloadUrl;
    };

    later.onclick = () => {
      if (mandatory) return;
      modal.classList.remove("show");
      scrim.classList.remove("show");
    };
  }

  // =====================================
  // Auth System
  // =====================================
  function initAuth() {
    // supabase-js v2 emits INITIAL_SESSION on subscribe, so no separate
    // getSession() is needed. Project each identity change immediately so
    // pending form responses and library reads lose their generation together.
    supabase.auth.onAuthStateChange((_event, state) => {
      const user = state?.user || null;
      renderAuth(user);
    });
  }

  function renderAuth(user) {
    if (user) {
      if (authRendered && user.id === userId) return; // e.g. TOKEN_REFRESHED
      resetLibraryUI();
      authRendered = true;
      userId = user.id;
      el.userEmail.textContent = user.email || "";
      el.logoutBtn.onclick = logout;
      el.logoutBtn.disabled = false;

      authFlow.open(null);
      el.app.classList.remove("hidden");
      el.userPanel.classList.remove("hidden");
      el.addPanel.classList.remove("hidden");
      el.openAdd.classList.remove("hidden");
      wire();
      // Calling another SDK method inside its auth callback can deadlock.
      const generation = session;
      setTimeout(() => { if (session === generation) loadData(); }, 0);
    } else {
      if (authRendered && userId === null && el.auth.firstElementChild) return;
      resetLibraryUI();
      authRendered = true;
      userId = null;
      el.app.classList.add("hidden");
      el.userPanel.classList.add("hidden");
      el.addPanel.classList.add("hidden");
      el.openAdd.classList.add("hidden");
      const notice = pendingLoginNotice;
      pendingLoginNotice = "";
      authFlow.open("login", "", notice);
    }
  }

  // Clears everything belonging to the previous account before another
  // identity (or the login form) is shown.
  function resetLibraryUI() {
    session++;
    loadSeq++;
    userId = null;
    cache = [];
    if (coverObserver) coverObserver.disconnect();
    el.grid.innerHTML = "";
    el.resultCount.textContent = "";
    el.userEmail.textContent = "";
    el.search.value = "";
    el.status.value = "";
    clearTimeout(searchTimer);
    closeAddModal();
    resetAddModal();
    closeEditModal();
    [el.edit_title, el.edit_chapter, el.edit_custom_status, el.edit_url, el.edit_cover].forEach((x) => (x.value = ""));
    closeSetModal();
    el.setInput.value = "";
    closeDel();
    closeStatusPopup();
    el.statusCustomInput.value = "";
    closeSidebar();
  }

  async function logout() {
    el.logoutBtn.disabled = true;
    let error = null;
    try {
      ({ error } = await supabase.auth.signOut());
    } catch (err) {
      error = err;
    }
    // signOut can report an error yet still clear the local session; only
    // treat it as a failure if a session is actually left behind.
    let left;
    try {
      const result = await supabase.auth.getSession();
      if (!result.error) left = result.data.session;
    } catch { /* Unknown session state: keep the retry button. */ }
    if (left !== null) {
      el.logoutBtn.disabled = false;
      return toast(authProblem(error, "logout").message, "danger");
    }
    location.reload();
  }

  // =====================================
  // Account forms
  // =====================================
  let transientCounter = 0;
  function createTemporaryAuth(createClient, url, key) {
    // auth-js 2.65 keeps these sessions in instance memory and does not
    // broadcast them. Neither verifyOtp nor an auto-confirmed signUp can
    // replace the library's persistent session, even across tabs or reloads.
    // Unique storageKey and pass-through lock avoid sharing a Web Lock across tabs.
    const suffix = globalThis.crypto?.randomUUID?.() || `${Date.now()}-${++transientCounter}`;
    return createClient(url, key, { auth: {
      storageKey: `manga-transient-auth-${suffix}`,
      persistSession: false,
      autoRefreshToken: false,
      detectSessionInUrl: false,
      lock: (_name, _acquireTimeout, fn) => fn(),
    } }).auth;
  }

  function headerByName(headers, name) {
    if (!headers || typeof headers !== "object") return "";
    const target = name.toLowerCase();
    for (const [k, v] of Object.entries(headers)) {
      if (k.toLowerCase() === target) return v == null ? "" : String(v);
    }
    return "";
  }

  function isMangaDexHost(url) {
    try {
      const host = new URL(url).hostname.toLowerCase();
      return host === "mangadex.org" || host.endsWith(".mangadex.org");
    } catch {
      return false;
    }
  }

  function createNativeCoverFetcher({ getHttp, connectTimeout = 8000, readTimeout = 12000, timeoutMs = 15000 } = {}) {
    function withTimeout(promise, ms) {
      let timer;
      const timeout = new Promise((_, reject) => {
        timer = setTimeout(() => reject(new Error("Cover request timed out")), ms);
      });
      return Promise.race([promise, timeout]).finally(() => clearTimeout(timer));
    }

    async function attempt(http, url, headers) {
      const req = { url, responseType: "blob", connectTimeout, readTimeout };
      if (headers) req.headers = headers;
      const response = await withTimeout(http.get(req), timeoutMs);
      if (!response || response.status < 200 || response.status >= 300) {
        throw new Error(`Status ${response?.status}`);
      }
      const rawType = headerByName(response.headers, "content-type");
      const type = rawType.split(";")[0].trim().toLowerCase();
      if (!type.startsWith("image/") || !response.data) {
        throw new Error(`Not an image (${type || "unknown"})`);
      }
      return `data:${type};base64,${response.data}`;
    }

    return async function fetchNativeCover(url) {
      const http = getHttp();
      if (!http || typeof http.get !== "function") return null;
      try {
        return await attempt(http, url, null);
      } catch (plainErr) {
        if (isMangaDexHost(url)) {
          console.warn("Native cover fetch failed:", url, plainErr?.message || plainErr);
          return null;
        }
        try {
          return await attempt(http, url, {
            "User-Agent":
              "Mozilla/5.0 (Linux; Android 10; K) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/119.0.0.0 Mobile Safari/537.36",
            Referer: url,
          });
        } catch (retryErr) {
          console.warn("Native cover fetch failed:", url, retryErr?.message || retryErr);
          return null;
        }
      }
    };
  }

  function extractHashNotice(hash) {
    if (!hash) return { strip: false, notice: "" };
    const raw = hash.startsWith("#") ? hash.slice(1) : hash;
    const params = new URLSearchParams(raw);
    const hasToken = params.has("access_token") || params.has("refresh_token");
    const errorCode = params.get("error_code");
    const hasError = params.has("error") || !!errorCode;
    if (!hasToken && !hasError) return { strip: false, notice: "" };
    const notice = errorCode === "otp_expired"
      ? "That confirmation link has expired. Enter your email to resend a new link."
      : "";
    return { strip: true, notice };
  }

  function passwordProblem(password, email) {
    if (Array.from(password).length < 12) return "Use at least 12 characters.";
    if (new TextEncoder().encode(password).length > 72) return "Use at most 72 UTF-8 bytes. Some characters take more than one byte.";
    const folded = password.toLowerCase();
    if (email && folded.includes(email.toLowerCase())) return "Leave your email address out of the password.";
    if (["password1234", "password12345", "password123456", "123456789012",
      "qwertyuiopasdf", "abcdefghijkl", "letmeinletmein", "iloveyou1234"].includes(folded)) {
      return "Choose a less common password.";
    }
    return "";
  }

  function isAccountDependentFailure(error, step) {
    if (!["create", "forgot", "resend"].includes(step)) return false;
    const code = error?.code;
    const legacy = String(error?.message || "").toLowerCase();
    if (["email_address_not_authorized", "user_already_exists", "email_exists", "user_not_found", "user_banned"].includes(code)) {
      return true;
    }
    if (Number(error?.status) === 500) {
      return /error sending .*email|database error saving new user|database error updating user|\bsmtp\b|\bmail\b/.test(legacy);
    }
    return false;
  }

  function authProblem(error, step) {
    const code = error?.code;
    const status = Number(error?.status);
    const legacy = String(error?.message || "").toLowerCase();
    if (code === "over_email_send_rate_limit" && ["create", "forgot", "resend"].includes(step)) {
      return null;
    }
    if (status === 429 || ["over_email_send_rate_limit", "over_request_rate_limit"].includes(code)) {
      return { message: "Too many requests. Wait a minute and try again." };
    }
    if (step === "update" && (
      globalThis.navigator?.onLine === false ||
      error?.name === "TypeError" ||
      error?.name === "AuthUnknownError" ||
      error?.name === "AuthRetryableFetchError" ||
      (status >= 500 && status < 600) ||
      status === 408
    )) {
      return { message: "Couldn’t confirm the password change. Try logging in with your new password, or request another code." };
    }
    if (globalThis.navigator?.onLine === false || error?.name === "TypeError" ||
        (error?.name === "AuthRetryableFetchError" && !status)) {
      return { message: "Check your internet connection and try again." };
    }
    if (error?.name === "AuthUnknownError") {
      return { message: "Couldn’t reach the server. Try again." };
    }
    if (code === "captcha_failed") {
      return { message: "Verification failed. Please try again." };
    }
    if (status === 401 && ["create", "forgot", "resend"].includes(step)) {
      return { message: "Couldn’t connect to the authentication service. Try again later." };
    }
    if (legacy.includes("unable to validate email address") ||
        (code === "validation_failed" && legacy.includes("email"))) {
      return { message: "Enter a valid email address.", field: "email" };
    }
    if (code === "email_address_invalid") {
      if (["forgot", "resend"].includes(step)) return null;
      return { message: "Enter a valid email address.", field: "email" };
    }
    if (step === "create" && (code === "signup_disabled" || legacy.includes("signups not allowed"))) {
      return { message: "New account sign-ups are currently disabled." };
    }
    if (code === "email_provider_disabled") {
      return { message: "Email sign-in is currently disabled." };
    }
    if (step === "logout") return { message: "Couldn’t confirm logout. Try again." };
    // Mail delivery, user-write 500s, and account-specific errors can differ
    // between existing and non-existent accounts. Keep them on the neutral path.
    if (isAccountDependentFailure(error, step)) return null;
    if ((status >= 500 && status < 600) || status === 408 || error?.name === "AuthRetryableFetchError") {
      return { message: "Couldn’t reach the server. Try again." };
    }
    if (step === "login") {
      if (code === "email_not_confirmed" || legacy === "email not confirmed") {
        return { message: "Open the confirmation link in your email, then log in.", field: "email", offerResend: true };
      }
      return { message: "Check your email address and password, then try again.", field: "email" };
    }
    if (["create", "update"].includes(step) && (code === "weak_password" || code === "same_password" ||
        error?.name === "AuthWeakPasswordError")) {
      return { message: "Choose a different, unique password.", field: "password" };
    }
    if (step === "verify") return { message: "Check the code or request a new one if it has expired.", field: "code" };
    // Remaining account-specific 4xx responses (e.g. legacy already-registered)
    // take the same neutral path on create/forgot/resend.
    if (["create", "forgot", "resend"].includes(step)) return null;
    return { message: "Couldn’t confirm the password change. Try logging in with your new password or request another code." };
  }

  function createAuthPresenter({ errorEl, emailInput, passwordInput, codeInput, passwordFeedback }) {
    const fields = { email: emailInput, code: codeInput, password: passwordInput };
    const baseDescribedBy = new Map();
    for (const input of [emailInput, codeInput, passwordInput]) {
      const desc = input?.getAttribute("aria-describedby");
      if (desc) baseDescribedBy.set(input, desc.split(" ").filter(Boolean));
    }

    function setDescribedBy(input, ids) {
      if (ids.length) input.setAttribute("aria-describedby", ids.join(" "));
      else input.removeAttribute("aria-describedby");
    }

    function clearProblem() {
      errorEl.textContent = "";
      errorEl.setAttribute("role", "alert");
      for (const input of [emailInput, codeInput, passwordInput]) {
        if (!input || input.isConnected === false) continue;
        input.removeAttribute("aria-invalid");
        setDescribedBy(input, baseDescribedBy.get(input) || []);
      }
    }

    function showProblem({ message, field }) {
      clearProblem();
      const suppressFeedback = field === "password" && passwordFeedback;
      if (suppressFeedback) passwordFeedback.textContent = "";
      const input = field && fields[field];
      const moveFocusToInput = !!(input && input.isConnected !== false);
      if (moveFocusToInput) {
        // Focus moves to the described input; drop role="alert" so AT announces once.
        errorEl.removeAttribute("role");
        input.setAttribute("aria-invalid", "true");
        const base = (baseDescribedBy.get(input) || []).filter(
          id => !(suppressFeedback && id === passwordFeedback.id)
        );
        setDescribedBy(input, [...base, errorEl.id]);
      } else {
        errorEl.setAttribute("role", "alert");
      }
      errorEl.textContent = message;
      if (!moveFocusToInput) return;
      // Release of the submitting controls may be one async frame later.
      const focusTarget = () => {
        if (errorEl.isConnected !== false && errorEl.textContent === message) input.focus();
      };
      if (input.disabled) setTimeout(focusTarget, 0);
      else focusTarget();
    }

    function syncPasswordFeedback(destinationEmail = "") {
      if (!passwordFeedback || !passwordInput) return;
      const val = passwordInput.value;
      const effectiveEmail = destinationEmail || (emailInput ? emailInput.value.trim() : "");
      const guidance = val ? passwordProblem(val, effectiveEmail) || "Meets the password requirements." : "";
      if (passwordFeedback.textContent !== guidance) passwordFeedback.textContent = guidance;
    }

    return { clearProblem, showProblem, syncPasswordFeedback };
  }

  function createAuthFlow({ auth, temporaryAuth, render, busy, problem, clearFields, now = Date.now }) {
    let view = null;
    let destination = "";
    let generation = 0;
    let submitting = false;
    let resendAfter = 0;
    let lastForgotEmail = "";
    const forgotAfter = new Map();

    function open(next, email = "", note = "") {
      generation++;
      submitting = false;
      view = next;
      destination = email;
      render(next, email, note);
    }

    // The temporary client belongs to this particular submission. Always
    // release it, including on a stale response or an uncertain network write.
    async function closeTemporary(client) {
      let closed = false;
      try {
        closed = !(await client.signOut({ scope: "local" })).error;
      } catch { /* The recovery credentials still disappear on reload. */ }
      finally { await client.stopAutoRefresh(); }
      return closed;
    }

    async function logIn(credentials, current) {
      // A late password response must not replace a newer account. Only hand
      // this session to the library client while its originating view is current.
      const client = temporaryAuth();
      let transferred = false;
      try {
        const result = await client.signInWithPassword(credentials);
        if (result.error || !result.data?.session || !current()) return result;
        const { access_token, refresh_token } = result.data.session;
        const installed = await auth.setSession({ access_token, refresh_token });
        transferred = !!installed.data?.session && !installed.error;
        return installed;
      } finally {
        // Both clients now reference the same session. Revoking it locally on
        // the temporary client after a handoff would log the reader back out.
        if (transferred) await client.stopAutoRefresh();
        else await closeTemporary(client);
      }
    }

    async function recover(email, token, password, options, current) {
      const client = temporaryAuth();
      let verified = false;
      let saved = false;
      let warning = "";
      let issue;
      let closed;
      try {
        const result = await client.verifyOtp({ email, token, type: "recovery", ...options });
        if (result.error || !result.data?.session) throw result.error;
        verified = true;
        if (!current()) return;
        const update = await client.updateUser({ password });
        if (update.error || !update.data?.user) throw update.error;
        saved = true;
        if (current()) clearFields();
        // Finish revocation even if the view changed while saving.
        const revoked = await client.signOut({ scope: "others" });
        if (revoked.error) throw revoked.error;
      } catch (error) {
        if (saved) warning = "Other sessions may still be active. Log in and use Log out to end them.";
        else issue = authProblem(error, verified ? "update" : "verify");
      } finally {
        closed = await closeTemporary(client);
      }
      if (!current()) return;
      if (!closed) warning += " The server couldn’t confirm that the temporary reset session ended.";
      if (saved) return open("done", "", warning.trim());
      if (verified || !closed) {
        // The code may be consumed. Start a fresh transaction with a new code.
        return open("forgot", "", [issue.message, warning.trim(), "Request a fresh code to continue."].filter(Boolean).join(" "));
      }
      problem(issue);
    }

    async function submit(values = {}, options = {}, resend = false) {
      if (!view || submitting) return;
      const step = resend ? "resend" : view;
      if (resend && (view !== "check" || now() < resendAfter)) return;
      if (step === "check" || step === "done") return open("login");
      const email = (step === "reset" ? destination : (values.email || destination)).trim();
      const password = values.password || "";
      const token = (values.code || "").trim();
      if (["create", "login", "forgot"].includes(step) &&
          (!email || values.emailInvalid || !/^[^\s@]+@[^\s@]+$/.test(email))) {
        return problem({ field: "email", message: "Enter a valid email address." });
      }
      if (step === "reset" && !/^[0-9]{6,10}$/.test(token)) {
        return problem({ field: "code", message: "Enter the 6–10 digit code from your email." });
      }
      if (step === "login" && !password) return problem({ field: "password", message: "Enter your password." });
      if (step === "create" || step === "reset") {
        const message = passwordProblem(password, email);
        if (message) return problem({ field: "password", message });
      }
      if (step === "forgot") {
        const until = forgotAfter.get(email.toLowerCase()) || 0;
        if (now() < until) {
          const wait = Math.max(1, Math.ceil((until - now()) / 1000));
          return problem({ message: `Wait ${wait}s before requesting another code.` });
        }
      }
      if (globalThis.navigator?.onLine === false) {
        return problem(authProblem(null, step));
      }
      const request = generation;
      const current = () => request === generation;
      submitting = true;
      busy(true);
      // signUp/signIn/resend/verify take nested options. Recovery mail takes
      // the options object as its second argument (including future captchaToken).
      const nestedOptions = Object.keys(options).length ? { options } : {};
      try {
        if (step === "reset") return await recover(email, token, password, nestedOptions, current);
        let result;
        if (step === "create") {
          const client = temporaryAuth();
          try {
            result = await client.signUp({ email, password, ...nestedOptions });
          } finally {
            await closeTemporary(client);
          }
        } else if (step === "login") {
          result = await logIn({ email, password, ...nestedOptions }, current);
        } else if (step === "forgot") {
          result = await auth.resetPasswordForEmail(email, options);
        } else {
          result = await auth.resend({ type: "signup", email, ...nestedOptions });
        }
        if (result.error) throw result.error;
        if (step === "login" && !result.data?.session) throw new Error();
      } catch (error) {
        if (!current()) return;
        const issue = authProblem(error, step);
        if (issue) {
          if (step === "resend" && (error?.status === 429 || error?.code?.startsWith("over_"))) resendAfter = now() + 60000;
          return problem(issue);
        }
      } finally {
        if (current()) {
          submitting = false;
          busy(false);
        }
      }
      if (!current()) return;
      if (step === "login") return clearFields();
      if (step === "forgot") {
        forgotAfter.set(email.toLowerCase(), now() + 60000);
        lastForgotEmail = email;
        return open("reset", email);
      }
      resendAfter = now() + 60000;
      open("check", email, step === "resend" ? "If confirmation is needed, check your inbox again." : "");
    }

    async function resendSignup(emailValue, options = {}) {
      if (!view || submitting) return;
      const email = String(emailValue || "").trim();
      if (!email || !/^[^\s@]+@[^\s@]+$/.test(email)) {
        return problem({ field: "email", message: "Enter your email address to resend confirmation." });
      }
      if (globalThis.navigator?.onLine === false) {
        return problem(authProblem(null, "resend"));
      }
      const request = generation;
      const current = () => request === generation;
      submitting = true;
      busy(true);
      const nestedOptions = Object.keys(options).length ? { options } : {};
      try {
        const result = await auth.resend({ type: "signup", email, ...nestedOptions });
        if (result.error) throw result.error;
      } catch (error) {
        if (!current()) return;
        const issue = authProblem(error, "resend");
        if (issue) return problem(issue);
      } finally {
        if (current()) {
          submitting = false;
          busy(false);
        }
      }
      if (!current()) return;
      resendAfter = now() + 60000;
      open("check", email);
    }

    return { open, submit, resend: (options = {}) => submit({}, options, true), resendSignup,
      cooldown: () => Math.max(0, Math.ceil((resendAfter - now()) / 1000)),
      forgotCooldown: (addr = lastForgotEmail) =>
        Math.max(0, Math.ceil(((forgotAfter.get(String(addr || "").trim().toLowerCase()) || 0) - now()) / 1000)) };
  }

  const viewCopy = {
    login: ["Log in", "Open your manga library.", "Log in"],
    create: ["Create account", "Use your email to set up your library.", "Create account"],
    check: ["Check your email", "", "Log in"],
    forgot: ["Forgot password", "Enter your email address to request a recovery code.", "Send code"],
    reset: ["Reset password", "", "Save new password"],
    done: ["Password saved", "Log in with your new password.", "Log in"],
  };
  let cooldownTimer;
  let authPresenter = null;
  const authFlow = createAuthFlow({
    auth: supabase.auth,
    temporaryAuth: () => createTemporaryAuth(window.supabase.createClient, SUPABASE_URL, SUPABASE_KEY),
    render: renderForm, busy: setAuthBusy, problem: showAuthProblem, clearFields: clearAuthFields,
  });

  function clearAuthFields() {
    el.auth.querySelectorAll("input").forEach(input => { input.value = ""; });
  }
  function clearAuthProblem() {
    if (authPresenter) authPresenter.clearProblem();
  }
  function showAuthProblem(issue) {
    if (authPresenter) authPresenter.showProblem(issue);
    const resendBtn = $("#resendConfirmLink");
    if (resendBtn && issue?.offerResend) resendBtn.classList.remove("hidden");
  }
  function updateCooldown() {
    const button = $("#resendEmail");
    if (!button) return;
    const remaining = authFlow.cooldown();
    button.disabled = remaining > 0 || $("#authForm").getAttribute("aria-busy") === "true";
    button.textContent = remaining ? `Resend in ${remaining}s` : "Resend email";
    if (!remaining) clearInterval(cooldownTimer);
  }
  function setAuthBusy(value) {
    const form = $("#authForm");
    if (!form) return;
    if (value) {
      clearAuthProblem();
      const pw = $("#authPassword");
      const reveal = $("#authReveal");
      if (pw && pw.type === "text") {
        pw.type = "password";
        if (reveal) {
          reveal.textContent = "Show";
          reveal.setAttribute("aria-label", "Show password");
        }
      }
    }
    form.setAttribute("aria-busy", String(value));
    for (const control of form.elements) control.disabled = value;
    $("#authSubmit").textContent = value ? "Please wait…" : form.dataset.action;
    updateCooldown();
    if ($("#resendEmail") && authFlow.cooldown()) {
      clearInterval(cooldownTimer);
      cooldownTimer = setInterval(updateCooldown, 1000);
    }
  }
  function renderForm(view, email, note) {
    clearInterval(cooldownTimer);
    authPresenter = null;
    const navigating = !!el.auth.firstElementChild;
    clearAuthFields();
    el.auth.replaceChildren();
    el.auth.hidden = !view;
    document.body.classList.toggle("auth-active", !!view);
    if (!view) {
      document.body.classList.remove("auth-scrolled");
      syncSystemBars();
      return;
    }
    if (navigating) window.scrollTo({ top: 0, left: 0, behavior: "instant" });
    syncScrollChrome();
    el.auth.append($("#authTemplate").content.cloneNode(true));
    const [title, intro, action] = viewCopy[view];
    const form = $("#authForm");
    const emailInput = $("#authEmail");
    const password = $("#authPassword");
    const code = $("#authCode");
    const titleEl = $("#authTitle");
    titleEl.textContent = title;
    let instruction = intro;
    if (view === "check") instruction = `If ${email} needs confirmation, open the link in your email. Then return here and log in.`;
    if (view === "reset") instruction = `If an account uses ${email}, a code will arrive in its inbox.`;
    const introText = [instruction, note].filter(Boolean).join(" ");
    $("#authIntro").textContent = introText;
    if (introText) titleEl.setAttribute("aria-describedby", "authIntro");
    else titleEl.removeAttribute("aria-describedby");
    form.dataset.action = action;
    $("#authSubmit").textContent = action;
    if (!["login", "create", "forgot", "reset"].includes(view)) $("#emailField").remove();
    if (view === "login") emailInput.autocomplete = "username";
    if (view === "reset") {
      emailInput.value = email;
      emailInput.readOnly = true;
      emailInput.autocomplete = "username";
    }
    if (view !== "reset") $("#codeField").remove();
    if (["login", "create", "reset"].includes(view)) {
      const reveal = $("#authReveal");
      reveal.onclick = () => {
        const showing = password.type === "password";
        password.type = showing ? "text" : "password";
        reveal.textContent = showing ? "Hide" : "Show";
        reveal.setAttribute("aria-label", showing ? "Hide password" : "Show password");
      };
      if (view === "login") {
        $("#passwordHint").remove();
        $("#passwordFeedback").remove();
      } else {
        password.autocomplete = "new-password";
        if (view === "reset") $('label[for="authPassword"]').textContent = "New password";
        password.setAttribute("aria-describedby", "passwordHint passwordFeedback");
      }
    } else $("#passwordField").remove();
    authPresenter = createAuthPresenter({
      errorEl: $("#authError"),
      emailInput: $("#authEmail"),
      passwordInput: $("#authPassword"),
      codeInput: $("#authCode"),
      passwordFeedback: $("#passwordFeedback"),
    });
    form.oninput = () => {
      authPresenter.clearProblem();
      authPresenter.syncPasswordFeedback(email);
    };
    form.onsubmit = event => {
      event.preventDefault();
      authFlow.submit({ email: emailInput.value, emailInvalid: emailInput.validity.typeMismatch,
        password: password.value, code: code.value });
    };
    function link(label, onclick) {
      const button = document.createElement("button");
      button.type = "button";
      button.className = "btn-text";
      button.textContent = label;
      button.onclick = onclick;
      $("#authLinks").append(button);
      return button;
    }
    if (view === "login") {
      link("Forgot password?", () => authFlow.open("forgot"));
      link("Create account", () => authFlow.open("create"));
      const resendBtn = link("Resend confirmation", () => authFlow.resendSignup(emailInput.value));
      resendBtn.id = "resendConfirmLink";
      if (!note) resendBtn.classList.add("hidden");
    } else if (view === "check") {
      link("Resend email", () => authFlow.resend()).id = "resendEmail";
      updateCooldown();
      cooldownTimer = setInterval(updateCooldown, 1000);
    } else if (view !== "done") {
      link("Back to log in", () => authFlow.open("login"));
      if (view === "reset") link("Request a new code", () => authFlow.open("forgot"));
    }
    if (navigating) titleEl.focus();
  }

  // =====================================
  // Library controls (bound once)
  // =====================================
  function wire() {
    if (wired) return;
    wired = true;
    el.refresh.onclick = () => {
      el.search.value = "";
      forgetFailedCovers();
      loadData();
    };
    el.search.oninput = () => {
      clearTimeout(searchTimer);
      searchTimer = setTimeout(apply, 150);
    };
    el.status.onchange = apply;
  }

  // Status popup dismissal (bound once at startup)
  document.addEventListener("mousedown", (e) => {
    if (el.statusPopup.classList.contains("hidden")) return;
    if (el.statusPopup.contains(e.target)) return;
    if (e.target.classList && e.target.classList.contains("status-pill")) return;
    closeStatusPopup();
  });

  document.addEventListener("keydown", (e) => {
    if (e.key === "Escape") closeStatusPopup();
  });

  // =====================================
  // Covers (contract §6)
  // Native: CapacitorHttp GET -> data URI. Web, or native failure: plain
  // <img src=raw>. On error: placeholder. Lazy via IntersectionObserver,
  // resolved sources cached in memory by URL.
  // =====================================
  const FAILED = "__failed";
  const FAILED_TTL_MS = 5 * 60 * 1000;
  // url -> { src, at }. src is a data URI (native success, reusable without
  // network), the raw url (web, or native downgrade), or FAILED.
  const coverCache = new Map();
  const coverInflight = new Map(); // url -> Promise<src>

  function cachedCover(url) {
    const e = coverCache.get(url);
    if (!e) return null;
    // Failures and native->raw downgrades expire, so a recovered host is retried.
    if (!e.src.startsWith("data:") && Date.now() - e.at > FAILED_TTL_MS) {
      coverCache.delete(url);
      return null;
    }
    return e.src;
  }
  function cacheCover(url, src) {
    coverCache.set(url, { src, at: Date.now() });
  }
  // Called on explicit refresh: keep good data URIs, retry everything else.
  function forgetFailedCovers() {
    for (const [url, e] of coverCache) if (!e.src.startsWith("data:")) coverCache.delete(url);
  }

  function nativeHttp() {
    return isNative() && window.Capacitor.Plugins && Capacitor.Plugins.CapacitorHttp;
  }

  const fetchNativeCover = createNativeCoverFetcher({ getHttp: nativeHttp });

  function resolveCover(url) {
    const hit = cachedCover(url);
    if (hit) return Promise.resolve(hit);
    if (coverInflight.has(url)) return coverInflight.get(url);
    const p = fetchNativeCover(url).then((dataUri) => {
      const src = dataUri || url;
      cacheCover(url, src);
      coverInflight.delete(url);
      return src;
    });
    coverInflight.set(url, p);
    return p;
  }

  function showPlaceholder(img) {
    const thumb = img.closest(".thumb");
    if (thumb) thumb.classList.add("placeholder");
    img.style.display = "none";
  }

  function revealCover(img) {
    const thumb = img.closest(".thumb");
    if (thumb) thumb.classList.remove("placeholder");
    img.style.display = "";
  }

  function setCoverSrc(img, src) {
    const url = img.dataset.cover;
    if (src === FAILED) return showPlaceholder(img);
    img.onload = () => revealCover(img);
    img.onerror = () => {
      if (src !== url && src.startsWith("data:")) {
        // Bad data URI: try the raw URL once.
        cacheCover(url, url);
        setCoverSrc(img, url);
      } else {
        cacheCover(url, FAILED);
        showPlaceholder(img);
      }
    };
    if (src === url) img.referrerPolicy = "no-referrer";
    img.src = src;
    if (img.complete && img.naturalWidth > 0) revealCover(img);
  }

  function loadCover(img) {
    const url = img.dataset.cover;
    if (!url) return;
    resolveCover(url).then((src) => {
      if (img.isConnected) setCoverSrc(img, src);
    });
  }

  const coverObserver =
    "IntersectionObserver" in window
      ? new IntersectionObserver(
        (entries) => {
          entries.forEach((x) => {
            if (x.isIntersecting) {
              coverObserver.unobserve(x.target);
              const img = x.target.querySelector("img");
              if (img) loadCover(img);
            }
          });
        },
        { rootMargin: "300px" }
      )
      : null;

  function attachCover(img, thumb, rawCover) {
    const url = safeHttp(rawCover, { addScheme: true });
    thumb.classList.add("placeholder");
    img.style.display = "none";
    if (!url) return;
    img.dataset.cover = url;
    img.alt = "";
    img.decoding = "async";
    const cached = cachedCover(url);
    if (cached === FAILED) return;
    if (cached && cached.startsWith("data:")) {
      // Already decoded locally: no network needed, show immediately.
      setCoverSrc(img, cached);
      return;
    }
    // Raw URLs (cached or not) still wait for the observer on .thumb so
    // off-screen covers aren't requested on every re-render while keeping the
    // quiet placeholder visible without a stretched loading SVG.
    if (coverObserver) coverObserver.observe(thumb);
    else loadCover(img);
  }

  // =====================================
  // Data
  // =====================================
  async function loadData() {
    if (!userId) return;
    const forUser = userId;
    const seq = ++loadSeq;
    const gen = session;
    const stale = () => seq !== loadSeq || gen !== session || forUser !== userId;
    el.resultCount.dataset.state = "loading";
    el.resultCount.textContent = "Loading library…";
    const PAGE = 1000;
    let all = [];
    for (let from = 0; ; from += PAGE) {
      const { data, error } = await supabase
        .from("manga")
        .select("*")
        .eq("user_id", forUser)
        .order("title", { ascending: true })
        .order("id", { ascending: true })
        .range(from, from + PAGE - 1);
      if (stale()) return;
      if (error) {
        el.resultCount.dataset.state = "error";
        el.resultCount.textContent = "Couldn’t load your library. Select Refresh to try again.";
        return console.error(error);
      }
      all = all.concat(data || []);
      if (!data || data.length < PAGE) break;
    }
    if (stale()) return; // a newer load or another account took over
    cache = all;
    apply();
  }

  function apply() {
    const q = el.search.value.toLowerCase();
    const s = el.status.value;
    let r = cache.filter((x) => String(x.title || "").toLowerCase().includes(q));
    if (s === OTHER) r = r.filter((x) => !isKnownStatus(x.status));
    else if (s) r = r.filter((x) => statusKey(x.status) === s);
    render(r);
    el.resultCount.dataset.state = "ready";
    el.resultCount.textContent = r.length ? `${r.length} result${r.length !== 1 ? "s" : ""}` :
      (q || s ? "No series match your search or filter." : "Your library is empty. Open the menu to add a series.");
  }

  function render(rows) {
    if (coverObserver) coverObserver.disconnect();
    el.grid.innerHTML = "";
    const frag = document.createDocumentFragment();
    for (const row of rows) {
      const c = document.createElement("div");
      c.className = "cardx";

      const t = document.createElement("div");
      t.className = "thumb";

      const a = document.createElement("a");
      a.className = "thumb-link";
      a.setAttribute("aria-label", row.title ? `Open ${row.title}` : "Open series");
      const link = safeHttp(row.url, { addScheme: true });
      if (link) {
        a.href = link;
        a.target = "_blank";
        a.rel = "noopener noreferrer";
      }

      const i = document.createElement("img");
      i.alt = "";
      if (row.cover_url) attachCover(i, t, row.cover_url);
      else {
        t.classList.add("placeholder");
        i.style.display = "none";
      }

      a.append(i);
      t.append(a);

      const b = document.createElement("div");
      b.className = "card-bodyx";

      const ti = document.createElement("h3");
      ti.className = "title";
      ti.textContent = row.title;

      const chapterNum = Number(row.chapter) || 0;
      const lastKnown = parseFloat(row.last_known_chapter) || 0;
      const hasNew = lastKnown > chapterNum;

      const inf = document.createElement("div");
      inf.className = "info-row";

      const meta = document.createElement("div");
      meta.className = "meta";
      meta.append(document.createTextNode(`Ch ${chapterNum}`));
      if (hasNew) {
        const badge = document.createElement("span");
        badge.className = "badge-new";
        badge.textContent = `New · ${row.last_known_chapter}`;
        meta.append(badge);
      }

      const statusEl = document.createElement("button");
      statusEl.type = "button";
      statusEl.setAttribute("aria-label", `Change status, ${showStatus(row.status)}`);
      statusEl.className = "status-pill";
      statusEl.textContent = showStatus(row.status);
      statusEl.onclick = (e) => {
        e.stopPropagation();
        openStatusPopup(statusEl, row.id, row.status);
      };

      inf.append(meta, statusEl);

      c.addEventListener("contextmenu", (e) => {
        e.preventDefault();
        openEditModal(row);
      });

      const act = document.createElement("div");
      act.className = "actions";

      const plus = btn("+1"),
        set = btn("Set"),
        done = btn("Done"),
        del = btnSvg();

      plus.setAttribute("aria-label", "Add one chapter");
      set.setAttribute("aria-label", "Set chapter");
      done.setAttribute("aria-label", "Mark series as completed");
      plus.onclick = () => incChapter(row.id, row.chapter, plus);
      set.onclick = () => openSetModal(row.id, chapterNum);
      done.onclick = () => markDone(row.id);
      del.onclick = () => openDel(row.id);

      act.append(plus, set, done, del);
      b.append(ti, inf, act);
      c.append(t, b);
      frag.append(c);
    }
    el.grid.append(frag);
  }

  function btn(t) {
    const b = document.createElement("button");
    b.className = "btnx";
    b.textContent = t;
    return b;
  }

  function btnSvg() {
    const b = document.createElement("button");
    b.className = "btnx btn-dangerx";
    b.setAttribute("aria-label", "Delete");
    b.innerHTML = `<svg xmlns='http://www.w3.org/2000/svg' fill='currentColor' viewBox='0 0 24 24'><path d='M9 3h6a1 1 0 0 1 1 1v1h4a1 1 0 1 1 0 2h-1v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V7H4a1 1 0 1 1 0-2h4V4a1 1 0 0 1 1-1zm1 4v12h4V7h-4z'/></svg>`;
    return b;
  }

  // +1 as a conditional update: only applies if the chapter is still the
  // value this card was rendered with. If another tap/device changed it,
  // re-read the current value and retry once.
  async function incChapter(id, expected, button) {
    if (button) button.disabled = true;
    const gen = session;
    try {
      for (let attempt = 0; attempt < 2; attempt++) {
        let q = supabase
          .from("manga")
          .update({ chapter: (Number(expected) || 0) + 1 })
          .eq("id", id)
          .eq("user_id", userId);
        q = expected == null ? q.is("chapter", null) : q.eq("chapter", expected);
        const { data, error } = await q.select("id");
        if (gen !== session) return;
        if (error) {
          console.error(error);
          return toast("Couldn’t save the change. Try again.", "danger");
        }
        if (data && data.length) return loadData();

        const fresh = await supabase
          .from("manga")
          .select("chapter")
          .eq("id", id)
          .eq("user_id", userId)
          .maybeSingle();
        if (gen !== session) return;
        if (fresh.error) {
          console.error(fresh.error);
          return toast("Couldn’t save the change. Try again.", "danger");
        }
        if (!fresh.data) {
          loadData();
          return toast("Series not found", "danger");
        }
        expected = fresh.data.chapter;
      }
      loadData();
      toast("Chapter changed elsewhere, please try again", "danger");
    } catch (err) {
      console.error(err);
      toast("Network error, please try again", "danger");
    } finally {
      if (button) button.disabled = false;
    }
  }

  async function markDone(id) {
    if (await write(mangaUpdate(id, { status: "completed" }), "Marked as completed")) loadData();
  }

  // =====================================
  // Set Chapter Modal
  // =====================================
  function openSetModal(id, currentChapter) {
    activeSetId = id;
    el.setInput.value = Number(currentChapter) || 0;
    el.setScrim.classList.add("show");
    el.setModal.classList.add("show");
    el.setInput.focus();
  }

  function closeSetModal() {
    el.setScrim.classList.remove("show");
    el.setModal.classList.remove("show");
    activeSetId = null;
  }

  el.setCancel.onclick = closeSetModal;
  el.setScrim.onclick = closeSetModal;

  el.setSave.onclick = async () => {
    if (!activeSetId) return;
    const chap = readChapter(el.setInput, false);
    if (!chap.ok) return toast("Enter a chapter number of 0 or more", "danger");

    if (await write(mangaUpdate(activeSetId, { chapter: chap.value }), "Chapter saved")) {
      closeSetModal();
      loadData();
    }
  };

  // =====================================
  // Delete Modal
  // =====================================
  function openDel(id) {
    pendingDelete = id;
    el.delScrim.classList.add("show");
    el.delModal.classList.add("show");
  }
  function closeDel() {
    el.delScrim.classList.remove("show");
    el.delModal.classList.remove("show");
    pendingDelete = null;
  }
  el.delCancel.onclick = closeDel;
  el.delScrim.onclick = closeDel;

  el.delConfirm.onclick = async () => {
    if (!pendingDelete) return;
    if (await write(mangaDelete(pendingDelete), "Series deleted")) {
      if (navigator.vibrate) navigator.vibrate(40);
      closeDel();
      loadData();
    }
  };

  // =====================================
  // Edit Modal (right-click / long-press)
  // =====================================
  function selectStatus(select, status) {
    const known = isKnownStatus(status);
    select.value = known ? statusKey(status) : CUSTOM;
    return known ? "" : String(status || "").trim();
  }

  function openEditModal(row) {
    editingId = row.id;
    el.edit_title.value = row.title || "";
    el.edit_chapter.value = Number(row.chapter) || 0;
    el.edit_custom_status.value = selectStatus(el.edit_status, row.status);
    el.edit_custom_container.classList.toggle("hidden", el.edit_status.value !== CUSTOM);
    el.edit_url.value = row.url || "";
    el.edit_cover.value = row.cover_url || "";
    el.editScrim.classList.add("show");
    el.editModal.classList.add("show");
  }

  function closeEditModal() {
    el.editScrim.classList.remove("show");
    el.editModal.classList.remove("show");
    editingId = null;
  }
  el.editCancel.onclick = closeEditModal;
  el.editScrim.onclick = closeEditModal;

  el.edit_status.onchange = () => {
    const isCustom = el.edit_status.value === CUSTOM;
    el.edit_custom_container.classList.toggle("hidden", !isCustom);
    if (isCustom) el.edit_custom_status.focus();
  };

  el.editSave.onclick = async () => {
    if (!editingId) return;

    const title = el.edit_title.value.trim();
    if (!title) return toast("Title is required", "danger");

    const chap = readChapter(el.edit_chapter, true);
    if (!chap.ok) return toast("Chapter must be 0 or more", "danger");

    let newStatus = el.edit_status.value;
    if (newStatus === CUSTOM) {
      newStatus = el.edit_custom_status.value.trim();
      if (!newStatus) return toast("Enter a custom status", "danger");
    }

    const url = readUrlField(el.edit_url, "URL");
    if (!url.ok) return;
    const cover = readUrlField(el.edit_cover, "Cover URL", true);
    if (!cover.ok) return;

    const updates = {
      title,
      chapter: chap.value,
      status: normStatus(newStatus),
      url: url.value,
      cover_url: cover.value,
      source: url.value ? hostOf(url.value) : null,
    };

    if (await write(mangaUpdate(editingId, updates), "Series saved")) {
      closeEditModal();
      loadData();
    }
  };

  // =====================================
  // Inline Status Popup
  // =====================================
  function openStatusPopup(targetEl, id, currentStatus) {
    activeStatusId = id;
    el.statusCustomInput.value = selectStatus(el.statusDropdown, currentStatus);
    el.statusCustomInput.classList.toggle("hidden", el.statusDropdown.value !== CUSTOM);

    el.statusPopup.classList.remove("hidden");
    const rect = targetEl.getBoundingClientRect();
    const vv = window.visualViewport;
    const vvTop = vv ? vv.offsetTop : 0;
    const vvHeight = vv ? vv.height : window.innerHeight;
    const vvWidth = vv ? vv.width : window.innerWidth;
    const sx = window.scrollX || document.documentElement.scrollLeft;
    const sy = window.scrollY || document.documentElement.scrollTop;
    let top = rect.bottom + sy + 6;
    let left = rect.left + sx;
    const popup = el.statusPopup.getBoundingClientRect();
    if (top + popup.height > sy + vvTop + vvHeight) {
      top = Math.max(sy + vvTop + 8, rect.top + sy - popup.height - 6);
    }
    left = Math.max(sx + 8, Math.min(left, sx + vvWidth - popup.width - 8));
    el.statusPopup.style.top = `${top}px`;
    el.statusPopup.style.left = `${left}px`;
    if (el.statusDropdown.value === CUSTOM) el.statusCustomInput.focus();
    else el.statusDropdown.focus();
  }
  function closeStatusPopup() {
    el.statusPopup.classList.add("hidden");
    activeStatusId = null;
  }
  el.statusDropdown.onchange = () => {
    const isCustom = el.statusDropdown.value === CUSTOM;
    el.statusCustomInput.classList.toggle("hidden", !isCustom);
    if (isCustom) {
      el.statusCustomInput.focus();
      ensureControlVisible(el.statusCustomInput);
    }
  };
  el.statusSave.onclick = async (e) => {
    e.stopPropagation();
    if (!activeStatusId) return;
    let newStatus = el.statusDropdown.value;
    if (newStatus === CUSTOM) {
      newStatus = el.statusCustomInput.value.trim();
      if (!newStatus) return toast("Enter a custom status", "danger");
    }
    if (await write(mangaUpdate(activeStatusId, { status: normStatus(newStatus) }), "Status saved")) {
      closeStatusPopup();
      loadData();
    }
  };
  el.statusCancel.onclick = (e) => {
    e.stopPropagation();
    closeStatusPopup();
  };

  // =====================================
  // Toasts
  // =====================================
  function toast(msg, type) {
    const t = document.createElement("div");
    t.className = `glass-toast ${type === "danger" ? "toast-danger" : "toast-success"}`;
    t.textContent = msg;
    el.toastWrap.append(t);
    requestAnimationFrame(() => t.classList.add("show"));
    const duration = type === "danger" ? 4000 : 2000;
    setTimeout(() => {
      t.classList.remove("show");
      setTimeout(() => t.remove(), 300);
    }, duration);
  }

  // =====================================
  // PWA Service Worker Registration (web only)
  // In the APK the assets are already local, and a service worker would
  // risk serving stale code across APK updates, so it is not registered
  // there (and any old registration is removed).
  // =====================================
  if ("serviceWorker" in navigator) {
    if (isNative()) {
      navigator.serviceWorker.getRegistrations?.()
        .then((regs) => regs.forEach((r) => r.unregister()))
        .catch(() => { });
    } else {
      window.addEventListener("load", () => {
        navigator.serviceWorker
          .register("service-worker.js")
          .then((reg) => console.log("Service Worker registered:", reg.scope))
          .catch((err) => console.error("Service Worker failed:", err));
      });
    }
  }

  // =====================================
  // Pull to Refresh
  // =====================================
  (function () {
    let startY = 0;
    let isPulling = false;
    let busy = false;
    const ptr = $("#ptr");
    if (!ptr) return;

    document.addEventListener("touchstart", (e) => {
      if (window.scrollY === 0 && userId && !busy) {
        startY = e.touches[0].clientY;
        isPulling = true;
      } else {
        isPulling = false;
      }
    }, { passive: true });

    document.addEventListener("touchmove", (e) => {
      if (!isPulling) return;
      const dy = e.touches[0].clientY - startY;
      if (dy > 0 && window.scrollY === 0) {
        ptr.classList.add("pulling");
        ptr.style.transform = `translateY(min(0px, calc(${dy - 80}px - var(--safe-top))))`;
      }
    }, { passive: true });

    document.addEventListener("touchend", async (e) => {
      if (!isPulling) return;
      isPulling = false;
      ptr.classList.remove("pulling");
      const dy = e.changedTouches[0].clientY - startY;

      if (dy > 100 && window.scrollY === 0) {
        busy = true;
        ptr.classList.add("refreshing");
        ptr.style.transform = ""; // let css take over
        if (navigator.vibrate) navigator.vibrate(50);

        el.search.value = "";
        forgetFailedCovers();
        try {
          await loadData();
        } finally {
          setTimeout(() => {
            ptr.classList.remove("refreshing");
            busy = false;
          }, 800);
        }
      } else {
        ptr.style.transform = "";
      }
    }, { passive: true });

    document.addEventListener("touchcancel", () => {
      if (!isPulling) return;
      isPulling = false;
      ptr.classList.remove("pulling");
      if (!busy) ptr.style.transform = "";
    }, { passive: true });
  })();

  // =====================================
  // Start
  // =====================================
  initAuth();
  checkUpdate();
})();
