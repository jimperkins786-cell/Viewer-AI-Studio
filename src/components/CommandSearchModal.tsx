import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowRight,
  Bookmark,
  Clock,
  Compass,
  FolderPlus,
  Globe,
  Hash,
  Layers,
  MessageSquare,
  Play,
  Search,
  Trash2,
  User,
  UserPlus,
  X,
} from 'lucide-react';
import { apiClient } from '../core/apiClient';
import { formatRelativeAge, normalizeSubKey } from '../core/ranking';
import { parseScopedSearchInput, type SearchHistoryEntry } from '../core/searchHistory';
import { isSearchSaved, type SavedSearchInput } from '../core/savedSearches';
import type { RedditPost, SubredditAbout, TimeWindow, UserSearchResult } from '../core/types';
import { onlyAsTyped, PLACES, withExact } from '../core/searchOptions';
import { ExactWordsToggle } from './ExactWordsToggle';
import { SearchOptionsMenu } from './SearchOptionsMenu';
import { containsLoosely } from '../core/fuzzy';
import { orderCommunities, parseSearch } from '../core/smartSearch';
import { useViewerStore } from '../store/viewerStore';
import { AppLink } from './AppLink';
import { postPath, subPath, userPath } from '../core/appLinks';

type SearchMode = 'reddit' | 'subreddit' | 'feed' | 'communities' | 'users';
type SearchSort = 'relevance' | 'top' | 'new' | 'hot' | 'comments';
type HistoryFilter = 'all' | 'reddit' | 'subreddit' | 'communities';

const HISTORY_PAGE_SIZE = 30;

