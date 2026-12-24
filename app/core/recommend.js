// For You recommendation formula: decayed taste profile, skip cooldowns, cold start, MMR diversity, and seeded exploration.
// Pure core rules used by For You screen; no screen, storage, or network access.

import { plain } from './search.js';

const DAY_MS = 86_400_000;

export const TASTE_HALF_LIFE_DAYS = 24;
export const SKIP_COOLDOWN_DAYS = 90;
export const COLD_START_THRESHOLD = 5;
export const MMR_LAMBDA = 0.7;
export const COLD_START_MMR_LAMBDA = 0.55;
export const MMR_POOL_SIZE = 50;
export const MMR_REPEAT_FACTOR = 1.2;
export const EXPLORATION_INTERVAL = 5;
export const DEFAULT_BATCH_SIZE = 20;

const SKIP_GENRE_PENALTY = 0.9;
const SKIP_AUTHOR_PENALTY = 1.0;
const SKIP_SITE_PENALTY = 0.15;
const SWIPE_ADD_WEIGHT = 1.4;
const TRACKING_QUERY = /^(?:utm_.*|fbclid|gclid|dclid|msclkid|mc_cid|mc_eid|igshid)$/i;

const STATUS_WEIGHT = {
  completed: 1.4,
  reading: 1.2,
  season_ended: 1.1,
  on_break: 0.7,
  cancelled: 0.4,
};

/** Returns a safe normalized lookup key for a genre, author, site, or title. */
function keyOf(text) {
  return plain(String(text ?? ''));
}

/** True when an entry is public and not in Trash, so private or deleted items never leak into recommendations. */
function isPublicActive(entry) {
  return Boolean(entry) && !entry.private && entry.trashedAt == null;
}

/** Normalizes a URL for comparison while keeping query values and paths that identify different series. */
function cleanUrl(url) {
  const text = String(url ?? '').trim();
  try {
    const page = new URL(text);
    if (page.protocol === 'https:' || page.protocol === 'http:') {
      for (const name of [...page.searchParams.keys()]) {
        if (TRACKING_QUERY.test(name)) page.searchParams.delete(name);
      }
      page.searchParams.sort();
      return `${page.origin}${page.pathname.replace(/\/+$/, '')}${page.search}${page.hash}`;
    }
  } catch { /* Old records can have an incomplete address. */ }
  return text.replace(/\/+$/, '').toLowerCase();
}

/** Computes exponential recency decay (0..1]; defaults to 1 when clock or signal timestamp is absent. */
export function recencyDecay(timestamp, now, halfLifeDays = TASTE_HALF_LIFE_DAYS) {
  const ts = Number(timestamp);
  const ref = Number(now);
  if (!(ref > 0) || !(ts > 0) || !(halfLifeDays > 0)) return 1;
  const days = Math.max(0, (ref - ts) / DAY_MS);
  return Math.exp((-Math.LN2 * days) / halfLifeDays);
}

/** Returns the best interaction timestamp on a library entry or swipe feedback record. */
function signalTimestamp(item) {
  for (const field of ['lastReadAt', 'swipedAt', 'at', 'timestamp', 'updatedAt', 'addedAt']) {
    const val = Number(item?.[field]);
    if (Number.isFinite(val) && val > 0) return val;
  }
  return 0;
}

/** Computes how strongly one public library entry shapes the user's taste profile, with chapter diminishing returns and decay. */
function entryEngagement(entry, now = 0, halfLifeDays = TASTE_HALF_LIFE_DAYS) {
  const statusFactor = STATUS_WEIGHT[entry.status] ?? 1.0;
  const chapters = Math.max(0, Number(entry.chapter) || 0);
  const readFactor = 1 + Math.min(3, Math.log10(1 + chapters));
  const decay = recencyDecay(signalTimestamp(entry), now, halfLifeDays);
  return statusFactor * readFactor * decay;
}

/** Classifies a swipe history record into 'add', 'skip', or '' when unrecognized or private. */
function swipeActionOf(item) {
  if (!item || item.private) return '';
  const act = String(item.action ?? item.direction ?? '').toLowerCase();
  if (act === 'add' || act === 'right' || act === 'like') return 'add';
  if (act === 'skip' || act === 'left' || act === 'dislike') return 'skip';
  return '';
}

