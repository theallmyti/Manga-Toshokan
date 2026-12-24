// Tests for the guided tour: step order, advancing only on the expected action, Skip and Back, the fallback card,
// the sample card staying out of the store and the network, per-lesson progress and sign-out, entry points,
// real UI strings and selectors, and the callout never leaving the screen.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  LESSONS, SAMPLE_ID, TOUR_KEY, createProgress, createSample, createTour, holeFor, placeCallout, planQueue, routeClick,
} from '../../app/core/tour.js';
import { cardHTML } from '../../app/ui/card.js';

const ROOT = fileURLToPath(new URL('../..', import.meta.url));
/** Reads one repo file as text. */
const read = (file) => readFileSync(join(ROOT, file), 'utf8');

/** In-memory storage with the same get/set/remove shape the app uses. */
function memory() {
  const map = new Map();
  return { map, get: async (k) => map.get(k) ?? null, set: async (k, v) => { map.set(k, v); }, remove: async (k) => { map.delete(k); } };
}

/** Runs the engine through a lesson the way a user would, returning the ids visited. */
function walk(tour) {
  const seen = [];
  let guard = 0;
  while (tour.active && !tour.finished && guard++ < 200) {
    const s = tour.step();
    seen.push(s.id);
    if (s.action === 'tap') assert.equal(tour.perform('tap', s.expect.act).advanced, true);
    else if (s.action === 'swipe') assert.equal(tour.perform('swipe', s.expect.dir).advanced, true);
    else assert.equal(tour.next(), true);
  }
  return seen;
}

test('lessons: the seven lessons exist with real step counts and short words', () => {
  assert.deepEqual(LESSONS.map((l) => l.id), ['library', 'find', 'reading', 'updates', 'foryou', 'settings', 'profile']);
  for (const lesson of LESSONS) {
    for (const s of lesson.steps) {
      const words = s.title.trim().split(/\s+/).length;
      assert.ok(words >= 1 && words <= 5, `${lesson.id}/${s.id} title has ${words} words`);
      const sentences = (s.body.match(/[.!?](\s|$)/g) || []).length;
      assert.ok(sentences >= 1 && sentences <= 2, `${lesson.id}/${s.id} body has ${sentences} sentences`);
      if (s.action !== 'info') assert.ok(s.expect && s.praise, `${lesson.id}/${s.id} needs expect and praise`);
    }
  }
  const all = planQueue(null, { adult: true, usageSharing: true });
  assert.ok(all.reduce((n, l) => n + l.steps.length, 0) <= 32, 'a full tour stays short');
});

test('engine: steps run in order and the lesson is marked done at its end', async () => {
  const store = memory();
  const progress = createProgress(store);
  await progress.load();
  const tour = createTour({ progress });
  assert.equal(tour.start('library'), true);
  assert.deepEqual(walk(tour), LESSONS[0].steps.map((s) => s.id));
  assert.equal(tour.finished, true);
  await new Promise((r) => setImmediate(r));
  assert.equal(progress.isDone('library'), true);
  assert.equal(progress.isDone('find'), false);
});

test('engine: a tap step advances only on its own action, and Next does not skip it', () => {
  const tour = createTour();
  tour.start('library');
  assert.equal(tour.next(), true, 'the intro card is info');
  assert.equal(tour.step().id, 'plus');
  assert.equal(tour.canNext(), false);
  assert.equal(tour.next(), false);
  for (const wrong of ['set', 'edit', 'remove', 'filter', 'add', 'status']) {
    assert.equal(tour.perform('tap', wrong).advanced, false);
  }
  assert.equal(tour.perform('swipe', 'right').advanced, false);
  assert.equal(tour.step().id, 'plus');
  const res = tour.perform('tap', 'plus');
  assert.equal(res.advanced, true);
  assert.equal(res.praise, 'Nice. That saved your place.');
  assert.equal(tour.step().id, 'set');
});

test('engine: a swipe step wants the right direction; Next still works for people who cannot swipe', () => {
  const tour = createTour();
  tour.start('foryou');
  tour.perform('tap', 'tab');
  assert.equal(tour.step().id, 'right');
  assert.equal(tour.perform('swipe', 'left').advanced, false);
  assert.equal(tour.canNext(), true);
  assert.equal(tour.perform('swipe', 'right').advanced, true);
  assert.equal(tour.step().id, 'left');
});

