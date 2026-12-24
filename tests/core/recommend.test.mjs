// Unit tests for app/core/recommend.js (For You taste profile, feedback learning, and pick-back-up ranking).
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  COLD_START_THRESHOLD,
  DEFAULT_BATCH_SIZE,
  SKIP_COOLDOWN_DAYS,
  TASTE_HALF_LIFE_DAYS,
  buildTasteProfile,
  rankPickBackUp,
  rankSuggestions,
  recencyDecay,
  recommendForYou,
  scoreSuggestion,
} from '../../app/core/recommend.js';

const DAY = 86_400_000;

const library = [
  {
    id: 'lamp',
    title: 'The Lamp Keeper of Gull Point',
    author: 'R. Aldane',
    genres: ['Mystery', 'Sea'],
    status: 'reading',
    chapter: 140,
    newCount: 12,
    site: 'Inkharbor',
    url: 'https://inkharbor.example/lamp',
    updatedAt: 10 * DAY,
  },
  {
    id: 'alley',
    title: 'Halfmoon Alley',
    author: 'P. Lindqvist',
    genres: ['Mystery', 'Slice of life'],
    status: 'completed',
    chapter: 112,
    newCount: 0,
    site: 'Inkharbor',
    url: 'https://inkharbor.example/alley',
    updatedAt: 25 * DAY,
  },
  {
    id: 'thread',
    title: 'Red Thread Courier',
    author: 'K. Yarrow',
    genres: ['Romance', 'Action'],
    status: 'on_break',
    chapter: 45,
    newCount: 0,
    site: 'Nightpress',
    url: 'https://nightpress.example/thread',
    updatedAt: 5 * DAY,
  },
  {
    id: 'secret',
    title: 'Secret Private Title',
    author: 'Hidden Author',
    genres: ['SecretGenre'],
    status: 'completed',
    chapter: 300,
    newCount: 10,
    private: true,
    site: 'Nightpress',
    url: 'https://nightpress.example/secret',
  },
  {
    id: 'trashed',
    title: 'Deleted Trash Title',
    author: 'Trash Author',
    genres: ['Horror'],
    status: 'reading',
    chapter: 200,
    newCount: 20,
    trashedAt: 1000,
    site: 'Panelyard',
    url: 'https://panelyard.example/trashed',
  },
];

test('buildTasteProfile weights public active genres and ignores private and trashed entries', () => {
  const profile = buildTasteProfile(library, {
    sites: [{ name: 'Panelyard', url: 'https://panelyard.example' }],
  });
  assert.equal(profile.totalLibrary, 3);
  assert.ok(profile.genres.get('mystery').weight > profile.genres.get('romance').weight);
  assert.equal(profile.genres.has('secretgenre'), false);
  assert.equal(profile.genres.has('horror'), false);
  assert.equal(profile.authors.has('hidden author'), false);
  assert.ok(profile.sites.get('panelyard') >= 0.8);
});

test('BUG-19: ranking deduplicates tracking URLs and aliases while keeping distinct query IDs', () => {
  const url = 'https://picks.example/series?id=1';
  const first = { id: 'a', title: '1', url };
  const tracking = { id: 'b', title: '2', url: 'https://PICKS.example/series/?UTM_source=qa&id=1&fbclid=qa' };
  const alias = { id: 'c', title: '3', aliases: [first.title], url: 'https://picks.example/another' };
  const different = { id: 'd', title: '4', url: 'https://picks.example/series?id=2&utm_source=qa' };

  const suggestions = [tracking, alias, different];
  assert.deepEqual(rankSuggestions({ entries: [first], suggestions }).map(({ id }) => id), ['d']);
  assert.deepEqual(rankSuggestions({ suggestions: [first, ...suggestions] }).map(({ id }) => id).sort(), ['a', 'd']);
});

