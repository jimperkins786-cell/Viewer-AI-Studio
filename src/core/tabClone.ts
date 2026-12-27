import type { FeedSession } from './feedSession';
import type {
  AppSection,
  LibraryTab,
  MediaFilter,
  MediaTypeToken,
  NsfwFilter,
  RankingAlgorithm,
  RedditPost,
  SortMode,
  SubredditAbout,
  TimeWindow,
  VideoDurationFilter,
  WorkspaceId,
} from './types';

export const TAB_ID_KEY = 'viewer.tabId.v1';
export const TAB_SNAPSHOT_KEY = 'viewer.tabSnapshot.v1';

export type ReelViewMode = 'slide' | 'comic' | 'grid' | 'spread';

/** Compact view snapshot kept in sessionStorage so a duplicated tab knows what it copied. */
export interface TabSnapshot {
  v: 1;
  tabId: string;
  pathname: string;
  savedAt: number;
  section: AppSection;
  activeFeedId: string;
  activeSubreddit: string | null;
  activeUserPage: string | null;
  libraryTab: LibraryTab;
  activeFolderId: string | null;
  activeWorkspace: WorkspaceId;
  sortMode: SortMode;
  timeWindow: TimeWindow;
  algorithm: RankingAlgorithm;
  reverseOrder: boolean;
  mediaFilter: MediaFilter;
  mediaTypes: MediaTypeToken[];
  minScore: number;
  hasSoundOnly: boolean;
  durationFilter: VideoDurationFilter;
  nsfwFilter: NsfwFilter;
  activeFlairFilters: string[];
  excludedFlairFilters: string[];
  groupByFlair: boolean;
  inlineQuery: string;
  excludeWords: string;
  subFilter: string | null;
  algorithmSeedKey?: string;
  algorithmSeed?: number;
  scrollTop: number;
  visibleCount: number;
  lockedOrderIds: string[];
  anchor: { postId: string; topOffset: number } | null;
  commentsPostId?: string | null;
  commentsPostPermalink?: string | null;
  commentsFullscreen?: boolean;
  commentFocus?: string | null;
  reelActivePostId?: string | null;
  reelSlideIndex?: number;
  reelViewMode?: ReelViewMode;
  videoTimes?: Record<string, number>;
  searchQuery?: string;
  searchScope?: 'reddit' | 'subreddit' | 'feed';
  searchTargetSub?: string;
  searchSort?: string;
  searchTimeWindow?: TimeWindow;
  searchActiveTab?: string;
  suggestSeedPermalink?: string | null;
  suggestMixId?: string | null;
}

/** Rich in-memory state handed over directly from the original tab via BroadcastChannel. */
export interface TabHandoverPayload {
  snapshot: TabSnapshot;
  entities: Record<string, RedditPost>;
  postsBySub: Record<string, string[]>;
  cursorsBySub: Record<string, string | null>;
  exhaustedSubs: string[];
  errorsBySub: Record<string, string>;
  pendingSubs: string[];
  nativeOrder: Record<string, number>;
  homeAfterCursor: string | null;
  feedSessions: Record<string, FeedSession>;
  algorithmSeeds: Record<string, number>;
  filterSupplementIds: string[];
  filterSupplementAfter: string | null;
  filterSupplementKey: string;
  activeSubredditAbout: SubredditAbout | null;
  searchView?: unknown;
  suggest?: unknown;
  activeCommentsPost?: RedditPost | null;
  activeCommentsFullscreen?: boolean;
  activeCommentFocus?: string | null;
  reelContext?: unknown;
  reelActivePostId?: string | null;
  videoTimes?: Record<string, number>;
}

export interface StorageLike {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem?(key: string): void;
}

