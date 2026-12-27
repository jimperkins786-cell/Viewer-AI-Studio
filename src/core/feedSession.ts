import { applySoftSpacing, normalizeSubKey } from './ranking';
import type { RankedPost, RankingAlgorithm, SortMode, TimeWindow } from './types';

/**
 * Append-only feed session.
 *
 * The data catalog is keyed by `source|sort|t` (so switching algorithms never refetches),
 * while each browsing session is keyed by `scope|sort|t|algorithm|seed`.
 * Once a post ID is appended to `committed`, late-arriving communities or cache refreshes
 * NEVER reorder or splice above it — only an explicit Refresh / Reset starts a new session.
 */
export interface FeedSession {
  key: string;
  /** Append-only list of post IDs (`post.id`) already committed to this session. */
  committed: string[];
  /** Fading recency counts per subreddit for smooth soft spacing across appended blocks. */
  recentBySub: Record<string, number>;
  /** Last committed index per subreddit so consecutive blocks still respect min-gap spacing. */
  lastPosBySub: Record<string, number>;
  /** Saved position in the shuffled community deck (used by Take Turns & rolling waves). */
  deckPos: number;
  createdAt: number;
  updatedAt: number;
}

export const SESSION_BLOCK_SIZE = 30;
const SPACING_DECAY = Math.exp(-Math.LN2 / 30);

export function makeSessionKey(
  scope: string,
  sortMode: SortMode,
  timeWindow: TimeWindow,
  algorithm: RankingAlgorithm,
  seed: number,
): string {
  const tw = sortMode === 'top' || sortMode === 'controversial' ? timeWindow : '';
  return `${scope}|${sortMode}|${tw}|${algorithm}|${seed}`;
}

export function createFeedSession(key: string, deckPos = 0): FeedSession {
  const now = Date.now();
  return {
    key,
    committed: [],
    recentBySub: {},
    lastPosBySub: {},
    deckPos,
    createdAt: now,
    updatedAt: now,
  };
}

/**
 * The ONLY function allowed to grow `session.committed`.
 * Takes the next `blockSize` uncommitted posts from the ranked pool (applying soft spacing
 * continuation on log-scale modes) and appends them immutably.
 */
export function extendFeedSession(
  session: FeedSession,
  rankedPool: readonly RankedPost[],
  options: {
    blockSize?: number;
    algorithm: RankingAlgorithm;
    sortMode: SortMode;
    /** Optional max number of committed posts wanted right now. */
    targetTotal?: number;
  },
): { session: FeedSession; addedCount: number } {
  const committedSet = new Set(session.committed);
  const uncommitted = rankedPool.filter((p) => !committedSet.has(p.id));
  if (uncommitted.length === 0) return { session, addedCount: 0 };

  const wanted =
    typeof options.targetTotal === 'number'
      ? Math.max(0, options.targetTotal - session.committed.length)
      : (options.blockSize ?? SESSION_BLOCK_SIZE);
  if (wanted <= 0) return { session, addedCount: 0 };

  const shouldSpace =
    options.sortMode !== 'new' &&
    options.sortMode !== 'rising' &&
    (options.algorithm === 'median' ||
      options.algorithm === 'zscore' ||
      options.algorithm === 'velocity' ||
      options.algorithm === 'comments');

  let chosen: RankedPost[];
  let nextRecent = session.recentBySub;
  let nextLastPos = session.lastPosBySub;

  if (shouldSpace && uncommitted.length > 1) {
    // Only need to run spacing over a generous candidate slice so even 5,000-post pools stay instant
    const slice = uncommitted.slice(0, Math.max(wanted * 4, 160));
    const spaced = applySoftSpacing(slice, {
      recentBySub: session.recentBySub,
      lastPosBySub: session.lastPosBySub,
      startIndex: session.committed.length,
    });
    chosen = spaced.posts.slice(0, wanted);
    // Recompute exact recentBySub / lastPosBySub for the exact `chosen` prefix
    const exact = applySoftSpacing(chosen, {
      recentBySub: session.recentBySub,
      lastPosBySub: session.lastPosBySub,
      startIndex: session.committed.length,
    });
    nextRecent = exact.recentBySub;
    nextLastPos = exact.lastPosBySub;
  } else {
    chosen = uncommitted.slice(0, wanted);
    nextRecent = { ...session.recentBySub };
    nextLastPos = { ...session.lastPosBySub };
    let pos = session.committed.length;
    for (const p of chosen) {
      const sub = normalizeSubKey(p.subreddit);
      nextRecent[sub] = (nextRecent[sub] || 0) + 1;
      nextLastPos[sub] = pos;
      pos += 1;
    }
  }

  if (chosen.length === 0) return { session, addedCount: 0 };

  const nextCommitted = [...session.committed, ...chosen.map((p) => p.id)];
  return {
    addedCount: chosen.length,
    session: {
      ...session,
      committed: nextCommitted,
      recentBySub: nextRecent,
      lastPosBySub: nextLastPos,
      deckPos:
        options.algorithm === 'round-robin'
          ? session.deckPos + chosen.length
          : session.deckPos,
      updatedAt: Date.now(),
    },
  };
}

const positioned = new WeakMap<RankedPost, RankedPost>();

/** The post with its place in the feed. The same object as last time when neither has changed, so its card is not drawn again. */
function atPosition(post: RankedPost, rankPosition: number): RankedPost {
  if (post.rankPosition === rankPosition) return post;
  const known = positioned.get(post);
  if (known?.rankPosition === rankPosition) return known;
  const next = { ...post, rankPosition };
  positioned.set(post, next);
  return next;
}

/**
 * Forgets everything below the first `keep` posts, so that what the user has not seen yet can still be
 * put in a better order. The kept posts do not move.
 */
export function trimFeedSession(
  session: FeedSession,
  keep: number,
  subOf: (postId: string) => string | undefined,
): FeedSession {
  if (keep >= session.committed.length) return session;
  const committed = session.committed.slice(0, Math.max(0, keep));
  const recentBySub: Record<string, number> = {};
  const lastPosBySub: Record<string, number> = {};
  committed.forEach((id, pos) => {
    // The same fading as in applySoftSpacing
    for (const k of Object.keys(recentBySub)) recentBySub[k] *= SPACING_DECAY;
    const sub = normalizeSubKey(subOf(id) || '');
    if (!sub) return;
    recentBySub[sub] = (recentBySub[sub] || 0) + 1;
    lastPosBySub[sub] = pos;
  });
  return { ...session, committed, recentBySub, lastPosBySub, updatedAt: Date.now() };
}

/**
 * Orders a ranked pool strictly respecting the session's append-only committed prefix,
 * followed by any uncommitted tail (so nothing committed ever moves or disappears).
 */
export function orderByFeedSession(
  session: FeedSession | null | undefined,
  rankedPool: readonly RankedPost[],
): RankedPost[] {
  if (!session || session.committed.length === 0) return [...rankedPool];
  const wanted = new Set(session.committed);
  const byId = new Map<string, RankedPost>();
  for (const p of rankedPool) if (wanted.has(p.id)) byId.set(p.id, p);
  const ordered: RankedPost[] = [];
  const used = new Set<string>();

  for (const id of session.committed) {
    const post = byId.get(id);
    if (post && !used.has(id)) {
      ordered.push(atPosition(post, ordered.length + 1));
      used.add(id);
    }
  }
  for (const post of rankedPool) {
    if (!used.has(post.id)) {
      ordered.push(atPosition(post, ordered.length + 1));
      used.add(post.id);
    }
  }
  return ordered;
}
