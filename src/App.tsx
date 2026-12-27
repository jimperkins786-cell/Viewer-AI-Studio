/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */
import React, { useEffect, useRef } from 'react';
import { X } from 'lucide-react';
import { useFeedPrefetch } from './hooks/useFeedPrefetch';
import { installCardLinks } from './components/AppLink';
import { wasSideButtonJustHandled } from './core/reelPointer';
import { useViewerStore } from './store/viewerStore';
import { EXPERIENCE_PRESETS } from './core/types';
import { formatUiScalePercent, stepUiScale } from './core/uiScale';
import {
  computeNextScrollChromeState,
  createInitialScrollChromeState,
} from './core/scrollChrome';
import { LeftNavRail } from './components/LeftNavRail';
import { TopBar } from './components/TopBar';
import { MobileBottomNav } from './components/MobileBottomNav';
import { MobileSheets } from './components/MobileSheets';
import { BalancesDrawer } from './components/BalancesDrawer';
import { RightControlDrawer } from './components/RightControlDrawer';
import { FeedView } from './components/FeedView';
import { SelectionBar } from './components/SelectionBar';
import { VideoWall } from './components/VideoWall';
import { logError } from './core/errorLog';
import { FilterPanel } from './components/FilterPanel';
import { SearchResultsView } from './components/SearchResultsView';
import { LibraryView } from './components/LibraryView';
import { HistoryView } from './components/HistoryView';
import { InboxView } from './components/InboxView';
import { AccountSyncView } from './components/AccountSyncView';
import { SettingsView } from './components/SettingsView';
import { CommentsDrawer } from './components/CommentsDrawer';
import { FullscreenReel } from './components/FullscreenReel';
import { CommandSearchModal } from './components/CommandSearchModal';
import { UserProfileModal } from './components/UserProfileModal';
import { UserFeedView } from './components/UserFeedView';
import { ForYouView } from './components/ForYouView';
import { CreatorsFeedView } from './components/CreatorsFeedView';
import {
  elapsedSeconds,
  isPresentNow,
  isVideoAdvancing,
  lastUserInputAt,
} from './core/activityClock';
import { StatsWrappedView } from './components/StatsWrappedView';
import { PrivacyOverlays } from './components/PrivacyOverlays';
import { AddToFeedModal } from './components/AddToFeedModal';

class ViewerErrorBoundary extends React.Component<
  { children: React.ReactNode },
  { hasError: boolean; message: string }
> {
  constructor(props: { children: React.ReactNode }) {
    super(props);
    this.state = { hasError: false, message: '' };
  }

  static getDerivedStateFromError(error: Error) {
    return { hasError: true, message: error?.message || 'Unexpected error' };
  }

  componentDidCatch(error: Error) {
    console.error('Viewer UI Error:', error);
    logError(error, 'Screen');
  }

  render() {
    if (this.state.hasError) {
      return (
        <div
          className="h-dvh-screen w-full flex items-center justify-center p-6"
          style={{ backgroundColor: 'var(--bg-canvas)', color: 'var(--text-primary)' }}
        >
          <div
            className="max-w-md w-full p-5 rounded-2xl border space-y-3"
            style={{ backgroundColor: 'var(--bg-surface)', borderColor: 'var(--border-strong)' }}
          >
            <h2 className="font-display text-base font-bold">Viewer hit a snag</h2>
            <p className="text-xs break-words" style={{ color: 'var(--text-muted)' }}>
              {this.state.message}
            </p>
            <button
              type="button"
              onClick={() => window.location.reload()}
              className="px-4 py-2 rounded-xl text-xs font-semibold"
              style={{ backgroundColor: 'var(--accent)', color: 'var(--accent-fg)' }}
            >
              Reload Viewer
            </button>
          </div>
        </div>
      );
    }
    return this.props.children;
  }
}

