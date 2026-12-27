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
  /** True when the source returned a permanent 403/404 dead end (cached 24h to save budget). */
  deadEnd?: boolean;
  /** Error message for cached dead ends. */
  deadEndReason?: string;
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
  /** Subs per request. Defaults to 1 (solo fetch) so every community gets fair depth & unbiased medians. */
  groupSize?: number;
  /** Answer after this long with whatever has arrived; the rest is named in deferredSubs. */
  softDeadlineMs?: number;
  /** Answer early once at least this many sources have responded (fast cold start). */
  minArrivals?: number;
}

type AuthMode = 'oauth' | 'anonymous';

export interface ListingFetcherDeps {
  requestJson: (path: string) => Promise<{ data: any; authMode: AuthMode }>;
  parsePost: (raw: any, index: number) => RedditPost;
  cache: ListingCache;
  ttlMs: (sort: SortMode, t?: TimeWindow) => number;
  /** Requests that can still be made before Reddit starts refusing them. */
  budget: () => number;
  /** Epoch ms when the current Reddit rate-limit window resets (for smooth background pacing). */
  resetAt?: () => number;
  seedPosts: Record<string, RedditPost[]>;
  concurrency?: number;
}

/** Marks a sub whose listing has not been read on its own yet. */
export const FIRST_PAGE_CURSOR = '__page1__';
const COMBINED_CHUNK_SIZE = 45;
const MAX_SUBS = 1000;
const MAX_COMBINED_SUBS = 160;
/** Always leave some requests for votes, comments and opening other subs. */
const RESERVED_REQUESTS = 20;
/** Cache 403/404 dead-end subs/users for 24 hours so they don't burn rate budget. */
const DEAD_END_TTL_MS = 24 * 60 * 60_000;

/** Runs at most `size` tasks at once, in the order they were added. Urgent ones go first. */
export function createLimiter(size: number) {
  let active = 0;
  const waiting: Array<() => void> = [];
  const next = () => {
    active -= 1;
    waiting.shift()?.();
  };
  return async <T>(task: () => Promise<T>, urgent = false): Promise<T> => {
    if (active >= size) {
      await new Promise<void>((resolve) => (urgent ? waiting.unshift(resolve) : waiting.push(resolve)));
    }
    active += 1;
    try {
      return await task();
    } finally {
      next();
    }
  };
}

/** True when a source key represents a followed Reddit user (`u_username`). */
export function isUserSourceKey(key: string): boolean {
  return /^u_[a-z0-9_-]+$/i.test(key);
}

/** Builds the Reddit listing endpoint for either a subreddit or a followed user (`u_name`). */
export function buildSourceListingPath(
  sourceKey: string,
  sort: SortMode,
  t: TimeWindow,
  cursor: string | null,
  limit: number,
): string {
  const qs = new URLSearchParams({ limit: String(limit), raw_json: '1' });
  if (cursor && cursor !== FIRST_PAGE_CURSOR) qs.set('after', cursor);

  if (isUserSourceKey(sourceKey)) {
    const username = sourceKey.slice(2);
    // /user/{name}/submitted covers ALL their posts across Reddit, not just their profile!
    const userSort = sort === 'top' || sort === 'new' || sort === 'controversial' ? sort : 'hot';
    qs.set('sort', userSort);
    if (userSort === 'top' || userSort === 'controversial') qs.set('t', t);
    return `/user/${encodeURIComponent(username)}/submitted?${qs}`;
  }

  const upstreamSort = sort === 'best' ? 'hot' : sort;
  if (upstreamSort === 'top' || upstreamSort === 'controversial') qs.set('t', t);
  return `/r/${encodeURIComponent(sourceKey)}/${upstreamSort}?${qs}`;
}

/**
 * Splits subs into requests. With default `groupSize = 1`, every source runs solo so no
 * mega-sub can starve smaller subs or corrupt medians. Only groups when explicitly requested
 * with `groupSize > 1` and never mixes `u_` user sources into `/r/` multi-paths.
 */