export function CommandSearchModal() {
  const {
    commandOpen,
    commandSearchPreset,
    setCommandOpen,
    clearCommandSearchPreset,
    warmSearch,
    executeFullSearch,
    updateSettings,
    setSearchPlaces,
    openSubreddit,
    openUserProfile,
    openComments,
    openReel,
    toggleSubscribe,
    openAddToFeedPicker,
    toggleSavedSearch,
    account,
    followedUsers,
    settings,
    searchHistory,
    addSearchHistory,
    removeSearchHistory,
    clearSearchHistory,
    getActiveSubreddits,
    activeSubreddit,
  } = useViewerStore();

  const searchPlaces = useViewerStore((s) => s.searchView.places);
  const [mode, setMode] = useState<SearchMode>('reddit');
  const [query, setQuery] = useState('');
  /** Looking for comments instead of posts, in whatever part of Reddit is chosen. */
  const [inComments, setInComments] = useState(false);
  const [targetSub, setTargetSub] = useState('');
  const [searchSort, setSearchSort] = useState<SearchSort>('relevance');
  const [timeWindow, setTimeWindow] = useState<TimeWindow>('all');
  const [subResults, setSubResults] = useState<SubredditAbout[]>([]);
  const [userResults, setUserResults] = useState<UserSearchResult[]>([]);
  const [postResults, setPostResults] = useState<RedditPost[]>([]);
  const [postAfter, setPostAfter] = useState<string | null>(null);
  const [lastSearchedLabel, setLastSearchedLabel] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);

  // Full search history browsing controls
  const [historyFilter, setHistoryFilter] = useState<HistoryFilter>('all');
  const [historyVisibleLimit, setHistoryVisibleLimit] = useState(HISTORY_PAGE_SIZE);
  const [confirmClearAll, setConfirmClearAll] = useState(false);
  const [historyMenu, setHistoryMenu] = useState<{ entry: SearchHistoryEntry; x: number; y: number } | null>(null);

  const inputRef = useRef<HTMLInputElement>(null);
  const subInputRef = useRef<HTMLInputElement>(null);
  const wasOpenRef = useRef(false);
  const longPressTimerRef = useRef<number | null>(null);
  const longPressFiredRef = useRef(false);

  const runPostSearch = useCallback(
    async (opts?: {
      term?: string;
      modeOverride?: SearchMode;
      subOverride?: string;
      sortOverride?: SearchSort;
      timeOverride?: TimeWindow;
      tabOverride?: 'posts' | 'comments' | 'communities' | 'users';
      append?: boolean;
      afterCursor?: string | null;
    }) => {
      const rawTerm = (opts?.term ?? query).trim();
      if (!rawTerm) return;

      const parsed = parseScopedSearchInput(rawTerm);
      let effectiveMode = opts?.modeOverride ?? mode;
      let effectiveSub = normalizeSubKey(opts?.subOverride ?? targetSub);
      const effectiveQuery = parsed.query;

      if (parsed.scopeSub && !opts?.subOverride) {
        effectiveSub = parsed.scopeSub;
        effectiveMode = 'subreddit';
        setMode('subreddit');
        setTargetSub(parsed.scopeSub);
        setQuery(parsed.query);
      }

      if (effectiveMode === 'subreddit' && !effectiveSub) {
        subInputRef.current?.focus();
        return;
      }

      const sortVal = opts?.sortOverride ?? searchSort;
      const timeVal = opts?.timeOverride ?? timeWindow;
      const targetTab =
        opts?.tabOverride ??
        (effectiveMode === 'communities'
          ? 'communities'
          : effectiveMode === 'users'
            ? 'users'
            : inComments
              ? 'comments'
              : 'posts');
      const scope =
        effectiveMode === 'subreddit'
          ? 'subreddit'
          : effectiveMode === 'feed'
            ? 'feed'
            : 'reddit';

      // Transition into full-page tabbed SearchResultsView (Infinity / Continuum style!)
      await executeFullSearch({
        query: effectiveQuery,
        scope,
        targetSub: scope === 'subreddit' ? effectiveSub : '',
        sort: sortVal,
        timeWindow: timeVal,
        tab: targetTab,
      });
    },
    [query, mode, inComments, targetSub, searchSort, timeWindow, executeFullSearch],
  );

  // The search is on its way before Enter is pressed
  useEffect(() => {
    if (!commandOpen || mode === 'communities' || mode === 'users') return;
    const timer = window.setTimeout(
      () => warmSearch(query, mode === 'subreddit' || mode === 'feed' ? mode : 'reddit', targetSub),
      450,
    );
    return () => window.clearTimeout(timer);
  }, [commandOpen, query, mode, targetSub, warmSearch]);

  const runPostSearchRef = useRef(runPostSearch);
  runPostSearchRef.current = runPostSearch;

  // Initialize modal state ONLY when opening (false -> true) or when an explicit preset arrives
  useEffect(() => {
    if (!commandOpen) {
      wasOpenRef.current = false;
      setHistoryMenu(null);
      return;
    }
    const justOpened = !wasOpenRef.current;
    wasOpenRef.current = true;
    if (!justOpened && !commandSearchPreset) return;

    setConfirmClearAll(false);
    setHistoryMenu(null);
    setHistoryVisibleLimit(HISTORY_PAGE_SIZE);

    if (commandSearchPreset) {
      const nextSub = normalizeSubKey(commandSearchPreset.subreddit || activeSubreddit || '');
      const nextMode: SearchMode =
        commandSearchPreset.mode || (nextSub ? 'subreddit' : 'reddit');
      const nextQuery = commandSearchPreset.initialQuery || '';

      setMode(nextMode);
      setTargetSub(nextSub);
      setQuery(nextQuery);
      setPostResults([]);
      setPostAfter(null);
      setLastSearchedLabel(null);
      clearCommandSearchPreset();

      if (commandSearchPreset.autoRun && nextQuery.trim()) {
        window.setTimeout(() => {
          void runPostSearchRef.current({
            term: nextQuery,
            modeOverride: nextMode,
            subOverride: nextSub,
          });
        }, 20);
      }
    } else if (justOpened) {
      setInComments(false);
      // Smart default: if currently inside a subreddit, pre-fill it and default to searching inside it
      if (activeSubreddit) {
        const cleanActive = normalizeSubKey(activeSubreddit);
        setTargetSub(cleanActive);
        setMode('subreddit');
      } else {
        setMode('reddit');
      }
    }

    window.setTimeout(() => inputRef.current?.focus(), 40);
  }, [commandOpen, commandSearchPreset, activeSubreddit, clearCommandSearchPreset]);

  // Live debounced subreddit & user previews across ALL search modes as the user types!
  useEffect(() => {
    if (!commandOpen) return;
    const clean = query.trim().replace(/^\/?(r|u)\//i, '');
    if (clean.length < 2) {
      setSubResults([]);
      setUserResults([]);
      setLoading(false);
      return;
    }
    let alive = true;
    const timer = window.setTimeout(() => {
      setLoading(mode === 'communities' || mode === 'users');
      const includeNsfw = settings.nsfwMode !== 'hide';
      if (mode === 'users') {
        apiClient
          .searchUsers(clean, includeNsfw, null, 20)
          .then((res) => {
            if (!alive) return;
            setUserResults(res.users || []);
            setSubResults([]);
            setLoading(false);
          })
          .catch(() => {
            if (alive) setLoading(false);
          });
      } else {
        Promise.all([
          apiClient.searchSubreddits(clean, includeNsfw, null, mode === 'communities' ? 25 : 8).catch(() => ({ subreddits: [] })),
          mode === 'reddit'
            ? apiClient.searchUsers(clean, includeNsfw, null, 4).catch(() => ({ users: [] }))
            : Promise.resolve({ users: [] }),
        ]).then(([subRes, userRes]) => {
          if (!alive) return;
          setSubResults(orderCommunities(subRes.subreddits || [], parseSearch(clean), onlyAsTyped({ exact: settings.searchExact, strict: settings.searchStrict })));
          setUserResults(userRes.users || []);
          setLoading(false);
        });
      }
    }, 190);
    return () => {
      alive = false;
      window.clearTimeout(timer);
    };
  }, [commandOpen, mode, query, settings.nsfwMode, settings.searchExact, settings.searchStrict]);

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = query.trim();
    if (!trimmed) return;
    const directSubMatch = trimmed.match(/^\/?r\/([a-zA-Z0-9_]{2,32})$/i);
    if (directSubMatch) {
      const subName = normalizeSubKey(directSubMatch[1]);
      if (subName) {
        addSearchHistory({ query: `r/${subName}`, kind: 'sub', scopeSub: subName });
        openSubreddit(subName);
        setCommandOpen(false);
        return;
      }
    }
    if (mode === 'communities') {
      runPostSearch({ term: trimmed, modeOverride: 'communities', tabOverride: 'communities' });
    } else if (mode === 'users') {
      runPostSearch({ term: trimmed, modeOverride: 'users', tabOverride: 'users' });
    } else {
      runPostSearch();
    }
  };

  const handleRunHistoryEntry = (entry: SearchHistoryEntry) => {
    if (entry.kind === 'sub') {
      const subName = entry.scopeSub || normalizeSubKey(entry.query);
      if (subName) {
        addSearchHistory({ query: `r/${subName}`, kind: 'sub', scopeSub: subName });
        openSubreddit(subName);
      }
      return;
    }

    if (entry.scopeSub) {
      setMode('subreddit');
      setTargetSub(entry.scopeSub);
      setQuery(entry.query);
      runPostSearch({
        term: entry.query,
        modeOverride: 'subreddit',
        subOverride: entry.scopeSub,
      });
    } else {
      setMode('reddit');
      setQuery(entry.query);
      runPostSearch({
        term: entry.query,
        modeOverride: 'reddit',
        subOverride: '',
      });
    }
  };

  // Filter saved search history (supports both live filtering while typing and category pills)
  const filteredHistory = useMemo(() => {
    const qLower = query.trim().toLowerCase();
    return searchHistory.filter((entry) => {
      if (historyFilter === 'reddit' && (entry.kind !== 'posts' || Boolean(entry.scopeSub))) {
        return false;
      }
      if (historyFilter === 'subreddit' && (entry.kind !== 'posts' || !entry.scopeSub)) {
        return false;
      }
      if (historyFilter === 'communities' && entry.kind !== 'sub') {
        return false;
      }
      if (qLower) {
        const hay = `${entry.query} ${entry.scopeSub ? `r/${entry.scopeSub}` : ''}`.toLowerCase();
        return containsLoosely(hay, qLower);
      }
      return true;
    });
  }, [searchHistory, historyFilter, query]);

  if (!commandOpen) return null;

  const cleanSubJump = normalizeSubKey(query);
  const cleanTargetSub = normalizeSubKey(targetSub);
  const isPostSearchMode = mode === 'reddit' || mode === 'subreddit' || mode === 'feed';

  const quickSubSuggestions = Array.from(
    new Set([
      ...(activeSubreddit ? [normalizeSubKey(activeSubreddit)] : []),
      ...getActiveSubreddits().slice(0, 6),
      ...account.subscribedSubs.slice(0, 6),
      'popular',
      'all',
    ]),
  )
    .filter(Boolean)
    .slice(0, 8);

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Search Reddit and subreddits"
      className="fixed inset-0 z-50 bg-black/60 backdrop-blur-[2px] flex items-start justify-center p-2.5 sm:p-6 pt-[max(1rem,var(--safe-top))] sm:pt-[7vh]"
      onClick={() => setCommandOpen(false)}
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-[700px] rounded-2xl border shadow-2xl overflow-hidden flex flex-col max-h-[84dvh]"
        style={{
          backgroundColor: 'var(--bg-surface)',
          borderColor: 'var(--border-strong)',
        }}
      >
        {/* Search Input Header */}
        <form
          onSubmit={handleSubmit}
          className="px-3.5 sm:px-4 py-3 border-b flex items-center gap-2.5"
          style={{ borderColor: 'var(--border-subtle)' }}
        >
          <Search className="w-4 h-4 shrink-0" style={{ color: 'var(--accent)' }} />
          {mode === 'subreddit' && cleanTargetSub && (
            <span
              className="px-2 py-0.5 rounded-md text-xs font-semibold shrink-0 flex items-center gap-1"
              style={{
                backgroundColor: 'var(--accent-soft)',
                color: 'var(--accent)',
              }}
            >
              <span>r/{cleanTargetSub}</span>
              <button
                type="button"
                onClick={() => setMode('reddit')}
                aria-label="Switch to searching all of Reddit"
                title="Switch to All of Reddit"
                className="hover:opacity-75"
              >
                <X className="w-3 h-3" />
              </button>
            </span>
          )}
          <input
            ref={inputRef}
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder={
              isPostSearchMode && inComments
                ? `Search comments${mode === 'subreddit' && cleanTargetSub ? ` in r/${cleanTargetSub}` : ''}...`
                : mode === 'subreddit'
                ? cleanTargetSub
                  ? `Search posts inside r/${cleanTargetSub}...`
                  : 'Enter search query (choose subreddit below)...'
                : mode === 'feed'
                  ? 'Search posts in your current feed...'
                  : mode === 'communities'
                    ? 'Find or jump to r/subreddit...'
                    : 'Search all of Reddit (or type r/sub query)...'
            }
            aria-label="Search input"
            className="flex-1 min-w-0 bg-transparent text-sm focus:outline-none"
            style={{ color: 'var(--text-primary)' }}
          />
          {query && (
            <button
              type="button"
              onClick={() => {
                setQuery('');
                setPostResults([]);
                setPostAfter(null);
                setLastSearchedLabel(null);
              }}
              aria-label="Clear search"
              className="p-1 rounded hover:bg-[var(--bg-hover)]"
              style={{ color: 'var(--text-muted)' }}
            >
              <X className="w-4 h-4" />
            </button>
          )}
          {mode !== 'users' && (
            <ExactWordsToggle
              onChange={(exact) =>
                updateSettings(withExact({ exact: settings.searchExact, strict: settings.searchStrict }, exact))
              }
            />
          )}
          <SearchOptionsMenu
            input={inputRef}
            value={query}
            onValue={setQuery}
            kind={mode === 'communities' || mode === 'users' ? mode : inComments ? 'comments' : 'posts'}
            onKind={(kind) => {
              setInComments(kind === 'comments');
              if (kind === 'communities' || kind === 'users') setMode(kind);
              else if (!isPostSearchMode) setMode('reddit');
            }}
            onMatching={({ exact, strict, places }) => {
              updateSettings({ searchExact: exact, searchStrict: strict });
              setSearchPlaces(places);
            }}
          />
          {isPostSearchMode && (
            <button
              type="submit"
              className="px-3 py-1.5 rounded-lg text-xs font-semibold shrink-0 transition-opacity hover:opacity-90"
              style={{ backgroundColor: 'var(--accent)', color: 'var(--accent-fg)' }}
            >
              Search
            </button>
          )}
          <button
            type="button"
            onClick={() => setCommandOpen(false)}
            aria-label="Close search"
            className="hidden sm:inline-flex px-2 py-1 text-xs rounded border hover:bg-[var(--bg-hover)] shrink-0"
            style={{ borderColor: 'var(--border-subtle)', color: 'var(--text-secondary)' }}
          >
            Esc
          </button>
        </form>

        {/* Scope Mode Bar */}
        <div
          className="px-3.5 sm:px-4 py-2 border-b space-y-2"
          style={{ borderColor: 'var(--border-subtle)' }}
        >
          <div className="flex items-center justify-between gap-2 flex-wrap">
            <div className="flex items-center gap-1 flex-wrap">
              <button
                type="button"
                onClick={() => setMode('reddit')}
                className="px-2.5 py-1.5 text-xs font-semibold rounded-lg flex items-center gap-1.5 transition-colors"
                style={{
                  backgroundColor: mode === 'reddit' ? 'var(--accent-soft)' : 'transparent',
                  color: mode === 'reddit' ? 'var(--accent)' : 'var(--text-secondary)',
                }}
              >
                <Globe className="w-3.5 h-3.5" />
                <span>Search Reddit</span>
              </button>

              <button
                type="button"
                onClick={() => {
                  setMode('subreddit');
                  if (!targetSub && activeSubreddit) {
                    setTargetSub(normalizeSubKey(activeSubreddit));
                  }
                }}
                className="px-2.5 py-1.5 text-xs font-semibold rounded-lg flex items-center gap-1.5 transition-colors"
                style={{
                  backgroundColor: mode === 'subreddit' ? 'var(--accent-soft)' : 'transparent',
                  color: mode === 'subreddit' ? 'var(--accent)' : 'var(--text-secondary)',
                }}
              >
                <Hash className="w-3.5 h-3.5" />
                <span>
                  {cleanTargetSub ? `In r/${cleanTargetSub}` : 'In a Subreddit'}
                </span>
              </button>

              <button
                type="button"
                onClick={() => setMode('feed')}
                className="px-2.5 py-1.5 text-xs font-semibold rounded-lg flex items-center gap-1.5 transition-colors"
                style={{
                  backgroundColor: mode === 'feed' ? 'var(--accent-soft)' : 'transparent',
                  color: mode === 'feed' ? 'var(--accent)' : 'var(--text-secondary)',
                }}
              >
                <Layers className="w-3.5 h-3.5" />
                <span>Current Feed</span>
              </button>

              <button
                type="button"
                onClick={() => setMode('communities')}
                className="px-2.5 py-1.5 text-xs font-semibold rounded-lg flex items-center gap-1.5 transition-colors"
                style={{
                  backgroundColor: mode === 'communities' ? 'var(--accent-soft)' : 'transparent',
                  color: mode === 'communities' ? 'var(--accent)' : 'var(--text-secondary)',
                }}
              >
                <Compass className="w-3.5 h-3.5" />
                <span>Communities</span>
              </button>

              <button
                type="button"
                onClick={() => setMode('users')}
                className="px-2.5 py-1.5 text-xs font-semibold rounded-lg flex items-center gap-1.5 transition-colors"
                style={{
                  backgroundColor: mode === 'users' ? 'var(--accent-soft)' : 'transparent',
                  color: mode === 'users' ? 'var(--accent)' : 'var(--text-secondary)',
                }}
              >
                <User className="w-3.5 h-3.5" />
                <span>Users</span>
              </button>
            </div>

            {isPostSearchMode && (
              <div className="flex items-center gap-1.5 text-xs">
                <select
                  value={searchSort}
                  onChange={(e) => {
                    const nextSort = e.target.value as SearchSort;
                    setSearchSort(nextSort);
                    if (postResults.length > 0 && query.trim()) {
                      runPostSearch({ sortOverride: nextSort });
                    }
                  }}
                  aria-label="Search sort order"
                  className="px-2 py-1 rounded-md border text-xs"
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
                  <option value="comments">Comments</option>
                </select>

                <select
                  value={timeWindow}
                  onChange={(e) => {
                    const nextTime = e.target.value as TimeWindow;
                    setTimeWindow(nextTime);
                    if (postResults.length > 0 && query.trim()) {
                      runPostSearch({ timeOverride: nextTime });
                    }
                  }}
                  aria-label="Search time window"
                  className="px-2 py-1 rounded-md border text-xs"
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

                {(inComments || searchPlaces.length > 0) && (
                  <button
                    type="button"
                    onClick={() => (inComments ? setInComments(false) : setSearchPlaces([]))}
                    title={inComments ? 'Search posts instead' : 'Look anywhere in posts'}
                    data-testid="search-options-chip"
                    className="px-2 py-1 rounded-md flex items-center gap-1 font-medium whitespace-nowrap"
                    style={{ backgroundColor: 'var(--accent-soft)', color: 'var(--accent)' }}
                  >
                    <span>
                      {inComments
                        ? 'In comments'
                        : `In ${PLACES.filter((p) => searchPlaces.includes(p.id)).map((p) => p.label.toLowerCase()).join(', ')}`}
                    </span>
                    <X className="w-3 h-3" />
                  </button>
                )}
              </div>
            )}
          </div>

          {/* Target Subreddit Picker Row when "In a Subreddit" mode is active */}
          {mode === 'subreddit' && (
            <div className="flex items-center gap-2 flex-wrap pt-0.5">
              <div
                className="flex items-center gap-1 px-2.5 py-1 rounded-lg border text-xs"
                style={{
                  backgroundColor: 'var(--bg-elevated)',
                  borderColor: 'var(--border-strong)',
                }}
              >
                <span className="font-mono-tabular" style={{ color: 'var(--text-muted)' }}>
                  r/
                </span>
                <input
                  ref={subInputRef}
                  type="text"
                  value={targetSub}
                  onChange={(e) => setTargetSub(e.target.value.replace(/^\/?r\//i, ''))}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' && query.trim()) {
                      e.preventDefault();
                      runPostSearch();
                    }
                  }}
                  placeholder="subreddit name"
                  aria-label="Target subreddit to search within"
                  className="w-[140px] bg-transparent focus:outline-none text-xs font-medium"
                  style={{ color: 'var(--text-primary)' }}
                />
              </div>

              {/* Quick Subreddit Suggestions */}
              <div className="flex items-center gap-1 flex-wrap">
                {quickSubSuggestions.slice(0, 5).map((sub) => (
                  <button
                    key={sub}
                    type="button"
                    onClick={() => {
                      setTargetSub(sub);
                      if (query.trim()) {
                        runPostSearch({ modeOverride: 'subreddit', subOverride: sub });
                      }
                    }}
                    className="px-2 py-1 rounded-md text-[11px] font-medium transition-colors"
                    style={{
                      backgroundColor:
                        cleanTargetSub === sub ? 'var(--accent)' : 'var(--bg-elevated)',
                      color: cleanTargetSub === sub ? 'var(--accent-fg)' : 'var(--text-secondary)',
                    }}
                  >
                    r/{sub}
                  </button>
                ))}
              </div>
            </div>
          )}
        </div>

        {/* Results & History Body */}
        <div className="flex-1 overflow-y-auto p-3 space-y-3">
          {/* Quick Cross-Mode Action Rows while typing */}
          {query.trim().length >= 2 && mode === 'communities' && (
            <div className="space-y-1.5">
              {cleanSubJump.length >= 2 && !query.trim().includes(' ') && (
                <AppLink
                  to={subPath(cleanSubJump)}
                  onClick={() => {
                    addSearchHistory({
                      query: `r/${cleanSubJump}`,
                      kind: 'sub',
                      scopeSub: cleanSubJump,
                    });
                    openSubreddit(cleanSubJump);
                  }}
                  className="w-full px-3.5 py-2.5 rounded-xl border flex items-center justify-between text-xs font-medium hover:bg-[var(--bg-hover)]"
                  style={{ borderColor: 'var(--border-subtle)', color: 'var(--text-primary)' }}
                >
                  <span>
                    Open <strong style={{ color: 'var(--accent)' }}>r/{cleanSubJump}</strong> directly
                  </span>
                  <ArrowRight className="w-4 h-4" />
                </AppLink>
              )}

              <button
                type="button"
                onClick={() => {
                  setMode('reddit');
                  runPostSearch({ term: query, modeOverride: 'reddit', subOverride: '' });
                }}
                className="w-full px-3.5 py-2 rounded-xl border flex items-center justify-between text-xs hover:bg-[var(--bg-hover)]"
                style={{ borderColor: 'var(--border-subtle)', color: 'var(--text-secondary)' }}
              >
                <span className="flex items-center gap-2 truncate">
                  <Globe className="w-3.5 h-3.5 shrink-0" style={{ color: 'var(--accent)' }} />
                  <span className="truncate">
                    Search posts for <strong style={{ color: 'var(--text-primary)' }}>"{query.trim()}"</strong> across all of Reddit
                  </span>
                </span>
                <ArrowRight className="w-3.5 h-3.5 shrink-0" />
              </button>

              {(cleanTargetSub || activeSubreddit) && (
                <button
                  type="button"
                  onClick={() => {
                    const sub = cleanTargetSub || normalizeSubKey(activeSubreddit || '');
                    setMode('subreddit');
                    setTargetSub(sub);
                    runPostSearch({ term: query, modeOverride: 'subreddit', subOverride: sub });
                  }}
                  className="w-full px-3.5 py-2 rounded-xl border flex items-center justify-between text-xs hover:bg-[var(--bg-hover)]"
                  style={{ borderColor: 'var(--border-subtle)', color: 'var(--text-secondary)' }}
                >
                  <span className="flex items-center gap-2 truncate">
                    <Hash className="w-3.5 h-3.5 shrink-0" style={{ color: 'var(--accent)' }} />
                    <span className="truncate">
                      Search <strong style={{ color: 'var(--text-primary)' }}>"{query.trim()}"</strong> inside{' '}
                      <strong style={{ color: 'var(--accent)' }}>
                        r/{cleanTargetSub || normalizeSubKey(activeSubreddit || '')}
                      </strong>
                    </span>
                  </span>
                  <ArrowRight className="w-3.5 h-3.5 shrink-0" />
                </button>
              )}
            </div>
          )}

          {loading && (
            <div className="py-8 text-center text-xs" style={{ color: 'var(--text-muted)' }}>
              Searching Reddit...
            </div>
          )}

          {/* Live Community & User Previews while typing on ANY tab (click directly without hitting Search!) */}
          {!loading &&
            query.trim().length >= 2 &&
            mode !== 'users' &&
            subResults.length > 0 && (
              <div className="space-y-1" data-testid="command-live-sub-previews">
                {mode !== 'communities' && (
                  <div className="px-2 flex items-center justify-between text-[11px] font-semibold" style={{ color: 'var(--text-muted)' }}>
                    <span>Related communities</span>
                    <button
                      type="button"
                      onClick={() =>
                        runPostSearch({ term: query, modeOverride: 'communities', tabOverride: 'communities' })
                      }
                      className="hover:underline"
                      style={{ color: 'var(--accent)' }}
                    >
                      See all
                    </button>
                  </div>
                )}
                <div className="divide-y divide-[var(--border-subtle)]">
                  {subResults.map((sub) => {
                    const subKey = normalizeSubKey(sub.name);
                    const isJoined = account.subscribedSubs.includes(subKey);
                    return (
                      <div
                        key={sub.name}
                        className="py-2 px-2 flex items-center justify-between gap-3"
                      >
                        <AppLink
                          to={subPath(sub.name)}
                          onClick={() => {
                            addSearchHistory({
                              query: `r/${sub.name}`,
                              kind: 'sub',
                              scopeSub: subKey,
                            });
                            openSubreddit(sub.name);
                          }}
                          className="min-w-0 flex-1 text-left"
                        >
                          <div className="text-sm font-semibold truncate flex items-center gap-1.5" style={{ color: 'var(--text-primary)' }}>
                            <span className="truncate">r/{sub.name}</span>
                            {sub.over18 && <span className="text-[10px] font-semibold text-red-400 shrink-0">NSFW</span>}
                          </div>
                          <div className="text-xs truncate" style={{ color: 'var(--text-muted)' }}>
                            {sub.subscribers.toLocaleString()} members
                            {sub.publicDescription ? ` · ${sub.publicDescription}` : ''}
                          </div>
                        </AppLink>
                        <div className="flex items-center gap-1.5 shrink-0">
                          <button
                            type="button"
                            onClick={() => {
                              setMode('subreddit');
                              setTargetSub(subKey);
                              setQuery('');
                              window.setTimeout(() => inputRef.current?.focus(), 30);
                            }}
                            title={`Search inside r/${sub.name}`}
                            className="px-2 py-1.5 rounded-lg border text-xs flex items-center gap-1 hover:bg-[var(--bg-hover)]"
                            style={{ borderColor: 'var(--border-subtle)', color: 'var(--text-secondary)' }}
                          >
                            <Search className="w-3 h-3" />
                            <span className="hidden sm:inline">Search</span>
                          </button>
                          <button
                            type="button"
                            onClick={() => openAddToFeedPicker(sub.name)}
                            title={`Add r/${sub.name} to a feed or multireddit`}
                            className="px-2 py-1.5 rounded-lg border text-xs flex items-center gap-1 hover:bg-[var(--bg-hover)]"
                            style={{ borderColor: 'var(--border-subtle)', color: 'var(--text-secondary)' }}
                          >
                            <FolderPlus className="w-3.5 h-3.5" />
                          </button>
                          <button
                            type="button"
                            onClick={() => toggleSubscribe(sub.name)}
                            className="px-2.5 py-1.5 rounded-lg text-xs font-medium flex items-center gap-1"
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
                </div>
              </div>
            )}

          {!loading &&
            query.trim().length >= 2 &&
            (mode === 'users' || (mode === 'reddit' && userResults.length > 0)) && (
              <div className="space-y-1" data-testid="command-live-user-previews">
                <div className="px-2 flex items-center justify-between text-[11px] font-semibold" style={{ color: 'var(--text-muted)' }}>
                  <span>Users</span>
                  {mode !== 'users' && (
                    <button
                      type="button"
                      onClick={() =>
                        runPostSearch({ term: query, modeOverride: 'users', tabOverride: 'users' })
                      }
                      className="hover:underline"
                      style={{ color: 'var(--accent)' }}
                    >
                      See all
                    </button>
                  )}
                </div>
                <div className="divide-y divide-[var(--border-subtle)]">
                  {userResults.map((u) => (
                    <AppLink
                      key={u.name}
                      to={userPath(u.name)}
                      onClick={() => {
                        setCommandOpen(false);
                        openUserProfile(u.name);
                      }}
                      className="w-full py-2 px-2 flex items-center justify-between gap-2 text-left hover:bg-[var(--bg-hover)]"
                    >
                      <div className="min-w-0 flex items-center gap-2">
                        <User className="w-3.5 h-3.5 shrink-0" style={{ color: 'var(--accent)' }} />
                        <span className="text-sm font-semibold truncate" style={{ color: 'var(--text-primary)' }}>
                          u/{u.name}
                        </span>
                        {followedUsers.some((f) => f.toLowerCase() === u.name.toLowerCase()) && (
                          <span className="text-[10px] font-semibold" style={{ color: 'var(--accent)' }}>
                            Following
                          </span>
                        )}
                      </div>
                      <span className="font-mono-tabular text-xs shrink-0" style={{ color: 'var(--text-muted)' }}>
                        {u.totalKarma.toLocaleString()} karma
                      </span>
                    </AppLink>
                  ))}
                  {mode === 'users' && userResults.length === 0 && (
                    <div className="py-6 text-center text-xs" style={{ color: 'var(--text-muted)' }}>
                      No matching users found.
                    </div>
                  )}
                </div>
              </div>
            )}

          {/* Post Search Results */}
          {isPostSearchMode && !loading && postResults.length > 0 && (
            <div className="space-y-2">
              <div className="flex items-center justify-between px-1 gap-2">
                <span className="text-xs font-mono-tabular" style={{ color: 'var(--text-muted)' }}>
                  {postResults.length} results
                  {lastSearchedLabel ? ` in ${lastSearchedLabel}` : ''}
                </span>
                <button
                  type="button"
                  onClick={() => {
                    setCommandOpen(false);
                    openReel(postResults, 0, `Search: ${query}`);
                  }}
                  className="px-2.5 py-1 rounded-md text-xs font-semibold flex items-center gap-1"
                  style={{ backgroundColor: 'var(--accent)', color: 'var(--accent-fg)' }}
                >
                  <Play className="w-3 h-3 fill-current" />
                  <span>Open in Reel</span>
                </button>
              </div>

              {postResults.map((p, idx) => (
                <div
                  key={p.fullName}
                  className="w-full p-2.5 rounded-xl border flex items-center gap-3 hover:bg-[var(--bg-hover)] transition-colors"
                  style={{ borderColor: 'var(--border-subtle)' }}
                >
                  {(p.thumbnailUrl || p.imageUrl) && (
                    <button
                      type="button"
                      onClick={() => {
                        setCommandOpen(false);
                        openReel(postResults, idx, `Search: ${query}`);
                      }}
                      aria-label={`View media for ${p.title}`}
                      className="relative w-12 h-12 rounded-lg overflow-hidden shrink-0 border"
                      style={{
                        backgroundColor: 'var(--bg-stage)',
                        borderColor: 'var(--border-subtle)',
                      }}
                    >
                      <img
                        src={p.thumbnailUrl || p.imageUrl}
                        alt={p.title}
                        referrerPolicy="no-referrer"
                        className="w-full h-full object-cover"
                      />
                    </button>
                  )}
                  <AppLink
                    to={postPath(p)}
                    onClick={() => {
                      setCommandOpen(false);
                      openComments(p);
                    }}
                    className="min-w-0 flex-1 text-left"
                  >
                    <div className="text-[11.5px] flex items-center gap-1.5 flex-wrap" style={{ color: 'var(--text-muted)' }}>
                      <span className="font-semibold" style={{ color: 'var(--text-secondary)' }}>
                        r/{p.subreddit}
                      </span>
                      <span>· {p.score.toLocaleString()} pts</span>
                      <span className="inline-flex items-center gap-0.5">
                        · <MessageSquare className="w-3 h-3" /> {p.numComments}
                      </span>
                      <span>· {formatRelativeAge(p.createdUtc)}</span>
                    </div>
                    <div className="text-sm font-medium line-clamp-2 mt-0.5" style={{ color: 'var(--text-primary)' }}>
                      {p.title}
                    </div>
                  </AppLink>
                </div>
              ))}

              {postAfter && (
                <div className="pt-1 flex justify-center">
                  <button
                    type="button"
                    disabled={loadingMore}
                    onClick={() => runPostSearch({ append: true, afterCursor: postAfter })}
                    className="px-4 py-2 rounded-lg border text-xs font-semibold hover:bg-[var(--bg-hover)] disabled:opacity-50"
                    style={{
                      borderColor: 'var(--border-strong)',
                      color: 'var(--text-primary)',
                    }}
                  >
                    {loadingMore ? 'Loading more results...' : 'Load more results'}
                  </button>
                </div>
              )}
            </div>
          )}

          {isPostSearchMode && !loading && lastSearchedLabel && postResults.length === 0 && (
            <div className="py-8 text-center space-y-2">
              <p className="text-sm font-medium" style={{ color: 'var(--text-primary)' }}>
                No posts found in {lastSearchedLabel}
              </p>
              {mode === 'subreddit' && (
                <button
                  type="button"
                  onClick={() => {
                    setMode('reddit');
                    runPostSearch({ term: query, modeOverride: 'reddit', subOverride: '' });
                  }}
                  className="px-3 py-1.5 rounded-lg text-xs font-semibold"
                  style={{ backgroundColor: 'var(--accent)', color: 'var(--accent-fg)' }}
                >
                  Try searching all of Reddit instead
                </button>
              )}
            </div>
          )}

          {/* Quick-Jump Communities when empty on Communities tab */}
          {!query && mode === 'communities' && (
            <div className="pt-1 space-y-2">
              <div className="px-2 text-xs font-medium" style={{ color: 'var(--text-muted)' }}>
                Quick jump
              </div>
              <div className="grid grid-cols-2 sm:grid-cols-3 gap-1.5">
                {quickSubSuggestions.map((sub) => (
                  <AppLink
                    key={sub}
                    to={subPath(sub)}
                    onClick={() => {
                      addSearchHistory({ query: `r/${sub}`, kind: 'sub', scopeSub: sub });
                      openSubreddit(sub);
                    }}
                    className="px-3 py-2 rounded-lg border text-xs font-medium text-left truncate hover:bg-[var(--bg-hover)] transition-colors"
                    style={{
                      borderColor: 'var(--border-subtle)',
                      color: 'var(--text-primary)',
                    }}
                  >
                    r/{sub}
                  </AppLink>
                ))}
              </div>
            </div>
          )}

          {/* Full Recent Search History (High-Capacity, Searchable, Filterable, Expandable!) */}
          {searchHistory.length > 0 && postResults.length === 0 && !loading && (
            <div className="pt-1 space-y-2">
              <div className="flex items-center justify-between gap-2 px-1 flex-wrap">
                <div className="flex items-center gap-2">
                  <span className="text-xs font-semibold" style={{ color: 'var(--text-secondary)' }}>
                    {query.trim() ? 'Matching history' : 'Recent searches'}
                  </span>
                  <span
                    className="font-mono-tabular text-[11px]"
                    style={{ color: 'var(--text-muted)' }}
                  >
                    {filteredHistory.length.toLocaleString()}
                    {filteredHistory.length !== searchHistory.length
                      ? ` / ${searchHistory.length.toLocaleString()}`
                      : ' saved'}
                  </span>
                </div>

                <div className="flex items-center gap-1.5">
                  {(['all', 'reddit', 'subreddit', 'communities'] as HistoryFilter[]).map((hf) => (
                    <button
                      key={hf}
                      type="button"
                      onClick={() => {
                        setHistoryFilter(hf);
                        setHistoryVisibleLimit(HISTORY_PAGE_SIZE);
                      }}
                      className="px-2 py-0.5 rounded text-[11px] font-medium capitalize"
                      style={{
                        backgroundColor:
                          historyFilter === hf ? 'var(--accent-soft)' : 'transparent',
                        color: historyFilter === hf ? 'var(--accent)' : 'var(--text-muted)',
                      }}
                    >
                      {hf === 'subreddit' ? 'In Sub' : hf}
                    </button>
                  ))}

                  {!confirmClearAll ? (
                    <button
                      type="button"
                      onClick={() => setConfirmClearAll(true)}
                      className="text-[11px] hover:underline ml-1"
                      style={{ color: 'var(--text-muted)' }}
                    >
                      Clear
                    </button>
                  ) : (
                    <button
                      type="button"
                      onClick={() => {
                        clearSearchHistory();
                        setConfirmClearAll(false);
                      }}
                      className="text-[11px] font-semibold text-red-400 hover:underline ml-1"
                    >
                      Confirm wipe ({searchHistory.length})
                    </button>
                  )}
                </div>
              </div>

              {filteredHistory.length === 0 ? (
                <div className="px-2 py-3 text-xs" style={{ color: 'var(--text-muted)' }}>
                  No saved searches match this filter.
                </div>
              ) : (
                <>
                  <div className="space-y-0.5">
                    {filteredHistory.slice(0, historyVisibleLimit).map((entry) => {
                      const savedCandidate: SavedSearchInput =
                        entry.kind === 'sub'
                          ? {
                              query: entry.query.replace(/^\/?r\//i, ''),
                              scope: 'reddit',
                              tab: 'communities',
                            }
                          : entry.scopeSub
                            ? {
                                query: entry.query,
                                scope: 'subreddit',
                                targetSub: entry.scopeSub,
                                tab: 'posts',
                              }
                            : {
                                query: entry.query,
                                scope: 'reddit',
                                tab: 'posts',
                              };
                      const alreadySaved = isSearchSaved(settings.savedSearches, savedCandidate);
                      const cancelPress = () => {
                        if (longPressTimerRef.current !== null) {
                          window.clearTimeout(longPressTimerRef.current);
                          longPressTimerRef.current = null;
                        }
                      };
                      return (
                        <div
                          key={entry.id}
                          onContextMenu={(e) => {
                            e.preventDefault();
                            setHistoryMenu({
                              entry,
                              x: Math.min(e.clientX, window.innerWidth - 200),
                              y: Math.min(e.clientY, window.innerHeight - 150),
                            });
                          }}
                          onPointerDown={(e) => {
                            if (e.pointerType === 'mouse' && e.button !== 0) return;
                            longPressFiredRef.current = false;
                            cancelPress();
                            const cx = e.clientX;
                            const cy = e.clientY;
                            longPressTimerRef.current = window.setTimeout(() => {
                              longPressFiredRef.current = true;
                              setHistoryMenu({
                                entry,
                                x: Math.max(12, Math.min(cx, window.innerWidth - 200)),
                                y: Math.max(12, Math.min(cy, window.innerHeight - 150)),
                              });
                            }, 480);
                          }}
                          onPointerUp={cancelPress}
                          onPointerCancel={cancelPress}
                          onPointerMove={cancelPress}
                          className="flex items-center justify-between px-2.5 py-1.5 rounded-lg hover:bg-[var(--bg-hover)] gap-2 select-none"
                        >
                          <button
                            type="button"
                            onClick={() => {
                              if (longPressFiredRef.current) {
                                longPressFiredRef.current = false;
                                return;
                              }
                              handleRunHistoryEntry(entry);
                            }}
                            className="flex items-center gap-2 text-xs flex-1 min-w-0 text-left"
                            style={{ color: 'var(--text-primary)' }}
                            title="Click to run · Right-click or hold to save search"
                          >
                            <Clock
                              className="w-3.5 h-3.5 shrink-0"
                              style={{ color: 'var(--text-muted)' }}
                            />
                            <span className="truncate font-medium">{entry.query}</span>
                            {alreadySaved && (
                              <Bookmark
                                className="w-3 h-3 shrink-0 fill-current"
                                style={{ color: 'var(--accent)' }}
                                aria-label="Saved search"
                              />
                            )}
                            <span
                              className="text-[10.5px] font-mono-tabular shrink-0"
                              style={{
                                color:
                                  entry.kind === 'posts' && entry.scopeSub
                                    ? 'var(--accent)'
                                    : 'var(--text-muted)',
                              }}
                            >
                              {entry.kind === 'sub'
                                ? '· community'
                                : entry.scopeSub
                                  ? `· in r/${entry.scopeSub}`
                                  : '· all Reddit'}
                            </span>
                          </button>
                          <button
                            type="button"
                            onClick={() => toggleSavedSearch(savedCandidate)}
                            aria-label={alreadySaved ? `Unsave search ${entry.query}` : `Save search ${entry.query}`}
                            title={alreadySaved ? 'Remove from saved searches' : 'Save search'}
                            className="p-1 rounded hover:bg-[var(--bg-hover)] shrink-0"
                            style={{ color: alreadySaved ? 'var(--accent)' : 'var(--text-muted)' }}
                          >
                            <Bookmark className={`w-3.5 h-3.5 ${alreadySaved ? 'fill-current' : ''}`} />
                          </button>
                          <button
                            type="button"
                            onClick={() => removeSearchHistory(entry.id)}
                            aria-label={`Remove ${entry.query} from history`}
                            className="p-1 rounded hover:bg-[var(--bg-hover)] shrink-0"
                            style={{ color: 'var(--text-muted)' }}
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      );
                    })}
                  </div>

                  {filteredHistory.length > historyVisibleLimit && (
                    <div className="pt-1 flex items-center justify-center gap-2">
                      <button
                        type="button"
                        onClick={() => setHistoryVisibleLimit((n) => n + 50)}
                        className="px-3 py-1.5 rounded-lg border text-xs font-medium hover:bg-[var(--bg-hover)]"
                        style={{
                          borderColor: 'var(--border-subtle)',
                          color: 'var(--text-secondary)',
                        }}
                      >
                        Show 50 more ({filteredHistory.length - historyVisibleLimit} left)
                      </button>
                      <button
                        type="button"
                        onClick={() => setHistoryVisibleLimit(filteredHistory.length)}
                        className="px-3 py-1.5 rounded-lg text-xs font-medium hover:underline"
                        style={{ color: 'var(--accent)' }}
                      >
                        Show all
                      </button>
                    </div>
                  )}
                </>
              )}
            </div>
          )}
        </div>

        {/* Context / Long-press Menu for Recent Search Items */}
        {historyMenu && (() => {
          const entry = historyMenu.entry;
          const savedCandidate: SavedSearchInput =
            entry.kind === 'sub'
              ? { query: entry.query.replace(/^\/?r\//i, ''), scope: 'reddit', tab: 'communities' }
              : entry.scopeSub
                ? { query: entry.query, scope: 'subreddit', targetSub: entry.scopeSub, tab: 'posts' }
                : { query: entry.query, scope: 'reddit', tab: 'posts' };
          const alreadySaved = isSearchSaved(settings.savedSearches, savedCandidate);
          return (
            <div
              className="fixed inset-0 z-[70]"
              onClick={() => setHistoryMenu(null)}
              onContextMenu={(e) => {
                e.preventDefault();
                setHistoryMenu(null);
              }}
            >
              <div
                role="menu"
                data-testid="history-context-menu"
                onClick={(e) => e.stopPropagation()}
                className="fixed w-48 rounded-xl border shadow-2xl py-1 text-xs"
                style={{
                  left: historyMenu.x,
                  top: historyMenu.y,
                  backgroundColor: 'var(--bg-elevated)',
                  borderColor: 'var(--border-strong)',
                  color: 'var(--text-primary)',
                }}
              >
                <button
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    toggleSavedSearch(savedCandidate);
                    setHistoryMenu(null);
                  }}
                  className="w-full px-3 py-2 flex items-center gap-2 hover:bg-[var(--bg-hover)] text-left"
                >
                  <Bookmark
                    className={`w-3.5 h-3.5 ${alreadySaved ? 'fill-current' : ''}`}
                    style={{ color: alreadySaved ? 'var(--accent)' : 'var(--text-secondary)' }}
                  />
                  <span>{alreadySaved ? 'Remove saved search' : 'Save search'}</span>
                </button>
                <button
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    setHistoryMenu(null);
                    handleRunHistoryEntry(entry);
                  }}
                  className="w-full px-3 py-2 flex items-center gap-2 hover:bg-[var(--bg-hover)] text-left"
                >
                  <Search className="w-3.5 h-3.5" style={{ color: 'var(--text-secondary)' }} />
                  <span>Run search</span>
                </button>
                <button
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    removeSearchHistory(entry.id);
                    setHistoryMenu(null);
                  }}
                  className="w-full px-3 py-2 flex items-center gap-2 hover:bg-[var(--bg-hover)] text-left text-red-400"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                  <span>Remove from history</span>
                </button>
              </div>
            </div>
          );
        })()}
      </div>
    </div>
  );
}
