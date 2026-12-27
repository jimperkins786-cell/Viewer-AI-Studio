import type { RedgifsPage, RedgifsSearchParams } from './redgifsPosts';
import type { Rule34SearchResult, Rule34TagEntry } from './rule34Posts';
import type { TaggedSourceStatus } from './taggedSource';
import type { ResolvedRedgifsMedia } from './mediaAccelerator';
import type { FlairOption } from './flairs';
import type {
  AccountInfo,
  CommentNode,
  CommentSort,
  FeedGroup,
  FilterPreset,
  InboxBox,
  InboxMessage,
  Multireddit,
  RedditPost,
  SavedFolder,
  SortMode,
  SubredditAbout,
  SubredditSortPref,
  TimeWindow,
  UserProfile,
  UserSearchResult,
  UserTagEntry,
  WeightSet,
  WorkspaceId,
} from './types';
import type { ActivityStatsLedger } from './activityStats';
import type { SearchHistoryEntry } from './searchHistory';
import { getNativeRedditClient } from './nativeRedditClient';
import { getMediaAccelerator } from './mediaAccelerator';
import type { CommentListAnswer, CommentListAsk } from './commentSearch';

export interface ApkBuildInfo {
  available: boolean;
  filename: string;
  version: string;
  appId: string;
  sizeBytes: number;
  builtAt: string | null;
  sha256: string | null;
  downloadUrl: string;
}

export interface DesktopBuildInfo {
  available: boolean;
  filename: string;
  version: string;
  sizeBytes: number;
  builtAt: string | null;
  sha256: string | null;
  downloadUrl: string;
}

export interface PostsApiResponse {
  postsBySub: Record<string, RedditPost[]>;
  cursorsBySub: Record<string, string | null>;
  exhaustedSubs: string[];
  errorsBySub: Record<string, string>;
  source: 'reddit-oauth' | 'reddit-app' | 'seed';
  rateLimitRemaining?: number;
  rateLimitResetAt?: number;
  /** Still loading when the soft deadline passed; asking again picks them up. */
  deferredSubs?: string[];
  /** Sources fetched solo (safe to trust for medians & exhaustion). */
  soloSubs?: string[];
  /** Reddit's own order across subs, for feeds shown without balancing. */
  listingOrder?: string[];
}

export interface SearchAsk {
  q: string;
  subs: string[];
  sort: string;
  t: TimeWindow;
  after?: string | null;
  nsfw: boolean;
  limit?: number;
}

export interface SearchAnswer {
  posts: RedditPost[];
  after: string | null;
  source?: 'seed';
}

export interface HomeApiResponse {
  postsBySub: Record<string, RedditPost[]>;
  after: string | null;
  source: 'reddit-oauth' | 'reddit-app' | 'seed';
  rateLimitRemaining?: number;
  rateLimitResetAt?: number;
}

export interface CommentsApiResponse {
  post?: RedditPost;
  comments: CommentNode[];
  moreIds: string[];
  moreCount: number;
  source: 'reddit' | 'seed';
}

export interface PersistedPrefsPayload {
  weightsBySub: Record<string, number>;
  customFeeds: Array<{
    id: string;
    name: string;
    subreddits: string[];
    kind: 'custom';
    description?: string;
  }>;
  readPostIds: string[];
  settings: Record<string, unknown>;
  searchHistory: Array<SearchHistoryEntry | string>;
  savedFolders?: SavedFolder[];
  followedUsers?: string[];
  mutedUsers?: string[];
  userTags?: Record<string, UserTagEntry>;
  filterPresets?: FilterPreset[];
  sortBySubreddit?: Record<string, SubredditSortPref>;
  viewedMediaUrls?: string[];
  savedAtByPost?: Record<string, number>;
  workspaceFeedIds?: Record<WorkspaceId, string>;
  /** Lowercase username -> when their profile or feed was last opened. */
  creatorVisits?: Record<string, number>;
  weightSets?: WeightSet[];
  feedGroups?: FeedGroup[];
  /** Change times and deletions, see prefsSync.ts. */
  syncMeta?: string;
  updatedAt: number;
}

