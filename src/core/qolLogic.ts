import type { CommentNode, RedditPost, TimeWindow } from './types';
import { normalizeSubKey } from './ranking';

export interface WindowAnchor {
  postId: string;
  fullName: string;
  score: number;
  createdUtc: number;
  fromWindow: TimeWindow;
  toWindow: TimeWindow;
}

const TIME_WINDOW_RANK: Record<TimeWindow, number> = {
  hour: 1,
  day: 2,
  week: 3,
  month: 4,
  year: 5,
  all: 6,
};

export function isWiderTimeWindow(from: TimeWindow, to: TimeWindow): boolean {
  return TIME_WINDOW_RANK[to] > TIME_WINDOW_RANK[from];
}

/**
 * Applies global reverse-scroll ordering and optional time-window continuity anchor.
 *
 * When `reverseOrder` is true:
 * - If a `windowAnchor` is active (e.g., user widened Top·Day -> Top·Month and wants
 *   to climb backward from Today's top post up to Month's #1 post in ascending score order),
 *   posts are ordered starting right at/above the anchor's rank and climbing all the way to #1,
 *   followed by lower-ranked posts below the anchor so nothing is lost.
 * - Otherwise, flips the full ordered list cleanly in reverse.
 */
export function applyReverseAndAnchorOrder<T extends Pick<RedditPost, 'id' | 'fullName' | 'score'>>(
  posts: T[],
  options: {
    reverseOrder: boolean;
    windowAnchor?: WindowAnchor | null;
    anchorClimbActive?: boolean;
  },
): T[] {
  if (!options.reverseOrder || posts.length <= 1) return posts;
  return [...posts].reverse();
}

export function findWindowAnchorIndexInReversed<
  T extends Pick<RedditPost, 'id' | 'fullName' | 'score'>,
>(reversedPosts: readonly T[], anchor: WindowAnchor | null | undefined): number {
  if (!anchor || reversedPosts.length === 0) return -1;
  const exactIdx = reversedPosts.findIndex(
    (p) => p.id === anchor.postId || p.fullName === anchor.fullName,
  );
  if (exactIdx >= 0) return exactIdx;
  // Reversed list is ascending (lowest -> highest); find first post with score >= anchor.score
  const scoreIdx = reversedPosts.findIndex((p) => p.score >= anchor.score);
  return scoreIdx >= 0 ? scoreIdx : reversedPosts.length - 1;
}

export function computeVisibleCountForAnchor(
  orderedPostIds: string[],
  anchorPostId: string | null | undefined,
  currentVisibleCount: number,
  bufferBelow = 12,
  fromEnd = false,
): number {
  if (!anchorPostId) return currentVisibleCount;
  const idx = orderedPostIds.indexOf(anchorPostId);
  if (idx < 0) return currentVisibleCount;
  if (fromEnd) {
    const neededFromEnd = orderedPostIds.length - idx + bufferBelow;
    return Math.max(currentVisibleCount, Math.min(orderedPostIds.length, neededFromEnd));
  }
  return Math.max(currentVisibleCount, Math.min(orderedPostIds.length, idx + 1 + bufferBelow));
}

/**
 * Finds the best post index matching a target Unix timestamp (in seconds)
 * for long-distance "Jump to N weeks/months ago" navigation.
 * Supports both post creation time (`createdUtc`) and action/saved timestamps.
 */
export function findIndexByTimestamp(
  posts: Array<{ fullName: string; createdUtc: number }>,
  targetUnixSec: number,
  savedAtByPost?: Record<string, number>,
  mode: 'created' | 'saved' = 'created',
): number {
  if (posts.length === 0) return 0;

  let bestIdx = 0;
  let bestDiff = Number.POSITIVE_INFINITY;

  for (let i = 0; i < posts.length; i += 1) {
    const p = posts[i];
    const ts =
      mode === 'saved' && savedAtByPost && savedAtByPost[p.fullName]
        ? Math.floor(savedAtByPost[p.fullName] / 1000)
        : p.createdUtc;
    const diff = Math.abs(ts - targetUnixSec);
    if (diff < bestDiff) {
      bestDiff = diff;
      bestIdx = i;
    }
  }

  return bestIdx;
}

/**
 * Maps a 0..1 progress ratio (Top=0, Middle=0.5, Bottom=1) to a safe post index.
 */