test('rankSuggestions prioritizes matching taste, excludes library/dismissed, and never leaks private titles', () => {
  const now = 30 * DAY;
  const suggestions = [
    {
      id: 'dup-url',
      title: 'Lamp Copy',
      author: 'R. Aldane',
      genres: ['Mystery', 'Sea'],
      site: 'Inkharbor',
      url: 'https://inkharbor.example/lamp/',
      sources: [{ site: 'Inkharbor', chapter: 152, checkedAt: now }],
    },
    {
      id: 's-action',
      title: 'Steel Fist Arena',
      author: 'Someone Else',
      genres: ['Action', 'Sports'],
      site: 'Other',
      url: 'https://other.example/steel',
      sources: [{ site: 'Other', chapter: 80, checkedAt: now - 60 * DAY }],
    },
    {
      id: 's-mystery',
      title: 'The Cartographer of Rain',
      author: 'S. Merrow',
      genres: ['Mystery', 'Sea'],
      site: 'Inkharbor',
      url: 'https://inkharbor.example/rain',
      sources: [{ site: 'Inkharbor', chapter: 5, checkedAt: now - DAY }],
    },
    {
      id: 's-secret-genre',
      title: 'Hidden Taste Test',
      author: 'Hidden Author',
      genres: ['SecretGenre'],
      site: 'Nightpress',
      url: 'https://nightpress.example/hidden-taste',
      sources: [{ site: 'Nightpress', chapter: 20, checkedAt: now - 40 * DAY }],
    },
  ];

  const ranked = rankSuggestions({ entries: library, suggestions, now });
  assert.equal(ranked.some((x) => x.id === 'dup-url'), false);
  assert.equal(ranked[0].id, 's-mystery');
  assert.match(ranked[0].why, /Mystery/);
  assert.doesNotMatch(ranked.map((x) => x.why).join(' '), /Secret Private Title|Deleted Trash Title/);
  assert.equal(scoreSuggestion(ranked[0], buildTasteProfile(library)).score > scoreSuggestion(suggestions[1], buildTasteProfile(library)).score, true);
});

test('negative feedback ("Not enjoying it") lowers matching genres and authors in subsequent ranking', () => {
  const now = 30 * DAY;
  const suggestions = [
    {
      id: 's-mystery-1',
      title: 'Fog Harbour',
      author: 'R. Aldane',
      genres: ['Mystery', 'Sea'],
      site: 'Inkharbor',
      url: 'https://inkharbor.example/fog',
      sources: [{ site: 'Inkharbor', chapter: 12, checkedAt: now }],
    },
    {
      id: 's-romance-1',
      title: 'Morning Tea',
      author: 'K. Yarrow',
      genres: ['Romance', 'Slice of life'],
      site: 'Nightpress',
      url: 'https://nightpress.example/tea',
      sources: [{ site: 'Nightpress', chapter: 4, checkedAt: now }],
    },
  ];

  const before = rankSuggestions({ entries: library, suggestions, now });
  assert.equal(before[0].id, 's-mystery-1');

  const after = rankSuggestions({
    entries: library,
    suggestions,
    now,
    disliked: [
      { id: 'd1', genres: ['Mystery', 'Sea'], author: 'R. Aldane', site: 'Inkharbor' },
      { id: 'd2', genres: ['Mystery', 'Sea'], author: 'R. Aldane', site: 'Inkharbor' },
      { id: 'd3', genres: ['Mystery', 'Sea'], author: 'R. Aldane', site: 'Inkharbor' },
    ],
  });
  assert.equal(after[0].id, 's-romance-1');
});

test('rankPickBackUp selects behind, stale, season_ended with new chapters, and on_break while excluding private/trash', () => {
  const now = 30 * DAY;
  const entries = [
    ...library,
    {
      id: 'bell',
      title: 'Ninth Bell',
      genres: ['Adventure'],
      status: 'season_ended',
      chapter: 60,
      newCount: 3,
      updatedAt: 20 * DAY,
    },
    {
      id: 'stale',
      title: 'Stale Read',
      genres: ['Mystery'],
      status: 'reading',
      chapter: 20,
      newCount: 2,
      updatedAt: 5 * DAY,
    },
  ];
  const picks = rankPickBackUp({ entries, now, dismissedIds: ['thread'] });
  const ids = picks.map((e) => e.id);
  assert.equal(ids.includes('lamp'), true);
  assert.equal(ids.includes('bell'), true);
  assert.equal(ids.includes('stale'), true);
  assert.equal(ids.includes('thread'), false);
  assert.equal(ids.includes('secret'), false);
  assert.equal(ids.includes('trashed'), false);
  assert.equal(ids.includes('alley'), false);
});