test('engine: Skip ends without marking the open lesson; Back goes one step, across lessons too', async () => {
  const progress = createProgress(memory());
  await progress.load();
  const tour = createTour({ progress });
  tour.start(['library', 'find']);
  assert.equal(tour.hasPrev(), false);
  tour.next();
  assert.equal(tour.hasPrev(), true);
  assert.equal(tour.back(), true);
  assert.equal(tour.step().id, 'card');
  assert.equal(tour.back(), false, 'nothing before the first step');
});

test('engine: moving back from the first step of lesson two returns to the last step of lesson one', () => {
  const tour = createTour();
  tour.start(['library', 'find']);
  for (let i = 0; i < LESSONS[0].steps.length; i += 1) {
    const s = tour.step();
    if (s.action === 'tap') tour.perform('tap', s.expect.act); else tour.next();
  }
  assert.equal(tour.lesson().id, 'find');
  assert.equal(tour.back(), true);
  assert.equal(tour.lesson().id, 'library');
  assert.equal(tour.step().id, 'add');
});

test('engine: Skip tour stops at once and leaves the open lesson unticked', async () => {
  const progress = createProgress(memory());
  await progress.load();
  const tour = createTour({ progress });
  tour.start(['library']);
  tour.next();
  assert.equal(tour.isMidLesson(), true);
  assert.equal(tour.skip(), true);
  assert.equal(tour.active, false);
  assert.equal(tour.endedBy, 'skipped');
  assert.equal(progress.isDone('library'), false);
  assert.equal(tour.perform('tap', 'plus').advanced, false, 'nothing moves after Skip');
});

test('engine: the very first step is not mid-lesson, so Back leaves without asking', () => {
  const tour = createTour();
  tour.start('library');
  assert.equal(tour.isMidLesson(), false);
  tour.next();
  assert.equal(tour.isMidLesson(), true);
});

test('fallback: a missing target turns a tap step into an info card that Next can pass', () => {
  const tour = createTour();
  tour.start('library');
  tour.next();
  assert.equal(tour.step().action, 'tap');
  assert.equal(tour.canNext(), false);
  tour.setFallback(true);
  assert.equal(tour.fallback, true);
  assert.equal(tour.canNext(), true);
  assert.equal(tour.next(), true);
  assert.equal(tour.fallback, false, 'the next step starts fresh');
  assert.equal(tour.step().id, 'set');
});

test('conditional steps: the private tip only for 18+, the sharing step only with the flag', () => {
  const ids = (env) => planQueue(null, env).flatMap((l) => l.steps.map((s) => s.id));
  assert.equal(ids({}).includes('private'), false);
  assert.equal(ids({ adult: true }).includes('private'), true);
  assert.equal(ids({}).includes('share'), false);
  assert.equal(ids({ usageSharing: true }).includes('share'), true);
  assert.ok(planQueue(['nope']).length === LESSONS.length, 'unknown ids fall back to all lessons');
});

test('sample card: taps change only the sample object and its HTML is the real card with the sample id', () => {
  const sample = createSample(Date.UTC(2026, 11, 1));
  assert.equal(sample.entry().id, SAMPLE_ID);
  assert.equal(sample.entry().title, 'Sample series');
  assert.equal(sample.apply('plus'), 'Read through ch. 13');
  assert.equal(sample.chapter(), 13);
  assert.equal(sample.apply('set'), 'Read through ch. 14');
  assert.equal(sample.entry().newCount, 0);
  assert.equal(sample.apply('remove'), 'Moved to Trash (sample)');
  assert.equal(sample.gone(), true);
  assert.equal(sample.apply('edit'), '');
  sample.reset();
  assert.equal(sample.chapter(), 12);
  assert.equal(sample.gone(), false);
  const html = cardHTML(sample.entry());
  for (const needle of ['Sample series', `data-id="${SAMPLE_ID}"`, 'data-act="plus"', 'data-act="set"', 'data-act="edit"', 'data-act="remove"', 'data-act="status"', 'news-slot', '2 new chapters']) {
    assert.ok(html.includes(needle), `sample card has ${needle}`);
  }
});

test('sample card: every click on it is routed to the sample, whatever its action', () => {
  const step = LESSONS[0].steps[1];
  for (const act of ['plus', 'set', 'edit', 'remove', 'status', 'open', 'news']) {
    assert.equal(routeClick({ step, act, inSample: true, inTour: false, onTarget: true }), 'sample');
  }
});

