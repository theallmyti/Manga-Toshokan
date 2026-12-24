// Checker fields at the model and sync boundaries, using only in-memory devices.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createDemoServer } from '../../app/data/demo.js';
import { entryPatch, makeEntry, readEntry } from '../../app/data/model.js';
import { applyOperation, initialRow, readRow } from '../../app/data/replica.js';
import { device } from './helpers.mjs';

test('checker fields have backward-compatible defaults and bounded, sanitized records', () => {
  const entry = makeEntry({ title: 'x' }, 'x', 1);
  const { candidates, checkReason, lastAttemptAt, tried, ...legacy } = entry;
  assert.deepEqual(readEntry(legacy), entry);
  assert.deepEqual({ candidates, checkReason, lastAttemptAt, tried }, {
    candidates: [], checkReason: '', lastAttemptAt: null, tried: [],
  });
  assert.throws(() => entryPatch({ checkBogus: true }), /Unknown or invalid fields/);
  assert.throws(() => readEntry({ ...legacy, checkBogus: true }), /Unknown or invalid fields/);
  const candidate = { title: ' x ', site: ' Site ', url: ' https://site.example/entry ', score: 0.8, extra: true };
  const unsafe = [
    'http://site.example/entry', 'javascript:alert(1)', '//site.example/entry', 'https:///site.example',
    'https://user:pass@site.example/entry', 'https://@site.example', 'https://[invalid', 'https://site.example/\nentry',
  ];
  const patch = entryPatch({
    candidates: [null, ...unsafe.map((url) => ({ ...candidate, url })), { ...candidate, score: Infinity },
      ...Array.from({ length: 7 }, (_, i) => ({ ...candidate, url: `${candidate.url.trim()}/${i}` }))],
    checkReason: 'invented', lastAttemptAt: Infinity,
    tried: [null, { site: 'x', status: 1 }, ...Array.from({ length: 10 }, (_, i) => ({
      site: ` Site ${i} `, status: ' empty ', extra: true,
    }))],
  });
  assert.equal(patch.candidates.length, 5);
  assert.deepEqual(patch.candidates[0], { title: 'x', site: 'Site', url: 'https://site.example/entry/0', score: 0.8 });
  assert.equal(patch.checkReason, '');
  assert.equal(patch.lastAttemptAt, null);
  assert.equal(patch.tried.length, 8);
  assert.deepEqual(patch.tried[0], { site: 'Site 0', status: 'empty' });
  assert.deepEqual(entryPatch({ candidates: {}, tried: 'x', lastAttemptAt: '1' }), {
    candidates: [], tried: [], lastAttemptAt: null,
  });
  for (const reason of ['bot_check', 'http_403', 'rate_limited', 'timeout', 'network', 'parse_error', 'no_chapters', 'not_found', 'match']) {
    assert.equal(entryPatch({ checkReason: reason }).checkReason, reason);
  }
});

test('checker diagnostics survive the shared server row validation and device sync', async () => {
  const source = { title: 'x', site: 'Site', url: 'https://site.example/entry', score: 0.8 };
  const fields = {
    check: 'match', candidates: [source], checkReason: 'match', lastAttemptAt: 2000,
    tried: [{ site: 'Site', status: 'match' }],
  };
  const legacy = initialRow(makeEntry({ title: 'x' }, 'x', 1));
  const row = readRow(applyOperation(legacy, { type: 'edit', at: 2000, patch: fields }));
  for (const key of Object.keys(fields)) assert.deepEqual(row.entry[key], fields[key]);
  const server = createDemoServer({ seed: [] });
  const { store } = await device(server, 'publisher');
  const { id } = await store.add({ title: 'x' });
  await store.edit(id, fields);
  await store.syncNow();
  const reader = await device(server, 'reader');
  await reader.store.syncNow();
  const reopened = await reader.open();
  for (const key of Object.keys(fields)) assert.deepEqual(reopened.get().entries[0][key], fields[key]);
});

test('N15: confirming a candidate keeps the saved link and earlier queued source edits', async () => {
  const server = createDemoServer({ seed: [] });
  const { store, storage } = await device(server, 'local');
  const saved = { site: 'Saved', url: 'https://saved.example/entry' };
  const existing = { ...saved, chapter: 4, checkedAt: 100 };
  const candidate = { title: 'x', site: 'Other', url: 'https://other.example/entry', score: 0.8 };
  const { id } = await store.add({ title: 'x', ...saved, sources: [existing], check: 'match',
    checkReason: 'match', lastAttemptAt: 200, candidates: [candidate] });
  await assert.rejects(store.matchSource(id, 'https://unknown.example/entry'), /no longer available/);
  storage.fail();
  await assert.rejects(store.matchSource(id, candidate.url));
  assert.equal(store.get().entries[0].check, 'match');

  const updated = { ...existing, chapter: 5, checkedAt: 300 };
  await Promise.all([store.edit(id, { sources: [updated] }), store.matchSource(id, candidate.url)]);
  const { title, score, ...newSource } = candidate;
  const matched = store.get().entries[0];
  assert.deepEqual(matched.sources, [updated, { ...newSource, chapter: null, checkedAt: null }]);
  assert.equal(matched.url, saved.url);
  assert.equal(matched.site, saved.site);
  assert.equal(matched.check, '');
  assert.equal(matched.checkReason, '');
  assert.equal(matched.lastAttemptAt, 200);
  assert.deepEqual(matched.candidates, []);
  await assert.rejects(store.matchSource(id, candidate.url), /no longer available/);

  await store.edit(id, { check: 'match', candidates: [candidate] });
  await store.matchSource(id, candidate.url);
  assert.deepEqual(store.get().entries[0].sources, matched.sources);
});
