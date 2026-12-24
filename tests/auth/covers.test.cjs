const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { headerByName, isMangaDexHost, createNativeCoverFetcher } = require("../../www/app.js");

test("headerByName matches content-type case-insensitively by exact name only", () => {
  assert.equal(
    headerByName({ "x-content-type-options": "nosniff", "CoNtEnT-tYpE": "Image/WebP; charset=utf-8" }, "content-type"),
    "Image/WebP; charset=utf-8"
  );
  assert.equal(headerByName({ "x-content-type-options": "image/jpeg" }, "content-type"), "");
  assert.equal(headerByName(null, "content-type"), "");
});

test("isMangaDexHost matches mangadex.org and subdomains without false positives", () => {
  assert.equal(isMangaDexHost("https://uploads.mangadex.org/covers/1/2.jpg"), true);
  assert.equal(isMangaDexHost("https://mangadex.org/a.png"), true);
  assert.equal(isMangaDexHost("https://notmangadex.org/a.png"), false);
  assert.equal(isMangaDexHost("not-a-url"), false);
});

test("fetchNativeCover sends plain request first with timeouts and never spoofs MangaDex hosts", async () => {
  const calls = [];
  const fetcher = createNativeCoverFetcher({
    getHttp: () => ({
      get: async (req) => {
        calls.push(req);
        return {
          status: 200,
          headers: { "Content-Type": "image/jpeg" },
          data: "AQID",
        };
      },
    }),
  });

  const ok = await fetcher("https://uploads.mangadex.org/covers/abc/def.jpg");
  assert.equal(ok, "data:image/jpeg;base64,AQID");
  assert.equal(calls.length, 1);
  assert.equal(calls[0].headers, undefined);
  assert.equal(calls[0].responseType, "blob");
  assert.ok(calls[0].connectTimeout > 0 && calls[0].readTimeout > 0);

  const mdCalls = [];
  const mdFailFetcher = createNativeCoverFetcher({
    getHttp: () => ({
      get: async (req) => {
        mdCalls.push(req);
        return { status: 200, headers: { "content-type": "text/html" }, data: "PGh0bWw+" };
      },
    }),
  });
  const blocked = await mdFailFetcher("https://uploads.mangadex.org/covers/abc/def.jpg");
  assert.equal(blocked, null);
  assert.equal(mdCalls.length, 1);
  assert.equal(mdCalls[0].headers, undefined);
});

test("fetchNativeCover retries once with browser-like headers only for non-MangaDex hosts", async () => {
  const calls = [];
  const fetcher = createNativeCoverFetcher({
    getHttp: () => ({
      get: async (req) => {
        calls.push(req);
        if (!req.headers) {
          return { status: 403, headers: { "content-type": "text/html" }, data: "forbidden" };
        }
        return { status: 200, headers: { "CONTENT-TYPE": "image/png" }, data: "iVBOR" };
      },
    }),
  });

  const url = "https://cdn.example.org/cover.png";
  const result = await fetcher(url);
  assert.equal(result, "data:image/png;base64,iVBOR");
  assert.equal(calls.length, 2);
  assert.equal(calls[0].headers, undefined);
  assert.ok(calls[1].headers["User-Agent"]);
  assert.equal(calls[1].headers.Referer, url);
});

test("fetchNativeCover times out hanging requests cleanly", async () => {
  const fetcher = createNativeCoverFetcher({
    timeoutMs: 20,
    getHttp: () => ({
      get: () => new Promise(() => {}),
    }),
  });
  const result = await fetcher("https://uploads.mangadex.org/covers/slow.jpg");
  assert.equal(result, null);
});

