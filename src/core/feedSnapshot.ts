import type { HomeApiResponse, PostsApiResponse } from './apiClient';
import { computeMedian, normalizeSubKey } from './ranking';
import type { RedditPost } from './types';

/** Everything loaded for one feed, by post name. The posts themselves live in the store. */
export interface FeedSnapshot {
  /** Per sub, in the order Reddit listed them. */
  postsBySub: Record<string, string[]>;
  cursorsBySub: Record<string, string | null>;
  exhaustedSubs: string[];
  errorsBySub: Record<string, string>;
  homeAfterCursor: string | null;
  /** Position in Reddit's own mixed listing, for feeds that come as one. */
  nativeOrder: Record<string, number>;
  /** Subs of this feed that have not been asked for yet. */
  pendingSubs: string[];
  dataSource: 'reddit-oauth' | 'reddit-app' | 'seed' | null;
  loadedAt: number;
}

export function emptySnapshot(pendingSubs: string[] = []): FeedSnapshot {
  return {
    postsBySub: {},
    cursorsBySub: {},
    exhaustedSubs: [],
    errorsBySub: {},
    homeAfterCursor: null,
    nativeOrder: {},
    pendingSubs,
    dataSource: null,
    loadedAt: Date.now(),
  };
}

export interface MergeResult {
  snapshot: FeedSnapshot;
  entities: Record<string, RedditPost>;
  medians: Record<string, number>;
}

/** Adds an answer from Reddit to a feed. Posts already there keep their place in the listing. */
export function mergeListings(
  prev: FeedSnapshot,
  resp: PostsApiResponse | HomeApiResponse,
  entities: Record<string, RedditPost>,
  reconcile: (incoming: RedditPost, existing: RedditPost | undefined) => RedditPost,
  opts: { asked?: string[]; home?: boolean } = {},
): MergeResult {
  const nextEntities = { ...entities };
  const postsBySub = { ...prev.postsBySub };
  const medians: Record<string, number> = {};
  const nativeOrder = { ...prev.nativeOrder };
  let position = Object.keys(nativeOrder).length;
  const arrived: string[] = [];

  const soloSet =
    'soloSubs' in resp && Array.isArray(resp.soloSubs)
      ? new Set(resp.soloSubs.map(normalizeSubKey))
      : null;

  for (const [rawKey, posts] of Object.entries(resp.postsBySub)) {
    const key = normalizeSubKey(rawKey);
    const known = new Set(postsBySub[key]);
    const list = [...(postsBySub[key] || [])];
    for (const post of posts) {
      const merged = reconcile(post, nextEntities[post.fullName]);
      nextEntities[merged.fullName] = merged;
      if (!known.has(merged.fullName)) {
        known.add(merged.fullName);
        list.push(merged.fullName);
        arrived.push(merged.fullName);
      }
    }
    postsBySub[key] = list;
    // Never save a median from a grouped fetch — only solo fetches give an unbiased sub distribution
    const isSoloSource = !opts.home && (!soloSet || soloSet.has(key));
    if (isSoloSource && list.length >= 10) {
      const scores = list.slice(0, 25).map((id) => Math.max(0, nextEntities[id]?.score ?? 0));
      if (scores.length >= 10) medians[key] = Math.floor(computeMedian(scores));
    }
  }

  const isListing = 'cursorsBySub' in resp;
  const order = 'listingOrder' in resp ? resp.listingOrder : undefined;
  for (const id of order || (opts.home ? arrived : [])) {
    if (!(id in nativeOrder)) {
      nativeOrder[id] = position;
      position += 1;
    }
  }

  const settled = new Set((opts.asked || []).map(normalizeSubKey));
  for (const s of (isListing && resp.deferredSubs) || []) settled.delete(normalizeSubKey(s));
  const errorsBySub = { ...prev.errorsBySub };
  if (isListing) {
    for (const s of settled) delete errorsBySub[s];
    Object.assign(errorsBySub, resp.errorsBySub);
  }

  return {
    entities: nextEntities,
    medians,
    snapshot: {
      postsBySub,
      cursorsBySub: isListing ? { ...prev.cursorsBySub, ...resp.cursorsBySub } : prev.cursorsBySub,
      exhaustedSubs: isListing
        ? Array.from(new Set([...prev.exhaustedSubs, ...resp.exhaustedSubs.map(normalizeSubKey)]))
        : prev.exhaustedSubs,
      errorsBySub,
      homeAfterCursor: 'after' in resp ? resp.after : prev.homeAfterCursor,
      nativeOrder,
      pendingSubs: prev.pendingSubs.filter((s) => !settled.has(s)),
      dataSource: resp.source,
      loadedAt: prev.loadedAt,
    },
  };
}
