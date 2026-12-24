// Kept covers: only https goes to the phone part, results are remembered, failures are retried, web is unchanged.
import test from 'node:test';
import assert from 'node:assert/strict';
import { canKeepCovers, keptCover, keptCoverMissing, keepAll, forgetCovers } from '../../app/platform/covers.js';

test('without the Android part nothing changes', async () => {
  assert.equal(canKeepCovers(), false);
  assert.equal(await keptCover('https://a.example/c.jpg'), '');
  await keepAll(['https://a.example/c.jpg']);
  await forgetCovers();
});

test('on Android each cover is asked once, failures again, and only https', async (t) => {
  const asked = [];
  let fail = true;
  globalThis.Capacitor = {
    getPlatform: () => 'android',
    convertFileSrc: (p) => `local:${p}`,
    Plugins: { MangaCovers: { get: async ({ url }) => { asked.push(url); return { path: url.includes('bad') && fail ? '' : `/k/${asked.length}` }; }, clear: async () => {} } },
  };
  t.after(() => { delete globalThis.Capacitor; });
  assert.equal(await keptCover('http://a.example/c.jpg'), '');
  const one = await keptCover('https://a.example/c.jpg');
  assert.match(one, /^local:\/k\//);
  assert.equal(await keptCover('https://a.example/c.jpg'), one);
  assert.equal(await keptCover('https://a.example/bad.jpg'), '');
  fail = false;
  assert.match(await keptCover('https://a.example/bad.jpg'), /^local:/);
  assert.deepEqual(asked, ['https://a.example/c.jpg', 'https://a.example/bad.jpg', 'https://a.example/bad.jpg']);
  await forgetCovers();
  await keepAll(['https://a.example/1', 'https://a.example/1', 'https://a.example/2', 'rain', '']);
  assert.equal(asked.length, 5);
});

test('Android preserves permanent cover failures and warming skips addresses owned by the retry queue', async (t) => {
  const asked = [];
  const gone = 'https://a.example/gone.jpg';
  const busy = 'https://a.example/busy.jpg';
  const queued = 'https://a.example/queued.jpg';
  globalThis.Capacitor = {
    getPlatform: () => 'android',
    Plugins: { MangaCovers: { get: async ({ url }) => {
      asked.push(url);
      return { path: '', status: url === gone ? 410 : 503 };
    } } },
  };
  t.after(() => { delete globalThis.Capacitor; });
  assert.equal(await keptCover(gone), '');
  assert.equal(keptCoverMissing(gone), true);
  assert.equal(await keptCover(busy), '');
  assert.equal(keptCoverMissing(busy), false);
  await keepAll([gone, busy, queued], undefined, 3, (url) => url !== queued);
  assert.deepEqual(asked, [gone, busy, busy]);
});