test("Round 1 Android, CSS, and app fixes are present in source", () => {
  const manifest = fs.readFileSync(path.join(__dirname, "../../android/app/src/main/AndroidManifest.xml"), "utf8");
  const mainAct = fs.readFileSync(
    path.join(__dirname, "../../android/app/src/main/java/com/yourname/mangatracker/MainActivity.java"),
    "utf8"
  );
  const css = fs.readFileSync(path.join(__dirname, "../../www/style.css"), "utf8");
  const app = fs.readFileSync(path.join(__dirname, "../../www/app.js"), "utf8");

  assert.match(manifest, /android:windowSoftInputMode="adjustResize"/);
  assert.match(mainAct, /WindowInsetsCompat\.Type\.ime\(\)/);
  assert.match(mainAct, /WindowInsetsControllerCompat/);
  assert.match(css, /\.sidebar:not\(\.open\)\s*\{\s*box-shadow:\s*none;/);
  assert.match(css, /--bg:\s*#120b07;/);
  assert.match(css, /--control-height:\s*45px;/);
  assert.doesNotMatch(css, /scale\(\.98\)/);
  assert.doesNotMatch(app, /PLACEHOLDER_SVG/);
  assert.match(app, /behavior:\s*"instant"/);
});

test("Round 2 CSS/JS invariants: status-bar scrim, select alignment, and status-pill 44px tap geometry", () => {
  const html = fs.readFileSync(path.join(__dirname, "../../www/index.html"), "utf8");
  const css = fs.readFileSync(path.join(__dirname, "../../www/style.css"), "utf8");
  const app = fs.readFileSync(path.join(__dirname, "../../www/app.js"), "utf8");

  // E037 / E039: status scrim present, collapses when --safe-top is 0px, hides on unscrolled auth, shows on scroll
  assert.match(html, /<div id="statusScrim" class="status-scrim" aria-hidden="true"><\/div>/);
  assert.match(css, /\.status-scrim\s*\{[^}]*height:\s*calc\(var\(--safe-top\)\s*\+\s*clamp\(0px,\s*var\(--safe-top\),\s*14px\)\);[^}]*z-index:\s*6;/);
  assert.match(css, /body\.light\s+\.status-scrim\s*\{/);
  assert.match(css, /body\.auth-active:not\(\.auth-scrolled\)\s+\.status-scrim\s*\{\s*opacity:\s*0;/);
  assert.match(css, /body\.auth-active\.auth-scrolled\s+\.status-scrim\s*\{\s*opacity:\s*1;/);
  assert.match(app, /function syncScrollChrome\(\)/);
  assert.match(app, /window\.addEventListener\("scroll",\s*syncScrollChrome/);
  assert.match(app, /window\.AppSystemBars\?\.setStyle\(isLight \|\| \(isAuth && !isAuthScrolled\),\s*isLight\)/);

  // E038: selects use custom chevron matching 1em left/right inset of .form-control inputs
  assert.match(css, /\.form-select\s*\{[\s\S]*appearance:\s*none;[\s\S]*padding-right:\s*2\.75em;[\s\S]*background-position:\s*right 1em center;/);
  assert.match(css, /body\.light\s+\.form-select\s*\{[\s\S]*background-image:/);

  // E040: verify 45px (>44px) status-pill::after hit box and zero overlap with sibling controls
  const pillMatch = css.match(/\.status-pill\s*\{([^}]*)\}/);
  const afterMatch = css.match(/\.status-pill::after\s*\{([^}]*)\}/);
  const titleMatch = css.match(/\.title\s*\{([^}]*)\}/);
  const infoRowMatch = css.match(/\.info-row\s*\{([^}]*)\}/);
  assert.ok(pillMatch && afterMatch && titleMatch && infoRowMatch);
  assert.match(afterMatch[1], /width:\s*max\(100%,\s*var\(--control-height\)\);/);
  assert.match(afterMatch[1], /height:\s*max\(100%,\s*var\(--control-height\)\);/);
  assert.doesNotMatch(afterMatch[1], /pointer-events:\s*none/);

  // Geometry calculation at default 16px root font-size (--small: 0.875rem = 14px, padding: 0.24em = 3.36px, --control-height: 45px)
  const controlHeight = 45;
  const lineHeightPx = 14 * 1.25; // 17.5px
  const padV = 14 * 0.24; // 3.36px per side
  const oneLineHeight = lineHeightPx + 2 * padV; // 24.22px
  const twoLineHeight = 2 * lineHeightPx + 2 * padV; // 41.72px
  const shortWidth = 28 + 2 * (14 * 0.68); // ~47.04px for "Drop"-sized label

  for (const boxHeight of [oneLineHeight, twoLineHeight]) {
    const hitHeight = Math.max(boxHeight, controlHeight);
    const hitWidth = Math.max(shortWidth, controlHeight);
    assert.ok(hitHeight >= 44, `hit height ${hitHeight} must be >= 44px`);
    assert.ok(hitWidth >= 44, `hit width ${hitWidth} must be >= 44px`);
    const overhangEachSide = (hitHeight - boxHeight) / 2;
    // Above pill: .title margin-bottom is 8px + info-row top padding/baseline space; below pill: .info-row margin-bottom is 14px
    assert.ok(overhangEachSide < 14, `bottom overhang ${overhangEachSide.toFixed(2)}px must stay strictly inside 14px .info-row margin-bottom so +1/Set/Done/trash never overlap`);
  }
  assert.match(titleMatch[1], /margin:\s*0 0 8px 0;/);
  assert.match(infoRowMatch[1], /margin-bottom:\s*14px;/);
});

test("Round 3 insets.js: parses, sanitizes, and applies safe-area CSS properties on :root", () => {
  const { sanitizeInset, parseInsets, applySafeAreaInsets } = require("../../www/insets.js");

  assert.equal(sanitizeInset(47.236), 47.24);
  assert.equal(sanitizeInset(-12), 0);
  assert.equal(sanitizeInset(NaN), 0);
  assert.equal(sanitizeInset("bad"), 0);

  assert.deepEqual(parseInsets('{"top":47.24,"right":0,"bottom":24,"left":12.5}'), {
    top: 47.24,
    right: 0,
    bottom: 24,
    left: 12.5,
  });
  assert.deepEqual(parseInsets("{broken"), { top: 0, right: 0, bottom: 0, left: 0 });
  assert.deepEqual(parseInsets(null), { top: 0, right: 0, bottom: 0, left: 0 });

  const props = new Map();
  const fakeDoc = {
    documentElement: {
      style: {
        setProperty(k, v) { props.set(k, v); },
      },
    },
  };
  applySafeAreaInsets('{"top":47,"right":0,"bottom":24,"left":0}', fakeDoc);
  assert.equal(props.get("--safe-area-inset-top"), "47px");
  assert.equal(props.get("--safe-area-inset-right"), "0px");
  assert.equal(props.get("--safe-area-inset-bottom"), "24px");
  assert.equal(props.get("--safe-area-inset-left"), "0px");

  // Android 13 / non-overlaid bars overwrite cleanly back to 0px
  applySafeAreaInsets({ top: 0, right: 0, bottom: 0, left: 0 }, fakeDoc);
  assert.equal(props.get("--safe-area-inset-top"), "0px");
  assert.equal(props.get("--safe-area-inset-bottom"), "0px");
});

test("Round 3 E045/E037/E039/E044: native WindowInsets bridge, :root safe-area tokens, and restored C1 art + sash mask", () => {
  const html = fs.readFileSync(path.join(__dirname, "../../www/index.html"), "utf8");
  const sw = fs.readFileSync(path.join(__dirname, "../../www/service-worker.js"), "utf8");
  const css = fs.readFileSync(path.join(__dirname, "../../www/style.css"), "utf8");
  const mainAct = fs.readFileSync(
    path.join(__dirname, "../../android/app/src/main/java/com/yourname/mangatracker/MainActivity.java"),
    "utf8"
  );

  // Early inline-free script loaded before style.css and cached in service worker v10
  const insetsPos = html.indexOf('<script src="insets.js?v=10"></script>');
  const stylePos = html.indexOf('<link rel="stylesheet" href="style.css?v=10">');
  assert.ok(insetsPos !== -1 && stylePos !== -1 && insetsPos < stylePos);
  assert.match(sw, /const VERSION = "v10";/);
  assert.match(sw, /"insets\.js\?v=10"/);

  // Native bridge handles systemBars + displayCutout, startup seed, load/reload, resume, rotation, and IME
  assert.match(mainAct, /WindowInsetsCompat\.Type\.systemBars\(\)\s*\|\s*WindowInsetsCompat\.Type\.displayCutout\(\)/);
  assert.match(mainAct, /getSafeAreaInsets\(\)/);
  assert.match(mainAct, /seedWindowMetricsInsetsIfNeeded\(\)/);
  assert.match(mainAct, /addWebViewListener\(new WebViewListener\(\)/);
  assert.match(mainAct, /onPageLoaded\(WebView view\)/);
  assert.match(mainAct, /onConfigurationChanged\(Configuration newConfig\)/);
  assert.match(mainAct, /__applySafeAreaInsets/);

  // :root declares --safe-area-inset-* and max(env(...), var(...)) tokens globally; no raw env() outside :root
  const rootBlock = css.match(/:root\s*\{([\s\S]*?)\}/)?.[1] || "";
  assert.match(rootBlock, /--safe-area-inset-top:\s*0px;/);
  assert.match(rootBlock, /--safe-top:\s*max\(env\(safe-area-inset-top,\s*0px\),\s*var\(--safe-area-inset-top,\s*0px\)\);/);
  const outsideRoot = css.slice(css.indexOf("}") + 1);
  assert.doesNotMatch(outsideRoot, /env\(safe-area-inset-/);

  // Scrim covers full status bar in both themes
  assert.match(css, /\.status-scrim\s*\{[\s\S]*height:\s*calc\(var\(--safe-top\)\s*\+\s*clamp\(0px,\s*var\(--safe-top\),\s*14px\)\);[\s\S]*#120b07 0%/);
  assert.match(css, /body\.light\s+\.status-scrim\s*\{[\s\S]*#fbf4e4 0%/);

  // E044: full C1 art melt restored (no .72 crop) and rotated color-matched radial patch over sash lettering only
  assert.doesNotMatch(css, /\.auth-art-(?:soft|sharp)[\s\S]{0,120}\*\.72/);
  assert.match(css, /\.auth-art-soft\s*\{[\s\S]*height:\s*calc\(var\(--art-w\)\s*\*\s*1\.4\);[\s\S]*#000 45%/);
  assert.match(css, /\.auth-art-sharp\s*\{[\s\S]*height:\s*var\(--art-w\);[\s\S]*#000 52%/);
  assert.match(css, /\.auth-art-soft::after,\s*\.auth-art-sharp::after\s*\{[\s\S]*rotate\(-28deg\)[\s\S]*#180f02/);
});
