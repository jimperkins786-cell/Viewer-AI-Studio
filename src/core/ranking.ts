import type {
  RankingAlgorithm,
  RankedPost,
  RedditPost,
  SortMode,
  SubredditBalance,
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
  meanLog: number;
  stdLog: number;
  weight: number;
}

/**
 * A sub's "typical" score is judged from this many posts, however many are loaded. Using all of
 * them made a sub look smaller the further it had been read, which moved its posts up the feed.
 */
const STATS_SAMPLE_SIZE = 25;

function computeSubStats(allPosts: RedditPost[], weight: number): SubStats {
  const posts = allPosts.slice(0, STATS_SAMPLE_SIZE);
  const scores = posts.map((p) => Math.max(0, p.score));
  const median = computeMedian(scores);
  const denominator = Math.max(median, 10);
  const commentCounts = posts.map((p) => Math.max(0, p.numComments));
  const commentMedian = Math.max(computeMedian(commentCounts), 5);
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
  return { median, denominator, commentMedian, meanLog, stdLog, weight: clampWeight(weight) };
}

export interface RankOptions {
  sortMode: SortMode;
  algorithm: RankingAlgorithm;
  weightsBySub: Record<string, number>;
  nowSec?: number;
  seed?: number;
  /** Position of each post (by full name) in Reddit's own mixed listing, when there is one. */
  nativeOrder?: Record<string, number>;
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
  sortKey: number;
  tieKey: number;
  dedupeKey: string;
}

/**
 * Equalizes and ranks posts across multiple subreddits using 6 clear balancing modes:
 * - median ("Fair Balance"): Score / subreddit median × weight
 * - round-robin ("Take Turns"): #1 from each sub, then #2, weighted
 * - zscore ("Hidden Gems"): Breakout standard deviations above a sub's norm
 * - velocity ("Fast Climbers"): Newer posts gaining score fast relative to sub size
 * - comments ("Discussion First"): Highest comment activity relative to sub norm
 * - raw ("Pure Score"): Raw upvote count with no balancing
 */
export function rankEqualizedPosts(
  postsBySub: Record<string, RedditPost[]>,
  options: RankOptions,
): RankedPost[] {
  const { sortMode, algorithm, weightsBySub, nowSec = Date.now() / 1000, seed, nativeOrder } = options;
  const candidates: Candidate[] = [];

  for (const [rawSubKey, rawPosts] of Object.entries(postsBySub)) {
    const subKey = normalizeSubKey(rawSubKey);
    const cleanPosts = rawPosts.filter((p) => !p.stickied);
    if (cleanPosts.length === 0) continue;

    const stats = computeSubStats(cleanPosts, weightsBySub[subKey] ?? 1.0);
    const subStableJitter =
      typeof seed === 'number'
        ? hashStringToSeed(`${seed}:${subKey}`) / 4294967296
        : 0;

    // Posts arrive in Reddit's order, which is the only way to know its hot and controversial order
    const ordered =
      sortMode === 'top'
        ? [...cleanPosts].sort((a, b) => b.score - a.score || b.createdUtc - a.createdUtc)
        : sortMode === 'new'
          ? [...cleanPosts].sort((a, b) => b.createdUtc - a.createdUtc)
          : cleanPosts;

    ordered.forEach((post, idx) => {
      const relativeScore = post.score / stats.denominator;
      const commentRatio = post.numComments / stats.commentMedian;
      const logScore = Math.log10(Math.max(1, post.score) + 1);
      const zScore = (logScore - stats.meanLog) / stats.stdLog;
      const ageHours = Math.max(0.25, (nowSec - post.createdUtc) / 3600);
      const velocityRaw = (relativeScore * stats.weight) / Math.pow(ageHours + 2, 0.65);
      const velocityDisplay = velocityRaw * 5;
      const virtualSlot = (idx + 0.35) / stats.weight;

      let sortKey = 0;
      let tieKey = relativeScore;
      let finalScore = relativeScore * stats.weight;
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
            const withinRound =
              typeof seed === 'number'
                ? subStableJitter * 100
                : Math.min(99, relativeScore * 10);
            sortKey = 1_000_000 - roundBucket * 1000 + withinRound;
            tieKey = relativeScore * stats.weight;
            finalScore = sortKey;
            badgeText = `#${idx + 1} in sub · ${relativeScore.toFixed(1)}×`;
            break;
          }
          case 'random': {
            const effSeed = typeof seed === 'number' ? seed : 1337;
            const roundJitter = hashStringToSeed(`${effSeed}:r${idx}:${subKey}`) / 4294967296;
            sortKey = 1_000_000 - idx * 1000 + roundJitter * 500;
            tieKey = roundJitter;
            finalScore = sortKey;
            badgeText = `#${idx + 1} pick · ${formatScore(post.score)}`;
            break;
          }
          case 'zscore': {
            finalScore = Math.max(0.1, 2.0 + zScore) * stats.weight;
            sortKey = finalScore;
            tieKey = relativeScore;
            const sign = zScore >= 0 ? '+' : '';
            badgeText = `${sign}${zScore.toFixed(1)}σ gem · ${relativeScore.toFixed(1)}×`;
            break;
          }
          case 'velocity': {
            finalScore = velocityRaw;
            sortKey = velocityRaw;
            tieKey = relativeScore;
            badgeText = `${velocityDisplay.toFixed(1)}/hr · ${relativeScore.toFixed(1)}×`;
            break;
          }
          case 'comments': {
            finalScore = commentRatio * stats.weight;
            sortKey = finalScore;
            tieKey = post.numComments;
            badgeText = `${commentRatio.toFixed(1)}× talk · ${formatScore(post.numComments)} cmt`;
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
              // Best blends Reddit's upvote ratio + sub-normalized popularity + freshness
              const ratioBoost = Math.pow(Math.max(0.5, post.upvoteRatio), 2);
              finalScore = relativeScore * ratioBoost * stats.weight;
              sortKey = finalScore;
              tieKey = zScore;
              badgeText = `${relativeScore.toFixed(1)}× · ${Math.round(post.upvoteRatio * 100)}%`;
            } else {
              finalScore = relativeScore * stats.weight;
              sortKey = finalScore;
              tieKey = zScore;
              badgeText = `${relativeScore.toFixed(1)}× MED`;
            }
            break;
          }
        }
      }

      candidates.push({
        sortKey,
        tieKey,
        dedupeKey: dedupeKeyOf(post),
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

  // Deduplicate by post ID and normalized URL
  const seenIds = new Set<string>();
  const seenUrls = new Set<string>();
  const result: RankedPost[] = [];

  for (const item of candidates) {
    const id = item.post.id;
    const normUrl = item.dedupeKey;
    if (seenIds.has(id)) continue;
    if (normUrl && seenUrls.has(normUrl)) continue;
    seenIds.add(id);
    if (normUrl) seenUrls.add(normUrl);
    result.push({
      ...item.post,
      rankPosition: result.length + 1,
    });
  }

  return result;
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
