// Autofill from a link: page and catalogues must agree, site logos are never covers, nothing uncertain looks certain.
import test from 'node:test';
import assert from 'node:assert/strict';
import { lookUp } from '../../app/data/lookup.js';
import { readPage, titleFromUrl, sameName, cleanTitle } from '../../app/core/pagemeta.js';

const md = (title, id = 'a'.repeat(8)) => JSON.stringify({ data: [{ id, attributes: { title: { en: title }, altTitles: [], tags: [{ attributes: { group: 'genre', name: { en: 'Action' } } }] }, relationships: [{ type: 'cover_art', attributes: { fileName: 'c.jpg' } }, { type: 'author', attributes: { name: 'An Author' } }] }] });
const page = (title, image) => `<html><head><meta property="og:site_name" content="Reader"><meta content="${title}" property="og:title"><meta property="og:image" content="${image}"></head></html>`;
const fake = (answers) => async (url) => {
  for (const [part, value] of Object.entries(answers)) if (url.includes(part)) return value;
  return '';
};

test('names: and, articles, punctuation and numbers', () => {
  assert.ok(sameName('Cook & Run', ['Cook and Run']));
  assert.ok(sameName('The Baker Hides Her Past', ['baker hides her past']));
  assert.ok(!sameName('Quiet Harbor', ['Quiet Harbor 2']));
  assert.ok(!sameName('', ['']));
  assert.equal(titleFromUrl('https://a.example/manga/keeper-of-embers/'), 'Keeper Of Embers');
  assert.equal(titleFromUrl('https://a.example/manga/keeper-of-embers/chapter-12/'), 'Keeper Of Embers');
  assert.equal(titleFromUrl('https://a.example/title/0123456789abcdef01234567'), '');
  assert.equal(cleanTitle('Read Keeper of Embers Manga Online Free - Reader', 'Reader'), 'Keeper of Embers');
});

test('a site logo is never taken as a cover', () => {
  const got = readPage(page('Keeper of Embers', 'https://a.example/images/topmanhua.png'), 'https://a.example/x');
  assert.equal(got.cover, '');
  assert.equal(readPage(page('X', 'http://a.example/c.jpg'), 'https://a.example/x').cover, '');
});

test('page and link agree: filled from the page, details from the catalogue', async () => {
  const out = await lookUp('https://a.example/manga/keeper-of-embers/', [{ name: 'My Reader', url: 'https://a.example' }], fake({ 'a.example': page('Keeper of Embers - Reader', 'https://a.example/up/koe.webp'), 'api.mangadex.org': md('Keeper of Embers') }));
  assert.equal(out.status, 'filled');
  assert.deepEqual(out.draft, { title: 'Keeper of Embers', author: 'An Author', genres: ['Action'], cover: 'https://a.example/up/koe.webp', site: 'My Reader' });
});

test('the site refuses: the name from the link, confirmed by a catalogue', async () => {
  const out = await lookUp('https://b.example/manga/keeper-of-embers/', [], fake({ 'api.mangadex.org': md('Keeper of Embers') }));
  assert.equal(out.status, 'filled');
  assert.match(out.draft.cover, /^https:\/\/uploads\.mangadex\.org\//);
  assert.equal(out.draft.site, 'b.example');
});

test('a catalogue result with another name is not used, and the answer is not certain', async () => {
  const out = await lookUp('https://b.example/manga/keeper-of-embers/', [], fake({ 'api.mangadex.org': md('Lord of Money') }));
  assert.equal(out.status, 'needs_matching');
  assert.equal(out.draft.cover, '');
});

test('an unrelated page (a block or home page) is ignored', async () => {
  const out = await lookUp('https://b.example/manga/keeper-of-embers/', [], fake({ 'b.example': page('Just a moment...', 'https://b.example/x.jpg') }));
  assert.equal(out.status, 'needs_matching');
  assert.equal(out.draft.cover, '');
  assert.equal(out.draft.title, 'Keeper Of Embers');
});

test('nothing to go on, and bad links', async () => {
  assert.equal((await lookUp('https://b.example/', [], fake({}))).status, 'missing');
  for (const bad of ['javascript:1', 'file:///x', 'https://a:b@c.example/x', 'nope']) assert.equal((await lookUp(bad, [], fake({}))).status, 'invalid_url');
});

test('a MangaDex link uses the name in the link, else the English other name', async () => {
  const id = '32d76d19-8a05-4db0-9fc2-e0b0648fe9d0';
  const record = JSON.stringify({ data: { id, attributes: { title: { en: 'Hitori Dake Climb' }, altTitles: [{ en: 'I Climb the Tower Alone' }, { en: 'Lone Climber' }], tags: [] }, relationships: [] } });
  const get = fake({ [id]: record });
  assert.equal((await lookUp(`https://mangadex.org/title/${id}/lone-climber`, [], get)).draft.title, 'Lone Climber');
  assert.equal((await lookUp(`https://mangadex.org/title/${id}`, [], get)).draft.title, 'I Climb the Tower Alone');
});