export function planListingGroups(
  subs: string[],
  groupSize: number,
  budget: number,
  medians: Record<string, number> = {},
): string[][] {
  const userSources = subs.filter(isUserSourceKey);
  const subSources = subs.filter((s) => !isUserSourceKey(s));

  if (groupSize <= 1) {
    return [...subSources.map((s) => [s]), ...userSources.map((u) => [u])];
  }

  const affordable = Math.max(1, budget - RESERVED_REQUESTS);
  const size = Math.max(groupSize, Math.ceil(subSources.length / affordable));
  if (size <= 1) {
    return [...subSources.map((s) => [s]), ...userSources.map((u) => [u])];
  }

  // Only group subs that have known medians within ~3x of each other; unknown medians run solo
  const withMedian = subSources
    .filter((s) => typeof medians[s] === 'number' && medians[s] > 0)
    .sort((a, b) => (medians[b] ?? 100) - (medians[a] ?? 100));
  const withoutMedian = subSources.filter((s) => !(typeof medians[s] === 'number' && medians[s] > 0));

  const groups: string[][] = [];
  let bucket: string[] = [];
  let bucketTop = 0;
  for (const s of withMedian) {
    const med = medians[s];
    if (bucket.length === 0) {
      bucket = [s];
      bucketTop = med;
    } else if (bucket.length < size && bucketTop <= med * 3) {
      bucket.push(s);
    } else {
      groups.push(bucket);
      bucket = [s];
      bucketTop = med;
    }
  }
  if (bucket.length > 0) groups.push(bucket);

  for (const s of withoutMedian) groups.push([s]);
  for (const u of userSources) groups.push([u]);
  return groups;
}

/** Banned, private or gone: asking again will not help. */
export const isDeadEndMessage = (msg: string) => /\b(403|404|forbidden|not found|banned|private)\b/i.test(msg);

/** Too many requests for now. Says nothing about the community, so it has to be asked again later. */
export const isRateLimitMessage = (msg: string) => /\b429\b|too many requests/i.test(msg);

function isDeadEndError(err: unknown): boolean {
  const status = (err as { status?: number })?.status;
  if (status === 403 || status === 404) return true;
  return isDeadEndMessage(err instanceof Error ? err.message : '');
}

/** Joins answers that came in together, so the feed is put in order once instead of for each. */
export function joinListings(answers: PostsApiResponse[]): PostsApiResponse {
  const last = answers[answers.length - 1];
  if (answers.length === 1) return last;
  return {
    ...last,
    postsBySub: Object.assign({}, ...answers.map((a) => a.postsBySub)),
    cursorsBySub: Object.assign({}, ...answers.map((a) => a.cursorsBySub)),
    errorsBySub: Object.assign({}, ...answers.map((a) => a.errorsBySub)),
    exhaustedSubs: answers.flatMap((a) => a.exhaustedSubs),
    soloSubs: answers.flatMap((a) => a.soloSubs || []),
    deferredSubs: answers.flatMap((a) => a.deferredSubs || []),
  };
}

