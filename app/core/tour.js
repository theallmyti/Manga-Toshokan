// The guided tour as plain data and logic: lessons and steps, the step engine, per-lesson progress,
// the sample series and where the callout card sits. No screen, no store, no network.
// Used by ui/tour.js (draws it), screens/settings.js (entry rows) and tests/ui/tour.test.mjs.

/** Local key for the tour progress. It holds no account data and is removed on sign-out (N10). */
export const TOUR_KEY = 'ui:tour:v1';
export const SAMPLE_ID = 'tour-sample';

/**
 * Lessons. A step is { id, screen, target, title, body, action, expect, praise, passThrough, sample, when, refs }.
 *  - screen: the screen the step needs (the tour opens it). Panels are never opened by the tour.
 *  - target: CSS selector of the real control, or null for a card that is centred on purpose.
 *  - action: 'tap' (the real control must be tapped), 'swipe' (a drag on the highlighted card) or 'info' (Next).
 *  - expect: { kind: 'tap', act } or { kind: 'swipe', dir }. Only this advances a tap or swipe step.
 *  - passThrough: the tap really happens (it only moves between screens). Otherwise the tour absorbs it.
 *  - sample: the step needs the marked SAMPLE card on Library.
 *  - when: 'adult' or 'usageSharing' keeps the step out unless that is true.
 *  - refs: [file, text, shown] triples naming real UI strings. A test checks `text` is still in `file` and that the
 *    step's own words contain `shown` (default `text`; '' skips that second check).
 */
