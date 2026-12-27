import React, { useEffect } from 'react';
import {
  ArrowUpDown,
  BookOpen,
  CheckSquare,
  ChevronsUpDown,
  Columns2,
  Eye,
  EyeOff,
  Filter,
  Flame,
  Grid2x2,
  Layers,
  LayoutList,
  Minus,
  Moon,
  Palette,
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
  Sparkles,
  Sun,
  Trophy,
  Volume2,
  VolumeX,
  X,
  Zap,
} from 'lucide-react';
import { useViewerStore } from '../store/viewerStore';
import { resolveGroupOrComboName } from '../core/feedGroups';
import {
  EXPERIENCE_PRESETS,
  type AutoFitDirection,
  type LayoutMode,
  type MediaQuality,
  type NsfwMode,
} from '../core/types';
import {
  DEFAULT_UI_SCALE,
  MAX_UI_SCALE,
  MIN_UI_SCALE,
  formatUiScalePercent,
  stepUiScale,
} from '../core/uiScale';
import {
  MAX_AUTOFIT_MARGIN_PX,
  MIN_AUTOFIT_MARGIN_PX,
  clampAutoFitMargin,
} from '../core/autoFit';
import { usePostFilter } from '../hooks/usePostFilter';
import { UndoRedoButtons } from './UndoRedoButtons';

const LAYOUT_OPTIONS: Array<{ id: LayoutMode; label: string; icon: React.ReactNode }> = [
  { id: 'card', label: 'Cards', icon: <Rows3 className="w-3.5 h-3.5" /> },
  { id: 'autofit', label: 'Auto-fit', icon: <Scaling className="w-3.5 h-3.5" /> },
  { id: 'gallery', label: 'Wall', icon: <Grid2x2 className="w-3.5 h-3.5" /> },
  { id: 'broadsheet', label: 'Magazine', icon: <BookOpen className="w-3.5 h-3.5" /> },
  { id: 'showcase', label: 'Showcase', icon: <Sparkles className="w-3.5 h-3.5" /> },
  { id: 'compact', label: 'Compact', icon: <LayoutList className="w-3.5 h-3.5" /> },
  { id: 'split', label: 'Split', icon: <Columns2 className="w-3.5 h-3.5" /> },
];

const AUTO_FIT_OPTIONS: Array<{ id: AutoFitDirection; label: string; title: string }> = [
  { id: 'auto', label: 'Auto', title: 'As large as fits on screen inside your border margin, never cropped' },
  { id: 'width', label: 'Width', title: 'Always the full width inside your border margin' },
  { id: 'height', label: 'Height', title: 'Always the full height inside your border margin; wide posts crop sides' },
  { id: 'stretch', label: 'Stretch', title: 'Stretch media to fill both width and height up to your border margin' },
];

const QUALITY_OPTIONS: Array<{ id: MediaQuality; label: string; hint: string }> = [
  { id: 'max', label: 'MAX', hint: 'Highest bitrate' },
  { id: 'high', label: 'HD', hint: 'Balanced 1080p' },
  { id: 'data-saver', label: 'FAST', hint: 'Instant load' },
];

