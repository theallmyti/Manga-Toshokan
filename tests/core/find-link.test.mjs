// Tests for the open order with search pages, search addresses, series page recognition and the save decision.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { aquaSearchUrl, comixSearchUrls, isSearchPage, linkToSave, openOrder, seriesPageOf, MAX_SEARCH_TITLE } from '../../app/core/find-link.js';

const plain = { title: 'Sample Series', aliases: ['Other Name'], url: 'https://example.org/s', site: 'example.org', sources: [{ site: 'MangaDex', url: 'https://mangadex.org/title/abc' }] };

test('with no Comix link, the Comix search opens first, then Aqua search, then MangaDex, then the rest', () => {
  assert.deepEqual(openOrder(plain), [
    'https://comix.li/browse?keyword=Sample%20Series', 'https://comix.st/browse?keyword=Sample%20Series', 'https://comix.ws/browse?keyword=Sample%20Series',
    'https://aquamanga.io/?s=Sample%20Series&post_type=wp-manga',
    'https://mangadex.org/title/abc', 'https://example.org/s',
  ]);
});

test('a saved Comix link is used with no search for Comix; a saved Aqua link replaces the Aqua search', () => {
  const entry = { ...plain, sources: [...plain.sources, { site: 'Comix', url: 'https://comix.to/title/x1-a' }, { site: 'Aqua', url: 'https://aquamanga.io/manga/a/' }] };
  const order = openOrder(entry);
  assert.deepEqual(order.slice(0, 5), ['https://comix.li/title/x1-a', 'https://comix.st/title/x1-a', 'https://comix.ws/title/x1-a', 'https://comix.to/title/x1-a', 'https://aquamanga.io/manga/a/']);
  assert.ok(!order.some((u) => u.includes('keyword=') || u.includes('?s=')));
  const aquaOnly = openOrder({ ...plain, sources: [{ site: 'Aqua', url: 'https://aquamanga.io/manga/a/' }] });
  assert.equal(aquaOnly[3], 'https://aquamanga.io/manga/a/');
  assert.ok(aquaOnly[0].includes('keyword='));
});

test('private series and series with no title never get search pages', () => {
  assert.deepEqual(openOrder({ ...plain, private: true }), ['https://mangadex.org/title/abc', 'https://example.org/s']);
  assert.deepEqual(openOrder({ ...plain, title: '  ' }), ['https://mangadex.org/title/abc', 'https://example.org/s']);
});

test('search addresses are encoded and long titles are cut at 120 characters', () => {
  assert.equal(comixSearchUrls('A & B? #1')[0], 'https://comix.li/browse?keyword=A%20%26%20B%3F%20%231');
  assert.equal(aquaSearchUrl('A & B'), 'https://aquamanga.io/?s=A%20%26%20B&post_type=wp-manga');
  const long = 'x'.repeat(300);
  assert.equal(decodeURIComponent(comixSearchUrls(long)[0].split('keyword=')[1]).length, MAX_SEARCH_TITLE);
  assert.deepEqual(comixSearchUrls(''), []);
  assert.equal(aquaSearchUrl(null), '');
});

test('search pages are recognised so they are never remembered', () => {
  assert.equal(isSearchPage('https://comix.li/browse?keyword=a'), true);
  assert.equal(isSearchPage('https://aquamanga.io/?s=a&post_type=wp-manga'), true);
  assert.equal(isSearchPage('https://comix.li/title/x1-a'), false);
  assert.equal(isSearchPage('nonsense'), false);
});

test('Comix and Aqua series and chapter pages give the series page', () => {
  assert.deepEqual(seriesPageOf('https://comix.li/title/1rxkn-some-name'), { site: 'Comix', url: 'https://comix.li/title/1rxkn-some-name' });
  assert.deepEqual(seriesPageOf('https://comix.st/title/1rxkn-some-name/5654264-chapter-1?x=1'), { site: 'Comix', url: 'https://comix.st/title/1rxkn-some-name' });
  assert.deepEqual(seriesPageOf('https://aquamanga.io/manga/some-name/'), { site: 'Aqua Manga', url: 'https://aquamanga.io/manga/some-name/' });
  assert.deepEqual(seriesPageOf('https://aquamanga.io/manga/some-name/chapter-12/'), { site: 'Aqua Manga', url: 'https://aquamanga.io/manga/some-name/' });
  for (const bad of ['https://comix.li/browse?keyword=a', 'https://comix.li/title/', 'https://comix.li/title/a/b/c', 'https://aquamanga.io/manga/', 'https://aquamanga.io/manga/feed/',
    'https://aquamanga.io/manga/x/other/', 'https://notcomix.li/title/a', 'http://comix.li/title/a', 'https://mangadex.org/title/abc', 'junk']) {
    assert.equal(seriesPageOf(bad), null, bad);
  }
});

test('the save decision: matching name saves, other series and existing links do not', () => {
  const page = (url, title) => ({ url, title });
  assert.deepEqual(linkToSave(plain, page('https://comix.li/title/1-sample-series', 'Sample Series')), { site: 'Comix', url: 'https://comix.li/title/1-sample-series' });
  assert.deepEqual(linkToSave(plain, page('https://comix.li/title/1-x/22-chapter-3', 'Other Name Chapter 3')), { site: 'Comix', url: 'https://comix.li/title/1-x' });
  assert.deepEqual(linkToSave(plain, page('https://aquamanga.io/manga/sample-series/', 'Sample Series Manhwa – Read Online Free in English | Aqua Manga')), { site: 'Aqua Manga', url: 'https://aquamanga.io/manga/sample-series/' });
  assert.equal(linkToSave(plain, page('https://comix.li/title/2-another', 'Another Thing')), null);
  assert.equal(linkToSave(plain, page('https://comix.li/browse?keyword=a', 'Sample Series')), null);
  assert.equal(linkToSave(plain, page('https://comix.li/title/1-sample-series', '')), null);
  assert.equal(linkToSave({ ...plain, private: true }, page('https://comix.li/title/1-sample-series', 'Sample Series')), null);
  const has = { ...plain, sources: [{ site: 'Comix', url: 'https://comix.to/title/9-sample-series' }] };
  assert.equal(linkToSave(has, page('https://comix.li/title/1-sample-series', 'Sample Series')), null);
  assert.notEqual(linkToSave(has, page('https://aquamanga.io/manga/sample-series/', 'Sample Series')), null);
});
