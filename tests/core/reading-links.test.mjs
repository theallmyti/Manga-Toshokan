// Tests for choosing the first link to open for a series. Run with: node --test "tests/**/*.test.mjs"
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { comixMirrors, readingLinks } from '../../app/core/reading-links.js';

const urls = (entry) => readingLinks(entry).map((x) => x.url);

test('a Comix link comes first, then MangaDex, then the series own link', () => {
  const entry = {
    url: 'https://example.org/series/a', site: 'example.org',
    sources: [
      { site: 'MangaDex', url: 'https://mangadex.org/title/abc' },
      { site: 'comix.to', url: 'https://comix.to/title/xyz' },
    ],
  };
  assert.deepEqual(urls(entry), [
    'https://comix.li/title/xyz', 'https://comix.st/title/xyz', 'https://comix.ws/title/xyz', 'https://comix.to/title/xyz',
    'https://mangadex.org/title/abc', 'https://example.org/series/a',
  ]);
});

test('without a Comix link MangaDex is tried first', () => {
  const entry = { url: 'https://example.org/s', sources: [{ site: 'MangaDex', url: 'https://mangadex.org/title/abc' }] };
  assert.equal(urls(entry)[0], 'https://mangadex.org/title/abc');
});

test('a series with neither keeps its own link and nothing is repeated', () => {
  const entry = { url: 'https://example.org/s', site: 'example.org', sources: [{ site: 'example.org', url: 'https://example.org/s' }] };
  assert.deepEqual(urls(entry), ['https://example.org/s']);
});

test('the series own link is used as Comix when it already is one, and bad links are ignored', () => {
  const entry = { url: 'https://www.comix.to/title/q', sources: [{ url: 'javascript:alert(1)' }, { url: '' }, null] };
  assert.deepEqual(urls(entry), ['https://comix.li/title/q', 'https://comix.st/title/q', 'https://comix.ws/title/q', 'https://www.comix.to/title/q']);
  assert.deepEqual(readingLinks({}), []);
});

test('comix.to is leaving: its links open on the official domains first, a live domain stays first', () => {
  assert.deepEqual(comixMirrors('https://comix.to/title/a?x=1#c'),
    ['https://comix.li/title/a?x=1#c', 'https://comix.st/title/a?x=1#c', 'https://comix.ws/title/a?x=1#c', 'https://comix.to/title/a?x=1#c']);
  assert.deepEqual(comixMirrors('https://comix.st/title/a'), ['https://comix.st/title/a', 'https://comix.li/title/a', 'https://comix.ws/title/a']);
  assert.deepEqual(comixMirrors('https://mangadex.org/title/a'), ['https://mangadex.org/title/a']);
});

test('Aqua Manga comes after Comix and before MangaDex, old aquareader links too', () => {
  const urls = readingLinks({
    url: 'https://other.example/s',
    sources: [
      { url: 'https://mangadex.org/title/1', site: 'MangaDex' },
      { url: 'https://aquareader.net/manga/x/', site: 'Aqua' },
      { url: 'https://comix.li/title/x', site: 'Comix' },
    ],
  }).map((l) => l.url);
  assert.deepEqual(urls, ['https://comix.li/title/x', 'https://comix.st/title/x', 'https://comix.ws/title/x', 'https://aquareader.net/manga/x/', 'https://mangadex.org/title/1', 'https://other.example/s']);
  const noComix = readingLinks({ url: 'https://mangadex.org/title/1', sources: [{ url: 'https://aquamanga.io/manga/x/' }] }).map((l) => l.url);
  assert.deepEqual(noComix, ['https://aquamanga.io/manga/x/', 'https://mangadex.org/title/1']);
  const lookalike = readingLinks({ url: 'https://mangadex.org/title/1', sources: [{ url: 'https://notaquamanga.io/x' }] }).map((l) => l.url);
  assert.deepEqual(lookalike, ['https://mangadex.org/title/1', 'https://notaquamanga.io/x']);
});