export const LESSONS = [
  {
    id: 'library',
    title: 'Library basics',
    summary: 'The card, +1, Set, status, Edit, Delete, Filter and Add',
    steps: [
      { id: 'card', screen: 'library', sample: true, target: '[data-tour-sample]', action: 'info', title: 'Your cards',
        body: 'Each card shows the cover, the chapter you have read through, its status and any new chapters. This one is a sample.',
        refs: [['app/ui/card.js', 'Read through ch.', '']] },
      { id: 'plus', screen: 'library', sample: true, target: '[data-tour-sample] [data-act="plus"]', action: 'tap', expect: { kind: 'tap', act: 'plus' },
        title: 'Tap +1', body: 'Tap +1 after each chapter you read. Undo +1 takes back a wrong tap.',
        praise: 'Nice. That saved your place.', refs: [['app/ui/card.js', '+1']] },
      { id: 'set', screen: 'library', sample: true, target: '[data-tour-sample] [data-act="set"]', action: 'tap', expect: { kind: 'tap', act: 'set' },
        title: 'Jump with Set', body: 'Set takes you to any chapter, with minus and plus. Try it now.',
        praise: 'Caught up. Set is great after a binge.', refs: [['app/ui/card.js', 'Set']] },
      { id: 'status', screen: 'library', sample: true, target: '[data-tour-sample] [data-act="status"]', action: 'tap', expect: { kind: 'tap', act: 'status' },
        title: 'Change the status', body: 'Reading, On break, Season ended, Completed or Cancelled. Finished series stay in your library.',
        praise: 'Good. Filters use this status.', refs: [['app/core/status.js', 'On break'], ['app/core/status.js', 'Season ended']] },
      { id: 'edit', screen: 'library', sample: true, target: '[data-tour-sample] [data-act="edit"]', action: 'tap', expect: { kind: 'tap', act: 'edit' },
        title: 'Edit details', body: 'Edit changes the title, link, cover and sites for a series.',
        praise: 'Right. Your own link is never overwritten.', refs: [['app/ui/card.js', 'Edit']] },
      { id: 'delete', screen: 'library', sample: true, target: '[data-tour-sample] [data-act="remove"]', action: 'tap', expect: { kind: 'tap', act: 'remove' },
        title: 'Delete is safe', body: 'Delete names the series and waits 30 days in Trash. Settings, Trash brings it back.',
        praise: 'Safe to try. Nothing real was touched.', refs: [['app/ui/card.js', 'Delete'], ['app/screens/settings.js', 'Trash']] },
      { id: 'filter', screen: 'library', target: '[data-act="filter"]', action: 'tap', expect: { kind: 'tap', act: 'filter' },
        title: 'Filter and sort', body: 'Narrow the list by status or new chapters, and sort it.',
        praise: 'That is how you find a series fast.', refs: [['app/screens/library.js', 'Filter and sort']] },
      { id: 'add', screen: 'library', target: '#screen [data-act="add"]', action: 'tap', expect: { kind: 'tap', act: 'add' },
        title: 'Add a series', body: 'Paste the reading-site link and the cover, title and details fill in.',
        praise: 'You will use this one a lot.', refs: [['app/screens/library.js', 'Add a series']] },
    ],
  },
  {
    id: 'find',
    title: 'Find and add',
    summary: 'Search, pasting a link and autofill',
    steps: [
      { id: 'search', screen: 'library', target: '#searchOpen', action: 'tap', expect: { kind: 'tap', act: 'searchOpen' },
        title: 'Search', body: 'Search finds series by title, genre or status. Results sit above the keyboard.',
        praise: 'Quick to reach from anywhere.', refs: [['app/index.html', 'aria-label="Search"', 'Search']] },
      { id: 'paste', screen: 'library', target: '#screen [data-act="add"]', action: 'tap', expect: { kind: 'tap', act: 'add' },
        title: 'Paste a link', body: 'In Add a series, paste the link from your reading site. You type the chapter you are on.',
        praise: 'One link is enough.', refs: [['app/screens/library.js', 'Add a series']] },
      { id: 'sure', screen: 'library', target: null, action: 'info', title: 'It never guesses silently',
        body: 'If a match is uncertain, you are asked before anything is saved.', refs: [] },
      { id: 'private', screen: 'library', target: null, action: 'info', when: 'adult', title: 'A private place',
        body: 'Open Search, type two dots, and press the search key. Your phone’s lock and a Private PIN protect it.', refs: [] },
    ],
  },
  {
    id: 'reading',
    title: 'Reading',
    summary: 'Open a series, Mark as read, Open series in',
    steps: [
      { id: 'open', screen: 'library', sample: true, target: '[data-tour-sample] .open', action: 'tap', expect: { kind: 'tap', act: 'open' },
        title: 'Tap a card to read', body: 'Tap the title to open the series in the reader built into the app.',
        praise: 'That opens the link you saved.', refs: [['app/ui/card.js', 'data-act="open"', '']] },
      { id: 'mark', screen: 'library', target: null, action: 'info', title: 'Mark as read',
        body: 'In the reader a chip says Mark as read when you pass your saved chapter. One tap saves it.',
        refs: [['app/core/reader-tracking.js', 'Mark as read']] },
      { id: 'openin', screen: 'library', target: null, action: 'info', title: 'Open series in',
        body: 'Prefer your phone browser? Settings, Open series in, switches between In the app and Phone browser.',
        refs: [['app/screens/settings.js', 'Open series in'], ['app/screens/settings.js', 'Phone browser']] },
    ],
  },
  {
    id: 'updates',
    title: 'Updates',
    summary: 'What the check does and what new chapters mean',
    steps: [
      { id: 'tab', screen: 'library', target: '#tabs [data-tab="updates"]', action: 'tap', expect: { kind: 'tap', act: 'tab' },
        title: 'Updates', body: 'Updates lists series with new chapters. Check now looks at your reading sites for newer ones.',
        praise: 'It checks about every three hours too.', refs: [['app/screens/updates.js', 'Check now']] },
      { id: 'new', screen: 'library', sample: true, target: '[data-tour-sample] .news-slot', action: 'info', title: 'New chapters',
        body: 'New chapters means the site has more than you have read. Tap the line to open the site that has it.',
        refs: [['app/core/chapters.js', 'new chapter', '']] },
    ],
  },
  {
    id: 'foryou',
    title: 'For You',
    summary: 'Swipe right to add, left to skip',
    steps: [
      { id: 'tab', screen: 'library', target: '#tabs [data-tab="foryou"]', action: 'tap', expect: { kind: 'tap', act: 'tab' }, passThrough: true,
        title: 'For You', body: 'New series picked from your library. Open it.',
        praise: 'Welcome to For You.', refs: [['app/screens/foryou.js', 'For You']] },
      { id: 'right', screen: 'foryou', target: '[data-swipe]', action: 'swipe', expect: { kind: 'swipe', dir: 'right' },
        title: 'Swipe right to add', body: 'Drag the card to the right to add it. This is only practice.',
        praise: 'Added. That is the whole idea.', refs: [] },
      { id: 'left', screen: 'foryou', target: '[data-swipe]', action: 'swipe', expect: { kind: 'swipe', dir: 'left' },
        title: 'Swipe left to skip', body: 'Drag it left if you are not interested. Undo brings it back.',
        praise: 'Skipped. It teaches your picks.', refs: [] },
      { id: 'mode', screen: 'foryou', target: '[aria-label="Where suggestions come from"]', action: 'info', title: 'Library match or AI picks',
        body: 'Library match works with no setup. AI picks needs your own key in Settings.',
        refs: [['app/screens/foryou.js', 'Library match'], ['app/screens/foryou.js', 'AI picks']] },
    ],
  },
  {
    id: 'settings',
    title: 'Settings and Privacy',
    summary: 'Backup, privacy, usage switch, updates',
    steps: [
      { id: 'tab', screen: 'library', target: '#tabs [data-tab="settings"]', action: 'tap', expect: { kind: 'tap', act: 'tab' },
        title: 'Settings', body: 'Appearance, Bar & vibration, Notifications, Reading sites, Suggestions, Statistics and more live here.',
        praise: 'Everything has a place.', refs: [['app/screens/settings.js', 'Appearance'], ['app/screens/settings.js', 'Reading sites']] },
      { id: 'backup', screen: 'backup', target: '[data-settings-controls]', action: 'info', title: 'Backup file',
        body: 'Save your library to a file and restore it later. Do it before changing phones.', refs: [['app/screens/settings.js', 'Backup file']] },
      { id: 'privacy', screen: 'privacy', target: '[data-settings-controls] .block', action: 'info', title: 'Privacy',
        body: 'This page says what stays on your phone and what is kept in your account.', refs: [['app/screens/settings.js', 'Privacy']] },
      { id: 'usage', screen: 'privacy', target: '[data-act="usageToggle"]', action: 'info', title: 'What I use most',
        body: 'This switch counts taps on this phone only, so Profile can show what you use most. Nothing is sent.',
        refs: [['app/screens/profile-usage.js', 'What I use most']] },
      { id: 'share', screen: 'privacy', target: '[data-act="usageSharePreview"]', action: 'info', when: 'usageSharing', title: 'See what would be sent',
        body: 'Sharing is off until you say yes. This button shows the exact anonymous counts first.',
        refs: [['app/screens/usage-share-ui.js', 'See what would be sent']] },
      { id: 'update', screen: 'library', target: null, action: 'info', title: 'Check for updates',
        body: 'Settings, Check for updates looks for a newer version. It asks before it downloads anything.',
        refs: [['app/screens/settings.js', 'Check for updates']] },
    ],
  },
  {
    id: 'profile',
    title: 'Profile',
    summary: 'What I use most',
    steps: [
      { id: 'usage', screen: 'account', target: '.profile-section', action: 'info', title: 'What I use most',
        body: 'Your Profile shows which screens and buttons you use, built from taps counted on this phone.',
        refs: [['app/screens/profile-usage.js', 'What I use most']] },
      { id: 'edit', screen: 'account', target: '[data-act="editProfile"]', action: 'info', title: 'Edit profile',
        body: 'Change your name, username and photo here.', refs: [['app/screens/account.js', 'Edit profile']] },
    ],
  },
];

