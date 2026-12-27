import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowLeft,
  Bookmark,
  Check,
  Compass,
  FileText,
  Filter,
  FolderPlus,
  Globe,
  Hash,
  Layers,
  MessageSquare,
  Play,
  Search,
  User,
  UserCheck,
  UserPlus,
  X,
} from 'lucide-react';
import { apiClient } from '../core/apiClient';
import { useViewerStore, type SearchScope, type SearchSortOption } from '../store/viewerStore';
import { normalizeSubKey } from '../core/ranking';
import { parseScopedSearchInput } from '../core/searchHistory';
import {
  ALL_MEDIA_TYPES,
  MEDIA_TYPE_LABELS,
  VISUAL_MEDIA_TYPES,
  isVisualMediaPreset,
  matchesMediaTypes,
  matchesPostFilter,
} from '../core/postFilter';
import {
  hasActiveDirectoryFilter,
  matchesCommunityFilter,
  matchesUserFilter,
  shouldRevealSearchNsfw,
} from '../core/universalFilters';
import { isSearchSaved, type SavedSearchInput } from '../core/savedSearches';
import { applyReverseAndAnchorOrder } from '../core/qolLogic';
import { useScrollAnchorRestore } from '../core/useScrollAnchorRestore';
import { useReelContinues } from '../hooks/useReelContinues';
import { useInfiniteAutoload } from '../hooks/useInfiniteAutoload';
import { usePostFilter, usePublishFilterSource, useVideoFacts } from '../hooks/usePostFilter';
import type { RankedPost, SubredditAbout, TimeWindow, UserSearchResult } from '../core/types';
import { onlyAsTyped, PLACES } from '../core/searchOptions';
import { ExactWordsToggle } from './ExactWordsToggle';
import { FoundComments } from './FoundComments';
import { SearchOptionsMenu } from './SearchOptionsMenu';
import { findNames } from '../core/fuzzy';
import { ActiveFilterLine } from './FilterPanel';
import { FlairGroupedSections } from './FlairGroupedSections';
import { PostCard } from './PostCard';
import { CommentsDrawer } from './CommentsDrawer';
import { QuickScrollScrubber } from './QuickScrollScrubber';
import { AppLink } from './AppLink';
import { subPath, userPath } from '../core/appLinks';