/** Adds positive taste weight for genres, author, and site from one library entry or positive swipe. */
function addPositiveSignals(target, item, weight, { siteBoost = 0.5 } = {}) {
  const { genres, authors, sites } = target;
  for (const rawGenre of item.genres ?? []) {
    const k = keyOf(rawGenre);
    if (!k) continue;
    const prev = genres.get(k) || { weight: 0, label: String(rawGenre).trim(), topTitle: '', topWeight: -1 };
    const topBetter = weight > prev.topWeight && typeof item.title === 'string' && item.title.trim();
    genres.set(k, {
      weight: prev.weight + weight,
      label: prev.label || String(rawGenre).trim(),
      topTitle: topBetter ? item.title.trim() : prev.topTitle,
      topWeight: topBetter ? weight : prev.topWeight,
    });
  }

  const authorKey = keyOf(item.author);
  if (authorKey) {
    const prev = authors.get(authorKey) || { weight: 0, label: String(item.author).trim() };
    authors.set(authorKey, { weight: prev.weight + weight * 1.1, label: prev.label });
  }

  const siteKey = keyOf(item.site);
  if (siteKey) sites.set(siteKey, (sites.get(siteKey) ?? 0) + siteBoost);
}

/** Applies mild negative taste penalties for a skipped or disliked series, decayed by recency. */
function addNegativeSignals(target, item, decay) {
  const { genres, authors, sites } = target;
  for (const rawGenre of item.genres ?? []) {
    const k = keyOf(rawGenre);
    if (!k) continue;
    const prev = genres.get(k) || { weight: 0, label: String(rawGenre).trim(), topTitle: '', topWeight: -1 };
    genres.set(k, { ...prev, weight: prev.weight - SKIP_GENRE_PENALTY * decay });
  }
  const authorKey = keyOf(item.author);
  if (authorKey) {
    const prev = authors.get(authorKey) || { weight: 0, label: String(item.author).trim() };
    authors.set(authorKey, { ...prev, weight: prev.weight - SKIP_AUTHOR_PENALTY * decay });
  }
  const siteKey = keyOf(item.site);
  if (siteKey) sites.set(siteKey, (sites.get(siteKey) ?? 0) - SKIP_SITE_PENALTY * decay);
}

/** Builds a decayed genre, author, and site taste profile from public library entries, swipes, and negative feedback. */
export function buildTasteProfile(entries = [], { sites = [], disliked = [], swipes = [], now = 0, halfLifeDays = TASTE_HALF_LIFE_DAYS } = {}) {
  const genres = new Map();
  const authors = new Map();
  const siteWeights = new Map();
  const target = { genres, authors, sites: siteWeights };
  const ownedIds = new Set();
  let totalLibrary = 0;

  for (const entry of entries) {
    if (!isPublicActive(entry)) continue;
    totalLibrary += 1;
    if (entry.id) ownedIds.add(entry.id);
    const weight = entryEngagement(entry, now, halfLifeDays);
    const decay = recencyDecay(signalTimestamp(entry), now, halfLifeDays);
    addPositiveSignals(target, entry, weight, { siteBoost: 0.5 * decay });
  }

  for (const site of sites ?? []) {
    const siteKey = keyOf(site?.name);
    if (siteKey) siteWeights.set(siteKey, (siteWeights.get(siteKey) ?? 0) + 0.8);
  }

  for (const swipe of swipes ?? []) {
    const action = swipeActionOf(swipe);
    if (!action) continue;
    const decay = recencyDecay(signalTimestamp(swipe), now, halfLifeDays);
    if (action === 'add') {
      if (swipe.id && ownedIds.has(swipe.id)) continue;
      addPositiveSignals(target, swipe, SWIPE_ADD_WEIGHT * decay, { siteBoost: 0.35 * decay });
    } else if (action === 'skip') {
      addNegativeSignals(target, swipe, decay);
    }
  }

  for (const feedback of disliked ?? []) {
    if (!feedback || feedback.private) continue;
    const decay = recencyDecay(signalTimestamp(feedback), now, halfLifeDays);
    addNegativeSignals(target, feedback, decay);
  }

  return { genres, authors, sites: siteWeights, totalLibrary };
}