export function createTabId(): string {
  return `tab-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
}

export function getNavigationType(): string {
  if (typeof performance === 'undefined') return 'navigate';
  try {
    const entries = performance.getEntriesByType?.('navigation') as
      | Array<{ type?: string }>
      | undefined;
    return entries?.[0]?.type || 'navigate';
  } catch {
    return 'navigate';
  }
}

export function readTabSnapshot(storage: StorageLike | null | undefined): TabSnapshot | null {
  if (!storage) return null;
  try {
    const raw = storage.getItem(TAB_SNAPSHOT_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<TabSnapshot>;
    if (!parsed || parsed.v !== 1 || typeof parsed.tabId !== 'string' || !parsed.tabId) return null;
    if (typeof parsed.pathname !== 'string') return null;
    return parsed as TabSnapshot;
  } catch {
    return null;
  }
}

/**
 * Decides whether this boot is a duplicated tab (browser copied sessionStorage on a non-reload
 * navigation to the same pathname) vs a normal reload or a link opened in a new tab.
 */
export function detectDuplicateBoot(opts: {
  storage: StorageLike | null | undefined;
  pathname: string;
  navType: string;
}): { sourceTabId: string; snapshot: TabSnapshot } | null {
  if (opts.navType === 'reload') return null;
  const snapshot = readTabSnapshot(opts.storage);
  if (!snapshot) return null;
  if (snapshot.pathname !== opts.pathname) return null;
  return { sourceTabId: snapshot.tabId, snapshot };
}

/** Writes the compact tab snapshot to sessionStorage. Writes nothing in private mode and ignores quota errors. */
export function writeTabSnapshot(
  storage: StorageLike | null | undefined,
  snapshot: TabSnapshot,
  incognito: boolean,
): boolean {
  if (!storage || incognito) return false;
  try {
    storage.setItem(TAB_ID_KEY, snapshot.tabId);
    storage.setItem(TAB_SNAPSHOT_KEY, JSON.stringify(snapshot));
    return true;
  } catch {
    return false;
  }
}

// ---------------------------------------------------------------------------------------------
// Transient per-tab live media view state (zero React re-renders)
// ---------------------------------------------------------------------------------------------

let activeReelSlideIndex = 0;
let activeReelViewMode: ReelViewMode | undefined = undefined;
const pendingVideoTimes = new Map<string, number>();

export function setCurrentReelView(slideIndex: number, viewMode?: ReelViewMode): void {
  activeReelSlideIndex = Math.max(0, Math.floor(slideIndex || 0));
  activeReelViewMode = viewMode;
}

export function clearCurrentReelView(): void {
  activeReelSlideIndex = 0;
  activeReelViewMode = undefined;
}

export function getCurrentReelView(): { slideIndex: number; viewMode?: ReelViewMode } {
  return { slideIndex: activeReelSlideIndex, viewMode: activeReelViewMode };
}

export function seedPendingVideoTimes(times: Record<string, number> | undefined): void {
  pendingVideoTimes.clear();
  if (!times) return;
  for (const [id, sec] of Object.entries(times)) {
    if (typeof sec === 'number' && Number.isFinite(sec) && sec > 0.5) {
      pendingVideoTimes.set(id, sec);
    }
  }
}

export function consumePendingVideoTime(postId: string | undefined): number | null {
  if (!postId) return null;
  const sec = pendingVideoTimes.get(postId);
  if (sec === undefined) return null;
  pendingVideoTimes.delete(postId);
  return sec;
}

/** Reads current playback timestamps directly from active <video> elements in the DOM. */
export function captureLiveVideoTimes(doc: Document | null | undefined): Record<string, number> {
  const out: Record<string, number> = {};
  if (!doc || typeof doc.querySelectorAll !== 'function') return out;
  try {
    const videos = doc.querySelectorAll<HTMLVideoElement>('video[data-video-post-id]');
    videos.forEach((v) => {
      const id = v.getAttribute('data-video-post-id');
      if (id && Number.isFinite(v.currentTime) && v.currentTime > 0.5) {
        out[id] = Math.round(v.currentTime * 10) / 10;
      }
    });
  } catch {
    // ignore DOM query failures in non-browser tests
  }
  return out;
}

/** Picks only entities referenced by the open view so BroadcastChannel handover stays fast. */
export function pickHandoverEntities(
  allEntities: Record<string, RedditPost>,
  referencedIds: Iterable<string>,
  extraPosts: Array<RedditPost | null | undefined> = [],
  limit = 1500,
): Record<string, RedditPost> {
  const out: Record<string, RedditPost> = {};
  let count = 0;
  for (const post of extraPosts) {
    if (post && post.fullName && !out[post.fullName]) {
      out[post.fullName] = post;
      count += 1;
    }
  }
  for (const id of referencedIds) {
    if (count >= limit) break;
    const key = id.startsWith('t3_') ? id : `t3_${id}`;
    const post = allEntities[key] || allEntities[id];
    if (post && !out[post.fullName]) {
      out[post.fullName] = post;
      count += 1;
    }
  }
  return out;
}
