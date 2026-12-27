import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowLeft,
  ArrowUpDown,
  Bookmark,
  BookmarkCheck,
  ChevronsUpDown,
  ExternalLink,
  Filter,
  Grid,
  LayoutList,
  Play,
  RefreshCw,
  Search,
  Tag,
  UserCheck,
  UserPlus,
  UserX,
  X,
} from 'lucide-react';
import { containsLoosely } from '../core/fuzzy';
import { parseSearch } from '../core/smartSearch';
import { apiClient } from '../core/apiClient';
import { resolveDefaultSort } from '../core/defaultSorts';
import { isSearchSaved } from '../core/savedSearches';
import { formatNavEntryLabel } from '../core/navHistory';
import { applyReverseAndAnchorOrder } from '../core/qolLogic';
import { matchesPostFilter } from '../core/postFilter';
import { usePostFilter, usePublishFilterSource, useVideoFacts } from '../hooks/usePostFilter';
import { ActiveFilterLine } from './FilterPanel';
import { useScrollAnchorRestore } from '../core/useScrollAnchorRestore';
import { creatorPosts, hasMoreOf, isNewSince, loadMoreOf, openCreatorFeed, visitBefore, type CreatorSource } from '../core/creatorFeed';
import type { RedditPost, SortMode, TimeWindow, UserProfile } from '../core/types';
import { useViewerStore } from '../store/viewerStore';
import { ListPlaceholder, pageWidth, PostList } from './PostList';

const USER_SORT_OPTIONS: Array<{ id: SortMode; label: string }> = [
  { id: 'best', label: 'Best' },
  { id: 'top', label: 'Top' },
  { id: 'hot', label: 'Hot' },
  { id: 'new', label: 'New' },
  { id: 'rising', label: 'Rising' },
  { id: 'controversial', label: 'Controversial' },
];

const TIME_OPTIONS: Array<{ id: TimeWindow; label: string }> = [
  { id: 'hour', label: 'Past Hour' },
  { id: 'day', label: 'Today' },
  { id: 'week', label: 'Past Week' },
  { id: 'month', label: 'Past Month' },
  { id: 'year', label: 'Past Year' },
  { id: 'all', label: 'All Time' },
];

function sinceText(at: number): string {
  const hours = (Date.now() - at) / 3_600_000;
  if (hours < 1) return 'less than an hour ago';
  if (hours < 36) return `${Math.round(hours)} ${Math.round(hours) === 1 ? 'hour' : 'hours'} ago`;
  return `${Math.round(hours / 24)} days ago`;
}