/** Checks freshness signals for a candidate: recent launch (<= 14 days) and early chapter run (<= 10 chapters). */
function freshnessInfo(candidate, now = 0) {
  const latestSource = candidate?.sources?.[0];
  const latestChapter = Number(latestSource?.chapter);
  const launchedAt = Number(candidate?.launchedAt ?? latestSource?.checkedAt ?? 0);
  const isRecentLaunch = now > 0 && launchedAt > 0 && launchedAt <= now && now - launchedAt <= 14 * DAY_MS;
  const isEarlyRun = Number.isFinite(latestChapter) && latestChapter > 0 && latestChapter <= 10;
  return { isRecentLaunch, isEarlyRun, isFresh: isRecentLaunch || isEarlyRun };
}

/** Formats a concise, accurate explanation from the signals that drove a pick. */
function buildWhy(candidate, match) {
  if (typeof candidate.why === 'string' && candidate.why.trim()) return candidate.why.trim();
  if (match.isWildcard) {
    if (match.unseenGenres.length && match.isFresh && candidate.site) {
      return `Fresh on ${candidate.site}: explore ${match.unseenGenres.slice(0, 2).join(' and ')}.`;
    }
    if (match.unseenGenres.length) {
      return `Wildcard pick: explore ${match.unseenGenres.slice(0, 2).join(' and ')}.`;
    }
    if (match.isFresh) {
      return `Fresh launch${candidate.site ? ` on ${candidate.site}` : ''} to try something new.`;
    }
    return 'Wildcard pick to broaden your mix.';
  }
  if (match.bestAuthor) return `By ${match.bestAuthor}, an author in your library.`;
  if (match.matchedGenres.length && match.topTitle) {
    return `${match.matchedGenres.slice(0, 2).join(' and ')}, like ${match.topTitle}.`;
  }
  if (match.matchedGenres.length) return `Matches your ${match.matchedGenres.slice(0, 2).join(', ')} reads.`;
  if (match.siteMatched && candidate.site) {
    return match.isFresh ? `Fresh launch on ${candidate.site}, one of your sites.` : `On ${candidate.site}, one of your sites.`;
  }
  if (match.communityMatched && match.isFresh) return 'Popular fresh launch to check out.';
  if (match.communityMatched) return 'Popular pick across readers.';
  if (match.isFresh) return `Newly launched${candidate.site ? ` on ${candidate.site}` : ''} to try.`;
  const cleanGenres = (candidate.genres ?? []).map((g) => String(g || '').trim()).filter(Boolean);
  if (cleanGenres.length) return `Explore ${cleanGenres.slice(0, 2).join(' and ')}.`;
  return 'Something new to check out.';
}