/** Reads the lesson list for the current user, dropping steps whose `when` is not true. */
export function planLesson(lesson, env = {}) {
  return { ...lesson, steps: lesson.steps.filter((s) => !s.when || env[s.when] === true) };
}

/** Turns lesson ids into the lessons to run now; an unknown id is ignored and an empty list falls back to all. */
export function planQueue(ids, env = {}, lessons = LESSONS) {
  const wanted = Array.isArray(ids) ? ids : (ids ? [ids] : []);
  const picked = wanted.map((id) => lessons.find((l) => l.id === id)).filter(Boolean);
  return (picked.length ? picked : lessons).map((l) => planLesson(l, env)).filter((l) => l.steps.length);
}

/** Per-lesson progress kept in one small local value. `storage` is { get, set, remove } or null; failures never throw. */
export function createProgress(storage = null) {
  let data = { done: {}, offered: false };
  let loaded = false;
  /** Writes quietly. A phone without storage still tours; it just forgets. */
  const save = async () => { try { await storage?.set?.(TOUR_KEY, JSON.stringify(data)); } catch { /* optional */ } };
  return {
    /** Loads once; corrupt or missing text means a fresh start. */
    async load() {
      if (loaded) return data;
      loaded = true;
      try {
        const raw = await storage?.get?.(TOUR_KEY);
        const parsed = raw ? JSON.parse(raw) : null;
        if (parsed && typeof parsed === 'object') data = { done: { ...(parsed.done || {}) }, offered: parsed.offered === true };
      } catch { /* start fresh */ }
      return data;
    },
    isDone: (id) => data.done[id] === true,
    doneIds: () => Object.keys(data.done).filter((k) => data.done[k]),
    offered: () => data.offered === true,
    async markDone(id) { data.done[id] = true; await save(); },
    async markOffered() { data.offered = true; await save(); },
    /** Reset tips: the ticks go, the offer can show again. */
    async reset() { data = { done: {}, offered: false }; await save(); },
    /** Sign-out: forgets everything in memory and removes the key (N10). */
    async clear() { data = { done: {}, offered: false }; loaded = false; try { await storage?.remove?.(TOUR_KEY); } catch { /* optional */ } },
  };
}