export function isNativeCapacitor(): boolean {
  if (typeof window === 'undefined') return false;
  const cap = (window as unknown as { Capacitor?: { isNativePlatform?: () => boolean } }).Capacitor;
  return Boolean(cap?.isNativePlatform?.());
}

export async function resolveDirectMediaUrl(
  url: string | undefined,
  quality: 'max' | 'high' | 'data-saver' = 'max',
): Promise<string | undefined> {
  return getMediaAccelerator().resolveDirectMediaUrl(url, quality);
}

/** Browsers drop requests of a page that is closing, unless marked. They allow that up to 64 KB. */
function outlivesPage(init?: RequestInit): boolean {
  return (
    typeof document !== 'undefined' &&
    document.visibilityState === 'hidden' &&
    typeof init?.body === 'string' &&
    new TextEncoder().encode(init.body).length < 60_000
  );
}

async function jsonFetch<T>(url: string, init?: RequestInit): Promise<T> {
  const res = await fetch(url, {
    credentials: 'include',
    ...init,
    ...(outlivesPage(init) ? { keepalive: true } : {}),
    headers: {
      'Content-Type': 'application/json',
      ...(init?.headers || {}),
    },
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const errMsg = (data as { error?: string }).error || `Request failed (${res.status})`;
    const err = new Error(errMsg) as Error & { status?: number; code?: string };
    err.status = res.status;
    err.code = (data as { code?: string }).code;
    throw err;
  }
  return data as T;
}

export const apiClient = {
  getApkInfo(): Promise<ApkBuildInfo> {
    if (isNativeCapacitor()) {
      return Promise.resolve({
        available: false,
        filename: 'Viewer-Android.apk',
        version: '1.2.0',
        appId: 'com.viewer.reddit',
        sizeBytes: 0,
        builtAt: null,
        sha256: null,
        downloadUrl: '/downloads/Viewer-Android.apk',
      });
    }
    return jsonFetch<ApkBuildInfo>('/api/apk/info');
  },

  getDesktopInfo(): Promise<DesktopBuildInfo> {
    if (isNativeCapacitor()) {
      return Promise.resolve({
        available: false,
        filename: 'Viewer-Windows.exe',
        version: '1.2.0',
        sizeBytes: 0,
        builtAt: null,
        sha256: null,
        downloadUrl: '/downloads/Viewer-Windows.exe',
      });
    }
    return jsonFetch<DesktopBuildInfo>('/api/desktop/info');
  },

  getAuthStatus(): Promise<AccountInfo> {
    if (isNativeCapacitor()) return getNativeRedditClient().getAuthStatus();
    return jsonFetch<AccountInfo>('/api/me/sync');
  },

  refreshAccountSync(): Promise<AccountInfo> {
    if (isNativeCapacitor()) return getNativeRedditClient().refreshAccountSync();
    return jsonFetch<AccountInfo>('/api/me/sync?refresh=1');
  },

  getAuthUrl(mode: 'web' | 'installed' = 'web'): Promise<{ url: string; redirectUri: string; mode: string }> {
    if (isNativeCapacitor()) return getNativeRedditClient().getAuthUrl();
    return jsonFetch(`/api/auth/url?mode=${encodeURIComponent(mode)}`);
  },

  onAccountUpdated(cb: (info: AccountInfo) => void): () => void {
    if (isNativeCapacitor()) return getNativeRedditClient().onAccountUpdated(cb);
    return () => {};
  },

  exchangeInstalledCode(
    codeOrUrl: string,
    redirectUri = 'http://127.0.0.1',
  ): Promise<{ ok: boolean; username?: string; account?: AccountInfo }> {
    if (isNativeCapacitor()) return getNativeRedditClient().exchangeInstalledCode(codeOrUrl, redirectUri);
    return jsonFetch('/api/auth/exchange-code', {
      method: 'POST',
      body: JSON.stringify({ codeOrUrl, redirectUri }),
    });
  },

  logout(): Promise<{ ok: boolean }> {
    if (isNativeCapacitor()) return getNativeRedditClient().logout();
    return jsonFetch('/api/auth/logout', { method: 'POST', body: '{}' });
  },

  fetchHomeFeed(params: {
    sort: SortMode;
    t: TimeWindow;
    after?: string | null;
    limit?: number;
    refresh?: boolean;
  }): Promise<HomeApiResponse> {
    if (isNativeCapacitor()) return getNativeRedditClient().fetchHomeFeed(params);
    const qs = new URLSearchParams({
      sort: params.sort,
      t: params.t,
      limit: String(params.limit ?? 100),
    });
    if (params.after) qs.set('after', params.after);
    if (params.refresh) qs.set('refresh', '1');
    return jsonFetch<HomeApiResponse>(`/api/home?${qs.toString()}`);
  },

  fetchPosts(params: {
    subs: string[];
    sort: SortMode;
    t: TimeWindow;
    cursors?: Record<string, string | null>;
    limit?: number;
    refresh?: boolean;
    medians?: Record<string, number>;
    combined?: boolean;
    groupSize?: number;
    softDeadlineMs?: number;
    minArrivals?: number;
  }): Promise<PostsApiResponse> {
    if (isNativeCapacitor()) return getNativeRedditClient().fetchPosts(params);
    const qs = new URLSearchParams({
      subs: params.subs.join(','),
      sort: params.sort,
      t: params.t,
      limit: String(params.limit ?? 100),
    });
    if (params.cursors && Object.keys(params.cursors).length > 0) {
      qs.set('cursors', JSON.stringify(params.cursors));
    }
    if (params.medians && Object.keys(params.medians).length > 0) {
      qs.set('medians', JSON.stringify(params.medians));
    }
    if (params.refresh) qs.set('refresh', '1');
    if (params.combined) qs.set('combined', '1');
    if (params.groupSize && params.groupSize > 1) qs.set('group', String(params.groupSize));
    if (params.softDeadlineMs) qs.set('deadline', String(params.softDeadlineMs));
    if (params.minArrivals && params.minArrivals > 0) qs.set('minArrivals', String(params.minArrivals));
    return jsonFetch<PostsApiResponse>(`/api/posts?${qs.toString()}`);
  },

  fetchComments(permalink: string, sort: CommentSort, refresh = false): Promise<CommentsApiResponse> {
    if (isNativeCapacitor()) return getNativeRedditClient().fetchComments(permalink, sort, refresh);
    const qs = new URLSearchParams({ permalink, sort });
    if (refresh) qs.set('refresh', '1');
    return jsonFetch<CommentsApiResponse>(`/api/comments?${qs.toString()}`);
  },

  /** The newest comments of some communities, or those of one person. */
  fetchCommentList(ask: CommentListAsk): Promise<CommentListAnswer> {
    if (isNativeCapacitor()) return getNativeRedditClient().fetchCommentList(ask);
    const qs = new URLSearchParams();
    for (const key of ['author', 'sort', 't', 'after'] as const) if (ask[key]) qs.set(key, ask[key] as string);
    if (ask.subs?.length) qs.set('subs', ask.subs.join(','));
    return jsonFetch(`/api/comment-list?${qs.toString()}`);
  },

  fetchMoreComments(linkFullName: string, childrenIds: string[], sort: CommentSort): Promise<{ comments: CommentNode[] }> {
    if (isNativeCapacitor()) return getNativeRedditClient().fetchMoreComments(linkFullName, childrenIds, sort);
    return jsonFetch('/api/morechildren', {
      method: 'POST',
      body: JSON.stringify({ linkFullName, children: childrenIds, sort }),
    });
  },

  fetchSubredditAbout(sub: string): Promise<SubredditAbout> {
    if (isNativeCapacitor()) return getNativeRedditClient().fetchSubredditAbout(sub);
    return jsonFetch(`/api/subreddit/${encodeURIComponent(sub)}/about`);
  },

  fetchSubFlairs(sub: string): Promise<FlairOption[]> {
    if (isNativeCapacitor()) return getNativeRedditClient().fetchSubFlairs(sub);
    return jsonFetch(`/api/subreddit/${encodeURIComponent(sub)}/flairs`);
  },

  searchSubreddits(
    q: string,
    nsfw = false,
    after?: string | null,
    limit = 100,
  ): Promise<{ subreddits: SubredditAbout[]; after: string | null }> {
    if (isNativeCapacitor()) return getNativeRedditClient().searchSubreddits(q, nsfw, after, limit);
    const qs = new URLSearchParams({ q, nsfw: nsfw ? '1' : '0', limit: String(limit) });
    if (after) qs.set('after', after);
    return jsonFetch(`/api/subreddits/search?${qs.toString()}`);
  },

  searchUsers(
    q: string,
    nsfw = false,
    after?: string | null,
    limit = 100,
  ): Promise<{ users: UserSearchResult[]; after: string | null }> {
    if (isNativeCapacitor()) return getNativeRedditClient().searchUsers(q, nsfw, after, limit);
    const qs = new URLSearchParams({ q, nsfw: nsfw ? '1' : '0', limit: String(limit) });
    if (after) qs.set('after', after);
    return jsonFetch(`/api/users/search?${qs.toString()}`);
  },

  searchPosts(params: {
    q: string;
    subs?: string[];
    sort?: string;
    t?: TimeWindow;
    after?: string | null;
    nsfw?: boolean;
  }): Promise<{ posts: RedditPost[]; after: string | null; source?: 'seed' }> {
    if (isNativeCapacitor()) return getNativeRedditClient().searchPosts(params);
    const qs = new URLSearchParams({
      q: params.q,
      sort: params.sort || 'top',
      t: params.t || 'all',
      nsfw: params.nsfw ? '1' : '0',
    });
    if (params.subs && params.subs.length > 0) qs.set('subs', params.subs.join(','));
    if (params.after) qs.set('after', params.after);
    return jsonFetch(`/api/search?${qs.toString()}`);
  },

  /** Several searches at once. `onAnswer` is called for each as it comes in; null means it failed. */
  async searchMany(asks: SearchAsk[], onAnswer: (index: number, answer: SearchAnswer | null) => void): Promise<void> {
    const answered = new Set<number>();
    const give = (i: number, answer: SearchAnswer | null) => {
      if (answered.has(i)) return;
      answered.add(i);
      onAnswer(i, answer && answer.source !== 'seed' ? answer : null);
    };
    if (isNativeCapacitor()) {
      let next = 0;
      const work = async () => {
        while (next < asks.length) {
          const i = next;
          next += 1;
          give(i, await getNativeRedditClient().searchPosts(asks[i]).catch(() => null));
        }
      };
      await Promise.all(Array.from({ length: 8 }, work));
      return;
    }
    try {
      const res = await fetch('/api/search-many', {
        method: 'POST',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ asks }),
      });
      if (!res.ok || !res.body) throw new Error(`Search failed (${res.status})`);
      const reader = res.body.pipeThrough(new TextDecoderStream()).getReader();
      let rest = '';
      for (;;) {
        const { done, value } = await reader.read();
        rest += value || '';
        const lines = rest.split('\n');
        rest = lines.pop() || '';
        for (const line of lines) {
          if (!line) continue;
          const { i, ...answer } = JSON.parse(line) as SearchAnswer & { i: number };
          give(i, answer);
        }
        if (done) break;
      }
    } catch {
      // Whatever has not been answered counts as failed below
    }
    asks.forEach((_, i) => give(i, null));
  },

  fetchRandomSubreddit(
    nsfw = false,
    exclude?: string,
  ): Promise<{ subreddit: string; over18: boolean; source: string }> {
    if (isNativeCapacitor()) {
      const pool = nsfw
        ? ['nsfw_gif', 'gonewild', 'realgirls', 'holdthemoan', 'nsfw_gifs', '60fpsporn', 'hentai']
        : ['earthporn', 'architecture', 'analog', 'comics', 'interestingasfuck', 'cozyplaces', 'art'];
      const filtered = pool.filter((s) => s !== exclude);
      const pick = filtered[Math.floor(Math.random() * filtered.length)] || pool[0];
      return Promise.resolve({ subreddit: pick, over18: nsfw, source: 'fallback' });
    }
    const qs = new URLSearchParams({ nsfw: nsfw ? '1' : '0' });
    if (exclude) qs.set('exclude', exclude);
    return jsonFetch(`/api/random-subreddit?${qs.toString()}`);
  },

  fetchUserProfile(username: string): Promise<UserProfile> {
    if (isNativeCapacitor()) return getNativeRedditClient().fetchUserProfile(username);
    return jsonFetch(`/api/user/${encodeURIComponent(username)}/about`);
  },

  fetchUserPosts(
    username: string,
    type: 'submitted' | 'saved' | 'upvoted' | 'downvoted' | 'hidden',
    sort: SortMode = 'new',
    t: TimeWindow = 'all',
    after?: string | null,
    limit?: number,
  ): Promise<{ posts: RedditPost[]; after: string | null; source: string }> {
    if (isNativeCapacitor()) return getNativeRedditClient().fetchUserPosts(username, type, sort, t, after);
    const qs = new URLSearchParams({ type, sort, t });
    if (after) qs.set('after', after);
    if (limit) qs.set('limit', String(limit));
    return jsonFetch(`/api/user/${encodeURIComponent(username)}/posts?${qs.toString()}`);
  },

  async fetchPostsById(ids: string[]): Promise<RedditPost[]> {
    if (isNativeCapacitor()) return getNativeRedditClient().fetchPostsById(ids);
    const res = await jsonFetch<{ posts: RedditPost[] }>(`/api/posts-by-id?ids=${encodeURIComponent(ids.join(','))}`);
    return res.posts;
  },

  fetchRedgifsUser(username: string, page = 1, order: 'new' | 'top' = 'new'): Promise<RedgifsPage> {
    if (isNativeCapacitor()) return getMediaAccelerator().fetchRedgifsUser(username, page, order);
    return jsonFetch<RedgifsPage>(`/api/redgifs-user/${encodeURIComponent(username)}?page=${page}&order=${order}`);
  },

  fetchRedgifsGif(id: string): Promise<ResolvedRedgifsMedia | null> {
    const clean = id.toLowerCase().replace(/[^a-z0-9_-]/g, '');
    if (!clean) return Promise.resolve(null);
    if (isNativeCapacitor()) return getMediaAccelerator().fetchRedgifsGif(clean);
    return jsonFetch<ResolvedRedgifsMedia>(`/api/redgifs/gif/${encodeURIComponent(clean)}`).catch(() => null);
  },

  searchRedgifs(params: RedgifsSearchParams): Promise<RedgifsPage> {
    if (isNativeCapacitor()) return getMediaAccelerator().searchRedgifs(params);
    const qs = new URLSearchParams();
    if (params.tags?.length) qs.set('tags', params.tags.join(','));
    if (params.niche) qs.set('niche', params.niche);
    if (params.searchText) qs.set('q', params.searchText);
    if (params.order) qs.set('order', params.order);
    if (params.count) qs.set('count', String(params.count));
    if (params.page) qs.set('page', String(params.page));
    if (params.type) qs.set('type', params.type);
    return jsonFetch<RedgifsPage>(`/api/redgifs/search?${qs.toString()}`).catch(() => ({
      items: [],
      page: 1,
      pages: 1,
      total: 0,
    }));
  },

  getRule34Status(): Promise<TaggedSourceStatus> {
    if (isNativeCapacitor()) {
      return Promise.resolve({ id: 'rule34', configured: false, keyFilePath: '', backoffSec: 0 });
    }
    return jsonFetch<TaggedSourceStatus>('/api/rule34/status').catch(() => ({
      id: 'rule34',
      configured: false,
      keyFilePath: '',
      backoffSec: 0,
    }));
  },

  searchRule34(params: {
    tags: string[];
    pid?: number;
    limit?: number;
    hideAiMade?: boolean;
  }): Promise<Rule34SearchResult> {
    if (isNativeCapacitor()) {
      return Promise.resolve({ items: [], pid: 0, filteredCount: 0 });
    }
    const qs = new URLSearchParams();
    if (params.tags.length > 0) qs.set('tags', params.tags.join(','));
    if (params.pid) qs.set('pid', String(params.pid));
    if (params.limit) qs.set('limit', String(params.limit));
    if (params.hideAiMade === false) qs.set('hideAi', '0');
    return jsonFetch<Rule34SearchResult>(`/api/rule34/search?${qs.toString()}`).catch(() => ({
      items: [],
      pid: params.pid || 0,
      filteredCount: 0,
      error: 'Rule34 request failed.',
    }));
  },

  fetchRule34Tags(names: string[]): Promise<{ tags: Rule34TagEntry[]; error?: string }> {
    if (isNativeCapacitor() || names.length === 0) {
      return Promise.resolve({ tags: [] });
    }
    const qs = new URLSearchParams({ names: names.slice(0, 20).join(',') });
    return jsonFetch<{ tags: Rule34TagEntry[]; error?: string }>(`/api/rule34/tags?${qs.toString()}`).catch(() => ({
      tags: [],
    }));
  },

  fetchPostByPermalink(permalink: string): Promise<{ post: RedditPost | null }> {
    if (isNativeCapacitor()) return getNativeRedditClient().fetchPostByPermalink(permalink);
    return jsonFetch(`/api/post-by-permalink?permalink=${encodeURIComponent(permalink)}`);
  },

  vote(fullName: string, dir: 1 | 0 | -1): Promise<{ ok: boolean; synced: boolean }> {
    if (isNativeCapacitor()) return getNativeRedditClient().vote(fullName, dir);
    return jsonFetch('/api/reddit/vote', {
      method: 'POST',
      body: JSON.stringify({ fullName, dir }),
    });
  },

  save(fullName: string, save: boolean): Promise<{ ok: boolean; synced: boolean }> {
    if (isNativeCapacitor()) return getNativeRedditClient().save(fullName, save);
    return jsonFetch('/api/reddit/save', {
      method: 'POST',
      body: JSON.stringify({ fullName, save }),
    });
  },

  hide(fullName: string, hide: boolean): Promise<{ ok: boolean; synced: boolean }> {
    if (isNativeCapacitor()) return getNativeRedditClient().hide(fullName, hide);
    return jsonFetch('/api/reddit/hide', {
      method: 'POST',
      body: JSON.stringify({ fullName, hide }),
    });
  },

  subscribe(subreddit: string, action: 'sub' | 'unsub'): Promise<{ ok: boolean; synced: boolean }> {
    if (isNativeCapacitor()) return getNativeRedditClient().subscribe(subreddit, action);
    return jsonFetch('/api/reddit/subscribe', {
      method: 'POST',
      body: JSON.stringify({ subreddit, action }),
    });
  },

  submitComment(parentFullName: string, text: string): Promise<{ ok: boolean; comment: CommentNode }> {
    if (isNativeCapacitor()) return getNativeRedditClient().submitComment(parentFullName, text);
    return jsonFetch('/api/reddit/comment', {
      method: 'POST',
      body: JSON.stringify({ parentFullName, text }),
    });
  },

  editComment(thingFullName: string, text: string): Promise<{ ok: boolean }> {
    if (isNativeCapacitor()) return getNativeRedditClient().editComment(thingFullName, text);
    return jsonFetch('/api/reddit/edit', {
      method: 'POST',
      body: JSON.stringify({ thingFullName, text }),
    });
  },

  deleteThing(thingFullName: string): Promise<{ ok: boolean }> {
    if (isNativeCapacitor()) return getNativeRedditClient().deleteThing(thingFullName);
    return jsonFetch('/api/reddit/delete', {
      method: 'POST',
      body: JSON.stringify({ thingFullName }),
    });
  },

  syncMultireddit(payload: {
    displayName: string;
    subreddits: string[];
    visibility?: 'private' | 'public' | 'hidden';
    sourcePath?: string;
    description?: string;
  }): Promise<{ ok: boolean; multireddit: Multireddit }> {
    if (isNativeCapacitor()) return getNativeRedditClient().syncMultireddit(payload);
    return jsonFetch('/api/multi/sync-to-reddit', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  deleteMultireddit(sourcePath: string): Promise<{ ok: boolean }> {
    if (isNativeCapacitor()) return getNativeRedditClient().deleteMultireddit(sourcePath);
    return jsonFetch('/api/multi/delete', {
      method: 'POST',
      body: JSON.stringify({ sourcePath }),
    });
  },

  importPublicProfile(username: string): Promise<{
    username: string;
    inferredSubs: string[];
    multireddits: Multireddit[];
  }> {
    if (isNativeCapacitor()) return getNativeRedditClient().importPublicProfile(username);
    return jsonFetch(`/api/user/${encodeURIComponent(username)}/profile-sync`);
  },

  fetchMessages(box: InboxBox, after?: string | null): Promise<{ messages: InboxMessage[]; after: string | null; source: string }> {
    if (isNativeCapacitor()) return getNativeRedditClient().fetchMessages(box, after);
    const qs = new URLSearchParams({ box });
    if (after) qs.set('after', after);
    return jsonFetch(`/api/me/messages?${qs.toString()}`);
  },

  markMessagesRead(payload: { all?: boolean; id?: string }): Promise<{ ok: boolean }> {
    if (isNativeCapacitor()) return getNativeRedditClient().markMessagesRead(payload);
    return jsonFetch('/api/me/messages/read', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  composeMessage(to: string, subject: string, text: string): Promise<{ ok: boolean }> {
    if (isNativeCapacitor()) return getNativeRedditClient().composeMessage(to, subject, text);
    return jsonFetch('/api/me/messages/compose', {
      method: 'POST',
      body: JSON.stringify({ to, subject, text }),
    });
  },

  loadServerPrefs(): Promise<PersistedPrefsPayload | null> {
    if (isNativeCapacitor()) return getNativeRedditClient().loadServerPrefs();
    return jsonFetch<PersistedPrefsPayload | null>('/api/sync/prefs');
  },

  /** Returns the stored result: what was sent merged with what other windows had saved. */
  saveServerPrefs(prefs: PersistedPrefsPayload): Promise<{ ok: boolean; prefs?: PersistedPrefsPayload }> {
    if (isNativeCapacitor()) return getNativeRedditClient().saveServerPrefs(prefs);
    return jsonFetch('/api/sync/prefs', {
      method: 'POST',
      body: JSON.stringify(prefs),
    });
  },

  loadServerStats(): Promise<ActivityStatsLedger | null> {
    if (isNativeCapacitor()) return Promise.resolve(null);
    return jsonFetch<ActivityStatsLedger | null>('/api/sync/stats');
  },

  saveServerStats(
    ledger: ActivityStatsLedger,
    replace = false,
  ): Promise<{ ok: boolean; ledger: ActivityStatsLedger }> {
    if (isNativeCapacitor()) return Promise.resolve({ ok: true, ledger });
    return jsonFetch('/api/sync/stats', {
      method: 'POST',
      body: JSON.stringify({ ledger, replace }),
    });
  },
};
