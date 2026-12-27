import type { ActivityStatsLedger } from './activityStats';
import type { SearchHistoryEntry } from './searchHistory';
import type { RedditPost } from './types';
import { normalizeSubKey } from './ranking';

export type HistoryCategory =
  | 'all'
  | 'posts'
  | 'media'
  | 'subreddits'
  | 'users'
  | 'searches'
  | 'comments'
  | 'feeds';

export type HistoryTimeframe = 'all' | 'today' | '7d' | '30d' | '90d' | 'year';
export type HistorySortMode = 'recent' | 'most-visited' | 'oldest';

export interface ViewedPostHistoryEntry {
  fullName: string;
  id: string;
  post: RedditPost;
  viewedAt: number;
  firstViewedAt: number;
  viewCount: number;
  source?: 'feed' | 'reel' | 'comments' | 'search' | 'direct';
}

export interface WatchedMediaHistoryEntry {
  fullName: string;
  id: string;
  post: RedditPost;
  lastWatchedAt: number;
  firstWatchedAt: number;
  playCount: number;
  watchSec: number;
}

export interface SubredditHistoryEntry {
  name: string;
  lastVisitedAt: number;
  firstVisitedAt: number;
  visitCount: number;
  postsViewed: number;
  over18?: boolean;
  iconUrl?: string;
}

export interface UserHistoryEntry {
  username: string;
  lastVisitedAt: number;
  firstVisitedAt: number;
  visitCount: number;
  postsViewed: number;
  over18?: boolean;
}

export interface SearchHistoryRecord {
  id: string;
  query: string;
  scope: 'all' | 'subreddit' | 'user';
  targetSub?: string;
  targetUser?: string;
  lastSearchedAt: number;
  firstSearchedAt: number;
  searchCount: number;
}

export interface CommentThreadHistoryEntry {
  fullName: string;
  id: string;
  title: string;
  subreddit: string;
  author: string;
  permalink: string;
  thumbnailUrl?: string;
  over18: boolean;
  numComments: number;
  openedAt: number;
  openCount: number;
  post?: RedditPost;
}

export interface FeedHistoryEntry {
  feedId: string;
  name: string;
  lastVisitedAt: number;
  firstVisitedAt: number;
  visitCount: number;
}

export interface LongHistoryArchive {
  version: 1;
  posts: Record<string, ViewedPostHistoryEntry>;
  media: Record<string, WatchedMediaHistoryEntry>;
  subreddits: Record<string, SubredditHistoryEntry>;
  users: Record<string, UserHistoryEntry>;
  searches: Record<string, SearchHistoryRecord>;
  comments: Record<string, CommentThreadHistoryEntry>;
  feeds: Record<string, FeedHistoryEntry>;
  updatedAt: number;
}

/** High retention limits stored in IndexedDB so history extends for months/years without localStorage bloat. */
export const HISTORY_CAPS = {
  posts: 10_000,
  media: 5_000,
  subreddits: 5_000,
  users: 5_000,
  searches: 5_000,
  comments: 5_000,
  feeds: 2_000,
} as const;

const DB_NAME = 'viewer-long-history-v1';
const DB_VERSION = 1;
const STORE_NAME = 'archive';
const ARCHIVE_KEY = 'main';

export function emptyHistoryArchive(): LongHistoryArchive {
  return {
    version: 1,
    posts: {},
    media: {},
    subreddits: {},
    users: {},
    searches: {},
    comments: {},
    feeds: {},
    updatedAt: 0,
  };
}

/** Keeps a compact but complete RedditPost snapshot suitable for full rendering, filtering, and Reels playback. */
function compactPostSnapshot(post: RedditPost): RedditPost {
  return {
    ...post,
    selftext: post.selftext ? post.selftext.slice(0, 1500) : '',
  };
}

function pruneMapByTimestamp<T>(
  map: Record<string, T>,
  cap: number,
  getTs: (item: T) => number,
): Record<string, T> {
  const keys = Object.keys(map);
  if (keys.length <= cap) return map;
  const sorted = keys.sort((a, b) => getTs(map[b]) - getTs(map[a]));
  const next: Record<string, T> = {};
  for (let i = 0; i < cap; i += 1) {
    next[sorted[i]] = map[sorted[i]];
  }
  return next;
}

