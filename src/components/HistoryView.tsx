import React, { useDeferredValue, useMemo, useState } from 'react';
import {
  ArrowUpDown,
  CheckSquare,
  ChevronsUpDown,
  Clock,
  EyeOff,
  FileText,
  Filter,
  Film,
  Hash,
  History as HistoryIcon,
  Layers,
  MessageSquare,
  Play,
  Search,
  Trash2,
  User,
  UserCheck,
  UserPlus,
  X,
} from 'lucide-react';
import {
  HISTORY_CAPS,
  historyTimeframeCutoff,
  type CommentThreadHistoryEntry,
  type FeedHistoryEntry,
  type HistoryCategory,
  type HistorySortMode,
  type HistoryTimeframe,
  type SearchHistoryRecord,
  type SubredditHistoryEntry,
  type UserHistoryEntry,
  type ViewedPostHistoryEntry,
  type WatchedMediaHistoryEntry,
} from '../core/historyStore';
import { matchesPostFilter } from '../core/postFilter';
import { applyReverseAndAnchorOrder } from '../core/qolLogic';
import type { RedditPost } from '../core/types';
import { usePostFilter, usePublishFilterSource, useVideoFacts } from '../hooks/usePostFilter';
import { useScrollAnchorRestore } from '../core/useScrollAnchorRestore';
import { useViewerStore } from '../store/viewerStore';
import { ActiveFilterLine } from './FilterPanel';
import { pageWidth, PostList } from './PostList';

const CATEGORIES: Array<{ id: HistoryCategory; label: string; icon: React.ReactNode }> = [
  { id: 'all', label: 'All Activity', icon: <HistoryIcon className="w-3.5 h-3.5" /> },
  { id: 'posts', label: 'Posts', icon: <FileText className="w-3.5 h-3.5" /> },
  { id: 'media', label: 'Watched Media', icon: <Film className="w-3.5 h-3.5" /> },
  { id: 'subreddits', label: 'Subreddits', icon: <Hash className="w-3.5 h-3.5" /> },
  { id: 'users', label: 'Users', icon: <User className="w-3.5 h-3.5" /> },
  { id: 'searches', label: 'Searches', icon: <Search className="w-3.5 h-3.5" /> },
  { id: 'comments', label: 'Comments', icon: <MessageSquare className="w-3.5 h-3.5" /> },
  { id: 'feeds', label: 'Feeds & Multis', icon: <Layers className="w-3.5 h-3.5" /> },
];

const TIMEFRAMES: Array<{ id: HistoryTimeframe; label: string }> = [
  { id: 'all', label: 'All time' },
  { id: 'today', label: 'Today' },
  { id: '7d', label: '7 days' },
  { id: '30d', label: '30 days' },
  { id: '90d', label: '90 days' },
  { id: 'year', label: '1 year' },
];

const SORTS: Array<{ id: HistorySortMode; label: string }> = [
  { id: 'recent', label: 'Most recent' },
  { id: 'most-visited', label: 'Most viewed' },
  { id: 'oldest', label: 'Oldest first' },
];

function formatRelativeTime(ts: number): string {
  if (!ts) return '';
  const diff = Math.max(0, Date.now() - ts);
  const sec = Math.floor(diff / 1000);
  if (sec < 60) return 'just now';
  const min = Math.floor(sec / 60);
  if (min < 60) return `${min}m ago`;
  const hr = Math.floor(min / 60);
  if (hr < 24) return `${hr}h ago`;
  const day = Math.floor(hr / 24);
  if (day < 30) return `${day}d ago`;
  return new Date(ts).toLocaleDateString(undefined, {
    month: 'short',
    day: 'numeric',
    year: day > 300 ? 'numeric' : undefined,
  });
}

function formatWatchDuration(sec: number): string {
  if (sec <= 0) return '';
  if (sec < 60) return `${sec}s watched`;
  const m = Math.floor(sec / 60);
  const s = sec % 60;
  return s > 0 ? `${m}m ${s}s watched` : `${m}m watched`;
}

function matchesTokens(haystack: string, tokens: string[]): boolean {
  if (tokens.length === 0) return true;
  const lower = haystack.toLowerCase();
  return tokens.every((tok) => lower.includes(tok));
}

type UnifiedEvent =
  | { kind: 'post'; key: string; ts: number; count: number; item: ViewedPostHistoryEntry }
  | { kind: 'media'; key: string; ts: number; count: number; item: WatchedMediaHistoryEntry }
  | { kind: 'subreddit'; key: string; ts: number; count: number; item: SubredditHistoryEntry }
  | { kind: 'user'; key: string; ts: number; count: number; item: UserHistoryEntry }
  | { kind: 'search'; key: string; ts: number; count: number; item: SearchHistoryRecord }
  | { kind: 'comment'; key: string; ts: number; count: number; item: CommentThreadHistoryEntry }
  | { kind: 'feed'; key: string; ts: number; count: number; item: FeedHistoryEntry };

