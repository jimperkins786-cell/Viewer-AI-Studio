import type {
  RankingAlgorithm,
  RankedPost,
  RedditPost,
  SortMode,
  SubredditBalance,
  TimeWindow,
} from './types';

export const INITIAL_VISIBLE_COUNT = 25;
export const PAGE_INCREMENT = 20;
export const MIN_WEIGHT = 0.1;
export const MAX_WEIGHT = 5.0;

export function clampWeight(weight: number | undefined): number {
  if (typeof weight !== 'number' || Number.isNaN(weight)) return 1.0;
  return Math.round(Math.min(MAX_WEIGHT, Math.max(MIN_WEIGHT, weight)) * 10) / 10;
}

export function computeMedian(values: number[]): number {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  if (sorted.length % 2 === 0) {
    return (sorted[mid - 1] + sorted[mid]) / 2;
  }
  return sorted[mid];
}

export function normalizeSubKey(sub: string): string {
  return sub.trim().replace(/^\/?r\//i, '').toLowerCase();
}

const dedupeKeys = new WeakMap<RedditPost, string>();

function dedupeKeyOf(post: RedditPost): string {
  let key = dedupeKeys.get(post);
  if (key === undefined) {
    key = normalizeUrlForDedupe(post.url, post.permalink);
    dedupeKeys.set(post, key);
  }
  return key;
}

export function normalizeUrlForDedupe(url: string, permalink: string): string {
  const raw = (url || permalink || '').trim();
  if (!raw) return '';
  try {
    const parsed = new URL(raw.startsWith('http') ? raw : `https://www.reddit.com${raw}`);
    const host = parsed.hostname.toLowerCase().replace(/^www\./, '');
    const pathname = parsed.pathname.replace(/\/+$/, '');
    return `${host}${pathname}${parsed.search}`;
  } catch {
    return raw.toLowerCase().replace(/\/+$/, '');
  }
}

export function formatRelativeAge(createdUtc: number, nowSec = Date.now() / 1000): string {
  const diffSec = Math.max(0, Math.floor(nowSec - createdUtc));
  if (diffSec < 60) return `${diffSec}s ago`;
  const mins = Math.floor(diffSec / 60);
  if (mins < 60) return `${mins}m ago`;
  const hours = Math.floor(mins / 60);
  if (hours < 24) return `${hours}h ago`;
  const days = Math.floor(hours / 24);
  if (days < 30) return `${days}d ago`;
  const months = Math.floor(days / 30);
  if (months < 12) return `${months}mo ago`;
  return `${Math.floor(months / 12)}y ago`;
}

export function formatScore(n: number): string {
  const rounded = Math.round(n);
  if (Math.abs(rounded) >= 1_000_000) return `${(rounded / 1_000_000).toFixed(1)}M`;
  if (Math.abs(rounded) >= 1_000) return `${(rounded / 1_000).toFixed(1)}k`;
  return String(rounded);
}

interface SubStats {
  median: number;
  denominator: number;
  commentMedian: number;
  commentPerScore: number;
  meanLog: number;
  stdLog: number;
  weight: number;
  sampleSize: number;
}

/**
 * A sub's "typical" score is judged from this many posts, however many are loaded. Using all of
 * them made a sub look smaller the further it had been read, which moved its posts up the feed.
 */
const STATS_SAMPLE_SIZE = 25;

function computeSubStats(
  allPosts: RedditPost[],
  weight: number,
  historicalMedian?: number,
): SubStats {
  const posts = allPosts.slice(0, STATS_SAMPLE_SIZE);
  const scores = posts.map((p) => Math.max(0, p.score));
  const rawMedian = computeMedian(scores);
  // When fewer than 10 posts are known for a sub, blend with historicalMedian (if any) so 1-3 post subs don't falsely tie at 1.0x
  const median =
    posts.length < 10 && typeof historicalMedian === 'number' && historicalMedian > 0
      ? (rawMedian * posts.length + historicalMedian * (10 - posts.length)) / 10
      : rawMedian;
  const denominator = Math.max(median, 10);
  const commentCounts = posts.map((p) => Math.max(0, p.numComments));
  const commentMedian = Math.max(computeMedian(commentCounts), 5);
  const ratios = posts
    .filter((p) => p.score >= 10)
    .map((p) => Math.max(0, p.numComments) / Math.max(10, p.score));
  const commentPerScore = ratios.length > 0 ? Math.max(0.01, computeMedian(ratios)) : commentMedian / denominator;

  const logScores = scores.map((s) => Math.log10(Math.max(1, s) + 1));
  const meanLog =
    logScores.length > 0
      ? logScores.reduce((acc, v) => acc + v, 0) / logScores.length
      : 1;
  const variance =
    logScores.length > 0
      ? logScores.reduce((acc, v) => acc + (v - meanLog) ** 2, 0) / logScores.length
      : 0;
  const stdLog = Math.max(Math.sqrt(variance), 0.18);
  return {
    median,
    denominator,
    commentMedian,
    commentPerScore,
    meanLog,
    stdLog,
    weight: clampWeight(weight),
    sampleSize: posts.length,
  };
}

export interface RankOptions {
  sortMode: SortMode;
  timeWindow?: TimeWindow;
  algorithm: RankingAlgorithm;
  weightsBySub: Record<string, number>;
  /** Historical solo-fetch medians for subs with few posts currently loaded. */
  historicalMedians?: Record<string, number>;
  /** Posts already read by the user (used by Hidden Gems to favor unseen standouts). */
  readIds?: ReadonlySet<string>;
  /** Deck rotation offset for Take Turns so sessions pick up where they left off. */
  deckOffset?: number;
  nowSec?: number;
  seed?: number;
  /** Position of each post (by full name) in Reddit's own mixed listing, when there is one. */
  nativeOrder?: Record<string, number>;
  /** Apply soft community spacing directly inside rankEqualizedPosts (FeedSession applies it per block). */
  softSpacing?: boolean;
}

export function hashStringToSeed(input: string): number {
  let h = 2166136261 >>> 0;
  for (let i = 0; i < input.length; i += 1) {
    h ^= input.charCodeAt(i);
    h = Math.imul(h, 16777619) >>> 0;
  }
  return h >>> 0;
}

export function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function seededShuffle<T>(items: readonly T[], seed: number): T[] {
  const out = [...items];
  const rng = mulberry32(seed);
  for (let i = out.length - 1; i > 0; i -= 1) {
    const j = Math.floor(rng() * (i + 1));
    const tmp = out[i];
    out[i] = out[j];
    out[j] = tmp;
  }
  return out;
}

export function buildSeededSubOrder(subs: readonly string[], seed: number): string[] {
  const unique = Array.from(new Set(subs.map(normalizeSubKey).filter(Boolean))).sort();
  return seededShuffle(unique, seed);
}

interface Candidate {
  post: RankedPost;
  subKey: string;
  sortKey: number;
  tieKey: number;
  dedupeKey: string;
  crosspostKey?: string;
}

/**
 * Applies soft community spacing (`score - ln(1 + recentCount)` fading over ~60 posts,
 * preferring a minimum gap of 6 between repeats of the same sub) to a pre-sorted log-scale pool.
 * Keeps results diverse while preserving genuine standout ordering.
 */
export function applySoftSpacing(
  ordered: RankedPost[],
  opts: {
    recentBySub?: Record<string, number>;
    lastPosBySub?: Record<string, number>;
    startIndex?: number;
    minGap?: number;
    windowSize?: number;
    fadeHalfLife?: number;
  } = {},
): {
  posts: RankedPost[];
  recentBySub: Record<string, number>;
  lastPosBySub: Record<string, number>;
} {
  if (ordered.length <= 2) {
    return {
      posts: ordered,
      recentBySub: { ...(opts.recentBySub || {}) },
      lastPosBySub: { ...(opts.lastPosBySub || {}) },
    };
  }

  const minGap = opts.minGap ?? 6;
  const lookahead = opts.windowSize ?? 48;
  const decay = Math.exp(-Math.LN2 / (opts.fadeHalfLife ?? 30));
  const recent: Record<string, number> = { ...(opts.recentBySub || {}) };
  const lastPos: Record<string, number> = { ...(opts.lastPosBySub || {}) };
  const remaining = [...ordered];
  const out: RankedPost[] = [];
  let pos = opts.startIndex ?? 0;

  // Quick check: if everything is from a single sub, skip spacing completely
  const firstSub = normalizeSubKey(ordered[0].subreddit);
  let multiSub = false;
  for (let i = 1; i < Math.min(ordered.length, 60); i += 1) {
    if (normalizeSubKey(ordered[i].subreddit) !== firstSub) {
      multiSub = true;
      break;
    }
  }
  if (!multiSub) {
    return { posts: ordered, recentBySub: recent, lastPosBySub: lastPos };
  }

  while (remaining.length > 0) {
    const scanLen = Math.min(remaining.length, lookahead);
    let bestIdx = 0;
    let bestVal = -Infinity;

    for (let i = 0; i < scanLen; i += 1) {
      const p = remaining[i];
      const sub = normalizeSubKey(p.subreddit);
      const rc = recent[sub] || 0;
      const last = lastPos[sub];
      const gap = last === undefined ? 999 : pos - last;
      // Soft spacing penalty on log scale: -ln(1 + recentCount), plus a strong nudge inside minGap
      const gapPenalty = gap < minGap ? 1.15 * ((minGap - gap) / minGap) : 0;
      const val = p.finalScore - Math.log(1 + rc) - gapPenalty;
      if (val > bestVal) {
        bestVal = val;
        bestIdx = i;
      }
    }

    const [picked] = remaining.splice(bestIdx, 1);
    const sub = normalizeSubKey(picked.subreddit);
    // Gently decay all active counts each step (fading over ~60 posts)
    for (const k of Object.keys(recent)) {
      const nextVal = recent[k] * decay;
      if (nextVal < 0.02) delete recent[k];
      else recent[k] = nextVal;
    }
    recent[sub] = (recent[sub] || 0) + 1;
    lastPos[sub] = pos;
    pos += 1;
    out.push({ ...picked, rankPosition: out.length + 1 });
  }

  return { posts: out, recentBySub: recent, lastPosBySub: lastPos };
}

/**
 * Equalizes and ranks posts across multiple subreddits using 7 genuinely distinct modes:
 * - median ("Fair Balance"): ln(score / median) + ln(weight) + soft spacing
 * - round-robin ("Take Turns"): #1 from each sub in rotated deck order, then #2, weighted
 * - random ("Random Pick"): True arrival-order-independent hash(seed, postId) across all subs & posts
 * - zscore ("Hidden Gems"): Breakout z > 0.8 + small-sub discovery + high upvote ratio + unseen boost
 * - velocity ("Fast Climbers"): Recent record-breakers on Top All/Year (1-yr half-life); fast risers otherwise
 * - comments ("Discussion First"): Comments above what score predicts (residual conversation intensity)
 * - raw ("No Balancing"): Pure raw upvotes or Reddit native order
 */
export function rankEqualizedPosts(
  postsBySub: Record<string, RedditPost[]>,
  options: RankOptions,
): RankedPost[] {
  const {
    sortMode,
    timeWindow = 'week',
    algorithm,
    weightsBySub,
    historicalMedians,
    readIds,
    deckOffset = 0,
    nowSec = Date.now() / 1000,
    seed,
    nativeOrder,
    softSpacing = false,
  } = options;
  const candidates: Candidate[] = [];
  const effSeed = typeof seed === 'number' ? seed : 1337;

  // Build deterministic deck positions for Take Turns so deckOffset continues across sessions
  const subKeys = Object.keys(postsBySub).map(normalizeSubKey).filter(Boolean);
  const deckOrder = buildSeededSubOrder(subKeys, effSeed);
  const deckRankBySub = new Map<string, number>();
  const deckLen = Math.max(1, deckOrder.length);
  const normalizedOffset = ((deckOffset % deckLen) + deckLen) % deckLen;
  for (let i = 0; i < deckOrder.length; i += 1) {
    const rotatedIdx = (i - normalizedOffset + deckLen) % deckLen;
    deckRankBySub.set(deckOrder[i], rotatedIdx);
  }

  const isLongTop = sortMode === 'top' && (timeWindow === 'all' || timeWindow === 'year');

  for (const [rawSubKey, rawPosts] of Object.entries(postsBySub)) {
    const subKey = normalizeSubKey(rawSubKey);
    const cleanPosts = rawPosts.filter((p) => !p.stickied);
    if (cleanPosts.length === 0) continue;

    const stats = computeSubStats(cleanPosts, weightsBySub[subKey] ?? 1.0, historicalMedians?.[subKey]);
    const deckRank = deckRankBySub.get(subKey) ?? 0;

    // Posts arrive in Reddit's order, which is the only way to know its hot and controversial order
    const ordered =
      sortMode === 'top'
        ? [...cleanPosts].sort((a, b) => b.score - a.score || b.createdUtc - a.createdUtc)
        : sortMode === 'new'
          ? [...cleanPosts].sort((a, b) => b.createdUtc - a.createdUtc)
          : cleanPosts;

    // For Random mode: assign each post in this sub a uniform random draw slot ignoring rank,
    // strictly derived from hash(seed, post.fullName) so arrival order NEVER affects order!
    let randomSlotByFullName: Map<string, number> | null = null;
    if (algorithm === 'random' && sortMode !== 'new' && sortMode !== 'rising') {
      const keyed = ordered
        .map((p) => ({
          fullName: p.fullName,
          h: hashStringToSeed(`${effSeed}:pick:${p.fullName}`),
        }))
        .sort((a, b) => a.h - b.h || a.fullName.localeCompare(b.fullName));
      randomSlotByFullName = new Map(keyed.map((entry, drawIdx) => [entry.fullName, drawIdx]));
    }

    ordered.forEach((post, idx) => {
      const relativeScore = post.score / stats.denominator;
      const logRatio = Math.log(Math.max(1, post.score) / stats.denominator) + Math.log(stats.weight);
      const commentRatio = post.numComments / stats.commentMedian;
      const logScore = Math.log10(Math.max(1, post.score) + 1);
      const zScore = (logScore - stats.meanLog) / stats.stdLog;
      const ageHours = Math.max(0.25, (nowSec - post.createdUtc) / 3600);
      const ageYears = ageHours / (24 * 365.25);
      const velocityRaw = (relativeScore * stats.weight) / Math.pow(ageHours + 2, 0.65);
      const velocityDisplay = velocityRaw * 5;
      const virtualSlot = (idx + 0.35) / stats.weight;

      let sortKey = 0;
      let tieKey = relativeScore;
      let finalScore = logRatio;
      let badgeText = `${relativeScore.toFixed(1)}× typical`;

      if (sortMode === 'new') {
        sortKey = post.createdUtc;
        tieKey = relativeScore;
        finalScore = relativeScore * stats.weight;
        badgeText = formatRelativeAge(post.createdUtc, nowSec);
      } else if (sortMode === 'rising') {
        sortKey = 1000 - virtualSlot * 10 + Math.min(4.5, relativeScore * 0.25);
        tieKey = relativeScore * stats.weight;
        finalScore = sortKey;
        badgeText = `#${idx + 1} rising`;
      } else if (sortMode === 'controversial' && algorithm !== 'raw') {
        // Reddit gives no controversy score, so take each sub's most disputed posts in turn
        sortKey = -virtualSlot;
        finalScore = 1 / (virtualSlot + 1);
        badgeText = `#${idx + 1} disputed · ${Math.round(post.upvoteRatio * 100)}%`;
      } else {
        // best, top, hot, or controversial: apply selected balancing engine
        switch (algorithm) {
          case 'round-robin': {
            const roundBucket = Math.floor(idx / Math.max(0.2, stats.weight));
            // Rotated deck rank guarantees each community takes a turn in deterministic order
            const withinRound = 1 - deckRank / deckLen;
            sortKey = 1_000_000 - roundBucket * 1000 + withinRound * 500;
            tieKey = relativeScore * stats.weight;
            finalScore = sortKey;
            badgeText = `#${idx + 1} in sub · ${relativeScore.toFixed(1)}×`;
            break;
          }
          case 'random': {
            // True arrival-order-independent random: picks random sub + ANY of its 100 posts (ignoring rank!)
            const drawSlot = randomSlotByFullName?.get(post.fullName) ?? idx;
            const slotHash = hashStringToSeed(`${effSeed}:s${drawSlot}:${subKey}:${post.fullName}`) / 4294967296;
            // Weight shifts drawSlot subtly so boosted subs appear proportionally more often
            const weightedSlot = drawSlot / Math.max(0.25, stats.weight);
            sortKey = 1_000_000 - Math.floor(weightedSlot) * 1000 + slotHash * 900;
            tieKey = slotHash;
            finalScore = sortKey;
            badgeText = `Random · ${formatScore(post.score)}`;
            break;
          }
          case 'zscore': {
            // Hidden Gems: require genuine breakout (z > 1 boosted strongly), then reward smaller subs,
            // high upvote ratio, and unseen posts so it surfaces gems rather than mirroring Fair Balance!
            const isBreakout = zScore >= 1.0 ? 2.2 : zScore >= 0.5 ? 0.8 : -1.5;
            const smallSubBoost = 2.4 / Math.log10(stats.denominator + 25);
            const ratioBoost = (Math.min(1, Math.max(0.5, post.upvoteRatio)) - 0.85) * 4.0;
            const unseenBoost = readIds ? (readIds.has(post.id) ? -0.6 : 0.45) : 0;
            finalScore = isBreakout + zScore * 0.75 + smallSubBoost + ratioBoost + unseenBoost + Math.log(stats.weight);
            sortKey = finalScore;
            tieKey = post.upvoteRatio;
            const sign = zScore >= 0 ? '+' : '';
            badgeText = `${sign}${zScore.toFixed(1)}σ gem · ${Math.round(post.upvoteRatio * 100)}%`;
            break;
          }
          case 'velocity': {
            if (isLongTop) {
              // Recent record-breakers on Top All Time / Year: 1-year half-life on log score ratio
              finalScore = logRatio - Math.LN2 * ageYears;
              sortKey = finalScore;
              tieKey = post.createdUtc;
              badgeText = `${formatRelativeAge(post.createdUtc, nowSec)} · ${relativeScore.toFixed(1)}×`;
            } else {
              // Shorter windows: log-velocity favoring rapid recent climbers
              finalScore = Math.log(1 + Math.max(0, relativeScore) * stats.weight) - 0.75 * Math.log(ageHours + 2);
              sortKey = finalScore;
              tieKey = velocityRaw;
              badgeText = `${velocityDisplay.toFixed(1)}/hr · ${relativeScore.toFixed(1)}×`;
            }
            break;
          }
          case 'comments': {
            // Discussion First: comments ABOVE what score predicts (with minimum ~20-comment preference)
            const expectedComments = Math.max(5, stats.commentPerScore * Math.max(10, post.score));
            const residual = Math.log((post.numComments + 5) / (expectedComments + 5));
            const volumeBonus = 0.35 * Math.log10(Math.max(1, post.numComments) + 1);
            const floorPenalty = post.numComments < 20 ? -1.4 * ((20 - post.numComments) / 20) : 0;
            finalScore = residual + volumeBonus + floorPenalty + Math.log(stats.weight);
            sortKey = finalScore;
            tieKey = post.numComments;
            badgeText = `${formatScore(post.numComments)} cmt · ${commentRatio.toFixed(1)}× talk`;
            break;
          }
          case 'raw': {
            if (sortMode !== 'top') {
              // Reddit's own order: across subs when it gave one mixed listing, else sub by sub
              sortKey = -(nativeOrder?.[post.fullName] ?? idx);
              tieKey = post.score;
              finalScore = post.score;
              badgeText = `#${idx + 1} ${sortMode}`;
            } else {
              // True standard Reddit sort: raw score with zero balancing or weight multipliers
              finalScore = post.score;
              sortKey = finalScore;
              tieKey = post.createdUtc;
              badgeText = `${formatScore(post.score)} pts`;
            }
            break;
          }
          case 'median':
          default: {
            if (sortMode === 'best') {
              const ratioBoost = Math.log(Math.pow(Math.max(0.5, post.upvoteRatio), 2));
              finalScore = logRatio + ratioBoost;
              sortKey = finalScore;
              tieKey = zScore;
              badgeText = `${relativeScore.toFixed(1)}× · ${Math.round(post.upvoteRatio * 100)}%`;
            } else {
              finalScore = logRatio;
              sortKey = finalScore;
              tieKey = zScore;
              badgeText = `${relativeScore.toFixed(1)}× MED`;
            }
            break;
          }
        }
      }

      candidates.push({
        subKey,
        sortKey,
        tieKey,
        dedupeKey: dedupeKeyOf(post),
        crosspostKey: post.crosspostParent || post.crosspostParentPermalink || undefined,
        post: {
          ...post,
          rankPosition: 0,
          subMedian: stats.median,
          relativeScore,
          zScore,
          velocityScore: velocityDisplay,
          weight: stats.weight,
          finalScore,
          badgeText,
          intraSubRank: idx + 1,
        },
      });
    });
  }

  // Sort descending so highest-ranked version of a crosspost/duplicate wins
  candidates.sort(
    (a, b) =>
      b.sortKey - a.sortKey ||
      b.tieKey - a.tieKey ||
      b.post.score - a.post.score ||
      b.post.createdUtc - a.post.createdUtc,
  );

  // Deduplicate by post ID, crosspost parent, and normalized media/link URL
  const seenIds = new Set<string>();
  const seenCrossposts = new Set<string>();
  const seenUrls = new Set<string>();
  const deduped: RankedPost[] = [];

  for (const item of candidates) {
    const id = item.post.id;
    const fullName = item.post.fullName;
    const normUrl = item.dedupeKey;
    const cpKey = item.crosspostKey;
    if (seenIds.has(id) || seenCrossposts.has(fullName)) continue;
    if (cpKey && (seenCrossposts.has(cpKey) || seenIds.has(cpKey.replace(/^t3_/, '')))) continue;
    if (normUrl && seenUrls.has(normUrl)) continue;
    seenIds.add(id);
    seenCrossposts.add(fullName);
    if (cpKey) seenCrossposts.add(cpKey);
    if (normUrl) seenUrls.add(normUrl);
    deduped.push({
      ...item.post,
      rankPosition: deduped.length + 1,
    });
  }

  // Apply soft community spacing when requested directly (FeedSession applies it per committed block)
  const shouldSpace =
    softSpacing &&
    sortMode !== 'new' &&
    sortMode !== 'rising' &&
    (algorithm === 'median' || algorithm === 'zscore' || algorithm === 'velocity' || algorithm === 'comments');

  if (shouldSpace && deduped.length > 2) {
    return applySoftSpacing(deduped).posts;
  }

  return deduped;
}

/**
 * Frozen-Prefix Pagination:
 * Keeps already-visible posts locked in their exact order while appending
 * newly discovered ranked posts below the fold so the viewport never jumps!
 */
export function mergeFrozenPrefix(
  lockedOrderIds: string[],
  freshlyRanked: RankedPost[],
): RankedPost[] {
  if (lockedOrderIds.length === 0) return freshlyRanked;
  const freshById = new Map(freshlyRanked.map((p) => [p.id, p]));
  const merged: RankedPost[] = [];
  const used = new Set<string>();

  for (const id of lockedOrderIds) {
    const updated = freshById.get(id);
    if (updated) {
      merged.push(updated);
      used.add(id);
    }
  }
  for (const post of freshlyRanked) {
    if (!used.has(post.id)) {
      merged.push(post);
      used.add(post.id);
    }
  }

  return merged.map((post, i) => ({ ...post, rankPosition: i + 1 }));
}

export function computeSubredditBalances(
  subreddits: string[],
  postsBySub: Record<string, RedditPost[]>,
  weightsBySub: Record<string, number>,
  readIds: Set<string>,
  cursorsBySub: Record<string, string | null>,
  exhaustedSubs: Set<string>,
  errorsBySub: Record<string, string> = {},
): SubredditBalance[] {
  return subreddits.map((rawSub) => {
    const subKey = normalizeSubKey(rawSub);
    const posts = (postsBySub[subKey] || []).filter((p) => !p.stickied);
    const median = computeMedian(posts.map((p) => Math.max(0, p.score)));
    const unseenCount = posts.filter((p) => !readIds.has(p.id) && !p.hidden).length;
    return {
      subreddit: rawSub,
      weight: clampWeight(weightsBySub[subKey] ?? 1.0),
      median,
      loadedCount: posts.length,
      unseenCount,
      exhausted: exhaustedSubs.has(subKey),
      cursor: cursorsBySub[subKey] ?? null,
      lastError: errorsBySub[subKey],
    };
  });
}