test('recommendForYou handles empty inputs and splits featured, newlyLaunched, and pickBackUp', () => {
  assert.deepEqual(recommendForYou({}), {
    profile: { genres: new Map(), authors: new Map(), sites: new Map(), totalLibrary: 0 },
    suggestions: [],
    featured: null,
    newlyLaunched: [],
    pickBackUp: [],
  });

  const out = recommendForYou({
    entries: library,
    suggestions: [
      { id: 'a', title: 'One', genres: ['Mystery'], site: 'Inkharbor', url: 'https://inkharbor.example/1' },
      { id: 'b', title: 'Two', genres: ['Comedy'], site: 'Other', url: 'https://other.example/2' },
    ],
    now: 30 * DAY,
  });
  assert.equal(out.featured.id, 'a');
  assert.equal(out.newlyLaunched.length, 1);
  assert.equal(out.newlyLaunched[0].id, 'b');
  assert.ok(out.pickBackUp.length >= 1);
});


test('cold start (< 5 public entries) uses site, freshness, and popularity with a diverse batch of 20', () => {
  const now = 200 * DAY;
  const hiddenOnly = [
    { id: 'priv', title: 'Private Only', genres: ['Mystery'], private: true, chapter: 200, updatedAt: now },
    { id: 'bin', title: 'Trashed Only', genres: ['Mystery'], trashedAt: now - DAY, chapter: 200, updatedAt: now },
  ];
  const genrePool = [
    ['Mystery', 'Sea'],
    ['Adventure', 'Fantasy'],
    ['Slice of life', 'Comedy'],
    ['Science fiction', 'Drama'],
    ['Romance', 'Folklore'],
  ];
  const suggestions = Array.from({ length: 26 }, (_, i) => ({
    id: `cs-${i + 1}`,
    title: `Cold Candidate ${i + 1}`,
    author: `Author ${(i % 7) + 1}`,
    genres: genrePool[i % genrePool.length],
    site: i % 3 === 0 ? 'Inkharbor' : 'Other',
    url: `https://example.test/cs-${i + 1}`,
    launchedAt: i < 8 ? now - 3 * DAY : now - 90 * DAY,
    communityScore: i % 4 === 0 ? 1.3 : 0.1,
    sources: [{ site: 'Inkharbor', chapter: i < 6 ? 4 : 55, checkedAt: now }],
  }));

  const ranked = rankSuggestions({
    entries: hiddenOnly,
    suggestions,
    sites: [{ name: 'Inkharbor', url: 'https://inkharbor.example' }],
    now,
    seed: 7,
  });

  assert.equal(ranked.length, DEFAULT_BATCH_SIZE);
  const topGenres = new Set(ranked.slice(0, 6).flatMap((item) => item.genres));
  assert.ok(topGenres.size >= 4);
  assert.equal(ranked[0].site, 'Inkharbor');
  assert.ok(ranked.every((item) => item.why && !/Secret|Private|Trashed/i.test(item.why)));
  // Without any matched site, explanation never falsely says "From your reading sites."
  const noSiteRanked = rankSuggestions({
    entries: [],
    suggestions: [{ id: 'plain-1', title: 'Quiet Lantern', genres: ['Drama'], site: 'Elsewhere', url: 'https://elsewhere.test/1' }],
    now,
  });
  assert.doesNotMatch(noSiteRanked[0].why, /your reading sites/i);
  assert.match(noSiteRanked[0].why, /Explore Drama/);
  assert.ok(COLD_START_THRESHOLD === 5);
});

test('recency decay prioritizes recent reads over old identical-genre reads and keeps log diminishing returns', () => {
  const now = 240 * DAY;
  assert.ok(Math.abs(recencyDecay(now - TASTE_HALF_LIFE_DAYS * DAY, now) - 0.5) < 1e-6);

  const entries = [
    {
      id: 'old-read',
      title: 'Old Iron Gate',
      author: 'A. Old',
      genres: ['History'],
      status: 'reading',
      chapter: 500,
      updatedAt: now - 180 * DAY,
    },
    {
      id: 'recent-read',
      title: 'Fresh Harbor Bell',
      author: 'B. New',
      genres: ['Folklore'],
      status: 'reading',
      chapter: 40,
      updatedAt: now - 1 * DAY,
    },
  ];
  const suggestions = [
    { id: 'cand-old', title: 'Castle Echoes', author: 'C. One', genres: ['History'], site: 'Other', url: 'https://example.test/old' },
    { id: 'cand-recent', title: 'Lantern Coast', author: 'D. Two', genres: ['Folklore'], site: 'Other', url: 'https://example.test/new' },
  ];

  const ranked = rankSuggestions({ entries, suggestions, now });
  assert.equal(ranked[0].id, 'cand-recent');

  // Identical recency: 500 chapters does not 10x outscore 50 chapters (logarithmic diminishing returns).
  const profile = buildTasteProfile([
    { id: 'c50', title: 'Short', genres: ['G1'], status: 'reading', chapter: 50, updatedAt: now },
    { id: 'c500', title: 'Long', genres: ['G2'], status: 'reading', chapter: 500, updatedAt: now },
  ], { now });
  const ratio = profile.genres.get('g2').weight / profile.genres.get('g1').weight;
  assert.ok(ratio > 1 && ratio < 1.5);
});