export function HistoryView() {
  const {
    historyArchive,
    entities,
    settings,
    account,
    followedUsers,
    incognitoMode,
    reverseOrder,
    toggleReverseOrder,
    setQuickScrollOpen,
    filterBarOpen,
    setFilterBarOpen,
    selection,
    setSelecting,
    openSubreddit,
    expandUserProfileToPage,
    executeFullSearch,
    openComments,
    selectFeed,
    openReel,
    toggleSubscribe,
    toggleFollowUser,
    removeHistoryItem,
    clearHistory,
    userTags,
  } = useViewerStore();

  const [category, setCategory] = useState<HistoryCategory>('posts');
  const [timeframe, setTimeframe] = useState<HistoryTimeframe>('all');
  const [sortMode, setSortMode] = useState<HistorySortMode>('recent');
  const [typedQuery, setTypedQuery] = useState('');
  const [confirmClear, setConfirmClear] = useState(false);
  const [allLimit, setAllLimit] = useState(60);
  const query = useDeferredValue(typedQuery);

  useScrollAnchorRestore([category, reverseOrder]);

  const { criteria: filterCriteria, active: filterActive, activeCount: activeFilterCount } = usePostFilter();

  const cutoff = useMemo(() => historyTimeframeCutoff(timeframe), [timeframe]);
  const tokens = useMemo(
    () =>
      query
        .trim()
        .toLowerCase()
        .split(/\s+/)
        .filter(Boolean),
    [query],
  );

  // Live merged post objects (uses latest vote/save/hide state from `entities` when available)
  const resolvePost = (snapshot: RedditPost): RedditPost => entities[snapshot.fullName] || snapshot;

  const counts = useMemo(() => {
    const posts = Object.keys(historyArchive.posts).length;
    const media = Object.keys(historyArchive.media).length;
    const subreddits = Object.keys(historyArchive.subreddits).length;
    const users = Object.keys(historyArchive.users).length;
    const searches = Object.keys(historyArchive.searches).length;
    const comments = Object.keys(historyArchive.comments).length;
    const feeds = Object.keys(historyArchive.feeds).length;
    return {
      all: posts + media + subreddits + users + searches + comments + feeds,
      posts,
      media,
      subreddits,
      users,
      searches,
      comments,
      feeds,
    };
  }, [historyArchive]);

  const postEntryByFullName = historyArchive.posts;
  const mediaEntryByFullName = historyArchive.media;

  const filteredPosts = useMemo(() => {
    const entries = Object.values(historyArchive.posts).filter((e) => e.viewedAt >= cutoff);
    entries.sort((a, b) => {
      if (sortMode === 'oldest') return a.viewedAt - b.viewedAt;
      if (sortMode === 'most-visited') return b.viewCount - a.viewCount || b.viewedAt - a.viewedAt;
      return b.viewedAt - a.viewedAt;
    });
    const list: RedditPost[] = [];
    for (const entry of entries) {
      const post = resolvePost(entry.post);
      if (tokens.length > 0) {
        const tag = userTags[post.author.toLowerCase()]?.label || '';
        const hay = `${post.title} r/${post.subreddit} u/${post.author} ${post.flairText || ''} ${post.domain || ''} ${tag}`;
        if (!matchesTokens(hay, tokens)) continue;
      }
      list.push(post);
    }
    return applyReverseAndAnchorOrder(list, { reverseOrder });
  }, [historyArchive.posts, entities, cutoff, sortMode, tokens, userTags, reverseOrder]);

  const filteredMedia = useMemo(() => {
    const entries = Object.values(historyArchive.media).filter((e) => e.lastWatchedAt >= cutoff);
    entries.sort((a, b) => {
      if (sortMode === 'oldest') return a.lastWatchedAt - b.lastWatchedAt;
      if (sortMode === 'most-visited') {
        return b.playCount - a.playCount || b.watchSec - a.watchSec || b.lastWatchedAt - a.lastWatchedAt;
      }
      return b.lastWatchedAt - a.lastWatchedAt;
    });
    const list: RedditPost[] = [];
    for (const entry of entries) {
      const post = resolvePost(entry.post);
      if (tokens.length > 0) {
        const tag = userTags[post.author.toLowerCase()]?.label || '';
        const hay = `${post.title} r/${post.subreddit} u/${post.author} ${post.flairText || ''} ${post.domain || ''} ${tag}`;
        if (!matchesTokens(hay, tokens)) continue;
      }
      list.push(post);
    }
    return applyReverseAndAnchorOrder(list, { reverseOrder });
  }, [historyArchive.media, entities, cutoff, sortMode, tokens, userTags, reverseOrder]);

  const activePostSource = category === 'media' ? filteredMedia : filteredPosts;
  const visiblePostList = useMemo(
    () =>
      filterActive
        ? activePostSource.filter((p) => matchesPostFilter(p, filterCriteria))
        : activePostSource,
    [activePostSource, filterActive, filterCriteria],
  );

  // Publish posts to global FilterPanel so multi-flair, multi-media, NSFW, score, duration, etc. work everywhere in History
  usePublishFilterSource(activePostSource, visiblePostList.length);
  useVideoFacts(activePostSource, false);

  const filteredSubreddits = useMemo(() => {
    const list = Object.values(historyArchive.subreddits).filter((e) => {
      if (e.lastVisitedAt < cutoff) return false;
      if (settings.nsfwMode === 'hide' && e.over18) return false;
      if (filterCriteria.nsfwFilter === 'sfw' && e.over18) return false;
      if (filterCriteria.nsfwFilter === 'only' && !e.over18) return false;
      return matchesTokens(`r/${e.name} ${e.name}`, tokens);
    });
    list.sort((a, b) => {
      if (sortMode === 'oldest') return a.lastVisitedAt - b.lastVisitedAt;
      if (sortMode === 'most-visited') {
        return b.visitCount + b.postsViewed - (a.visitCount + a.postsViewed) || b.lastVisitedAt - a.lastVisitedAt;
      }
      return b.lastVisitedAt - a.lastVisitedAt;
    });
    return reverseOrder ? [...list].reverse() : list;
  }, [historyArchive.subreddits, cutoff, settings.nsfwMode, filterCriteria.nsfwFilter, tokens, sortMode, reverseOrder]);

  const filteredUsers = useMemo(() => {
    const list = Object.values(historyArchive.users).filter((e) => {
      if (e.lastVisitedAt < cutoff) return false;
      if (settings.nsfwMode === 'hide' && e.over18) return false;
      if (filterCriteria.nsfwFilter === 'sfw' && e.over18) return false;
      if (filterCriteria.nsfwFilter === 'only' && !e.over18) return false;
      const tag = userTags[e.username.toLowerCase()]?.label || '';
      return matchesTokens(`u/${e.username} ${e.username} ${tag}`, tokens);
    });
    list.sort((a, b) => {
      if (sortMode === 'oldest') return a.lastVisitedAt - b.lastVisitedAt;
      if (sortMode === 'most-visited') {
        return b.visitCount + b.postsViewed - (a.visitCount + a.postsViewed) || b.lastVisitedAt - a.lastVisitedAt;
      }
      return b.lastVisitedAt - a.lastVisitedAt;
    });
    return reverseOrder ? [...list].reverse() : list;
  }, [historyArchive.users, cutoff, settings.nsfwMode, filterCriteria.nsfwFilter, tokens, userTags, sortMode, reverseOrder]);

  const filteredSearches = useMemo(() => {
    const list = Object.values(historyArchive.searches).filter((e) => {
      if (e.lastSearchedAt < cutoff) return false;
      return matchesTokens(`${e.query} ${e.targetSub || ''} ${e.targetUser || ''} ${e.scope}`, tokens);
    });
    list.sort((a, b) => {
      if (sortMode === 'oldest') return a.lastSearchedAt - b.lastSearchedAt;
      if (sortMode === 'most-visited') return b.searchCount - a.searchCount || b.lastSearchedAt - a.lastSearchedAt;
      return b.lastSearchedAt - a.lastSearchedAt;
    });
    return reverseOrder ? [...list].reverse() : list;
  }, [historyArchive.searches, cutoff, tokens, sortMode, reverseOrder]);

  const filteredComments = useMemo(() => {
    const list = Object.values(historyArchive.comments).filter((e) => {
      if (e.openedAt < cutoff) return false;
      if (settings.nsfwMode === 'hide' && e.over18) return false;
      if (filterActive && e.post && !matchesPostFilter(resolvePost(e.post), filterCriteria)) return false;
      return matchesTokens(`${e.title} r/${e.subreddit} u/${e.author}`, tokens);
    });
    list.sort((a, b) => {
      if (sortMode === 'oldest') return a.openedAt - b.openedAt;
      if (sortMode === 'most-visited') return b.openCount - a.openCount || b.openedAt - a.openedAt;
      return b.openedAt - a.openedAt;
    });
    return reverseOrder ? [...list].reverse() : list;
  }, [historyArchive.comments, entities, cutoff, settings.nsfwMode, filterActive, filterCriteria, tokens, sortMode, reverseOrder]);

  const filteredFeeds = useMemo(() => {
    const list = Object.values(historyArchive.feeds).filter((e) => {
      if (e.lastVisitedAt < cutoff) return false;
      return matchesTokens(`${e.name} ${e.feedId}`, tokens);
    });
    list.sort((a, b) => {
      if (sortMode === 'oldest') return a.lastVisitedAt - b.lastVisitedAt;
      if (sortMode === 'most-visited') return b.visitCount - a.visitCount || b.lastVisitedAt - a.lastVisitedAt;
      return b.lastVisitedAt - a.lastVisitedAt;
    });
    return reverseOrder ? [...list].reverse() : list;
  }, [historyArchive.feeds, cutoff, tokens, sortMode, reverseOrder]);

  const unifiedTimeline = useMemo<UnifiedEvent[]>(() => {
    if (category !== 'all') return [];
    const events: UnifiedEvent[] = [];
    for (const post of visiblePostList) {
      const e = historyArchive.posts[post.fullName];
      if (!e) continue;
      events.push({ kind: 'post', key: `post:${e.fullName}`, ts: e.viewedAt, count: e.viewCount, item: e });
    }
    for (const e of filteredSubreddits) {
      events.push({ kind: 'subreddit', key: `sub:${e.name}`, ts: e.lastVisitedAt, count: e.visitCount, item: e });
    }
    for (const e of filteredUsers) {
      events.push({ kind: 'user', key: `user:${e.username.toLowerCase()}`, ts: e.lastVisitedAt, count: e.visitCount, item: e });
    }
    for (const e of filteredSearches) {
      events.push({ kind: 'search', key: `search:${e.id}`, ts: e.lastSearchedAt, count: e.searchCount, item: e });
    }
    for (const e of filteredComments) {
      events.push({ kind: 'comment', key: `comment:${e.fullName}`, ts: e.openedAt, count: e.openCount, item: e });
    }
    for (const e of filteredFeeds) {
      events.push({ kind: 'feed', key: `feed:${e.feedId}`, ts: e.lastVisitedAt, count: e.visitCount, item: e });
    }
    events.sort((a, b) => {
      if (sortMode === 'oldest') return a.ts - b.ts;
      if (sortMode === 'most-visited') return b.count - a.count || b.ts - a.ts;
      return b.ts - a.ts;
    });
    return reverseOrder ? events.reverse() : events;
  }, [
    category,
    visiblePostList,
    historyArchive.posts,
    filteredSubreddits,
    filteredUsers,
    filteredSearches,
    filteredComments,
    filteredFeeds,
    sortMode,
    reverseOrder,
  ]);

  const isPostCategory = category === 'posts' || category === 'media';
  const containerWidth = isPostCategory ? pageWidth(settings.layoutMode) : 'max-w-[960px]';
  const containerPadding =
    isPostCategory && settings.layoutMode === 'autofit' ? 'px-0 md:px-2' : 'px-3 md:px-6';

  const mediaPlayable = useMemo(
    () => visiblePostList.filter((p) => ['image', 'gallery', 'video', 'gif', 'embed'].includes(p.mediaKind)),
    [visiblePostList],
  );

  return (
    <div
      className={`${containerWidth} mx-auto ${containerPadding} py-4 md:py-6 space-y-4 pb-24`}
      data-testid="history-view"
      data-layout={isPostCategory ? settings.layoutMode : undefined}
    >
      {/* Header */}
      <div className={isPostCategory && settings.layoutMode === 'autofit' ? 'px-3 md:px-4 space-y-4' : 'space-y-4'}>
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h2 className="font-display text-xl font-bold flex items-center gap-2" style={{ color: 'var(--text-primary)' }}>
              <HistoryIcon className="w-5 h-5" style={{ color: 'var(--accent)' }} />
              <span>History</span>
            </h2>
            <p className="text-xs mt-0.5" style={{ color: 'var(--text-muted)' }}>
              Long-term on-device archive (up to {HISTORY_CAPS.posts.toLocaleString()} posts &{' '}
              {HISTORY_CAPS.subreddits.toLocaleString()} entries per category).
            </p>
          </div>

          <div className="flex items-center gap-1.5 flex-wrap">
            {isPostCategory && mediaPlayable.length > 0 && (
              <button
                type="button"
                onClick={() => openReel(mediaPlayable, 0, category === 'media' ? 'Watched Media History' : 'Post History')}
                className="px-3 py-2 rounded-[var(--radius-control)] border text-xs font-semibold flex items-center gap-1.5 hover:bg-[var(--bg-hover)]"
                style={{
                  borderColor: 'var(--accent)',
                  backgroundColor: 'var(--accent-soft)',
                  color: 'var(--accent)',
                }}
              >
                <Play className="w-3.5 h-3.5" />
                <span>Reels ({mediaPlayable.length})</span>
              </button>
            )}
            <button
              type="button"
              onClick={() => setFilterBarOpen(!filterBarOpen)}
              aria-pressed={filterActive}
              data-testid="history-filter-btn"
              className="px-3 py-2 rounded-[var(--radius-control)] border text-xs font-medium flex items-center gap-1.5 hover:bg-[var(--bg-hover)]"
              style={{
                borderColor: filterActive ? 'var(--accent)' : 'var(--border-subtle)',
                backgroundColor: filterActive ? 'var(--accent-soft)' : 'transparent',
                color: filterActive ? 'var(--accent)' : 'var(--text-primary)',
              }}
            >
              <Filter className="w-3.5 h-3.5" />
              <span>Filter</span>
              {activeFilterCount > 0 && (
                <span
                  className="font-mono-tabular text-[10px] font-semibold px-1.5 rounded"
                  style={{ backgroundColor: 'var(--accent)', color: 'var(--accent-fg)' }}
                >
                  {activeFilterCount}
                </span>
              )}
            </button>
            {isPostCategory && settings.enableMultiSelect && visiblePostList.length > 0 && (
              <button
                type="button"
                onClick={() => setSelecting(!selection)}
                aria-pressed={Boolean(selection)}
                className="px-3 py-2 rounded-[var(--radius-control)] border text-xs font-medium flex items-center gap-1.5 hover:bg-[var(--bg-hover)]"
                style={{
                  borderColor: selection ? 'var(--accent)' : 'var(--border-subtle)',
                  color: selection ? 'var(--accent)' : 'var(--text-primary)',
                }}
              >
                <CheckSquare className="w-3.5 h-3.5" />
                <span>Select</span>
              </button>
            )}
            {isPostCategory && settings.enableQuickScroll && visiblePostList.length > 0 && (
              <button
                type="button"
                onClick={() => setQuickScrollOpen(true)}
                className="px-3 py-2 rounded-[var(--radius-control)] border text-xs font-medium flex items-center gap-1.5 hover:bg-[var(--bg-hover)]"
                style={{ borderColor: 'var(--border-subtle)', color: 'var(--text-primary)' }}
              >
                <ChevronsUpDown className="w-3.5 h-3.5" style={{ color: 'var(--accent)' }} />
                <span>Jump</span>
              </button>
            )}
            {settings.enableReverseScroll && (
              <button
                type="button"
                onClick={toggleReverseOrder}
                aria-pressed={reverseOrder}
                className="px-3 py-2 rounded-[var(--radius-control)] border text-xs font-medium flex items-center gap-1.5 hover:bg-[var(--bg-hover)]"
                style={{
                  borderColor: reverseOrder ? 'var(--accent)' : 'var(--border-subtle)',
                  backgroundColor: reverseOrder ? 'var(--accent-soft)' : 'transparent',
                  color: reverseOrder ? 'var(--accent)' : 'var(--text-primary)',
                }}
              >
                <ArrowUpDown className="w-3.5 h-3.5" />
                <span>{reverseOrder ? 'Reversed' : 'Reverse'}</span>
              </button>
            )}
            {counts[category] > 0 && (
              <button
                type="button"
                onClick={() => setConfirmClear((v) => !v)}
                data-testid="history-clear-btn"
                className="px-3 py-2 rounded-[var(--radius-control)] border text-xs font-medium flex items-center gap-1.5 hover:bg-[var(--bg-hover)]"
                style={{ borderColor: 'var(--border-subtle)', color: 'var(--text-secondary)' }}
              >
                <Trash2 className="w-3.5 h-3.5" />
                <span>Clear</span>
              </button>
            )}
          </div>
        </div>

        {/* Incognito banner */}
        {incognitoMode && (
          <div
            className="px-3.5 py-2.5 rounded-xl border flex items-center gap-2 text-xs"
            style={{
              backgroundColor: 'var(--bg-elevated)',
              borderColor: 'var(--border-strong)',
              color: 'var(--text-secondary)',
            }}
          >
            <EyeOff className="w-4 h-4 shrink-0" style={{ color: 'var(--accent)' }} />
            <span>Incognito Mode is active — new browsing, searches, and views are paused from History.</span>
          </div>
        )}

        {/* Confirm Clear Strip */}
        {confirmClear && (
          <div
            className="p-3 rounded-xl border flex flex-wrap items-center justify-between gap-2 text-xs"
            style={{
              backgroundColor: 'var(--bg-surface)',
              borderColor: 'var(--border-strong)',
            }}
          >
            <span style={{ color: 'var(--text-primary)' }}>
              Clear{' '}
              <strong>
                {category === 'all' ? 'all browsing history' : `${CATEGORIES.find((c) => c.id === category)?.label} history`}
              </strong>
              ?
            </span>
            <div className="flex items-center gap-1.5 flex-wrap">
              <button
                type="button"
                onClick={() => {
                  clearHistory(category, Date.now() - 86_400_000);
                  setConfirmClear(false);
                }}
                className="px-2.5 py-1.5 rounded-lg border font-medium hover:bg-[var(--bg-hover)]"
                style={{ borderColor: 'var(--border-subtle)', color: 'var(--text-primary)' }}
              >
                Last 24h only
              </button>
              <button
                type="button"
                onClick={() => {
                  clearHistory(category, 0);
                  setConfirmClear(false);
                }}
                className="px-2.5 py-1.5 rounded-lg font-semibold"
                style={{ backgroundColor: '#ef4444', color: '#ffffff' }}
              >
                Clear everything in tab
              </button>
              <button
                type="button"
                onClick={() => setConfirmClear(false)}
                className="px-2.5 py-1.5 rounded-lg hover:bg-[var(--bg-hover)]"
                style={{ color: 'var(--text-muted)' }}
              >
                Cancel
              </button>
            </div>
          </div>
        )}

        {/* Category Tabs */}
        <div
          role="tablist"
          aria-label="History categories"
          className="flex items-center gap-1.5 overflow-x-auto no-scrollbar pb-0.5"
        >
          {CATEGORIES.map((tab) => {
            const active = category === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                role="tab"
                aria-selected={active}
                data-testid={`history-tab-${tab.id}`}
                onClick={() => {
                  setCategory(tab.id);
                  setConfirmClear(false);
                }}
                className="px-3 py-2 rounded-[var(--radius-control)] border text-xs font-semibold flex items-center gap-1.5 whitespace-nowrap shrink-0 transition-colors"
                style={{
                  backgroundColor: active ? 'var(--accent-soft)' : 'var(--bg-surface)',
                  borderColor: active ? 'var(--accent)' : 'var(--border-subtle)',
                  color: active ? 'var(--accent)' : 'var(--text-secondary)',
                }}
              >
                {tab.icon}
                <span>{tab.label}</span>
                <span className="font-mono-tabular text-[11px] opacity-75">{counts[tab.id]}</span>
              </button>
            );
          })}
        </div>

        {/* Search + Timeframe + Sort Controls */}
        <div className="flex flex-wrap items-center gap-2">
          <div
            className="flex-1 min-w-[200px] flex items-center gap-2 px-3 py-2 rounded-[var(--radius-control)] border"
            style={{
              backgroundColor: 'var(--bg-surface)',
              borderColor: 'var(--border-subtle)',
            }}
          >
            <Search className="w-3.5 h-3.5 shrink-0" style={{ color: 'var(--text-muted)' }} />
            <input
              type="text"
              value={typedQuery}
              onChange={(e) => setTypedQuery(e.target.value)}
              placeholder="Search history by title, r/sub, u/user, flair, or search term..."
              aria-label="Search history"
              data-testid="history-search-input"
              className="w-full min-w-0 bg-transparent text-xs focus:outline-none"
              style={{ color: 'var(--text-primary)' }}
            />
            {typedQuery && (
              <button
                type="button"
                onClick={() => setTypedQuery('')}
                aria-label="Clear search"
                className="p-0.5 rounded hover:bg-[var(--bg-hover)]"
                style={{ color: 'var(--text-muted)' }}
              >
                <X className="w-3.5 h-3.5" />
              </button>
            )}
          </div>

          <select
            value={timeframe}
            onChange={(e) => setTimeframe(e.target.value as HistoryTimeframe)}
            aria-label="History timeframe"
            data-testid="history-timeframe-select"
            className="px-2.5 py-2 rounded-[var(--radius-control)] border text-xs font-medium"
            style={{
              backgroundColor: 'var(--bg-surface)',
              borderColor: 'var(--border-subtle)',
              color: 'var(--text-primary)',
            }}
          >
            {TIMEFRAMES.map((tf) => (
              <option key={tf.id} value={tf.id}>
                {tf.label}
              </option>
            ))}
          </select>

          <select
            value={sortMode}
            onChange={(e) => setSortMode(e.target.value as HistorySortMode)}
            aria-label="History sort order"
            data-testid="history-sort-select"
            className="px-2.5 py-2 rounded-[var(--radius-control)] border text-xs font-medium"
            style={{
              backgroundColor: 'var(--bg-surface)',
              borderColor: 'var(--border-subtle)',
              color: 'var(--text-primary)',
            }}
          >
            {SORTS.map((s) => (
              <option key={s.id} value={s.id}>
                {s.label}
              </option>
            ))}
          </select>
        </div>

        <ActiveFilterLine />
      </div>

      {/* Category Views */}
      {isPostCategory && (
        <>
          {visiblePostList.length === 0 ? (
            <EmptyHistoryCard
              title={category === 'media' ? 'No watched media matches' : 'No viewed posts match'}
              subtitle={
                typedQuery || filterActive || timeframe !== 'all'
                  ? 'Try clearing your search, timeframe, or active filters.'
                  : 'Browse feeds, open comments, or play videos and they will appear here automatically.'
              }
            />
          ) : (
            <PostList
              posts={visiblePostList}
              title={category === 'media' ? 'Watched Media History' : 'Viewed Posts History'}
              listKey={`history-${category}-${timeframe}-${sortMode}-${query}`}
              note={(post) => {
                const postMeta = postEntryByFullName[post.fullName];
                const mediaMeta = mediaEntryByFullName[post.fullName];
                const ts = category === 'media' ? mediaMeta?.lastWatchedAt : postMeta?.viewedAt;
                const count = category === 'media' ? mediaMeta?.playCount : postMeta?.viewCount;
                const watchStr = category === 'media' && mediaMeta ? formatWatchDuration(mediaMeta.watchSec) : '';
                if (!ts) return null;
                return (
                  <div
                    className="mb-1 px-2 flex items-center justify-between gap-2 text-[11px]"
                    style={{ color: 'var(--text-muted)' }}
                  >
                    <span className="flex items-center gap-1.5 font-mono-tabular">
                      <Clock className="w-3 h-3" />
                      <span>{formatRelativeTime(ts)}</span>
                      {count && count > 1 && <span>· {count}×</span>}
                      {watchStr && <span>· {watchStr}</span>}
                    </span>
                    <button
                      type="button"
                      onClick={() => removeHistoryItem(category === 'media' ? 'media' : 'posts', post.fullName)}
                      aria-label="Remove from history"
                      title="Remove from history"
                      className="p-1 rounded hover:bg-[var(--bg-hover)]"
                      style={{ color: 'var(--text-muted)' }}
                    >
                      <X className="w-3 h-3" />
                    </button>
                  </div>
                );
              }}
            />
          )}
        </>
      )}

      {category === 'subreddits' && (
        filteredSubreddits.length === 0 ? (
          <EmptyHistoryCard
            title="No visited subreddits match"
            subtitle="Open any community to build your long-term subreddit history."
          />
        ) : (
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
            {filteredSubreddits.map((entry) => {
              const joined = account.subscribedSubs.includes(entry.name);
              return (
                <div
                  key={entry.name}
                  className="p-3 rounded-xl border flex items-center justify-between gap-2.5"
                  style={{
                    backgroundColor: 'var(--bg-surface)',
                    borderColor: 'var(--border-subtle)',
                  }}
                >
                  <button
                    type="button"
                    onClick={() => openSubreddit(entry.name)}
                    className="flex-1 min-w-0 text-left flex items-center gap-2.5"
                  >
                    <div
                      className="w-8 h-8 rounded-lg flex items-center justify-center shrink-0"
                      style={{ backgroundColor: 'var(--bg-elevated)', color: 'var(--accent)' }}
                    >
                      <Hash className="w-4 h-4" />
                    </div>
                    <div className="min-w-0">
                      <div className="flex items-center gap-1.5">
                        <span className="text-xs font-semibold truncate" style={{ color: 'var(--text-primary)' }}>
                          r/{entry.name}
                        </span>
                        {entry.over18 && (
                          <span className="text-[10px] font-semibold px-1.5 py-0.2 rounded bg-rose-500/15 text-rose-400">
                            18+
                          </span>
                        )}
                      </div>
                      <div className="text-[11px] font-mono-tabular mt-0.5" style={{ color: 'var(--text-muted)' }}>
                        {formatRelativeTime(entry.lastVisitedAt)}
                        {entry.visitCount > 0 ? ` · ${entry.visitCount} visits` : ''}
                        {entry.postsViewed > 0 ? ` · ${entry.postsViewed} posts` : ''}
                      </div>
                    </div>
                  </button>
                  <div className="flex items-center gap-1 shrink-0">
                    <button
                      type="button"
                      onClick={() => void toggleSubscribe(entry.name)}
                      className="px-2 py-1 rounded-lg border text-[11px] font-medium flex items-center gap-1 hover:bg-[var(--bg-hover)]"
                      style={{
                        borderColor: joined ? 'var(--border-subtle)' : 'var(--accent)',
                        color: joined ? 'var(--text-secondary)' : 'var(--accent)',
                      }}
                    >
                      {joined ? <UserCheck className="w-3 h-3" /> : <UserPlus className="w-3 h-3" />}
                      <span>{joined ? 'Joined' : 'Join'}</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => removeHistoryItem('subreddits', entry.name)}
                      aria-label={`Remove r/${entry.name} from history`}
                      className="p-1.5 rounded-lg hover:bg-[var(--bg-hover)]"
                      style={{ color: 'var(--text-muted)' }}
                    >
                      <X className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        )
      )}

      {category === 'users' && (
        filteredUsers.length === 0 ? (
          <EmptyHistoryCard
            title="No viewed users match"
            subtitle="Open any user profile or view their posts to track them here."
          />
        ) : (
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
            {filteredUsers.map((entry) => {
              const key = entry.username.toLowerCase();
              const following = followedUsers.some((u) => u.toLowerCase() === key);
              const tag = userTags[key];
              return (
                <div
                  key={key}
                  className="p-3 rounded-xl border flex items-center justify-between gap-2.5"
                  style={{
                    backgroundColor: 'var(--bg-surface)',
                    borderColor: 'var(--border-subtle)',
                  }}
                >
                  <button
                    type="button"
                    onClick={() => expandUserProfileToPage(entry.username)}
                    className="flex-1 min-w-0 text-left flex items-center gap-2.5"
                  >
                    <div
                      className="w-8 h-8 rounded-lg flex items-center justify-center shrink-0"
                      style={{ backgroundColor: 'var(--bg-elevated)', color: 'var(--accent)' }}
                    >
                      <User className="w-4 h-4" />
                    </div>
                    <div className="min-w-0">
                      <div className="flex items-center gap-1.5">
                        <span className="text-xs font-semibold truncate" style={{ color: 'var(--text-primary)' }}>
                          u/{entry.username}
                        </span>
                        {tag?.label && (
                          <span
                            className="text-[10px] font-semibold px-1.5 py-0.2 rounded truncate max-w-[90px]"
                            style={{ backgroundColor: 'var(--accent-soft)', color: 'var(--accent)' }}
                          >
                            {tag.label}
                          </span>
                        )}
                      </div>
                      <div className="text-[11px] font-mono-tabular mt-0.5" style={{ color: 'var(--text-muted)' }}>
                        {formatRelativeTime(entry.lastVisitedAt)}
                        {entry.visitCount > 0 ? ` · ${entry.visitCount} visits` : ''}
                        {entry.postsViewed > 0 ? ` · ${entry.postsViewed} posts` : ''}
                      </div>
                    </div>
                  </button>
                  <div className="flex items-center gap-1 shrink-0">
                    <button
                      type="button"
                      onClick={() => toggleFollowUser(entry.username)}
                      className="px-2 py-1 rounded-lg border text-[11px] font-medium flex items-center gap-1 hover:bg-[var(--bg-hover)]"
                      style={{
                        borderColor: following ? 'var(--border-subtle)' : 'var(--accent)',
                        color: following ? 'var(--text-secondary)' : 'var(--accent)',
                      }}
                    >
                      {following ? <UserCheck className="w-3 h-3" /> : <UserPlus className="w-3 h-3" />}
                      <span>{following ? 'Following' : 'Follow'}</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => removeHistoryItem('users', key)}
                      aria-label={`Remove u/${entry.username} from history`}
                      className="p-1.5 rounded-lg hover:bg-[var(--bg-hover)]"
                      style={{ color: 'var(--text-muted)' }}
                    >
                      <X className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        )
      )}

      {category === 'searches' && (
        filteredSearches.length === 0 ? (
          <EmptyHistoryCard
            title="No searched terms match"
            subtitle="Searches across Reddit, subreddits, and users are remembered here."
          />
        ) : (
          <div className="space-y-2">
            {filteredSearches.map((entry) => (
              <div
                key={entry.id}
                className="p-3 rounded-xl border flex items-center justify-between gap-3"
                style={{
                  backgroundColor: 'var(--bg-surface)',
                  borderColor: 'var(--border-subtle)',
                }}
              >
                <button
                  type="button"
                  onClick={() =>
                    void executeFullSearch({
                      query: entry.query,
                      scope: entry.scope === 'subreddit' && entry.targetSub ? 'subreddit' : 'reddit',
                      targetSub: entry.targetSub,
                    })
                  }
                  className="flex-1 min-w-0 text-left flex items-center gap-2.5"
                >
                  <Search className="w-4 h-4 shrink-0" style={{ color: 'var(--accent)' }} />
                  <div className="min-w-0">
                    <div className="text-xs font-semibold truncate" style={{ color: 'var(--text-primary)' }}>
                      {entry.query}
                    </div>
                    <div className="text-[11px] font-mono-tabular mt-0.5" style={{ color: 'var(--text-muted)' }}>
                      {entry.scope === 'subreddit' && entry.targetSub
                        ? `in r/${entry.targetSub}`
                        : 'All of Reddit'}{' '}
                      · {formatRelativeTime(entry.lastSearchedAt)}
                      {entry.searchCount > 1 ? ` · ${entry.searchCount}×` : ''}
                    </div>
                  </div>
                </button>
                <button
                  type="button"
                  onClick={() => removeHistoryItem('searches', entry.id)}
                  aria-label={`Remove search ${entry.query}`}
                  className="p-1.5 rounded-lg hover:bg-[var(--bg-hover)] shrink-0"
                  style={{ color: 'var(--text-muted)' }}
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              </div>
            ))}
          </div>
        )
      )}

      {category === 'comments' && (
        filteredComments.length === 0 ? (
          <EmptyHistoryCard
            title="No comment threads match"
            subtitle="Any post discussion you open will stay accessible here."
          />
        ) : (
          <div className="space-y-2">
            {filteredComments.map((entry) => (
              <div
                key={entry.fullName}
                className="p-3 rounded-xl border flex items-center justify-between gap-3"
                style={{
                  backgroundColor: 'var(--bg-surface)',
                  borderColor: 'var(--border-subtle)',
                }}
              >
                <button
                  type="button"
                  onClick={() => {
                    const post = entities[entry.fullName] || entry.post;
                    if (post) openComments(post);
                  }}
                  className="flex-1 min-w-0 text-left flex items-center gap-3"
                >
                  {entry.thumbnailUrl && !entry.over18 ? (
                    <img
                      src={entry.thumbnailUrl}
                      alt=""
                      className="w-11 h-11 rounded-lg object-cover shrink-0 border"
                      style={{ borderColor: 'var(--border-subtle)' }}
                    />
                  ) : (
                    <div
                      className="w-11 h-11 rounded-lg flex items-center justify-center shrink-0"
                      style={{ backgroundColor: 'var(--bg-elevated)', color: 'var(--accent)' }}
                    >
                      <MessageSquare className="w-4 h-4" />
                    </div>
                  )}
                  <div className="min-w-0">
                    <div className="text-xs font-semibold line-clamp-2" style={{ color: 'var(--text-primary)' }}>
                      {entry.title}
                    </div>
                    <div className="text-[11px] font-mono-tabular mt-0.5" style={{ color: 'var(--text-muted)' }}>
                      r/{entry.subreddit} · u/{entry.author} · {entry.numComments} comments ·{' '}
                      {formatRelativeTime(entry.openedAt)}
                      {entry.openCount > 1 ? ` · opened ${entry.openCount}×` : ''}
                    </div>
                  </div>
                </button>
                <button
                  type="button"
                  onClick={() => removeHistoryItem('comments', entry.fullName)}
                  aria-label="Remove comment thread from history"
                  className="p-1.5 rounded-lg hover:bg-[var(--bg-hover)] shrink-0"
                  style={{ color: 'var(--text-muted)' }}
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              </div>
            ))}
          </div>
        )
      )}

      {category === 'feeds' && (
        filteredFeeds.length === 0 ? (
          <EmptyHistoryCard
            title="No feeds or multireddits match"
            subtitle="Switch between Reddit Home, multireddits, or equalized feeds to record them here."
          />
        ) : (
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
            {filteredFeeds.map((entry) => (
              <div
                key={entry.feedId}
                className="p-3 rounded-xl border flex items-center justify-between gap-2.5"
                style={{
                  backgroundColor: 'var(--bg-surface)',
                  borderColor: 'var(--border-subtle)',
                }}
              >
                <button
                  type="button"
                  onClick={() => selectFeed(entry.feedId)}
                  className="flex-1 min-w-0 text-left flex items-center gap-2.5"
                >
                  <div
                    className="w-8 h-8 rounded-lg flex items-center justify-center shrink-0"
                    style={{ backgroundColor: 'var(--bg-elevated)', color: 'var(--accent)' }}
                  >
                    <Layers className="w-4 h-4" />
                  </div>
                  <div className="min-w-0">
                    <div className="text-xs font-semibold truncate" style={{ color: 'var(--text-primary)' }}>
                      {entry.name}
                    </div>
                    <div className="text-[11px] font-mono-tabular mt-0.5" style={{ color: 'var(--text-muted)' }}>
                      {formatRelativeTime(entry.lastVisitedAt)} · {entry.visitCount} visits
                    </div>
                  </div>
                </button>
                <button
                  type="button"
                  onClick={() => removeHistoryItem('feeds', entry.feedId)}
                  aria-label={`Remove ${entry.name} from history`}
                  className="p-1.5 rounded-lg hover:bg-[var(--bg-hover)] shrink-0"
                  style={{ color: 'var(--text-muted)' }}
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              </div>
            ))}
          </div>
        )
      )}

      {category === 'all' && (
        unifiedTimeline.length === 0 ? (
          <EmptyHistoryCard
            title="No matching activity yet"
            subtitle="Posts you view, videos you watch, communities, users, searches, and comment threads will appear here."
          />
        ) : (
          <div className="space-y-2">
            {unifiedTimeline.slice(0, allLimit).map((ev) => {
              if (ev.kind === 'post') {
                const post = resolvePost(ev.item.post);
                return (
                  <div
                    key={ev.key}
                    className="p-3 rounded-xl border flex items-center justify-between gap-3"
                    style={{ backgroundColor: 'var(--bg-surface)', borderColor: 'var(--border-subtle)' }}
                  >
                    <button
                      type="button"
                      onClick={() => openComments(post)}
                      className="flex-1 min-w-0 text-left flex items-center gap-2.5"
                    >
                      <FileText className="w-4 h-4 shrink-0" style={{ color: 'var(--accent)' }} />
                      <div className="min-w-0">
                        <div className="text-xs font-semibold truncate" style={{ color: 'var(--text-primary)' }}>
                          {post.title}
                        </div>
                        <div className="text-[11px] font-mono-tabular mt-0.5" style={{ color: 'var(--text-muted)' }}>
                          Post · r/{post.subreddit} · u/{post.author} · {formatRelativeTime(ev.ts)}
                        </div>
                      </div>
                    </button>
                    <button
                      type="button"
                      onClick={() => removeHistoryItem('posts', ev.item.fullName)}
                      aria-label="Remove from history"
                      className="p-1.5 rounded-lg hover:bg-[var(--bg-hover)] shrink-0"
                      style={{ color: 'var(--text-muted)' }}
                    >
                      <X className="w-3.5 h-3.5" />
                    </button>
                  </div>
                );
              }
              if (ev.kind === 'subreddit') {
                return (
                  <div
                    key={ev.key}
                    className="p-3 rounded-xl border flex items-center justify-between gap-3"
                    style={{ backgroundColor: 'var(--bg-surface)', borderColor: 'var(--border-subtle)' }}
                  >
                    <button
                      type="button"
                      onClick={() => openSubreddit(ev.item.name)}
                      className="flex-1 min-w-0 text-left flex items-center gap-2.5"
                    >
                      <Hash className="w-4 h-4 shrink-0" style={{ color: 'var(--accent)' }} />
                      <div className="min-w-0">
                        <div className="text-xs font-semibold truncate" style={{ color: 'var(--text-primary)' }}>
                          r/{ev.item.name}
                        </div>
                        <div className="text-[11px] font-mono-tabular mt-0.5" style={{ color: 'var(--text-muted)' }}>
                          Subreddit · {ev.item.visitCount} visits · {formatRelativeTime(ev.ts)}
                        </div>
                      </div>
                    </button>
                    <button
                      type="button"
                      onClick={() => removeHistoryItem('subreddits', ev.item.name)}
                      aria-label="Remove from history"
                      className="p-1.5 rounded-lg hover:bg-[var(--bg-hover)] shrink-0"
                      style={{ color: 'var(--text-muted)' }}
                    >
                      <X className="w-3.5 h-3.5" />
                    </button>
                  </div>
                );
              }
              if (ev.kind === 'user') {
                return (
                  <div
                    key={ev.key}
                    className="p-3 rounded-xl border flex items-center justify-between gap-3"
                    style={{ backgroundColor: 'var(--bg-surface)', borderColor: 'var(--border-subtle)' }}
                  >
                    <button
                      type="button"
                      onClick={() => expandUserProfileToPage(ev.item.username)}
                      className="flex-1 min-w-0 text-left flex items-center gap-2.5"
                    >
                      <User className="w-4 h-4 shrink-0" style={{ color: 'var(--accent)' }} />
                      <div className="min-w-0">
                        <div className="text-xs font-semibold truncate" style={{ color: 'var(--text-primary)' }}>
                          u/{ev.item.username}
                        </div>
                        <div className="text-[11px] font-mono-tabular mt-0.5" style={{ color: 'var(--text-muted)' }}>
                          User · {ev.item.visitCount} visits · {formatRelativeTime(ev.ts)}
                        </div>
                      </div>
                    </button>
                    <button
                      type="button"
                      onClick={() => removeHistoryItem('users', ev.item.username.toLowerCase())}
                      aria-label="Remove from history"
                      className="p-1.5 rounded-lg hover:bg-[var(--bg-hover)] shrink-0"
                      style={{ color: 'var(--text-muted)' }}
                    >
                      <X className="w-3.5 h-3.5" />
                    </button>
                  </div>
                );
              }
              if (ev.kind === 'search') {
                return (
                  <div
                    key={ev.key}
                    className="p-3 rounded-xl border flex items-center justify-between gap-3"
                    style={{ backgroundColor: 'var(--bg-surface)', borderColor: 'var(--border-subtle)' }}
                  >
                    <button
                      type="button"
                      onClick={() =>
                        void executeFullSearch({
                          query: ev.item.query,
                          scope: ev.item.scope === 'subreddit' && ev.item.targetSub ? 'subreddit' : 'reddit',
                          targetSub: ev.item.targetSub,
                        })
                      }
                      className="flex-1 min-w-0 text-left flex items-center gap-2.5"
                    >
                      <Search className="w-4 h-4 shrink-0" style={{ color: 'var(--accent)' }} />
                      <div className="min-w-0">
                        <div className="text-xs font-semibold truncate" style={{ color: 'var(--text-primary)' }}>
                          “{ev.item.query}”
                        </div>
                        <div className="text-[11px] font-mono-tabular mt-0.5" style={{ color: 'var(--text-muted)' }}>
                          Search{ev.item.targetSub ? ` · r/${ev.item.targetSub}` : ''} · {formatRelativeTime(ev.ts)}
                        </div>
                      </div>
                    </button>
                    <button
                      type="button"
                      onClick={() => removeHistoryItem('searches', ev.item.id)}
                      aria-label="Remove from history"
                      className="p-1.5 rounded-lg hover:bg-[var(--bg-hover)] shrink-0"
                      style={{ color: 'var(--text-muted)' }}
                    >
                      <X className="w-3.5 h-3.5" />
                    </button>
                  </div>
                );
              }
              if (ev.kind === 'comment') {
                return (
                  <div
                    key={ev.key}
                    className="p-3 rounded-xl border flex items-center justify-between gap-3"
                    style={{ backgroundColor: 'var(--bg-surface)', borderColor: 'var(--border-subtle)' }}
                  >
                    <button
                      type="button"
                      onClick={() => {
                        const post = entities[ev.item.fullName] || ev.item.post;
                        if (post) openComments(post);
                      }}
                      className="flex-1 min-w-0 text-left flex items-center gap-2.5"
                    >
                      <MessageSquare className="w-4 h-4 shrink-0" style={{ color: 'var(--accent)' }} />
                      <div className="min-w-0">
                        <div className="text-xs font-semibold truncate" style={{ color: 'var(--text-primary)' }}>
                          {ev.item.title}
                        </div>
                        <div className="text-[11px] font-mono-tabular mt-0.5" style={{ color: 'var(--text-muted)' }}>
                          Comments · r/{ev.item.subreddit} · {formatRelativeTime(ev.ts)}
                        </div>
                      </div>
                    </button>
                    <button
                      type="button"
                      onClick={() => removeHistoryItem('comments', ev.item.fullName)}
                      aria-label="Remove from history"
                      className="p-1.5 rounded-lg hover:bg-[var(--bg-hover)] shrink-0"
                      style={{ color: 'var(--text-muted)' }}
                    >
                      <X className="w-3.5 h-3.5" />
                    </button>
                  </div>
                );
              }
              if (ev.kind === 'feed') {
                return (
                  <div
                    key={ev.key}
                    className="p-3 rounded-xl border flex items-center justify-between gap-3"
                    style={{ backgroundColor: 'var(--bg-surface)', borderColor: 'var(--border-subtle)' }}
                  >
                    <button
                      type="button"
                      onClick={() => selectFeed(ev.item.feedId)}
                      className="flex-1 min-w-0 text-left flex items-center gap-2.5"
                    >
                      <Layers className="w-4 h-4 shrink-0" style={{ color: 'var(--accent)' }} />
                      <div className="min-w-0">
                        <div className="text-xs font-semibold truncate" style={{ color: 'var(--text-primary)' }}>
                          {ev.item.name}
                        </div>
                        <div className="text-[11px] font-mono-tabular mt-0.5" style={{ color: 'var(--text-muted)' }}>
                          Feed · {ev.item.visitCount} visits · {formatRelativeTime(ev.ts)}
                        </div>
                      </div>
                    </button>
                    <button
                      type="button"
                      onClick={() => removeHistoryItem('feeds', ev.item.feedId)}
                      aria-label="Remove from history"
                      className="p-1.5 rounded-lg hover:bg-[var(--bg-hover)] shrink-0"
                      style={{ color: 'var(--text-muted)' }}
                    >
                      <X className="w-3.5 h-3.5" />
                    </button>
                  </div>
                );
              }
              return null;
            })}
            {unifiedTimeline.length > allLimit && (
              <button
                type="button"
                onClick={() => setAllLimit((n) => n + 60)}
                className="mx-auto block px-5 py-2.5 rounded-xl border text-xs font-medium hover:bg-[var(--bg-hover)]"
                style={{ borderColor: 'var(--border-strong)', color: 'var(--text-primary)' }}
              >
                Show more ({unifiedTimeline.length - allLimit} more)
              </button>
            )}
          </div>
        )
      )}
    </div>
  );
}

function EmptyHistoryCard({ title, subtitle }: { title: string; subtitle: string }) {
  return (
    <div
      className="p-8 rounded-2xl border text-center space-y-2"
      style={{
        backgroundColor: 'var(--bg-surface)',
        borderColor: 'var(--border-subtle)',
      }}
    >
      <HistoryIcon className="w-6 h-6 mx-auto" style={{ color: 'var(--text-muted)' }} />
      <p className="text-sm font-semibold" style={{ color: 'var(--text-primary)' }}>
        {title}
      </p>
      <p className="text-xs max-w-md mx-auto" style={{ color: 'var(--text-muted)' }}>
        {subtitle}
      </p>
    </div>
  );
}