/**
 * The step engine. Order is fixed by the queue. A tap or swipe step advances only through perform() with the
 * expected action; Next works for info steps, for swipe steps (so TalkBack users are not stuck) and when the
 * target could not be found (fallback). Skip ends without marking the open lesson done.
 */
export function createTour({ lessons = LESSONS, env = {}, progress = null, onChange = () => {} } = {}) {
  let queue = [];
  let li = 0;
  let si = 0;
  let active = false;
  let finished = false;
  let fallback = false;
  let ended = null;
  const total = () => queue.reduce((n, l) => n + l.steps.length, 0);
  const before = () => queue.slice(0, li).reduce((n, l) => n + l.steps.length, 0) + si;
  const step = () => (active && queue[li] ? queue[li].steps[si] : null);
  const emit = () => onChange(api);

  /** Moves past the end of a lesson: mark it done, then open the next lesson or finish. */
  function completeLesson() {
    const lesson = queue[li];
    progress?.markDone(lesson.id);
    if (li < queue.length - 1) { li += 1; si = 0; } else { finished = true; }
  }

  /** Goes to the next step, or finishes the lesson when this was its last step. */
  function forward() {
    fallback = false;
    if (si + 1 >= queue[li].steps.length) completeLesson(); else si += 1;
    emit();
  }

  const api = {
    /** Starts the given lesson ids (or all). Returns false when nothing can run. */
    start(ids) {
      queue = planQueue(ids, env, lessons);
      if (!queue.length) return false;
      li = 0; si = 0; active = true; finished = false; fallback = false; ended = null;
      emit();
      return true;
    },
    get active() { return active; },
    get finished() { return finished; },
    get endedBy() { return ended; },
    get fallback() { return fallback; },
    lesson: () => (active ? queue[li] : null),
    step,
    /** n of N for the progress bar over everything queued. */
    progress: () => ({ n: finished ? total() : before() + 1, total: total() }),
    isMidLesson: () => active && !finished && si > 0,
    hasPrev: () => active && !finished && (si > 0 || li > 0),
    /** Is Next allowed on the current step? */
    canNext() {
      const s = step();
      return Boolean(s) && !finished && (s.action !== 'tap' || fallback);
    },
    /** The target is missing, so a tap step turns into an info card. */
    setFallback(on) { if (fallback !== Boolean(on)) { fallback = Boolean(on); emit(); } },
    /** The user did something. Advances only when it is exactly what the step expects. Returns { advanced, praise }. */
    perform(kind, key) {
      const s = step();
      if (!s || finished || s.action === 'info' || !s.expect) return { advanced: false };
      const ok = s.expect.kind === kind && (kind === 'tap' ? s.expect.act === key : s.expect.dir === key);
      if (!ok) return { advanced: false };
      const praise = s.praise || '';
      forward();
      return { advanced: true, praise };
    },
    /** Next button. Returns false when this step must be done for real. */
    next() {
      if (!api.canNext()) return false;
      forward();
      return true;
    },
    back() {
      if (!api.hasPrev()) return false;
      fallback = false;
      if (si > 0) si -= 1; else { li -= 1; si = queue[li].steps.length - 1; }
      emit();
      return true;
    },
    /** Skip tour or Leave: ends now. Lessons already finished keep their tick. */
    skip() { if (!active) return false; active = false; ended = 'skipped'; emit(); return true; },
    /** The final card was dismissed. */
    close() { if (!active) return false; active = false; ended = finished ? 'done' : 'closed'; emit(); return true; },
    /** What to suggest on the final card: the first lesson not ticked yet, or null. */
    nextLesson: () => lessons.find((l) => !(progress?.isDone(l.id)) && !queue.some((q) => q.id === l.id)) || null,
  };
  return api;
}