test('MMR diversity (0.7/0.3) ensures 10 identical + 2 different returns at least 2 different in top 6', () => {
  const now = 100 * DAY;
  const entries = Array.from({ length: 6 }, (_, i) => ({
    id: `lib-${i}`,
    title: `Lib Action ${i}`,
    genres: ['Action', 'Fantasy'],
    status: 'reading',
    chapter: 80,
    updatedAt: now - i * DAY,
  }));

  const identical = Array.from({ length: 10 }, (_, i) => ({
    id: `ident-${i + 1}`,
    title: `Sword Guild ${i + 1}`,
    author: `SameOrDiff ${i + 1}`,
    genres: ['Action', 'Fantasy'],
    site: 'Inkharbor',
    url: `https://example.test/ident-${i + 1}`,
  }));
  const different = [
    {
      id: 'diff-1',
      title: 'Teacup Letters',
      author: 'N. Calm',
      genres: ['Slice of life', 'Comedy'],
      site: 'Other',
      url: 'https://example.test/diff-1',
    },
    {
      id: 'diff-2',
      title: 'Compass of Salt',
      author: 'M. Drift',
      genres: ['Mystery', 'Sea'],
      site: 'Other',
      url: 'https://example.test/diff-2',
    },
  ];

  const ranked = rankSuggestions({ entries, suggestions: [...identical, ...different], now, seed: 3 });
  const top6Ids = new Set(ranked.slice(0, 6).map((x) => x.id));
  assert.equal(top6Ids.has('diff-1'), true);
  assert.equal(top6Ids.has('diff-2'), true);
});

test('exploration wildcard (~1 in 5) is deterministic with a seed and marks unseen/fresh picks cleanly', () => {
  const now = 100 * DAY;
  const knownGenres = ['Mystery', 'Adventure', 'Slice of life', 'Drama'];
  const unseenGenres = ['Horror', 'Sports', 'Music', 'Cooking'];
  const entries = Array.from({ length: 8 }, (_, i) => ({
    id: `e-${i}`,
    title: `Known Book ${i}`,
    genres: [knownGenres[i % knownGenres.length], knownGenres[(i + 1) % knownGenres.length]],
    status: 'reading',
    chapter: 200,
    updatedAt: now - i * DAY,
  }));

  const suggestions = [
    ...Array.from({ length: 24 }, (_, i) => ({
      id: `m-${i + 1}`,
      title: `Familiar Tale ${i + 1}`,
      author: `M Author ${i + 1}`,
      genres: [knownGenres[i % knownGenres.length], knownGenres[(i + 1) % knownGenres.length]],
      site: 'Inkharbor',
      url: `https://example.test/m-${i + 1}`,
      launchedAt: now - 60 * DAY,
      sources: [{ site: 'Inkharbor', chapter: 45, checkedAt: now }],
    })),
    ...Array.from({ length: 12 }, (_, i) => ({
      id: `w-${i + 1}`,
      title: `Wild Voyage ${i + 1}`,
      author: `W Author ${i + 1}`,
      genres: [unseenGenres[i % unseenGenres.length]],
      site: 'Panelyard',
      url: `https://example.test/w-${i + 1}`,
      launchedAt: now - 2 * DAY,
      sources: [{ site: 'Panelyard', chapter: 3, checkedAt: now }],
    })),
  ];

  const run1 = rankSuggestions({ entries, suggestions, now, seed: 'stable-seed-42' });
  const run2 = rankSuggestions({ entries, suggestions, now, seed: 'stable-seed-42' });
  const runDiff = rankSuggestions({ entries, suggestions, now, seed: 'different-seed-99' });

  assert.equal(run1.length, 20);
  assert.deepEqual(run1.map((x) => x.id), run2.map((x) => x.id));
  const wildcardSlots = [4, 9, 14, 19].map((idx) => run1[idx]);
  assert.ok(wildcardSlots.every((x) => x.reasons.includes('wildcard')));
  assert.ok(wildcardSlots.every((x) => /explore|Fresh/i.test(x.why)));
  assert.notDeepEqual(run1.map((x) => x.id), runDiff.map((x) => x.id));
});