export function findIndexByProgress(totalCount: number, progress: number): number {
  if (totalCount <= 1) return 0;
  const clamped = Math.max(0, Math.min(1, progress));
  return Math.round(clamped * (totalCount - 1));
}

export function formatShortDateAge(unixSec: number, nowSec = Date.now() / 1000): string {
  const diffSec = Math.max(0, nowSec - unixSec);
  const days = Math.floor(diffSec / 86400);
  if (days < 1) {
    const hrs = Math.max(1, Math.floor(diffSec / 3600));
    return `${hrs}h ago`;
  }
  if (days < 14) return `${days}d ago`;
  const weeks = Math.floor(days / 7);
  if (weeks < 8) return `${weeks}w ago`;
  const months = Math.floor(days / 30.4);
  if (months < 12) return `${months}mo ago`;
  const years = (days / 365.25).toFixed(1).replace(/\.0$/, '');
  return `${years}y ago`;
}

const SOURCE_KEYWORD_REGEX =
  /\b(source|sauce|artist|creator|name\s+is|her\s+name|his\s+name|original|full\s+video|link|credit|credits|found\s+it|here\s+you\s+go|ig:|twitter|x\.com|onlyfans|fansly|patreon|pixiv|deviantart|artstation|pornhub|eporner|redgifs|xvideos|imdb)\b/i;
const URL_IN_TEXT_REGEX = /(https?:\/\/[^\s)]+|\[[^\]]+\]\(https?:\/\/[^)]+\)|u\/[a-zA-Z0-9_-]{3,}|r\/[a-zA-Z0-9_]{2,})/i;

/**
 * Detects comments that likely contain the "source / sauce", artist credit,
 * creator handle, or link to the original clip/artwork.
 */
export function isSourceComment(node: CommentNode): boolean {
  const body = (node.body || '').trim();
  if (!body || body === '[deleted]' || body === '[removed]') return false;
  // Ignore pure questions like "sauce?" or "anyone have the source?"
  const stripped = body.replace(/[?!.\s]/g, '').toLowerCase();
  if (
    stripped === 'sauce' ||
    stripped === 'source' ||
    stripped === 'name' ||
    stripped === 'link' ||
    /^(anyone|anybody|who|what).{0,35}(sauce|source|name|link)\??$/i.test(body)
  ) {
    return false;
  }
  if (URL_IN_TEXT_REGEX.test(body)) return true;
  if (SOURCE_KEYWORD_REGEX.test(body) && body.length >= 12) return true;
  if (node.isSubmitter && body.length >= 10) return true;
  return false;
}

/**
 * Recursively flattens & ranks comments matching source/sauce heuristics,
 * prioritizing comments with URLs and higher scores.
 */
export function filterSourceComments(nodes: CommentNode[]): CommentNode[] {
  const matches: CommentNode[] = [];
  const walk = (list: CommentNode[]) => {
    for (const node of list) {
      if (isSourceComment(node)) {
        matches.push({ ...node, depth: 0, replies: [] });
      }
      if (Array.isArray(node.replies) && node.replies.length > 0) {
        walk(node.replies);
      }
    }
  };
  walk(nodes);

  return matches.sort((a, b) => {
    const aHasUrl = URL_IN_TEXT_REGEX.test(a.body) ? 1 : 0;
    const bHasUrl = URL_IN_TEXT_REGEX.test(b.body) ? 1 : 0;
    if (bHasUrl !== aHasUrl) return bHasUrl - aHasUrl;
    if (a.isSubmitter !== b.isSubmitter) return a.isSubmitter ? -1 : 1;
    return b.score - a.score;
  });
}

function normalizeTitleFingerprint(title: string): string {
  return title
    .toLowerCase()
    .replace(/\[[^\]]*\]/g, '')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim()
    .slice(0, 64);
}

export function getPostMediaFingerprint(post: RedditPost): string | null {
  const raw =
    post.video?.mp4Url ||
    post.video?.hlsUrl ||
    post.video?.redgifsId ||
    post.embed?.videoId ||
    post.embed?.embedUrl ||
    post.originalImageUrl ||
    post.imageUrl ||
    (post.mediaKind !== 'self' ? post.url : '');
  if (!raw) return null;
  try {
    const u = new URL(raw);
    return `${u.hostname.replace(/^www\./, '')}${u.pathname}`.toLowerCase();
  } catch {
    return raw.trim().toLowerCase();
  }
}

