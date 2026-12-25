import { normalizeSubKey } from './ranking';
import type { PostsApiResponse } from './apiClient';
import type { RedditPost, SortMode, TimeWindow } from './types';

export interface ListingPage {
  posts: RedditPost[];
  after: string | null;
}

export interface CachedListing extends ListingPage {
  /** How many posts were asked for. A larger cached page also answers a smaller request. */
  requested: number;
}

export interface ListingCache {
  get(key: string): CachedListing | null;
  set(key: string, value: CachedListing, ttlMs: number): void;
}

export interface ListingRequest {
  subs: string[];
  sort: SortMode;
  t: TimeWindow;
  cursors?: Record<string, string | null>;
  limit?: number;
  refresh?: boolean;
  medians?: Record<string, number>;
  /** One listing across all subs in Reddit's own order, for feeds without balancing. */
  combined?: boolean;
  /** Subs per request. Above 1, posts are shared out between similarly sized subs. */
  groupSize?: number;
  /** Answer after this long with whatever has arrived; the rest is named in deferredSubs. */
  softDeadlineMs?: number;
}

type AuthMode = 'oauth' | 'anonymous';

export interface ListingFetcherDeps {
  requestJson: (path: string) => Promise<{ data: any; authMode: AuthMode }>;
  parsePost: (raw: any, index: number) => RedditPost;
  cache: ListingCache;
  ttlMs: (sort: SortMode) => number;
  /** Requests that can still be made before Reddit starts refusing them. */
  budget: () => number;
  seedPosts: Record<string, RedditPost[]>;
  concurrency?: number;
}

/** Marks a sub whose listing has not been read on its own yet. */
export const FIRST_PAGE_CURSOR = '__page1__';
const COMBINED_CHUNK_SIZE = 45;
const MAX_SUBS = 120;
const MAX_COMBINED_SUBS = 160;
/** Always leave some requests for votes, comments and opening other subs. */
const RESERVED_REQUESTS = 25;

/** Runs at most `size` tasks at once, in the order they were added. */
export function createLimiter(size: number) {
  let active = 0;
  const waiting: Array<() => void> = [];
  const next = () => {
    active -= 1;
    waiting.shift()?.();
  };
  return async <T>(task: () => Promise<T>): Promise<T> => {
    if (active >= size) await new Promise<void>((resolve) => waiting.push(resolve));
    active += 1;
    try {
      return await task();
    } finally {
      next();
    }
  };
}

/**
 * Splits subs into requests. Subs that usually score alike share a request, because a shared
 * listing is dominated by its biggest member and a small sub next to it would return nothing.
 */
export function planListingGroups(
  subs: string[],
  groupSize: number,
  budget: number,
  medians: Record<string, number> = {},
): string[][] {
  const affordable = Math.max(1, budget - RESERVED_REQUESTS);
  const size = Math.max(groupSize, Math.ceil(subs.length / affordable));
  if (size <= 1) return subs.map((s) => [s]);
  const ordered = [...subs].sort((a, b) => (medians[b] ?? 100) - (medians[a] ?? 100));
  const groups: string[][] = [];
  for (let i = 0; i < ordered.length; i += size) groups.push(ordered.slice(i, i + size));
  return groups;
}

