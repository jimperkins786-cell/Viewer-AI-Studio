import React, { useEffect, useRef, useState } from 'react';
import {
  ArrowLeft,
  ArrowUpDown,
  BookOpen,
  Check,
  ChevronsUpDown,
  Columns2,
  Eye,
  EyeOff,
  Filter,
  Flame,
  Layers,
  LayoutList,
  Grid2x2,
  Menu,
  Minus,
  Palette,
  PanelLeft,
  PanelRight,
  Play,
  Plus,
  RefreshCw,
  RotateCcw,
  Rows3,
  Scaling,
  Scale,
  Search,
  Shield,
  ShieldOff,
  Shuffle,
  SlidersHorizontal,
  Smartphone,
  Sparkles,
  Trophy,
  UserCheck,
  UserPlus,
} from 'lucide-react';
import { isNativeCapacitor } from '../core/apiClient';
import { AppLink } from './AppLink';
import { sectionPath } from '../core/appLinks';
import { resolveGroupOrComboName } from '../core/feedGroups';
import { formatNavEntryLabel } from '../core/navHistory';
import { normalizeSubKey } from '../core/ranking';
import { usePostFilter } from '../hooks/usePostFilter';
import { UndoRedoButtons } from './UndoRedoButtons';
import {
  DEFAULT_UI_SCALE,
  MAX_UI_SCALE,
  MIN_UI_SCALE,
  formatUiScalePercent,
  stepUiScale,
} from '../core/uiScale';
import { newFromCreators, useViewerStore } from '../store/viewerStore';
import {
  ALL_MEDIA_TYPES,
  MEDIA_TYPE_LABELS,
  isVisualMediaPreset,
} from '../core/postFilter';
import {
  ALGORITHM_META,
  EXPERIENCE_PRESETS,
  SORT_META,
  type LayoutMode,
  type NsfwMode,
  type RankingAlgorithm,
  type SortMode,
  type TimeWindow,
} from '../core/types';

const TIME_LABELS: Record<TimeWindow, string> = {
  hour: 'Hour',
  day: 'Today',
  week: 'Week',
  month: 'Month',
  year: 'Year',
  all: 'All Time',
};

const SORT_ORDER: SortMode[] = ['best', 'top', 'hot', 'new', 'rising', 'controversial'];
const ALGO_ORDER: RankingAlgorithm[] = [
  'median',
  'round-robin',
  'random',
  'zscore',
  'velocity',
  'comments',
  'raw',
];