/** The sample series for the tour. It lives only in this object and in the page; it is never saved or sent anywhere. `now` is passed in. */
export function createSample(now) {
  const base = () => ({ chapter: 12, highest: 14, gone: false });
  let s = base();
  return {
    /** The entry the real card builder draws. newCount and check are explicit so no check is ever invented. */
    entry() {
      const left = Math.max(0, s.highest - s.chapter);
      return {
        id: SAMPLE_ID, title: 'Sample series', url: '', cover: '', status: 'reading', chapter: s.chapter, highest: s.highest,
        newCount: left, sources: [{ site: 'Sample site', chapter: s.highest, checkedAt: now - 3600000 }],
      };
    },
    /** What a tap on the sample card does to the sample only. Returns a short note, or '' when nothing changes. */
    apply(act) {
      if (act === 'plus') { s.chapter += 1; return `Read through ch. ${s.chapter}`; }
      if (act === 'set') { s.chapter = s.highest; return `Read through ch. ${s.chapter}`; }
      if (act === 'remove') { s.gone = true; return 'Moved to Trash (sample)'; }
      return '';
    },
    gone: () => s.gone,
    chapter: () => s.chapter,
    reset() { s = base(); },
  };
}

/**
 * What a click does while the tour is on.
 *  'sample'  the click is on the sample card: handle it on the sample only, never the real action
 *  'advance' the highlighted real control was tapped: advance (a passThrough tap also really runs)
 *  'block'   anything else on the page: absorbed
 *  'tour'    the tour's own buttons
 */
export function routeClick({ step, act, inSample, inTour, onTarget }) {
  if (inTour) return 'tour';
  if (inSample) return 'sample';
  if (step && step.action === 'tap' && onTarget && step.expect?.act === act) return 'advance';
  return 'block';
}

/**
 * Where the callout card goes. Everything is in CSS pixels. Returns { left, top, side } and always keeps the card
 * inside the visible area, clear of the status bar, the progress bar at the top and the gesture bar.
 *  rect: the highlighted box or null; vp: { w, h }; safe: { t, r, b, l }; card: { w, h }.
 */
export function placeCallout({ rect, vp, safe = { t: 0, r: 0, b: 0, l: 0 }, card, top = 64, gap = 12, edge = 12 }) {
  const minTop = safe.t + top;
  const maxTop = Math.max(minTop, vp.h - safe.b - card.h - edge);
  const minLeft = safe.l + edge;
  const maxLeft = Math.max(minLeft, vp.w - safe.r - card.w - edge);
  const clamp = (v, lo, hi) => Math.min(Math.max(v, lo), hi);
  if (!rect) return { left: clamp((vp.w - card.w) / 2, minLeft, maxLeft), top: clamp((vp.h - card.h) / 2, minTop, maxTop), side: 'center' };
  const left = clamp(rect.left + rect.width / 2 - card.w / 2, minLeft, maxLeft);
  const below = rect.top + rect.height + gap;
  const above = rect.top - gap - card.h;
  if (below + card.h <= vp.h - safe.b - edge) return { left, top: Math.max(below, minTop), side: 'below' };
  if (above >= minTop) return { left, top: above, side: 'above' };
  return { left, top: maxTop, side: 'over' };
}

/** The padded, rounded highlight for a target box, kept inside the screen. Returns { left, top, width, height }. */
export function holeFor(rect, vp, pad = 6) {
  const left = Math.max(0, rect.left - pad);
  const top = Math.max(0, rect.top - pad);
  const right = Math.min(vp.w, rect.left + rect.width + pad);
  const bottom = Math.min(vp.h, rect.top + rect.height + pad);
  return { left, top, width: Math.max(0, right - left), height: Math.max(0, bottom - top) };
}
