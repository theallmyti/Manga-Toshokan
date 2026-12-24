// New series: genres come from linked records; owned, private, one-shot and coverless series are not suggested.
import test from 'node:test';
import assert from 'node:assert/strict';
import { libraryGenres, newSeries, mangadexId } from '../../app/data/discover.js';

const ID = (n) => `${String(n).repeat(8)}-1111-1111-1111-111111111111`;
const tag = (name, group = 'genre') => ({ attributes: { group, name: { en: name } } });
const rec = (n, title, { tags = [tag('Action')], cover = true, alt = [] } = {}) => ({
  id: ID(n),
  attributes: { title: { en: title }, altTitles: alt.map((en) => ({ en })), tags, createdAt: '2026-11-20T00:00:00+00:00' },
  relationships: cover ? [{ type: 'cover_art', attributes: { fileName: 'c.jpg' } }] : [],
});
const entry = (id, title, url, extra = {}) => ({ id, title, url, aliases: [], private: false, trashedAt: null, ...extra });

test('genres are learnt only from public MangaDex links', async () => {
  const asked = [];
  const get = async (u) => { asked.push(u); return JSON.stringify({ data: [rec(1, 'One', { tags: [tag('Action'), tag('Magic', 'theme'), tag('Long Strip', 'format')] })] }); };
  const out = await libraryGenres([entry('a', 'One', `https://mangadex.org/title/${ID(1)}/one`), entry('b', 'Two', `https://mangadex.org/title/${ID(2)}`, { private: true }), entry('c', 'Three', 'https://a.example/x')], get);
  assert.deepEqual(out, { a: ['Action', 'Magic'] });
  assert.ok(!asked[0].includes(ID(2)));
  assert.equal(mangadexId('https://evil.example/title/' + ID(1)), '');
});

test('suggestions leave out what the library has, one-shots and series without a cover', async () => {
  const get = async () => JSON.stringify({ data: [
    rec(1, 'Owned By Link'), rec(2, 'Owned & Named'), rec(3, 'A Short', { tags: [tag('Oneshot', 'format')] }),
    rec(4, 'No Cover', { cover: false }), rec(5, 'Kept Series'), rec(6, 'Other Name', { alt: ['The Owned and Named'] }),
  ] });
  const out = await newSeries([entry('a', 'x', `https://mangadex.org/title/${ID(1)}`), entry('b', 'Owned and Named', 'https://a.example')], get, Date.parse('2026-12-01'));
  assert.deepEqual(out.map((s) => s.title), ['Kept Series']);
  assert.equal(out[0].site, 'MangaDex');
  assert.match(out[0].cover, /^https:\/\/uploads\.mangadex\.org\//);
  assert.deepEqual(await newSeries([], async () => '', 0), []);
});

test('manhwa and manhua are asked for on their own and take turns with manga', async () => {
  const asked = [];
  const lang = (u) => (u.match(/originalLanguage\[\]=([a-z-]+)/) || [])[1];
  const get = async (u) => {
    asked.push(u);
    const l = lang(u), base = { ja: 10, ko: 20, zh: 30 }[l];
    return JSON.stringify({ data: [1, 2].map((i) => ({ ...rec(base + i, `${l} series ${i}`), attributes: { ...rec(base + i, `${l} series ${i}`).attributes, originalLanguage: l } })) });
  };
  const out = await newSeries([], get, Date.parse('2026-12-01'));
  assert.deepEqual(new Set(asked.map(lang)), new Set(['ko', 'ja', 'zh']));
  assert.ok(asked.some((u) => u.includes('originalLanguage[]=zh-hk')));
  assert.deepEqual(out.slice(0, 3).map((s) => s.genres[0]), ['Manhwa', 'Manga', 'Manhua']);
  const lib = await libraryGenres([entry('a', 'One', `https://mangadex.org/title/${ID(1)}`)], async () => JSON.stringify({ data: [{ ...rec(1, 'One'), attributes: { ...rec(1, 'One').attributes, originalLanguage: 'ko' } }] }));
  assert.deepEqual(lib, { a: ['Manhwa', 'Action'] });
});