export function createListingFetcher(deps: ListingFetcherDeps) {
  const inflight = new Map<string, { limit: number; promise: Promise<CachedListing & { authMode: AuthMode }> }>();
  const limit = createLimiter(deps.concurrency ?? 12);

  const fetchPage = (
    path: string,
    key: string,
    params: { sort: SortMode; t: TimeWindow; cursor: string | null; limit: number; refresh?: boolean },
  ): Promise<CachedListing & { authMode: AuthMode | null }> => {
    if (!params.refresh) {
      const cached = deps.cache.get(key);
      if (cached && (cached.requested >= params.limit || !cached.after)) {
        return Promise.resolve({ ...cached, authMode: null });
      }
    }
    const pending = inflight.get(key);
    if (pending && pending.limit >= params.limit) return pending.promise;

    const promise = limit(async () => {
      const upstreamSort = params.sort === 'best' ? 'hot' : params.sort;
      const qs = new URLSearchParams({ limit: String(params.limit), raw_json: '1' });
      if (upstreamSort === 'top' || upstreamSort === 'controversial') qs.set('t', params.t);
      if (params.cursor && params.cursor !== FIRST_PAGE_CURSOR) qs.set('after', params.cursor);
      const { data, authMode } = await deps.requestJson(`/r/${path}/${upstreamSort}?${qs}`);
      const children: any[] = (data?.data?.children || []).filter(
        (c: any) => c?.kind === 't3' && c?.data,
      );
      const page: CachedListing = {
        posts: children.map((c, idx) => deps.parsePost(c.data, idx)).filter((p) => !p.stickied),
        after: data?.data?.after || null,
        requested: params.limit,
      };
      deps.cache.set(key, page, deps.ttlMs(params.sort));
      return { ...page, authMode };
    }).finally(() => {
      if (inflight.get(key)?.promise === promise) inflight.delete(key);
    });
    inflight.set(key, { limit: params.limit, promise });
    return promise;
  };

  return async function fetchListings(params: ListingRequest): Promise<PostsApiResponse> {
    const subs = Array.from(new Set(params.subs.map(normalizeSubKey).filter(Boolean))).slice(
      0,
      params.combined ? MAX_COMBINED_SUBS : MAX_SUBS,
    );
    const cursors = params.cursors || {};
    const pageLimit = Math.min(100, Math.max(5, params.limit ?? 50));

    const postsBySub: Record<string, RedditPost[]> = {};
    const cursorsBySub: Record<string, string | null> = {};
    const errorsBySub: Record<string, string> = {};
    const exhaustedSubs: string[] = [];
    const listingOrder: string[] = [];
    let source: 'reddit-oauth' | 'reddit-app' = 'reddit-app';
    let succeeded = false;

    type Job = { keys: string[]; run: () => Promise<void> };
    const jobs: Job[] = [];
    const chunkPages: RedditPost[][] = [];
    // Late answers go to the cache only: the caller already has this response
    let closed = false;
    const accept = (authMode: AuthMode | null) => {
      if (closed) return false;
      if (authMode === 'oauth') source = 'reddit-oauth';
      succeeded = true;
      return true;
    };
    const fail = (keys: string[], err: unknown) => {
      if (closed) return;
      for (const k of keys) errorsBySub[k] = err instanceof Error ? err.message : 'Fetch failed';
    };

    if (params.combined && subs.length > 1) {
      for (let i = 0; i < subs.length; i += COMBINED_CHUNK_SIZE) {
        const idx = i / COMBINED_CHUNK_SIZE;
        const chunkKey = `__chunk:${idx}`;
        if (chunkKey in cursors && cursors[chunkKey] === null) {
          cursorsBySub[chunkKey] = null;
          continue;
        }
        if (Object.keys(cursors).length > 0 && !(chunkKey in cursors)) continue;
        const joined = subs.slice(i, i + COMBINED_CHUNK_SIZE).map(encodeURIComponent).join('+');
        const cursor = cursors[chunkKey] || null;
        jobs.push({
          keys: [chunkKey],
          run: async () => {
            try {
              const page = await fetchPage(
                joined,
                `comb:${joined}|${params.sort}|${params.t}|${cursor || 'p1'}`,
                { ...params, cursor, limit: 100 },
              );
              if (!accept(page.authMode)) return;
              chunkPages[idx] = page.posts;
              for (const post of page.posts) {
                (postsBySub[normalizeSubKey(post.subreddit)] ||= []).push(post);
              }
              cursorsBySub[chunkKey] = page.after;
            } catch (err) {
              fail([chunkKey], err);
            }
          },
        });
      }
    } else {
      const groups = planListingGroups(subs, params.groupSize ?? 1, deps.budget(), params.medians);
      for (const group of groups) {
        const isSingle = group.length === 1;
        const cursor = isSingle ? cursors[group[0]] || null : null;
        const path = group.map(encodeURIComponent).join('+');
        jobs.push({
          keys: group,
          run: async () => {
            try {
              const page = await fetchPage(
                path,
                `${path}|${params.sort}|${params.t}|${cursor && cursor !== FIRST_PAGE_CURSOR ? cursor : 'p1'}`,
                { ...params, cursor, limit: isSingle ? pageLimit : 100 },
              );
              if (!accept(page.authMode)) return;
              if (isSingle) {
                postsBySub[group[0]] = page.posts;
                cursorsBySub[group[0]] = page.after;
              } else {
                for (const s of group) {
                  postsBySub[s] = [];
                  cursorsBySub[s] = page.after ? FIRST_PAGE_CURSOR : null;
                }
                for (const post of page.posts) {
                  const key = normalizeSubKey(post.subreddit);
                  (postsBySub[key] ||= []).push(post);
                  // Reddit pages by post name, so a sub can carry on alone from its last shared post
                  if (page.after) cursorsBySub[key] = post.fullName;
                }
              }
              if (!page.after) exhaustedSubs.push(...group);
            } catch (err) {
              fail(group, err);
            }
          },
        });
      }
    }

    const pending = new Set(jobs);
    const all = Promise.all(
      jobs.map((job) => job.run().finally(() => pending.delete(job))),
    ).then(() => undefined);
    if (params.softDeadlineMs) {
      let timer: ReturnType<typeof setTimeout> | undefined;
      const deadline = new Promise<void>((resolve) => {
        timer = setTimeout(resolve, params.softDeadlineMs);
      });
      await Promise.race([all, deadline]);
      clearTimeout(timer);
      // Nothing to show yet is no reason to answer: keep waiting for the first success
      while (!succeeded && pending.size > 0) {
        await Promise.race([all, new Promise((r) => setTimeout(r, 25))]);
      }
    } else {
      await all;
    }
    closed = true;

    const deferredSubs = Array.from(pending).flatMap((job) => job.keys);
    if (chunkPages.length > 0) {
      const longest = Math.max(...chunkPages.map((p) => p?.length || 0));
      for (let i = 0; i < longest; i += 1) {
        for (const page of chunkPages) if (page?.[i]) listingOrder.push(page[i].fullName);
      }
    }

    if (!succeeded && deferredSubs.length === 0 && Object.keys(cursors).length === 0) {
      const wanted = subs.filter((s) => deps.seedPosts[s]);
      for (const s of wanted.length > 0 ? wanted : Object.keys(deps.seedPosts)) {
        postsBySub[s] = deps.seedPosts[s];
        cursorsBySub[s] = null;
        exhaustedSubs.push(s);
      }
      return {
        postsBySub,
        cursorsBySub,
        exhaustedSubs,
        errorsBySub,
        source: 'seed',
        rateLimitRemaining: deps.budget(),
      };
    }

    return {
      postsBySub,
      cursorsBySub,
      exhaustedSubs,
      errorsBySub,
      source,
      rateLimitRemaining: deps.budget(),
      ...(deferredSubs.length > 0 ? { deferredSubs } : {}),
      ...(listingOrder.length > 0 ? { listingOrder } : {}),
    };
  };
}