/** Scores one discovery candidate against a taste profile. Returns { score, reasons, why }. */
export function scoreSuggestion(candidate, profile, { now = 0 } = {}) {
  if (!candidate) return { score: 0, reasons: [], why: '' };
  const seenGenres = new Set();
  let rawGenreScore = 0;
  let bestGenreWeight = 0;
  let topTitle = '';
  const matchedGenres = [];
  const unseenGenres = [];

  for (const rawGenre of candidate.genres ?? []) {
    const k = keyOf(rawGenre);
    if (!k || seenGenres.has(k)) continue;
    seenGenres.add(k);
    const label = String(rawGenre).trim();
    const info = profile.genres.get(k);
    if (!info) {
      if (label) unseenGenres.push(label);
      continue;
    }
    rawGenreScore += info.weight;
    if (info.weight > 0) {
      matchedGenres.push(info.label);
      if (info.weight > bestGenreWeight && info.topTitle) {
        bestGenreWeight = info.weight;
        topTitle = info.topTitle;
      }
    } else if (info.weight === 0 && label) {
      unseenGenres.push(label);
    }
  }

  const coldStart = (profile.totalLibrary ?? 0) < COLD_START_THRESHOLD;
  const tasteScale = coldStart ? Math.max(0.4, (profile.totalLibrary ?? 0) / COLD_START_THRESHOLD) : 1;
  const signalBoost = coldStart ? 1.5 : 1;

  const genreDiv = seenGenres.size ? Math.sqrt(seenGenres.size) : 1;
  const genreScore = (rawGenreScore / genreDiv) * (rawGenreScore > 0 ? tasteScale : 1);

  const authorInfo = profile.authors.get(keyOf(candidate.author));
  const authorScore = authorInfo ? authorInfo.weight * 1.4 * (authorInfo.weight > 0 ? tasteScale : 1) : 0;
  const bestAuthor = authorInfo && authorInfo.weight > 0 ? authorInfo.label : '';

  const siteWeight = profile.sites.get(keyOf(candidate.site)) ?? 0;
  const siteScore = Math.max(-0.5, Math.min(2.0, siteWeight)) * signalBoost;

  const fresh = freshnessInfo(candidate, now);
  const freshScore = ((fresh.isRecentLaunch ? 0.8 : 0) + (fresh.isEarlyRun ? 0.6 : 0)) * signalBoost;

  const communityRaw = Number(candidate.communityScore);
  const followedRaw = Number(candidate.followedCount);
  const popBase = Number.isFinite(communityRaw)
    ? Math.max(0, Math.min(1.5, communityRaw))
    : (Number.isFinite(followedRaw) && followedRaw > 0 ? Math.min(1.5, Math.log10(1 + followedRaw) * 0.35) : 0);
  const communityScore = popBase * signalBoost;

  const score = Number((genreScore + authorScore + siteScore + freshScore + communityScore).toFixed(4));
  const reasons = [];
  if (matchedGenres.length) reasons.push(`genres:${matchedGenres.join(',')}`);
  if (bestAuthor) reasons.push(`author:${bestAuthor}`);
  if (siteScore > 0.5) reasons.push(`site:${candidate.site}`);
  if (freshScore > 0) reasons.push('fresh');
  if (communityScore > 0) reasons.push('community');

  return {
    score,
    reasons,
    why: buildWhy(candidate, {
      matchedGenres,
      unseenGenres,
      topTitle,
      bestAuthor,
      siteMatched: siteScore > 0.5,
      communityMatched: communityScore > 0,
      isFresh: fresh.isFresh,
      isWildcard: false,
    }),
  };
}

/** Keeps skips within the cooldown and legacy skips with no timestamp to expire from. */
export function activeDislikes(disliked, now, skipCooldownDays = SKIP_COOLDOWN_DAYS) {
  const cooldownMs = Math.max(0, Number(skipCooldownDays) || 0) * DAY_MS;
  return (disliked ?? []).filter((item) => {
    const at = signalTimestamp(item);
    return item?.id && (!at || !(now > 0) || now - at < cooldownMs);
  });
}

/** Collects active dislike and skip exclusions together with added swipe IDs. */
function buildSkippedSet({ disliked = [], swipes = [], now = 0, skipCooldownDays = SKIP_COOLDOWN_DAYS } = {}) {
  const skips = [...(disliked ?? [])];
  const excluded = new Set();
  for (const swipe of swipes ?? []) {
    if (!swipe?.id) continue;
    const action = swipeActionOf(swipe);
    if (action === 'skip') skips.push(swipe);
    else if (action === 'add') excluded.add(swipe.id);
  }
  for (const item of activeDislikes(skips, now, skipCooldownDays)) excluded.add(item.id);
  return excluded;
}

/** Computes content similarity (0..1) between two candidates using genre Jaccard (0.75) and author match (0.25). */
function candidateSimilarity(a, b) {
  const genresA = a._genreKeys ?? new Set((a.genres ?? []).map(keyOf).filter(Boolean));
  const genresB = b._genreKeys ?? new Set((b.genres ?? []).map(keyOf).filter(Boolean));
  let genreSim = 0;
  const hasGenres = genresA.size > 0 || genresB.size > 0;
  if (genresA.size > 0 && genresB.size > 0) {
    let intersection = 0;
    for (const g of genresA) if (genresB.has(g)) intersection += 1;
    genreSim = intersection / (genresA.size + genresB.size - intersection);
  }

  const authorA = a._authorKey ?? keyOf(a.author);
  const authorB = b._authorKey ?? keyOf(b.author);
  const hasAuthor = Boolean(authorA || authorB);
  const authorSim = authorA && authorB && authorA === authorB ? 1 : 0;

  if (hasGenres && hasAuthor) return 0.75 * genreSim + 0.25 * authorSim;
  if (hasGenres) return genreSim;
  if (hasAuthor) return authorSim;
  return 0;
}

