// Tests the "What I use most" summaries, heat grid markup and empty states without a DOM.
import test from 'node:test';
import assert from 'node:assert/strict';
import { ACT_LABELS, busiest, heatGrid, topActions, topScreens } from '../../app/core/usage-summary.js';
import { profileUsageHTML, usageSettingsHTML } from '../../app/screens/profile-usage.js';
import { usage } from '../../app/data/usage.js';

/** Builds counters with a few chosen grid cells. */
function sample(extra = {}) {
  const grid = Array.from({ length: 7 }, () => Array(24).fill(0));
  grid[6][17] = 30; // Saturday 17:00, evening block
  grid[1][9] = 10; // Monday morning
  return { v: 1, since: 1, screens: { library: 30, appearance: 5, privacy: 5, account: 4, trash: 1, firstrun: 9, foryou: 2 },
    acts: { 'library:plus': 20, 'library:set': 5, 'library:goto': 50, 'settings:edit': 3, 'library:mystery': 40 }, grid, ...extra };
}

test('top screens merge Settings screens, skip unmapped ones and give percents', () => {
  const rows = topScreens(sample());
  assert.deepEqual(rows.map((r) => r.label), ['Library', 'Settings', 'Profile', 'For You', 'Trash']);
  assert.equal(rows[1].count, 10);
  assert.equal(rows[0].percent, Math.round(30 / 56 * 100));
});

test('top actions use plain labels and hide unmapped actions', () => {
  const rows = topActions(sample());
  assert.deepEqual(rows.map((r) => r.label), ['+1 a chapter', 'Set chapter', 'Edit series']);
  assert.ok(!JSON.stringify(rows).includes('goto'));
  assert.ok(!('goto' in ACT_LABELS));
});

test('heat grid is Monday first, opacity 8 to 85 percent, with spoken labels', () => {
  const rows = heatGrid(sample());
  assert.equal(rows.length, 7);
  assert.equal(rows[0].day, 1);
  assert.equal(rows[6].day, 0);
  const sat = rows[5].cells[4];
  assert.equal(sat.strength, 0.85);
  assert.equal(sat.label, 'Saturday evening, 75% of taps');
  assert.equal(rows[3].cells[0].strength, 0.08);
  const all = rows.flatMap((r) => r.cells).map((c) => c.strength);
  assert.ok(Math.min(...all) >= 0.08 && Math.max(...all) <= 0.85);
});

test('caption names the busiest day and block', () => {
  assert.equal(busiest(sample()), 'Most active: Sat evening');
});

test('markup is monochrome, labelled, and has no hue', () => {
  const html = profileUsageHTML(sample());
  assert.match(html, /Saturday evening, 75% of taps/);
  assert.match(html, /Most active: Sat evening/);
  assert.equal((html.match(/class="usage-cell"/g) || []).length, 42);
  assert.doesNotMatch(html, /(#[0-9a-f]{3,6}|rgb|hsl)/i);
});

test('under 20 taps shows the empty state', () => {
  usage.setEnabled(true);
  const grid = Array.from({ length: 7 }, () => Array(24).fill(0));
  grid[0][0] = 19;
  assert.match(profileUsageHTML({ v: 1, since: 1, screens: { library: 19 }, acts: {}, grid }), /Use the app for a while and this fills in/);
});

test('settings block has the switch, plain hint and Clear row', () => {
  const html = usageSettingsHTML();
  assert.match(html, /role="switch" aria-checked="true"/);
  assert.match(html, /Track what I use on this device/);
  assert.match(html, /Counts taps on this phone only\. Nothing is sent anywhere\./);
  assert.match(html, /data-act="usageClear"/);
});
