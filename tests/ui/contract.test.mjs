// Contract, CSP, N03 link/HTML safety, and platform module tests for app/ui, app/screens, app/platform and app/index.html.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildMap } from '../../tools/map.mjs';
import { esc, safeImgSrc, statusIcon } from '../../app/ui/dom.js';
import { isSafeUrl, safeHref } from '../../app/platform/links.js';
import { isDemoLock, verifyDeviceLock } from '../../app/platform/lock.js';
import { getAvailableIcons } from '../../app/platform/icon.js';
import { STATUSES } from '../../app/core/status.js';

const ROOT = fileURLToPath(new URL('../..', import.meta.url));
const UI_DIRS = ['app/ui', 'app/screens', 'app/platform', 'app/styles'];

/** Recursively collects files under a relative path. */
function walk(rel) {
  const full = join(ROOT, rel);
  const out = [];
  for (const entry of readdirSync(full, { withFileTypes: true })) {
    const next = join(rel, entry.name);
    if (entry.isDirectory()) out.push(...walk(next));
    else out.push(next);
  }
  return out;
}

test('index.html enforces strict CSP and has no inline scripts or inline event handlers', () => {
  const html = readFileSync(join(ROOT, 'app/index.html'), 'utf8');
  assert.match(html, /default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:/);
  for (const m of html.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script>/gi)) {
    assert.match(m[1], /\bsrc=["'][^"']+["']/, 'every <script> must load an external file');
    assert.equal(m[2].trim(), '', 'inline <script> body is forbidden');
  }
  assert.doesNotMatch(html, /\son[a-z]+\s*=/i, 'inline event handlers are forbidden');
});

test('all Antigravity files avoid network calls, fetch, and real external URLs', () => {
  const files = [...UI_DIRS.flatMap(walk), 'app/index.html', 'app/start.js'];
  for (const rel of files) {
    const text = readFileSync(join(ROOT, rel), 'utf8');
    const codeOnly = rel.endsWith('.js')
      ? text.replace(/\/\*[\s\S]*?\*\/|\/\/.*$/gm, '')
      : text;
    assert.doesNotMatch(codeOnly, /\b(fetch|XMLHttpRequest|WebSocket|EventSource)\s*\(/, rel);
    for (const urlMatch of codeOnly.matchAll(/https?:\/\/([a-z0-9.-]+)/gi)) {
      const host = urlMatch[1].toLowerCase();
      assert.ok(
        host.endsWith('.example') || host === 'www.w3.org',
        `unexpected real domain in ${rel}: ${host}`,
      );
    }
  }
});

test('every .js file and top-level function in app/ has MAP.md comments', () => {
  const { missing } = buildMap();
  assert.deepEqual(missing, []);
});

test('all 8 required platform web adapters plus insets and durable storage exist and lock is marked DEMO', () => {
  const files = readdirSync(join(ROOT, 'app/platform'));
  for (const name of ['haptics.js', 'insets.js', 'keyboard.js', 'lock.js', 'secure.js', 'notify.js', 'icon.js', 'files.js', 'links.js', 'storage.js']) {
    assert.ok(files.includes(name), `missing platform/${name}`);
  }
  assert.equal(isDemoLock(), true);
});

test('Android rules: insets.js sets --safe-area-inset-*, tokens use max(env,var), head loads insets pre-paint', () => {
  const html = readFileSync(join(ROOT, 'app/index.html'), 'utf8');
  assert.match(html, /<script src="platform\/insets\.js"><\/script>\s*<link rel="stylesheet"/);
  const tokens = readFileSync(join(ROOT, 'app/styles/tokens.css'), 'utf8');
  for (const edge of ['top', 'right', 'bottom', 'left']) {
    assert.match(tokens, new RegExp(`max\\(env\\(safe-area-inset-${edge}, 0px\\), var\\(--safe-area-inset-${edge}, 0px\\)\\)`));
  }
  const insetsCode = readFileSync(join(ROOT, 'app/platform/insets.js'), 'utf8');
  assert.match(insetsCode, /AppSystemBars\?\.getSafeAreaInsets/);
  assert.match(insetsCode, /__applySafeAreaInsets/);
  const barCode = readFileSync(join(ROOT, 'app/ui/bar.js'), 'utf8');
  assert.match(barCode, /AppSystemBars\?\.setStyle\?\.\(lightBackground, lightBackground\)/);
  const startCode = readFileSync(join(ROOT, 'app/start.js'), 'utf8');
  assert.match(startCode, /__onAndroidBack = handleAndroidBack/);
});

test('N03: esc, safeHref, isSafeUrl, and safeImgSrc refuse scripts, javascript: and http covers', () => {
  assert.equal(esc('<script>alert("x")</script>'), '&lt;script&gt;alert(&quot;x&quot;)&lt;/script&gt;');
  assert.equal(isSafeUrl('javascript:alert(1)'), false);
  assert.equal(isSafeUrl('data:text/html,<script>alert(1)</script>'), false);
  assert.equal(isSafeUrl('https://inkharbor.example/lamp'), true);
  assert.equal(safeHref('javascript:alert(1)'), '#');
  assert.equal(safeHref('https://inkharbor.example/lamp'), 'https://inkharbor.example/lamp');
  assert.equal(safeImgSrc('javascript:alert(1)'), '');
  assert.equal(safeImgSrc('http://insecure.example/a.png'), '');
  assert.equal(safeImgSrc('https://user:pass@covers.example/a.png'), '');
  assert.equal(safeImgSrc('https://covers.example/a.png'), 'https://covers.example/a.png');
  assert.equal(safeImgSrc('data:image/svg+xml,%3Csvg%3E%3C/svg%3E').startsWith('data:image/'), true);
  assert.equal(safeImgSrc('blob:https://app.example/123').startsWith('blob:'), true);
});

test('platform lock DEMO and icon adult gating behave per contract', async () => {
  assert.equal((await verifyDeviceLock({ mode: 'wrong' })).ok, false);
  assert.equal((await verifyDeviceLock({ mode: 'unlock' })).ok, true);
  assert.equal((await verifyDeviceLock({ mode: 'code', value: '123' })).ok, false);
  assert.equal((await verifyDeviceLock({ mode: 'code', value: '123456' })).ok, true);
  assert.deepEqual(getAvailableIcons(false), ['round', 'quiet', 'line']);
  assert.deepEqual(getAvailableIcons(true), ['round', 'quiet', 'line', 'bold']);
  for (const st of STATUSES) assert.ok(statusIcon(st));
});

test('card scrolling uses content-visibility with real intrinsic size, no blank-bg blur, and in-place undo', () => {
  const partsCss = readFileSync(join(ROOT, 'app/styles/parts.css'), 'utf8');
  assert.match(partsCss, /\.list\s*>\s*\.card\s*\{[^}]*content-visibility:\s*auto/s);
  assert.match(partsCss, /contain-intrinsic-block-size:\s*auto\s+\d+px/);
  assert.match(partsCss, /\[data-bg="photo"\]\s+\.surface\s*\{[^}]*backdrop-filter:\s*blur/s);
  assert.doesNotMatch(partsCss, /\.card\s*\{[^}]*backdrop-filter/s);

  const screensCss = readFileSync(join(ROOT, 'app/styles/screens.css'), 'utf8');
  assert.match(screensCss, /#hits\s*>\s*\.hit\s*\{[^}]*content-visibility:\s*auto/s);

  const routerCode = readFileSync(join(ROOT, 'app/ui/router.js'), 'utf8');
  assert.match(routerCode, /refreshCard\s*\(\s*byId\(targetId\)/);
});