/** Hashes a string or number seed to an unsigned 32-bit integer for deterministic PRNG initialization. */
function hashSeed(seed) {
  const str = String(seed ?? 0);
  let h = 2166136261;
  for (let i = 0; i < str.length; i += 1) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

/** Returns a deterministic pseudo-random generator yielding floats in [0, 1). */
function createRng(seed) {
  let state = hashSeed(seed) || 1;
  return () => {
    state = (state + 0x6d2b79f5) | 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Selects one deterministic exploration wildcard (unseen genre or fresh launch) from remaining candidates. */
function pickWildcard(remaining, selected, profile, now, rng) {
  const scored = [];
  for (const item of remaining) {
    const unseenGenres = [];
    let hasNegativeGenre = false;
    const seen = new Set();
    for (const rawGenre of item.genres ?? []) {
      const k = keyOf(rawGenre);
      if (!k || seen.has(k)) continue;
      seen.add(k);
      const info = profile.genres.get(k);
      if (!info || info.weight === 0) unseenGenres.push(String(rawGenre).trim());
      else if (info.weight < 0) hasNegativeGenre = true;
    }
    const fresh = freshnessInfo(item, now);
    if (!unseenGenres.length && !fresh.isFresh) continue;
    let maxSim = 0;
    for (const prev of selected) maxSim = Math.max(maxSim, candidateSimilarity(item, prev));
    const novelty = (unseenGenres.length ? 2.0 + Math.min(2, unseenGenres.length) * 0.25 : 0)
      + (fresh.isFresh ? 1.5 : 0)
      - maxSim * 1.5
      - (hasNegativeGenre ? 2.0 : 0)
      + Math.max(-0.5, Math.min(1.5, item.score * 0.1));
    scored.push({ item, unseenGenres, fresh, novelty });
  }
  if (!scored.length) return null;
  scored.sort((a, b) => b.novelty - a.novelty || String(a.item.title || '').localeCompare(String(b.item.title || '')) || String(a.item.id || '').localeCompare(String(b.item.id || '')));
  const poolCount = Math.min(scored.length, 5);
  const chosen = scored[Math.floor(rng() * poolCount)];
  const raw = chosen.item;
  const reasons = raw.reasons.includes('wildcard') ? raw.reasons : [...raw.reasons, 'wildcard'];
  const why = typeof raw._rawWhy === 'string' && raw._rawWhy.trim()
    ? raw._rawWhy.trim()
    : buildWhy({ ...raw, why: raw._rawWhy }, {
      matchedGenres: [],
      unseenGenres: chosen.unseenGenres.filter(Boolean),
      topTitle: '',
      bestAuthor: '',
      siteMatched: false,
      communityMatched: false,
      isFresh: chosen.fresh.isFresh,
      isWildcard: true,
    });
  return { ...raw, why, reasons };
}

/** Re-ranks scored candidates using MMR (0.7 relevance / 0.3 diversity, wider in cold start) and 1-in-5 seeded wildcards. */
function diversifyBatch(candidates, profile, { now = 0, batchSize = DEFAULT_BATCH_SIZE, seed = 0 } = {}) {
  const targetCount = Math.min(Math.max(0, batchSize), candidates.length);
  if (!targetCount) return [];

  const pool = candidates.slice(0, Math.max(MMR_POOL_SIZE, targetCount));
  const poolIds = new Set(pool.map((c) => c.id));
  const extraWildcards = candidates.slice(pool.length);

  let minScore = Infinity;
  let maxScore = -Infinity;
  for (const c of pool) {
    if (c.score < minScore) minScore = c.score;
    if (c.score > maxScore) maxScore = c.score;
  }
  const scoreRange = maxScore - minScore;
  const lambda = (profile.totalLibrary ?? 0) < COLD_START_THRESHOLD ? COLD_START_MMR_LAMBDA : MMR_LAMBDA;
  const rng = createRng(seed);

  const selected = [];
  const chosenIds = new Set();

  for (let slot = 0; slot < targetCount; slot += 1) {
    const isWildcardSlot = EXPLORATION_INTERVAL > 0 && (slot + 1) % EXPLORATION_INTERVAL === 0;
    if (isWildcardSlot) {
      const remainingAll = [...pool.filter((c) => !chosenIds.has(c.id)), ...extraWildcards.filter((c) => !chosenIds.has(c.id))];
      const wildcard = pickWildcard(remainingAll, selected, profile, now, rng);
      if (wildcard) {
        chosenIds.add(wildcard.id);
        selected.push(wildcard);
        continue;
      }
    }

    let bestItem = null;
    let bestMmr = -Infinity;
    for (const item of pool) {
      if (chosenIds.has(item.id) || !poolIds.has(item.id)) continue;
      const normScore = scoreRange > 0 ? (item.score - minScore) / scoreRange : 1;
      let maxSim = 0;
      let sumSim = 0;
      for (const prev of selected) {
        const sim = candidateSimilarity(item, prev);
        if (sim > maxSim) maxSim = sim;
        sumSim += sim;
      }
      const redundancy = selected.length ? maxSim + MMR_REPEAT_FACTOR * (sumSim - maxSim) : 0;
      const mmr = lambda * normScore - (1 - lambda) * redundancy;
      if (
        !bestItem
        || mmr > bestMmr + 1e-9
        || (Math.abs(mmr - bestMmr) <= 1e-9 && (item.score > bestItem.score || (item.score === bestItem.score && String(item.title || '').localeCompare(String(bestItem.title || '')) < 0)))
      ) {
        bestMmr = mmr;
        bestItem = item;
      }
    }
    if (!bestItem) break;
    chosenIds.add(bestItem.id);
    selected.push(bestItem);
  }

  return selected.map(({ _rawWhy, _genreKeys, _authorKey, ...rest }) => rest);
}

/** Filters owned and duplicate picks by ID, names or page, preserving the supplied candidate order. */
export function eligibleSuggestions({ entries = [], suggestions = [], excludedIds = new Set() } = {}) {
  const usedIds = new Set(entries.map((entry) => entry?.id).filter(Boolean));
  const usedTitles = new Set(entries.flatMap((entry) => [entry?.title, ...(entry?.aliases ?? [])]).map(keyOf).filter(Boolean));
  const usedUrls = new Set(entries.map((entry) => cleanUrl(entry?.url)).filter(Boolean));
  return suggestions.filter((item) => {
    if (!item?.id || excludedIds.has(item.id) || usedIds.has(item.id)) return false;
    const titles = [item.title, ...(item.aliases ?? [])].map(keyOf).filter(Boolean);
    const url = cleanUrl(item.url);
    if ((url && usedUrls.has(url)) || titles.some((title) => usedTitles.has(title))) return false;
    usedIds.add(item.id);
    for (const title of titles) usedTitles.add(title);
    if (url) usedUrls.add(url);
    return true;
  });
}

/** Ranks discovery suggestions not in library, trash, or skip cooldown, using MMR diversity and seeded exploration. */
export function rankSuggestions({
  entries = [],
  suggestions = [],
  sites = [],
  disliked = [],
  dismissedIds = [],
  swipes = [],
  now = 0,
  batchSize = DEFAULT_BATCH_SIZE,
  seed = 0,
  halfLifeDays = TASTE_HALF_LIFE_DAYS,
  skipCooldownDays = SKIP_COOLDOWN_DAYS,
} = {}) {
  const excludedIds = new Set(dismissedIds);
  for (const id of buildSkippedSet({ disliked, swipes, now, skipCooldownDays })) excludedIds.add(id);

  const profile = buildTasteProfile(entries, { sites, disliked, swipes, now, halfLifeDays });

  const scored = eligibleSuggestions({ entries, suggestions, excludedIds }).map((s) => {
    const res = scoreSuggestion(s, profile, { now });
    return {
      ...s,
      _rawWhy: s.why,
      _genreKeys: new Set((s.genres ?? []).map(keyOf).filter(Boolean)),
      _authorKey: keyOf(s.author),
      why: res.why,
      score: res.score,
      reasons: res.reasons,
    };
  });

  scored.sort((a, b) => b.score - a.score || String(a.title || '').localeCompare(String(b.title || '')) || String(a.id || '').localeCompare(String(b.id || '')));
  return diversifyBatch(scored, profile, { now, batchSize, seed });
}

/** Ranks public library series left behind or on break that the user might want to pick back up. */
export function rankPickBackUp({
  entries = [],
  disliked = [],
  dismissedIds = [],
  swipes = [],
  now = 0,
  limit = 4,
  halfLifeDays = TASTE_HALF_LIFE_DAYS,
  skipCooldownDays = SKIP_COOLDOWN_DAYS,
} = {}) {
  const excludedIds = new Set(dismissedIds);
  for (const id of buildSkippedSet({ disliked, swipes, now, skipCooldownDays })) excludedIds.add(id);
  const profile = buildTasteProfile(entries, { disliked, swipes, now, halfLifeDays });

  const candidates = [];
  for (const entry of entries) {
    if (!isPublicActive(entry) || excludedIds.has(entry.id)) continue;
    const unread = Math.max(0, Number(entry.newCount) || 0);
    const isBehindReading = entry.status === 'reading' && unread > 5;
    const isLeftStale = entry.status === 'reading' && unread > 0 && now > 0 && entry.updatedAt > 0 && now - entry.updatedAt >= 7 * DAY_MS;
    const isSeasonNew = entry.status === 'season_ended' && unread > 0;
    const isBreak = entry.status === 'on_break';
    const isMatch = entry.check === 'match';
    if (!isBehindReading && !isLeftStale && !isSeasonNew && !isBreak && !isMatch) continue;

    const unreadScore = Math.min(6, Math.log2(1 + unread) * 1.5);
    const staleScore = now > 0 && entry.updatedAt > 0 && now > entry.updatedAt
      ? Math.min(3, (now - entry.updatedAt) / (7 * DAY_MS))
      : 0;
    const statusScore = isBehindReading ? 2.0 : isSeasonNew ? 1.6 : isBreak ? 1.2 : isLeftStale ? 1.0 : 0.6;
    const taste = scoreSuggestion(entry, profile, { now }).score;
    const tasteAdjustment = Math.max(-3, Math.min(3, taste * 0.25));
    const score = Number((unreadScore + staleScore + statusScore + tasteAdjustment).toFixed(4));
    candidates.push({ entry, score, unread });
  }

  return candidates
    .sort((a, b) => b.score - a.score || b.unread - a.unread || String(a.entry.title || '').localeCompare(String(b.entry.title || '')))
    .slice(0, Math.max(0, limit))
    .map((x) => x.entry);
}

/** Computes the full For You screen payload: ranked suggestions, featured pick, newly launched, and pick-back-up series. */
export function recommendForYou({
  entries = [],
  suggestions = [],
  sites = [],
  disliked = [],
  dismissedIds = [],
  swipes = [],
  now = 0,
  limit = 4,
  batchSize = DEFAULT_BATCH_SIZE,
  seed = 0,
  halfLifeDays = TASTE_HALF_LIFE_DAYS,
  skipCooldownDays = SKIP_COOLDOWN_DAYS,
} = {}) {
  const profile = buildTasteProfile(entries, { sites, disliked, swipes, now, halfLifeDays });
  const ranked = rankSuggestions({
    entries,
    suggestions,
    sites,
    disliked,
    dismissedIds,
    swipes,
    now,
    batchSize,
    seed,
    halfLifeDays,
    skipCooldownDays,
  });
  const [featured = null, ...newlyLaunched] = ranked;
  const pickBackUp = rankPickBackUp({
    entries,
    disliked,
    dismissedIds,
    swipes,
    now,
    limit,
    halfLifeDays,
    skipCooldownDays,
  });
  return { profile, suggestions: ranked, featured, newlyLaunched, pickBackUp };
}