/**
 * Filters out:
 * 1) Muted users
 * 2) Cross-session already-viewed media URLs (optional)
 * 3) Same-author spam/crosspost floods (same author posting identical normalized title across multiple subs)
 */
const titleFingerprints = new Map<string, string>();

/** Every title of the feed is looked at each time it is filtered, so the result is kept. */
function titleFingerprintOf(title: string): string {
  let fp = titleFingerprints.get(title);
  if (fp === undefined) {
    if (titleFingerprints.size > 60_000) titleFingerprints.clear();
    fp = normalizeTitleFingerprint(title);
    titleFingerprints.set(title, fp);
  }
  return fp;
}

export function applyHygieneFilters<T extends RedditPost>(
  posts: T[],
  options: {
    mutedUsers: Set<string>;
    viewedMediaUrls?: Set<string>;
    suppressCrossSessionDupes: boolean;
    reduceSpamFloods: boolean;
    exemptPostIds?: Set<string>;
  },
): T[] {
  const seenAuthorTitle = new Set<string>();
  const out: T[] = [];

  for (const post of posts) {
    const authorLower = (post.author || '').toLowerCase();
    if (authorLower && options.mutedUsers.has(authorLower)) {
      continue;
    }

    if (
      options.suppressCrossSessionDupes &&
      options.viewedMediaUrls &&
      !options.exemptPostIds?.has(post.id)
    ) {
      const fp = getPostMediaFingerprint(post);
      if (fp && options.viewedMediaUrls.has(fp)) {
        continue;
      }
    }

    if (options.reduceSpamFloods && authorLower && authorLower !== '[deleted]') {
      const titleFp = titleFingerprintOf(post.title);
      if (titleFp.length >= 12) {
        const key = `${authorLower}::${titleFp}`;
        if (seenAuthorTitle.has(key)) {
          continue;
        }
        seenAuthorTitle.add(key);
      }
    }

    out.push(post);
  }

  return out;
}

/**
 * Extracts closely related subreddits from current posts' crosspost parents
 * and topic similarity so users can chain niche communities together.
 */
export function extractRelatedSubreddits(
  currentSub: string,
  posts: RedditPost[],
  subscribedSubs: string[] = [],
): string[] {
  const current = normalizeSubKey(currentSub);
  const counts = new Map<string, number>();

  for (const p of posts) {
    if (p.crosspostParentSub) {
      const parent = normalizeSubKey(p.crosspostParentSub);
      if (parent && parent !== current) {
        counts.set(parent, (counts.get(parent) || 0) + 3);
      }
    }
    const textMatches = `${p.title} ${p.selftext || ''}`.match(/\br\/([a-zA-Z0-9_]{2,28})\b/g) || [];
    for (const m of textMatches) {
      const sub = normalizeSubKey(m);
      if (sub && sub !== current) {
        counts.set(sub, (counts.get(sub) || 0) + 1);
      }
    }
  }

  // Also match sibling subs sharing root word with currentSub from subscribed list
  const stem = current.replace(/(porn|gifs|videos|pics|nsfw|irl|memes|art)$/i, '');
  if (stem.length >= 4) {
    for (const sub of subscribedSubs) {
      const norm = normalizeSubKey(sub);
      if (norm && norm !== current && norm.includes(stem)) {
        counts.set(norm, (counts.get(norm) || 0) + 2);
      }
    }
  }

  return Array.from(counts.entries())
    .sort((a, b) => b[1] - a[1])
    .slice(0, 8)
    .map(([sub]) => sub);
}

/**
 * Hashes a local 4-6 digit PIN with a fixed local salt using SHA-256
 * (falls back to deterministic FNV-1a hex if Web Crypto is unavailable in insecure test contexts).
 */
export async function hashPinCode(pin: string): Promise<string> {
  const clean = pin.trim();
  const payload = `viewer-local-pin-v1::${clean}`;
  if (typeof globalThis.crypto !== 'undefined' && globalThis.crypto.subtle) {
    const encoded = new TextEncoder().encode(payload);
    const digest = await globalThis.crypto.subtle.digest('SHA-256', encoded);
    return Array.from(new Uint8Array(digest))
      .map((b) => b.toString(16).padStart(2, '0'))
      .join('');
  }
  let h = 0x811c9dc5;
  for (let i = 0; i < payload.length; i += 1) {
    h ^= payload.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return `fnv-${(h >>> 0).toString(16).padStart(8, '0')}`;
}