test('skip cooldown (90 days), mild genre penalty, positive swipes, and no repeats of library/trash/duplicates', () => {
  const now = 300 * DAY;
  const entries = [
    ...library,
    { id: 'lib-a', title: 'Beacon Watch', genres: ['Mystery'], status: 'reading', chapter: 50, updatedAt: now - 2 * DAY, url: 'https://inkharbor.example/beacon' },
    { id: 'lib-b', title: 'Dockyard Bell', genres: ['Mystery'], status: 'reading', chapter: 40, updatedAt: now - 3 * DAY, url: 'https://inkharbor.example/dock' },
    { id: 'lib-c', title: 'Harbor Post', genres: ['Mystery'], status: 'reading', chapter: 30, updatedAt: now - 4 * DAY, url: 'https://inkharbor.example/post' },
  ];

  const suggestions = [
    { id: 'recent-skip', title: 'Skipped Yesterday', genres: ['Mystery'], site: 'Inkharbor', url: 'https://example.test/rskip' },
    { id: 'old-skip', title: 'Skipped Long Ago', genres: ['Mystery'], site: 'Inkharbor', url: 'https://example.test/oskip' },
    { id: 'dup-trash', title: 'Deleted Trash Title', genres: ['Mystery'], site: 'Panelyard', url: 'https://example.test/trash-dup' },
    { id: 'dup-private', title: 'Secret Private Title', genres: ['Mystery'], site: 'Nightpress', url: 'https://example.test/priv-dup' },
    { id: 'added-swipe', title: 'Recently Added Swipe', genres: ['Horror'], site: 'Other', url: 'https://example.test/added-swipe' },
    { id: 'horror-boost', title: 'Midnight Platform', genres: ['Horror'], site: 'Other', url: 'https://example.test/horror' },
    { id: 'horror-dup', title: 'Midnight Platform', genres: ['Horror'], site: 'Other', url: 'https://example.test/horror' },
  ];

  const ranked = rankSuggestions({
    entries,
    suggestions,
    now,
    swipes: [
      { id: 'recent-skip', action: 'skip', genres: ['Mystery'], at: now - 10 * DAY },
      { id: 'old-skip', action: 'skip', genres: ['Mystery'], at: now - (SKIP_COOLDOWN_DAYS + 5) * DAY },
      { id: 'added-swipe', action: 'add', genres: ['Horror'], author: 'H. Dusk', at: now - DAY },
    ],
  });

  const ids = ranked.map((x) => x.id);
  assert.equal(ids.includes('recent-skip'), false);
  assert.equal(ids.includes('old-skip'), true);
  assert.equal(ids.includes('dup-trash'), false);
  assert.equal(ids.includes('dup-private'), false);
  assert.equal(ids.includes('added-swipe'), false);
  assert.equal(ids.filter((id) => id === 'horror-boost' || id === 'horror-dup').length, 1);

  // One mild skip on Mystery leaves Mystery positive overall.
  const oneSkipProfile = buildTasteProfile(entries, {
    now,
    swipes: [{ id: 's1', action: 'skip', genres: ['Mystery'], at: now - DAY }],
  });
  assert.ok(oneSkipProfile.genres.get('mystery').weight > 0);
});

test('old 1-arg / minimal signatures remain backwards compatible', () => {
  const profile = buildTasteProfile(library);
  assert.equal(profile.totalLibrary, 3);
  const scored = scoreSuggestion({ id: 'x', title: 'New Sea', genres: ['Sea'] }, profile);
  assert.ok(scored.score > 0);
  const ranked = rankSuggestions({
    entries: library,
    suggestions: [{ id: 'x', title: 'New Sea', genres: ['Sea'], url: 'https://example.test/x' }],
  });
  assert.equal(ranked.length, 1);
  const pick = rankPickBackUp({ entries: library });
  assert.ok(Array.isArray(pick));
});