test('click routing: the highlighted control advances, everything else is absorbed, the tour buttons work', () => {
  const step = LESSONS[0].steps[6];
  assert.equal(routeClick({ step, act: 'filter', inSample: false, inTour: false, onTarget: true }), 'advance');
  assert.equal(routeClick({ step, act: 'filter', inSample: false, inTour: false, onTarget: false }), 'block');
  assert.equal(routeClick({ step, act: 'add', inSample: false, inTour: false, onTarget: true }), 'block');
  assert.equal(routeClick({ step, act: 'tab', inSample: false, inTour: false, onTarget: false }), 'block');
  assert.equal(routeClick({ step: LESSONS[0].steps[0], act: 'plus', inSample: false, inTour: false, onTarget: true }), 'block', 'info steps never advance by tapping');
  assert.equal(routeClick({ step, act: '', inSample: false, inTour: true, onTarget: false }), 'tour');
});

test('safety: the tour code has no store, no network and no analytics', () => {
  for (const file of ['app/ui/tour.js', 'app/core/tour.js']) {
    const text = read(file);
    assert.equal(/(^|[^\w])store\./.test(text), false, `${file} must not call store.`);
    for (const banned of ['getStore', 'fetch(', 'XMLHttpRequest', 'sendBeacon', 'WebSocket', 'usage.record', "from '../data/", "from '../api"]) {
      assert.equal(text.includes(banned), false, `${file} must not contain ${banned}`);
    }
  }
  const ui = read('app/ui/tour.js');
  assert.match(ui, /window|addEventListener\('click', onClick, true\)/, 'clicks are caught before the app sees them');
  assert.ok(ui.includes('stopImmediatePropagation'));
});

test('progress: done ticks persist per lesson in one local key and load again', async () => {
  const store = memory();
  const a = createProgress(store);
  await a.load();
  await a.markDone('library');
  await a.markDone('reading');
  await a.markOffered();
  assert.equal(TOUR_KEY, 'ui:tour:v1');
  assert.deepEqual(JSON.parse(store.map.get(TOUR_KEY)), { done: { library: true, reading: true }, offered: true });
  const b = createProgress(store);
  await b.load();
  assert.deepEqual(b.doneIds().sort(), ['library', 'reading']);
  assert.equal(b.offered(), true);
  await b.reset();
  assert.deepEqual(b.doneIds(), []);
  assert.equal(b.offered(), false);
});

test('progress: corrupt or missing storage starts fresh and never throws', async () => {
  const bad = { get: async () => '{nope', set: async () => { throw new Error('full'); }, remove: async () => { throw new Error('x'); } };
  const p = createProgress(bad);
  await p.load();
  assert.deepEqual(p.doneIds(), []);
  await p.markDone('library');
  assert.equal(p.isDone('library'), true);
  await p.clear();
  const none = createProgress(null);
  await none.load();
  await none.markDone('find');
  assert.equal(none.isDone('find'), true);
});

test('sign-out: progress is cleared and the key removed, and start.js calls it in the sign-out path', async () => {
  const store = memory();
  const p = createProgress(store);
  await p.load();
  await p.markDone('library');
  assert.ok(store.map.has(TOUR_KEY));
  await p.clear();
  assert.equal(store.map.has(TOUR_KEY), false);
  assert.deepEqual(p.doneIds(), []);
  const start = read('app/start.js');
  const out = start.slice(start.indexOf('ui.onSignOut = async'));
  assert.ok(out.slice(0, out.indexOf('showLogin(')).includes('clearTourData'), 'sign-out clears the tour');
  assert.equal(JSON.stringify(store.map.get(TOUR_KEY) ?? '').includes('account'), false, 'no account data is kept');
});

test('entry points: offer after first run, Settings rows, Android Back, registered actions', () => {
  const first = read('app/screens/firstrun.js');
  assert.ok(first.includes('offerTour()'), 'first run offers the tour');
  assert.ok(/go\('library'\);\s+offerTour\(\)/.test(first), 'the offer follows the first Library screen');
  const settings = read('app/screens/settings.js');
  assert.ok(settings.includes("label: 'App tour'") && settings.includes("act: 'tourOpen'"));
  assert.ok(settings.includes("label: 'Reset tips'") && settings.includes("act: 'tourReset'"));
  const start = read('app/start.js');
  assert.ok(start.includes('registerTour()'));
  assert.ok(/if \(tourActive\(\)\) \{ requestLeave\(\); return true; \}/.test(start), 'Android Back closes the tour');
  const ui = read('app/ui/tour.js');
  for (const act of ['tourOpen', 'tourStart', 'tourAll', 'tourLesson', 'tourLater', 'tourReset']) assert.ok(ui.includes(`${act}(`), `${act} is registered`);
  assert.ok(ui.includes('Take a 2-minute tour?') && ui.includes("btn('tourStart', 'Start')") && ui.includes("btn('tourLater', 'Not now')"));
  assert.ok(ui.includes('Leave the tour?'));
  assert.ok(read('app/index.html').includes('styles/tour.css'));
});

