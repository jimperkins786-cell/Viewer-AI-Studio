import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowLeft,
  ArrowUpDown,
  Check,
  CheckCheck,
  ChevronDown,
  ChevronUp,
  Compass,
  FolderPlus,
  Layers,
  Pencil,
  Plus,
  RefreshCw,
  RotateCcw,
  Search,
  Trash2,
  UserPlus,
  X,
} from 'lucide-react';
import { apiClient } from '../core/apiClient';
import { useViewerStore, type ReelContext } from '../store/viewerStore';
import { coverageOf } from '../core/coverage';
import { normalizeSubKey } from '../core/ranking';
import { formatNavEntryLabel } from '../core/navHistory';
import { buildFilterSupplementQuery } from '../core/postFilter';
import { usePostFilter, usePublishFilterSource } from '../hooks/usePostFilter';
import { extractRelatedSubreddits } from '../core/qolLogic';
import { useScrollAnchorRestore } from '../core/useScrollAnchorRestore';
import { useInfiniteAutoload } from '../hooks/useInfiniteAutoload';
import {
  ALGORITHM_META,
  type LayoutMode,
  type RankedPost,
  type SubredditAbout,
} from '../core/types';
import { ActiveFilterLine } from './FilterPanel';
import { FlairGroupedSections } from './FlairGroupedSections';
import { PostCard } from './PostCard';
import { CommentsDrawer } from './CommentsDrawer';
import { QuickScrollScrubber } from './QuickScrollScrubber';
import { preloadImageUrl } from './ProgressiveImage';
import { getMediaAccelerator } from '../core/mediaAccelerator';
import { AppLink } from './AppLink';
import { feedPath, subPath } from '../core/appLinks';
import {
  isComboFeedId,
  parseComboFeedId,
  resolveGroupOrComboName,
  resolveGroupOrComboSubs,
} from '../core/feedGroups';

type ReelViewMode = ReelContext['initialViewMode'];

interface FeedRowProps {
  post: RankedPost;
  index: number;
  layoutMode: LayoutMode;
  isLead: boolean;
  isSelected: boolean;
  onOpen: (index: number, slideIdx?: number, viewMode?: ReelViewMode) => void;
}

/** One post of the feed. It is only drawn again when something about that post changes. */
const FeedRow = React.memo(function FeedRow({
  post,
  index,
  layoutMode,
  isLead,
  isSelected,
  onOpen,
}: FeedRowProps) {
  const openReel = useCallback(
    (slideIdx?: number, viewMode?: ReelViewMode) => onOpen(index, slideIdx, viewMode),
    [onOpen, index],
  );
  return (
    <div data-feed-post-index={index} className={isLead ? 'viewer-feed-item md:col-span-2' : 'viewer-feed-item'}>
      <PostCard
        post={post}
        layoutMode={layoutMode}
        isLead={isLead}
        isSelected={isSelected}
        onOpenReel={openReel}
      />
    </div>
  );
});

