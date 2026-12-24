// Checks the shared CSS timings and the reduced-motion overrides for menus, search and progress.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

/** Reads a stylesheet without comments, independent of the test runner's working directory. */
function css(name) {
  return readFileSync(new URL(`../../app/styles/${name}.css`, import.meta.url), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
}

test('changed transitions use shared motion timings and retain the legacy aliases', () => {
  const tokens = css('tokens');
  assert.match(tokens, /--ease-out:\s*cubic-bezier\(\.23, 1, \.32, 1\);/);
  assert.match(tokens, /--ease:\s*var\(--ease-out\);/);
  assert.match(tokens, /--dur-fast:\s*150ms;/);
  assert.match(tokens, /--dur-normal:\s*220ms;/);
  assert.match(tokens, /--dur-slow:\s*320ms;/);
  assert.match(css('login'), /--motion:\s*var\(--dur-fast\) var\(--ease-out\);/);
  assert.match(css('screens'), /\.copy-ring \.fill\s*\{[^}]*transition: stroke-dashoffset var\(--dur-slow\) var\(--ease-out\);/);

  for (const name of ['parts', 'screens', 'profile', 'login']) {
    assert.doesNotMatch(css(name), /\btransition:[^;}]*\s(?:ease|ease-out)(?=\s|,|;|})/, name);
  }
});

test('reduced motion leaves only opacity transitions on the menu, pull stamp, copy ring and search', () => {
  const reduced = css('base').split('@media (prefers-reduced-motion: reduce) {')[1];
  assert.ok(reduced);
  const fade = reduced.match(/([^{}]+)\{\s*transform: none !important;\s*transition: opacity var\(--dur-fast\) var\(--ease-out\) !important;\s*\}/);
  assert.ok(fade);
  const selectors = fade[1].split(',').map((selector) => selector.trim());
  for (const selector of ['#menu', '#pull', '.copy-ring .fill', '#search']) assert.ok(selectors.includes(selector), selector);
  assert.match(reduced, /#pull\.busy svg\s*\{\s*animation: none !important;/);
});

test('the card status row centres its two sides so "Up to date" and the chapter sit on one line', async () => {
  const { readFileSync } = await import('node:fs');
  const css = readFileSync(new URL('../../app/styles/parts.css', import.meta.url), 'utf8');
  const rule = css.match(/^\.news \{[^}]*\}/m)?.[0] ?? '';
  assert.match(rule, /align-items: center/);
  assert.doesNotMatch(rule, /align-items: baseline/);
});
