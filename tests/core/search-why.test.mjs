// Tests for searching by author and genre, the reason a result matched, and the chips under the search field.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { search, searchChips } from '../../app/core/search.js';

const lib = [
  { id: 'a', title: 'Lantern Road', author: 'Mei Corvane', genres: ['Manhwa', 'Fantasy', 'Romance'] },
  { id: 'b', title: 'Harbor Quiet', author: 'Tomas Wren', genres: ['Manga', 'Fantasy'] },
  { id: 'c', title: 'Salt Garden', author: '', genres: ['Manhwa', 'Romance'] },
  { id: 'd', title: 'Gone Away', genres: ['Manhwa', 'Horror'], trashedAt: 5 },
  { id: 'p', title: 'Hidden Tide', author: 'Mei Corvane', genres: ['Manhwa', 'Horror'], private: true },
];

test('a title match has no reason; an author match says "by"', () => {
  assert.deepEqual(search(lib, 'lantern'), [{ id: 'a', blurred: false }]);
  assert.deepEqual(search(lib, 'corvane'), [{ id: 'a', blurred: false, why: 'by Mei Corvane' }]);
});

test('a genre match says the genre', () => {
  const r = search(lib, 'fantasy');
  assert.deepEqual(r.map((x) => x.id), ['b', 'a']);
  assert.ok(r.every((x) => x.why === 'Fantasy'));
});

test('a private series is never found by author or genre', () => {
  assert.deepEqual(search(lib, 'horror'), []);
  assert.deepEqual(search(lib, 'corvane').map((x) => x.id), ['a']);
});

test('a chip limits results to that genre, with or without text', () => {
  assert.deepEqual(search(lib, '', { chip: 'Romance' }).map((x) => x.id), ['a', 'c']);
  assert.deepEqual(search(lib, 'salt', { chip: 'romance' }).map((x) => x.id), ['c']);
  assert.deepEqual(search(lib, 'harbor', { chip: 'Romance' }), []);
  assert.deepEqual(search(lib, ''), []);
});

test('chips list kinds first, then the most common genres, at most 8, without Trash or private series', () => {
  assert.deepEqual(searchChips(lib), ['Manhwa', 'Manga', 'Fantasy', 'Romance']);
  const many = [{ id: 'x', genres: ['Manga', ...'ABCDEFGHIJ'.split('').map((l) => `G${l}`)] }];
  assert.equal(searchChips(many).length, 8);
  assert.equal(searchChips(many)[0], 'Manga');
  assert.deepEqual(searchChips([]), []);
});
