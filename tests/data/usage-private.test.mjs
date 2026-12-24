// Proves anonymous usage sharing never reveals use of the private shelf, PIN lock or locked series, and that the two consent buttons match.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createUsage } from '../../app/data/usage.js';
import { createUsageShare, describeBatch } from '../../app/data/usage-share.js';
import { FLAG_KEYS, SHARE_ACTS, SHARE_SCREENS, batchProblem } from '../../app/core/usage-rules.js';

const LOCKY = /private|pin|lock|vault|hidden|secret/i;
const mem = () => { const m = new Map(); return { getItem: (k) => (m.has(k) ? m.get(k) : null), setItem: (k, v) => { m.set(k, String(v)); }, removeItem: (k) => { m.delete(k); } }; };

function build() {
  const now = () => Date.UTC(2026, 11, 17, 12);
  const recorder = createUsage({ storage: mem(), now, setTimer: () => 1, clearTimer: () => {} });
  const share = createUsageShare({ enabled: () => true, setTimer: () => 1, clearTimer: () => {}, url: 'https://dev.example', recorder, storage: mem(), now, fetchFn: async () => ({ json: async () => ({}) }),
    context: () => ({ appVersion: '1.2.3', os: 'android', osMajor: 14, locale: 'en', width: 360, libraryCount: 12,
      flags: { dark: true, vibration: true, checker: false, privateShelf: true, pinLock: true } }) });
  share.setConsent('yes');
  return { share, recorder };
}

test('no allow-list names the private shelf, PIN or locks', () => {
  for (const name of [...FLAG_KEYS, ...SHARE_SCREENS]) assert.ok(!/private|pin|lock/i.test(name), name);
  for (const a of SHARE_ACTS) assert.ok(!/private|pin|lock/i.test(a), a);
});

test('a batch never carries a private-shelf or lock key, even when the app offers one', () => {
  const { share, recorder } = build();
  recorder.record('private', 'plus'); recorder.record('private', 'unlock'); recorder.record('library', 'plus');
  share.addFeel('private', 100);
  const batch = share.buildBatch();
  assert.equal(batchProblem(batch), '');
  assert.deepEqual(batch.flags, { dark: true, vibration: true, checker: false });
  const keys = [];
  const walk = (v) => { if (Array.isArray(v)) v.forEach(walk); else if (v && typeof v === 'object') for (const [k, x] of Object.entries(v)) { keys.push(k); walk(x); } };
  walk(batch);
  for (const k of keys) assert.ok(!LOCKY.test(k), k);
  assert.ok(!describeBatch(batch).some(([l, t]) => /privateShelf/i.test(`${l} ${t}`)));
});

test('the server rules reject the old privateShelf flag and private tap or visit keys', () => {
  const ok = { v: 1, day: '2026-12-17', appVersion: '1.2.3', flags: { dark: true } };
  assert.equal(batchProblem(ok), '');
  assert.equal(batchProblem({ ...ok, flags: { privateShelf: false } }), 'key:privateShelf');
  assert.equal(batchProblem({ ...ok, flags: { pinLock: true } }), 'key:pinLock');
  assert.equal(batchProblem({ ...ok, taps: { 'private:plus': 1 } }), 'key:private:plus');
  assert.equal(batchProblem({ ...ok, visits: { private: 1 } }), 'key:private');
});

test('the source never mentions a private flag in the share path', () => {
  for (const f of ['app/core/usage-rules.js', 'app/data/usage-share.js', 'app/data/usage-server.js', 'convex/usage.ts']) {
    assert.ok(!/privateShelf/.test(readFileSync(new URL(`../../${f}`, import.meta.url), 'utf8')), f);
  }
});

test('the two consent buttons share one class, one size rule and sit in one equal-column pair', () => {
  const ui = readFileSync(new URL('../../app/screens/usage-share-ui.js', import.meta.url), 'utf8');
  const foot = /foot: `<div class="pair choice-pair">\$\{btn\('usageShareYes', '[^']+'\)\}\$\{btn\('usageShareNo', '[^']+'\)\}<\/div>`/;
  assert.match(ui, foot, 'both buttons come from btn() with the same default (non-solid) style inside .choice-pair');
  const css = readFileSync(new URL('../../app/styles/parts.css', import.meta.url), 'utf8');
  assert.match(css, /\.choice-pair \{[^}]*repeat\(2, minmax\(0, 1fr\)\)[^}]*align-items: stretch/);
  assert.match(css, /\.choice-pair > \.part[^{]*\{[^}]*margin: 0[^}]*min-height: 52px/);
  assert.match(css, /max-width: 359px\) \{ \.choice-pair \{ grid-template-columns: 1fr/);
});
