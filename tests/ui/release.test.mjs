// Tests for parsing a GitHub release and handling failures without contacting a live feed.
// Run with: node --test "tests/**/*.test.mjs"

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fetchGitHubRelease, parseGitHubRelease } from '../../app/screens/updates.js';

const HASH = 'a'.repeat(64);
const url = 'https://github.com/theallmyti/Toshokan-Releases/releases/download/v3/Toshokan.apk';
const feed = { url: 'https://api.github.example/releases/latest', online: () => true, retryMs: 0 };
const current = { ok: true, json: async () => ({ tag_name: 'v3' }) };

test('the checksum is taken from the asset digest', () => {
  const r = parseGitHubRelease({ tag_name: 'v3', body: 'version_code: 3\n- New thing', assets: [{ name: 'Toshokan.apk', browser_download_url: url, digest: `sha256:${HASH}` }] });
  assert.equal(r.versionCode, 3);
  assert.equal(r.sha256, HASH);
  assert.equal(r.downloadUrl, url);
  assert.deepEqual(r.notes, ['New thing']);
});

test('the checksum can also be a line in the release text, and is not shown as a note', () => {
  const r = parseGitHubRelease({ tag_name: 'v4', body: `version_code: 4\nsha256: ${HASH.toUpperCase()}\n- Fix`, assets: [{ name: 'Toshokan.apk', browser_download_url: url }] });
  assert.equal(r.sha256, HASH);
  assert.deepEqual(r.notes, ['Fix']);
});

test('no checksum means empty, so the app falls back to asking', () => {
  const r = parseGitHubRelease({ tag_name: 'v5', assets: [{ name: 'Toshokan.apk', browser_download_url: url, digest: 'sha256:short' }] });
  assert.equal(r.sha256, '');
});

test('offline skips the request, then checks once if the connection returns during the retry delay', async () => {
  let calls = 0;
  const fetchFn = async () => { calls++; return current; };
  await assert.rejects(fetchGitHubRelease({ ...feed, online: () => false, fetchFn }), {
    failure: { kind: 'offline', reason: 'Your device is offline.', next: 'Connect to Wi-Fi or mobile data, then check again.', retry: true },
  });
  assert.equal(calls, 0);
  let checks = 0;
  const release = await fetchGitHubRelease({ ...feed, online: () => checks++ > 0, fetchFn });
  assert.equal(release.versionCode, 3);
  assert.equal(calls, 1);
});

test('network and server failures retry once with a fresh request', async () => {
  const network = new TypeError('Failed to fetch');
  const dns = new TypeError('Failed to fetch', { cause: { code: 'ENOTFOUND' } });
  for (const [kind, reply, nextStep] of [
    ['offline', async () => { throw network; }, /Check your connection/],
    ['unreachable', async () => { throw dns; }, /Private DNS/],
    ['server', async () => ({ ok: false, status: 503 }), /in a few minutes/],
  ]) {
    let calls = 0;
    const fetchFn = async () => { calls++; return reply(); };
    await assert.rejects(fetchGitHubRelease({ ...feed, fetchFn }), (error) => {
      assert.equal(error.failure.kind, kind);
      assert.match(error.failure.next, nextStep);
      return true;
    });
    assert.equal(calls, 2, kind);
    const recovered = await fetchGitHubRelease({ ...feed, fetchFn: async () => (++calls === 3 ? reply() : current) });
    assert.equal(recovered.versionCode, 3);
    assert.equal(calls, 4, kind);
  }
});

test('the deadline aborts fetching and reading the response body', async () => {
  for (const phase of ['request', 'body']) {
    const signals = [];
    const hanging = new Promise(() => {});
    const fetchFn = (_, { signal }) => {
      signals.push(signal);
      return phase === 'request' ? hanging : { ok: true, json: () => hanging };
    };
    await assert.rejects(fetchGitHubRelease({ ...feed, timeoutMs: 5, fetchFn }), (error) => error.failure.kind === 'timeout');
    assert.equal(signals.length, 2);
    assert.notEqual(signals[0], signals[1]);
    assert.ok(signals.every((signal) => signal.aborted));
  }
});

test('rate limits use retry hints and never retry automatically', async () => {
  const now = Date.parse('2026-08-26T12:00:00Z');
  for (const [status, headers, next] of [
    [403, { 'x-ratelimit-reset': String(now / 1000 + 121) }, 'Try again in 3 min.'],
    [429, { 'retry-after': '61' }, 'Try again in 2 min.'],
    [429, { 'retry-after': new Date(now + 240_000).toUTCString() }, 'Try again in 4 min.'],
    [403, { 'retry-after': 'bad', 'x-ratelimit-reset': '0' }, 'Try again later.'],
    [403, {}, 'Try again later.'],
  ]) {
    let calls = 0;
    const fetchFn = async () => { calls++; return { ok: false, status, headers: new Headers(headers) }; };
    await assert.rejects(fetchGitHubRelease({ ...feed, now: () => now, fetchFn }), (error) => {
      assert.equal(error.failure.kind, 'busy');
      assert.equal(error.failure.next, next);
      return true;
    });
    assert.equal(calls, 1);
  }
});

test('invalid JSON, invalid release shapes and other HTTP failures finish without retrying', async () => {
  for (const [kind, response] of [
    ['bad-answer', { ok: true, json: async () => JSON.parse('<html>') }],
    ['bad-answer', { ok: true, json: async () => ({ tag_name: 'v0' }) }],
    ['bad-answer', { ok: true, json: async () => [] }],
    ['bad-answer', { ok: true }],
    ['unavailable', { ok: false, status: 404 }],
  ]) {
    let calls = 0;
    const fetchFn = async () => { calls++; return response; };
    await assert.rejects(fetchGitHubRelease({ ...feed, fetchFn }), (error) => error.failure.kind === kind);
    assert.equal(calls, 1);
  }
  await assert.rejects(fetchGitHubRelease({ ...feed, url: 'http://api.github.example/releases/latest', fetchFn: assert.fail }),
    (error) => error.failure.kind === 'unavailable');
});