function ViewerAppInner() {
  const {
    boot,
    section,
    activeFeedId,
    activeSubreddit,
    leftRailOpen,
    setLeftRailOpen,
    balancesDrawerOpen,
    setBalancesDrawerOpen,
    rightMenuOpen,
    setRightMenuOpen,
    setChromeHidden,
    mobileSheetOpen,
    commandOpen,
    setCommandOpen,
    settings,
    updateSettings,
    applyExperiencePreset,
    activeCommentsPost,
    openComments,
    closeComments,
    activeProfileUser,
    closeUserProfile,
    navigateBack,
    reelContext,
    openReel,
    getRankedFeedPosts,
    votePost,
    toggleSavePost,
    selection,
    setSelecting,
    wall,
    openWall,
    openRandomSubreddit,
    lazyActive,
    lazyPaused,
    toggleLazyMode,
    togglePanic,
    setPrivacyBlurred,
    lockWithPin,
    recordScrollDelta,
    recordActiveTick,
    syncAccount,
    toasts,
    undo,
    redo,
    runWithoutUndo,
    pushToast,
    dismissToast,
  } = useViewerStore();

  const focusedFeedIdxRef = useRef<number>(-1);

  // Boot once on mount
  useEffect(() => installCardLinks(() => useViewerStore.getState().incognitoMode), []);

  useEffect(() => {
    boot();
  }, [boot]);

  // Browser Back & Android phone hardware/gesture Back integration
  useEffect(() => {
    const onPopState = () => {
      // If a Keychron/mouse side button just stepped the reel and the browser still fired an OS-level
      // Back navigation, stay inside the reel instead of closing it.
      if (useViewerStore.getState().reelContext && wasSideButtonJustHandled()) {
        window.history.pushState({ viewerSpaNav: true, t: Date.now() }, '');
        return;
      }
      navigateBack({ fromPopState: true });
    };
    window.addEventListener('popstate', onPopState);
    return () => window.removeEventListener('popstate', onPopState);
  }, [navigateBack]);

  // Automatic bidirectional reconciliation + Auto-Blur / PIN lock on tab/app switch
  useEffect(() => {
    const onVisibility = () => {
      if (document.visibilityState === 'visible') {
        syncAccount(false);
      } else {
        if (settings.autoBlurOnTabSwitch) {
          setPrivacyBlurred(true);
        }
        if (settings.enablePinLock && settings.pinHash && settings.autoLockOnReturn) {
          lockWithPin();
        }
      }
    };
    const onWindowBlur = () => {
      if (settings.autoBlurOnTabSwitch) {
        setPrivacyBlurred(true);
      }
    };
    document.addEventListener('visibilitychange', onVisibility);
    window.addEventListener('blur', onWindowBlur);
    const interval = window.setInterval(() => {
      if (document.visibilityState === 'visible') {
        syncAccount(false);
      }
    }, 3 * 60_000);
    return () => {
      document.removeEventListener('visibilitychange', onVisibility);
      window.removeEventListener('blur', onWindowBlur);
      window.clearInterval(interval);
    };
  }, [
    syncAccount,
    settings.autoBlurOnTabSwitch,
    settings.enablePinLock,
    settings.pinHash,
    settings.autoLockOnReturn,
    setPrivacyBlurred,
    lockWithPin,
  ]);

  // Passive Cross-Device Activity Tracker (scroll distance + active browsing time)
  useEffect(() => {
    if (!settings.enableStatsTracking) return;
    let lastScrollTop = 0;
    let pendingPx = 0;

    const scrollEl = document.getElementById('viewer-main-scroll');
    const onScroll = () => {
      const top = scrollEl ? scrollEl.scrollTop : window.scrollY;
      const delta = Math.abs(top - lastScrollTop);
      lastScrollTop = top;
      // Jumps the app makes itself (restoring a position, lazy mode) are not distance the user scrolled.
      if (delta > 0 && delta < 4000 && Date.now() - lastUserInputAt() < 4000) {
        pendingPx += delta;
      }
    };

    const target: EventTarget = scrollEl || window;
    target.addEventListener('scroll', onScroll, { passive: true });

    const scrollFlush = window.setInterval(() => {
      if (pendingPx >= 40) {
        recordScrollDelta(pendingPx);
        pendingPx = 0;
      }
    }, 2500);

    const TICK_MS = 5000;
    let lastTick = Date.now();
    const timeTick = window.setInterval(() => {
      const now = Date.now();
      const seconds = Math.round(elapsedSeconds(lastTick, now, TICK_MS));
      lastTick = now;
      const st = useViewerStore.getState();
      if (st.panicActive || st.pinLocked || st.privacyBlurred) return;
      const playing = Array.from(document.querySelectorAll('video')).some(isVideoAdvancing);
      if (isPresentNow(playing)) recordActiveTick(seconds);
    }, TICK_MS);

    return () => {
      target.removeEventListener('scroll', onScroll);
      window.clearInterval(scrollFlush);
      window.clearInterval(timeTick);
      if (pendingPx >= 40) recordScrollDelta(pendingPx);
    };
  }, [settings.enableStatsTracking, recordScrollDelta, recordActiveTick]);

  // Auto-hide TopBar & MobileBottomNav on downward scroll; reveal immediately on upward scroll
  const chromeLockedOpen =
    rightMenuOpen ||
    commandOpen ||
    mobileSheetOpen !== 'none' ||
    Boolean(reelContext) ||
    Boolean(wall) ||
    Boolean(activeCommentsPost) ||
    Boolean(activeProfileUser);

  useEffect(() => {
    setChromeHidden(false);
  }, [section, activeFeedId, activeSubreddit, setChromeHidden]);

  useEffect(() => {
    if (chromeLockedOpen) {
      setChromeHidden(false);
      return;
    }
    const scrollEl = document.getElementById('viewer-main-scroll');
    if (!scrollEl) return;

    let state = createInitialScrollChromeState(scrollEl.scrollTop);
    let lastUserInputMs = 0;
    const markUserInput = () => {
      lastUserInputMs = Date.now();
    };
    const onScroll = () => {
      const now = Date.now();
      const ignoreUntil = Number(scrollEl.dataset.programmaticScrollUntil || 0);
      if (now < ignoreUntil) {
        state = createInitialScrollChromeState(scrollEl.scrollTop);
        return;
      }
      const next = computeNextScrollChromeState(state, {
        scrollTop: scrollEl.scrollTop,
        nowMs: now,
        lockedOpen: false,
      });
      // Only auto-hide chrome when driven by real user scroll input (never on image resize or reverse-prepend layout shifts)
      if (next.hidden && !state.hidden && now - lastUserInputMs > 1200) {
        state = { ...next, hidden: false };
        return;
      }
      if (next.hidden !== state.hidden) {
        setChromeHidden(next.hidden);
      }
      state = next;
    };

    scrollEl.addEventListener('wheel', markUserInput, { passive: true });
    scrollEl.addEventListener('touchmove', markUserInput, { passive: true });
    scrollEl.addEventListener('scroll', onScroll, { passive: true });
    return () => {
      scrollEl.removeEventListener('wheel', markUserInput);
      scrollEl.removeEventListener('touchmove', markUserInput);
      scrollEl.removeEventListener('scroll', onScroll);
    };
  }, [chromeLockedOpen, section, activeFeedId, activeSubreddit, setChromeHidden]);

  // Lazy Mode auto-scroll when enabled in Feed
  useEffect(() => {
    if (!lazyActive || lazyPaused || reelContext || wall) return;
    const timer = window.setInterval(() => {
      const mainEl = document.getElementById('viewer-main-scroll');
      if (mainEl) {
        mainEl.scrollBy({ top: Math.round(mainEl.clientHeight * 0.65), behavior: 'smooth' });
      }
    }, settings.lazyModeIntervalSec * 1000);
    return () => window.clearInterval(timer);
  }, [lazyActive, lazyPaused, reelContext, wall, settings.lazyModeIntervalSec]);

  // Global Keyboard Shortcuts (including Desktop Feed j/k/v/s/c/o & Theme cycle t)
  useEffect(() => {
    const focusCardAt = (idx: number) => {
      const card = document.querySelector<HTMLElement>(`[data-feed-post-index="${idx}"]`);
      if (!card) return;
      card.scrollIntoView({ behavior: 'smooth', block: 'center' });
      card.style.outline = '2px solid var(--accent)';
      card.style.outlineOffset = '3px';
      card.style.borderRadius = '14px';
      window.setTimeout(() => {
        card.style.outline = '';
        card.style.outlineOffset = '';
      }, 950);
    };

    const onKeyDown = (e: KeyboardEvent) => {
      // Global Panic/Boss Cover hotkey 'B' (works even inside Reel unless typing in an input!)
      if (
        (e.key === 'b' || e.key === 'B') &&
        !e.metaKey &&
        !e.ctrlKey &&
        !e.altKey &&
        settings.enablePanicButton &&
        !(
          e.target instanceof HTMLInputElement ||
          e.target instanceof HTMLTextAreaElement ||
          e.target instanceof HTMLSelectElement
        ) &&
        !reelContext
      ) {
        e.preventDefault();
        togglePanic();
        return;
      }
      if ((e.ctrlKey || e.metaKey) && !e.altKey && /^[zy]$/i.test(e.key)) {
        // Text fields keep their own undo
        const el = e.target;
        if (el instanceof HTMLTextAreaElement || (el instanceof HTMLInputElement && /^(text|search|number|url|email|password)$/.test(el.type))) return;
        e.preventDefault();
        void (e.shiftKey || e.key.toLowerCase() === 'y' ? redo() : undo());
        return;
      }
      if (reelContext || wall) return;
      if (e.key === 'Escape') {
        if (selection && !commandOpen && !rightMenuOpen && !activeCommentsPost) {
          setSelecting(false);
          return;
        }
        if (commandOpen) {
          e.preventDefault();
          setCommandOpen(false);
        } else if (rightMenuOpen) {
          setRightMenuOpen(false);
        } else if (activeProfileUser) {
          closeUserProfile();
        } else if (activeCommentsPost) {
          closeComments();
        } else if (balancesDrawerOpen) {
          setBalancesDrawerOpen(false);
        }
        return;
      }
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setCommandOpen(true);
        return;
      }
      if (
        e.target instanceof HTMLInputElement ||
        e.target instanceof HTMLTextAreaElement ||
        e.target instanceof HTMLSelectElement
      ) {
        return;
      }
      if (e.key === '/') {
        e.preventDefault();
        setCommandOpen(true);
      } else if (e.key === '[') {
        setLeftRailOpen(!leftRailOpen);
      } else if (e.key === ']') {
        setBalancesDrawerOpen(!balancesDrawerOpen);
      } else if (e.key === 'r') {
        openRandomSubreddit();
      } else if (e.key === 'x' && !e.ctrlKey && !e.metaKey && settings.enableMultiSelect && !activeCommentsPost) {
        setSelecting(!selection);
      } else if (e.key === 'w' && !e.ctrlKey && !e.metaKey && settings.enableVideoWall && !activeCommentsPost) {
        openWall();
      } else if (e.key === 'l') {
        toggleLazyMode();
      } else if (e.key === 't' && !commandOpen && !activeCommentsPost) {
        const curIdx = EXPERIENCE_PRESETS.findIndex(
          (p) =>
            p.settings.theme === settings.theme &&
            p.settings.layoutMode === settings.layoutMode,
        );
        const nextPreset = EXPERIENCE_PRESETS[(curIdx + 1) % EXPERIENCE_PRESETS.length];
        applyExperiencePreset(nextPreset.id);
      } else if ((e.key === '+' || e.key === '=') && !e.metaKey && !e.ctrlKey && !e.altKey) {
        const nextScale = stepUiScale(settings.uiScale, 1);
        if (nextScale !== settings.uiScale) {
          updateSettings({ uiScale: nextScale });
          pushToast({ message: `UI scale: ${formatUiScalePercent(nextScale)}`, tone: 'info' });
        }
      } else if (e.key === '-' && !e.metaKey && !e.ctrlKey && !e.altKey) {
        const nextScale = stepUiScale(settings.uiScale, -1);
        if (nextScale !== settings.uiScale) {
          updateSettings({ uiScale: nextScale });
          pushToast({ message: `UI scale: ${formatUiScalePercent(nextScale)}`, tone: 'info' });
        }
      } else if (e.key === 'f' && section === 'feed') {
        const mediaPosts = getRankedFeedPosts().filter((p) =>
          ['image', 'gallery', 'video', 'gif', 'embed'].includes(p.mediaKind),
        );
        if (mediaPosts.length > 0) openReel(mediaPosts, 0);
      } else if (section === 'feed' && !commandOpen && !activeCommentsPost && !activeProfileUser) {
        const ranked = getRankedFeedPosts();
        if (ranked.length === 0) return;

        if (e.key === 'j') {
          e.preventDefault();
          const next = Math.min(ranked.length - 1, focusedFeedIdxRef.current + 1);
          focusedFeedIdxRef.current = next;
          focusCardAt(next);
        } else if (e.key === 'k') {
          e.preventDefault();
          const prev = Math.max(0, focusedFeedIdxRef.current <= 0 ? 0 : focusedFeedIdxRef.current - 1);
          focusedFeedIdxRef.current = prev;
          focusCardAt(prev);
        } else if (focusedFeedIdxRef.current >= 0 && ranked[focusedFeedIdxRef.current]) {
          const targetPost = ranked[focusedFeedIdxRef.current];
          if (e.key === 'v') {
            votePost(targetPost, 1);
          } else if (e.key === 's') {
            toggleSavePost(targetPost);
          } else if (e.key === 'c') {
            openComments(targetPost);
          } else if (e.key === 'o') {
            openReel(ranked, focusedFeedIdxRef.current);
          }
        }
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [
    reelContext,
    commandOpen,
    leftRailOpen,
    balancesDrawerOpen,
    rightMenuOpen,
    section,
    settings.theme,
    settings.layoutMode,
    settings.uiScale,
    settings.enablePanicButton,
    settings.enableMultiSelect,
    settings.enableVideoWall,
    selection,
    setSelecting,
    wall,
    openWall,
    activeCommentsPost,
    activeProfileUser,
    setCommandOpen,
    setLeftRailOpen,
    setBalancesDrawerOpen,
    setRightMenuOpen,
    updateSettings,
    pushToast,
    applyExperiencePreset,
    openRandomSubreddit,
    toggleLazyMode,
    togglePanic,
    getRankedFeedPosts,
    votePost,
    toggleSavePost,
    openComments,
    openReel,
    closeComments,
    undo,
    redo,
    closeUserProfile,
  ]);

  return (
    <div
      className="h-dvh-screen w-full flex overflow-hidden"
      style={{ backgroundColor: 'var(--bg-canvas)', color: 'var(--text-primary)' }}
    >
      {/* Desktop Collapsible Left Navigation Rail */}
      {leftRailOpen && (
        <div className="hidden md:flex h-full shrink-0">
          <LeftNavRail />
        </div>
      )}

      {/* Main Content Column */}
      <div className="flex-1 min-w-0 flex flex-col h-full">
        <TopBar />

        <div className="flex-1 min-h-0 flex overflow-hidden">
          <main
            id="viewer-main-scroll"
            className="flex-1 min-w-0 overflow-y-auto pb-20 md:pb-6"
          >
            {section === 'feed' && <FeedView />}
            {section === 'search' && <SearchResultsView />}
            {section === 'user' && <UserFeedView />}
            {section === 'creators' && <CreatorsFeedView />}
            {section === 'foryou' && <ForYouView />}
            {section === 'library' && <LibraryView />}
            {section === 'history' && <HistoryView />}
            {section === 'stats' && <StatsWrappedView />}
            {section === 'inbox' && <InboxView />}
            {section === 'account' && <AccountSyncView />}
            {section === 'settings' && <SettingsView />}
          </main>

          {/* On-Demand Right Equalizer & Weights Drawer (Desktop) */}
          {balancesDrawerOpen && section === 'feed' && (
            <div className="hidden md:flex h-full shrink-0">
              <BalancesDrawer onClose={() => setBalancesDrawerOpen(false)} />
            </div>
          )}
        </div>
      </div>

      {/* Mobile Thumb-Zone Bottom Tab Bar, Sheets & Right Quick-Controls Menu */}
      <MobileBottomNav />
      <MobileSheets />
      <RightControlDrawer />
      <FilterPanel />

      {/* Consistent Slide-Over Drawers & Darkroom Overlays */}
      {activeCommentsPost && settings.layoutMode !== 'split' && (
        <CommentsDrawer post={activeCommentsPost} onClose={closeComments} />
      )}

      {activeProfileUser && (
        <UserProfileModal username={activeProfileUser} onClose={closeUserProfile} />
      )}

      <CommandSearchModal />
      <AddToFeedModal />
      <FullscreenReel />
      <VideoWall />
      <SelectionBar />
      <PrivacyOverlays />

      {/* Subtle Toast Stack (with Undo for Hide) */}
      {toasts.length > 0 && (
        <div
          aria-live="polite"
          className={`fixed ${selection ? 'bottom-[92px]' : 'bottom-[74px] md:bottom-5'} left-1/2 -translate-x-1/2 z-50 flex flex-col gap-2 w-[calc(100%-24px)] max-w-[360px]`}
        >
          {toasts.map((t) => (
            <div
              key={t.id}
              className="px-3.5 py-2.5 rounded-xl border shadow-xl flex items-center justify-between gap-3 text-xs"
              style={{
                backgroundColor: 'var(--bg-surface)',
                borderColor: t.tone === 'error' ? '#ef4444' : 'var(--border-strong)',
                color: 'var(--text-primary)',
              }}
            >
              <span>{t.message}</span>
              <div className="flex items-center gap-1.5 shrink-0">
                {t.undoAction && (
                  <button
                    type="button"
                    onClick={() => {
                      if (t.undoAction) runWithoutUndo(t.undoAction);
                      dismissToast(t.id);
                    }}
                    className="font-semibold hover:underline"
                    style={{ color: 'var(--accent)' }}
                  >
                    {t.undoLabel || 'Undo'}
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => dismissToast(t.id)}
                  aria-label="Dismiss notification"
                  className="p-0.5 rounded hover:bg-[var(--bg-hover)]"
                  style={{ color: 'var(--text-muted)' }}
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

export default function App() {
  useFeedPrefetch();
  return (
    <ViewerErrorBoundary>
      <ViewerAppInner />
    </ViewerErrorBoundary>
  );
}
