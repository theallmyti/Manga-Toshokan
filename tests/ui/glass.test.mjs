// glass.test.mjs: the dock lens only turns on where the web view can draw it, and builds a sound filter.
import test from 'node:test';
import assert from 'node:assert/strict';
import { lensWanted, bendStops, lensFilter, LENS } from '../../app/ui/glass.js';

const CHROME = 'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 Chrome/131.0.0.0 Mobile Safari/537.36';

test('lens turns on for Chromium that supports reference filters', () => {
  assert.equal(lensWanted(CHROME, () => true), true);
});
test('lens stays off for old Chromium, other engines and missing support', () => {
  assert.equal(lensWanted(CHROME.replace('131', '90'), () => true), false);
  assert.equal(lensWanted('Mozilla/5.0 (iPhone) AppleWebKit/605 Version/17 Safari/604', () => true), false);
  assert.equal(lensWanted(CHROME, () => false), false);
  assert.equal(lensWanted('', () => true), false);
});
test('bend is neutral in the middle and strongest at each edge, in opposite directions', () => {
  const s = bendStops(0.1);
  assert.equal(s[0][1], 128 + LENS.strength);
  assert.equal(s[6][1], 128);
  assert.equal(s[7][1], 128);
  assert.equal(s.at(-1)[1], 128 - LENS.strength);
  assert.ok(s.every(([o, v]) => o >= 0 && o <= 1 && v >= 0 && v <= 255));
});
test('the filter is in pixel space, joins both channels and displaces by them', () => {
  const f = lensFilter('lens-0', 300, 64);
  assert.match(f, /id="lens-0"/);
  assert.match(f, /filterUnits="userSpaceOnUse"[^>]*width="300" height="64"/);
  assert.equal((f.match(/<feImage /g) || []).length, 2);
  assert.match(f, /xChannelSelector="R" yChannelSelector="G"/);
  assert.doesNotMatch(f, /<script|javascript:/i);
});