export function FeedView() {
  const {
    activeSubreddit,
    activeSubredditAbout,
    groupByFlair,
    loadSubFlairs,
    selectFeed,
    openSubreddit,
    activeFeedId,
    navStack,
    navigateBack,
    account,
    feeds,
    settings,
    loadingFeed,
    loadingMore,
    feedRefreshing,
    samplingAll,
    visibleCount,
    loadMorePosts,
    getRankedFeedPosts,
    getActiveSubreddits,
    postsBySub,
    errorsBySub,
    pendingSubs,
    pendingNewCommunitiesCount,
    backgroundSamplingPausedUntil,
    sampleMoreCommunities,
    sampleAllCommunities,
    stopSamplingAll,
    retryFailedCommunities,
    applyPendingNewCommunities,
    openReel,
    toggleSubscribe,
    addSubToFeed,
    openAddToFeedPicker,
    removeSubFromFeed,
    markVisibleRead,
    loadActiveFeed,
    openSearch,
    executeFullSearch,
    returnToSearch,
    searchView,
    setSection,
    activeCommentsPost,
    closeComments,
    filterScanning,
    clearAllFilters,
    pumpFilteredPosts,
    reverseOrder,
    exitReverseScroll,
    sortMode,
    timeWindow,
    algorithm,
    resetAlgorithmOrder,
    pushToast,
    windowAnchor,
    anchorClimbActive,
    activateWindowAnchorClimb,
    dismissWindowAnchor,
    renameFeed,
    deleteCustomFeed,
    feedGroups,
    createFeedGroup,
  } = useViewerStore();

  const [pullDistance, setPullDistance] = useState(0);
  const [inlineSubSearch, setInlineSubSearch] = useState('');
  const [multiPanelOpen, setMultiPanelOpen] = useState(false);
  const [multiAddInput, setMultiAddInput] = useState('');
  const [multiSuggestions, setMultiSuggestions] = useState<SubredditAbout[]>([]);
  const [renamingActiveFeed, setRenamingActiveFeed] = useState(false);
  const [renameActiveText, setRenameActiveText] = useState('');
  const [confirmDeleteActive, setConfirmDeleteActive] = useState(false);
  const [savingComboName, setSavingComboName] = useState<string | null>(null);
  const pullStartYRef = useRef<number | null>(null);

  useEffect(() => {
    setMultiPanelOpen(false);
    setRenamingActiveFeed(false);
    setConfirmDeleteActive(false);
    setSavingComboName(null);
  }, [activeFeedId]);

  const activeGroupInfo = useMemo(() => {
    if (activeSubreddit) return null;
    const resolved = resolveGroupOrComboSubs(activeFeedId, feeds, feedGroups);
    if (!resolved) return null;
    const name = resolveGroupOrComboName(activeFeedId, feeds, feedGroups) || 'Combined Feed';
    return {
      isCombo: isComboFeedId(activeFeedId),
      comboIds: isComboFeedId(activeFeedId) ? parseComboFeedId(activeFeedId) : [],
      name,
      ...resolved,
    };
  }, [activeSubreddit, activeFeedId, feeds, feedGroups]);

  const activeMultiFeed = useMemo(
    () =>
      !activeSubreddit
        ? feeds.find((f) => f.id === activeFeedId && (f.kind === 'multi' || f.kind === 'custom')) ||
          null
        : null,
    [activeSubreddit, feeds, activeFeedId],
  );

  // Debounced autocomplete when adding a subreddit to the active multireddit
  useEffect(() => {
    const q = multiAddInput.trim().replace(/^\/?r\//i, '');
    if (!activeMultiFeed || q.length < 2) {
      setMultiSuggestions([]);
      return;
    }
    let alive = true;
    const t = window.setTimeout(() => {
      apiClient
        .searchSubreddits(q, settings.nsfwMode !== 'hide')
        .then((res) => {
          if (!alive) return;
          const existing = new Set(activeMultiFeed.subreddits.map(normalizeSubKey));
          setMultiSuggestions(
            (res.subreddits || [])
              .filter((s) => !existing.has(normalizeSubKey(s.name)))
              .slice(0, 6),
          );
        })
        .catch(() => {
          if (alive) setMultiSuggestions([]);
        });
    }, 220);
    return () => {
      alive = false;
      window.clearTimeout(t);
    };
  }, [multiAddInput, activeMultiFeed, settings.nsfwMode]);

  // Mobile Pull-to-Refresh when at top of #viewer-main-scroll
  useEffect(() => {
    const scrollEl = document.getElementById('viewer-main-scroll');
    if (!scrollEl) return;

    const onTouchStart = (e: TouchEvent) => {
      if (scrollEl.scrollTop <= 2 && e.touches.length === 1) {
        pullStartYRef.current = e.touches[0].clientY;
      } else {
        pullStartYRef.current = null;
      }
    };
    const onTouchMove = (e: TouchEvent) => {
      if (pullStartYRef.current === null || e.touches.length !== 1) return;
      const dy = e.touches[0].clientY - pullStartYRef.current;
      if (dy > 8 && scrollEl.scrollTop <= 2) {
        setPullDistance(Math.min(88, Math.round(dy * 0.45)));
      } else {
        setPullDistance(0);
      }
    };
    const onTouchEnd = () => {
      if (pullDistance >= 54) {
        loadActiveFeed(true);
      }
      pullStartYRef.current = null;
      setPullDistance(0);
    };

    scrollEl.addEventListener('touchstart', onTouchStart, { passive: true });
    scrollEl.addEventListener('touchmove', onTouchMove, { passive: true });
    scrollEl.addEventListener('touchend', onTouchEnd, { passive: true });
    return () => {
      scrollEl.removeEventListener('touchstart', onTouchStart);
      scrollEl.removeEventListener('touchmove', onTouchMove);
      scrollEl.removeEventListener('touchend', onTouchEnd);
    };
  }, [pullDistance, loadActiveFeed]);

  const rankedPosts = getRankedFeedPosts();
  const sliceStart = reverseOrder ? Math.max(0, rankedPosts.length - visibleCount) : 0;
  const visiblePosts = reverseOrder
    ? rankedPosts.slice(sliceStart)
    : rankedPosts.slice(0, visibleCount);
  const rankedPostsRef = useRef(rankedPosts);
  rankedPostsRef.current = rankedPosts;
  const openReelAt = useCallback<FeedRowProps['onOpen']>(
    (index, slideIdx, viewMode) => openReel(rankedPostsRef.current, index, undefined, slideIdx, viewMode),
    [openReel],
  );
  const isSplitDesktop = settings.layoutMode === 'split';
  const isBroadsheet = settings.layoutMode === 'broadsheet';
  const isShowcase = settings.layoutMode === 'showcase';

  // True In-Place Scroll Anchor Restoration after Reel exit, Reverse Scroll, or Read Sweep / Undo!
  useScrollAnchorRestore([rankedPosts.length, visiblePosts.length, reverseOrder]);

  const { criteria: filterCriteria, active: filterActive } = usePostFilter();
  usePublishFilterSource(rankedPosts, rankedPosts.length);
  const previousNav = navStack[navStack.length - 1] || null;

  const relatedSubs = useMemo(() => {
    if (!activeSubreddit || !settings.enableRelatedSubs) return [];
    return extractRelatedSubreddits(activeSubreddit, rankedPosts, account.subscribedSubs);
  }, [activeSubreddit, settings.enableRelatedSubs, rankedPosts, account.subscribedSubs]);

  const handleAddSubToActiveMulti = (rawSub: string) => {
    if (!activeMultiFeed) return;
    const clean = normalizeSubKey(rawSub);
    if (!clean) return;
    addSubToFeed(activeMultiFeed.id, clean);
    setMultiAddInput('');
    setMultiSuggestions([]);
    void loadActiveFeed(true);
  };

  const handleRemoveSubFromActiveMulti = (sub: string) => {
    if (!activeMultiFeed) return;
    if (activeMultiFeed.subreddits.length <= 1) return;
    const feedId = activeMultiFeed.id;
    const feedName = activeMultiFeed.name;
    removeSubFromFeed(feedId, sub);
    void loadActiveFeed(false);
    pushToast({
      message: `Removed r/${sub} from ${feedName}.`,
      tone: 'info',
      undoLabel: 'Undo',
      undoAction: () => {
        addSubToFeed(feedId, sub);
        void loadActiveFeed(true);
      },
    });
  };

  const autoloadSentinelRef = useInfiniteAutoload({
    enabled: !loadingFeed && visiblePosts.length > 0,
    loading: loadingMore || filterScanning,
    thresholdPx: reverseOrder ? 1800 : 2400,
    itemCount: visiblePosts.length,
    direction: reverseOrder ? 'top' : 'bottom',
    onLoadMore: () => {
      if (filterActive) {
        return loadMorePosts().then(() => pumpFilteredPosts({ forceMore: true }));
      }
      return loadMorePosts();
    },
  });

  // Automatically deep-scan additional pages & fresh sort-aligned matches whenever a filter is active
  // so filtering for "comics" or specific title words always populates a real scrollable feed!
  useEffect(() => {
    const canSearch = buildFilterSupplementQuery(filterCriteria) !== null;
    if (!filterActive || (loadingFeed && !canSearch)) return;
    const timer = window.setTimeout(() => {
      void pumpFilteredPosts();
    }, 360);
    return () => window.clearTimeout(timer);
  }, [
    filterActive,
    filterCriteria,
    activeSubreddit,
    activeFeedId,
    loadingFeed,
    pumpFilteredPosts,
  ]);

  // Proactively batch-warm upcoming videos (RedGIFs, Streamable, Reddit audio, HLS manifests) & images
  const visiblePostsRef = useRef(visiblePosts);
  visiblePostsRef.current = visiblePosts;

  useEffect(() => {
    const upcoming = visiblePosts.slice(0, 12);
    if (upcoming.length === 0) return;
    let cancelled = false;
    const warm = () => {
      if (cancelled) return;
      void getMediaAccelerator().warmPostsMedia(upcoming, settings.mediaQuality || 'max', {
        preferOriginal: settings.preferOriginalImages,
        maxHlsWarm: 4,
        maxFullImages: 6,
      });
      for (const p of upcoming.slice(0, 6)) {
        const candidate =
          p.video?.posterUrl ||
          p.embed?.posterUrl ||
          p.gallery?.[0]?.url ||
          p.imageUrl ||
          p.thumbnailUrl;
        if (candidate) void preloadImageUrl(candidate);
      }
    };
    const timer = window.setTimeout(warm, 30);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [
    visiblePosts.length,
    activeFeedId,
    activeSubreddit,
    settings.mediaQuality,
    settings.preferOriginalImages,
  ]);

  // Continuous look-ahead scroll warming: pre-resolve next 10 posts below the current scroll position
  useEffect(() => {
    const scrollEl = document.getElementById('viewer-main-scroll');
    if (!scrollEl) return;
    let rafTimer: number | null = null;
    const onScroll = () => {
      if (rafTimer !== null) return;
      rafTimer = window.setTimeout(() => {
        rafTimer = null;
        const posts = visiblePostsRef.current;
        if (posts.length === 0) return;
        const maxScroll = Math.max(1, scrollEl.scrollHeight - scrollEl.clientHeight);
        const ratio = Math.min(1, Math.max(0, scrollEl.scrollTop / maxScroll));
        const approxIdx = Math.floor(ratio * posts.length);
        const slice = posts.slice(approxIdx, approxIdx + 10);
        if (slice.length > 0) {
          void getMediaAccelerator().warmPostsMedia(slice, settings.mediaQuality || 'max', {
            preferOriginal: settings.preferOriginalImages,
            maxHlsWarm: 3,
            maxFullImages: 4,
          });
        }
      }, 180);
    };
    scrollEl.addEventListener('scroll', onScroll, { passive: true });
    return () => {
      scrollEl.removeEventListener('scroll', onScroll);
      if (rafTimer !== null) window.clearTimeout(rafTimer);
    };
  }, [settings.mediaQuality, settings.preferOriginalImages]);

  useEffect(() => {
    if (!activeSubreddit || loadingFeed) return;
    const timer = window.setTimeout(() => void loadSubFlairs(activeSubreddit), 600);
    return () => window.clearTimeout(timer);
  }, [activeSubreddit, loadingFeed, loadSubFlairs]);

  const activeFeedSubs = useMemo(
    () => (activeSubreddit ? [activeSubreddit] : getActiveSubreddits()),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [activeSubreddit, activeFeedId, feeds, account.subscribedSubs],
  );

  const coverage = useMemo(
    () => coverageOf(activeFeedSubs, { postsBySub, pendingSubs, errorsBySub }, sortMode, timeWindow),
    [activeFeedSubs, postsBySub, pendingSubs, errorsBySub, sortMode, timeWindow],
  );
  const totalSubsCount = coverage.total;
  const sampling = samplingAll && pendingSubs.length > 0;
  const [missingOpen, setMissingOpen] = useState(false);
  const isRateLimitPaused =
    backgroundSamplingPausedUntil !== null && backgroundSamplingPausedUntil > Date.now();

  const isJoined =
    activeSubreddit && account.subscribedSubs.includes(normalizeSubKey(activeSubreddit));

  const editionTitle = activeSubreddit
    ? `r/${activeSubreddit}`
    : activeFeedId === 'reddit-home'
      ? 'Home Edition'
      : activeFeedId === 'global-popular'
        ? 'Popular Edition'
        : activeFeedId === 'global-all'
          ? 'All Reddit Edition'
          : resolveGroupOrComboName(activeFeedId, feeds, feedGroups) ||
            feeds.find((f) => f.id === activeFeedId)?.name ||
            'Viewer Edition';

  const containerClass =
    settings.layoutMode === 'gallery'
      ? 'max-w-[1380px] mx-auto px-3 md:px-6 py-4 space-y-4'
      : settings.layoutMode === 'autofit'
        ? 'w-full mx-auto px-0 py-2 md:py-3 space-y-4'
        : isBroadsheet
        ? 'max-w-[1100px] mx-auto px-4 md:px-8 py-5 space-y-6'
        : isShowcase
          ? 'max-w-[700px] mx-auto px-2 sm:px-4 py-4 space-y-5'
          : isSplitDesktop
            ? 'px-3 md:px-4 py-4 space-y-3'
            : 'max-w-[780px] mx-auto px-2.5 md:px-5 py-4 space-y-4';

  const rowsClass =
    settings.layoutMode === 'gallery'
      ? 'grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-3.5'
      : isBroadsheet
        ? 'grid grid-cols-1 md:grid-cols-2 gap-x-8 gap-y-6'
        : isShowcase
          ? 'space-y-5'
          : settings.layoutMode === 'compact'
            ? 'rounded-xl border overflow-hidden'
            : settings.feedDensity === 'seamless'
              ? 'space-y-2.5'
              : 'space-y-4';
  const rowLayout: LayoutMode = isSplitDesktop ? 'compact' : settings.layoutMode;

  const feedColumn = (
    <div className={containerClass}>
      {/* Mobile Pull-to-Refresh Indicator */}
      {pullDistance > 10 && (
        <div
          className="md:hidden flex items-center justify-center gap-2 text-xs font-medium overflow-hidden transition-all"
          style={{
            height: `${Math.min(44, pullDistance * 0.6)}px`,
            color: pullDistance >= 54 ? 'var(--accent)' : 'var(--text-muted)',
          }}
        >
          <RefreshCw
            className={`w-3.5 h-3.5 transition-transform ${pullDistance >= 54 ? 'rotate-180' : ''}`}
          />
          <span>{pullDistance >= 54 ? 'Release to refresh' : 'Pull to refresh'}</span>
        </div>
      )}

      {/* Broadsheet Editorial Masthead */}
      {isBroadsheet && !activeSubreddit && (
        <header
          className="pb-3 border-b-2 flex items-end justify-between gap-3"
          style={{ borderColor: 'var(--text-primary)' }}
        >
          <div>
            <div
              className="text-[11px] font-mono-tabular uppercase tracking-widest"
              style={{ color: 'var(--text-muted)' }}
            >
              {new Date().toLocaleDateString(undefined, {
                weekday: 'long',
                month: 'long',
                day: 'numeric',
              })}
            </div>
            <h1
              className="font-editorial text-2xl sm:text-3xl font-bold tracking-tight mt-0.5"
              style={{ color: 'var(--text-primary)' }}
            >
              {editionTitle}
            </h1>
          </div>
          <span
            className="text-xs font-mono-tabular shrink-0 pb-1"
            style={{ color: 'var(--text-secondary)' }}
          >
            {rankedPosts.length} stories
          </span>
        </header>
      )}

      {/* Group or Multi-Browse Header */}
      {activeGroupInfo && (
        <section
          data-testid="feed-group-header-panel"
          className="p-3.5 rounded-2xl border space-y-2.5"
          style={{
            backgroundColor: 'var(--bg-surface)',
            borderColor: 'var(--border-subtle)',
          }}
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="min-w-0 flex items-center gap-2">
              <Layers className="w-4 h-4 shrink-0" style={{ color: 'var(--accent)' }} />
              <h2
                className="font-display text-sm sm:text-base font-bold truncate"
                style={{ color: 'var(--text-primary)' }}
              >
                {activeGroupInfo.name}
              </h2>
              <span
                className="font-mono-tabular text-[11px] shrink-0"
                style={{ color: 'var(--text-muted)' }}
              >
                {activeGroupInfo.resolvedFeeds.length}{' '}
                {activeGroupInfo.resolvedFeeds.length === 1 ? 'feed' : 'feeds'} ·{' '}
                {activeGroupInfo.subreddits.length}{' '}
                {activeGroupInfo.subreddits.length === 1 ? 'sub' : 'subs'}
              </span>
            </div>
            {activeGroupInfo.isCombo && (
              savingComboName !== null ? (
                <form
                  onSubmit={(e) => {
                    e.preventDefault();
                    const created = createFeedGroup(savingComboName, activeGroupInfo.comboIds);
                    setSavingComboName(null);
                    if (created) selectFeed(created.id);
                  }}
                  className="flex items-center gap-1.5"
                >
                  <input
                    type="text"
                    value={savingComboName}
                    onChange={(e) => setSavingComboName(e.target.value)}
                    placeholder="Group name…"
                    aria-label="Save combined feeds as group"
                    autoFocus
                    className="w-36 px-2 py-1 text-xs rounded-lg border bg-transparent"
                    style={{ borderColor: 'var(--border-strong)', color: 'var(--text-primary)' }}
                  />
                  <button
                    type="submit"
                    disabled={!savingComboName.trim()}
                    className="px-2.5 py-1 rounded-lg text-xs font-semibold disabled:opacity-40"
                    style={{ backgroundColor: 'var(--accent)', color: 'var(--accent-fg)' }}
                  >
                    Save
                  </button>
                  <button
                    type="button"
                    onClick={() => setSavingComboName(null)}
                    aria-label="Cancel saving group"
                    className="p-1 rounded hover:bg-[var(--bg-hover)]"
                    style={{ color: 'var(--text-muted)' }}
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                </form>
              ) : (
                <button
                  type="button"
                  onClick={() => setSavingComboName(activeGroupInfo.name)}
                  data-testid="save-combo-as-group-btn"
                  className="px-2.5 py-1 rounded-lg border text-xs font-medium hover:bg-[var(--bg-hover)]"
                  style={{ borderColor: 'var(--border-strong)', color: 'var(--text-secondary)' }}
                >
                  Save as group
                </button>
              )
            )}
          </div>
          {activeGroupInfo.resolvedFeeds.length > 0 ? (
            <div className="flex flex-wrap items-center gap-1.5">
              {activeGroupInfo.resolvedFeeds.map((f) => (
                <AppLink
                  key={f.id}
                  to={feedPath(f.id)}
                  onClick={() => selectFeed(f.id)}
                  className="px-2.5 py-1 rounded-lg border text-xs font-medium hover:underline"
                  style={{
                    backgroundColor: 'var(--bg-elevated)',
                    borderColor: 'var(--border-subtle)',
                    color: 'var(--text-primary)',
                  }}
                >
                  {f.name}
                  <span className="ml-1.5 font-mono-tabular text-[10.5px]" style={{ color: 'var(--text-muted)' }}>
                    {f.subreddits.length}
                  </span>
                </AppLink>
              ))}
            </div>
          ) : (
            <p className="text-xs" style={{ color: 'var(--text-muted)' }}>
              {activeGroupInfo.missingFeedIds.length > 0
                ? 'Waiting for member feeds to load, or they were removed.'
                : 'This group has no feeds yet. Add feeds from the sidebar.'}
            </p>
          )}
        </section>
      )}

      {/* Multireddit & Custom Feed Subreddits Viewer + Live Editor */}
      {activeMultiFeed && (
        <section
          data-testid="multireddit-header-panel"
          className="p-3.5 rounded-2xl border space-y-3"
          style={{
            backgroundColor: 'var(--bg-surface)',
            borderColor: 'var(--border-subtle)',
          }}
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="min-w-0 flex items-center gap-2 flex-1">
              <Layers className="w-4 h-4 shrink-0" style={{ color: 'var(--accent)' }} />
              {renamingActiveFeed ? (
                <form
                  onSubmit={(e) => {
                    e.preventDefault();
                    const next = renameActiveText.trim();
                    if (!next) return;
                    setRenamingActiveFeed(false);
                    void renameFeed(activeMultiFeed.id, next);
                  }}
                  className="flex items-center gap-1.5 flex-1 min-w-0"
                >
                  <input
                    type="text"
                    value={renameActiveText}
                    onChange={(e) => setRenameActiveText(e.target.value)}
                    aria-label="New feed name"
                    autoFocus
                    className="flex-1 min-w-0 max-w-[220px] px-2 py-1 text-xs rounded-lg border bg-transparent"
                    style={{ borderColor: 'var(--border-strong)', color: 'var(--text-primary)' }}
                  />
                  <button
                    type="submit"
                    aria-label="Save feed name"
                    className="min-h-[30px] min-w-[30px] flex items-center justify-center rounded-lg border hover:bg-[var(--bg-hover)]"
                    style={{ borderColor: 'var(--accent)', color: 'var(--accent)' }}
                  >
                    <Check className="w-3.5 h-3.5" />
                  </button>
                  <button
                    type="button"
                    onClick={() => setRenamingActiveFeed(false)}
                    aria-label="Cancel rename"
                    className="min-h-[30px] min-w-[30px] flex items-center justify-center rounded-lg border hover:bg-[var(--bg-hover)]"
                    style={{ borderColor: 'var(--border-subtle)', color: 'var(--text-muted)' }}
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                </form>
              ) : (
                <>
                  <h2
                    className="font-display text-sm sm:text-base font-bold truncate"
                    style={{ color: 'var(--text-primary)' }}
                  >
                    {activeMultiFeed.name}
                  </h2>
                  <span
                    className="font-mono-tabular text-[11px] shrink-0"
                    style={{ color: 'var(--text-muted)' }}
                  >
                    {activeMultiFeed.subreddits.length}{' '}
                    {activeMultiFeed.subreddits.length === 1 ? 'sub' : 'subs'}
                  </span>
                  {activeMultiFeed.kind === 'multi' && (
                    <span
                      className="hidden sm:inline text-[10.5px] font-medium px-1.5 py-0.5 rounded border shrink-0"
                      style={{
                        borderColor: 'var(--border-subtle)',
                        color: 'var(--text-muted)',
                      }}
                    >
                      {account.connected ? 'Two-way Reddit sync' : 'Reddit disconnected'}
                    </span>
                  )}
                </>
              )}
            </div>

            <div className="flex items-center gap-1.5 shrink-0">
              {!renamingActiveFeed && (
                <>
                  <button
                    type="button"
                    disabled={activeMultiFeed.kind === 'multi' && !account.connected}
                    onClick={() => {
                      setConfirmDeleteActive(false);
                      setRenameActiveText(activeMultiFeed.name);
                      setRenamingActiveFeed(true);
                    }}
                    title={
                      activeMultiFeed.kind === 'multi' && !account.connected
                        ? 'Connect Reddit to rename synced multireddits'
                        : `Rename ${activeMultiFeed.name}`
                    }
                    aria-label={`Rename ${activeMultiFeed.name}`}
                    className="min-h-[30px] min-w-[30px] flex items-center justify-center rounded-lg border hover:bg-[var(--bg-hover)] disabled:opacity-40"
                    style={{ borderColor: 'var(--border-subtle)', color: 'var(--text-secondary)' }}
                  >
                    <Pencil className="w-3.5 h-3.5" />
                  </button>
                  <button
                    type="button"
                    disabled={activeMultiFeed.kind === 'multi' && !account.connected}
                    onClick={() => {
                      if (activeMultiFeed.kind === 'multi') {
                        setConfirmDeleteActive((v) => !v);
                      } else {
                        void deleteCustomFeed(activeMultiFeed.id);
                      }
                    }}
                    title={
                      activeMultiFeed.kind === 'multi' && !account.connected
                        ? 'Connect Reddit to delete synced multireddits'
                        : `Delete ${activeMultiFeed.name}`
                    }
                    aria-label={`Delete ${activeMultiFeed.name}`}
                    className="min-h-[30px] min-w-[30px] flex items-center justify-center rounded-lg border hover:bg-[var(--bg-hover)] disabled:opacity-40"
                    style={{ borderColor: 'var(--border-subtle)', color: 'var(--text-secondary)' }}
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </>
              )}
              <button
                type="button"
                onClick={() => setMultiPanelOpen((v) => !v)}
                data-testid="multireddit-toggle-btn"
                className="px-2.5 py-1 rounded-lg border text-xs font-medium flex items-center gap-1 hover:bg-[var(--bg-hover)] shrink-0"
                style={{ borderColor: 'var(--border-subtle)', color: 'var(--text-secondary)' }}
              >
                <span>{multiPanelOpen ? 'Hide subs' : 'View / Edit subs'}</span>
                {multiPanelOpen ? (
                  <ChevronUp className="w-3.5 h-3.5" />
                ) : (
                  <ChevronDown className="w-3.5 h-3.5" />
                )}
              </button>
            </div>
          </div>

          {confirmDeleteActive && activeMultiFeed.kind === 'multi' && (
            <div
              className="p-2.5 rounded-xl border text-xs flex flex-wrap items-center justify-between gap-2"
              style={{
                backgroundColor: 'var(--bg-elevated)',
                borderColor: 'var(--border-strong)',
                color: 'var(--text-secondary)',
              }}
            >
              <span>
                Delete <strong style={{ color: 'var(--text-primary)' }}>{activeMultiFeed.name}</strong>? This will also delete it from your Reddit account.
              </span>
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => {
                    setConfirmDeleteActive(false);
                    void deleteCustomFeed(activeMultiFeed.id);
                  }}
                  className="px-3 py-1 rounded-lg text-xs font-semibold"
                  style={{ backgroundColor: '#DC2626', color: '#FFFFFF' }}
                >
                  Delete from Reddit
                </button>
                <button
                  type="button"
                  onClick={() => setConfirmDeleteActive(false)}
                  className="px-2.5 py-1 rounded-lg text-xs hover:bg-[var(--bg-hover)]"
                  style={{ color: 'var(--text-secondary)' }}
                >
                  Cancel
                </button>
              </div>
            </div>
          )}

          {multiPanelOpen && (
            <div className="space-y-2.5 pt-2 border-t" style={{ borderColor: 'var(--border-subtle)' }}>
              {/* Clickable + Removable Subreddit Chips */}
              <div className="flex flex-wrap items-center gap-1.5" data-testid="multireddit-sub-list">
                {activeMultiFeed.subreddits.map((sub) => (
                  <div
                    key={sub}
                    className="inline-flex items-center rounded-lg border overflow-hidden text-xs"
                    style={{
                      backgroundColor: 'var(--bg-elevated)',
                      borderColor: 'var(--border-subtle)',
                    }}
                  >
                    <AppLink
                      data-prefetch-sub={sub}
                  to={subPath(sub)}
                  onClick={() => openSubreddit(sub)}
                      className="px-2.5 py-1 font-medium hover:underline"
                      style={{ color: 'var(--text-primary)' }}
                      title={`Open r/${sub}`}
                    >
                      r/{sub}
                    </AppLink>
                    {activeMultiFeed.subreddits.length > 1 && (
                      <button
                        type="button"
                        onClick={() => handleRemoveSubFromActiveMulti(sub)}
                        aria-label={`Remove r/${sub} from ${activeMultiFeed.name}`}
                        title={`Remove r/${sub}`}
                        className="px-1.5 py-1 border-l hover:bg-red-500/20 hover:text-red-400 transition-colors"
                        style={{
                          borderColor: 'var(--border-subtle)',
                          color: 'var(--text-muted)',
                        }}
                      >
                        <X className="w-3 h-3" />
                      </button>
                    )}
                  </div>
                ))}
              </div>

              {/* Inline Add Subreddit Input with Live Autocomplete */}
              <div className="relative max-w-[380px]">
                <form
                  onSubmit={(e) => {
                    e.preventDefault();
                    handleAddSubToActiveMulti(multiAddInput);
                  }}
                  className="flex items-center gap-1.5"
                >
                  <div
                    className="flex-1 flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border"
                    style={{
                      backgroundColor: 'var(--bg-elevated)',
                      borderColor: 'var(--border-subtle)',
                    }}
                  >
                    <Plus className="w-3.5 h-3.5 shrink-0" style={{ color: 'var(--text-muted)' }} />
                    <input
                      type="text"
                      value={multiAddInput}
                      onChange={(e) => setMultiAddInput(e.target.value)}
                      placeholder="Add subreddit to this feed (e.g. pics)..."
                      aria-label="Add subreddit to multireddit"
                      data-testid="multireddit-add-input"
                      className="flex-1 min-w-0 bg-transparent text-xs focus:outline-none"
                      style={{ color: 'var(--text-primary)' }}
                    />
                  </div>
                  <button
                    type="submit"
                    disabled={!multiAddInput.trim()}
                    data-testid="multireddit-add-btn"
                    className="px-3 py-1.5 rounded-lg text-xs font-semibold disabled:opacity-40"
                    style={{
                      backgroundColor: 'var(--accent)',
                      color: 'var(--accent-fg)',
                    }}
                  >
                    Add
                  </button>
                </form>

                {multiSuggestions.length > 0 && (
                  <div
                    className="absolute left-0 right-0 mt-1 rounded-xl border shadow-xl z-20 py-1 overflow-hidden"
                    style={{
                      backgroundColor: 'var(--bg-surface)',
                      borderColor: 'var(--border-strong)',
                    }}
                  >
                    {multiSuggestions.map((s) => (
                      <button
                        key={s.name}
                        type="button"
                        onClick={() => handleAddSubToActiveMulti(s.name)}
                        className="w-full px-3 py-1.5 text-left text-xs flex items-center justify-between gap-2 hover:bg-[var(--bg-hover)]"
                        style={{ color: 'var(--text-primary)' }}
                      >
                        <span className="truncate font-medium">r/{s.name}</span>
                        <span
                          className="font-mono-tabular text-[10.5px] shrink-0"
                          style={{ color: 'var(--text-muted)' }}
                        >
                          {s.subscribers ? `${s.subscribers.toLocaleString()} members` : 'Add'}
                        </span>
                      </button>
                    ))}
                  </div>
                )}
              </div>
            </div>
          )}
        </section>
      )}

      {/* Single-Subreddit Header Banner */}
      {activeSubreddit && (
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
                {previousNav ? (
                  <button
                    type="button"
                    onClick={() => navigateBack()}
                    data-testid="subreddit-back-btn"
                    className="inline-flex items-center gap-1.5 text-xs font-semibold hover:underline"
                    style={{ color: 'var(--accent)' }}
                  >
                    <ArrowLeft className="w-3.5 h-3.5" />
                    <span>Back to {formatNavEntryLabel(previousNav)}</span>
                  </button>
                ) : returnToSearch && searchView.query ? (
                  <button
                    type="button"
                    onClick={() => setSection('search')}
                    className="inline-flex items-center gap-1 text-xs font-semibold hover:underline"
                    style={{ color: 'var(--accent)' }}
                  >
                    <ArrowLeft className="w-3.5 h-3.5" />
                    <span>Back to search "{searchView.query}"</span>
                  </button>
                ) : null}
                {navStack.length > 1 && (
                  <span className="text-[11px] font-mono-tabular" style={{ color: 'var(--text-muted)' }}>
                    {navStack.length} in history
                  </span>
                )}
                {(!previousNav || previousNav.kind !== 'feed' || previousNav.subreddit !== null) && (
                  <AppLink
                    to={feedPath(activeFeedId)}
                    onClick={() => selectFeed(activeFeedId)}
                    className="inline-flex items-center gap-1 text-xs hover:underline"
                    style={{ color: 'var(--text-muted)' }}
                  >
                    <span>Home feed</span>
                  </AppLink>
                )}
              </div>
              <h2
                className={`${isBroadsheet ? 'font-editorial text-2xl' : 'font-display text-lg'} font-bold`}
                style={{ color: 'var(--text-primary)' }}
              >
                r/{activeSubredditAbout?.name || activeSubreddit}
              </h2>
              {activeSubredditAbout && (
                <div className="text-xs font-mono-tabular" style={{ color: 'var(--text-muted)' }}>
                  {activeSubredditAbout.subscribers.toLocaleString()} members
                  {activeSubredditAbout.activeUsers > 0 &&
                    ` · ${activeSubredditAbout.activeUsers.toLocaleString()} online`}
                </div>
              )}
              {activeSubredditAbout?.publicDescription && (
                <p className="text-xs max-w-[68ch] leading-relaxed pt-0.5" style={{ color: 'var(--text-secondary)' }}>
                  {activeSubredditAbout.publicDescription}
                </p>
              )}
            </div>

            <div className="flex items-center gap-2 shrink-0">
              <button
                type="button"
                onClick={() => openAddToFeedPicker(activeSubreddit)}
                data-testid="sub-header-add-feed-btn"
                title={`Add r/${activeSubreddit} to a feed or multireddit`}
                className="px-3 py-1.5 rounded-lg border text-xs font-medium flex items-center gap-1.5 hover:bg-[var(--bg-hover)]"
                style={{ borderColor: 'var(--border-strong)', color: 'var(--text-primary)' }}
              >
                <FolderPlus className="w-3.5 h-3.5" />
                <span>+ Feed</span>
              </button>
              <button
                type="button"
                onClick={() => toggleSubscribe(activeSubreddit)}
                className="px-3.5 py-1.5 rounded-lg text-xs font-semibold flex items-center gap-1.5"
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

          {/* Direct Inline Search Inside This Subreddit -> Opens Full-Page Tabbed Search View */}
          <form
            onSubmit={(e) => {
              e.preventDefault();
              const cleanQ = inlineSubSearch.trim();
              if (cleanQ) {
                executeFullSearch({
                  query: cleanQ,
                  scope: 'subreddit',
                  targetSub: activeSubreddit,
                  tab: 'posts',
                });
                setInlineSubSearch('');
              } else {
                openSearch({
                  mode: 'subreddit',
                  subreddit: activeSubreddit,
                });
              }
            }}
            className="flex items-center gap-2 pt-0.5"
          >
            <div
              className="flex-1 flex items-center gap-2 px-3 py-1.5 rounded-xl border"
              style={{
                backgroundColor: 'var(--bg-elevated)',
                borderColor: 'var(--border-subtle)',
              }}
            >
              <Search className="w-3.5 h-3.5 shrink-0" style={{ color: 'var(--text-muted)' }} />
              <input
                type="text"
                value={inlineSubSearch}
                onChange={(e) => setInlineSubSearch(e.target.value)}
                placeholder={`Search within r/${activeSubredditAbout?.name || activeSubreddit}...`}
                aria-label={`Search within r/${activeSubreddit}`}
                className="flex-1 min-w-0 bg-transparent text-xs focus:outline-none"
                style={{ color: 'var(--text-primary)' }}
              />
            </div>
            <button
              type="submit"
              className="px-3 py-1.5 rounded-xl border text-xs font-semibold shrink-0 hover:bg-[var(--bg-hover)]"
              style={{
                borderColor: 'var(--border-strong)',
                color: 'var(--text-primary)',
              }}
            >
              Search
            </button>
          </form>

          {/* Related Subreddits Discovery Strip */}
          {relatedSubs.length > 0 && (
            <div
              className="pt-2 border-t flex items-center gap-1.5 flex-wrap text-xs"
              style={{ borderColor: 'var(--border-subtle)' }}
            >
              <span
                className="inline-flex items-center gap-1 text-[11px] font-medium shrink-0 mr-1"
                style={{ color: 'var(--text-muted)' }}
              >
                <Compass className="w-3 h-3" />
                <span>Related:</span>
              </span>
              {relatedSubs.map((sub) => (
                <AppLink
                  key={sub}
                  data-prefetch-sub={sub}
                  to={subPath(sub)}
                  onClick={() => openSubreddit(sub)}
                  className="px-2 py-0.5 rounded-md border text-[11px] font-medium hover:bg-[var(--bg-hover)]"
                  style={{ borderColor: 'var(--border-subtle)', color: 'var(--text-secondary)' }}
                >
                  r/{sub}
                </AppLink>
              ))}
            </div>
          )}
        </section>
      )}

      {/* Multi-Sub Sampling Status, Pending Communities Banner & Order Reset Strip */}
      {!activeSubreddit &&
        (totalSubsCount > 1 ||
          pendingNewCommunitiesCount > 0 ||
          algorithm === 'round-robin' ||
          algorithm === 'random') && (
          <div
            data-testid="algo-reset-strip"
            className="px-3 py-1.5 rounded-xl border flex flex-wrap items-center justify-between gap-2 text-xs"
            style={{
              backgroundColor: 'var(--bg-surface)',
              borderColor: 'var(--border-subtle)',
              color: 'var(--text-secondary)',
            }}
          >
            <div className="flex items-center flex-wrap gap-x-2 gap-y-1 min-w-0">
              <strong style={{ color: 'var(--text-primary)' }}>{ALGORITHM_META[algorithm].label}</strong>
              {totalSubsCount > 1 && (
                <span className="font-mono-tabular text-[11px]" style={{ color: 'var(--text-muted)' }}>
                  {sampling
                    ? `Sampling ${coverage.checked} / ${totalSubsCount} communities…`
                    : coverage.checked === totalSubsCount
                      ? `All ${totalSubsCount} communities checked`
                      : `${coverage.checked} of ${totalSubsCount} communities checked`}
                </span>
              )}
              {totalSubsCount > 1 && !sampling && coverage.missing.length > 0 && (
                <button
                  type="button"
                  data-testid="feed-missing-toggle"
                  aria-expanded={missingOpen}
                  onClick={() => setMissingOpen((v) => !v)}
                  className="text-[11px] flex items-center gap-0.5 underline-offset-2 hover:underline"
                  style={{ color: 'var(--text-secondary)' }}
                >
                  <span>{coverage.missing.length} without posts</span>
                  <ChevronDown className={`w-3 h-3 transition-transform ${missingOpen ? 'rotate-180' : ''}`} />
                </button>
              )}
              {(algorithm === 'round-robin' || algorithm === 'random') && (
                <span className="text-[11px]" style={{ color: 'var(--text-muted)' }}>
                  · order locked until reset
                </span>
              )}
              {isRateLimitPaused && (
                <span className="text-[11px]" style={{ color: 'var(--text-muted)' }}>
                  {backgroundSamplingPausedUntil! - Date.now() > 60_000
                    ? `· Reddit's limit reached, goes on by itself at ${new Date(backgroundSamplingPausedUntil!).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}`
                    : `· Reddit's limit reached, goes on by itself in a moment`}
                </span>
              )}
            </div>

            <div className="flex items-center gap-1.5 shrink-0 flex-wrap">
              {pendingNewCommunitiesCount > 0 && (
                <button
                  type="button"
                  data-testid="apply-new-communities-btn"
                  onClick={() => applyPendingNewCommunities()}
                  title="New communities already take their place further down. This puts the whole feed in order again, from the top."
                  className="px-2.5 py-1 rounded-lg text-[11px] font-semibold flex items-center gap-1"
                  style={{ backgroundColor: 'var(--accent)', color: 'var(--accent-fg)' }}
                >
                  <RefreshCw className="w-3 h-3" />
                  <span>
                    +{pendingNewCommunitiesCount}{' '}
                    {pendingNewCommunitiesCount === 1 ? 'community' : 'communities'} ready · Refresh order
                  </span>
                </button>
              )}

              {sampling ? (
                <button
                  type="button"
                  data-testid="feed-stop-sampling-btn"
                  onClick={() => stopSamplingAll()}
                  className="px-2.5 py-1 rounded-lg border text-[11px] font-medium flex items-center gap-1 hover:bg-[var(--bg-hover)]"
                  style={{ borderColor: 'var(--border-strong)', color: 'var(--text-primary)' }}
                >
                  <RefreshCw className="w-3 h-3 animate-spin" style={{ color: 'var(--accent)' }} />
                  <span>Stop</span>
                </button>
              ) : (
                pendingSubs.length > 0 && (
                  <>
                    <button
                      type="button"
                      data-testid="feed-sample-all-btn"
                      disabled={feedRefreshing}
                      onClick={() => void sampleAllCommunities()}
                      className="px-2.5 py-1 rounded-lg text-[11px] font-semibold flex items-center gap-1 disabled:opacity-50"
                      style={{ backgroundColor: 'var(--accent)', color: 'var(--accent-fg)' }}
                    >
                      <RefreshCw className={`w-3 h-3 ${feedRefreshing ? 'animate-spin' : ''}`} />
                      <span>Sample all ({pendingSubs.length})</span>
                    </button>
                    <button
                      type="button"
                      data-testid="feed-sample-more-btn"
                      disabled={feedRefreshing}
                      onClick={() => void sampleMoreCommunities()}
                      className="px-2.5 py-1 rounded-lg border text-[11px] font-medium flex items-center gap-1 hover:bg-[var(--bg-hover)] disabled:opacity-50"
                      style={{ borderColor: 'var(--border-strong)', color: 'var(--text-primary)' }}
                    >
                      <span>+24</span>
                    </button>
                  </>
                )
              )}

              {!sampling && missingOpen && coverage.missing.length > 0 && (
                <button
                  type="button"
                  data-testid="feed-retry-failed-btn"
                  onClick={() => void retryFailedCommunities()}
                  className="px-2.5 py-1 rounded-lg border text-[11px] font-medium flex items-center gap-1 hover:bg-[var(--bg-hover)]"
                  style={{ borderColor: 'var(--border-strong)', color: 'var(--text-secondary)' }}
                >
                  <RefreshCw className="w-3 h-3" />
                  <span>Check again</span>
                </button>
              )}

              {(sortMode === 'best' ||
                sortMode === 'top' ||
                sortMode === 'hot' ||
                sortMode === 'controversial') &&
                (algorithm === 'round-robin' || algorithm === 'random') && (
                  <button
                    type="button"
                    data-testid="feed-reset-algo-btn"
                    onClick={() => resetAlgorithmOrder()}
                    className="px-2.5 py-1 rounded-lg border text-[11px] font-semibold flex items-center gap-1 hover:bg-[var(--bg-hover)] shrink-0"
                    style={{ borderColor: 'var(--accent)', color: 'var(--accent)' }}
                  >
                    <RotateCcw className="w-3 h-3" />
                    <span>Reset order</span>
                  </button>
                )}
            </div>

            {sampling && (
              <div
                role="progressbar"
                aria-label="Communities sampled"
                aria-valuemin={0}
                aria-valuemax={totalSubsCount}
                aria-valuenow={coverage.checked}
                className="basis-full h-0.5 rounded-full overflow-hidden"
                style={{ backgroundColor: 'var(--border-subtle)' }}
              >
                <div
                  className="h-full w-full origin-left transition-transform duration-500 ease-out motion-reduce:transition-none"
                  style={{ backgroundColor: 'var(--accent)', transform: `scaleX(${coverage.checked / Math.max(1, totalSubsCount)})` }}
                />
              </div>
            )}

            {!sampling && missingOpen && coverage.missing.length > 0 && (
              <ul data-testid="feed-missing-list" className="basis-full flex flex-wrap gap-x-4 gap-y-1 pt-1 pb-0.5 max-h-40 overflow-y-auto">
                {coverage.missing.map(({ sub, reason }) => (
                  <li key={sub} className="text-[11px]" style={{ color: 'var(--text-muted)' }}>
                    <AppLink
                      to={subPath(sub)}
                      onClick={() => void openSubreddit(sub)}
                      className="font-medium hover:underline"
                      style={{ color: 'var(--text-primary)' }}
                    >
                      r/{sub}
                    </AppLink>{' '}
                    {reason}
                  </li>
                ))}
              </ul>
            )}
          </div>
        )}

      {/* Time-Window Continuity Reverse-Climb Banner (e.g., Top·Day -> Top·Month) */}
      {windowAnchor && settings.enableReverseScroll && !anchorClimbActive && (
        <div
          data-testid="window-anchor-banner"
          className="px-3.5 py-2.5 rounded-xl border flex flex-wrap items-center justify-between gap-2 text-xs"
          style={{
            backgroundColor: 'var(--accent-soft)',
            borderColor: 'var(--accent)',
            color: 'var(--text-primary)',
          }}
        >
          <div className="flex items-center gap-2 min-w-0">
            <ArrowUpDown className="w-4 h-4 shrink-0" style={{ color: 'var(--accent)' }} />
            <span className="truncate">
              Switched Top ({windowAnchor.fromWindow} → {windowAnchor.toWindow}). Climb backward from your previous top post up to #1?
            </span>
          </div>
          <div className="flex items-center gap-1.5 shrink-0">
            <button
              type="button"
              onClick={activateWindowAnchorClimb}
              className="px-3 py-1 rounded-lg text-xs font-semibold"
              style={{ backgroundColor: 'var(--accent)', color: 'var(--accent-fg)' }}
            >
              Climb to #1
            </button>
            <button
              type="button"
              onClick={dismissWindowAnchor}
              aria-label="Dismiss climb suggestion"
              className="p-1 rounded-md hover:bg-[var(--bg-hover)]"
              style={{ color: 'var(--text-secondary)' }}
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>
      )}

      <ActiveFilterLine />

      {/* Top Autoload Trigger & Control when Reverse Scroll is Active (scroll up loads earlier/lower posts seamlessly) */}
      {reverseOrder && visiblePosts.length > 0 && (
        <div
          className="px-3 py-2 rounded-xl border flex flex-wrap items-center justify-between gap-2"
          style={{ backgroundColor: 'var(--bg-surface)', borderColor: 'var(--border-subtle)' }}
        >
          <div ref={autoloadSentinelRef} className="sr-only" aria-hidden="true" />
          <span className="text-[11px] font-mono-tabular" style={{ color: 'var(--text-muted)' }}>
            Backwards scroll · scroll down toward #1, scroll up for more
          </span>
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={() => void loadMorePosts()}
              disabled={loadingMore || filterScanning}
              className="px-2.5 py-1 rounded-lg border text-xs font-medium hover:bg-[var(--bg-hover)] disabled:opacity-50"
              style={{ borderColor: 'var(--border-subtle)', color: 'var(--text-secondary)' }}
            >
              {loadingMore ? 'Loading...' : 'Load earlier'}
            </button>
            <button
              type="button"
              data-testid="feed-exit-reverse-btn"
              onClick={exitReverseScroll}
              className="px-2.5 py-1 rounded-lg text-xs font-semibold flex items-center gap-1"
              style={{ backgroundColor: 'var(--accent)', color: 'var(--accent-fg)' }}
            >
              <RotateCcw className="w-3 h-3" />
              <span>Exit backwards scroll</span>
            </button>
          </div>
        </div>
      )}

      {/* Feed Content */}
      {loadingFeed && visiblePosts.length === 0 ? (
        <div className="space-y-4">
          {[1, 2, 3].map((k) => (
            <div
              key={k}
              className="h-[300px] rounded-2xl border animate-pulse"
              style={{
                backgroundColor: 'var(--bg-surface)',
                borderColor: 'var(--border-subtle)',
              }}
            />
          ))}
        </div>
      ) : visiblePosts.length === 0 ? (
        <div
          className="p-10 rounded-2xl border text-center space-y-3"
          style={{
            backgroundColor: 'var(--bg-surface)',
            borderColor: 'var(--border-subtle)',
          }}
        >
          <p className="font-display text-base font-semibold" style={{ color: 'var(--text-primary)' }}>
            {filterScanning ? 'Scanning pages for matching posts...' : 'No matching posts in this view'}
          </p>
          <p className="text-xs" style={{ color: 'var(--text-muted)' }}>
            {filterActive
              ? 'We can scan deeper pages and recent subreddit matches, or you can relax the filter.'
              : 'Try adjusting your media filter, time window, or refreshing the feed.'}
          </p>
          {filterActive && (
            <div className="flex items-center justify-center gap-2 pt-1">
              <button
                type="button"
                onClick={() => void pumpFilteredPosts({ forceMore: true })}
                disabled={filterScanning}
                className="px-3.5 py-2 rounded-lg text-xs font-semibold disabled:opacity-50"
                style={{ backgroundColor: 'var(--accent)', color: 'var(--accent-fg)' }}
              >
                {filterScanning ? 'Scanning...' : 'Scan deeper pages'}
              </button>
              <button
                type="button"
                onClick={clearAllFilters}
                className="px-3.5 py-2 rounded-lg border text-xs font-medium hover:bg-[var(--bg-hover)]"
                style={{ borderColor: 'var(--border-strong)', color: 'var(--text-primary)' }}
              >
                Clear filter
              </button>
            </div>
          )}
        </div>
      ) : groupByFlair ? (
        <FlairGroupedSections
          posts={visiblePosts}
          renderGroupPosts={(groupPosts) => (
            <div
              className={rowsClass}
              style={
                settings.layoutMode === 'compact'
                  ? { borderColor: 'var(--border-subtle)', backgroundColor: 'var(--bg-surface)' }
                  : undefined
              }
            >
              {groupPosts.map((post) => {
                const idxInRanked = rankedPosts.findIndex((p) => p.fullName === post.fullName);
                const resolvedIdx = idxInRanked >= 0 ? idxInRanked : 0;
                return (
                  <FeedRow
                    key={post.fullName}
                    post={post}
                    index={resolvedIdx}
                    layoutMode={rowLayout}
                    isLead={false}
                    isSelected={isSplitDesktop && activeCommentsPost?.fullName === post.fullName}
                    onOpen={openReelAt}
                  />
                );
              })}
            </div>
          )}
        />
      ) : (
        <div
          className={rowsClass}
          style={
            settings.layoutMode === 'compact'
              ? { borderColor: 'var(--border-subtle)', backgroundColor: 'var(--bg-surface)' }
              : undefined
          }
        >
          {visiblePosts.map((post, idx) => (
            <FeedRow
              key={post.fullName}
              post={post}
              index={sliceStart + idx}
              layoutMode={rowLayout}
              isLead={isBroadsheet && idx === 0}
              isSelected={isSplitDesktop && activeCommentsPost?.fullName === post.fullName}
              onOpen={openReelAt}
            />
          ))}
        </div>
      )}

      {/* Predictive Infinite Autoload Sentinel + Subtle Mark Read Footer */}
      {visiblePosts.length > 0 && (
        <div className="pt-2 pb-10 flex flex-wrap items-center justify-between gap-3">
          {!reverseOrder && <div ref={autoloadSentinelRef} className="w-full h-1" aria-hidden="true" />}
          <button
            type="button"
            onClick={() => markVisibleRead(visiblePosts.map((p) => p.id))}
            className="px-3 py-1.5 rounded-lg border text-xs font-medium flex items-center gap-1.5 hover:bg-[var(--bg-hover)]"
            style={{ borderColor: 'var(--border-subtle)', color: 'var(--text-secondary)' }}
          >
            <CheckCheck className="w-3.5 h-3.5" />
            <span>Mark {visiblePosts.length} visible read</span>
          </button>

          <button
            type="button"
            onClick={() => {
              if (filterActive) {
                void loadMorePosts().then(() => pumpFilteredPosts({ forceMore: true }));
              } else {
                void loadMorePosts();
              }
            }}
            disabled={loadingMore || filterScanning}
            className="px-4 py-1.5 rounded-lg border text-xs font-medium hover:bg-[var(--bg-hover)] disabled:opacity-50"
            style={{ borderColor: 'var(--border-subtle)', color: 'var(--text-secondary)' }}
          >
            {loadingMore || filterScanning
              ? 'Loading...'
              : 'Load more'}
          </button>
        </div>
      )}

      {/* Non-intrusive Quick-Scroll & Time-Jump Modal (triggered from TopBar / Mobile Sheet — zero floating FABs!) */}
      {!isSplitDesktop && rankedPosts.length > 0 && (
        <QuickScrollScrubber
          posts={rankedPosts}
          hasMore
          onLoadMore={loadMorePosts}
          onEnsureVisibleIndex={(idx) => {
            if (reverseOrder) {
              const needed = rankedPosts.length - idx + 8;
              if (needed > visibleCount) {
                useViewerStore.setState({ visibleCount: Math.min(rankedPosts.length, needed) });
              }
            } else if (idx >= visibleCount) {
              useViewerStore.setState({ visibleCount: Math.max(visibleCount, idx + 8) });
            }
          }}
        />
      )}
    </div>
  );

  // Split Reader Mode (Desktop 2-Pane: Stream on Left + Live Thread Reader on Right)
  if (isSplitDesktop) {
    const selectedPost = activeCommentsPost || visiblePosts[0] || null;
    return (
      <div className="grid grid-cols-1 lg:grid-cols-[440px_1fr] h-[calc(100vh-52px)]">
        <div className="overflow-y-auto border-r" style={{ borderColor: 'var(--border-subtle)' }}>
          {feedColumn}
        </div>
        <div className="hidden lg:block h-full overflow-hidden">
          {selectedPost ? (
            <CommentsDrawer post={selectedPost} onClose={closeComments} embedded />
          ) : (
            <div className="h-full flex items-center justify-center text-xs" style={{ color: 'var(--text-muted)' }}>
              Select a post to read comments and media side-by-side.
            </div>
          )}
        </div>
      </div>
    );
  }

  return feedColumn;
}