export function SearchResultsView() {
  const {
    searchView,
    entities,
    settings,
    account,
    activeCommentsPost,
    closeComments,
    executeFullSearch,
    loadMoreSearchResults,
    ensureSearchMediaQueries,
    warmSearch,
    loadMoreSearchCommunities,
    loadMoreSearchUsers,
    loadMoreSearchComments,
    setSearchTab,
    setSearchMediaTypes,
    toggleSearchMediaType,
    groupByFlair,
    closeSearchView,
    openSubreddit,
    openUserProfile,
    openReel,
    toggleSubscribe,
    toggleFollowUser,
    followedUsers,
    openAddToFeedPicker,
    toggleSavedSearch,
    filterBarOpen,
    setFilterBarOpen,
    clearAllFilters,
    reverseOrder,
    sweptReadIds,
  } = useViewerStore();

  const [draftQuery, setDraftQuery] = useState(searchView.query);
  const [draftSub, setDraftSub] = useState(searchView.targetSub);
  const [inputFocused, setInputFocused] = useState(false);
  const [previewSubs, setPreviewSubs] = useState<SubredditAbout[]>([]);
  const [previewUsers, setPreviewUsers] = useState<UserSearchResult[]>([]);
  const [previewLoading, setPreviewLoading] = useState(false);
  const searchFormRef = useRef<HTMLDivElement>(null);
  const searchInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    setDraftQuery(searchView.query);
    setDraftSub(searchView.targetSub);
  }, [searchView.query, searchView.targetSub]);

  // Listen for RightControlDrawer refresh event
  useEffect(() => {
    const onRefresh = () => {
      if (searchView.query.trim()) {
        void executeFullSearch({ query: searchView.query });
      }
    };
    window.addEventListener('viewer:refresh-section', onRefresh);
    return () => window.removeEventListener('viewer:refresh-section', onRefresh);
  }, [searchView.query, executeFullSearch]);

  // Close live preview popover on outside click
  useEffect(() => {
    if (!inputFocused) return;
    const onDown = (e: MouseEvent) => {
      if (searchFormRef.current && !searchFormRef.current.contains(e.target as Node)) {
        setInputFocused(false);
      }
    };
    document.addEventListener('mousedown', onDown);
    return () => document.removeEventListener('mousedown', onDown);
  }, [inputFocused]);

  // The search is on its way before Enter is pressed
  useEffect(() => {
    if (!inputFocused || draftQuery.trim() === searchView.query) return;
    const timer = window.setTimeout(() => warmSearch(draftQuery, searchView.scope, draftSub), 450);
    return () => window.clearTimeout(timer);
  }, [draftQuery, draftSub, inputFocused, searchView.query, searchView.scope, warmSearch]);

  // Live debounced previews tailored to the active tab as the user types (no need to click Search first!)
  useEffect(() => {
    const clean = draftQuery.trim().replace(/^\/?(r|u)\//i, '');
    if (!inputFocused || clean.length < 2) {
      setPreviewSubs([]);
      setPreviewUsers([]);
      setPreviewLoading(false);
      return;
    }
    let alive = true;
    const timer = window.setTimeout(() => {
      setPreviewLoading(true);
      const includeNsfw = settings.nsfwMode !== 'hide';
      if (searchView.activeTab === 'users') {
        apiClient
          .searchUsers(clean, includeNsfw, null, 15)
          .then((res) => {
            if (!alive) return;
            setPreviewUsers(res.users || []);
            setPreviewLoading(false);
          })
          .catch(() => {
            if (alive) setPreviewLoading(false);
          });
      } else {
        apiClient
          .searchSubreddits(clean, includeNsfw, null, 15)
          .then((res) => {
            if (!alive) return;
            setPreviewSubs(res.subreddits || []);
            setPreviewLoading(false);
          })
          .catch(() => {
            if (alive) setPreviewLoading(false);
          });
      }
    }, 180);
    return () => {
      alive = false;
      window.clearTimeout(timer);
    };
  }, [draftQuery, inputFocused, searchView.activeTab, settings.nsfwMode]);

  const localMatchingSubs = useMemo(() => {
    const clean = draftQuery.trim().replace(/^\/?r\//i, '').toLowerCase();
    if (clean.length < 2) return [];
    return findNames(account.subscribedSubs, clean, (s) => s).slice(0, 5);
  }, [draftQuery, account.subscribedSubs]);

  const localMatchingUsers = useMemo(() => {
    const clean = draftQuery.trim().replace(/^\/?u\//i, '').toLowerCase();
    if (clean.length < 2) return [];
    return findNames(followedUsers, clean, (u) => u).slice(0, 5);
  }, [draftQuery, followedUsers]);

  const { criteria: filterCriteria, active: filterActive } = usePostFilter();
  useVideoFacts(searchView.posts);

  // Hydrate posts from normalized entities so votes/saves/hides stay live-synced!
  const hideNsfw = !shouldRevealSearchNsfw(settings.nsfwMode, searchView.showNsfw, filterCriteria);
  const unfilteredPosts: RankedPost[] = useMemo(() => {
    return searchView.posts
      .map((raw, idx) => {
        const p = entities[raw.fullName] || raw;
        return {
          ...p,
          rankPosition: idx + 1,
          subMedian: 0,
          relativeScore: 1,
          zScore: 0,
          velocityScore: 0,
          weight: 1,
          finalScore: p.score,
          badgeText: '',
          intraSubRank: idx + 1,
        };
      })
      .filter((p) => {
        if (p.hidden) return false;
        if (sweptReadIds.has(p.id)) return false;
        if (hideNsfw && p.over18) return false;
        return matchesMediaTypes(p, searchView.mediaTypes, searchView.mediaFilter);
      });
  }, [searchView.posts, searchView.mediaTypes, searchView.mediaFilter, entities, hideNsfw, sweptReadIds]);

  const hydratedPosts: RankedPost[] = useMemo(() => {
    const list = filterActive
      ? unfilteredPosts.filter((p) => matchesPostFilter(p, filterCriteria))
      : unfilteredPosts;
    return applyReverseAndAnchorOrder(list, { reverseOrder });
  }, [unfilteredPosts, filterActive, filterCriteria, reverseOrder]);

  usePublishFilterSource(unfilteredPosts, hydratedPosts.length);

  const directoryFilterActive = hasActiveDirectoryFilter(filterCriteria);
  const filteredCommunities = useMemo(
    () => searchView.subreddits.filter((sub) => matchesCommunityFilter(sub, filterCriteria, hideNsfw)),
    [searchView.subreddits, filterCriteria, hideNsfw],
  );
  const filteredUsers = useMemo(
    () => searchView.users.filter((u) => matchesUserFilter(u, filterCriteria, hideNsfw)),
    [searchView.users, filterCriteria, hideNsfw],
  );

  // When a non-text media filter is toggled (either in top search pills or Filter panel),
  // ask Reddit directly for media posts (`self:no` / video hosts) so text RP posts don't drown out videos.
  useEffect(() => {
    if (searchView.loading || !searchView.query.trim() || searchView.activeTab !== 'posts') return;
    void ensureSearchMediaQueries();
  }, [
    searchView.loading,
    searchView.query,
    searchView.activeTab,
    searchView.mediaTypes,
    searchView.mediaFilter,
    filterCriteria.mediaTypes,
    ensureSearchMediaQueries,
  ]);

  // Automatically load more search results when an active filter leaves very few matches
  const autoFilterPullRef = useRef<{ key: string; tries: number }>({ key: '', tries: 0 });
  useEffect(() => {
    if (searchView.loading || searchView.loadingMore || !searchView.query.trim()) return;
    const key = `${searchView.query}|${searchView.activeTab}|${JSON.stringify(filterCriteria)}|${searchView.mediaTypes.join(',')}`;
    if (autoFilterPullRef.current.key !== key) {
      autoFilterPullRef.current = { key, tries: 0 };
    }
    if (autoFilterPullRef.current.tries >= 4) return;
    const postFilterActive = filterActive || searchView.mediaTypes.length > 0;
    if (searchView.activeTab === 'posts' && postFilterActive && hydratedPosts.length < 10 && searchView.after) {
      autoFilterPullRef.current.tries += 1;
      void loadMoreSearchResults(true);
    } else if (
      searchView.activeTab === 'communities' &&
      directoryFilterActive &&
      filteredCommunities.length < 6 &&
      searchView.subredditsAfter
    ) {
      autoFilterPullRef.current.tries += 1;
      void loadMoreSearchCommunities();
    } else if (
      searchView.activeTab === 'users' &&
      directoryFilterActive &&
      filteredUsers.length < 6 &&
      searchView.usersAfter
    ) {
      autoFilterPullRef.current.tries += 1;
      void loadMoreSearchUsers();
    }
  }, [
    searchView.loading,
    searchView.loadingMore,
    searchView.query,
    searchView.activeTab,
    searchView.after,
    searchView.mediaTypes,
    searchView.subredditsAfter,
    searchView.usersAfter,
    filterActive,
    directoryFilterActive,
    filterCriteria,
    hydratedPosts.length,
    filteredCommunities.length,
    filteredUsers.length,
    loadMoreSearchResults,
    loadMoreSearchCommunities,
    loadMoreSearchUsers,
  ]);

  const shownPosts = reverseOrder
    ? hydratedPosts.slice(-searchView.visible)
    : hydratedPosts.slice(0, searchView.visible);
  const indexOffset = hydratedPosts.length - shownPosts.length;
  const hiddenNsfw = hideNsfw ? searchView.posts.filter((p) => p.over18).length : 0;
  const hasMore = hydratedPosts.length > searchView.visible || Boolean(searchView.after);
  useReelContinues(hydratedPosts, Boolean(searchView.after), loadMoreSearchResults);

  useScrollAnchorRestore([hydratedPosts.length, reverseOrder]);

  const postsAutoloadRef = useInfiniteAutoload({
    enabled: searchView.activeTab === 'posts' && hasMore,
    loading: searchView.loadingMore || searchView.loading,
    thresholdPx: 2200,
    itemCount: shownPosts.length,
    direction: reverseOrder ? 'top' : 'bottom',
    onLoadMore: loadMoreSearchResults,
  });

  const shownComments = useMemo(
    () => (hideNsfw ? searchView.comments.filter((c) => !c.over18) : searchView.comments),
    [searchView.comments, hideNsfw],
  );
  const moreComments = shownComments.length > searchView.commentsVisible || searchView.commentsMore;
  const commentsAutoloadRef = useInfiniteAutoload({
    enabled: searchView.activeTab === 'comments' && moreComments && shownComments.length > 0,
    loading: searchView.commentsLoadingMore || searchView.commentsLoading,
    thresholdPx: 1400,
    itemCount: Math.min(shownComments.length, searchView.commentsVisible),
    onLoadMore: loadMoreSearchComments,
  });

  const communitiesAutoloadRef = useInfiniteAutoload({
    enabled:
      searchView.activeTab === 'communities' &&
      Boolean(searchView.subredditsAfter) &&
      searchView.subreddits.length > 0,
    loading: searchView.loadingMore || searchView.loading,
    thresholdPx: 1800,
    itemCount: filteredCommunities.length,
    onLoadMore: loadMoreSearchCommunities,
  });

  const usersAutoloadRef = useInfiniteAutoload({
    enabled:
      searchView.activeTab === 'users' &&
      Boolean(searchView.usersAfter) &&
      searchView.users.length > 0,
    loading: searchView.loadingMore || searchView.loading,
    thresholdPx: 1800,
    itemCount: filteredUsers.length,
    onLoadMore: loadMoreSearchUsers,
  });

  const currentSaveCandidate: SavedSearchInput = useMemo(
    () => ({
      query: searchView.query,
      scope: searchView.scope,
      ...(searchView.scope === 'subreddit' && searchView.targetSub ? { targetSub: searchView.targetSub } : {}),
      tab: searchView.activeTab,
      sort: searchView.sort,
      timeWindow: searchView.timeWindow,
      exact: settings.searchExact,
      strict: settings.searchStrict,
      places: searchView.places,
    }),
    [
      searchView.query,
      searchView.scope,
      searchView.targetSub,
      searchView.activeTab,
      searchView.sort,
      searchView.timeWindow,
      searchView.places,
      settings.searchExact,
      settings.searchStrict,
    ],
  );
  const isCurrentSearchSaved = isSearchSaved(settings.savedSearches, currentSaveCandidate);

  // Unique authors extracted from matching posts + direct user query match (fallback if /api/users/search empty)
  const discoveredUsers = useMemo(() => {
    const cleanQueryUser = searchView.query.trim().replace(/^\/?u\//i, '');
    const map = new Map<string, { name: string; postCount: number; topSub: string }>();
    for (const p of hydratedPosts) {
      if (!p.author || p.author === '[deleted]') continue;
      const existing = map.get(p.author.toLowerCase());
      if (existing) {
        existing.postCount += 1;
      } else {
        map.set(p.author.toLowerCase(), {
          name: p.author,
          postCount: 1,
          topSub: p.subreddit,
        });
      }
    }
    return {
      directHandle: /^[a-zA-Z0-9_-]{3,24}$/.test(cleanQueryUser) ? cleanQueryUser : null,
      authors: Array.from(map.values())
        .sort((a, b) => b.postCount - a.postCount)
        .slice(0, 30),
    };
  }, [hydratedPosts, searchView.query]);

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    setInputFocused(false);
    const trimmed = draftQuery.trim();
    if (!trimmed) return;
    const parsed = parseScopedSearchInput(trimmed);
    if (parsed.scopeSub) {
      executeFullSearch({
        query: parsed.query,
        scope: 'subreddit',
        targetSub: parsed.scopeSub,
      });
    } else {
      executeFullSearch({
        query: parsed.query,
        scope: searchView.scope,
        targetSub: draftSub,
      });
    }
  };

  const handleScopeSwitch = (nextScope: SearchScope) => {
    const cleanSub = normalizeSubKey(draftSub || searchView.targetSub);
    if (nextScope === 'subreddit' && !cleanSub) {
      executeFullSearch({
        query: draftQuery.trim() || searchView.query,
        scope: 'subreddit',
        targetSub: '',
      });
      return;
    }
    executeFullSearch({
      query: draftQuery.trim() || searchView.query,
      scope: nextScope,
      targetSub: cleanSub,
    });
  };

  const count = (n: number) => `${n} ${n === 1 ? 'post' : 'posts'}`;
  const notices: Array<{ text: string; action: string; onClick: () => void }> = [];
  if (hiddenNsfw > 0) {
    notices.push({
      text: `${count(hiddenNsfw)} hidden because NSFW is off.`,
      action: 'Show in search',
      onClick: () => {
        useViewerStore.setState((s) => ({ searchView: { ...s.searchView, showNsfw: true } }));
        void executeFullSearch({ query: searchView.query });
      },
    });
  }
  if (searchView.places.length > 0) {
    const names = PLACES.filter((p) => searchView.places.includes(p.id)).map((p) => `the ${p.label.toLowerCase()}`);
    notices.push({
      text: `Only looking in ${names.join(' and ')}.`,
      action: 'Look anywhere',
      onClick: () => void executeFullSearch({ query: searchView.query, places: [] }),
    });
  }
  if (searchView.otherCapitals > 0) {
    notices.push({
      text: `${count(searchView.otherCapitals)} left out because of capitals.`,
      action: 'Include',
      onClick: () =>
        void executeFullSearch({ query: searchView.query.replace(/["“”]/g, ''), exact: true }),
    });
  } else if (onlyAsTyped({ exact: settings.searchExact, strict: settings.searchStrict }) && hydratedPosts.length < 12 && !searchView.after) {
    notices.push({
      text: `${hydratedPosts.length === 0 ? 'No posts have' : `Only ${count(hydratedPosts.length)} with`} exactly these words.`,
      action: 'Use fuzzy search',
      onClick: () => void executeFullSearch({ query: searchView.query, exact: false }),
    });
  } else if (searchView.otherSpellings.length > 0) {
    notices.push({
      text: `Also finds ${searchView.otherSpellings.map((s) => `“${s}”`).join(' and ')}.`,
      action: 'Exact only',
      onClick: () => void executeFullSearch({ query: searchView.query, exact: true }),
    });
  }

  const isSplitDesktop = settings.layoutMode === 'split';
  const isBroadsheet = settings.layoutMode === 'broadsheet';
  const isShowcase = settings.layoutMode === 'showcase';

  const containerClass =
    settings.layoutMode === 'gallery'
      ? 'max-w-[1380px] mx-auto px-3 md:px-6 py-4 space-y-4'
      : settings.layoutMode === 'autofit'
        ? 'w-full mx-auto px-0 py-2 md:py-3 space-y-4'
        : isBroadsheet
        ? 'max-w-[1100px] mx-auto px-4 md:px-8 py-5 space-y-5'
        : isShowcase
          ? 'max-w-[720px] mx-auto px-2 sm:px-4 py-4 space-y-4'
          : isSplitDesktop
            ? 'px-3 md:px-4 py-4 space-y-3'
            : 'max-w-[820px] mx-auto px-2.5 md:px-5 py-4 space-y-4';

  const scopeLabel =
    searchView.scope === 'subreddit' && searchView.targetSub
      ? `r/${searchView.targetSub}`
      : searchView.scope === 'feed'
        ? 'Current Feed'
        : 'All of Reddit';

  const contentColumn = (
    <div className={containerClass}>
      {/* Full-Page Search Header Card (Infinity / Continuum Style) */}
      <section
        className="p-3.5 sm:p-4 rounded-2xl border space-y-3"
        style={{
          backgroundColor: 'var(--bg-surface)',
          borderColor: 'var(--border-subtle)',
        }}
      >
        {/* Top Row: Back + Editable Search Form */}
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={closeSearchView}
            aria-label="Back to feed"
            className="min-h-[36px] px-2.5 rounded-xl border flex items-center gap-1.5 text-xs font-medium hover:bg-[var(--bg-hover)] shrink-0"
            style={{
              borderColor: 'var(--border-subtle)',
              color: 'var(--text-secondary)',
            }}
          >
            <ArrowLeft className="w-3.5 h-3.5" />
            <span className="hidden sm:inline">Back</span>
          </button>

          <div ref={searchFormRef} className="relative flex-1 min-w-0">
            <form onSubmit={handleSubmit} className="flex items-center gap-2">
              <div
                className="flex-1 min-w-0 flex items-center gap-2 px-3 py-1.5 rounded-xl border"
                style={{
                  backgroundColor: 'var(--bg-elevated)',
                  borderColor: 'var(--border-strong)',
                }}
              >
                <Search className="w-3.5 h-3.5 shrink-0" style={{ color: 'var(--accent)' }} />
                {searchView.scope === 'subreddit' && searchView.targetSub && (
                  <span
                    className="px-2 py-0.5 rounded-md text-[11px] font-semibold shrink-0 flex items-center gap-1"
                    style={{
                      backgroundColor: 'var(--accent-soft)',
                      color: 'var(--accent)',
                    }}
                  >
                    <span>r/{searchView.targetSub}</span>
                    <button
                      type="button"
                      onClick={() => handleScopeSwitch('reddit')}
                      aria-label="Search all of Reddit instead"
                      className="hover:opacity-75"
                    >
                      <X className="w-3 h-3" />
                    </button>
                  </span>
                )}
                <input
                  ref={searchInputRef}
                  type="text"
                  enterKeyHint="search"
                  value={draftQuery}
                  onFocus={() => setInputFocused(true)}
                  onKeyDown={(e) => {
                    if (e.key === 'Escape') setInputFocused(false);
                  }}
                  onChange={(e) => {
                    setDraftQuery(e.target.value);
                    setInputFocused(true);
                  }}
                  placeholder={
                    searchView.scope === 'subreddit' && searchView.targetSub
                      ? `Search inside r/${searchView.targetSub}...`
                      : searchView.activeTab === 'users'
                        ? 'Type to preview users or search...'
                        : 'Type to preview subreddits or search...'
                  }
                  aria-label="Search query"
                  data-testid="search-results-input"
                  className="flex-1 min-w-0 bg-transparent text-xs sm:text-sm focus:outline-none"
                  style={{ color: 'var(--text-primary)' }}
                />
                <ExactWordsToggle
                  onChange={(exact) =>
                    void executeFullSearch({ query: draftQuery.trim() || searchView.query, exact })
                  }
                />
                {draftQuery && (
                  <button
                    type="button"
                    onClick={() => setDraftQuery('')}
                    aria-label="Clear query"
                    className="p-0.5 rounded hover:bg-[var(--bg-hover)]"
                    style={{ color: 'var(--text-muted)' }}
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                )}
                <SearchOptionsMenu
                  input={searchInputRef}
                  value={draftQuery}
                  onValue={setDraftQuery}
                  kind={searchView.activeTab}
                  onKind={setSearchTab}
                  onMatching={(next) => {
                    setInputFocused(false);
                    void executeFullSearch({ query: draftQuery.trim() || searchView.query, ...next });
                  }}
                />
              </div>
              <button
                type="submit"
                className="hidden sm:block min-h-[36px] px-3.5 rounded-xl text-xs font-semibold shrink-0 transition-opacity hover:opacity-90"
                style={{ backgroundColor: 'var(--accent)', color: 'var(--accent-fg)' }}
              >
                Search
              </button>
            </form>

            {/* Instant Live Typeahead Preview Popover while typing */}
            {inputFocused &&
              draftQuery.trim().length >= 2 &&
              (previewLoading ||
                (searchView.activeTab === 'users'
                  ? localMatchingUsers.length > 0 || previewUsers.length > 0
                  : localMatchingSubs.length > 0 || previewSubs.length > 0)) && (
                <div
                  data-testid="search-live-previews"
                  className="absolute left-0 right-0 mt-1.5 rounded-xl border shadow-2xl z-30 max-h-[340px] overflow-y-auto divide-y"
                  style={{
                    backgroundColor: 'var(--bg-surface)',
                    borderColor: 'var(--border-strong)',
                  }}
                >
                  {searchView.activeTab === 'users' ? (
                    <>
                      {localMatchingUsers.map((u) => (
                        <AppLink
                          key={`local-u-${u}`}
                          to={userPath(u)}
                          onClick={() => {
                            setInputFocused(false);
                            openUserProfile(u);
                          }}
                          className="w-full px-3 py-2 text-left text-xs flex items-center justify-between gap-2 hover:bg-[var(--bg-hover)]"
                        >
                          <span className="font-semibold truncate" style={{ color: 'var(--text-primary)' }}>
                            u/{u}
                          </span>
                          <span className="text-[10.5px] shrink-0" style={{ color: 'var(--accent)' }}>
                            Following
                          </span>
                        </AppLink>
                      ))}
                      {previewUsers
                        .filter((u) => !localMatchingUsers.some((lu) => lu.toLowerCase() === u.name.toLowerCase()))
                        .map((u) => (
                          <AppLink
                            key={`prev-u-${u.name}`}
                            to={userPath(u.name)}
                            onClick={() => {
                              setInputFocused(false);
                              openUserProfile(u.name);
                            }}
                            className="w-full px-3 py-2 text-left text-xs flex items-center justify-between gap-2 hover:bg-[var(--bg-hover)]"
                          >
                            <div className="min-w-0 flex items-center gap-2">
                              <User className="w-3.5 h-3.5 shrink-0" style={{ color: 'var(--text-muted)' }} />
                              <span className="font-semibold truncate" style={{ color: 'var(--text-primary)' }}>
                                u/{u.name}
                              </span>
                              {u.over18 && <span className="text-[10px] font-semibold text-red-400">NSFW</span>}
                            </div>
                            <span className="font-mono-tabular text-[10.5px] shrink-0" style={{ color: 'var(--text-muted)' }}>
                              {u.totalKarma.toLocaleString()} karma
                            </span>
                          </AppLink>
                        ))}
                    </>
                  ) : (
                    <>
                      {localMatchingSubs.map((sub) => (
                        <AppLink
                          key={`local-s-${sub}`}
                          to={subPath(sub)}
                          onClick={() => {
                            setInputFocused(false);
                            openSubreddit(sub, { fromSearch: true });
                          }}
                          className="w-full px-3 py-2 text-left text-xs flex items-center justify-between gap-2 hover:bg-[var(--bg-hover)]"
                        >
                          <span className="font-semibold truncate" style={{ color: 'var(--text-primary)' }}>
                            r/{sub}
                          </span>
                          <span className="text-[10.5px] shrink-0" style={{ color: 'var(--accent)' }}>
                            Joined
                          </span>
                        </AppLink>
                      ))}
                      {previewSubs
                        .filter((s) => !localMatchingSubs.includes(normalizeSubKey(s.name)))
                        .map((sub) => (
                          <AppLink
                            key={`prev-s-${sub.name}`}
                            to={subPath(sub.name)}
                            onClick={() => {
                              setInputFocused(false);
                              openSubreddit(sub.name, { fromSearch: true });
                            }}
                            className="w-full px-3 py-2 text-left text-xs flex items-center justify-between gap-2 hover:bg-[var(--bg-hover)]"
                          >
                            <div className="min-w-0 flex-1">
                              <div className="flex items-center gap-1.5">
                                <span className="font-semibold truncate" style={{ color: 'var(--text-primary)' }}>
                                  r/{sub.name}
                                </span>
                                {sub.over18 && <span className="text-[10px] font-semibold text-red-400">NSFW</span>}
                              </div>
                              {sub.publicDescription && (
                                <p className="text-[11px] truncate" style={{ color: 'var(--text-muted)' }}>
                                  {sub.publicDescription}
                                </p>
                              )}
                            </div>
                            <span className="font-mono-tabular text-[10.5px] shrink-0" style={{ color: 'var(--text-muted)' }}>
                              {sub.subscribers.toLocaleString()}
                            </span>
                          </AppLink>
                        ))}
                    </>
                  )}
                  {previewLoading && previewSubs.length === 0 && previewUsers.length === 0 && (
                    <div className="px-3 py-2 text-[11px]" style={{ color: 'var(--text-muted)' }}>
                      Loading previews...
                    </div>
                  )}
                </div>
              )}
          </div>
        </div>

        {/* Scope & Sort Controls Row */}
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-1 flex-wrap">
            <button
              type="button"
              onClick={() => handleScopeSwitch('reddit')}
              className="px-2.5 py-1 rounded-lg text-xs font-medium flex items-center gap-1.5 transition-colors"
              style={{
                backgroundColor:
                  searchView.scope === 'reddit' ? 'var(--accent-soft)' : 'var(--bg-elevated)',
                color: searchView.scope === 'reddit' ? 'var(--accent)' : 'var(--text-secondary)',
              }}
            >
              <Globe className="w-3.5 h-3.5" />
              <span>All Reddit</span>
            </button>

            {searchView.targetSub && (
              <button
                type="button"
                onClick={() => handleScopeSwitch('subreddit')}
                className="px-2.5 py-1 rounded-lg text-xs font-medium flex items-center gap-1.5 transition-colors"
                style={{
                  backgroundColor:
                    searchView.scope === 'subreddit' ? 'var(--accent-soft)' : 'var(--bg-elevated)',
                  color:
                    searchView.scope === 'subreddit' ? 'var(--accent)' : 'var(--text-secondary)',
                }}
              >
                <Hash className="w-3.5 h-3.5" />
                <span>r/{searchView.targetSub}</span>
              </button>
            )}

            <button
              type="button"
              onClick={() => handleScopeSwitch('feed')}
              className="px-2.5 py-1 rounded-lg text-xs font-medium flex items-center gap-1.5 transition-colors"
              style={{
                backgroundColor:
                  searchView.scope === 'feed' ? 'var(--accent-soft)' : 'var(--bg-elevated)',
                color: searchView.scope === 'feed' ? 'var(--accent)' : 'var(--text-secondary)',
              }}
            >
              <Layers className="w-3.5 h-3.5" />
              <span>Current Feed</span>
            </button>
          </div>

          {/* Sort, Time & Media Filters */}
          <div className="flex items-center gap-1.5 flex-wrap">
            <select
              value={searchView.sort}
              onChange={(e) =>
                executeFullSearch({
                  query: searchView.query,
                  sort: e.target.value as SearchSortOption,
                })
              }
              aria-label="Sort search results"
              className="px-2 py-1 rounded-lg border text-xs"
              style={{
                backgroundColor: 'var(--bg-elevated)',
                borderColor: 'var(--border-subtle)',
                color: 'var(--text-primary)',
              }}
            >
              <option value="relevance">Relevance</option>
              <option value="top">Top</option>
              <option value="new">New</option>
              <option value="hot">Hot</option>
              <option value="comments">Most Comments</option>
            </select>

            <select
              value={searchView.timeWindow}
              onChange={(e) =>
                executeFullSearch({
                  query: searchView.query,
                  timeWindow: e.target.value as TimeWindow,
                })
              }
              aria-label="Filter search results by time"
              className="px-2 py-1 rounded-lg border text-xs"
              style={{
                backgroundColor: 'var(--bg-elevated)',
                borderColor: 'var(--border-subtle)',
                color: 'var(--text-primary)',
              }}
            >
              <option value="all">All Time</option>
              <option value="year">Past Year</option>
              <option value="month">Past Month</option>
              <option value="week">Past Week</option>
              <option value="day">Today</option>
              <option value="hour">Past Hour</option>
            </select>

            <button
              type="button"
              onClick={() => setFilterBarOpen(!filterBarOpen)}
              data-testid="search-filter-btn"
              title="Filter search results (words, NSFW, media, score)"
              className="px-2.5 py-1 rounded-lg border text-xs font-medium flex items-center gap-1 transition-colors hover:bg-[var(--bg-hover)]"
              style={{
                borderColor: filterActive ? 'var(--accent)' : 'var(--border-subtle)',
                backgroundColor: filterActive ? 'var(--accent-soft)' : 'var(--bg-elevated)',
                color: filterActive ? 'var(--accent)' : 'var(--text-secondary)',
              }}
            >
              <Filter className="w-3.5 h-3.5" />
              <span>Filter</span>
            </button>

            {searchView.query.trim() && (
              <button
                type="button"
                onClick={() => toggleSavedSearch(currentSaveCandidate)}
                data-testid="search-save-btn"
                title={isCurrentSearchSaved ? 'Remove from Saved Searches' : 'Save this search to Left Panel'}
                className="px-2.5 py-1 rounded-lg border text-xs font-medium flex items-center gap-1 transition-colors hover:bg-[var(--bg-hover)]"
                style={{
                  borderColor: isCurrentSearchSaved ? 'var(--accent)' : 'var(--border-subtle)',
                  backgroundColor: isCurrentSearchSaved ? 'var(--accent-soft)' : 'var(--bg-elevated)',
                  color: isCurrentSearchSaved ? 'var(--accent)' : 'var(--text-secondary)',
                }}
              >
                <Bookmark className={`w-3.5 h-3.5 ${isCurrentSearchSaved ? 'fill-current' : ''}`} />
                <span>{isCurrentSearchSaved ? 'Saved' : 'Save'}</span>
              </button>
            )}

            {searchView.activeTab === 'posts' && hydratedPosts.length > 0 && (
              <button
                type="button"
                onClick={() => openReel(hydratedPosts, 0, `Search: ${searchView.query}`)}
                className="px-2.5 py-1 rounded-lg text-xs font-semibold flex items-center gap-1"
                style={{ backgroundColor: 'var(--accent)', color: 'var(--accent-fg)' }}
              >
                <Play className="w-3 h-3 fill-current" />
                <span>Reel</span>
              </button>
            )}
          </div>
        </div>

        {/* Results Tabs: Posts | Communities | Users */}
        <div
          className="pt-2 border-t flex items-center justify-between gap-2 flex-wrap"
          style={{ borderColor: 'var(--border-subtle)' }}
        >
          <div className="flex items-center gap-1 overflow-x-auto no-scrollbar max-w-full" role="tablist" aria-label="Search result categories">
            <button
              type="button"
              role="tab"
              aria-selected={searchView.activeTab === 'posts'}
              onClick={() => setSearchTab('posts')}
              className="px-3 py-1.5 rounded-lg text-xs font-semibold flex items-center gap-1.5 transition-colors"
              style={{
                backgroundColor:
                  searchView.activeTab === 'posts' ? 'var(--accent)' : 'transparent',
                color:
                  searchView.activeTab === 'posts' ? 'var(--accent-fg)' : 'var(--text-secondary)',
              }}
            >
              <FileText className="w-3.5 h-3.5" />
              <span>Posts</span>
              <span className="font-mono-tabular opacity-80">
                {hydratedPosts.length}
                {searchView.after ? '+' : ''}
              </span>
            </button>

            <button
              type="button"
              role="tab"
              aria-selected={searchView.activeTab === 'comments'}
              data-testid="search-tab-comments"
              onClick={() => setSearchTab('comments')}
              className="px-3 py-1.5 rounded-lg text-xs font-semibold flex items-center gap-1.5 transition-colors"
              style={{
                backgroundColor: searchView.activeTab === 'comments' ? 'var(--accent)' : 'transparent',
                color: searchView.activeTab === 'comments' ? 'var(--accent-fg)' : 'var(--text-secondary)',
              }}
            >
              <MessageSquare className="w-3.5 h-3.5" />
              <span>Comments</span>
              {shownComments.length > 0 && (
                <span className="font-mono-tabular opacity-80">
                  {shownComments.length}
                  {searchView.commentsMore ? '+' : ''}
                </span>
              )}
            </button>

            <button
              type="button"
              role="tab"
              aria-selected={searchView.activeTab === 'communities'}
              onClick={() => setSearchTab('communities')}
              className="px-3 py-1.5 rounded-lg text-xs font-semibold flex items-center gap-1.5 transition-colors"
              style={{
                backgroundColor:
                  searchView.activeTab === 'communities' ? 'var(--accent)' : 'transparent',
                color:
                  searchView.activeTab === 'communities'
                    ? 'var(--accent-fg)'
                    : 'var(--text-secondary)',
              }}
            >
              <Compass className="w-3.5 h-3.5" />
              <span>Communities</span>
              <span className="font-mono-tabular opacity-80">{filteredCommunities.length}</span>
            </button>

            <button
              type="button"
              role="tab"
              aria-selected={searchView.activeTab === 'users'}
              onClick={() => setSearchTab('users')}
              className="px-3 py-1.5 rounded-lg text-xs font-semibold flex items-center gap-1.5 transition-colors"
              style={{
                backgroundColor:
                  searchView.activeTab === 'users' ? 'var(--accent)' : 'transparent',
                color:
                  searchView.activeTab === 'users' ? 'var(--accent-fg)' : 'var(--text-secondary)',
              }}
            >
              <User className="w-3.5 h-3.5" />
              <span>Users</span>
              <span className="font-mono-tabular opacity-80">
                {searchView.users.length > 0
                  ? filteredUsers.length
                  : discoveredUsers.authors.length + (discoveredUsers.directHandle ? 1 : 0)}
              </span>
            </button>
          </div>

          {searchView.activeTab === 'posts' && (
            <div className="flex flex-wrap items-center gap-1">
              <button
                type="button"
                aria-pressed={searchView.mediaTypes.length === 0}
                onClick={() => setSearchMediaTypes([])}
                className="px-2 py-1 rounded-md border text-[11px] font-medium"
                style={{
                  borderColor:
                    searchView.mediaTypes.length === 0 ? 'var(--accent)' : 'var(--border-subtle)',
                  backgroundColor:
                    searchView.mediaTypes.length === 0 ? 'var(--accent-soft)' : 'transparent',
                  color:
                    searchView.mediaTypes.length === 0 ? 'var(--accent)' : 'var(--text-muted)',
                }}
              >
                All
              </button>
              <button
                type="button"
                aria-pressed={isVisualMediaPreset(searchView.mediaTypes)}
                onClick={() => setSearchMediaTypes([...VISUAL_MEDIA_TYPES])}
                className="px-2 py-1 rounded-md border text-[11px] font-medium"
                style={{
                  borderColor: isVisualMediaPreset(searchView.mediaTypes)
                    ? 'var(--accent)'
                    : 'var(--border-subtle)',
                  backgroundColor: isVisualMediaPreset(searchView.mediaTypes)
                    ? 'var(--accent-soft)'
                    : 'transparent',
                  color: isVisualMediaPreset(searchView.mediaTypes)
                    ? 'var(--accent)'
                    : 'var(--text-muted)',
                }}
              >
                All media
              </button>
              {ALL_MEDIA_TYPES.map((token) => {
                const active = searchView.mediaTypes.includes(token);
                return (
                  <button
                    key={token}
                    type="button"
                    aria-pressed={active}
                    onClick={() => toggleSearchMediaType(token)}
                    className="px-2 py-1 rounded-md border text-[11px] font-medium inline-flex items-center gap-1"
                    style={{
                      borderColor: active ? 'var(--accent)' : 'var(--border-subtle)',
                      backgroundColor: active ? 'var(--accent-soft)' : 'transparent',
                      color: active ? 'var(--accent)' : 'var(--text-muted)',
                    }}
                  >
                    {active && <Check className="w-2.5 h-2.5 shrink-0" />}
                    <span>{token === 'text' ? 'Text' : MEDIA_TYPE_LABELS[token]}</span>
                  </button>
                );
              })}
            </div>
          )}
        </div>
      </section>

      <ActiveFilterLine />

      {searchView.activeTab === 'posts' && !searchView.loading && notices.length > 0 && (
        <div className="px-1 flex flex-wrap items-center gap-x-4 gap-y-1 text-xs" data-testid="search-notices">
          {notices.map((n) => (
            <span key={n.text} style={{ color: 'var(--text-muted)' }}>
              {n.text}{' '}
              <button type="button" onClick={n.onClick} className="font-semibold hover:underline py-1" style={{ color: 'var(--accent)' }}>
                {n.action}
              </button>
            </span>
          ))}
        </div>
      )}

      {/* Loading Skeleton */}
      {(searchView.activeTab === 'comments' ? searchView.commentsLoading : searchView.loading) ? (
        <div className="space-y-4">
          {[1, 2, 3].map((k) => (
            <div
              key={k}
              className="h-[220px] rounded-2xl border animate-pulse"
              style={{
                backgroundColor: 'var(--bg-surface)',
                borderColor: 'var(--border-subtle)',
              }}
            />
          ))}
        </div>
      ) : searchView.activeTab === 'posts' ? (
        /* POSTS TAB — Full Rich PostCards matching active theme & layout! */
        hydratedPosts.length === 0 ? (
          <div
            className="p-10 rounded-2xl border text-center space-y-3"
            style={{
              backgroundColor: 'var(--bg-surface)',
              borderColor: 'var(--border-subtle)',
            }}
          >
            <p className="font-display text-base font-semibold" style={{ color: 'var(--text-primary)' }}>
              {searchView.failed
                ? 'Reddit did not answer'
                : searchView.loading || searchView.loadingMore
                  ? 'Still looking...'
                  : searchView.after
                    ? 'No matching posts in the results loaded so far'
                    : `No posts found for ${searchView.query} in ${scopeLabel}`}
            </p>
            {!(searchView.loading || searchView.loadingMore) && searchView.after && !searchView.failed && (
              <button
                type="button"
                data-testid="search-deeper-filter-btn"
                onClick={() => void loadMoreSearchResults(true)}
                className="px-4 py-2 rounded-lg text-xs font-semibold"
                style={{ backgroundColor: 'var(--accent)', color: 'var(--accent-fg)' }}
              >
                Search deeper
              </button>
            )}
            {!searchView.after && (
              <p className="text-xs" style={{ color: 'var(--text-muted)' }}>
                {searchView.failed
                  ? 'Check your internet connection, then try again.'
                  : 'Try fewer words, a longer time, or a different type of post.'}
              </p>
            )}
            {searchView.failed && (
              <button
                type="button"
                onClick={() => void executeFullSearch({ query: searchView.query })}
                className="px-4 py-2 rounded-lg text-xs font-semibold"
                style={{ backgroundColor: 'var(--accent)', color: 'var(--accent-fg)' }}
              >
                Try again
              </button>
            )}
            {hasMore && <div ref={postsAutoloadRef} className="w-full h-1" aria-hidden="true" />}
            {searchView.scope !== 'reddit' && (
              <button
                type="button"
                onClick={() => handleScopeSwitch('reddit')}
                className="px-4 py-2 rounded-lg text-xs font-semibold"
                style={{ backgroundColor: 'var(--accent)', color: 'var(--accent-fg)' }}
              >
                Search All of Reddit
              </button>
            )}
          </div>
        ) : (
          <>
            {groupByFlair ? (
              <FlairGroupedSections
                posts={shownPosts}
                renderGroupPosts={(groupPosts) => (
                  <div
                    className={
                      settings.layoutMode === 'gallery'
                        ? 'grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-3.5'
                        : isBroadsheet
                          ? 'grid grid-cols-1 md:grid-cols-2 gap-x-8 gap-y-6'
                          : isShowcase
                            ? 'space-y-5'
                            : settings.layoutMode === 'compact'
                              ? 'rounded-xl border overflow-hidden'
                              : 'space-y-4'
                    }
                    style={
                      settings.layoutMode === 'compact'
                        ? {
                            borderColor: 'var(--border-subtle)',
                            backgroundColor: 'var(--bg-surface)',
                          }
                        : undefined
                    }
                  >
                    {groupPosts.map((post) => {
                      const postIdx = Math.max(
                        0,
                        hydratedPosts.findIndex((p) => p.fullName === post.fullName),
                      );
                      return (
                        <div key={post.fullName} data-feed-post-index={postIdx}>
                          <PostCard
                            post={post}
                            layoutMode={
                              settings.layoutMode === 'gallery'
                                ? 'gallery'
                                : isBroadsheet
                                  ? 'broadsheet'
                                  : isShowcase
                                    ? 'showcase'
                                    : settings.layoutMode === 'compact' || isSplitDesktop
                                      ? 'compact'
                                      : settings.layoutMode === 'autofit'
                                        ? 'autofit'
                                        : 'card'
                            }
                            isSelected={isSplitDesktop && activeCommentsPost?.fullName === post.fullName}
                            onOpenReel={(slideIdx, vm) =>
                              openReel(hydratedPosts, postIdx, `Search: ${searchView.query}`, slideIdx, vm)
                            }
                          />
                        </div>
                      );
                    })}
                  </div>
                )}
              />
            ) : settings.layoutMode === 'gallery' ? (
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-3.5">
                {shownPosts.map((post, idx) => (
                  <div key={post.fullName} data-feed-post-index={idx}>
                    <PostCard
                      post={post}
                      layoutMode="gallery"
                      onOpenReel={(slideIdx, vm) =>
                        openReel(hydratedPosts, reverseOrder ? indexOffset + idx : idx, `Search: ${searchView.query}`, slideIdx, vm)
                      }
                    />
                  </div>
                ))}
              </div>
            ) : isBroadsheet ? (
              <div className="grid grid-cols-1 md:grid-cols-2 gap-x-8 gap-y-6">
                {shownPosts.map((post, idx) => (
                  <div
                    key={post.fullName}
                    data-feed-post-index={idx}
                    className={idx === 0 ? 'md:col-span-2' : ''}
                  >
                    <PostCard
                      post={post}
                      layoutMode="broadsheet"
                      isLead={idx === 0}
                      onOpenReel={(slideIdx, vm) =>
                        openReel(hydratedPosts, reverseOrder ? indexOffset + idx : idx, `Search: ${searchView.query}`, slideIdx, vm)
                      }
                    />
                  </div>
                ))}
              </div>
            ) : isShowcase ? (
              <div className="space-y-5">
                {shownPosts.map((post, idx) => (
                  <div key={post.fullName} data-feed-post-index={idx}>
                    <PostCard
                      post={post}
                      layoutMode="showcase"
                      onOpenReel={(slideIdx, vm) =>
                        openReel(hydratedPosts, reverseOrder ? indexOffset + idx : idx, `Search: ${searchView.query}`, slideIdx, vm)
                      }
                    />
                  </div>
                ))}
              </div>
            ) : settings.layoutMode === 'compact' ? (
              <div
                className="rounded-xl border overflow-hidden"
                style={{
                  borderColor: 'var(--border-subtle)',
                  backgroundColor: 'var(--bg-surface)',
                }}
              >
                {shownPosts.map((post, idx) => (
                  <div key={post.fullName} data-feed-post-index={idx}>
                    <PostCard
                      post={post}
                      layoutMode="compact"
                      onOpenReel={(slideIdx, vm) =>
                        openReel(hydratedPosts, reverseOrder ? indexOffset + idx : idx, `Search: ${searchView.query}`, slideIdx, vm)
                      }
                    />
                  </div>
                ))}
              </div>
            ) : (
              <div className="space-y-4">
                {shownPosts.map((post, idx) => (
                  <div key={post.fullName} data-feed-post-index={idx}>
                    <PostCard
                      post={post}
                      layoutMode={isSplitDesktop
                    ? 'compact'
                    : settings.layoutMode === 'autofit'
                      ? 'autofit'
                      : 'card'
                }
                      isSelected={isSplitDesktop && activeCommentsPost?.fullName === post.fullName}
                      onOpenReel={(slideIdx, vm) =>
                        openReel(hydratedPosts, reverseOrder ? indexOffset + idx : idx, `Search: ${searchView.query}`, slideIdx, vm)
                      }
                    />
                  </div>
                ))}
              </div>
            )}

            {hasMore && (
              <div className="pt-2 pb-10 flex flex-col items-center gap-2">
                <div ref={postsAutoloadRef} className="w-full h-1" aria-hidden="true" />
                <button
                  type="button"
                  disabled={searchView.loadingMore}
                  onClick={() => void loadMoreSearchResults(true)}
                  className="px-5 py-2 rounded-xl border text-xs font-medium hover:bg-[var(--bg-hover)] disabled:opacity-50"
                  style={{ borderColor: 'var(--border-subtle)', color: 'var(--text-secondary)' }}
                >
                  {searchView.loadingMore ? 'Loading more posts...' : 'Load more results'}
                </button>
              </div>
            )}

            <QuickScrollScrubber
              posts={hydratedPosts}
              hasMore={hasMore}
              onLoadMore={loadMoreSearchResults}
              onEnsureVisibleIndex={(idx) => {
                if (idx >= searchView.visible) {
                  useViewerStore.setState((s) => ({ searchView: { ...s.searchView, visible: idx + 8 } }));
                }
              }}
            />
          </>
        )
      ) : searchView.activeTab === 'comments' ? (
        <>
          <p className="px-1 text-xs" style={{ color: 'var(--text-muted)' }} data-testid="search-comments-note">
            {searchView.commentsRead > 0
              ? `Read ${searchView.commentsRead} ${searchView.commentsRead === 1 ? 'discussion' : 'discussions'} that fit your search${searchView.commentsMore ? '. Scroll down to read more.' : '.'}`
              : 'Newest comments first looked through.'}
          </p>
          {shownComments.length === 0 ? (
            <div
              className="p-10 rounded-2xl border text-center space-y-3"
              style={{ backgroundColor: 'var(--bg-surface)', borderColor: 'var(--border-subtle)' }}
            >
              <p className="font-display text-base font-semibold" style={{ color: 'var(--text-primary)' }}>
                {searchView.commentsFailed ? 'Reddit did not answer' : `No comments found for ${searchView.query} yet`}
              </p>
              <p className="text-xs" style={{ color: 'var(--text-muted)' }}>
                {searchView.commentsFailed
                  ? 'Check your internet connection, then try again.'
                  : 'Reddit has no search for comments, so the discussions that fit best are read. Fewer words or a community to search in help.'}
              </p>
              {(searchView.commentsMore || searchView.commentsFailed) && (
                <button
                  type="button"
                  disabled={searchView.commentsLoadingMore}
                  onClick={() => void loadMoreSearchComments()}
                  className="px-4 py-2 rounded-lg text-xs font-semibold disabled:opacity-50"
                  style={{ backgroundColor: 'var(--accent)', color: 'var(--accent-fg)' }}
                >
                  {searchView.commentsLoadingMore ? 'Reading...' : 'Read more discussions'}
                </button>
              )}
            </div>
          ) : (
            <>
              <FoundComments comments={shownComments.slice(0, searchView.commentsVisible)} query={searchView.query} />
              {moreComments && (
                <div ref={commentsAutoloadRef} className="py-4 text-center text-xs" style={{ color: 'var(--text-muted)' }}>
                  {searchView.commentsLoadingMore ? 'Reading more discussions...' : ''}
                </div>
              )}
            </>
          )}
        </>
      ) : searchView.activeTab === 'communities' ? (
        /* COMMUNITIES TAB — Full Subreddit Directory with universal filtering, 1-click Open, Search Inside, +Feed, Join, & Quick Scroll */
        <>
          {filteredCommunities.length === 0 ? (
            <div
              className="p-10 rounded-2xl border text-center space-y-3"
              style={{
                backgroundColor: 'var(--bg-surface)',
                borderColor: 'var(--border-subtle)',
              }}
            >
              <p className="font-display text-base font-semibold" style={{ color: 'var(--text-primary)' }}>
                {directoryFilterActive && searchView.subreddits.length > 0
                  ? `No communities match your active filters (${searchView.subreddits.length} loaded)`
                  : `No communities matched "${searchView.query}"`}
              </p>
              <p className="text-xs" style={{ color: 'var(--text-muted)' }}>
                {directoryFilterActive
                  ? 'Clear your filters or load more communities.'
                  : 'Try a shorter keyword or check the Posts tab for matching discussions.'}
              </p>
              <div className="flex items-center justify-center gap-2 pt-1">
                {directoryFilterActive && (
                  <button
                    type="button"
                    onClick={clearAllFilters}
                    className="px-3.5 py-1.5 rounded-lg text-xs font-semibold"
                    style={{ backgroundColor: 'var(--accent)', color: 'var(--accent-fg)' }}
                  >
                    Clear filters
                  </button>
                )}
                {searchView.subredditsAfter && (
                  <button
                    type="button"
                    disabled={searchView.loadingMore}
                    onClick={loadMoreSearchCommunities}
                    className="px-3.5 py-1.5 rounded-lg border text-xs font-medium hover:bg-[var(--bg-hover)] disabled:opacity-50"
                    style={{ borderColor: 'var(--border-subtle)', color: 'var(--text-secondary)' }}
                  >
                    {searchView.loadingMore ? 'Loading...' : 'Load more communities'}
                  </button>
                )}
              </div>
            </div>
          ) : (
            <div
              className="rounded-2xl border divide-y overflow-hidden"
              style={{
                backgroundColor: 'var(--bg-surface)',
                borderColor: 'var(--border-subtle)',
              }}
            >
              {filteredCommunities.map((sub, idx) => {
                const subKey = normalizeSubKey(sub.name);
                const isJoined = account.subscribedSubs.includes(subKey);
                return (
                  <div
                    key={sub.name}
                    data-community-index={idx}
                    className="p-3.5 sm:p-4 flex items-start sm:items-center justify-between gap-3 hover:bg-[var(--bg-hover)] transition-colors"
                  >
                    <AppLink
                      to={subPath(sub.name)}
                      onClick={() => openSubreddit(sub.name, { fromSearch: true })}
                      className="min-w-0 flex-1 text-left space-y-1"
                    >
                      <div className="flex items-center gap-2">
                        <span
                          className="font-display text-sm sm:text-base font-semibold truncate"
                          style={{ color: 'var(--text-primary)' }}
                        >
                          r/{sub.name}
                        </span>
                        <span
                          className="font-mono-tabular text-xs shrink-0"
                          style={{ color: 'var(--text-muted)' }}
                        >
                          {sub.subscribers.toLocaleString()} members
                        </span>
                        {sub.over18 && (
                          <span className="text-[11px] font-mono-tabular font-semibold text-red-400">
                            NSFW
                          </span>
                        )}
                      </div>
                      {sub.publicDescription && (
                        <p
                          className="text-xs line-clamp-2 leading-relaxed"
                          style={{ color: 'var(--text-secondary)' }}
                        >
                          {sub.publicDescription}
                        </p>
                      )}
                    </AppLink>

                    <div className="flex items-center gap-1.5 shrink-0">
                      <button
                        type="button"
                        onClick={() =>
                          executeFullSearch({
                            query: searchView.query,
                            scope: 'subreddit',
                            targetSub: subKey,
                            tab: 'posts',
                          })
                        }
                        title={`Search "${searchView.query}" inside r/${sub.name}`}
                        className="px-2.5 py-1.5 rounded-lg border text-xs font-medium flex items-center gap-1 hover:bg-[var(--bg-elevated)]"
                        style={{
                          borderColor: 'var(--border-subtle)',
                          color: 'var(--text-secondary)',
                        }}
                      >
                        <Search className="w-3.5 h-3.5" />
                        <span className="hidden sm:inline">Search in sub</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => openAddToFeedPicker(sub.name)}
                        title={`Add r/${sub.name} to a feed or multireddit`}
                        className="p-1.5 rounded-lg border hover:bg-[var(--bg-elevated)]"
                        style={{
                          borderColor: 'var(--border-subtle)',
                          color: 'var(--text-secondary)',
                        }}
                      >
                        <FolderPlus className="w-3.5 h-3.5" />
                      </button>
                      <button
                        type="button"
                        onClick={() => toggleSubscribe(sub.name)}
                        className="px-3 py-1.5 rounded-lg text-xs font-semibold flex items-center gap-1"
                        style={{
                          backgroundColor: isJoined ? 'var(--bg-elevated)' : 'var(--accent)',
                          color: isJoined ? 'var(--text-primary)' : 'var(--accent-fg)',
                        }}
                      >
                        <UserPlus className="w-3.5 h-3.5" />
                        <span>{isJoined ? 'Joined' : 'Join'}</span>
                      </button>
                    </div>
                  </div>
                );
              })}
              {searchView.subredditsAfter && (
                <div className="p-3 flex flex-col items-center gap-1">
                  <div ref={communitiesAutoloadRef} className="w-full h-1" aria-hidden="true" />
                  <button
                    type="button"
                    disabled={searchView.loadingMore}
                    onClick={loadMoreSearchCommunities}
                    className="px-4 py-1.5 rounded-lg border text-xs font-medium hover:bg-[var(--bg-hover)] disabled:opacity-50"
                    style={{ borderColor: 'var(--border-subtle)', color: 'var(--text-secondary)' }}
                  >
                    {searchView.loadingMore ? 'Loading more communities...' : 'Load more communities'}
                  </button>
                </div>
              )}
            </div>
          )}
          <QuickScrollScrubber
            itemCount={filteredCommunities.length}
            itemLabel="communities"
            itemSelector="[data-community-index]"
            showTimeJump={false}
            hasMore={Boolean(searchView.subredditsAfter)}
            onLoadMore={loadMoreSearchCommunities}
          />
        </>
      ) : (
        /* USERS TAB — Real Reddit /users/search results + direct handle + post-author fallback + universal filtering & Quick Scroll */
        <>
          <div
            className="rounded-2xl border divide-y overflow-hidden"
            style={{
              backgroundColor: 'var(--bg-surface)',
              borderColor: 'var(--border-subtle)',
            }}
          >
            {discoveredUsers.directHandle && !directoryFilterActive && (
              <AppLink
                to={userPath(discoveredUsers.directHandle!)}
                onClick={() => openUserProfile(discoveredUsers.directHandle!)}
                className="w-full p-4 flex items-center justify-between gap-3 text-left hover:bg-[var(--bg-hover)]"
              >
                <div className="flex items-center gap-2.5 min-w-0">
                  <User className="w-4 h-4 shrink-0" style={{ color: 'var(--accent)' }} />
                  <div className="min-w-0">
                    <div className="text-sm font-semibold truncate" style={{ color: 'var(--text-primary)' }}>
                      View profile u/{discoveredUsers.directHandle}
                    </div>
                    <div className="text-xs" style={{ color: 'var(--text-muted)' }}>
                      Open Reddit user profile directly
                    </div>
                  </div>
                </div>
                <span className="text-xs font-semibold" style={{ color: 'var(--accent)' }}>
                  Open
                </span>
              </AppLink>
            )}

            {filteredUsers.length > 0 ? (
              <>
                {filteredUsers.map((u, idx) => {
                  const isFollowing = followedUsers.some(
                    (f) => f.toLowerCase() === u.name.toLowerCase(),
                  );
                  return (
                    <div
                      key={u.name}
                      data-user-index={idx}
                      className="p-3.5 flex items-center justify-between gap-3 hover:bg-[var(--bg-hover)]"
                    >
                      <AppLink
                        to={userPath(u.name)}
                        onClick={() => openUserProfile(u.name)}
                        className="min-w-0 flex-1 text-left flex items-center gap-2.5"
                      >
                        {u.iconUrl ? (
                          <img
                            src={u.iconUrl}
                            alt=""
                            referrerPolicy="no-referrer"
                            className="w-8 h-8 rounded-full object-cover shrink-0 border"
                            style={{ borderColor: 'var(--border-subtle)' }}
                          />
                        ) : (
                          <div
                            className="w-8 h-8 rounded-full flex items-center justify-center shrink-0 border"
                            style={{
                              borderColor: 'var(--border-subtle)',
                              backgroundColor: 'var(--bg-elevated)',
                            }}
                          >
                            <User className="w-4 h-4" style={{ color: 'var(--text-muted)' }} />
                          </div>
                        )}
                        <div className="min-w-0">
                          <div className="flex items-center gap-1.5">
                            <span className="text-sm font-semibold truncate" style={{ color: 'var(--text-primary)' }}>
                              u/{u.name}
                            </span>
                            {u.over18 && (
                              <span className="text-[10.5px] font-mono-tabular font-semibold text-red-400">
                                NSFW
                              </span>
                            )}
                          </div>
                          <div className="text-xs truncate" style={{ color: 'var(--text-muted)' }}>
                            {u.totalKarma.toLocaleString()} karma
                            {u.description ? ` · ${u.description}` : ''}
                          </div>
                        </div>
                      </AppLink>
                      <button
                        type="button"
                        onClick={() => toggleFollowUser(u.name)}
                        className="px-3 py-1.5 rounded-lg text-xs font-semibold flex items-center gap-1 shrink-0"
                        style={{
                          backgroundColor: isFollowing ? 'var(--bg-elevated)' : 'var(--accent)',
                          color: isFollowing ? 'var(--text-primary)' : 'var(--accent-fg)',
                        }}
                      >
                        {isFollowing ? <UserCheck className="w-3.5 h-3.5" /> : <UserPlus className="w-3.5 h-3.5" />}
                        <span>{isFollowing ? 'Following' : 'Follow'}</span>
                      </button>
                    </div>
                  );
                })}
                {searchView.usersAfter && (
                  <div className="p-3 flex flex-col items-center gap-1">
                    <div ref={usersAutoloadRef} className="w-full h-1" aria-hidden="true" />
                    <button
                      type="button"
                      disabled={searchView.loadingMore}
                      onClick={loadMoreSearchUsers}
                      className="px-4 py-1.5 rounded-lg border text-xs font-medium hover:bg-[var(--bg-hover)] disabled:opacity-50"
                      style={{ borderColor: 'var(--border-subtle)', color: 'var(--text-secondary)' }}
                    >
                      {searchView.loadingMore ? 'Loading more users...' : 'Load more users'}
                    </button>
                  </div>
                )}
              </>
            ) : searchView.users.length > 0 && directoryFilterActive ? (
              <div className="p-10 text-center space-y-2">
                <p className="text-sm font-medium" style={{ color: 'var(--text-primary)' }}>
                  No users match your active filters ({searchView.users.length} loaded)
                </p>
                <div className="flex items-center justify-center gap-2">
                  <button
                    type="button"
                    onClick={clearAllFilters}
                    className="px-3 py-1.5 rounded-lg text-xs font-semibold"
                    style={{ backgroundColor: 'var(--accent)', color: 'var(--accent-fg)' }}
                  >
                    Clear filters
                  </button>
                  {searchView.usersAfter && (
                    <button
                      type="button"
                      onClick={loadMoreSearchUsers}
                      className="px-3 py-1.5 rounded-lg border text-xs font-medium hover:bg-[var(--bg-hover)]"
                      style={{ borderColor: 'var(--border-subtle)', color: 'var(--text-secondary)' }}
                    >
                      Load more users
                    </button>
                  )}
                </div>
              </div>
            ) : discoveredUsers.authors.length === 0 && !discoveredUsers.directHandle ? (
              <div className="p-10 text-center text-xs" style={{ color: 'var(--text-muted)' }}>
                No users found for this search.
              </div>
            ) : (
              discoveredUsers.authors.map((u, idx) => (
                <AppLink
                  key={u.name}
                  data-user-index={idx}
                  to={userPath(u.name)}
                  onClick={() => openUserProfile(u.name)}
                  className="w-full p-3.5 flex items-center justify-between gap-3 text-left hover:bg-[var(--bg-hover)]"
                >
                  <div className="min-w-0">
                    <div className="text-sm font-semibold truncate" style={{ color: 'var(--text-primary)' }}>
                      u/{u.name}
                    </div>
                    <div className="text-xs" style={{ color: 'var(--text-muted)' }}>
                      Posted in r/{u.topSub} · {u.postCount} matching {u.postCount === 1 ? 'post' : 'posts'}
                    </div>
                  </div>
                  <span className="text-xs font-medium" style={{ color: 'var(--text-secondary)' }}>
                    View profile
                  </span>
                </AppLink>
              ))
            )}
          </div>
          <QuickScrollScrubber
            itemCount={filteredUsers.length > 0 ? filteredUsers.length : discoveredUsers.authors.length}
            itemLabel="users"
            itemSelector="[data-user-index]"
            showTimeJump={false}
            hasMore={Boolean(searchView.usersAfter)}
            onLoadMore={loadMoreSearchUsers}
          />
        </>
      )}
    </div>
  );

  if (isSplitDesktop && searchView.activeTab === 'posts') {
    const selectedPost = activeCommentsPost || hydratedPosts[0] || null;
    return (
      <div className="grid grid-cols-1 lg:grid-cols-[440px_1fr] h-[calc(100vh-52px)]">
        <div className="overflow-y-auto border-r" style={{ borderColor: 'var(--border-subtle)' }}>
          {contentColumn}
        </div>
        <div className="hidden lg:block h-full overflow-hidden">
          {selectedPost ? (
            <CommentsDrawer post={selectedPost} onClose={closeComments} embedded />
          ) : (
            <div
              className="h-full flex items-center justify-center text-xs"
              style={{ color: 'var(--text-muted)' }}
            >
              Select a search result to read comments side-by-side.
            </div>
          )}
        </div>
      </div>
    );
  }

  return contentColumn;
}
