// Tests for finding a series that is already in the library or Trash before it is added again.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { findDuplicate, linkKey } from '../../app/core/duplicates.js';

const MD = '0a1b2c3d-0000-4000-8000-0123456789ab';
const entries = [
  { id: 'a', title: 'Lantern Road', aliases: ['Road of Lanterns'], url: 'https://reader.example/series/lantern-road/' },
  { id: 'b', title: 'Harbor Quiet', url: 'https://other.example/h', sources: [{ site: 'MangaDex', url: `https://mangadex.org/title/${MD}` }] },
];
const trash = [{ id: 't', title: 'Salt Garden', url: 'https://reader.example/series/salt', trashedAt: 1 }];

test('linkKey ignores scheme, www, query, fragment, case and trailing slash', () => {
  assert.equal(linkKey('HTTPS://www.Site.example/a/b/?x=1#top'), 'site.example/a/b');
  assert.equal(linkKey('not a link'), '');
});

test('the same link is found', () => {
  const r = findDuplicate({ entries, trash }, { title: 'Something Else', url: 'http://www.reader.example/series/lantern-road' });
  assert.equal(r.entry.id, 'a');
  assert.equal(r.why, 'link');
  assert.equal(r.inTrash, false);
});

test('the same MangaDex id on another path is found', () => {
  const r = findDuplicate({ entries, trash }, { title: 'New', url: `https://www.mangadex.org/title/${MD.toUpperCase()}/some-slug` });
  assert.equal(r.entry.id, 'b');
  assert.equal(r.why, 'mangadex');
});

test('the same name on any alias is found, even with "The" and "&" differences', () => {
  assert.equal(findDuplicate({ entries, trash }, { title: 'road of lanterns', url: 'https://x.example/1' }).why, 'name');
  assert.equal(findDuplicate({ entries, trash }, { title: 'The Harbor Quiet', url: 'https://x.example/2' }).entry.id, 'b');
  assert.equal(findDuplicate({ entries, trash }, { title: 'New Name', aliases: ['Lantern Road'] }).entry.id, 'a');
});

test('a series in Trash counts and says so; the library wins when both match', () => {
  const r = findDuplicate({ entries, trash }, { title: 'Salt Garden', url: 'https://x.example/s' });
  assert.equal(r.inTrash, true);
  assert.equal(r.entry.id, 't');
  const both = findDuplicate({ entries, trash: [{ id: 'z', title: 'Lantern Road' }] }, { title: 'Lantern Road' });
  assert.equal(both.inTrash, false);
});

test('different series, empty titles and empty input find nothing', () => {
  assert.equal(findDuplicate({ entries, trash }, { title: 'Brand New', url: 'https://x.example/new' }), null);
  assert.equal(findDuplicate({ entries, trash }, { title: '', url: '' }), null);
  assert.equal(findDuplicate({}, { title: 'A' }), null);
  assert.equal(findDuplicate({ entries, trash }, null), null);
});

test('an entry never matches itself by id', () => {
  assert.equal(findDuplicate({ entries, trash }, { id: 'a', title: 'Lantern Road' }), null);
});
