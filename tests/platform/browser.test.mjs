// Tests the browser platform wrapper with a mocked Capacitor plugin and web/demo fallback.
import test from 'node:test';
import assert from 'node:assert/strict';
import { canCheckInBrowser, checkInBrowser, openVerification } from '../../app/platform/browser.js';

/** Supplies a mocked Android MangaBrowser plugin for one test and restores global state afterward. */
function injectBrowserPlugin(t, impl) {
  const previous = globalThis.Capacitor;
  globalThis.Capacitor = {
    getPlatform: () => 'android',
    Plugins: impl ? { MangaBrowser: impl } : {},
  };
  t.after(() => {
    if (previous === undefined) delete globalThis.Capacitor;
    else globalThis.Capacitor = previous;
  });
}

test('web/demo fallback is a clean no-op with available: false', async () => {
  assert.equal(canCheckInBrowser(), false);
  assert.deepEqual(await checkInBrowser('https://tidebreaker.example/manga'), {
    available: false,
    ok: false,
    blocked: false,
    reason: 'unavailable',
    title: '',
    chapters: [],
  });
  assert.deepEqual(await openVerification('https://tidebreaker.example/manga'), {
    available: false,
    ok: false,
    verified: false,
    cancelled: false,
    reason: 'unavailable',
    title: '',
    chapters: [],
  });
});

test('bad URLs are rejected before calling the native plugin', async (t) => {
  const check = t.mock.fn(async () => ({ blocked: false, reason: '', title: '', chapters: [] }));
  const open = t.mock.fn(async () => ({ ok: true }));
  injectBrowserPlugin(t, { check, open });
  assert.equal(canCheckInBrowser(), true);

  const badUrls = [
    '',
    null,
    'http://tidebreaker.example/manga',
    'javascript:alert(1)',
    'file:///etc/passwd',
    'https://user:pass@tidebreaker.example/manga',
    'https://@tidebreaker.example/manga',
    'https://localhost/manga',
    'https://sub.localhost/manga',
    'https://printer.local/manga',
    'https://api.internal/manga',
    'https://127.0.0.1/manga',
    'https://192.168.1.25/manga',
    'https://[::1]/manga',
    'https://0x7f000001/manga',
    'https://2130706433/manga',
    'https://intranet/manga',
    'https://tidebreaker.example/\nbad',
    'https://tidebreaker.example/\\bad',
  ];

  for (const bad of badUrls) {
    const res = await checkInBrowser(bad);
    assert.equal(res.available, true, String(bad));
    assert.equal(res.ok, false, String(bad));
    assert.equal(res.reason, 'bad_url', String(bad));

    const vRes = await openVerification(bad);
    assert.equal(vRes.available, true, String(bad));
    assert.equal(vRes.ok, false, String(bad));
    assert.equal(vRes.reason, 'bad_url', String(bad));
  }

  assert.equal(check.mock.callCount(), 0);
  assert.equal(open.mock.callCount(), 0);
});

test('blocked verification pages return blocked: true and discard chapters', async (t) => {
  const check = t.mock.fn(async () => ({
    blocked: true,
    reason: 'bot_check',
    title: 'Just a moment...',
    chapters: [{ chapter: 1, url: 'https://tidebreaker.example/ch-1', text: 'Ch 1' }],
  }));
  injectBrowserPlugin(t, { check });

  const out = await checkInBrowser('https://tidebreaker.example/series/tidebreaker');
  assert.equal(check.mock.callCount(), 1);
  assert.deepEqual(check.mock.calls[0].arguments, [{ url: 'https://tidebreaker.example/series/tidebreaker' }]);
  assert.deepEqual(out, {
    available: true,
    ok: false,
    blocked: true,
    reason: 'bot_check',
    title: 'Just a moment...',
    chapters: [],
  });
});

test('chapters list is sanitised for finite numbers, public https URLs, duplicates, and max 300 entries', async (t) => {
  const bulk = Array.from({ length: 350 }, (_, i) => ({
    chapter: 350 - i,
    url: `https://tidebreaker.example/ch-${350 - i}`,
    text: `Chapter ${350 - i}`,
  }));

  const check = t.mock.fn(async () => ({
    blocked: false,
    reason: '',
    title: '  Tidebreaker  ',
    chapters: [
      { chapter: NaN, url: 'https://tidebreaker.example/nan', text: 'bad' },
      { chapter: Infinity, url: 'https://tidebreaker.example/inf', text: 'bad' },
      { chapter: -1, url: 'https://tidebreaker.example/neg', text: 'bad' },
      { chapter: '12', url: 'https://tidebreaker.example/str', text: 'bad string type' },
      { chapter: 1_000_000, url: 'https://tidebreaker.example/huge', text: 'too big' },
      { chapter: 5, url: 'http://tidebreaker.example/http', text: 'non-https' },
      { chapter: 6, url: 'javascript:alert(1)', text: 'xss' },
      { chapter: 7, url: 'https://127.0.0.1/ch-7', text: 'private ip' },
      { chapter: 8, url: 'https://user:pass@tidebreaker.example/ch-8', text: 'creds' },
      { chapter: 10.1 + 1, url: 'https://tidebreaker.example/ch-11.1', text: '  Chapter 11.1  ' },
      { chapter: 11.1, url: 'https://tidebreaker.example/dup', text: 'Duplicate' },
      ...bulk,
    ],
  }));
  injectBrowserPlugin(t, { check });

  const out = await checkInBrowser('https://tidebreaker.example/series/tidebreaker');
  assert.equal(out.available, true);
  assert.equal(out.ok, true);
  assert.equal(out.blocked, false);
  assert.equal(out.title, 'Tidebreaker');
  assert.equal(out.chapters.length, 300);
  assert.deepEqual(out.chapters[0], {
    chapter: 11.1,
    url: 'https://tidebreaker.example/ch-11.1',
    text: 'Chapter 11.1',
  });
  assert.equal(out.chapters.filter((c) => c.chapter === 11.1).length, 1);
  assert.ok(out.chapters.every((c) => Number.isFinite(c.chapter) && c.url.startsWith('https://')));
});

test('openVerification returns plain results and handles cancellation or native failures', async (t) => {
  const open = t.mock.fn(async () => ({
    ok: true,
    verified: true,
    title: 'Tidebreaker',
    chapters: [
      { chapter: 12.5, url: 'https://tidebreaker.example/ch-12.5', text: 'Ch. 12.5' },
      { chapter: 12, url: 'http://bad.example/ch-12', text: 'Bad URL' },
    ],
  }));
  injectBrowserPlugin(t, { open });

  assert.deepEqual(await openVerification('https://tidebreaker.example/series/tidebreaker'), {
    available: true,
    ok: true,
    verified: true,
    cancelled: false,
    reason: '',
    title: 'Tidebreaker',
    chapters: [{ chapter: 12.5, url: 'https://tidebreaker.example/ch-12.5', text: 'Ch. 12.5' }],
  });

  open.mock.mockImplementation(async () => { throw new Error('boom'); });
  assert.deepEqual(await openVerification('https://tidebreaker.example/series/tidebreaker'), {
    available: true,
    ok: false,
    verified: false,
    cancelled: false,
    reason: 'failed',
    title: '',
    chapters: [],
  });
});
