// Tests for the pure browser chapter extractor on fictional "Tidebreaker" HTML fixtures and Java sync.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { BROWSER_EXTRACT_SOURCE, extractChaptersFromHtml } from '../../app/core/browser-chapters.js';

const PAGE_URL = 'https://reader.example/series/tidebreaker';

test('extracts chapters from link text, href slugs, decimals, and noisy extra labels', () => {
  const html = `<!doctype html>
  <html>
    <head><title>Tidebreaker - Reader</title></head>
    <body>
      <h1>Tidebreaker</h1>
      <nav>
        <a href="/home">Home</a>
        <a href="/series/tidebreaker?page=2">Next Page</a>
        <a href="http://insecure.example/tidebreaker/chapter-99">Chapter 99</a>
        <a href="javascript:void(0)">Chapter 98</a>
      </nav>
      <ul class="chapters">
        <li><a href="/series/tidebreaker/ch-12.5">Chapter 12.5 - Bonus Interlude</a></li>
        <li><a href="/series/tidebreaker/read/abc">Chapter 12 - extra</a></li>
        <li><a href="/series/tidebreaker/chapter-11/">Read Now</a></li>
        <li><a href="/series/tidebreaker/ch-10">Open</a></li>
        <li><a href="/series/tidebreaker/chapter/9.25">Episode 9.25</a></li>
        <li><a href="/read?slug=tidebreaker&chapter=8">Read</a></li>
        <li><a href="/series/tidebreaker/volume-2">Volume 2</a></li>
      </ul>
    </body>
  </html>`;

  const out = extractChaptersFromHtml(html, PAGE_URL);
  assert.equal(out.blocked, false);
  assert.equal(out.reason, '');
  assert.equal(out.title, 'Tidebreaker - Reader');
  assert.deepEqual(out.chapters, [
    { chapter: 12.5, url: 'https://reader.example/series/tidebreaker/ch-12.5', text: 'Chapter 12.5 - Bonus Interlude' },
    { chapter: 12, url: 'https://reader.example/series/tidebreaker/read/abc', text: 'Chapter 12 - extra' },
    { chapter: 11, url: 'https://reader.example/series/tidebreaker/chapter-11/', text: 'Read Now' },
    { chapter: 10, url: 'https://reader.example/series/tidebreaker/ch-10', text: 'Open' },
    { chapter: 9.25, url: 'https://reader.example/series/tidebreaker/chapter/9.25', text: 'Episode 9.25' },
    { chapter: 8, url: 'https://reader.example/read?slug=tidebreaker&chapter=8', text: 'Read' },
  ]);
});

test('extracts chapters from data-chapter attributes and JSON-LD while ignoring breadcrumbs', () => {
  const html = `<!doctype html>
  <html>
    <head>
      <title>Tidebreaker</title>
      <script type="application/ld+json">
        {
          "@context": "https://schema.org",
          "@graph": [
            {
              "@type": "BreadcrumbList",
              "itemListElement": [
                { "@type": "ListItem", "position": 1, "name": "Home", "item": "https://reader.example/" },
                { "@type": "ListItem", "position": 2, "name": "Manga", "item": "https://reader.example/manga" }
              ]
            },
            {
              "@type": "ComicStory",
              "name": "Tidebreaker",
              "hasPart": [
                { "@type": "Chapter", "chapterNumber": "18.5", "url": "/series/tidebreaker/ch-18.5", "name": "Chapter 18.5" },
                { "@type": "Chapter", "chapterNumber": 17, "name": "Chapter 17: High Water" }
              ]
            }
          ]
        }
      </script>
    </head>
    <body>
      <ul>
        <li class="wp-manga-chapter" data-chapter="16">
          <a href="/series/tidebreaker/latest">Latest</a>
        </li>
        <li><a href="/series/tidebreaker/item/15" data-chapter="15.5">Read</a></li>
      </ul>
      <div data-chapter="14">Tidebreaker 14</div>
    </body>
  </html>`;

  const out = extractChaptersFromHtml(html, PAGE_URL);
  assert.equal(out.blocked, false);
  assert.deepEqual(out.chapters, [
    { chapter: 18.5, url: 'https://reader.example/series/tidebreaker/ch-18.5', text: 'Chapter 18.5' },
    { chapter: 17, url: PAGE_URL, text: 'Chapter 17: High Water' },
    { chapter: 16, url: 'https://reader.example/series/tidebreaker/latest', text: 'Latest' },
    { chapter: 15.5, url: 'https://reader.example/series/tidebreaker/item/15', text: 'Read' },
    { chapter: 14, url: PAGE_URL, text: 'Tidebreaker 14' },
  ]);
});