export function recordPostInHistory(
  archive: LongHistoryArchive,
  post: RedditPost,
  source: ViewedPostHistoryEntry['source'] = 'feed',
  now = Date.now(),
): LongHistoryArchive {
  if (!post?.fullName || !post.id) return archive;
  const key = post.fullName;
  const prev = archive.posts[key];
  const isNewSession = !prev || now - prev.viewedAt > 20 * 60_000;
  const entry: ViewedPostHistoryEntry = {
    fullName: key,
    id: post.id,
    post: compactPostSnapshot(post),
    viewedAt: now,
    firstViewedAt: prev ? prev.firstViewedAt : now,
    viewCount: prev ? prev.viewCount + (isNewSession ? 1 : 0) : 1,
    source: source || prev?.source || 'feed',
  };
  const posts = pruneMapByTimestamp(
    { ...archive.posts, [key]: entry },
    HISTORY_CAPS.posts,
    (e) => e.viewedAt,
  );
  return { ...archive, posts, updatedAt: now };
}

export function recordWatchedMediaInHistory(
  archive: LongHistoryArchive,
  post: RedditPost,
  watchSecDelta = 0,
  now = Date.now(),
): LongHistoryArchive {
  if (!post?.fullName || !post.id) return archive;
  const key = post.fullName;
  const prev = archive.media[key];
  const isNewPlay = !prev || now - prev.lastWatchedAt > 20 * 60_000;
  const entry: WatchedMediaHistoryEntry = {
    fullName: key,
    id: post.id,
    post: compactPostSnapshot(post),
    lastWatchedAt: now,
    firstWatchedAt: prev ? prev.firstWatchedAt : now,
    playCount: prev ? prev.playCount + (isNewPlay ? 1 : 0) : 1,
    watchSec: (prev?.watchSec || 0) + Math.max(0, Math.round(watchSecDelta)),
  };
  const media = pruneMapByTimestamp(
    { ...archive.media, [key]: entry },
    HISTORY_CAPS.media,
    (e) => e.lastWatchedAt,
  );
  return { ...archive, media, updatedAt: now };
}

export function recordSubredditInHistory(
  archive: LongHistoryArchive,
  sub: string,
  opts: { over18?: boolean; iconUrl?: string; incrementVisit?: boolean; incrementPost?: boolean } = {},
  now = Date.now(),
): LongHistoryArchive {
  const key = normalizeSubKey(sub);
  if (!key || key === 'popular' || key === 'all') return archive;
  const prev = archive.subreddits[key];
  const entry: SubredditHistoryEntry = {
    name: key,
    lastVisitedAt: now,
    firstVisitedAt: prev ? prev.firstVisitedAt : now,
    visitCount: (prev?.visitCount || 0) + (opts.incrementVisit !== false ? 1 : 0),
    postsViewed: (prev?.postsViewed || 0) + (opts.incrementPost ? 1 : 0),
    over18: opts.over18 ?? prev?.over18,
    iconUrl: opts.iconUrl || prev?.iconUrl,
  };
  const subreddits = pruneMapByTimestamp(
    { ...archive.subreddits, [key]: entry },
    HISTORY_CAPS.subreddits,
    (e) => e.lastVisitedAt,
  );
  return { ...archive, subreddits, updatedAt: now };
}