export function TopBar() {
  const {
    section,
    setSection,
    leftRailOpen,
    setLeftRailOpen,
    balancesDrawerOpen,
    setBalancesDrawerOpen,
    rightMenuOpen,
    setRightMenuOpen,
    chromeHidden,
    setCommandOpen,
    quickScrollOpen,
    setQuickScrollOpen,
    setMobileSheetOpen,
    feeds,
    feedGroups,
    activeFeedId,
    activeSubreddit,
    activeUserPage,
    navStack,
    navigateBack,
    undoLabel,
    redoLabel,
    searchView,
    suggest,
    sortMode,
    setSortMode,
    timeWindow,
    setTimeWindow,
    algorithm,
    setAlgorithm,
    resetAlgorithmOrder,
    applyTopAllTimeStandard,
    mediaTypes,
    toggleMediaType,
    setMediaPreset,
    filterBarOpen,
    setFilterBarOpen,
    reverseOrder,
    toggleReverseOrder,
    readPostIds,
    sweepReadPostsInPlace,
    incognitoMode,
    setIncognitoMode,
    togglePanic,
    settings,
    updateSettings,
    applyExperiencePreset,
    loadingFeed,
    loadingLibrary,
    refreshActiveSection,
    account,
    toggleSubscribe,
    toggleFollowUser,
    openReel,
    openWall,
    creatorNews,
    creatorVisits,
    followedUsers,
    openRandomSubreddit,
    getRankedFeedPosts,
    lazyActive,
    toggleLazyMode,
  } = useViewerStore();

  const activeSubClean = section === 'feed' && activeSubreddit ? normalizeSubKey(activeSubreddit) : null;
  const isSubJoined = Boolean(activeSubClean && account.subscribedSubs.includes(activeSubClean));
  const isUserFollowed = Boolean(
    section === 'user' &&
      activeUserPage &&
      followedUsers.some((u) => u.toLowerCase() === activeUserPage.toLowerCase()),
  );
  const supportsFiltering =
    section === 'feed' ||
    section === 'search' ||
    section === 'user' ||
    section === 'library' ||
    section === 'history' ||
    section === 'creators' ||
    section === 'foryou';
  const isRefreshing =
    (section === 'feed' && loadingFeed) ||
    (section === 'search' && searchView.loading) ||
    (section === 'library' && loadingLibrary);

  const readInCurrentFeedCount =
    section === 'feed'
      ? getRankedFeedPosts().filter((p) => readPostIds.has(p.id)).length
      : 0;

  const [sortPopoverOpen, setSortPopoverOpen] = useState(false);
  const [themePopoverOpen, setThemePopoverOpen] = useState(false);
  const [randomPopoverOpen, setRandomPopoverOpen] = useState(false);
  const sortPopoverRef = useRef<HTMLDivElement>(null);
  const themePopoverRef = useRef<HTMLDivElement>(null);
  const randomPopoverRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const onDocClick = (e: MouseEvent) => {
      if (sortPopoverRef.current && !sortPopoverRef.current.contains(e.target as Node)) {
        setSortPopoverOpen(false);
      }
      if (themePopoverRef.current && !themePopoverRef.current.contains(e.target as Node)) {
        setThemePopoverOpen(false);
      }
      if (randomPopoverRef.current && !randomPopoverRef.current.contains(e.target as Node)) {
        setRandomPopoverOpen(false);
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setSortPopoverOpen(false);
        setThemePopoverOpen(false);
        setRandomPopoverOpen(false);
      }
    };
    document.addEventListener('mousedown', onDocClick);
    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('mousedown', onDocClick);
      document.removeEventListener('keydown', onKeyDown);
    };
  }, []);

  const currentFeedTitle = (() => {
    if (section === 'search') {
      return searchView.query
        ? `Search: ${searchView.query}`
        : 'Search';
    }
    if (section === 'user' && activeUserPage) return `u/${activeUserPage}`;
    if (section === 'library') return 'Library';
    if (section === 'history') return 'History';
    if (section === 'inbox') return 'Inbox';
    if (section === 'creators') return 'Creators';
    if (section === 'foryou') {
      if (suggest.activeMixName) return suggest.activeMixName;
      if (suggest.seeds.length > 1) return `More like these (${suggest.seeds.length})`;
      return suggest.seed ? 'More like this' : 'For You';
    }
    if (section === 'stats') return 'Activity & Wrapped';
    if (section === 'account') return 'Account & Sync';
    if (section === 'settings') return 'Settings';
    if (activeSubreddit) return `r/${activeSubreddit}`;
    if (activeFeedId === 'reddit-home') return 'Reddit Home';
    if (activeFeedId === 'global-popular') return 'r/popular';
    if (activeFeedId === 'global-all') return 'r/all';
    return resolveGroupOrComboName(activeFeedId, feeds, feedGroups) || feeds.find((f) => f.id === activeFeedId)?.name || 'Feed';
  })();

  const { active: filterActive, activeCount: activeFilterCount } = usePostFilter();
  const previousNav = navStack[navStack.length - 1] || null;

  const cycleNsfwMode = () => {
    const order: NsfwMode[] = ['show', 'blur', 'hide'];
    const idx = order.indexOf(settings.nsfwMode);
    const next = order[(idx + 1) % order.length];
    updateSettings({ nsfwMode: next });
  };

  const layoutOptions: Array<{ id: LayoutMode; label: string; icon: React.ReactNode }> = [
    { id: 'card', label: 'Stream cards', icon: <Rows3 className="w-3.5 h-3.5" /> },
    { id: 'autofit', label: 'Auto-fit to screen', icon: <Scaling className="w-3.5 h-3.5" /> },
    { id: 'gallery', label: 'Visual wall', icon: <Grid2x2 className="w-3.5 h-3.5" /> },
    { id: 'broadsheet', label: 'Broadsheet magazine', icon: <BookOpen className="w-3.5 h-3.5" /> },
    { id: 'showcase', label: 'Cinematic showcase', icon: <Sparkles className="w-3.5 h-3.5" /> },
    { id: 'compact', label: 'Classic compact', icon: <LayoutList className="w-3.5 h-3.5" /> },
    { id: 'split', label: 'Split reader', icon: <Columns2 className="w-3.5 h-3.5" /> },
  ];

  const supportsBalancing =
    sortMode === 'best' ||
    sortMode === 'top' ||
    sortMode === 'hot' ||
    sortMode === 'controversial';

  const activeMultiFeed =
    !activeSubreddit
      ? feeds.find((f) => f.id === activeFeedId && (f.kind === 'multi' || f.kind === 'custom')) ||
        (resolveGroupOrComboName(activeFeedId, feeds, feedGroups)
          ? { id: activeFeedId, name: resolveGroupOrComboName(activeFeedId, feeds, feedGroups)!, subreddits: [] as string[], kind: 'custom' as const }
          : null)
      : null;

  const activePreset = EXPERIENCE_PRESETS.find(
    (p) =>
      p.settings.theme === settings.theme && p.settings.layoutMode === settings.layoutMode,
  );

  const hasNews = newFromCreators({ creatorNews, creatorVisits, followedUsers, settings }).total > 0;

  const handleOpenReel = () => {
    const posts = getRankedFeedPosts().filter((p) =>
      ['image', 'gallery', 'video', 'gif', 'embed'].includes(p.mediaKind),
    );
    if (posts.length === 0) return;

    let startIdx = 0;
    const scrollEl = document.getElementById('viewer-main-scroll');
    if (scrollEl) {
      const cRect = scrollEl.getBoundingClientRect();
      const articles = Array.from(scrollEl.querySelectorAll<HTMLElement>('[data-post-id]'));
      let bestId: string | null = null;
      let bestOverlap = 0;
      for (const art of articles) {
        const pid = art.getAttribute('data-post-id');
        if (!pid) continue;
        const rect = art.getBoundingClientRect();
        const overlap = Math.max(0, Math.min(rect.bottom, cRect.bottom) - Math.max(rect.top, cRect.top));
        if (overlap > bestOverlap) {
          bestOverlap = overlap;
          bestId = pid;
        }
      }
      if (bestId) {
        const found = posts.findIndex((p) => p.id === bestId);
        if (found >= 0) startIdx = found;
      }
    }

    openReel(posts, startIdx, currentFeedTitle);
  };

  return (
    <header
      data-testid="top-bar"
      data-chrome-hidden={chromeHidden ? 'true' : 'false'}
      aria-hidden={chromeHidden || undefined}
      className={`sticky top-0 z-30 border-b backdrop-blur-md transition-all duration-200 ease-out ${
        chromeHidden ? 'pointer-events-none border-b-0' : 'pt-safe'
      }`}
      style={{
        backgroundColor: 'color-mix(in srgb, var(--bg-canvas) 92%, transparent)',
        borderColor: 'var(--border-subtle)',
        maxHeight: chromeHidden ? '0px' : '140px',
        opacity: chromeHidden ? 0 : 1,
        transform: chromeHidden ? 'translateY(-100%)' : 'translateY(0)',
        overflow: chromeHidden ? 'hidden' : 'visible',
      }}
    >
      {/* Buttons that are also in the right menu only show here when the bar is wide enough */}
      <div className="@container h-[46px] md:h-[52px]">
      <div className="h-full px-2 md:px-5 flex items-center justify-between gap-2 md:gap-3">
      {/* Zone 1: Left Navigation & Active Feed Title */}
      <div className="flex items-center gap-1.5 md:gap-2 min-w-0">
        {/* Desktop Rail Toggle */}
        <button
          type="button"
          onClick={() => setLeftRailOpen(!leftRailOpen)}
          aria-label={leftRailOpen ? 'Collapse sidebar' : 'Expand sidebar'}
          title="Toggle navigation rail ([)"
          className="hidden md:flex min-h-[36px] min-w-[36px] items-center justify-center rounded-[var(--radius-control)] hover:bg-[var(--bg-hover)] transition-colors shrink-0"
          style={{ color: 'var(--text-secondary)' }}
        >
          <PanelLeft className="w-4 h-4" />
        </button>

        {/* Mobile Feeds Drawer Trigger (compact touch target) */}
        <button
          type="button"
          onClick={() => setMobileSheetOpen('feeds')}
          aria-label={hasNews ? 'Open feeds menu, new posts from creators' : 'Open feeds menu'}
          className="relative flex md:hidden min-h-[34px] min-w-[34px] items-center justify-center rounded-[var(--radius-control)] hover:bg-[var(--bg-hover)] shrink-0"
          style={{ color: 'var(--text-primary)' }}
        >
          <Menu className="w-4 h-4" />
          {hasNews && (
            <span
              data-testid="menu-news-dot"
              className="absolute top-1 right-1 w-2 h-2 rounded-full"
              style={{ backgroundColor: 'var(--accent)' }}
            />
          )}
        </button>

        {/* Chained Back Navigation Button (when stepping through stacked subreddits or full-screen user feeds) */}
        {previousNav && (
          <button
            type="button"
            onClick={() => navigateBack()}
            aria-label={`Back to ${formatNavEntryLabel(previousNav)}`}
            title={`Back to ${formatNavEntryLabel(previousNav)}${navStack.length > 1 ? ` (${navStack.length} in history)` : ''}`}
            data-testid="topbar-back-btn"
            className={`${undoLabel ? 'max-md:hidden' : ''} min-h-[34px] min-w-[34px] md:min-h-[36px] px-2 flex items-center justify-center gap-1 rounded-[var(--radius-control)] border text-xs font-medium hover:bg-[var(--bg-hover)] shrink-0`}
            style={{
              backgroundColor: 'var(--bg-surface)',
              borderColor: 'var(--border-subtle)',
              color: 'var(--text-primary)',
            }}
          >
            <ArrowLeft className="w-3.5 h-3.5" />
            <span className="hidden lg:inline max-w-[110px] truncate">
              {formatNavEntryLabel(previousNav)}
            </span>
          </button>
        )}

        <UndoRedoButtons className={undoLabel || redoLabel ? '' : 'max-md:hidden'} />

        <div className="min-w-0 flex items-center gap-2 @min-[720px]:shrink-0">
          <h1
            className={`${
              settings.layoutMode === 'broadsheet' ? 'font-editorial' : 'font-display'
            } text-[14.5px] md:text-[15.5px] font-semibold truncate max-w-[140px] sm:max-w-[175px] @min-[1290px]:max-w-[210px]`}
            style={{ color: 'var(--text-primary)' }}
          >
            {currentFeedTitle}
          </h1>
          {activeSubClean && (
            <button
              type="button"
              onClick={() => toggleSubscribe(activeSubClean)}
              data-testid="topbar-subscribe-btn"
              aria-pressed={isSubJoined}
              title={isSubJoined ? `Unsubscribe from r/${activeSubClean}` : `Subscribe to r/${activeSubClean}`}
              className="min-h-[28px] px-2 py-0.5 rounded-[var(--radius-control)] text-[11px] font-semibold flex items-center gap-1 shrink-0 transition-colors"
              style={{
                backgroundColor: isSubJoined ? 'var(--bg-elevated)' : 'var(--accent)',
                color: isSubJoined ? 'var(--text-primary)' : 'var(--accent-fg)',
                border: isSubJoined ? '1px solid var(--border-subtle)' : 'none',
              }}
            >
              {isSubJoined ? <UserCheck className="w-3 h-3" /> : <UserPlus className="w-3 h-3" />}
              <span>{isSubJoined ? 'Joined' : 'Join'}</span>
            </button>
          )}
          {section === 'user' && activeUserPage && (
            <button
              type="button"
              onClick={() => toggleFollowUser(activeUserPage)}
              data-testid="topbar-follow-btn"
              aria-pressed={isUserFollowed}
              title={isUserFollowed ? `Unfollow u/${activeUserPage}` : `Follow u/${activeUserPage}`}
              className="min-h-[28px] px-2 py-0.5 rounded-[var(--radius-control)] text-[11px] font-semibold flex items-center gap-1 shrink-0 transition-colors"
              style={{
                backgroundColor: isUserFollowed ? 'var(--bg-elevated)' : 'var(--accent)',
                color: isUserFollowed ? 'var(--text-primary)' : 'var(--accent-fg)',
                border: isUserFollowed ? '1px solid var(--border-subtle)' : 'none',
              }}
            >
              {isUserFollowed ? <UserCheck className="w-3 h-3" /> : <UserPlus className="w-3 h-3" />}
              <span>{isUserFollowed ? 'Following' : 'Follow'}</span>
            </button>
          )}
          {section === 'feed' && (
            <span
              className="hidden @min-[1640px]:inline text-xs font-mono-tabular whitespace-nowrap shrink-0"
              style={{ color: 'var(--text-muted)' }}
            >
              {SORT_META[sortMode].label}
              {SORT_META[sortMode].needsTimeWindow && ` · ${TIME_LABELS[timeWindow]}`}
              {supportsBalancing && ` · ${ALGORITHM_META[algorithm].label}`}
            </span>
          )}
        </div>
      </div>

      {/* Zone 2: Unified Command & Search Trigger */}
      <div className="w-9 shrink-0 @min-[720px]:w-auto @min-[720px]:flex-1 @min-[720px]:min-w-[150px] max-w-[280px] @min-[1640px]:max-w-[360px] hidden sm:block">
        <button
          type="button"
          onClick={() => setCommandOpen(true)}
          aria-label="Search subreddits and posts"
          className="w-full h-[34px] px-2 @min-[720px]:px-3 rounded-[var(--radius-control)] border flex items-center justify-center @min-[720px]:justify-between gap-2 text-[12.5px] transition-colors hover:border-[var(--border-strong)]"
          style={{
            backgroundColor: 'var(--bg-surface)',
            borderColor: 'var(--border-subtle)',
            color: 'var(--text-muted)',
          }}
        >
          <span className="flex items-center gap-2 truncate">
            <Search className="w-3.5 h-3.5 shrink-0" />
            <span className="truncate hidden @min-[720px]:inline">
              {activeSubreddit
                ? `Search r/${activeSubreddit} or all of Reddit...`
                : 'Search Reddit or r/subreddits...'}
            </span>
          </span>
          <kbd
            className="hidden @min-[720px]:inline font-mono-tabular text-[11px] px-1.5 py-0.5 rounded shrink-0"
            style={{
              backgroundColor: 'var(--bg-elevated)',
              color: 'var(--text-secondary)',
            }}
          >
            /
          </kbd>
        </button>
      </div>

      {/* Zone 3: Focused Feed Controls */}
      <div className="flex items-center gap-1 md:gap-1.5 shrink-0">
        {/* Universal Live Filter Toggle (works across Feed, Search, User, Library, Creators, For You) */}
        {supportsFiltering && (
          <button
            type="button"
            onClick={() => setFilterBarOpen(!filterBarOpen)}
            aria-label="Filter items"
            aria-pressed={filterActive}
            title="Filter by words, NSFW, comics, media type, or score"
            data-testid="topbar-filter-btn"
            className="hidden sm:flex relative min-h-[34px] min-w-[34px] md:min-h-[36px] md:px-2.5 items-center justify-center gap-1.5 rounded-[var(--radius-control)] border text-xs font-medium transition-colors hover:bg-[var(--bg-hover)]"
            style={{
              backgroundColor: filterActive
                ? 'var(--accent-soft)'
                : filterBarOpen
                  ? 'var(--bg-hover)'
                  : 'var(--bg-surface)',
              borderColor: filterActive
                ? 'var(--accent)'
                : filterBarOpen
                  ? 'var(--border-strong)'
                  : 'var(--border-subtle)',
              color: filterActive ? 'var(--accent)' : 'var(--text-primary)',
            }}
          >
            <Filter className="w-3.5 h-3.5" />
            <span className="hidden @min-[1640px]:inline">Filter</span>
            {activeFilterCount > 0 && (
              <span
                className="font-mono-tabular text-[10px] font-semibold px-1.5 py-0.2 rounded leading-tight"
                style={{ backgroundColor: 'var(--accent)', color: 'var(--accent-fg)' }}
              >
                {activeFilterCount}
              </span>
            )}
          </button>
        )}

        {/* Universal Quick Scroll & Time Jump Trigger */}
        {supportsFiltering && settings.enableQuickScroll && (
          <button
            type="button"
            onClick={() => setQuickScrollOpen(!quickScrollOpen)}
            aria-label="Open Quick Scroll and Time Jump"
            aria-pressed={quickScrollOpen}
            data-testid="topbar-jump-btn"
            title="Quick Scroll & Jump (Top / Middle / Bottom / Position)"
            className="hidden @min-[920px]:flex min-h-[36px] min-w-[36px] px-2 items-center justify-center gap-1.5 rounded-[var(--radius-control)] border text-xs font-medium transition-colors hover:bg-[var(--bg-hover)]"
            style={{
              backgroundColor: quickScrollOpen ? 'var(--accent-soft)' : 'var(--bg-surface)',
              borderColor: quickScrollOpen ? 'var(--accent)' : 'var(--border-subtle)',
              color: quickScrollOpen ? 'var(--accent)' : 'var(--text-secondary)',
            }}
          >
            <ChevronsUpDown className="w-3.5 h-3.5" />
            <span className="hidden @min-[1640px]:inline">Jump</span>
          </button>
        )}

        {section === 'feed' && (
          <>

            {/* Random Subreddit Discovery (3-Mode Menu: Subscribed / SFW / NSFW) */}
            <div className="relative hidden @min-[1090px]:block" ref={randomPopoverRef}>
              <button
                type="button"
                onClick={() => {
                  setRandomPopoverOpen((v) => !v);
                  setSortPopoverOpen(false);
                  setThemePopoverOpen(false);
                }}
                aria-expanded={randomPopoverOpen}
                aria-label="Open random subreddit menu"
                data-testid="topbar-random-btn"
                title="Random subreddit discovery (r)"
                className="min-h-[34px] min-w-[34px] md:min-h-[36px] md:px-2 flex items-center justify-center gap-1.5 rounded-[var(--radius-control)] border text-xs font-medium transition-colors hover:bg-[var(--bg-hover)]"
                style={{
                  backgroundColor: randomPopoverOpen ? 'var(--accent-soft)' : 'var(--bg-surface)',
                  borderColor: randomPopoverOpen ? 'var(--accent)' : 'var(--border-subtle)',
                  color: 'var(--text-secondary)',
                }}
              >
                <Shuffle className="w-3.5 h-3.5" style={{ color: 'var(--accent)' }} />
                <span className="hidden @min-[1640px]:inline" style={{ color: 'var(--text-primary)' }}>
                  Random
                </span>
              </button>

              {randomPopoverOpen && (
                <div
                  className="absolute right-0 mt-2 w-[230px] p-1.5 rounded-xl border shadow-2xl z-50 space-y-1"
                  style={{
                    backgroundColor: 'var(--bg-surface)',
                    borderColor: 'var(--border-strong)',
                  }}
                >
                  {activeMultiFeed && activeMultiFeed.subreddits.length > 0 && (
                    <button
                      type="button"
                      onClick={() => {
                        setRandomPopoverOpen(false);
                        void openRandomSubreddit('multireddit');
                      }}
                      className="w-full min-h-[38px] px-2.5 rounded-lg flex items-center gap-2 text-xs font-medium text-left hover:bg-[var(--bg-hover)]"
                      style={{ color: 'var(--text-primary)' }}
                    >
                      <Layers className="w-3.5 h-3.5 shrink-0" style={{ color: 'var(--accent)' }} />
                      <div className="min-w-0">
                        <div className="truncate">From {activeMultiFeed.name}</div>
                        <div className="text-[10.5px]" style={{ color: 'var(--text-muted)' }}>
                          Random sub in this multireddit
                        </div>
                      </div>
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => {
                      setRandomPopoverOpen(false);
                      void openRandomSubreddit('subscribed');
                    }}
                    className="w-full min-h-[38px] px-2.5 rounded-lg flex items-center gap-2 text-xs font-medium text-left hover:bg-[var(--bg-hover)]"
                    style={{ color: 'var(--text-primary)' }}
                  >
                    <Shuffle className="w-3.5 h-3.5 shrink-0" style={{ color: 'var(--accent)' }} />
                    <div>
                      <div>Random Subscribed</div>
                      <div className="text-[10.5px]" style={{ color: 'var(--text-muted)' }}>
                        From your subscriptions & feeds
                      </div>
                    </div>
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setRandomPopoverOpen(false);
                      void openRandomSubreddit('sfw');
                    }}
                    className="w-full min-h-[38px] px-2.5 rounded-lg flex items-center gap-2 text-xs font-medium text-left hover:bg-[var(--bg-hover)]"
                    style={{ color: 'var(--text-primary)' }}
                  >
                    <Sparkles className="w-3.5 h-3.5 shrink-0" style={{ color: 'var(--text-secondary)' }} />
                    <div>
                      <div>Random Subreddit</div>
                      <div className="text-[10.5px]" style={{ color: 'var(--text-muted)' }}>
                        Discover any public community
                      </div>
                    </div>
                  </button>
                  {settings.enableRandomNsfwSub && (
                    <button
                      type="button"
                      onClick={() => {
                        setRandomPopoverOpen(false);
                        void openRandomSubreddit('nsfw');
                      }}
                      className="w-full min-h-[38px] px-2.5 rounded-lg flex items-center gap-2 text-xs font-medium text-left hover:bg-[var(--bg-hover)]"
                      style={{ color: 'var(--text-primary)' }}
                    >
                      <Flame className="w-3.5 h-3.5 shrink-0 text-rose-400" />
                      <div>
                        <div>Random NSFW Sub</div>
                        <div className="text-[10.5px]" style={{ color: 'var(--text-muted)' }}>
                          18+ community discovery
                        </div>
                      </div>
                    </button>
                  )}
                </div>
              )}
            </div>

            {/* Global Reverse Scroll Toggle (Desktop) */}
            {settings.enableReverseScroll && (
              <button
                type="button"
                onClick={toggleReverseOrder}
                aria-label="Toggle reverse scroll order"
                aria-pressed={reverseOrder}
                data-testid="topbar-reverse-btn"
                title="Reverse scroll order (keeps your current post in place)"
                className="hidden @min-[1090px]:flex min-h-[36px] min-w-[36px] px-2 items-center justify-center gap-1 rounded-[var(--radius-control)] border text-xs font-medium transition-colors hover:bg-[var(--bg-hover)]"
                style={{
                  backgroundColor: reverseOrder ? 'var(--accent-soft)' : 'var(--bg-surface)',
                  borderColor: reverseOrder ? 'var(--accent)' : 'var(--border-subtle)',
                  color: reverseOrder ? 'var(--accent)' : 'var(--text-secondary)',
                }}
              >
                <ArrowUpDown className="w-3.5 h-3.5" />
                {reverseOrder && <span className="hidden xl:inline">Rev</span>}
              </button>
            )}

            {/* Hide Read Sweep Button in TopBar */}
            {settings.enableHideAllReadFab && readInCurrentFeedCount > 0 && (
              <button
                type="button"
                onClick={() => sweepReadPostsInPlace()}
                aria-label={`Hide ${readInCurrentFeedCount} read posts`}
                data-testid="topbar-hide-read-btn"
                title={`Hide ${readInCurrentFeedCount} read posts (Undo keeps your position)`}
                className="hidden @min-[1090px]:flex min-h-[36px] px-2 items-center justify-center gap-1 rounded-[var(--radius-control)] border text-xs font-medium transition-colors hover:bg-[var(--bg-hover)]"
                style={{
                  backgroundColor: 'var(--bg-surface)',
                  borderColor: 'var(--border-subtle)',
                  color: 'var(--text-primary)',
                }}
              >
                <EyeOff className="w-3.5 h-3.5" style={{ color: 'var(--accent)' }} />
                <span className="font-mono-tabular">
                  <span className="hidden @min-[1640px]:inline">Hide </span>
                  {readInCurrentFeedCount}
                </span>
              </button>
            )}

            {/* Quick Theme / Experience Preset Switcher (Desktop) */}
            <div className="relative hidden @min-[1290px]:block" ref={themePopoverRef}>
              <button
                type="button"
                onClick={() => {
                  setThemePopoverOpen((v) => !v);
                  setSortPopoverOpen(false);
                }}
                aria-expanded={themePopoverOpen}
                aria-label="Switch layout theme"
                title="Switch theme & layout (t)"
                className="min-h-[36px] min-w-[36px] px-2 rounded-[var(--radius-control)] border flex items-center justify-center gap-1.5 text-xs font-medium whitespace-nowrap transition-colors hover:bg-[var(--bg-hover)]"
                style={{
                  borderColor: themePopoverOpen ? 'var(--accent)' : 'var(--border-subtle)',
                  backgroundColor: 'var(--bg-surface)',
                  color: 'var(--text-primary)',
                }}
              >
                <Palette className="w-3.5 h-3.5" style={{ color: 'var(--accent)' }} />
                <span className="hidden @min-[1640px]:inline">{activePreset?.name || 'Themes'}</span>
              </button>

              {themePopoverOpen && (
                <div
                  className="absolute right-0 mt-2 w-[340px] p-3.5 rounded-xl border shadow-2xl z-50 space-y-3"
                  style={{
                    backgroundColor: 'var(--bg-surface)',
                    borderColor: 'var(--border-strong)',
                  }}
                >
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-semibold" style={{ color: 'var(--text-primary)' }}>
                      Experience Themes
                    </span>
                    <AppLink
                      to={sectionPath('settings')}
                      onClick={() => {
                        setThemePopoverOpen(false);
                        setSection('settings');
                      }}
                      className="text-[11px] font-medium hover:underline"
                      style={{ color: 'var(--accent)' }}
                    >
                      Customize all
                    </AppLink>
                  </div>

                  <div className="grid grid-cols-2 gap-2">
                    {EXPERIENCE_PRESETS.map((preset) => {
                      const isSelected = activePreset?.id === preset.id;
                      return (
                        <button
                          key={preset.id}
                          type="button"
                          onClick={() => {
                            applyExperiencePreset(preset.id);
                            setThemePopoverOpen(false);
                          }}
                          className="p-2.5 rounded-lg border text-left transition-all hover:border-[var(--accent)]"
                          style={{
                            backgroundColor: isSelected ? 'var(--accent-soft)' : 'var(--bg-elevated)',
                            borderColor: isSelected ? 'var(--accent)' : 'var(--border-subtle)',
                          }}
                        >
                          <div className="flex items-center justify-between gap-1.5 mb-1.5">
                            <div className="flex items-center gap-1">
                              <span
                                className="w-3 h-3 rounded-full border border-white/20"
                                style={{ backgroundColor: preset.swatchBg }}
                              />
                              <span
                                className="w-3 h-3 rounded-full border border-white/20"
                                style={{ backgroundColor: preset.swatchSurface }}
                              />
                              <span
                                className="w-3 h-3 rounded-full"
                                style={{ backgroundColor: preset.swatchAccent }}
                              />
                            </div>
                            {isSelected && (
                              <Check className="w-3.5 h-3.5" style={{ color: 'var(--accent)' }} />
                            )}
                          </div>
                          <div className="text-xs font-semibold" style={{ color: 'var(--text-primary)' }}>
                            {preset.name}
                          </div>
                          <div className="text-[10.5px] leading-snug mt-0.5" style={{ color: 'var(--text-muted)' }}>
                            {preset.tagline}
                          </div>
                        </button>
                      );
                    })}
                  </div>

                  {/* Direct Layout Switcher */}
                  <div className="pt-2.5 border-t" style={{ borderColor: 'var(--border-subtle)' }}>
                    <p className="text-[11px] font-medium mb-1.5" style={{ color: 'var(--text-muted)' }}>
                      Layout Structure Only
                    </p>
                    <div className="grid grid-cols-3 gap-1">
                      {layoutOptions.map((opt) => (
                        <button
                          key={opt.id}
                          type="button"
                          onClick={() => updateSettings({ layoutMode: opt.id })}
                          className="py-1.5 px-2 rounded-md text-[11px] font-medium flex items-center justify-center gap-1 transition-colors"
                          style={{
                            backgroundColor:
                              settings.layoutMode === opt.id ? 'var(--accent)' : 'var(--bg-elevated)',
                            color:
                              settings.layoutMode === opt.id
                                ? 'var(--accent-fg)'
                                : 'var(--text-secondary)',
                          }}
                        >
                          {opt.icon}
                          <span className="truncate">{opt.label.split(' ')[0]}</span>
                        </button>
                      ))}
                    </div>
                  </div>

                  {/* Quick UI Scale Control */}
                  <div className="pt-2.5 border-t" style={{ borderColor: 'var(--border-subtle)' }}>
                    <div className="flex items-center justify-between gap-2">
                      <div>
                        <p className="text-[11px] font-medium" style={{ color: 'var(--text-primary)' }}>
                          UI Scale
                        </p>
                        <p className="text-[10px]" style={{ color: 'var(--text-muted)' }}>
                          Resize text & controls (+ / -)
                        </p>
                      </div>
                      <div className="flex items-center gap-1">
                        <button
                          type="button"
                          onClick={() =>
                            updateSettings({ uiScale: stepUiScale(settings.uiScale, -1) })
                          }
                          disabled={settings.uiScale <= MIN_UI_SCALE}
                          aria-label="Scale UI down"
                          className="min-h-[30px] min-w-[30px] rounded-md flex items-center justify-center border disabled:opacity-40 hover:bg-[var(--bg-hover)]"
                          style={{
                            borderColor: 'var(--border-subtle)',
                            backgroundColor: 'var(--bg-elevated)',
                            color: 'var(--text-primary)',
                          }}
                        >
                          <Minus className="w-3.5 h-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() => updateSettings({ uiScale: DEFAULT_UI_SCALE })}
                          title="Reset UI scale to 100%"
                          className="min-h-[30px] px-2 rounded-md text-[11px] font-mono-tabular font-semibold border hover:bg-[var(--bg-hover)]"
                          style={{
                            borderColor: 'var(--border-subtle)',
                            backgroundColor: 'var(--bg-elevated)',
                            color: 'var(--text-primary)',
                          }}
                        >
                          {formatUiScalePercent(settings.uiScale)}
                        </button>
                        <button
                          type="button"
                          onClick={() =>
                            updateSettings({ uiScale: stepUiScale(settings.uiScale, 1) })
                          }
                          disabled={settings.uiScale >= MAX_UI_SCALE}
                          aria-label="Scale UI up"
                          className="min-h-[30px] min-w-[30px] rounded-md flex items-center justify-center border disabled:opacity-40 hover:bg-[var(--bg-hover)]"
                          style={{
                            borderColor: 'var(--border-subtle)',
                            backgroundColor: 'var(--bg-elevated)',
                            color: 'var(--text-primary)',
                          }}
                        >
                          <Plus className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </div>
                  </div>
                </div>
              )}
            </div>

            {/* Sort & Balance Popover */}
            <div className="relative" ref={sortPopoverRef}>
              <button
                type="button"
                onClick={() => {
                  if (window.innerWidth < 768) {
                    setMobileSheetOpen('sort');
                  } else {
                    setSortPopoverOpen((v) => !v);
                    setThemePopoverOpen(false);
                  }
                }}
                aria-expanded={sortPopoverOpen}
                aria-label="Sort and balance feed"
                className="min-h-[34px] md:min-h-[36px] px-2 md:px-3 rounded-[var(--radius-control)] border flex items-center gap-1.5 text-[11.5px] md:text-xs font-medium whitespace-nowrap shrink-0 transition-colors hover:bg-[var(--bg-hover)]"
                style={{
                  borderColor: sortPopoverOpen ? 'var(--accent)' : 'var(--border-subtle)',
                  color: 'var(--text-primary)',
                  backgroundColor: 'var(--bg-surface)',
                }}
              >
                <SlidersHorizontal className="w-3.5 h-3.5" style={{ color: 'var(--accent)' }} />
                <span>{SORT_META[sortMode].label}</span>
              </button>

              {sortPopoverOpen && (
                <div
                  className="absolute right-0 mt-2 w-[370px] max-h-[82vh] overflow-y-auto p-4 rounded-xl border shadow-2xl z-50 space-y-4"
                  style={{
                    backgroundColor: 'var(--bg-surface)',
                    borderColor: 'var(--border-strong)',
                  }}
                >
                  {/* Sort Mode */}
                  <div>
                    <p className="text-xs font-semibold mb-2" style={{ color: 'var(--text-primary)' }}>
                      Reddit Sort
                    </p>
                    <div className="grid grid-cols-3 gap-1.5">
                      {SORT_ORDER.map((s) => (
                        <button
                          key={s}
                          type="button"
                          onClick={() => setSortMode(s)}
                          className="py-1.5 px-2 text-xs font-medium rounded-lg transition-colors whitespace-nowrap"
                          style={{
                            backgroundColor:
                              sortMode === s ? 'var(--accent)' : 'var(--bg-elevated)',
                            color: sortMode === s ? 'var(--accent-fg)' : 'var(--text-secondary)',
                          }}
                        >
                          {SORT_META[s].label}
                        </button>
                      ))}
                    </div>
                    <p
                      className="mt-2 text-[11.5px] leading-snug"
                      style={{ color: 'var(--text-muted)' }}
                    >
                      <strong style={{ color: 'var(--text-secondary)' }}>
                        {SORT_META[sortMode].label}:
                      </strong>{' '}
                      {SORT_META[sortMode].shortDesc}
                    </p>

                    {/* Direct 1-tap Standard Reddit Top of All Time (No Balancing) */}
                    <button
                      type="button"
                      onClick={() => {
                        void applyTopAllTimeStandard();
                        setSortPopoverOpen(false);
                      }}
                      data-testid="sort-top-all-standard-btn"
                      className="mt-2.5 w-full py-2 px-2.5 rounded-lg border text-xs font-semibold flex items-center justify-between gap-2 transition-colors hover:bg-[var(--bg-hover)]"
                      style={{
                        backgroundColor:
                          sortMode === 'top' && timeWindow === 'all' && algorithm === 'raw'
                            ? 'var(--accent-soft)'
                            : 'var(--bg-elevated)',
                        borderColor:
                          sortMode === 'top' && timeWindow === 'all' && algorithm === 'raw'
                            ? 'var(--accent)'
                            : 'var(--border-subtle)',
                        color:
                          sortMode === 'top' && timeWindow === 'all' && algorithm === 'raw'
                            ? 'var(--accent)'
                            : 'var(--text-primary)',
                      }}
                    >
                      <span className="flex items-center gap-1.5">
                        <Trophy className="w-3.5 h-3.5 shrink-0" style={{ color: 'var(--accent)' }} />
                        <span>Top of All Time (No Balancing)</span>
                      </span>
                      <span className="text-[10.5px] font-mono-tabular opacity-75">Standard</span>
                    </button>
                  </div>

                  {/* Time Window */}
                  {SORT_META[sortMode].needsTimeWindow && (
                    <div>
                      <p className="text-xs font-semibold mb-2" style={{ color: 'var(--text-primary)' }}>
                        Time Window
                      </p>
                      <div className="grid grid-cols-3 gap-1.5">
                        {(['hour', 'day', 'week', 'month', 'year', 'all'] as TimeWindow[]).map(
                          (tw) => (
                            <button
                              key={tw}
                              type="button"
                              onClick={() => setTimeWindow(tw)}
                              className="py-1.5 px-2 text-xs font-medium rounded-lg transition-colors whitespace-nowrap"
                              style={{
                                backgroundColor:
                                  timeWindow === tw ? 'var(--accent)' : 'var(--bg-elevated)',
                                color:
                                  timeWindow === tw ? 'var(--accent-fg)' : 'var(--text-secondary)',
                              }}
                            >
                              {TIME_LABELS[tw]}
                            </button>
                          ),
                        )}
                      </div>
                    </div>
                  )}

                  {/* Balancing Style with Plain-English Explanations */}
                  {supportsBalancing && (
                    <div>
                      <div className="flex items-center justify-between gap-2 mb-2">
                        <p className="text-xs font-semibold" style={{ color: 'var(--text-primary)' }}>
                          Balancing Style
                        </p>
                        {(algorithm === 'round-robin' || algorithm === 'random') && (
                          <button
                            type="button"
                            data-testid="topbar-reset-algo-btn"
                            onClick={() => resetAlgorithmOrder()}
                            className="px-2 py-0.5 rounded-md border text-[11px] font-semibold flex items-center gap-1 hover:bg-[var(--bg-hover)]"
                            style={{ borderColor: 'var(--accent)', color: 'var(--accent)' }}
                          >
                            <RotateCcw className="w-3 h-3" />
                            <span>Reset order</span>
                          </button>
                        )}
                      </div>
                      <div className="grid grid-cols-2 gap-1.5">
                        {ALGO_ORDER.map((id) => {
                          const meta = ALGORITHM_META[id];
                          const active = algorithm === id;
                          return (
                            <button
                              key={id}
                              type="button"
                              onClick={() => setAlgorithm(id)}
                              className="p-2 rounded-lg text-left border transition-colors"
                              style={{
                                backgroundColor: active ? 'var(--accent-soft)' : 'var(--bg-elevated)',
                                borderColor: active ? 'var(--accent)' : 'var(--border-subtle)',
                              }}
                            >
                              <div
                                className="text-xs font-semibold"
                                style={{
                                  color: active ? 'var(--accent)' : 'var(--text-primary)',
                                }}
                              >
                                {meta.label}
                              </div>
                              <div
                                className="text-[11px] mt-0.5 leading-snug"
                                style={{ color: 'var(--text-muted)' }}
                              >
                                {meta.tagline}
                              </div>
                            </button>
                          );
                        })}
                      </div>

                      {/* Active Balancing Explanation */}
                      <div
                        className="mt-2 p-2.5 rounded-lg border text-[11.5px] leading-relaxed"
                        style={{
                          backgroundColor: 'var(--bg-elevated)',
                          borderColor: 'var(--border-subtle)',
                          color: 'var(--text-secondary)',
                        }}
                      >
                        <span className="font-semibold" style={{ color: 'var(--text-primary)' }}>
                          How {ALGORITHM_META[algorithm].label} works:{' '}
                        </span>
                        {ALGORITHM_META[algorithm].explanation}
                      </div>
                    </div>
                  )}

                  {/* Media & Display Filters */}
                  <div className="pt-3 border-t space-y-2.5" style={{ borderColor: 'var(--border-subtle)' }}>
                    <div className="space-y-1.5">
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-xs font-medium" style={{ color: 'var(--text-secondary)' }}>
                          Media Types
                        </span>
                        <span className="text-[10.5px]" style={{ color: 'var(--text-muted)' }}>
                          Mix any combination
                        </span>
                      </div>
                      <div className="flex flex-wrap items-center gap-1">
                        <button
                          type="button"
                          aria-pressed={mediaTypes.length === 0}
                          onClick={() => setMediaPreset('all')}
                          className="px-2 py-1 text-[11px] font-medium rounded border inline-flex items-center gap-1"
                          style={{
                            borderColor: mediaTypes.length === 0 ? 'var(--accent)' : 'var(--border-subtle)',
                            backgroundColor:
                              mediaTypes.length === 0 ? 'var(--accent)' : 'var(--bg-elevated)',
                            color:
                              mediaTypes.length === 0 ? 'var(--accent-fg)' : 'var(--text-secondary)',
                          }}
                        >
                          All
                        </button>
                        <button
                          type="button"
                          aria-pressed={isVisualMediaPreset(mediaTypes)}
                          onClick={() => setMediaPreset('media')}
                          className="px-2 py-1 text-[11px] font-medium rounded border inline-flex items-center gap-1"
                          style={{
                            borderColor: isVisualMediaPreset(mediaTypes)
                              ? 'var(--accent)'
                              : 'var(--border-subtle)',
                            backgroundColor: isVisualMediaPreset(mediaTypes)
                              ? 'var(--accent)'
                              : 'var(--bg-elevated)',
                            color: isVisualMediaPreset(mediaTypes)
                              ? 'var(--accent-fg)'
                              : 'var(--text-secondary)',
                          }}
                        >
                          All media
                        </button>
                        {ALL_MEDIA_TYPES.map((token) => {
                          const active = mediaTypes.includes(token);
                          return (
                            <button
                              key={token}
                              type="button"
                              aria-pressed={active}
                              onClick={() => toggleMediaType(token)}
                              className="px-2 py-1 text-[11px] font-medium rounded border inline-flex items-center gap-1"
                              style={{
                                borderColor: active ? 'var(--accent)' : 'var(--border-subtle)',
                                backgroundColor: active ? 'var(--accent-soft)' : 'var(--bg-elevated)',
                                color: active ? 'var(--accent)' : 'var(--text-secondary)',
                              }}
                            >
                              {active && <Check className="w-2.5 h-2.5 shrink-0" />}
                              <span>{token === 'text' ? 'Text' : MEDIA_TYPE_LABELS[token]}</span>
                            </button>
                          );
                        })}
                      </div>
                    </div>

                    <div className="flex items-center justify-between gap-2">
                      <span className="text-xs font-medium" style={{ color: 'var(--text-secondary)' }}>
                        NSFW Filter
                      </span>
                      <div className="flex items-center gap-1">
                        {(['blur', 'show', 'hide'] as NsfwMode[]).map((nm) => (
                          <button
                            key={nm}
                            type="button"
                            onClick={() => updateSettings({ nsfwMode: nm })}
                            className="px-2 py-1 text-[11px] font-medium rounded capitalize"
                            style={{
                              backgroundColor:
                                settings.nsfwMode === nm ? 'var(--accent)' : 'var(--bg-elevated)',
                              color:
                                settings.nsfwMode === nm
                                  ? 'var(--accent-fg)'
                                  : 'var(--text-secondary)',
                            }}
                          >
                            {nm}
                          </button>
                        ))}
                      </div>
                    </div>

                    <label className="flex items-center justify-between text-xs cursor-pointer">
                      <span style={{ color: 'var(--text-secondary)' }}>Hide already read posts</span>
                      <input
                        type="checkbox"
                        checked={settings.hideRead}
                        onChange={(e) => updateSettings({ hideRead: e.target.checked })}
                        className="accent-[var(--accent)]"
                      />
                    </label>
                  </div>
                </div>
              )}
            </div>

            {/* Weights / Balances Drawer Toggle */}
            <button
              type="button"
              onClick={() => {
                if (window.innerWidth < 768) {
                  setMobileSheetOpen('weights');
                } else {
                  setBalancesDrawerOpen(!balancesDrawerOpen);
                }
              }}
              aria-label="Open subreddit weights and balances"
              title="Subreddit weights & medians (])"
              className="hidden @min-[1090px]:flex min-h-[34px] min-w-[34px] md:min-h-[36px] md:min-w-[36px] items-center justify-center rounded-[var(--radius-control)] border transition-colors hover:bg-[var(--bg-hover)]"
              style={{
                backgroundColor: balancesDrawerOpen ? 'var(--accent-soft)' : 'var(--bg-surface)',
                borderColor: balancesDrawerOpen ? 'var(--accent)' : 'var(--border-subtle)',
                color: balancesDrawerOpen ? 'var(--accent)' : 'var(--text-secondary)',
              }}
            >
              <Scale className="w-3.5 h-3.5 md:w-4 md:h-4" />
            </button>

            {/* Fullscreen Reel Launcher */}
            <button
              type="button"
              onClick={handleOpenReel}
              aria-label="Open fullscreen media reel"
              title="Fullscreen media reel (f)"
              className="hidden sm:flex min-h-[36px] px-3 rounded-[var(--radius-control)] items-center gap-1.5 text-xs font-semibold whitespace-nowrap shrink-0 transition-opacity hover:opacity-90"
              style={{
                backgroundColor: 'var(--accent)',
                color: 'var(--accent-fg)',
              }}
            >
              <Play className="w-3.5 h-3.5 fill-current" />
              <span>Reel</span>
            </button>

            {settings.enableVideoWall && (
              <button
                type="button"
                onClick={openWall}
                aria-label="Open video wall"
                title="Video wall: several clips at once (w)"
                className="hidden @min-[1090px]:flex min-h-[36px] min-w-[36px] items-center justify-center rounded-[var(--radius-control)] border hover:bg-[var(--bg-hover)]"
                style={{ borderColor: 'var(--border-subtle)', color: 'var(--text-secondary)' }}
              >
                <Grid2x2 className="w-4 h-4" />
              </button>
            )}

            {lazyActive && (
              <button
                type="button"
                onClick={toggleLazyMode}
                className="px-2 py-1 text-xs font-medium rounded-[var(--radius-control)] whitespace-nowrap"
                style={{
                  backgroundColor: 'var(--accent-soft)',
                  color: 'var(--accent)',
                }}
              >
                Stop Lazy
              </button>
            )}
          </>
        )}

        {/* Always-Visible Universal Refresh Button */}
        <button
          type="button"
          onClick={() => void refreshActiveSection()}
          aria-label="Refresh current view"
          title="Refresh current view"
          data-testid="topbar-refresh-btn"
          className="flex min-h-[34px] min-w-[34px] md:min-h-[36px] md:min-w-[36px] items-center justify-center rounded-[var(--radius-control)] border hover:bg-[var(--bg-hover)] transition-colors shrink-0"
          style={{
            backgroundColor: 'var(--bg-surface)',
            borderColor: 'var(--border-subtle)',
            color: 'var(--text-secondary)',
          }}
        >
          <RefreshCw className={`w-3.5 h-3.5 md:w-4 md:h-4 ${isRefreshing ? 'animate-spin' : ''}`} />
        </button>

        {/* Global Privacy Controls (Quick NSFW, Incognito, Panic Cover) */}
        {settings.enableQuickNsfwToggle && (
          <button
            type="button"
            onClick={cycleNsfwMode}
            aria-label={`NSFW filter: ${settings.nsfwMode}. Click to cycle`}
            data-testid="topbar-nsfw-btn"
            title={`NSFW mode: ${settings.nsfwMode} (click to cycle Show / Blur / Hide)`}
            className="hidden lg:flex min-h-[36px] px-2 items-center gap-1.5 rounded-[var(--radius-control)] border text-[11px] font-semibold uppercase tracking-wide transition-colors hover:bg-[var(--bg-hover)]"
            style={{
              backgroundColor:
                settings.nsfwMode === 'show' ? 'rgba(244,63,94,0.12)' : 'var(--bg-surface)',
              borderColor:
                settings.nsfwMode === 'show' ? 'rgba(244,63,94,0.4)' : 'var(--border-subtle)',
              color: settings.nsfwMode === 'show' ? '#FB7185' : 'var(--text-secondary)',
            }}
          >
            {settings.nsfwMode === 'hide' ? (
              <EyeOff className="w-3.5 h-3.5" />
            ) : (
              <Eye className="w-3.5 h-3.5" />
            )}
            <span>{settings.nsfwMode}</span>
          </button>
        )}

        {settings.enableIncognitoButton && (
          <button
            type="button"
            onClick={() => setIncognitoMode(!incognitoMode)}
            aria-label={incognitoMode ? 'Disable incognito mode' : 'Enable incognito mode'}
            aria-pressed={incognitoMode}
            data-testid="topbar-incognito-btn"
            title={
              incognitoMode
                ? 'Incognito active (history & stats paused)'
                : 'Enable Incognito mode (pauses history & stats)'
            }
            className="hidden @min-[1290px]:flex min-h-[36px] min-w-[36px] items-center justify-center rounded-[var(--radius-control)] border transition-colors hover:bg-[var(--bg-hover)]"
            style={{
              backgroundColor: incognitoMode ? 'var(--accent-soft)' : 'var(--bg-surface)',
              borderColor: incognitoMode ? 'var(--accent)' : 'var(--border-subtle)',
              color: incognitoMode ? 'var(--accent)' : 'var(--text-secondary)',
            }}
          >
            <ShieldOff className="w-3.5 h-3.5" />
          </button>
        )}

        {settings.enablePanicButton && (
          <button
            type="button"
            onClick={() => togglePanic(true)}
            aria-label="Activate discreet boss cover screen"
            data-testid="topbar-panic-btn"
            title="Discreet cover screen (B)"
            className="min-h-[34px] min-w-[34px] md:min-h-[36px] md:min-w-[36px] flex items-center justify-center rounded-[var(--radius-control)] border transition-colors hover:bg-[var(--bg-hover)]"
            style={{
              backgroundColor: 'var(--bg-surface)',
              borderColor: 'var(--border-subtle)',
              color: 'var(--text-secondary)',
            }}
          >
            <Shield className="w-3.5 h-3.5" />
          </button>
        )}

        {!isNativeCapacitor() && section !== 'account' && (
          <AppLink
            to={sectionPath('account')}
            onClick={() => setSection('account')}
            aria-label="Download Android APK"
            title="Download Android APK"
            className="hidden @min-[1290px]:flex min-h-[36px] min-w-[36px] px-2 items-center justify-center gap-1.5 rounded-[var(--radius-control)] border text-xs font-medium transition-colors hover:bg-[var(--bg-hover)]"
            style={{
              backgroundColor: 'var(--bg-surface)',
              borderColor: 'var(--border-subtle)',
              color: 'var(--text-primary)',
            }}
          >
            <Smartphone className="w-3.5 h-3.5" style={{ color: 'var(--accent)' }} />
            <span className="hidden @min-[1640px]:inline">APK</span>
          </AppLink>
        )}

        {/* Right Quick-Controls Menu Trigger (always visible on mobile & desktop) */}
        <button
          type="button"
          onClick={() => setRightMenuOpen(!rightMenuOpen)}
          aria-label={rightMenuOpen ? 'Close quick controls menu' : 'Open quick controls menu'}
          aria-expanded={rightMenuOpen}
          data-testid="topbar-right-menu-btn"
          title="Quick Controls Menu (Random sub, Reverse scroll, Quality, Themes & Privacy)"
          className="min-h-[34px] min-w-[34px] md:min-h-[36px] md:min-w-[36px] flex items-center justify-center rounded-[var(--radius-control)] border transition-colors hover:bg-[var(--bg-hover)] shrink-0"
          style={{
            backgroundColor: rightMenuOpen ? 'var(--accent-soft)' : 'var(--bg-surface)',
            borderColor: rightMenuOpen ? 'var(--accent)' : 'var(--border-subtle)',
            color: rightMenuOpen ? 'var(--accent)' : 'var(--text-primary)',
          }}
        >
          <PanelRight className="w-4 h-4" />
        </button>
      </div>
      </div>
      </div>
    </header>
  );
}
