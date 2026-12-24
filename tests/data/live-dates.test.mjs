// The old table stores created_at without a time zone; every row must still be read, as UTC.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createLiveApi } from '../../app/data/live.js';

const account = '11111111-1111-4111-8111-111111111111';

/** Reads one made-up row with the given date. Result: the entry's addedAt. */
async function addedAt(created_at) {
  const row = { id: 1, user_id: account, title: 'A', chapter: '1', status: 'ongoing', url: 'https://a.example/a', cover_url: null, source: 'A', last_known_chapter: null, last_checked_at: '2026-01-02T03:04:05.67891+00:00', created_at };
  const fetch = async (url) => ({ ok: true, url, redirected: false, json: async () => (new URL(url).searchParams.get('id') ? [] : [row]) });
  const api = createLiveApi({ config: { url: 'https://library.example', key: 'k' }, auth: { getSession: async () => ({ account, accessToken: 't' }) }, fetch });
  return (await api.pull(null, { account })).changes[0].entry.addedAt;
}

test('dates with and without a time zone are the same moment, bad ones are refused', async () => {
  const utc = Date.UTC(2026, 0, 2, 3, 4, 5, 678);
  assert.equal(await addedAt('2026-01-02T03:04:05.678+00:00'), utc);
  assert.equal(await addedAt('2026-01-02T03:04:05.678'), utc);
  assert.equal(await addedAt('2026-01-02T08:34:05.678+05:30'), utc);
  for (const bad of ['2026-01-02', '2026-13-02T03:04:05', '', null]) await assert.rejects(addedAt(bad), /date added/);
});