export function recordUserInHistory(
  archive: LongHistoryArchive,
  username: string,
  opts: { over18?: boolean; incrementVisit?: boolean; incrementPost?: boolean } = {},
  now = Date.now(),
): LongHistoryArchive {
  const clean = username.trim().replace(/^\/?u(ser)?\//i, '');
  const key = clean.toLowerCase();
  if (!clean || key === '[deleted]' || key === 'automoderator') return archive;
  const prev = archive.users[key];
  const entry: UserHistoryEntry = {
    username: prev?.username || clean,
    lastVisitedAt: now,
    firstVisitedAt: prev ? prev.firstVisitedAt : now,
    visitCount: (prev?.visitCount || 0) + (opts.incrementVisit !== false ? 1 : 0),
    postsViewed: (prev?.postsViewed || 0) + (opts.incrementPost ? 1 : 0),
    over18: opts.over18 ?? prev?.over18,
  };
  const users = pruneMapByTimestamp(
    { ...archive.users, [key]: entry },
    HISTORY_CAPS.users,
    (e) => e.lastVisitedAt,
  );
  return { ...archive, users, updatedAt: now };
}

export function makeSearchHistoryKey(
  query: string,
  scope: 'all' | 'subreddit' | 'user',
  targetSub?: string,
  targetUser?: string,
): string {
  const q = query.trim().toLowerCase();
  const target =
    scope === 'subreddit' && targetSub
      ? normalizeSubKey(targetSub)
      : scope === 'user' && targetUser
        ? targetUser.trim().toLowerCase()
        : '';
  return `${scope}|${target}|${q}`;
}

export function recordSearchInHistory(
  archive: LongHistoryArchive,
  params: { query: string; scope: 'all' | 'subreddit' | 'user'; targetSub?: string; targetUser?: string },
  now = Date.now(),
): LongHistoryArchive {
  const q = params.query.trim();
  if (!q) return archive;
  const key = makeSearchHistoryKey(q, params.scope, params.targetSub, params.targetUser);
  const prev = archive.searches[key];
  const entry: SearchHistoryRecord = {
    id: key,
    query: q,
    scope: params.scope,
    targetSub: params.targetSub ? normalizeSubKey(params.targetSub) : undefined,
    targetUser: params.targetUser?.trim() || undefined,
    lastSearchedAt: now,
    firstSearchedAt: prev ? prev.firstSearchedAt : now,
    searchCount: (prev?.searchCount || 0) + 1,
  };
  const searches = pruneMapByTimestamp(
    { ...archive.searches, [key]: entry },
    HISTORY_CAPS.searches,
    (e) => e.lastSearchedAt,
  );
  return { ...archive, searches, updatedAt: now };
}

export function recordCommentThreadInHistory(
  archive: LongHistoryArchive,
  post: RedditPost,
  now = Date.now(),
): LongHistoryArchive {
  if (!post?.fullName || !post.id) return archive;
  const key = post.fullName;
  const prev = archive.comments[key];
  const entry: CommentThreadHistoryEntry = {
    fullName: key,
    id: post.id,
    title: post.title,
    subreddit: post.subreddit,
    author: post.author,
    permalink: post.permalink,
    thumbnailUrl: post.thumbnailUrl || post.imageUrl || post.video?.posterUrl,
    over18: Boolean(post.over18),
    numComments: post.numComments,
    openedAt: now,
    openCount: (prev?.openCount || 0) + 1,
    post: compactPostSnapshot(post),
  };
  const comments = pruneMapByTimestamp(
    { ...archive.comments, [key]: entry },
    HISTORY_CAPS.comments,
    (e) => e.openedAt,
  );
  return { ...archive, comments, updatedAt: now };
}

export function recordFeedInHistory(
  archive: LongHistoryArchive,
  feedId: string,
  name: string,
  now = Date.now(),
): LongHistoryArchive {
  if (!feedId) return archive;
  const prev = archive.feeds[feedId];
  const entry: FeedHistoryEntry = {
    feedId,
    name: name || prev?.name || feedId,
    lastVisitedAt: now,
    firstVisitedAt: prev ? prev.firstVisitedAt : now,
    visitCount: (prev?.visitCount || 0) + 1,
  };
  const feeds = pruneMapByTimestamp(
    { ...archive.feeds, [feedId]: entry },
    HISTORY_CAPS.feeds,
    (e) => e.lastVisitedAt,
  );
  return { ...archive, feeds, updatedAt: now };
}

/**
 * Hydrates/merges existing in-app records (stats ledger, search history, read posts) into
 * the long-term history archive so users immediately see their past activity on first visit.
 */
export function backfillHistoryArchive(
  archive: LongHistoryArchive,
  sources: {
    entities?: Record<string, RedditPost>;
    readPostIds?: Set<string>;
    searchHistory?: SearchHistoryEntry[];
    activityStats?: ActivityStatsLedger | null;
  },
): LongHistoryArchive {
  let next = archive;
  const now = Date.now();
  let changed = false;

  if (sources.searchHistory && sources.searchHistory.length > 0) {
    const searches = { ...next.searches };
    for (const s of sources.searchHistory) {
      const q = (s.query || '').trim();
      if (!q) continue;
      const scope = s.scopeSub ? 'subreddit' : 'all';
      const key = makeSearchHistoryKey(q, scope, s.scopeSub);
      if (!searches[key]) {
        searches[key] = {
          id: key,
          query: q,
          scope,
          targetSub: s.scopeSub ? normalizeSubKey(s.scopeSub) : undefined,
          lastSearchedAt: s.timestamp || now,
          firstSearchedAt: s.timestamp || now,
          searchCount: 1,
        };
        changed = true;
      }
    }
    if (changed) next = { ...next, searches };
  }

  if (sources.activityStats?.devices) {
    const subs = { ...next.subreddits };
    const users = { ...next.users };
    const feeds = { ...next.feeds };
    let statsChanged = false;

    for (const bucket of Object.values(sources.activityStats.devices)) {
      const ts = bucket.updatedAt || now;
      for (const [subKey, info] of Object.entries(bucket.subVisits || {})) {
        const clean = normalizeSubKey(subKey);
        if (!clean || clean === 'popular' || clean === 'all') continue;
        if (!subs[clean]) {
          subs[clean] = {
            name: clean,
            lastVisitedAt: ts,
            firstVisitedAt: ts,
            visitCount: Math.max(1, info.visits || 0),
            postsViewed: info.postsViewed || 0,
            over18: info.over18,
          };
          statsChanged = true;
        }
      }
      for (const [uname, info] of Object.entries(bucket.userVisits || {})) {
        const key = uname.toLowerCase();
        if (!key || key === '[deleted]') continue;
        if (!users[key]) {
          users[key] = {
            username: uname,
            lastVisitedAt: ts,
            firstVisitedAt: ts,
            visitCount: Math.max(1, info.visits || 0),
            postsViewed: info.postsViewed || 0,
            over18: (info.nsfw || 0) > (info.sfw || 0),
          };
          statsChanged = true;
        }
      }
      for (const [fid, info] of Object.entries(bucket.feedVisits || {})) {
        if (!fid) continue;
        if (!feeds[fid]) {
          feeds[fid] = {
            feedId: fid,
            name: info.name || fid,
            lastVisitedAt: ts,
            firstVisitedAt: ts,
            visitCount: Math.max(1, info.visits || 0),
          };
          statsChanged = true;
        }
      }
    }
    if (statsChanged) {
      next = {
        ...next,
        subreddits: pruneMapByTimestamp(subs, HISTORY_CAPS.subreddits, (e) => e.lastVisitedAt),
        users: pruneMapByTimestamp(users, HISTORY_CAPS.users, (e) => e.lastVisitedAt),
        feeds: pruneMapByTimestamp(feeds, HISTORY_CAPS.feeds, (e) => e.lastVisitedAt),
      };
      changed = true;
    }
  }

  if (sources.entities && sources.readPostIds && sources.readPostIds.size > 0) {
    const posts = { ...next.posts };
    let postAdded = false;
    for (const post of Object.values(sources.entities)) {
      if (!sources.readPostIds.has(post.id)) continue;
      if (!posts[post.fullName]) {
        const ts = post.createdUtc ? post.createdUtc * 1000 : now;
        posts[post.fullName] = {
          fullName: post.fullName,
          id: post.id,
          post: compactPostSnapshot(post),
          viewedAt: Math.min(now, Math.max(ts, now - 60_000)),
          firstViewedAt: Math.min(now, Math.max(ts, now - 60_000)),
          viewCount: 1,
          source: 'feed',
        };
        postAdded = true;
      }
    }
    if (postAdded) {
      next = {
        ...next,
        posts: pruneMapByTimestamp(posts, HISTORY_CAPS.posts, (e) => e.viewedAt),
      };
      changed = true;
    }
  }

  return changed ? { ...next, updatedAt: now } : archive;
}

export function historyTimeframeCutoff(timeframe: HistoryTimeframe, now = Date.now()): number {
  if (timeframe === 'all') return 0;
  if (timeframe === 'today') {
    const d = new Date(now);
    d.setHours(0, 0, 0, 0);
    return d.getTime();
  }
  const days =
    timeframe === '7d' ? 7 : timeframe === '30d' ? 30 : timeframe === '90d' ? 90 : 365;
  return now - days * 86_400_000;
}

export function clearHistoryArchive(
  archive: LongHistoryArchive,
  category: HistoryCategory,
  sinceMs = 0,
): LongHistoryArchive {
  const now = Date.now();
  const keepIf = <T>(rec: Record<string, T>, getTs: (v: T) => number): Record<string, T> => {
    if (sinceMs <= 0) return {};
    const out: Record<string, T> = {};
    for (const [k, v] of Object.entries(rec)) {
      if (getTs(v) < sinceMs) out[k] = v;
    }
    return out;
  };
  if (category === 'all') {
    if (sinceMs <= 0) return { ...emptyHistoryArchive(), updatedAt: now };
    return {
      ...archive,
      posts: keepIf(archive.posts, (e) => e.viewedAt),
      media: keepIf(archive.media, (e) => e.lastWatchedAt),
      subreddits: keepIf(archive.subreddits, (e) => e.lastVisitedAt),
      users: keepIf(archive.users, (e) => e.lastVisitedAt),
      searches: keepIf(archive.searches, (e) => e.lastSearchedAt),
      comments: keepIf(archive.comments, (e) => e.openedAt),
      feeds: keepIf(archive.feeds, (e) => e.lastVisitedAt),
      updatedAt: now,
    };
  }
  if (category === 'posts') return { ...archive, posts: keepIf(archive.posts, (e) => e.viewedAt), updatedAt: now };
  if (category === 'media') return { ...archive, media: keepIf(archive.media, (e) => e.lastWatchedAt), updatedAt: now };
  if (category === 'subreddits') return { ...archive, subreddits: keepIf(archive.subreddits, (e) => e.lastVisitedAt), updatedAt: now };
  if (category === 'users') return { ...archive, users: keepIf(archive.users, (e) => e.lastVisitedAt), updatedAt: now };
  if (category === 'searches') return { ...archive, searches: keepIf(archive.searches, (e) => e.lastSearchedAt), updatedAt: now };
  if (category === 'comments') return { ...archive, comments: keepIf(archive.comments, (e) => e.openedAt), updatedAt: now };
  return { ...archive, feeds: keepIf(archive.feeds, (e) => e.lastVisitedAt), updatedAt: now };
}

export function removeHistoryEntry(
  archive: LongHistoryArchive,
  category: Exclude<HistoryCategory, 'all'>,
  key: string,
): LongHistoryArchive {
  const bucket = archive[category] as Record<string, unknown>;
  if (!(key in bucket)) return archive;
  const copy = { ...bucket };
  delete copy[key];
  return {
    ...archive,
    [category]: copy,
    updatedAt: Date.now(),
  };
}

let dbPromise: Promise<IDBDatabase | null> | null = null;

function openHistoryDb(): Promise<IDBDatabase | null> {
  if (typeof indexedDB === 'undefined') return Promise.resolve(null);
  if (dbPromise) return dbPromise;
  dbPromise = new Promise((resolve) => {
    try {
      const req = indexedDB.open(DB_NAME, DB_VERSION);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(STORE_NAME)) {
          db.createObjectStore(STORE_NAME);
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => resolve(null);
      req.onblocked = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
  return dbPromise;
}

function sanitizeArchive(raw: Partial<LongHistoryArchive> | null | undefined): LongHistoryArchive {
  if (!raw || typeof raw !== 'object') return emptyHistoryArchive();
  return {
    version: 1,
    posts: raw.posts && typeof raw.posts === 'object' ? raw.posts : {},
    media: raw.media && typeof raw.media === 'object' ? raw.media : {},
    subreddits: raw.subreddits && typeof raw.subreddits === 'object' ? raw.subreddits : {},
    users: raw.users && typeof raw.users === 'object' ? raw.users : {},
    searches: raw.searches && typeof raw.searches === 'object' ? raw.searches : {},
    comments: raw.comments && typeof raw.comments === 'object' ? raw.comments : {},
    feeds: raw.feeds && typeof raw.feeds === 'object' ? raw.feeds : {},
    updatedAt: typeof raw.updatedAt === 'number' ? raw.updatedAt : 0,
  };
}

export async function loadLongHistoryArchive(): Promise<LongHistoryArchive> {
  const db = await openHistoryDb();
  if (!db) return emptyHistoryArchive();
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(STORE_NAME, 'readonly');
      const req = tx.objectStore(STORE_NAME).get(ARCHIVE_KEY);
      req.onsuccess = () => resolve(sanitizeArchive(req.result as Partial<LongHistoryArchive> | undefined));
      req.onerror = () => resolve(emptyHistoryArchive());
      tx.onabort = () => resolve(emptyHistoryArchive());
    } catch {
      resolve(emptyHistoryArchive());
    }
  });
}

export async function saveLongHistoryArchive(archive: LongHistoryArchive): Promise<void> {
  const db = await openHistoryDb();
  if (!db) return;
  await new Promise<void>((resolve) => {
    try {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      tx.objectStore(STORE_NAME).put(archive, ARCHIVE_KEY);
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
      tx.onabort = () => resolve();
    } catch {
      resolve();
    }
  });
}