export function RightControlDrawer() {
  const {
    rightMenuOpen,
    setRightMenuOpen,
    section,
    setSection,
    feeds,
    feedGroups,
    activeFeedId,
    activeSubreddit,
    activeUserPage,
    entities,
    historyArchive,
    libraryTab,
    libraryItems,
    searchView,
    suggest,
    algorithm,
    resetAlgorithmOrder,
    openRandomSubreddit,
    reverseOrder,
    anchorClimbActive,
    toggleReverseOrder,
    exitReverseScroll,
    readPostIds,
    sweepReadPostsInPlace,
    filterBarOpen,
    setFilterBarOpen,
    quickScrollOpen,
    setQuickScrollOpen,
    balancesDrawerOpen,
    setBalancesDrawerOpen,
    setMobileSheetOpen,
    openReel,
    getRankedFeedPosts,
    lazyActive,
    toggleLazyMode,
    loadingFeed,
    refreshActiveSection,
    applyTopAllTimeStandard,
    setCommandOpen,
    globalVideoMuted,
    setGlobalVideoMuted,
    settings,
    updateSettings,
    applyExperiencePreset,
    activeWorkspace,
    setWorkspace,
    incognitoMode,
    setIncognitoMode,
    togglePanic,
    pushToast,
    openWall,
    selection,
    setSelecting,
  } = useViewerStore();

  useEffect(() => {
    if (!rightMenuOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setRightMenuOpen(false);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [rightMenuOpen, setRightMenuOpen]);

  const { active: filterActive, activeCount: activeFilterCount } = usePostFilter();

  if (!rightMenuOpen) return null;

  const close = () => setRightMenuOpen(false);

  const activeMultiFeed =
    !activeSubreddit
      ? feeds.find((f) => f.id === activeFeedId && (f.kind === 'multi' || f.kind === 'custom')) ||
        (resolveGroupOrComboName(activeFeedId, feeds, feedGroups)
          ? { id: activeFeedId, name: resolveGroupOrComboName(activeFeedId, feeds, feedGroups)!, subreddits: [] as string[], kind: 'custom' as const }
          : null)
      : null;

  const currentSectionTitle = (() => {
    if (section === 'library') return `Library · ${libraryTab}`;
    if (section === 'history') return 'History';
    if (section === 'user' && activeUserPage) return `u/${activeUserPage}`;
    if (section === 'search') return searchView.query ? `Search: ${searchView.query}` : 'Search';
    if (section === 'creators') return 'Creators';
    if (section === 'foryou') {
      if (suggest.activeMixName) return suggest.activeMixName;
      if (suggest.seeds.length > 1) return `More like these (${suggest.seeds.length})`;
      return suggest.seed ? 'More like this' : 'For You';
    }
    if (activeSubreddit) return `r/${activeSubreddit}`;
    if (activeFeedId === 'reddit-home') return 'Reddit Home';
    if (activeFeedId === 'global-popular') return 'r/popular';
    if (activeFeedId === 'global-all') return 'r/all';
    return resolveGroupOrComboName(activeFeedId, feeds, feedGroups) || feeds.find((f) => f.id === activeFeedId)?.name || 'Feed';
  })();

  const getActiveSectionPosts = () => {
    if (section === 'feed') return getRankedFeedPosts();
    if (section === 'history') {
      return Object.values(historyArchive.posts)
        .sort((a, b) => b.viewedAt - a.viewedAt)
        .map((e) => entities[e.fullName] || e.post);
    }
    if (section === 'library') {
      if (libraryTab === 'read') {
        return Object.values(entities).filter((p) => readPostIds.has(p.id));
      }
      const names = libraryItems[libraryTab] || [];
      if (names.length > 0) {
        return names
          .map((fn) => entities[fn])
          .filter((p): p is NonNullable<typeof p> => Boolean(p));
      }
      return Object.values(entities).filter((p) => {
        if (libraryTab === 'saved') return p.saved;
        if (libraryTab === 'upvoted') return p.likes === 1;
        if (libraryTab === 'downvoted') return p.likes === -1;
        if (libraryTab === 'hidden') return p.hidden;
        return false;
      });
    }
    if (section === 'search') {
      return searchView.posts.map((p) => entities[p.fullName] || p);
    }
    if (section === 'foryou') return suggest.posts.map((p) => entities[p.fullName] || p);
    const scrollEl = document.getElementById('viewer-main-scroll');
    if (scrollEl) {
      const ids = Array.from(scrollEl.querySelectorAll<HTMLElement>('[data-post-id]'))
        .map((el) => el.getAttribute('data-post-id'))
        .filter((id): id is string => Boolean(id));
      const byId = new Map(Object.values(entities).map((p) => [p.id, p]));
      const domPosts = ids.map((id) => byId.get(id)).filter((p): p is NonNullable<typeof p> => Boolean(p));
      if (domPosts.length > 0) return domPosts;
    }
    return getRankedFeedPosts();
  };

  const activeSectionPosts = getActiveSectionPosts();
  const readInCurrentFeedCount = activeSectionPosts.filter((p) => readPostIds.has(p.id)).length;

  const activePreset = EXPERIENCE_PRESETS.find(
    (p) =>
      p.settings.theme === settings.theme && p.settings.layoutMode === settings.layoutMode,
  );

  const handleOpenReel = () => {
    const posts = activeSectionPosts.filter((p) =>
      ['image', 'gallery', 'video', 'gif', 'embed'].includes(p.mediaKind),
    );
    if (posts.length === 0) {
      pushToast({ message: 'No media posts in this view.', tone: 'info' });
      return;
    }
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
        const overlap = Math.max(
          0,
          Math.min(rect.bottom, cRect.bottom) - Math.max(rect.top, cRect.top),
        );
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
    close();
    openReel(posts, startIdx, currentSectionTitle);
  };

  const handleOpenWeights = () => {
    close();
    if (section !== 'feed') setSection('feed');
    if (window.innerWidth < 768) {
      setMobileSheetOpen('weights');
    } else {
      setBalancesDrawerOpen(!balancesDrawerOpen);
    }
  };

  const handleRefreshSection = () => {
    void refreshActiveSection();
    close();
  };

  const handleToggleSound = () => {
    const nextMuted = !globalVideoMuted;
    setGlobalVideoMuted(nextMuted);
    updateSettings({ alwaysPlayWithSound: !nextMuted });
  };

  return (
    <div
      className="fixed inset-0 z-50 flex justify-end"
      data-testid="right-control-drawer"
      role="dialog"
      aria-modal="true"
      aria-label="Quick controls menu"
    >
      <div
        className="absolute inset-0 bg-black/55 backdrop-blur-[2px] transition-opacity"
        onClick={close}
      />

      <aside
        className="relative z-10 w-[88vw] max-w-[348px] h-full border-l flex flex-col shadow-2xl pt-safe pb-safe"
        style={{
          backgroundColor: 'var(--bg-canvas)',
          borderColor: 'var(--border-strong)',
          color: 'var(--text-primary)',
        }}
      >
        <div
          className="px-4 py-3 border-b flex items-center justify-between gap-2 shrink-0"
          style={{ borderColor: 'var(--border-subtle)', backgroundColor: 'var(--bg-surface)' }}
        >
          <div className="flex items-center gap-2 min-w-0">
            <SlidersHorizontal className="w-4 h-4 shrink-0" style={{ color: 'var(--accent)' }} />
            <div className="min-w-0">
              <div className="text-sm font-semibold leading-tight truncate">Quick Controls</div>
              <div className="text-[11px] truncate" style={{ color: 'var(--text-muted)' }}>
                {currentSectionTitle}
              </div>
            </div>
          </div>
          <button
            type="button"
            onClick={close}
            data-testid="right-menu-close-btn"
            aria-label="Close quick controls menu"
            className="w-8 h-8 rounded-[var(--radius-control)] flex items-center justify-center hover:bg-[var(--bg-hover)]"
            style={{ color: 'var(--text-secondary)' }}
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="flex-1 overflow-y-auto px-3.5 py-3.5 space-y-5">
          <UndoRedoButtons labelled />
          <section className="space-y-2">
            <div
              className="flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wider"
              style={{ color: 'var(--text-muted)' }}
            >
              <Shuffle className="w-3.5 h-3.5" style={{ color: 'var(--accent)' }} />
              <span>Random Subreddit</span>
            </div>
            {activeMultiFeed && activeMultiFeed.subreddits.length > 0 && (
              <button
                type="button"
                data-testid="right-menu-random-multireddit"
                onClick={() => {
                  close();
                  void openRandomSubreddit('multireddit');
                }}
                className="w-full px-3 py-2 rounded-xl border flex items-center justify-center gap-2 text-xs font-semibold transition-colors hover:bg-[var(--bg-hover)]"
                style={{
                  backgroundColor: 'var(--accent-soft)',
                  borderColor: 'var(--accent)',
                  color: 'var(--accent)',
                }}
              >
                <Layers className="w-3.5 h-3.5 shrink-0" />
                <span className="truncate">Random from {activeMultiFeed.name}</span>
              </button>
            )}
            <div className="grid grid-cols-3 gap-1.5">
              <button
                type="button"
                data-testid="right-menu-random-subscribed"
                onClick={() => {
                  close();
                  void openRandomSubreddit('subscribed');
                }}
                className="px-2 py-2.5 rounded-xl border flex flex-col items-center justify-center gap-1 text-center transition-colors hover:bg-[var(--bg-hover)]"
                style={{
                  backgroundColor: 'var(--bg-surface)',
                  borderColor: 'var(--border-subtle)',
                  color: 'var(--text-primary)',
                }}
              >
                <Shuffle className="w-4 h-4" style={{ color: 'var(--accent)' }} />
                <span className="text-[11px] font-semibold leading-tight">Subscribed</span>
              </button>

              <button
                type="button"
                data-testid="right-menu-random-sfw"
                onClick={() => {
                  close();
                  void openRandomSubreddit('sfw');
                }}
                className="px-2 py-2.5 rounded-xl border flex flex-col items-center justify-center gap-1 text-center transition-colors hover:bg-[var(--bg-hover)]"
                style={{
                  backgroundColor: 'var(--bg-surface)',
                  borderColor: 'var(--border-subtle)',
                  color: 'var(--text-primary)',
                }}
              >
                <Sparkles className="w-4 h-4 text-sky-400" />
                <span className="text-[11px] font-semibold leading-tight">Random SFW</span>
              </button>

              <button
                type="button"
                data-testid="right-menu-random-nsfw"
                onClick={() => {
                  close();
                  void openRandomSubreddit('nsfw');
                }}
                className="px-2 py-2.5 rounded-xl border flex flex-col items-center justify-center gap-1 text-center transition-colors hover:bg-rose-500/15"
                style={{
                  backgroundColor: 'rgba(244,63,94,0.08)',
                  borderColor: 'rgba(244,63,94,0.35)',
                  color: '#FB7185',
                }}
              >
                <Flame className="w-4 h-4" />
                <span className="text-[11px] font-semibold leading-tight">Random NSFW</span>
              </button>
            </div>
          </section>

          <section className="space-y-2">
            <div
              className="text-[11px] font-semibold uppercase tracking-wider"
              style={{ color: 'var(--text-muted)' }}
            >
              Feed &amp; Navigation
            </div>
            {(reverseOrder || anchorClimbActive) && (
              <button
                type="button"
                data-testid="right-menu-exit-reverse-scroll-btn"
                onClick={() => {
                  exitReverseScroll();
                  close();
                }}
                className="w-full px-3 py-2.5 rounded-xl text-xs font-semibold flex items-center justify-center gap-2 transition-colors"
                style={{
                  backgroundColor: 'var(--accent)',
                  color: 'var(--accent-fg)',
                }}
              >
                <RotateCcw className="w-3.5 h-3.5 shrink-0" />
                <span>Exit Backwards Scroll · Back to #1</span>
              </button>
            )}
            <div className="grid grid-cols-2 gap-1.5">
              <button
                type="button"
                data-testid="right-menu-reverse-scroll-btn"
                aria-pressed={reverseOrder}
                onClick={() => {
                  toggleReverseOrder();
                }}
                className="px-3 py-2.5 rounded-xl border flex items-center gap-2 text-left text-xs font-medium transition-colors"
                style={{
                  backgroundColor: reverseOrder ? 'var(--accent-soft)' : 'var(--bg-surface)',
                  borderColor: reverseOrder ? 'var(--accent)' : 'var(--border-subtle)',
                  color: reverseOrder ? 'var(--accent)' : 'var(--text-primary)',
                }}
              >
                <ArrowUpDown className="w-3.5 h-3.5 shrink-0" />
                <span className="truncate">
                  {reverseOrder ? 'Reversed' : 'Reverse Scroll'}
                </span>
              </button>

              <button
                type="button"
                data-testid="right-menu-hide-read-btn"
                onClick={() => {
                  const swept = sweepReadPostsInPlace();
                  if (swept === 0) {
                    pushToast({ message: 'No read posts to hide in this feed.', tone: 'info' });
                  }
                  close();
                }}
                className="px-3 py-2.5 rounded-xl border flex items-center justify-between gap-1.5 text-left text-xs font-medium transition-colors hover:bg-[var(--bg-hover)]"
                style={{
                  backgroundColor: 'var(--bg-surface)',
                  borderColor: 'var(--border-subtle)',
                  color: 'var(--text-primary)',
                }}
              >
                <span className="flex items-center gap-2 min-w-0">
                  <EyeOff className="w-3.5 h-3.5 shrink-0" style={{ color: 'var(--text-secondary)' }} />
                  <span className="truncate">Hide Read</span>
                </span>
                {readInCurrentFeedCount > 0 && (
                  <span
                    className="font-mono-tabular text-[10px] font-semibold px-1.5 py-0.5 rounded"
                    style={{ backgroundColor: 'var(--accent-soft)', color: 'var(--accent)' }}
                  >
                    {readInCurrentFeedCount}
                  </span>
                )}
              </button>

              <button
                type="button"
                data-testid="right-menu-filter-btn"
                aria-pressed={filterActive}
                onClick={() => {
                  setFilterBarOpen(!filterBarOpen);
                  close();
                }}
                className="px-3 py-2.5 rounded-xl border flex items-center justify-between gap-1.5 text-left text-xs font-medium transition-colors hover:bg-[var(--bg-hover)]"
                style={{
                  backgroundColor: filterActive ? 'var(--accent-soft)' : 'var(--bg-surface)',
                  borderColor: filterActive ? 'var(--accent)' : 'var(--border-subtle)',
                  color: filterActive ? 'var(--accent)' : 'var(--text-primary)',
                }}
              >
                <span className="flex items-center gap-2 min-w-0">
                  <Filter className="w-3.5 h-3.5 shrink-0" />
                  <span className="truncate">Filters</span>
                </span>
                {activeFilterCount > 0 && (
                  <span
                    data-testid="right-menu-filter-count"
                    className="font-mono-tabular text-[10px] font-semibold px-1.5 py-0.5 rounded shrink-0"
                    style={{ backgroundColor: 'var(--accent)', color: 'var(--accent-fg)' }}
                  >
                    {activeFilterCount}
                  </span>
                )}
              </button>

              <button
                type="button"
                data-testid="right-menu-quickscroll-btn"
                onClick={() => {
                  setQuickScrollOpen(!quickScrollOpen);
                  close();
                }}
                className="px-3 py-2.5 rounded-xl border flex items-center gap-2 text-left text-xs font-medium transition-colors"
                style={{
                  backgroundColor: quickScrollOpen ? 'var(--accent-soft)' : 'var(--bg-surface)',
                  borderColor: quickScrollOpen ? 'var(--accent)' : 'var(--border-subtle)',
                  color: quickScrollOpen ? 'var(--accent)' : 'var(--text-primary)',
                }}
              >
                <ChevronsUpDown className="w-3.5 h-3.5 shrink-0" />
                <span className="truncate">Quick Scroll</span>
              </button>

              {settings.enableVideoWall && (
                <button
                  type="button"
                  data-testid="right-menu-wall-btn"
                  onClick={openWall}
                  className="px-3 py-2.5 rounded-xl border flex items-center gap-2 text-left text-xs font-medium transition-colors hover:bg-[var(--bg-hover)]"
                  style={{ backgroundColor: 'var(--bg-surface)', borderColor: 'var(--border-subtle)', color: 'var(--text-primary)' }}
                >
                  <Grid2x2 className="w-3.5 h-3.5 shrink-0" style={{ color: 'var(--text-secondary)' }} />
                  <span className="truncate">Video wall</span>
                </button>
              )}

              {settings.enableMultiSelect && (
                <button
                  type="button"
                  data-testid="right-menu-select-btn"
                  onClick={() => setSelecting(!selection)}
                  className="px-3 py-2.5 rounded-xl border flex items-center gap-2 text-left text-xs font-medium transition-colors hover:bg-[var(--bg-hover)]"
                  style={{
                    backgroundColor: selection ? 'var(--accent-soft)' : 'var(--bg-surface)',
                    borderColor: selection ? 'var(--accent)' : 'var(--border-subtle)',
                    color: selection ? 'var(--accent)' : 'var(--text-primary)',
                  }}
                >
                  <CheckSquare className="w-3.5 h-3.5 shrink-0" />
                  <span className="truncate">Select posts</span>
                </button>
              )}

              <button
                type="button"
                data-testid="right-menu-weights-btn"
                onClick={handleOpenWeights}
                className="px-3 py-2.5 rounded-xl border flex items-center gap-2 text-left text-xs font-medium transition-colors hover:bg-[var(--bg-hover)]"
                style={{
                  backgroundColor: 'var(--bg-surface)',
                  borderColor: 'var(--border-subtle)',
                  color: 'var(--text-primary)',
                }}
              >
                <Scale className="w-3.5 h-3.5 shrink-0" style={{ color: 'var(--text-secondary)' }} />
                <span className="truncate">Sub Weights</span>
              </button>

              <button
                type="button"
                data-testid="right-menu-reel-btn"
                onClick={handleOpenReel}
                className="px-3 py-2.5 rounded-xl border flex items-center gap-2 text-left text-xs font-semibold transition-opacity hover:opacity-90"
                style={{
                  backgroundColor: 'var(--accent)',
                  borderColor: 'var(--accent)',
                  color: 'var(--accent-fg)',
                }}
              >
                <Play className="w-3.5 h-3.5 shrink-0 fill-current" />
                <span className="truncate">Media Reel</span>
              </button>

              <button
                type="button"
                data-testid="right-menu-lazy-btn"
                aria-pressed={lazyActive}
                onClick={() => {
                  toggleLazyMode();
                  close();
                }}
                className="px-3 py-2.5 rounded-xl border flex items-center gap-2 text-left text-xs font-medium transition-colors"
                style={{
                  backgroundColor: lazyActive ? 'var(--accent-soft)' : 'var(--bg-surface)',
                  borderColor: lazyActive ? 'var(--accent)' : 'var(--border-subtle)',
                  color: lazyActive ? 'var(--accent)' : 'var(--text-primary)',
                }}
              >
                <Zap className="w-3.5 h-3.5 shrink-0" />
                <span className="truncate">{lazyActive ? 'Stop Lazy' : 'Auto-Scroll'}</span>
              </button>

              <button
                type="button"
                data-testid="right-menu-refresh-btn"
                onClick={handleRefreshSection}
                className="px-3 py-2.5 rounded-xl border flex items-center gap-2 text-left text-xs font-medium transition-colors hover:bg-[var(--bg-hover)]"
                style={{
                  backgroundColor: 'var(--bg-surface)',
                  borderColor: 'var(--border-subtle)',
                  color: 'var(--text-primary)',
                }}
              >
                <RefreshCw className={`w-3.5 h-3.5 shrink-0 ${loadingFeed ? 'animate-spin' : ''}`} />
                <span className="truncate">Refresh</span>
              </button>

              {(algorithm === 'round-robin' || algorithm === 'random') && (
                <button
                  type="button"
                  data-testid="right-menu-reset-order-btn"
                  onClick={() => {
                    resetAlgorithmOrder();
                    close();
                  }}
                  className="px-3 py-2.5 rounded-xl border flex items-center gap-2 text-left text-xs font-medium transition-colors hover:bg-[var(--bg-hover)]"
                  style={{
                    backgroundColor: 'var(--bg-surface)',
                    borderColor: 'var(--accent)',
                    color: 'var(--accent)',
                  }}
                >
                  <RotateCcw className="w-3.5 h-3.5 shrink-0" />
                  <span className="truncate">Reset Order</span>
                </button>
              )}

              <button
                type="button"
                data-testid="right-menu-top-all-btn"
                onClick={() => {
                  void applyTopAllTimeStandard();
                  close();
                }}
                className="px-3 py-2.5 rounded-xl border flex items-center gap-2 text-left text-xs font-medium transition-colors hover:bg-[var(--bg-hover)]"
                style={{
                  backgroundColor: 'var(--bg-surface)',
                  borderColor: 'var(--border-subtle)',
                  color: 'var(--text-primary)',
                }}
              >
                <Trophy className="w-3.5 h-3.5 shrink-0" style={{ color: 'var(--accent)' }} />
                <span className="truncate">Top All Time</span>
              </button>

              <button
                type="button"
                data-testid="right-menu-search-btn"
                onClick={() => {
                  close();
                  setCommandOpen(true);
                }}
                className="px-3 py-2.5 rounded-xl border flex items-center gap-2 text-left text-xs font-medium transition-colors hover:bg-[var(--bg-hover)]"
                style={{
                  backgroundColor: 'var(--bg-surface)',
                  borderColor: 'var(--border-subtle)',
                  color: 'var(--text-primary)',
                }}
              >
                <Search className="w-3.5 h-3.5 shrink-0" style={{ color: 'var(--text-secondary)' }} />
                <span className="truncate">Search Reddit</span>
              </button>
            </div>
          </section>

          <section className="space-y-2">
            <div
              className="text-[11px] font-semibold uppercase tracking-wider"
              style={{ color: 'var(--text-muted)' }}
            >
              Media &amp; Audio
            </div>
            <div className="grid grid-cols-3 gap-1.5">
              {QUALITY_OPTIONS.map((q) => {
                const active = settings.mediaQuality === q.id;
                return (
                  <button
                    key={q.id}
                    type="button"
                    onClick={() => updateSettings({ mediaQuality: q.id })}
                    className="px-2 py-2 rounded-xl border text-center transition-colors"
                    style={{
                      backgroundColor: active ? 'var(--accent-soft)' : 'var(--bg-surface)',
                      borderColor: active ? 'var(--accent)' : 'var(--border-subtle)',
                      color: active ? 'var(--accent)' : 'var(--text-primary)',
                    }}
                  >
                    <div className="text-xs font-semibold">{q.label}</div>
                    <div
                      className="text-[10px] leading-tight mt-0.5"
                      style={{ color: active ? 'var(--accent)' : 'var(--text-muted)' }}
                    >
                      {q.hint}
                    </div>
                  </button>
                );
              })}
            </div>
            <button
              type="button"
              data-testid="right-menu-sound-btn"
              onClick={handleToggleSound}
              className="w-full px-3 py-2.5 rounded-xl border flex items-center justify-between text-xs font-medium transition-colors"
              style={{
                backgroundColor: !globalVideoMuted ? 'var(--accent-soft)' : 'var(--bg-surface)',
                borderColor: !globalVideoMuted ? 'var(--accent)' : 'var(--border-subtle)',
                color: !globalVideoMuted ? 'var(--accent)' : 'var(--text-primary)',
              }}
            >
              <span className="flex items-center gap-2">
                {globalVideoMuted ? (
                  <VolumeX className="w-4 h-4 shrink-0" />
                ) : (
                  <Volume2 className="w-4 h-4 shrink-0" />
                )}
                <span>Video Audio</span>
              </span>
              <span className="text-[11px] font-semibold uppercase">
                {globalVideoMuted ? 'Muted' : 'Sound On'}
              </span>
            </button>
          </section>

          <section className="space-y-2.5">
            <div
              className="flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wider"
              style={{ color: 'var(--text-muted)' }}
            >
              <Palette className="w-3.5 h-3.5" style={{ color: 'var(--accent)' }} />
              <span>Layout &amp; Appearance</span>
            </div>

            <div className="grid grid-cols-4 gap-1.5">
              {LAYOUT_OPTIONS.map((opt) => {
                const active = settings.layoutMode === opt.id;
                return (
                  <button
                    key={opt.id}
                    type="button"
                    onClick={() => updateSettings({ layoutMode: opt.id })}
                    className="px-1 py-2 rounded-xl border flex flex-col items-center justify-center gap-1 text-[11px] font-medium transition-colors"
                    style={{
                      backgroundColor: active ? 'var(--accent-soft)' : 'var(--bg-surface)',
                      borderColor: active ? 'var(--accent)' : 'var(--border-subtle)',
                      color: active ? 'var(--accent)' : 'var(--text-secondary)',
                    }}
                  >
                    {opt.icon}
                    <span>{opt.label}</span>
                  </button>
                );
              })}
            </div>

            {settings.layoutMode === 'autofit' && (
              <div className="space-y-2">
                <div
                  role="group"
                  aria-label="Auto-fit direction"
                  data-testid="autofit-direction"
                  className="grid grid-cols-4 p-0.5 rounded-xl border gap-0.5"
                  style={{ backgroundColor: 'var(--bg-surface)', borderColor: 'var(--border-subtle)' }}
                >
                  {AUTO_FIT_OPTIONS.map((opt) => {
                    const active = settings.autoFitDirection === opt.id;
                    return (
                      <button
                        key={opt.id}
                        type="button"
                        aria-pressed={active}
                        title={opt.title}
                        onClick={() => updateSettings({ autoFitDirection: opt.id })}
                        className="min-h-[34px] rounded-[10px] text-[11px] font-medium transition-colors"
                        style={{
                          backgroundColor: active ? 'var(--accent-soft)' : 'transparent',
                          color: active ? 'var(--accent)' : 'var(--text-secondary)',
                        }}
                      >
                        {opt.label}
                      </button>
                    );
                  })}
                </div>
                <div
                  className="px-2.5 py-2 rounded-xl border space-y-1.5"
                  style={{ backgroundColor: 'var(--bg-surface)', borderColor: 'var(--border-subtle)' }}
                >
                  <div className="flex items-center justify-between text-[11px]">
                    <span style={{ color: 'var(--text-secondary)' }}>Screen border margin</span>
                    <span className="font-mono-tabular font-semibold" style={{ color: 'var(--accent)' }}>
                      {clampAutoFitMargin(settings.autoFitMarginPx) === 0
                        ? '0px (Exact)'
                        : `${clampAutoFitMargin(settings.autoFitMarginPx)}px`}
                    </span>
                  </div>
                  <input
                    type="range"
                    aria-label="Auto-fit outer border margin"
                    min={MIN_AUTOFIT_MARGIN_PX}
                    max={MAX_AUTOFIT_MARGIN_PX}
                    step={2}
                    value={clampAutoFitMargin(settings.autoFitMarginPx)}
                    onChange={(e) =>
                      updateSettings({ autoFitMarginPx: clampAutoFitMargin(Number(e.target.value)) })
                    }
                    className="w-full accent-[var(--accent)]"
                  />
                  <div className="flex items-center gap-1">
                    {[0, 12, 24, 48].map((px) => {
                      const active = clampAutoFitMargin(settings.autoFitMarginPx) === px;
                      return (
                        <button
                          key={px}
                          type="button"
                          onClick={() => updateSettings({ autoFitMarginPx: px })}
                          className="flex-1 py-0.5 rounded-md border text-[10.5px] font-mono-tabular"
                          style={{
                            backgroundColor: active ? 'var(--accent-soft)' : 'transparent',
                            borderColor: active ? 'var(--accent)' : 'var(--border-subtle)',
                            color: active ? 'var(--accent)' : 'var(--text-muted)',
                          }}
                        >
                          {px}px
                        </button>
                      );
                    })}
                  </div>
                </div>
              </div>
            )}

            <div className="grid grid-cols-2 gap-1.5">
              {EXPERIENCE_PRESETS.map((preset) => {
                const isActive = activePreset?.id === preset.id;
                return (
                  <button
                    key={preset.id}
                    type="button"
                    onClick={() => applyExperiencePreset(preset.id)}
                    className="px-2.5 py-2 rounded-xl border flex items-center gap-2 text-left text-xs font-medium transition-colors"
                    style={{
                      backgroundColor: isActive ? 'var(--accent-soft)' : 'var(--bg-surface)',
                      borderColor: isActive ? 'var(--accent)' : 'var(--border-subtle)',
                      color: isActive ? 'var(--accent)' : 'var(--text-primary)',
                    }}
                  >
                    <span
                      className="w-4 h-4 rounded shrink-0 border flex items-center justify-center"
                      style={{
                        backgroundColor: preset.swatchBg,
                        borderColor: 'var(--border-strong)',
                      }}
                    >
                      <span
                        className="w-2 h-2 rounded-full"
                        style={{ backgroundColor: preset.swatchAccent }}
                      />
                    </span>
                    <span className="truncate">{preset.name}</span>
                  </button>
                );
              })}
            </div>

            <div
              className="px-3 py-2 rounded-xl border flex items-center justify-between gap-2"
              style={{ backgroundColor: 'var(--bg-surface)', borderColor: 'var(--border-subtle)' }}
            >
              <span className="text-xs font-medium" style={{ color: 'var(--text-secondary)' }}>
                UI Scale
              </span>
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => updateSettings({ uiScale: stepUiScale(settings.uiScale, -1) })}
                  disabled={settings.uiScale <= MIN_UI_SCALE}
                  aria-label="Decrease UI scale"
                  className="w-7 h-7 rounded-lg border flex items-center justify-center disabled:opacity-40"
                  style={{ borderColor: 'var(--border-subtle)' }}
                >
                  <Minus className="w-3.5 h-3.5" />
                </button>
                <button
                  type="button"
                  onClick={() => updateSettings({ uiScale: DEFAULT_UI_SCALE })}
                  className="px-2 py-1 rounded-lg text-xs font-mono-tabular font-semibold"
                  style={{ color: 'var(--accent)' }}
                >
                  {formatUiScalePercent(settings.uiScale)}
                </button>
                <button
                  type="button"
                  onClick={() => updateSettings({ uiScale: stepUiScale(settings.uiScale, 1) })}
                  disabled={settings.uiScale >= MAX_UI_SCALE}
                  aria-label="Increase UI scale"
                  className="w-7 h-7 rounded-lg border flex items-center justify-center disabled:opacity-40"
                  style={{ borderColor: 'var(--border-subtle)' }}
                >
                  <Plus className="w-3.5 h-3.5" />
                </button>
              </div>
            </div>
          </section>

          <section className="space-y-2 pb-2">
            <div
              className="text-[11px] font-semibold uppercase tracking-wider"
              style={{ color: 'var(--text-muted)' }}
            >
              Workspace &amp; Privacy
            </div>

            <div className="grid grid-cols-2 gap-1.5">
              <button
                type="button"
                onClick={() => {
                  void setWorkspace('main');
                  close();
                }}
                className="px-3 py-2 rounded-xl border flex items-center justify-center gap-1.5 text-xs font-semibold transition-colors"
                style={{
                  backgroundColor:
                    activeWorkspace === 'main' ? 'var(--accent-soft)' : 'var(--bg-surface)',
                  borderColor:
                    activeWorkspace === 'main' ? 'var(--accent)' : 'var(--border-subtle)',
                  color:
                    activeWorkspace === 'main' ? 'var(--accent)' : 'var(--text-primary)',
                }}
              >
                <Sun className="w-3.5 h-3.5" />
                <span>Main</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  void setWorkspace('after-hours');
                  close();
                }}
                className="px-3 py-2 rounded-xl border flex items-center justify-center gap-1.5 text-xs font-semibold transition-colors"
                style={{
                  backgroundColor:
                    activeWorkspace === 'after-hours'
                      ? 'rgba(244,63,94,0.14)'
                      : 'var(--bg-surface)',
                  borderColor:
                    activeWorkspace === 'after-hours'
                      ? 'rgba(244,63,94,0.5)'
                      : 'var(--border-subtle)',
                  color:
                    activeWorkspace === 'after-hours' ? '#FB7185' : 'var(--text-primary)',
                }}
              >
                <Moon className="w-3.5 h-3.5" />
                <span>After-Hours</span>
              </button>
            </div>

            <div className="grid grid-cols-3 gap-1.5">
              {(['show', 'blur', 'hide'] as NsfwMode[]).map((mode) => {
                const active = settings.nsfwMode === mode;
                return (
                  <button
                    key={mode}
                    type="button"
                    onClick={() => updateSettings({ nsfwMode: mode })}
                    className="px-2 py-2 rounded-xl border flex items-center justify-center gap-1 text-[11px] font-semibold uppercase transition-colors"
                    style={{
                      backgroundColor: active
                        ? mode === 'show'
                          ? 'rgba(244,63,94,0.14)'
                          : 'var(--accent-soft)'
                        : 'var(--bg-surface)',
                      borderColor: active
                        ? mode === 'show'
                          ? 'rgba(244,63,94,0.45)'
                          : 'var(--accent)'
                        : 'var(--border-subtle)',
                      color: active
                        ? mode === 'show'
                          ? '#FB7185'
                          : 'var(--accent)'
                        : 'var(--text-secondary)',
                    }}
                  >
                    {mode === 'hide' ? <EyeOff className="w-3 h-3" /> : <Eye className="w-3 h-3" />}
                    <span>{mode}</span>
                  </button>
                );
              })}
            </div>

            <div className="grid grid-cols-2 gap-1.5">
              <button
                type="button"
                data-testid="right-menu-incognito-btn"
                aria-pressed={incognitoMode}
                onClick={() => setIncognitoMode(!incognitoMode)}
                className="px-3 py-2.5 rounded-xl border flex items-center justify-center gap-1.5 text-xs font-medium transition-colors"
                style={{
                  backgroundColor: incognitoMode ? 'var(--accent-soft)' : 'var(--bg-surface)',
                  borderColor: incognitoMode ? 'var(--accent)' : 'var(--border-subtle)',
                  color: incognitoMode ? 'var(--accent)' : 'var(--text-primary)',
                }}
              >
                <ShieldOff className="w-3.5 h-3.5" />
                <span>{incognitoMode ? 'Incognito On' : 'Incognito'}</span>
              </button>

              <button
                type="button"
                data-testid="right-menu-panic-btn"
                onClick={() => {
                  close();
                  togglePanic(true);
                }}
                className="px-3 py-2.5 rounded-xl border flex items-center justify-center gap-1.5 text-xs font-medium transition-colors hover:bg-[var(--bg-hover)]"
                style={{
                  backgroundColor: 'var(--bg-surface)',
                  borderColor: 'var(--border-subtle)',
                  color: 'var(--text-primary)',
                }}
              >
                <Shield className="w-3.5 h-3.5" />
                <span>Boss Cover</span>
              </button>
            </div>
          </section>
        </div>
      </aside>
    </div>
  );
}