test('real strings: every label a step names still exists in the screen code and in the step text', () => {
  let checked = 0;
  for (const lesson of LESSONS) {
    for (const s of lesson.steps) {
      for (const [file, text, shown = text] of s.refs) {
        assert.ok(read(file).includes(text), `${lesson.id}/${s.id}: "${text}" is gone from ${file}`);
        if (shown) assert.ok(`${s.title} ${s.body}`.includes(shown), `${lesson.id}/${s.id}: step text should mention "${shown}"`);
        checked += 1;
      }
    }
  }
  assert.ok(checked > 25);
});

test('real selectors: every target points at markup that still exists', () => {
  const source = ['app/index.html', 'app/ui/card.js', 'app/ui/tour.js', ...['library', 'foryou', 'settings', 'account', 'profile-usage', 'usage-share-ui', 'updates'].map((n) => `app/screens/${n}.js`)]
    .map(read).join('\n');
  let checked = 0;
  for (const lesson of LESSONS) {
    for (const s of lesson.steps) {
      if (!s.target) continue;
      for (const m of s.target.matchAll(/\[data-(?:act|tab)="([^"]+)"\]|#([\w-]+)|\[(data-[\w-]+)\]|\[aria-label="([^"]+)"\]|\.([\w-]+)/g)) {
        const token = m[1] || m[2] || m[3] || m[4] || m[5];
        assert.ok(source.includes(token), `${lesson.id}/${s.id}: ${token} not found in the app markup`);
        checked += 1;
      }
    }
  }
  assert.ok(checked > 20);
});

test('layout: the callout always stays inside the screen, clear of the bars, on phones and tablets', () => {
  const sizes = [{ w: 320, h: 568 }, { w: 360, h: 780 }, { w: 412, h: 915 }, { w: 800, h: 1100 }, { w: 915, h: 412 }];
  const safe = { t: 28, r: 0, b: 24, l: 0 };
  for (const vp of sizes) {
    const card = { w: Math.min(360, vp.w - 24), h: 210 };
    for (let top = 0; top <= vp.h - 40; top += 37) {
      for (const left of [0, 10, vp.w / 2 - 40, vp.w - 80]) {
        const rect = { left, top, width: 80, height: 60 };
        const p = placeCallout({ rect, vp, safe, card });
        assert.ok(p.left >= 12 && p.left + card.w <= vp.w - 12 + 0.01, `${vp.w}x${vp.h} horizontal at ${left},${top}`);
        assert.ok(p.top >= safe.t + 64 - 0.01, `${vp.w}x${vp.h} clear of the top at ${top}`);
        assert.ok(p.top + card.h <= vp.h - safe.b + 0.01 || p.side === 'over' && p.top + card.h <= vp.h, `${vp.w}x${vp.h} bottom at ${top}`);
      }
    }
    const mid = placeCallout({ rect: null, vp, safe, card });
    assert.equal(mid.side, 'center');
    assert.ok(mid.top >= safe.t + 64 && mid.top + card.h <= vp.h - safe.b);
  }
});

test('layout: it goes below when there is room, above when the control sits low, and the hole stays on screen', () => {
  const vp = { w: 400, h: 800 };
  const card = { w: 340, h: 200 };
  assert.equal(placeCallout({ rect: { left: 20, top: 100, width: 100, height: 50 }, vp, card }).side, 'below');
  assert.equal(placeCallout({ rect: { left: 20, top: 700, width: 100, height: 50 }, vp, card }).side, 'above');
  const hole = holeFor({ left: -10, top: 790, width: 100, height: 40 }, vp);
  assert.ok(hole.left >= 0 && hole.top >= 0 && hole.left + hole.width <= vp.w && hole.top + hole.height <= vp.h);
});
