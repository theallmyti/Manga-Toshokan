// Tests for chapter guessing, the "only when higher" rule and the 200-entry last-page memory.
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  HREF_RE, MAX_LAST_PAGES, TEXT_RE, guessChapter, nextChapter, parseLastPages, readerSeries, rememberPage, suggestChapter,
} from '../../app/core/reader-tracking.js';
import { BROWSER_EXTRACT_SOURCE } from '../../app/core/browser-chapters.js';

test('the guessing patterns are the same as the chapter extractor patterns', () => {
  assert.ok(BROWSER_EXTRACT_SOURCE.includes(String(TEXT_RE)));
  assert.ok(BROWSER_EXTRACT_SOURCE.includes(String(HREF_RE)));
});

test('a chapter is read from the address first, then from the title', () => {
  assert.equal(guessChapter('https://reader.example/series-a/chapter-142', ''), 142);
  assert.equal(guessChapter('https://reader.example/series-a/ch-12.5/', 'x'), 12.5);
  assert.equal(guessChapter('https://reader.example/read?chapter=7', ''), 7);
  assert.equal(guessChapter('https://reader.example/read/abc', 'Series A - Chapter 33 | Reader'), 33);
  assert.equal(guessChapter('https://reader.example/series-a', 'Series A'), null);
  assert.equal(guessChapter('https://reader.example/chapter/3f2a9c1e-0000', ''), null);
  assert.equal(guessChapter('not a link', ''), null);
  assert.equal(guessChapter('javascript:alert(1)', 'Series A'), null);
});

test('a suggestion appears only for a chapter above the saved one', () => {
  assert.equal(suggestChapter(142, 141), 142);
  assert.equal(suggestChapter(142, 142), null);
  assert.equal(suggestChapter(141, 142), null);
  assert.equal(suggestChapter(null, 5), null);
  assert.equal(suggestChapter(3, undefined), 3);
});

test('the sheet payload carries text and numbers only, and nothing for a private series', () => {
  const labels = { reading: 'Reading' };
  const entry = { id: 'a', title: ' Series  A ', chapter: 10.5, status: 'reading', cover: 'https://img.example/c.jpg', url: 'https://x.example/', private: false };
  assert.deepEqual(readerSeries(entry, labels, 11), { title: 'Series A', status: 'Reading', chapter: 10.5, detected: 11, cover: 'https://img.example/c.jpg' });
  assert.equal(readerSeries(entry, labels, null).detected, 0);
  assert.equal(readerSeries(entry, labels, -3).detected, 0);
  assert.equal(readerSeries({ ...entry, cover: 'http://img.example/c.jpg' }, labels).cover, '');
  assert.equal(readerSeries({ ...entry, private: true }, labels, 11), null);
  assert.equal(readerSeries(null, labels), null);
  assert.equal(readerSeries({ ...entry, title: 'x'.repeat(500) }, labels).title.length, 200);
});

test('the +1 button marks the saved chapter plus one', () => {
  assert.equal(nextChapter(10), 11);
  assert.equal(nextChapter(10.5), 11.5);
  assert.equal(nextChapter(undefined), 1);
});

test('the last-page memory keeps 200 entries, newest last, and survives a reload', () => {
  let map = {};
  for (let i = 0; i < MAX_LAST_PAGES + 25; i += 1) map = rememberPage(map, `id${i}`, `https://reader.example/s/${i}`);
  assert.equal(Object.keys(map).length, MAX_LAST_PAGES);
  assert.equal(map.id0, undefined);
  assert.equal(map.id24, undefined);
  assert.equal(map.id25, 'https://reader.example/s/25');
  map = rememberPage(map, 'id25', 'https://reader.example/s/new');
  assert.equal(Object.keys(map).at(-1), 'id25');
  const reloaded = parseLastPages(JSON.stringify(map));
  assert.deepEqual(reloaded, map);
});

test('the memory refuses unsafe addresses and broken saved text', () => {
  assert.deepEqual(rememberPage({}, 'a', 'javascript:alert(1)'), {});
  assert.deepEqual(rememberPage({}, '', 'https://reader.example/'), {});
  assert.deepEqual(parseLastPages('{broken'), {});
  assert.deepEqual(parseLastPages('[1,2]'), {});
  assert.deepEqual(parseLastPages(JSON.stringify({ a: 'https://reader.example/a', b: 'file:///x', c: 5 })), { a: 'https://reader.example/a' });
});