test('deduplicates repeated chapters and prefers specific chapter URLs', () => {
  const html = `<!doctype html>
  <html>
    <head>
      <title>Tidebreaker</title>
      <script type="application/ld+json">
        { "@type": "Chapter", "chapterNumber": 12, "name": "Chapter 12" }
      </script>
    </head>
    <body>
      <div class="hero"><a href="/series/tidebreaker/chapter-12">Chapter 12</a></div>
      <div class="list"><a href="/series/tidebreaker/chapter-12">Ch. 12 - The Surge</a></div>
      <div data-chapter="12">Ch 12</div>
    </body>
  </html>`;

  const out = extractChaptersFromHtml(html, PAGE_URL);
  assert.equal(out.chapters.length, 1);
  assert.deepEqual(out.chapters[0], {
    chapter: 12,
    url: 'https://reader.example/series/tidebreaker/chapter-12',
    text: 'Chapter 12',
  });
});

test('detects verification pages without attempting to bypass them', () => {
  const fixtures = [
    {
      name: 'cf-turnstile + Just a moment',
      html: `<html><head><title>Just a moment...</title></head><body><div id="challenge-running">Checking your browser</div><div class="cf-turnstile"></div></body></html>`,
    },
    {
      name: '200 OK Browser verification shell',
      html: `<html><head><title>Browser verification</title></head><body><p>Please wait while we verify your request.</p></body></html>`,
    },
    {
      name: 'Verify you are human prompt',
      html: `<html><head><title>Security check</title></head><body><h1>Verify you are human</h1><iframe src="https://challenges.cloudflare.com/turnstile/v0/api.js"></iframe></body></html>`,
    },
  ];

  for (const fixture of fixtures) {
    const out = extractChaptersFromHtml(fixture.html, PAGE_URL);
    assert.equal(out.blocked, true, fixture.name);
    assert.equal(out.reason, 'bot_check', fixture.name);
    assert.deepEqual(out.chapters, [], fixture.name);
  }
});

test('does not false-positive when a real Tidebreaker page happens to contain challenge words', () => {
  const html = `<html><head><title>Just a Moment - Tidebreaker</title></head><body>
    <a href="/series/tidebreaker/chapter-1">Chapter 1</a>
    <a href="/series/tidebreaker/chapter-2">Chapter 2</a>
  </body></html>`;
  const out = extractChaptersFromHtml(html, PAGE_URL);
  assert.equal(out.blocked, false);
  assert.equal(out.chapters.length, 2);
});

test('BROWSER_EXTRACT_SOURCE is self-contained and matches MangaBrowser.java EXTRACT_FN', () => {
  const fn = new Function('doc', 'pageUrl', `return (${BROWSER_EXTRACT_SOURCE})(doc, pageUrl);`);
  const fakeDoc = {
    title: 'Tidebreaker',
    body: { innerText: '' },
    querySelectorAll: (sel) => (sel === 'a[href]'
      ? [{ getAttribute: (k) => (k === 'href' ? '/tidebreaker/ch-5.5' : null), textContent: 'Ch 5.5' }]
      : []),
  };
  const res = fn(fakeDoc, PAGE_URL);
  assert.equal(res.blocked, false);
  assert.deepEqual(res.chapters, [{ chapter: 5.5, url: 'https://reader.example/tidebreaker/ch-5.5', text: 'Ch 5.5' }]);

  const javaPath = new URL('../../android/app/src/main/java/com/yourname/mangatracker/plugins/MangaBrowser.java', import.meta.url);
  const java = readFileSync(javaPath, 'utf8').replaceAll('\r\n', '\n');
  const match = java.match(/private static final String EXTRACT_FN =\n([\s\S]*?);\n\n\s+private final Handler/);
  assert.ok(match, 'EXTRACT_FN constant must exist in MangaBrowser.java');
  const lines = match[1].split('\n').map((line) => JSON.parse(line.trim().replace(/\s*\+\s*$/, '')));
  assert.equal(lines.join(''), BROWSER_EXTRACT_SOURCE.replaceAll('\r\n', '\n'));
});
