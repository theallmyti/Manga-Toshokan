// Tests the "Why no alerts?" wording: each state names the likely cause in plain words.
import test from 'node:test';
import assert from 'node:assert/strict';
import { DONTKILL_URL, ago, describeAlerts } from '../../app/core/alerts-help.js';

const HOUR = 3_600_000;
const NOW = 1_800_000_000_000;

test('ago reads as plain words and never goes negative', () => {
  assert.equal(ago(NOW, NOW), 'just now');
  assert.equal(ago(NOW + HOUR, NOW), 'just now');
  assert.equal(ago(NOW - 5 * 60_000, NOW), '5 minutes ago');
  assert.equal(ago(NOW - HOUR, NOW), '1 hour ago');
  assert.equal(ago(NOW - 5 * HOUR, NOW), '5 hours ago');
  assert.equal(ago(NOW - 72 * HOUR, NOW), '3 days ago');
});

test('describeAlerts points at permission first, then battery saving, then a stale check', () => {
  const off = describeAlerts({ permission: 'denied', battery: 'on', lastCheck: NOW - HOUR, now: NOW });
  assert.match(off.hint, /Allow phone notifications/);
  assert.equal(off.rows[0].ok, false);
  const battery = describeAlerts({ permission: 'granted', battery: 'on', lastCheck: NOW - 30 * HOUR, now: NOW });
  assert.match(battery.hint, /Battery saving/);
  assert.match(battery.rows[2].text, /longer than expected/);
  assert.equal(battery.rows[2].ok, false);
  const stale = describeAlerts({ permission: 'granted', battery: 'off', lastCheck: null, now: NOW });
  assert.equal(stale.rows[2].text, 'No check has run yet');
  assert.match(stale.hint, /has not run/);
  const fine = describeAlerts({ permission: 'granted', battery: 'off', lastCheck: NOW - 2 * HOUR, now: NOW });
  assert.match(fine.hint, /Nothing looks wrong/);
  assert.deepEqual(fine.rows.map((r) => r.ok), [true, true, true]);
});

test('describeAlerts says unknown for the browser and offers no settings page without notifications', () => {
  const web = describeAlerts({ permission: 'unsupported', now: NOW });
  assert.equal(web.canOpenSettings, false);
  assert.equal(web.rows[1].text, 'Unknown');
  assert.equal(web.rows[1].ok, null);
  assert.equal(describeAlerts({ permission: 'granted', now: NOW }).canOpenSettings, true);
  assert.equal(describeAlerts({ now: NOW }).rows.length, 3);
  assert.equal(DONTKILL_URL, 'https://dontkillmyapp.com/');
});