export function createListingFetcher(deps: ListingFetcherDeps) {
  const inflight = new Map<string, { limit: number; promise: Promise<CachedListing & { authMode: AuthMode }> }>();
  const limit = createLimiter(deps.concurrency ?? 12);

  const fetchEndpoint = (
    endpoint: string,
    key: string,
    params: { sort: SortMode; t: TimeWindow; limit: number; refresh?: boolean; isSolo: boolean; minArrivals?: number },
  ): Promise<CachedListing & { authMode: AuthMode | null }> => {
    if (!params.refresh) {
      const cached = deps.cache.get(key);
      if (cached) {
        if (cached.deadEnd) {
          return Promise.resolve({ ...cached, authMode: null });
        }
        if (cached.requested >= params.limit || !cached.after) {
          return Promise.resolve({ ...cached, authMode: null });
        }
      }
    }
    const pending = inflight.get(key);
    if (pending && pending.limit >= params.limit) return pending.promise;

    const promise = limit(async () => {
      try {
        const { data, authMode } = await deps.requestJson(endpoint);
        const children: any[] = (data?.data?.children || []).filter(
          (c: any) => c?.kind === 't3' && c?.data,
        );
        const page: CachedListing = {
          posts: children.map((c, idx) => deps.parsePost(c.data, idx)).filter((p) => !p.stickied),
          after: data?.data?.after || null,
          requested: params.limit,
        };
        deps.cache.set(key, page, deps.ttlMs(params.sort, params.t));
        return { ...page, authMode };
      } catch (err) {
        // Cache 403/404 dead ends for 24h on solo fetches so banned/private subs never burn budget
        if (params.isSolo && isDeadEndError(err)) {
          const reason = err instanceof Error ? err.message : 'Unavailable';
          const dead: CachedListing = {
            posts: [],
            after: null,
            requested: params.limit,
            deadEnd: true,
            deadEndReason: reason,
          };
          deps.cache.set(key, dead, DEAD_END_TTL_MS);
          return { ...dead, authMode: 'reddit-app' as unknown as AuthMode };
        }
        throw err;
      }
      // A feed being opened does not wait behind the sampling of the one before
    }, Boolean(params.minArrivals)).finally(() => {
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
    // Rate limit counts requests, not posts — default to 100 posts per solo fetch for full depth
    const pageLimit = Math.min(100, Math.max(5, params.limit ?? 100));

    const postsBySub: Record<string, RedditPost[]> = {};
    const cursorsBySub: Record<string, string | null> = {};
    const errorsBySub: Record<string, string> = {};
    const exhaustedSubs: string[] = [];
    const soloSubs: string[] = [];
    const listingOrder: string[] = [];
    let source: 'reddit-oauth' | 'reddit-app' = 'reddit-app';
    let succeeded = false;
    let arrivals = 0;

    type Job = { keys: string[]; run: () => Promise<void> };
    const jobs: Job[] = [];
    const chunkPages: RedditPost[][] = [];
    // Late answers go to the cache only: the caller already has this response
    let closed = false;
    let wakeEarly: (() => void) | null = null;
    const minArrivals = params.minArrivals ?? 0;

    const accept = (authMode: AuthMode | null) => {
      if (closed) return false;
      if (authMode === 'oauth') source = 'reddit-oauth';
      succeeded = true;
      arrivals += 1;
      if (minArrivals > 0 && arrivals >= minArrivals) wakeEarly?.();
      return true;
    };
    const fail = (keys: string[], err: unknown) => {
      if (closed) return;
      for (const k of keys) errorsBySub[k] = err instanceof Error ? err.message : 'Fetch failed';
    };

    if (params.combined && subs.length > 1) {
      const subOnly = subs.filter((s) => !isUserSourceKey(s));
      const userOnly = subs.filter(isUserSourceKey);

      for (let i = 0; i < subOnly.length; i += COMBINED_CHUNK_SIZE) {
        const idx = i / COMBINED_CHUNK_SIZE;
        const chunkKey = `__chunk:${idx}`;
        if (chunkKey in cursors && cursors[chunkKey] === null) {
          cursorsBySub[chunkKey] = null;
          continue;
        }
        if (Object.keys(cursors).length > 0 && !(chunkKey in cursors)) continue;
        const joined = subOnly.slice(i, i + COMBINED_CHUNK_SIZE).map(encodeURIComponent).join('+');
        const cursor = cursors[chunkKey] || null;
        const upstreamSort = params.sort === 'best' ? 'hot' : params.sort;
        const qs = new URLSearchParams({ limit: '100', raw_json: '1' });
        if (upstreamSort === 'top' || upstreamSort === 'controversial') qs.set('t', params.t);
        if (cursor && cursor !== FIRST_PAGE_CURSOR) qs.set('after', cursor);
        const endpoint = `/r/${joined}/${upstreamSort}?${qs}`;

        jobs.push({
          keys: [chunkKey],
          run: async () => {
            try {
              const page = await fetchEndpoint(
                endpoint,
                `comb:${joined}|${params.sort}|${params.t}|${cursor || 'p1'}`,
                { ...params, limit: 100, isSolo: false },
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

      // Even in combined mode, fetch followed users cleanly via /user/{name}/submitted
      for (const userKey of userOnly) {
        const cursor = cursors[userKey] || null;
        const endpoint = buildSourceListingPath(userKey, params.sort, params.t, cursor, 100);
        jobs.push({
          keys: [userKey],
          run: async () => {
            try {
              const page = await fetchEndpoint(
                endpoint,
                `${userKey}|${params.sort}|${params.t}|${cursor && cursor !== FIRST_PAGE_CURSOR ? cursor : 'p1'}`,
                { ...params, limit: 100, isSolo: true },
              );
              if (!accept(page.authMode)) return;
              postsBySub[userKey] = page.posts;
              cursorsBySub[userKey] = page.after;
              soloSubs.push(userKey);
              if (!page.after) exhaustedSubs.push(userKey);
              if (page.deadEnd && page.deadEndReason) errorsBySub[userKey] = page.deadEndReason;
            } catch (err) {
              fail([userKey], err);
            }
          },
        });
      }
    } else {
      const groups = planListingGroups(subs, params.groupSize ?? 1, deps.budget(), params.medians);
      for (const group of groups) {
        const isSingle = group.length === 1;
        const cursor = isSingle ? cursors[group[0]] || null : null;
        const cacheTag = cursor && cursor !== FIRST_PAGE_CURSOR ? cursor : 'p1';

        const endpoint = isSingle
          ? buildSourceListingPath(group[0], params.sort, params.t, cursor, pageLimit)
          : (() => {
              const upstreamSort = params.sort === 'best' ? 'hot' : params.sort;
              const qs = new URLSearchParams({ limit: '100', raw_json: '1' });
              if (upstreamSort === 'top' || upstreamSort === 'controversial') qs.set('t', params.t);
              return `/r/${group.map(encodeURIComponent).join('+')}/${upstreamSort}?${qs}`;
            })();
        const cacheKey = `${group.join('+')}|${params.sort}|${params.t}|${cacheTag}`;

        jobs.push({
          keys: group,
          run: async () => {
            try {
              const page = await fetchEndpoint(endpoint, cacheKey, {
                ...params,
                limit: isSingle ? pageLimit : 100,
                isSolo: isSingle,
              });
              if (!accept(page.authMode)) return;
              if (isSingle) {
                const key = group[0];
                postsBySub[key] = page.posts;
                cursorsBySub[key] = page.after;
                soloSubs.push(key);
                // Only trust `after: null` on solo fetches!
                if (!page.after) exhaustedSubs.push(key);
                if (page.deadEnd && page.deadEndReason) errorsBySub[key] = page.deadEndReason;
              } else {
                // Grouped fetch: NEVER mark subs exhausted here — a starved sub simply needs a solo retry
                for (const s of group) {
                  postsBySub[s] = [];
                  cursorsBySub[s] = FIRST_PAGE_CURSOR;
                }
                for (const post of page.posts) {
                  const key = normalizeSubKey(post.subreddit);
                  (postsBySub[key] ||= []).push(post);
                  if (page.after) cursorsBySub[key] = post.fullName;
                }
              }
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
        wakeEarly = resolve;
        timer = setTimeout(resolve, params.softDeadlineMs);
      });
      await Promise.race([all, deadline]);
      clearTimeout(timer);
      wakeEarly = null;
      // Nothing to show yet is no reason to answer: keep waiting for the first success
      while (!succeeded && pending.size > 0) {
        await Promise.race([all, new Promise((r) => setTimeout(r, 25))]);
      }
    } else {
      await all;
    }
    closed = true;

    const deferredSubs = Array.from(pending).flatMap((job) => job.keys);
    if (succeeded && !params.combined) {
      for (const [key, message] of Object.entries(errorsBySub)) {
        if (!isRateLimitMessage(message)) continue;
        delete errorsBySub[key];
        deferredSubs.push(key);
      }
    }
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
        ...(deps.resetAt ? { rateLimitResetAt: deps.resetAt() } : {}),
      };
    }

    return {
      postsBySub,
      cursorsBySub,
      exhaustedSubs,
      errorsBySub,
      source,
      rateLimitRemaining: deps.budget(),
      ...(deps.resetAt ? { rateLimitResetAt: deps.resetAt() } : {}),
      ...(soloSubs.length > 0 ? { soloSubs } : {}),
      ...(deferredSubs.length > 0 ? { deferredSubs } : {}),
      ...(listingOrder.length > 0 ? { listingOrder } : {}),
    };
  };
}
