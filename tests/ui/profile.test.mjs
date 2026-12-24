// Tests Profile summaries, local settings, identity privacy, and scroll behavior without network or a device.

import test from 'node:test';
import assert from 'node:assert/strict';
import { changeFavourite, favouriteEntries, monogram, profileGenres, profileShareText } from '../../app/core/profile.js';
import { openProfileSettings } from '../../app/data/profile-settings.js';
import { accountHTML } from '../../app/screens/account.js';
import { profileGenresHTML, profileStatsHTML } from '../../app/screens/profile-library.js';
import { profileCollapse } from '../../app/ui/profile-motion.js';
import { setStore, ui } from '../../app/ui/router.js';

test('Profile totals reuse chapter and completion metrics for 300 visible entries', () => {
  const entries = Array.from({ length: 300 }, (_, index) => ({
    id: String(index), chapter: 12.5, status: index % 2 ? 'completed' : 'reading',
  }));
  const markup = profileStatsHTML(entries);
  assert.match(markup, /aria-label="Series, 300"/);
  assert.ok(markup.includes(`aria-label="Chapters read, ${(3750).toLocaleString()}"`));
  assert.match(markup, /aria-label="Completed, 150"/);
});

test('Profile genres normalize legacy strings and arrays, deduplicate and sort ties', () => {
  const entries = [
    { id: '1', genres: [' Fantasy', 'fantasy ', 'Drama', ''] },
    { id: '2', genres: 'Mystery, FANTASY, mystery' },
    { id: '3', genres: null },
  ];
  assert.deepEqual(profileGenres(entries).map(({ key, entries: group }) => [key, group.map(({ id }) => id)]),
    [['fantasy', ['1', '2']], ['drama', ['1']], ['mystery', ['2']]]);
  assert.ok(profileGenresHTML(entries).includes(`--share:${2 / 3 * 100}%`));
  assert.match(profileGenresHTML(entries), /of 3 series/);
});

test('Favourite positions and bio persist per account, with duplicate and stale ID handling', async () => {
  const records = new Map();
  let fail = false;
  const storage = {
    async get(key) { return records.get(key) ?? null; },
    async set(key, text) { if (fail) throw new Error('Write failed'); records.set(key, text); },
  };
  const profile = await openProfileSettings(storage, 'a');
  await Promise.all([
    profile.update(() => ({ bio: ' A bio ' })),
    profile.update(({ favourites }) => ({ favourites: changeFavourite(favourites, 2, 'visible') })),
  ]);
  assert.equal(changeFavourite(profile.get().favourites, 0, 'visible'), null);
  await profile.update(({ favourites }) => ({ favourites: changeFavourite(favourites, 0, 'missing') }));
  fail = true;
  await assert.rejects(profile.update(() => ({ bio: 'Uncommitted' })), /Write failed/);
  fail = false;
  const restored = await openProfileSettings(storage, 'a');
  assert.deepEqual(restored.get(), { bio: 'A bio', favourites: ['missing', null, 'visible', null] });
  const entry = { id: 'visible' };
  assert.deepEqual(favouriteEntries(restored.get().favourites, [entry]), [null, null, entry, null]);
  await restored.update(({ favourites }) => ({ favourites: changeFavourite(favourites, 2, null) }));
  assert.deepEqual(restored.get().favourites, ['missing', null, null, null]);
  assert.deepEqual((await openProfileSettings(storage, 'b')).get(), { bio: '', favourites: [null, null, null, null] });
});

test('Profile share payload contains only display name and handle and omits email placeholders', () => {
  const identity = {
    name: '  Reader  ', username: 'reader', accountEmail: 'reader@example.test',
    bio: 'Device bio', photo: 'photo', entries: ['visible'], privateEntries: ['private'],
  };
  assert.equal(profileShareText(identity), 'Reader\n@reader');
  const email = identity.accountEmail;
  assert.equal(profileShareText({ name: email.toUpperCase(), username: email, accountEmail: email }), '');
});

test('Profile avatar handoff starts at 16, ends at 132, and uses reduced-motion hysteresis', () => {
  assert.deepEqual(profileCollapse(16), { progress: 0, compact: false, flying: false, name: 0, title: 1 });
  assert.equal(profileCollapse(74).progress, 0.5);
  assert.equal(profileCollapse(74).flying, true);
  assert.equal(profileCollapse(97).name, 0);
  assert.equal(profileCollapse(115).name > 0, true);
  assert.deepEqual(profileCollapse(132), { progress: 1, compact: true, flying: false, name: 1, title: 0 });
  assert.equal(profileCollapse(99, { reduced: true }).compact, false);
  assert.equal(profileCollapse(100, { reduced: true }).compact, true);
  assert.equal(profileCollapse(84, { reduced: true, compact: true }).compact, true);
  assert.equal(profileCollapse(83, { reduced: true, compact: true }).compact, false);
});

test('Empty Profile offers Add a series, four open positions and a photo monogram', () => {
  setStore(null);
  Object.assign(ui, { name: ' Reader ', username: 'reader', accountEmail: '', photo: '' });
  const markup = accountHTML();
  assert.match(markup, /data-act="add"[^>]*>Add a series/);
  assert.doesNotMatch(markup, /data-act="profileStats"/);
  assert.match(markup, /Genres appear as you add series with tags/);
  assert.equal((markup.match(/data-act="pickProfileFavourite"/g) || []).length, 4);
  assert.match(markup, /class="avatar letter profile-large" aria-hidden="true">R/);
  assert.match(markup, /#i-camera/);
  assert.doesNotMatch(markup, /Member since|streak/i);
  assert.equal(monogram('   '), '?');
  assert.equal(monogram('🌙 Reader'), '🌙');
});

test('short Profile sheets have no Make larger button; only the long lists can expand', async () => {
  const { readFileSync } = await import('node:fs');
  const read = (path) => readFileSync(new URL(`../../${path}`, import.meta.url), 'utf8');
  const wrapper = read('app/ui/profile-panel.js');
  assert.doesNotMatch(wrapper, /Make larger/);
  assert.doesNotMatch(wrapper, /expand:/);
  const lists = read('app/screens/profile-library.js');
  assert.match(lists, /key: 'profileBreakdown', expand: 'Show more'/);
  assert.match(lists, /key: 'profilePicker', expand: 'Show more'/);
  for (const key of ['profileEdit', 'profilePhoto', 'profileFavourites', 'profileSeries', 'photo']) {
    const source = read('app/screens/account.js') + lists;
    const at = source.indexOf(`key: '${key}'`);
    assert.ok(at >= 0, key);
    assert.doesNotMatch(source.slice(at, at + 80), /expand:/, key);
  }
});