export function UserFeedView() {
  const {
    activeUserPage,
    navStack,
    navigateBack,
    settings,
    followedUsers,
    mutedUsers,
    userTags,
    reverseOrder,
    toggleReverseOrder,
    setQuickScrollOpen,
    toggleFollowUser,
    toggleMuteUser,
    setUserTag,
    openReel,
    sweptReadIds,
    entities,
    incognitoMode,
    markCreatorVisited,
    filterBarOpen,
    setFilterBarOpen,
    toggleSavedSearch,
    pendingUserSearch,
    clearPendingUserSearch,
  } = useViewerStore();

  const username = activeUserPage || '';
  const userKey = username.toLowerCase();
  const initialUserSort = resolveDefaultSort('user', settings);
  const [profile, setProfile] = useState<UserProfile | null>(null);
  const [sort, setSort] = useState<SortMode>(initialUserSort.sort);
  const [timeWindow, setTimeWindow] = useState<TimeWindow>(initialUserSort.timeWindow);
  const [mediaOnly, setMediaOnly] = useState<boolean>(settings.defaultCreatorMediaGrid);
  const [gridView, setGridView] = useState<boolean>(settings.defaultCreatorMediaGrid);
  const [loadingMore, setLoadingMore] = useState(false);
  const [source, setSource] = useState<CreatorSource>('all');
  const [, setVersion] = useState(0);
  const [reloadNonce, setReloadNonce] = useState(0);
  const [editingTag, setEditingTag] = useState(false);
  const [tagLabel, setTagLabel] = useState('');
  const [tagNote, setTagNote] = useState('');
  const [searchInput, setSearchInput] = useState('');
  const [submittedQuery, setSubmittedQuery] = useState('');
  const [remoteMatches, setRemoteMatches] = useState<RedditPost[]>([]);
  const [searchingRemote, setSearchingRemote] = useState(false);
  const filterAutoPullRef = useRef(0);

  const isFollowing = followedUsers.some((u) => u.toLowerCase() === userKey);
  const isMuted = mutedUsers.some((u) => u.toLowerCase() === userKey);
  const userTag = settings.enableUserTags ? userTags[userKey] : undefined;

  useEffect(() => {
    setMediaOnly(settings.defaultCreatorMediaGrid);
    setGridView(settings.defaultCreatorMediaGrid);
  }, [username, settings.defaultCreatorMediaGrid]);

  useEffect(() => {
    const resolved = resolveDefaultSort('user', useViewerStore.getState().settings);
    setSort(resolved.sort);
    setTimeWindow(resolved.timeWindow);
    setSearchInput('');
    setSubmittedQuery('');
    setRemoteMatches([]);
    filterAutoPullRef.current = 0;
  }, [username]);

  useEffect(() => {
    if (!pendingUserSearch || !username) return;
    if (pendingUserSearch.username.toLowerCase() === userKey) {
      setSearchInput(pendingUserSearch.query);
      setSubmittedQuery(pendingUserSearch.query);
      clearPendingUserSearch();
    }
  }, [pendingUserSearch, username, userKey, clearPendingUserSearch]);

  const opened = useMemo(
    () => (username ? openCreatorFeed(username, sort, {
      limit: 100,
      timeWindow,
      fresh: reloadNonce > 0,
      remember: !incognitoMode,
      onChange: () => setVersion((v) => v + 1),
    }) : null),
    // Going private does not load the page again
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [username, sort, timeWindow, reloadNonce],
  );
  const feed = opened?.feed;
  const loading = !feed?.loaded;
  const lastVisit = useMemo(() => visitBefore(username, useViewerStore.getState().creatorVisits), [username]);

  useEffect(() => {
    setSource('all');
    setProfile(null);
    if (!username) return;
    let active = true;
    apiClient
      .fetchUserProfile(username)
      .then((prof) => active && setProfile(prof))
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [username]);

  useEffect(() => {
    // Only counts as a visit once the posts are there
    if (username && feed?.loaded && !feed.failed) markCreatorVisited(username);
  }, [username, feed, loading, markCreatorVisited]);

  useEffect(() => {
    const onRefresh = () => setReloadNonce((n) => n + 1);
    window.addEventListener('viewer:refresh-section', onRefresh);
    return () => window.removeEventListener('viewer:refresh-section', onRefresh);
  }, []);

  const handleLoadMore = async () => {
    if (!feed || loadingMore) return;
    setLoadingMore(true);
    try {
      await loadMoreOf(feed, source);
    } catch {
      // The button stays, so it can be tried again
    } finally {
      setLoadingMore(false);
    }
  };

  // The feed changes in place; its lists are new whenever something was added
  const posts = useMemo(
    () => (feed ? creatorPosts(feed, source).map((p) => entities[p.fullName] || p) : []),
    [feed, source, feed?.reddit, feed?.redgifs, feed?.after, feed?.redgifsPage, entities],
  );
  const more = Boolean(feed && hasMoreOf(feed, source));
  const newCount = lastVisit ? posts.filter((p) => isNewSince(p, lastVisit)).length : 0;

  const { criteria: filterCriteria, active: filterActive } = usePostFilter();
  const activeQuery = submittedQuery.trim() || searchInput.trim();

  // Remote author search supplement so even older posts by this user surface quickly
  useEffect(() => {
    const q = submittedQuery.trim();
    if (!username || !q) {
      setRemoteMatches([]);
      setSearchingRemote(false);
      return;
    }
    let active = true;
    setSearchingRemote(true);
    const searchSort = sort === 'new' ? 'new' : sort === 'top' ? 'top' : 'relevance';
    apiClient
      .searchPosts({
        q: `author:${username} ${q}`,
        sort: searchSort,
        t: timeWindow,
        nsfw: settings.nsfwMode !== 'hide' || filterCriteria.nsfwFilter === 'only',
      })
      .then((res) => {
        if (!active) return;
        const onlyAuthor = (res.posts || []).filter(
          (p) => p.author.toLowerCase() === userKey,
        );
        setRemoteMatches(onlyAuthor);
      })
      .catch(() => {
        if (active) setRemoteMatches([]);
      })
      .finally(() => {
        if (active) setSearchingRemote(false);
      });
    return () => {
      active = false;
    };
  }, [username, userKey, submittedQuery, sort, timeWindow, settings.nsfwMode, filterCriteria.nsfwFilter]);

  const combinedPosts = useMemo(() => {
    if (remoteMatches.length === 0) return posts;
    const seen = new Set(posts.map((p) => p.fullName));
    const extras = remoteMatches
      .filter((p) => !seen.has(p.fullName))
      .map((p) => entities[p.fullName] || p);
    const merged = [...posts, ...extras];
    if (sort === 'top') {
      return merged.sort((a, b) => (b.score ?? 0) - (a.score ?? 0) || (b.createdUtc ?? 0) - (a.createdUtc ?? 0));
    }
    if (sort === 'new') {
      return merged.sort((a, b) => (b.createdUtc ?? 0) - (a.createdUtc ?? 0));
    }
    return merged;
  }, [posts, remoteMatches, entities, sort]);

  const unfiltered = useMemo(() => {
    let base = mediaOnly
      ? combinedPosts.filter((p) => ['image', 'gallery', 'video', 'gif', 'embed'].includes(p.mediaKind))
      : combinedPosts;
    if (sweptReadIds.size > 0) {
      base = base.filter((p) => !sweptReadIds.has(p.id));
    }
    if (activeQuery) {
      const { words, phrases, excluded } = parseSearch(activeQuery);
      const exact = settings.searchExact;
      const asTyped = [...phrases, ...(exact ? words : [])].map(
        (w) => new RegExp(`(^|[^\\p{L}\\p{N}])${w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}([^\\p{L}\\p{N}]|$)`, 'iu'),
      );
      base = base.filter((p) => {
        const hay = `${p.title} ${p.selftext || ''} ${p.subreddit} ${p.flairText || ''} ${p.domain || ''}`;
        if (excluded.some((x) => hay.toLowerCase().includes(x.toLowerCase()))) return false;
        return asTyped.every((re) => re.test(hay)) && (exact || words.every((w) => containsLoosely(hay, w)));
      });
    }
    return applyReverseAndAnchorOrder(base, { reverseOrder });
  }, [combinedPosts, mediaOnly, reverseOrder, sweptReadIds, activeQuery, settings.searchExact]);

  const filtered = useMemo(
    () => (filterActive ? unfiltered.filter((p) => matchesPostFilter(p, filterCriteria)) : unfiltered),
    [unfiltered, filterActive, filterCriteria],
  );
  usePublishFilterSource(unfiltered, filtered.length);
  useVideoFacts(unfiltered);

  // Pull up to 2 extra pages automatically when filtering or searching leaves sparse matches
  useEffect(() => {
    if (!filterActive && !activeQuery) {
      filterAutoPullRef.current = 0;
      return;
    }
    if (loading || loadingMore || !more || filtered.length >= 8) return;
    if (filterAutoPullRef.current >= 2) return;
    filterAutoPullRef.current += 1;
    void handleLoadMore();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [filterActive, activeQuery, loading, loadingMore, more, filtered.length]);

  useScrollAnchorRestore([filtered.length, reverseOrder]);

  const userSearchSaved = activeQuery
    ? isSearchSaved(settings.savedSearches || [], {
        query: activeQuery,
        scope: 'user',
        targetUser: username,
      })
    : false;

  if (!username) return null;

  const previousEntry = navStack[navStack.length - 1];
  const backLabel = previousEntry ? `Back to ${formatNavEntryLabel(previousEntry)}` : 'Back';

  return (
    <div className={`${pageWidth(settings.layoutMode, gridView)} mx-auto px-2.5 md:px-5 py-4 space-y-4 pb-24`} data-testid="user-full-feed">
      {/* User Feed Header Banner */}
      <section
        className="p-4 rounded-2xl border space-y-3"
        style={{
          backgroundColor: 'var(--bg-surface)',
          borderColor: 'var(--border-subtle)',
        }}
      >
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="min-w-0 space-y-1">
            <div className="flex items-center flex-wrap gap-3 mb-1">
              <button
                type="button"
                onClick={() => navigateBack()}
                className="inline-flex items-center gap-1.5 text-xs font-semibold hover:underline py-0.5"
                style={{ color: 'var(--accent)' }}
              >
                <ArrowLeft className="w-3.5 h-3.5" />
                <span>{backLabel}</span>
              </button>
            </div>

            <div className="flex items-center flex-wrap gap-2">
              <h2
                className="font-display text-lg sm:text-xl font-bold"
                style={{ color: 'var(--text-primary)' }}
              >
                u/{profile?.name || username}
              </h2>
              {userTag && (
                <span
                  className="font-mono-tabular text-xs font-semibold"
                  style={{ color: 'var(--accent)' }}
                >
                  [{userTag.label}]
                </span>
              )}
            </div>

            {userTag?.note && (
              <p className="text-xs italic" style={{ color: 'var(--text-secondary)' }}>
                Note: {userTag.note}
              </p>
            )}

            {profile && (
              <div className="text-xs font-mono-tabular" style={{ color: 'var(--text-muted)' }}>
                {profile.totalKarma.toLocaleString()} total karma ·{' '}
                {profile.linkKarma.toLocaleString()} post ·{' '}
                {profile.commentKarma.toLocaleString()} comment
              </div>
            )}
            {lastVisit && !loading && sort === 'new' && (
              <p className="text-xs" data-testid="since-visit" style={{ color: newCount > 0 ? 'var(--accent)' : 'var(--text-muted)' }}>
                {newCount > 0
                  ? `${newCount}${more && newCount === posts.length ? '+' : ''} new since your last visit, ${sinceText(lastVisit)}`
                  : `Nothing new since your last visit, ${sinceText(lastVisit)}`}
              </p>
            )}
          </div>

          <div className="flex items-center flex-wrap gap-1.5 shrink-0">
            {settings.enableFollowedCreators && (
              <button
                type="button"
                onClick={() => toggleFollowUser(username)}
                className="min-h-[34px] px-3 rounded-lg border text-xs font-semibold flex items-center gap-1.5"
                style={{
                  borderColor: isFollowing ? 'var(--accent)' : 'var(--border-strong)',
                  backgroundColor: isFollowing ? 'var(--accent-soft)' : 'transparent',
                  color: isFollowing ? 'var(--accent)' : 'var(--text-primary)',
                }}
              >
                {isFollowing ? <UserCheck className="w-3.5 h-3.5" /> : <UserPlus className="w-3.5 h-3.5" />}
                <span>{isFollowing ? 'Following' : 'Follow'}</span>
              </button>
            )}
            {settings.enableUserTags && (
              <button
                type="button"
                onClick={() => {
                  setTagLabel(userTag?.label || '');
                  setTagNote(userTag?.note || '');
                  setEditingTag((v) => !v);
                }}
                className="min-h-[34px] px-2.5 rounded-lg border text-xs font-medium flex items-center gap-1 hover:bg-[var(--bg-hover)]"
                style={{ borderColor: 'var(--border-strong)', color: 'var(--text-secondary)' }}
              >
                <Tag className="w-3.5 h-3.5" />
                <span>{userTag ? 'Edit Tag' : 'Tag'}</span>
              </button>
            )}
            <button
              type="button"
              onClick={() => toggleMuteUser(username)}
              title={isMuted ? 'Unmute user' : 'Mute user globally'}
              className="min-h-[34px] px-2.5 rounded-lg border text-xs font-medium flex items-center gap-1 hover:bg-[var(--bg-hover)]"
              style={{
                borderColor: isMuted ? '#ef4444' : 'var(--border-strong)',
                color: isMuted ? '#f87171' : 'var(--text-secondary)',
              }}
            >
              <UserX className="w-3.5 h-3.5" />
              <span>{isMuted ? 'Muted' : 'Mute'}</span>
            </button>
            <button
              type="button"
              onClick={() => setReloadNonce((n) => n + 1)}
              aria-label="Refresh user posts"
              className="min-h-[34px] min-w-[34px] rounded-lg border flex items-center justify-center hover:bg-[var(--bg-hover)]"
              style={{ borderColor: 'var(--border-strong)', color: 'var(--text-secondary)' }}
            >
              <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
            </button>
            <a
              href={`https://www.reddit.com/user/${encodeURIComponent(username)}`}
              target="_blank"
              rel="noopener noreferrer"
              aria-label="Open profile on Reddit"
              className="min-h-[34px] px-2.5 rounded-lg border text-xs font-medium flex items-center gap-1.5 hover:bg-[var(--bg-hover)]"
              style={{ borderColor: 'var(--border-strong)', color: 'var(--text-secondary)' }}
            >
              <ExternalLink className="w-3.5 h-3.5" />
              <span className="hidden sm:inline">Reddit</span>
            </a>
            {filtered.length > 0 && (
              <button
                type="button"
                onClick={() => openReel(filtered, 0, `u/${username}`)}
                className="min-h-[34px] px-3 rounded-lg text-xs font-semibold flex items-center gap-1.5"
                style={{ backgroundColor: 'var(--accent)', color: 'var(--accent-fg)' }}
              >
                <Play className="w-3.5 h-3.5 fill-current" />
                <span>Open Reel</span>
              </button>
            )}
          </div>
        </div>

        {/* Inline RES User Tag & Note Editor */}
        {editingTag && settings.enableUserTags && (
          <form
            onSubmit={(e) => {
              e.preventDefault();
              setUserTag(username, tagLabel, tagNote, userTag?.color || 'cobalt');
              setEditingTag(false);
            }}
            className="pt-2 border-t flex flex-wrap items-center gap-2"
            style={{ borderColor: 'var(--border-subtle)' }}
          >
            <input
              type="text"
              value={tagLabel}
              onChange={(e) => setTagLabel(e.target.value)}
              placeholder="Tag label (blank clears)..."
              className="w-40 px-2.5 py-1.5 rounded-lg border bg-transparent text-xs"
              style={{ borderColor: 'var(--border-strong)', color: 'var(--text-primary)' }}
            />
            <input
              type="text"
              value={tagNote}
              onChange={(e) => setTagNote(e.target.value)}
              placeholder="Private note about this creator..."
              className="flex-1 min-w-[160px] px-2.5 py-1.5 rounded-lg border bg-transparent text-xs"
              style={{ borderColor: 'var(--border-subtle)', color: 'var(--text-primary)' }}
            />
            <button
              type="submit"
              className="px-3 py-1.5 rounded-lg text-xs font-semibold"
              style={{ backgroundColor: 'var(--accent)', color: 'var(--accent-fg)' }}
            >
              Save
            </button>
          </form>
        )}

        {feed?.redgifsUser && (
          <div className="flex items-center gap-1.5 flex-wrap" data-testid="creator-sources">
            {(feed.redgifsSure ? (['all', 'reddit', 'redgifs'] as const) : (['all', 'redgifs'] as const)).map((id) => {
              const on = source === id;
              const label =
                id === 'redgifs'
                  ? `RedGIFs ${feed.redgifsTotal.toLocaleString()}`
                  : id === 'reddit' || !feed.redgifsSure
                    ? 'Reddit'
                    : 'Everything';
              return (
                <button
                  key={id}
                  type="button"
                  aria-pressed={on}
                  onClick={() => setSource(id)}
                  className="min-h-[34px] md:min-h-[28px] px-2.5 rounded-lg text-xs font-medium border"
                  style={{
                    borderColor: on ? 'var(--accent)' : 'var(--border-subtle)',
                    backgroundColor: on ? 'var(--accent-soft)' : 'transparent',
                    color: on ? 'var(--accent)' : 'var(--text-secondary)',
                  }}
                >
                  {label}
                </button>
              );
            })}
            <a
              href={`https://www.redgifs.com/users/${encodeURIComponent(feed.redgifsUser)}`}
              target="_blank"
              rel="noopener noreferrer"
              className="text-[11.5px] hover:underline"
              style={{ color: 'var(--text-muted)' }}
            >
              {feed.redgifsSure ? `${feed.redgifsUser} on RedGIFs` : 'Same name on RedGIFs, may be someone else'}
            </a>
          </div>
        )}

        {/* Inline Search & Filter within User's Posts */}
        <form
          onSubmit={(e) => {
            e.preventDefault();
            setSubmittedQuery(searchInput.trim());
          }}
          className="flex flex-wrap items-center gap-1.5"
        >
          <div
            className="flex-1 min-w-[200px] flex items-center gap-2 px-3 py-1.5 rounded-xl border"
            style={{
              backgroundColor: 'var(--bg-elevated)',
              borderColor: activeQuery ? 'var(--accent)' : 'var(--border-subtle)',
            }}
          >
            <Search className="w-3.5 h-3.5 shrink-0" style={{ color: 'var(--text-muted)' }} />
            <input
              type="text"
              value={searchInput}
              onChange={(e) => {
                const next = e.target.value;
                setSearchInput(next);
                if (!next.trim()) {
                  setSubmittedQuery('');
                  setRemoteMatches([]);
                }
              }}
              placeholder={`Search u/${username}'s posts...`}
              aria-label={`Search u/${username}'s posts`}
              data-testid="user-search-input"
              className="flex-1 min-w-0 bg-transparent text-xs focus:outline-none"
              style={{ color: 'var(--text-primary)' }}
            />
            {searchInput && (
              <button
                type="button"
                onClick={() => {
                  setSearchInput('');
                  setSubmittedQuery('');
                  setRemoteMatches([]);
                }}
                aria-label="Clear user search"
                className="p-0.5 rounded hover:bg-[var(--bg-hover)]"
                style={{ color: 'var(--text-muted)' }}
              >
                <X className="w-3.5 h-3.5" />
              </button>
            )}
          </div>
          <button
            type="submit"
            data-testid="user-search-submit"
            className="min-h-[34px] px-3 rounded-xl text-xs font-semibold shrink-0"
            style={{ backgroundColor: 'var(--accent)', color: 'var(--accent-fg)' }}
          >
            {searchingRemote ? 'Searching…' : 'Search'}
          </button>
          {activeQuery && (
            <button
              type="button"
              data-testid="user-save-search-btn"
              onClick={() =>
                toggleSavedSearch({
                  query: activeQuery,
                  scope: 'user',
                  targetUser: username,
                })
              }
              title={userSearchSaved ? 'Remove from Saved Searches' : 'Save this search'}
              className="min-h-[34px] px-2.5 rounded-xl border text-xs font-medium flex items-center gap-1 shrink-0"
              style={{
                borderColor: userSearchSaved ? 'var(--accent)' : 'var(--border-strong)',
                backgroundColor: userSearchSaved ? 'var(--accent-soft)' : 'transparent',
                color: userSearchSaved ? 'var(--accent)' : 'var(--text-secondary)',
              }}
            >
              {userSearchSaved ? (
                <BookmarkCheck className="w-3.5 h-3.5" />
              ) : (
                <Bookmark className="w-3.5 h-3.5" />
              )}
              <span>{userSearchSaved ? 'Saved' : 'Save'}</span>
            </button>
          )}
          <button
            type="button"
            data-testid="user-filter-btn"
            onClick={() => setFilterBarOpen(!filterBarOpen)}
            aria-pressed={filterBarOpen || filterActive}
            className="min-h-[34px] px-2.5 rounded-xl border text-xs font-medium flex items-center gap-1 shrink-0"
            style={{
              borderColor: filterBarOpen || filterActive ? 'var(--accent)' : 'var(--border-strong)',
              backgroundColor: filterBarOpen || filterActive ? 'var(--accent-soft)' : 'transparent',
              color: filterBarOpen || filterActive ? 'var(--accent)' : 'var(--text-secondary)',
            }}
          >
            <Filter className="w-3.5 h-3.5" />
            <span>Filter</span>
          </button>
        </form>

        {/* Sort, Grid/Stream, Reverse & Media Filter Controls */}
        <div
          className="pt-2.5 border-t flex flex-wrap items-center justify-between gap-2"
          style={{ borderColor: 'var(--border-subtle)' }}
        >
          <div className="flex items-center gap-1 flex-wrap">
            {USER_SORT_OPTIONS.map((opt) => {
              const active = sort === opt.id;
              return (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() => setSort(opt.id)}
                  className="px-2.5 py-1 rounded-lg text-xs font-medium border transition-colors"
                  style={{
                    borderColor: active ? 'var(--accent)' : 'var(--border-subtle)',
                    backgroundColor: active ? 'var(--accent-soft)' : 'transparent',
                    color: active ? 'var(--accent)' : 'var(--text-secondary)',
                  }}
                >
                  {opt.label}
                </button>
              );
            })}
            {(sort === 'top' || sort === 'controversial') && (
              <select
                value={timeWindow}
                onChange={(e) => setTimeWindow(e.target.value as TimeWindow)}
                aria-label="Time period"
                data-testid="user-sort-time"
                className="px-2 py-1 rounded-lg text-xs font-medium border bg-[var(--bg-elevated)] focus:outline-none"
                style={{
                  borderColor: 'var(--border-strong)',
                  color: 'var(--text-primary)',
                }}
              >
                {TIME_OPTIONS.map((opt) => (
                  <option key={opt.id} value={opt.id}>
                    {opt.label}
                  </option>
                ))}
              </select>
            )}
          </div>

          <div className="flex items-center gap-1.5 flex-wrap">
            {settings.enableQuickScroll && filtered.length > 0 && (
              <button
                type="button"
                onClick={() => setQuickScrollOpen(true)}
                data-testid="user-jump-btn"
                className="px-2.5 py-1 rounded-lg text-xs font-medium border flex items-center gap-1 hover:bg-[var(--bg-hover)]"
                style={{ borderColor: 'var(--border-subtle)', color: 'var(--text-secondary)' }}
              >
                <ChevronsUpDown className="w-3 h-3" style={{ color: 'var(--accent)' }} />
                <span>Jump</span>
              </button>
            )}
            {settings.enableReverseScroll && (
              <button
                type="button"
                onClick={toggleReverseOrder}
                className="px-2.5 py-1 rounded-lg text-xs font-medium border flex items-center gap-1"
                style={{
                  borderColor: reverseOrder ? 'var(--accent)' : 'var(--border-subtle)',
                  backgroundColor: reverseOrder ? 'var(--accent-soft)' : 'transparent',
                  color: reverseOrder ? 'var(--accent)' : 'var(--text-secondary)',
                }}
              >
                <ArrowUpDown className="w-3 h-3" />
                <span>{reverseOrder ? 'Reversed' : 'Reverse'}</span>
              </button>
            )}
            <button
              type="button"
              onClick={() => setGridView((v) => !v)}
              className="px-2.5 py-1 rounded-lg text-xs font-medium border flex items-center gap-1"
              style={{
                borderColor: gridView ? 'var(--accent)' : 'var(--border-subtle)',
                backgroundColor: gridView ? 'var(--accent-soft)' : 'transparent',
                color: gridView ? 'var(--accent)' : 'var(--text-secondary)',
              }}
            >
              {gridView ? <Grid className="w-3 h-3" /> : <LayoutList className="w-3 h-3" />}
              <span>{gridView ? 'Visual Grid' : 'Stream'}</span>
            </button>
            <button
              type="button"
              onClick={() => setMediaOnly((v) => !v)}
              className="px-2.5 py-1 rounded-lg text-xs font-medium border transition-colors"
              style={{
                borderColor: mediaOnly ? 'var(--accent)' : 'var(--border-subtle)',
                backgroundColor: mediaOnly ? 'var(--accent-soft)' : 'transparent',
                color: mediaOnly ? 'var(--accent)' : 'var(--text-secondary)',
              }}
            >
              {mediaOnly ? 'Media only: On' : 'Media only'}
            </button>
          </div>
        </div>
      </section>

      <ActiveFilterLine />

      {loading ? (
        <ListPlaceholder grid={gridView} />
      ) : filtered.length === 0 ? (
        <div
          className="p-10 rounded-2xl border text-center text-sm space-y-3"
          style={{
            backgroundColor: 'var(--bg-surface)',
            borderColor: 'var(--border-subtle)',
            color: 'var(--text-muted)',
          }}
        >
          <p>
            {feed?.failed
              ? `Could not load u/${username}. They may be gone, or Reddit did not answer.`
              : activeQuery
                ? `No posts by u/${username} match "${activeQuery}".`
                : filterActive && unfiltered.length > 0
                  ? 'No posts here match your filter.'
                  : `No public ${mediaOnly ? 'media ' : ''}posts found for u/${username}.`}
          </p>
          <div className="flex items-center justify-center gap-2 flex-wrap">
            {activeQuery && (
              <button
                type="button"
                onClick={() => {
                  setSearchInput('');
                  setSubmittedQuery('');
                  setRemoteMatches([]);
                }}
                className="px-4 py-2 rounded-lg border text-xs font-semibold hover:bg-[var(--bg-hover)]"
                style={{ borderColor: 'var(--border-strong)', color: 'var(--text-primary)' }}
              >
                Clear search
              </button>
            )}
            {(feed?.failed || more) && (
              <button
                type="button"
                onClick={() => (feed?.failed ? setReloadNonce((n) => n + 1) : void handleLoadMore())}
                disabled={loadingMore}
                className="px-4 py-2 rounded-lg border text-xs font-semibold hover:bg-[var(--bg-hover)] disabled:opacity-50"
                style={{ borderColor: 'var(--border-strong)', color: 'var(--text-primary)' }}
              >
                {feed?.failed ? 'Try again' : loadingMore ? 'Looking…' : 'Look further back'}
              </button>
            )}
          </div>
        </div>
      ) : (
        <PostList
          posts={filtered}
          title={`u/${username}`}
          listKey={`user:${userKey}:${sort}:${timeWindow}:${source}`}
          grid={gridView}
          isNew={(p) => sort === 'new' && isNewSince(p, lastVisit)}
          hasMore={more}
          loadingMore={loadingMore}
          onLoadMore={handleLoadMore}
        />
      )}
    </div>
  );
}
