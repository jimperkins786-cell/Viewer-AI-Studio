import React, { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import {
  ArrowBigDown,
  ArrowBigUp,
  Bookmark,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ChevronUp,
  Columns2,
  Download,
  EyeOff,
  FlipHorizontal2,
  GalleryHorizontalEnd,
  Grid,
  Maximize,
  Minimize2,
  Mouse,
  MoveHorizontal,
  MoveVertical,
  MessageSquare,
  Pause,
  Play,
  RotateCw,
  Rows,
  Share2,
  Sparkles,
  X,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import { useViewerStore } from '../store/viewerStore';
import { postOriginLabel } from '../core/types';
import { clearCurrentReelView, setCurrentReelView } from '../core/tabClone';
import { sharePostLink } from '../core/uiScale';
import { downloadFile } from '../core/downloadMedia';
import { useKept } from '../store/kept';
import {
  resolveGalleryItemUrlForQuality,
  resolveImageUrlForQuality,
  resolvePreviewPlaceholderUrl,
} from '../core/mediaQuality';
import { PinchZoomContainer, type CarriedZoom, type PinchZoomStatus } from './PinchZoomContainer';
import { UniversalMediaPlayer } from './UniversalMediaPlayer';
import { UniversalEmbedPlayer } from './UniversalEmbedPlayer';
import { ProgressiveImage, preloadImageUrl } from './ProgressiveImage';
import { getMediaAccelerator } from '../core/mediaAccelerator';
import type { SwipeEdge } from '../core/pinchZoom';
import {
  createSideButtonDeduper,
  isMouseParked,
  markSideButtonHandled,
  sideButtonForKey,
  stepForSideButton,
} from '../core/reelPointer';
import { type StageFit } from '../core/stageFit';
import type { RedditPost, ViewerSettings } from '../core/types';
import type { ImageFitMode } from './ZoomableImageStage';
import { isScrollableFitMode, scrollAxisForFitMode } from '../core/mediaViewportMath';
import { AppLink, PostLinkContext } from './AppLink';
import { postPath, subPath, userPath } from '../core/appLinks';

function readStoredFitMode(key: string, fallback: ImageFitMode): ImageFitMode {
  try {
    const val = window.localStorage.getItem(key);
    if (val === 'fit' || val === 'fit-width' || val === 'fit-height' || val === 'actual') return val;
  } catch {
    // ignore storage errors
  }
  return fallback;
}

type ReelViewMode = 'slide' | 'comic' | 'grid' | 'spread';

function resolveInitialViewMode(
  post: RedditPost | undefined,
  settings: ViewerSettings,
  requestedMode?: ReelViewMode,
): ReelViewMode {
  if (!post || !post.gallery || post.gallery.length <= 1) return 'slide';
  if (requestedMode) return requestedMode;
  const isGifGallery = post.gallery.some((item) => item.isAnimated);
  if (isGifGallery) {
    const mode = settings.defaultGifGalleryMode || 'carousel';
    return mode === 'comic' ? 'comic' : mode === 'grid' ? 'grid' : 'slide';
  }
  if (settings.defaultGalleryMode === 'comic') return 'comic';
  if (settings.defaultGalleryMode === 'grid') return 'grid';
  return 'slide';
}

const MOUSE_IDLE_HIDE_MS = 1100;

const FIT_BUTTONS = [
  { mode: 'fit-height', label: 'Fill height', shortcut: 'V', Icon: MoveVertical },
  { mode: 'fit-width', label: 'Fill width', shortcut: 'W', Icon: MoveHorizontal },
] as const;

export function FullscreenReel() {
  const {
    reelContext,
    extendReel,
    closeReel,
    setReelActivePostId,
    entities,
    settings,
    votePost,
    openSuggestions,
    queueSimilarInReel,
    toggleSavePost,
    openComments,
    openSubreddit,
    openUserProfile,
    markPostRead,
    recordPostView,
  } = useViewerStore();

  const [postIdx, setPostIdx] = useState(reelContext?.initialIndex || 0);
  const [slideIdx, setSlideIdx] = useState(0);
  const [viewMode, setViewMode] = useState<ReelViewMode>('slide');
  const reelBarMode = settings.reelBarMode || 'frame';
  const isDockedBars = reelBarMode !== 'overlay';
  const [hudVisible, setHudVisible] = useState(isDockedBars);
  const [similarMenuOpen, setSimilarMenuOpen] = useState(false);
  const [cursorHidden, setCursorHidden] = useState(false);
  const [isBrowserFullscreen, setIsBrowserFullscreen] = useState(
    () => typeof document !== 'undefined' && Boolean(document.fullscreenElement),
  );
  const bottomHudRef = useRef<HTMLDivElement>(null);
  const galleryVideoRef = useRef<HTMLVideoElement>(null);
  const [bottomHudHeight, setBottomHudHeight] = useState(0);
  const lastPointerTypeRef = useRef('mouse');
  const [slideshowOn, setSlideshowOn] = useState(false);
  const loopCountRef = useRef(0);

  const [comicFitMode, setComicFitMode] = useState<ImageFitMode>(() =>
    readStoredFitMode('viewer_comic_fit_mode', 'fit-width'),
  );
  const [imageFitMode, setImageFitMode] = useState<ImageFitMode>(() =>
    readStoredFitMode('viewer_image_fit_mode', 'fit'),
  );

  const [videoFitMode, setVideoFitMode] = useState<ImageFitMode>(() =>
    readStoredFitMode('viewer_video_fit_mode', 'fit'),
  );
  const [currentZoom, setCurrentZoom] = useState(1);
  const [zoomResetNonce, setZoomResetNonce] = useState(0);
  const [zoomStepSignal, setZoomStepSignal] = useState<{ delta: number; nonce: number } | null>(null);
  const stepZoom = useCallback((delta: number) => {
    setZoomStepSignal((prev) => ({ delta, nonce: (prev?.nonce || 0) + 1 }));
  }, []);

  const [imgRotation, setImgRotation] = useState(0);
  const [imgFlipped, setImgFlipped] = useState(false);

  const fitToggleRef = useRef<(mode: ImageFitMode) => void>(() => {});
  const zoomBlockSwipeRef = useRef(false);
  // Pictures share one zoom level, so reading on keeps the size you picked
  const carriedZoomRef = useRef<CarriedZoom>({ scale: 1, x: 0 });
  const touchStartRef = useRef<{ x: number; y: number; time: number } | null>(null);

  const resetImageTransforms = useCallback(() => {
    setImgRotation(0);
    setImgFlipped(false);
    setCurrentZoom(1);
    zoomBlockSwipeRef.current = false;
  }, []);

  const handleZoomChange = useCallback((status: PinchZoomStatus) => {
    zoomBlockSwipeRef.current = status.blockSwipe;
    setCurrentZoom(status.scale);
  }, []);

  const handleComicFitChange = useCallback((mode: ImageFitMode) => {
    setComicFitMode(mode);
    try {
      window.localStorage.setItem('viewer_comic_fit_mode', mode);
    } catch {
      // ignore
    }
  }, []);

  const handleImageFitChange = useCallback((mode: ImageFitMode) => {
    setImageFitMode(mode);
    try {
      window.localStorage.setItem('viewer_image_fit_mode', mode);
    } catch {
      // ignore
    }
  }, []);

  const handleVideoFitChange = useCallback((mode: ImageFitMode) => {
    setVideoFitMode(mode);
    try {
      window.localStorage.setItem('viewer_video_fit_mode', mode);
    } catch {
      // ignore
    }
  }, []);

  const toggleHud = useCallback(() => {
    setHudVisible((prev) => {
      const next = !prev;
      if (!next && document.activeElement instanceof HTMLElement) {
        document.activeElement.blur();
      }
      return next;
    });
  }, []);

  const isVideoPostRef = useRef(false);
  const mouseAutoHide = settings.reelMouseReveal !== 'click';
  // Whenever overlays auto-hide/reappear, float them over the full-height stage so moving the mouse
  // or hiding/showing overlays NEVER rescales or shifts the image/comic/video.
  const floatingHud = !isDockedBars || mouseAutoHide;
  const revealOnMove = mouseAutoHide;
  const handleStageTap = useCallback(() => {
    // Clicking when the UI is hidden always brings it back (even in mouse-move reveal mode).
    if (!hudVisible) {
      setHudVisible(true);
      setCursorHidden(false);
      return;
    }
    if (!floatingHud || !isVideoPostRef.current || lastPointerTypeRef.current !== 'mouse' || !revealOnMove) toggleHud();
  }, [hudVisible, floatingHud, toggleHud, revealOnMove]);

  const hudVisibleRef = useRef(hudVisible);
  hudVisibleRef.current = hudVisible;
  const similarMenuOpenRef = useRef(similarMenuOpen);
  similarMenuOpenRef.current = similarMenuOpen;
  const scheduleIdleHideRef = useRef<() => void>(() => {});

  const toggleBrowserFullscreen = useCallback(() => {
    if (typeof document === 'undefined' || !document.fullscreenEnabled) return;
    if (document.fullscreenElement) {
      void document.exitFullscreen().catch(() => {});
    } else {
      void document.documentElement.requestFullscreen().catch(() => {});
    }
  }, []);

  useEffect(() => {
    if (typeof document === 'undefined') return;
    const syncFs = () => setIsBrowserFullscreen(Boolean(document.fullscreenElement));
    document.addEventListener('fullscreenchange', syncFs);
    return () => document.removeEventListener('fullscreenchange', syncFs);
  }, []);

  const handleStageDoubleClick = useCallback(() => {
    // When UI/overlays are hidden (including in browser fullscreen), double-click reveals overlays
    // while REMAINING in browser fullscreen. When overlays are visible, double-click hides them
    // and enters browser fullscreen if not already in it.
    if (!hudVisibleRef.current) {
      setHudVisible(true);
      setCursorHidden(false);
      return;
    }
    setHudVisible(false);
    if (document.activeElement instanceof HTMLElement) document.activeElement.blur();
    if (typeof document !== 'undefined' && document.fullscreenEnabled && !document.fullscreenElement) {
      void document.documentElement.requestFullscreen().catch(() => {});
    }
  }, []);

  const reelOpen = Boolean(reelContext);
  useEffect(() => {
    if (!reelOpen) return;
    let anchor: { x: number; y: number } | null = null;
    let timer: number | null = null;
    let buttonHeld = false;
    let parked = false;

    const hideNow = () => {
      if (timer !== null) window.clearTimeout(timer);
      timer = null;
      if (document.activeElement instanceof HTMLElement) document.activeElement.blur();
      setHudVisible(false);
      setCursorHidden(true);
    };

    const hideWhenIdle = () => {
      if (!mouseAutoHide) return;
      if (timer !== null) window.clearTimeout(timer);
      timer = window.setTimeout(() => {
        timer = null;
        if (buttonHeld || similarMenuOpenRef.current) {
          hideWhenIdle();
          return;
        }
        hideNow();
      }, MOUSE_IDLE_HIDE_MS);
    };
    scheduleIdleHideRef.current = hideWhenIdle;

    const onMove = (e: PointerEvent) => {
      lastPointerTypeRef.current = e.pointerType;
      if (e.pointerType !== 'mouse') return;
      buttonHeld = e.buttons !== 0;
      // Pushed to the far right edge (offscreen): hide overlays immediately and stay parked
      // so clicking through comics or nudging the mouse near the edge never pops them back up.
      const nowParked = isMouseParked(parked, e.clientX, window.innerWidth);
      if (nowParked && !parked && !buttonHeld) hideNow();
      if (nowParked) {
        parked = true;
        anchor = { x: e.screenX, y: e.screenY };
        return;
      }
      parked = false;
      if (!mouseAutoHide) return;
      // Browsers re-send the same position when layout shifts under a still cursor, and optical
      // sensors jitter by a pixel; neither is the user moving the mouse.
      if (!anchor) {
        anchor = { x: e.screenX, y: e.screenY };
        if (hudVisibleRef.current) hideWhenIdle();
        return;
      }
      if (Math.hypot(e.screenX - anchor.x, e.screenY - anchor.y) < 3) return;
      anchor = { x: e.screenX, y: e.screenY };
      setCursorHidden(false);
      // On comics/images/galleries, moving the mouse freely must NOT unhide the UI overlays
      // (use center click or double-click when you want them). On videos, moving the mouse reveals
      // the floating controls without rescaling or exiting fullscreen.
      if (isVideoPostRef.current) {
        setHudVisible(true);
        hideWhenIdle();
      } else if (hudVisibleRef.current) {
        hideWhenIdle();
      }
    };
    const onButton = (e: PointerEvent) => {
      lastPointerTypeRef.current = e.pointerType;
      if (e.pointerType === 'mouse') {
        buttonHeld = e.buttons !== 0;
        if (!buttonHeld && !parked && hudVisibleRef.current && mouseAutoHide) {
          hideWhenIdle();
        }
        return;
      }
      // Switched to touch: the HUD is back under tap control
      if (timer !== null) window.clearTimeout(timer);
      timer = null;
      setCursorHidden(false);
    };

    const onLeaveWindow = (e: PointerEvent) => {
      if (e.pointerType !== 'mouse' || e.buttons !== 0) return;
      if (e.clientX >= window.innerWidth - 6) {
        parked = true;
        hideNow();
        return;
      }
      if (mouseAutoHide) hideNow();
    };

    window.addEventListener('pointermove', onMove, { capture: true, passive: true });
    document.documentElement.addEventListener('pointerleave', onLeaveWindow);
    window.addEventListener('pointerdown', onButton, { capture: true, passive: true });
    window.addEventListener('pointerup', onButton, { capture: true, passive: true });
    return () => {
      if (timer !== null) window.clearTimeout(timer);
      scheduleIdleHideRef.current = () => {};
      setCursorHidden(false);
      window.removeEventListener('pointermove', onMove, true);
      document.documentElement.removeEventListener('pointerleave', onLeaveWindow);
      window.removeEventListener('pointerdown', onButton, true);
      window.removeEventListener('pointerup', onButton, true);
    };
  }, [reelOpen, mouseAutoHide]);

  // Whenever overlays become visible on desktop mouse (opening reel, clicking, or double-clicking),
  // start the idle timer immediately so leaving the mouse still always hides them.
  useEffect(() => {
    if (!reelOpen || !mouseAutoHide || !hudVisible || similarMenuOpen) return;
    if (lastPointerTypeRef.current !== 'mouse') return;
    scheduleIdleHideRef.current();
  }, [reelOpen, mouseAutoHide, hudVisible, similarMenuOpen]);

  useLayoutEffect(() => {
    const bar = bottomHudRef.current;
    if (!hudVisible || !bar) return;
    const measure = () => setBottomHudHeight(bar.offsetHeight);
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(bar);
    return () => observer.disconnect();
  }, [hudVisible]);

  const posts = reelContext?.posts || [];
  const rawPost = posts[postIdx];
  const { post } = useKept(rawPost ? entities[rawPost.fullName] || rawPost : undefined);
  const gallery = post?.gallery || [];
  const isGifGallery = gallery.some((item) => item.isAnimated);

  useEffect(() => {
    if (reelContext) {
      const startPost = reelContext.posts[reelContext.initialIndex];
      setPostIdx(reelContext.initialIndex);
      setSlideIdx(reelContext.initialSlideIndex || 0);
      setViewMode(resolveInitialViewMode(startPost, settings, reelContext.initialViewMode));
      setHudVisible(isDockedBars);
      carriedZoomRef.current = { scale: 1, x: 0 };
      resetImageTransforms();
    }
    // Posts added to the end of an open reel must not send it back to where it started
  }, [
    reelContext?.openedAt,
    isDockedBars,
    settings.defaultGalleryMode,
    settings.defaultGifGalleryMode,
    resetImageTransforms,
  ]);

  useEffect(() => {
    resetImageTransforms();
  }, [post?.id, slideIdx, viewMode, resetImageTransforms]);

  useEffect(() => {
    if (!reelContext || !post) return;
    if (gallery.length > 1) {
      [gallery[slideIdx + 1], gallery[slideIdx + 2], gallery[slideIdx - 1]].forEach((item) => {
        if (!item) return;
        preloadImageUrl(item.url);
        if (item.originalUrl && item.originalUrl !== item.url) {
          preloadImageUrl(item.originalUrl);
        }
      });
    }
    const neighbors = [posts[postIdx + 1], posts[postIdx + 2], posts[postIdx + 3], posts[postIdx - 1]].filter(
      (n): n is RedditPost => Boolean(n),
    );
    if (neighbors.length > 0) {
      void getMediaAccelerator().warmPostsMedia(neighbors, settings.mediaQuality || 'max', {
        preferOriginal: true,
        maxHlsWarm: 3,
        maxFullImages: 4,
      });
      neighbors.forEach((neighbor) => {
        const firstPreview = neighbor.gallery?.[0]?.url || neighbor.imageUrl;
        const firstHd = neighbor.gallery?.[0]?.originalUrl || neighbor.originalImageUrl;
        if (firstPreview) preloadImageUrl(firstPreview);
        if (firstHd && firstHd !== firstPreview) preloadImageUrl(firstHd);
      });
    }
  }, [reelContext, post, postIdx, slideIdx, gallery, posts, settings.mediaQuality]);

  useEffect(() => {
    if (posts.length > 0 && postIdx >= posts.length - 8) void extendReel();
  }, [postIdx, posts.length, extendReel]);

  useEffect(() => {
    if (post) {
      loopCountRef.current = 0;
      setReelActivePostId(post.id);
      markPostRead(post.id, true);
      recordPostView(post);
    }
  }, [post?.id, setReelActivePostId, markPostRead, recordPostView]);

  useEffect(() => {
    if (!reelContext) {
      clearCurrentReelView();
      return;
    }
    setCurrentReelView(slideIdx, viewMode);
  }, [reelContext, slideIdx, viewMode]);

  useEffect(() => {
    if (!reelContext || !settings.enableWakeLock) return;
    const nav = navigator as Navigator & {
      wakeLock?: { request: (type: 'screen') => Promise<{ release: () => Promise<void> }> };
    };
    if (!nav.wakeLock) return;
    let sentinel: { release: () => Promise<void> } | null = null;
    let active = true;

    const acquire = async () => {
      try {
        if (!active || document.visibilityState !== 'visible') return;
        sentinel = await nav.wakeLock!.request('screen');
      } catch {
        // ignore
      }
    };

    acquire();
    const onVisibility = () => {
      if (document.visibilityState === 'visible') acquire();
    };
    document.addEventListener('visibilitychange', onVisibility);
    return () => {
      active = false;
      document.removeEventListener('visibilitychange', onVisibility);
      sentinel?.release().catch(() => {});
    };
  }, [reelContext, settings.enableWakeLock]);

  const goNextPost = useCallback(() => {
    setPostIdx((i) => {
      const next = Math.min(posts.length - 1, i + 1);
      if (next !== i) {
        setSlideIdx(0);
        setViewMode(resolveInitialViewMode(posts[next], settings));
      }
      return next;
    });
  }, [posts, settings]);

  const goPrevPost = useCallback(() => {
    setPostIdx((i) => {
      const prev = Math.max(0, i - 1);
      if (prev !== i) {
        setSlideIdx(0);
        setViewMode(resolveInitialViewMode(posts[prev], settings));
      }
      return prev;
    });
  }, [posts, settings]);

  const goNextSlideOrPost = useCallback(() => {
    if (gallery.length > 1 && slideIdx < gallery.length - 1) {
      setSlideIdx((s) => s + 1);
    } else if (postIdx < posts.length - 1) {
      goNextPost();
    }
  }, [gallery.length, slideIdx, postIdx, posts.length, goNextPost]);

  const goPrevSlideOrPost = useCallback(() => {
    if (gallery.length > 1 && slideIdx > 0) {
      setSlideIdx((s) => s - 1);
    } else if (postIdx > 0) {
      goPrevPost();
    }
  }, [gallery.length, slideIdx, postIdx, goPrevPost]);

  // Mouse side buttons (back / forward, including Keychron M6) step through posts instead of leaving the page
  useEffect(() => {
    if (!reelOpen || settings.reelSideButtons === 'off') return;
    const deduper = createSideButtonDeduper(280);
    const step = (button: number, phase: 'down' | 'up') => {
      const dir = stepForSideButton(button, settings.reelSideButtons);
      if (dir === null) return false;
      markSideButtonHandled();
      if (!deduper.shouldStep(button, phase)) return true;
      if (dir === 'next') goNextPost();
      else goPrevPost();
      return true;
    };
    const onDown = (e: MouseEvent | PointerEvent) => {
      if (e.button !== 3 && e.button !== 4) return;
      e.preventDefault();
      e.stopPropagation();
      e.stopImmediatePropagation();
      step(e.button, 'down');
    };
    // The browser goes back or forward when the button is released, so that has to be stopped too.
    // If mousedown was swallowed (e.g. cursor pushed to the right screen edge), mouseup/auxclick still steps.
    const onUp = (e: MouseEvent | PointerEvent) => {
      if (e.button !== 3 && e.button !== 4) return;
      e.preventDefault();
      e.stopPropagation();
      e.stopImmediatePropagation();
      step(e.button, 'up');
    };
    const onKey = (e: KeyboardEvent) => {
      const button = sideButtonForKey(e);
      if (button === null) return;
      e.preventDefault();
      e.stopPropagation();
      e.stopImmediatePropagation();
      if (!e.repeat) step(button, e.type === 'keyup' ? 'up' : 'down');
    };
    window.addEventListener('pointerdown', onDown, true);
    window.addEventListener('mousedown', onDown, true);
    window.addEventListener('pointerup', onUp, true);
    window.addEventListener('mouseup', onUp, true);
    window.addEventListener('auxclick', onUp, true);
    window.addEventListener('keydown', onKey, true);
    window.addEventListener('keyup', onKey, true);
    return () => {
      window.removeEventListener('pointerdown', onDown, true);
      window.removeEventListener('mousedown', onDown, true);
      window.removeEventListener('pointerup', onUp, true);
      window.removeEventListener('mouseup', onUp, true);
      window.removeEventListener('auxclick', onUp, true);
      window.removeEventListener('keydown', onKey, true);
      window.removeEventListener('keyup', onKey, true);
    };
  }, [reelOpen, settings.reelSideButtons, goNextPost, goPrevPost]);

  useEffect(() => {
    if (!slideshowOn || !reelContext) return;
    const timer = window.setInterval(() => {
      goNextSlideOrPost();
    }, settings.slideshowIntervalSec * 1000);
    return () => window.clearInterval(timer);
  }, [slideshowOn, reelContext, settings.slideshowIntervalSec, goNextSlideOrPost]);

  const handleVideoLoopComplete = useCallback(() => {
    if (slideshowOn) {
      goNextPost();
      return;
    }
    if (settings.reelAutoAdvanceLoops > 0) {
      loopCountRef.current += 1;
      if (loopCountRef.current >= settings.reelAutoAdvanceLoops) {
        loopCountRef.current = 0;
        goNextPost();
      }
    }
  }, [slideshowOn, settings.reelAutoAdvanceLoops, goNextPost]);

  useEffect(() => {
    if (!reelContext || !post) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement) return;
      if (e.altKey || e.ctrlKey || e.metaKey) return;
      switch (e.key) {
        case 'Escape':
          e.preventDefault();
          if (viewMode === 'grid') setViewMode('slide');
          else closeReel();
          break;
        case 'j':
        case 'ArrowDown':
          e.preventDefault();
          goNextPost();
          break;
        case 'k':
        case 'ArrowUp':
          e.preventDefault();
          goPrevPost();
          break;
        case 'ArrowRight':
          e.preventDefault();
          if (post.video && (post.mediaKind === 'video' || post.mediaKind === 'gif')) {
            window.dispatchEvent(new CustomEvent('viewer:video-seek', { detail: { delta: 5 } }));
          } else if (settings.comicReadingDirection === 'rtl') goPrevSlideOrPost();
          else goNextSlideOrPost();
          break;
        case 'ArrowLeft':
          e.preventDefault();
          if (post.video && (post.mediaKind === 'video' || post.mediaKind === 'gif')) {
            window.dispatchEvent(new CustomEvent('viewer:video-seek', { detail: { delta: -5 } }));
          } else if (settings.comicReadingDirection === 'rtl') goNextSlideOrPost();
          else goPrevSlideOrPost();
          break;
        case 'u':
          votePost(post, 1);
          break;
        case 'd':
          votePost(post, -1);
          break;
        case 'b':
          toggleSavePost(post);
          break;
        case 'h':
        case 'H':
          e.preventDefault();
          toggleHud();
          break;
        case 'g':
        case 'G':
          if (gallery.length > 1) setViewMode((m) => (m === 'grid' ? 'slide' : 'grid'));
          break;
        case 'c':
        case 'C':
          if (gallery.length > 1) setViewMode((m) => (m === 'comic' ? 'slide' : 'comic'));
          break;
        case '1':
          if (gallery.length > 1) setViewMode('slide');
          break;
        case '2':
          if (gallery.length > 1) setViewMode((m) => (m === 'spread' ? 'slide' : 'spread'));
          break;
        case ' ':
          if (galleryVideoRef.current) {
            e.preventDefault();
            if (galleryVideoRef.current.paused) void galleryVideoRef.current.play().catch(() => {});
            else galleryVideoRef.current.pause();
          }
          break;
        case 'p':
        case 'P':
          setSlideshowOn((v) => !v);
          break;
        case 'v':
        case 'V':
          fitToggleRef.current('fit-height');
          break;
        case 'w':
        case 'W':
          fitToggleRef.current('fit-width');
          break;
        case 'f':
        case 'F':
          e.preventDefault();
          toggleBrowserFullscreen();
          break;
      }
    };
    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  }, [
    reelContext,
    post,
    viewMode,
    gallery.length,
    settings.comicReadingDirection,
    closeReel,
    goNextPost,
    goPrevPost,
    goNextSlideOrPost,
    goPrevSlideOrPost,
    votePost,
    toggleSavePost,
    toggleHud,
    toggleBrowserFullscreen,
  ]);

  if (!reelContext || !post) return null;

  const activeQuality = settings.mediaQuality || 'max';
  const activeImage =
    gallery.length > 0
      ? gallery[slideIdx]?.gifUrl ||
        resolveGalleryItemUrlForQuality(gallery[slideIdx], activeQuality)
      : resolveImageUrlForQuality(post, activeQuality, true);

  const activePreviewImage =
    gallery.length > 0
      ? gallery[slideIdx]?.lowUrl || gallery[slideIdx]?.url
      : resolvePreviewPlaceholderUrl(post, activeImage);

  const activeGalleryMp4 = gallery.length > 0 ? gallery[slideIdx]?.mp4Url : undefined;
  const isVideoPost = Boolean(post.video && (post.mediaKind === 'video' || post.mediaKind === 'gif'));
  isVideoPostRef.current = isVideoPost;

  const isSingleImageStage =
    !isVideoPost &&
    !(viewMode === 'grid' && gallery.length > 1) &&
    !(viewMode === 'comic' && gallery.length > 1) &&
    !(viewMode === 'spread' && gallery.length > 1) &&
    !activeGalleryMp4 &&
    Boolean(activeImage);

  const isComicStage = post.isComic || viewMode === 'comic';
  const isMotionStage = isVideoPost;
  const isVisualStage =
    isVideoPost ||
    Boolean(activeGalleryMp4) ||
    Boolean(activeImage) ||
    (gallery.length > 1 && (viewMode === 'comic' || viewMode === 'spread' || viewMode === 'grid'));
  // Gallery slides (images, GIFs, and mixed image+GIF galleries) share one consistent fit mode
  // so flipping from an image to a GIF slide never abruptly changes fit/zoom behavior.
  const activeFitMode = isMotionStage ? videoFitMode : isComicStage ? comicFitMode : imageFitMode;
  const setActiveFitMode = isMotionStage
    ? handleVideoFitChange
    : isComicStage
      ? handleComicFitChange
      : handleImageFitChange;
  fitToggleRef.current = (mode) => setActiveFitMode(activeFitMode === mode ? 'fit' : mode);
  const videoFit: StageFit = videoFitMode === 'actual' ? 'fit' : videoFitMode;

  const downloadableUrl = isVideoPost
    ? post.video?.mp4Url
    : activeGalleryMp4 || gallery[slideIdx]?.originalUrl || post.originalImageUrl || activeImage;

  const handleDownload = () => {
    if (!downloadableUrl) return;
    const ext = isVideoPost || activeGalleryMp4 ? 'mp4' : 'jpg';
    const safeName = `${post.title.replace(/[^a-zA-Z0-9_-]+/g, '_').slice(0, 40) || 'viewer_media'}.${ext}`;
    void downloadFile(downloadableUrl, safeName);
  };

  const handleComicStripTap = (e: React.MouseEvent<HTMLDivElement>) => {
    // When mouse is parked at the far right edge, clicking steps smoothly through the comic strip
    // (scrolling down a page, or advancing to the next post at the bottom) without popping overlays up.
    if (
      typeof window !== 'undefined' &&
      isMouseParked(true, e.clientX, window.innerWidth) &&
      e.currentTarget
    ) {
      const el = e.currentTarget;
      const canScrollDown = el.scrollHeight > el.clientHeight + 8;
      if (canScrollDown && el.scrollTop + el.clientHeight < el.scrollHeight - 16) {
        el.scrollBy({ top: Math.round(el.clientHeight * 0.85), behavior: 'smooth' });
        return;
      }
      const canScrollRight = el.scrollWidth > el.clientWidth + 8;
      if (canScrollRight && el.scrollLeft + el.clientWidth < el.scrollWidth - 16) {
        el.scrollBy({ left: Math.round(el.clientWidth * 0.85), behavior: 'smooth' });
        return;
      }
      goNextPost();
      return;
    }
    handleStageTap();
  };

  const handleTapWithEdges = (e: React.MouseEvent<HTMLDivElement>) => {
    if (gallery.length > 1 && (viewMode === 'slide' || viewMode === 'spread')) {
      const rect = e.currentTarget?.getBoundingClientRect?.() || {
        left: 0,
        width: typeof window !== 'undefined' ? window.innerWidth : 1,
      };
      const relX = (e.clientX - rect.left) / Math.max(1, rect.width);
      if (relX < 0.22) {
        if (settings.comicReadingDirection === 'rtl') goNextSlideOrPost();
        else goPrevSlideOrPost();
        return;
      }
      if (relX > 0.78) {
        if (settings.comicReadingDirection === 'rtl') goPrevSlideOrPost();
        else goNextSlideOrPost();
        return;
      }
    }
    handleStageTap();
  };

  const handleSwipePastEdge = (edge: SwipeEdge) => {
    const rtl = settings.comicReadingDirection === 'rtl';
    if (edge === 'left') (rtl ? goPrevSlideOrPost : goNextSlideOrPost)();
    else if (edge === 'right') (rtl ? goNextSlideOrPost : goPrevSlideOrPost)();
    else if (settings.enableVerticalReelMode) (edge === 'up' ? goNextPost : goPrevPost)();
  };

  const galleryViewOptions: Array<{
    id: ReelViewMode;
    label: string;
    shortcut: string;
    icon: React.ReactNode;
  }> = [
    { id: 'slide', label: 'Carousel', shortcut: '1', icon: <GalleryHorizontalEnd className="w-3.5 h-3.5" /> },
    { id: 'comic', label: 'Strip', shortcut: 'C', icon: <Rows className="w-3.5 h-3.5" /> },
    { id: 'spread', label: 'Spread', shortcut: '2', icon: <Columns2 className="w-3.5 h-3.5" /> },
    { id: 'grid', label: 'Grid', shortcut: 'G', icon: <Grid className="w-3.5 h-3.5" /> },
  ];

  const pinchResetKey = `${post.id}:${slideIdx}:${viewMode}`;

  return (
    <PostLinkContext.Provider value={postPath(post)}>
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Fullscreen media reel"
      data-post-link={postPath(post)}
      data-origin={post.origin}
      data-testid="fullscreen-reel"
      data-post-index={postIdx}
      data-reel-bar-mode={reelBarMode}
      data-hud-visible={hudVisible ? 'true' : 'false'}
      data-cursor-hidden={cursorHidden ? 'true' : undefined}
      className="fixed inset-0 z-50 bg-[#050608] text-white flex flex-col"
    >
      {/* Top HUD Bar — floats over media whenever auto-hide is active so overlays never rescale the media */}
      {hudVisible && reelBarMode !== 'top-free' && (
        <div
          data-testid="reel-top-hud"
          className={
            !floatingHud
              ? 'relative shrink-0 pt-safe border-b border-white/10 bg-[#07080b] z-20'
              : 'absolute inset-x-0 top-0 pt-safe border-b border-white/10 bg-black/84 backdrop-blur-md z-20'
          }
        >
          <div className="min-h-[46px] px-3 sm:px-4 py-1 flex items-center justify-between gap-2">
            <div className="min-w-0 flex items-center gap-2">
              <span className="font-mono-tabular text-[11px] text-white/60 shrink-0">
                {postIdx + 1}/{posts.length}
              </span>
              <div className="min-w-0">
                <div className="flex items-center gap-1 text-[11px] text-white/70 truncate">
                  <AppLink
                    to={subPath(post.subreddit)}
                    onClick={() => {
                      if (!post.origin) closeReel({ syncScroll: false });
                      if (post.origin) window.open(post.url, '_blank', 'noopener');
                      else openSubreddit(post.subreddit);
                    }}
                    className="font-semibold text-white/90 hover:underline shrink-0"
                  >
                    {postOriginLabel(post)}
                  </AppLink>
                  <span aria-hidden="true">·</span>
                  {post.author && post.author !== '[deleted]' ? (
                    post.origin === 'rule34' ? (
                      <span className="text-white/85 truncate">{post.author}</span>
                    ) : (
                      <AppLink
                        to={userPath(post.author)}
                        onClick={() => openUserProfile(post.author)}
                        className="hover:underline text-white/85 truncate"
                      >
                        u/{post.author}
                      </AppLink>
                    )
                  ) : (
                    <span className="truncate">u/{post.author}</span>
                  )}
                  {gallery.length > 1 && (
                    <span className="shrink-0 font-mono-tabular">
                      · {slideIdx + 1}/{gallery.length}
                    </span>
                  )}
                </div>
                <h2 className="font-display text-xs sm:text-sm font-semibold truncate">
                  {post.title}
                </h2>
              </div>
            </div>

            <div className="flex items-center gap-1 shrink-0">
              {gallery.length > 1 && (
                <div
                  className="flex items-center p-0.5 rounded-lg bg-white/[0.07] border border-white/10"
                  role="group"
                  aria-label="Fullscreen view mode"
                >
                  {galleryViewOptions.map((opt) => {
                    const active = viewMode === opt.id;
                    return (
                      <button
                        key={opt.id}
                        type="button"
                        onClick={() => setViewMode(opt.id)}
                        title={`${opt.label} (${opt.shortcut})`}
                        aria-label={`${opt.label} view`}
                        aria-pressed={active}
                        className={`px-2 py-1 rounded-md text-[11px] font-medium flex items-center gap-1 transition-colors ${
                          active
                            ? 'bg-[var(--accent)] text-white'
                            : 'text-white/75 hover:bg-white/10 hover:text-white'
                        }`}
                      >
                        {opt.icon}
                        <span className="hidden md:inline">{opt.label}</span>
                      </button>
                    );
                  })}
                </div>
              )}

              <button
                type="button"
                onClick={() => setSlideshowOn((v) => !v)}
                title="Auto-slideshow (P)"
                aria-label={slideshowOn ? 'Pause slideshow' : 'Start slideshow'}
                className={`p-1.5 rounded-lg ${slideshowOn ? 'bg-[var(--accent)]' : 'hover:bg-white/10'}`}
              >
                {slideshowOn ? <Pause className="w-4 h-4" /> : <Play className="w-4 h-4" />}
              </button>

              <button
                type="button"
                onClick={toggleHud}
                title="Hide bars for pure edge-to-edge view (H or tap media)"
                aria-label="Hide control bars"
                data-testid="reel-toggle-hud"
                className="p-1.5 rounded-lg hover:bg-white/10 text-white/80 hover:text-white"
              >
                <EyeOff className="w-4 h-4" />
              </button>

              <button
                type="button"
                onClick={toggleBrowserFullscreen}
                title={isBrowserFullscreen ? 'Exit browser fullscreen (F)' : 'Browser fullscreen (F)'}
                aria-label={isBrowserFullscreen ? 'Exit browser fullscreen' : 'Enter browser fullscreen'}
                className="hidden sm:flex p-1.5 rounded-lg hover:bg-white/10"
              >
                {isBrowserFullscreen ? <Minimize2 className="w-4 h-4" /> : <Maximize className="w-4 h-4" />}
              </button>

              <button
                type="button"
                onClick={() => closeReel()}
                aria-label="Close fullscreen reel"
                data-testid="reel-close-btn"
                className="min-h-[38px] min-w-[38px] flex items-center justify-center rounded-lg hover:bg-white/15"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Main Unobstructed Media Stage — 2-finger pinch-zoom on ALL media, zero overlays when HUD hidden */}
      <div
        className="relative flex-1 min-h-0 flex items-center justify-center overflow-hidden"
        onTouchStart={(e) => {
          if (e.touches.length !== 1 || zoomBlockSwipeRef.current) {
            touchStartRef.current = null;
            return;
          }
          touchStartRef.current = {
            x: e.touches[0].clientX,
            y: e.touches[0].clientY,
            time: Date.now(),
          };
        }}
        onTouchEnd={(e) => {
          const start = touchStartRef.current;
          touchStartRef.current = null;
          if (!start || e.changedTouches.length !== 1 || zoomBlockSwipeRef.current) return;
          const dx = e.changedTouches[0].clientX - start.x;
          const dy = e.changedTouches[0].clientY - start.y;
          const dt = Date.now() - start.time;
          if (dt > 550) return;

          if (Math.abs(dx) > 52 && Math.abs(dx) > Math.abs(dy) * 1.4 && viewMode !== 'grid') {
            if (dx < 0) {
              if (settings.comicReadingDirection === 'rtl') goPrevSlideOrPost();
              else goNextSlideOrPost();
            } else {
              if (settings.comicReadingDirection === 'rtl') goNextSlideOrPost();
              else goPrevSlideOrPost();
            }
            return;
          }

          if (
            settings.enableVerticalReelMode &&
            viewMode === 'slide' &&
            Math.abs(dy) > 64 &&
            Math.abs(dy) > Math.abs(dx) * 1.45
          ) {
            if (dy < 0) {
              goNextPost();
            } else if (postIdx > 0) {
              goPrevPost();
            } else if (dy > 130) {
              closeReel();
            }
            return;
          }

          if (dy > 115 && Math.abs(dy) > Math.abs(dx) * 1.6 && viewMode === 'slide') {
            closeReel();
          }
        }}
      >
        {isVideoPost && post.video ? (
          <UniversalMediaPlayer
            key={post.id}
            video={post.video}
            post={post}
            title={post.title}
            sourceUrl={post.url}
            isFullscreen
            resetKey={pinchResetKey}
            zoomResetNonce={zoomResetNonce}
            zoomStepSignal={zoomStepSignal}
            oneHandedWheelZoom={settings.reelWheelZoom}
            externalControlsVisible={hudVisible}
            controlsBottomInset={floatingHud ? bottomHudHeight : 0}
            fitMode={videoFit}
            onZoomChange={handleZoomChange}
            onSwipePastEdge={handleSwipePastEdge}
            onSurfaceTap={handleStageTap}
            onDoubleClickStage={handleStageDoubleClick}
            onHoldBoostChange={(active) => {
              if (active) setHudVisible(false);
            }}
            onLoopComplete={
              slideshowOn || settings.reelAutoAdvanceLoops > 0 ? handleVideoLoopComplete : undefined
            }
          />
        ) : post.mediaKind === 'embed' && post.embed ? (
          <PinchZoomContainer
            resetKey={pinchResetKey}
            zoomResetNonce={zoomResetNonce}
            doubleTapScale={0}
            onTap={handleStageTap}
            onZoomChange={handleZoomChange}
          >
            <div className="w-full max-w-[1100px] px-2 sm:px-6 flex items-center justify-center">
              <UniversalEmbedPlayer
                key={post.id}
                embed={post.embed}
                title={post.title}
                sourceUrl={post.url}
                isFullscreen
              />
            </div>
          </PinchZoomContainer>
        ) : viewMode === 'grid' && gallery.length > 1 ? (
          <PinchZoomContainer
            resetKey={`${pinchResetKey}:${activeFitMode}`}
            zoomResetNonce={zoomResetNonce}
            scrollable
            scrollAxis="y"
            doubleTapScale={0}
            className="no-scrollbar"
            onZoomChange={handleZoomChange}
          >
            <div className={`w-full py-16 ${activeFitMode === 'fit-width' ? 'px-2 sm:px-3' : 'px-4 sm:px-6'}`}>
              <div
                className={`mx-auto grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 gap-3 ${
                  activeFitMode === 'fit-width' ? 'max-w-none' : 'max-w-5xl'
                }`}
              >
                {gallery.map((item, idx) => (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => {
                      setSlideIdx(idx);
                      setViewMode('slide');
                    }}
                    className={`relative ${activeFitMode === 'fit-height' ? 'aspect-[3/4]' : 'aspect-square'} rounded-lg overflow-hidden border-2 bg-black ${
                      idx === slideIdx ? 'border-[var(--accent)]' : 'border-transparent'
                    }`}
                  >
                    {item.mp4Url ? (
                      <video
                        src={item.mp4Url}
                        poster={item.url}
                        playsInline
                        autoPlay
                        loop
                        muted
                        className="w-full h-full object-cover"
                      />
                    ) : (
                      <img
                        src={item.gifUrl || item.url}
                        alt={item.caption || `Page ${idx + 1}`}
                        referrerPolicy="no-referrer"
                        className="w-full h-full object-cover"
                      />
                    )}
                    <span className="absolute bottom-1.5 right-1.5 px-1.5 py-0.5 rounded bg-black/75 text-[11px] font-mono-tabular">
                      {idx + 1}
                    </span>
                  </button>
                ))}
              </div>
            </div>
          </PinchZoomContainer>
        ) : viewMode === 'comic' && gallery.length > 1 ? (
          <PinchZoomContainer
            resetKey={`${pinchResetKey}:${activeFitMode}`}
            zoomResetNonce={zoomResetNonce}
            zoomStepSignal={zoomStepSignal}
            carryRef={carriedZoomRef}
            minScale={0.5}
            onSwipePastEdge={handleSwipePastEdge}
            scrollable
            scrollAxis={activeFitMode === 'fit-height' ? 'x' : 'y'}
            centerHorizontalOnLoad={false}
            oneHandedWheelZoom={settings.reelWheelZoom}
            onDoubleClickStage={handleStageDoubleClick}
            hasEdgeTapZones
            className="no-scrollbar"
            doubleTapScale={2.2}
            onTap={handleComicStripTap}
            onZoomChange={handleZoomChange}
          >
            {activeFitMode === 'fit-height' ? (
              <div className="m-auto flex items-center gap-1 px-2 shrink-0">
                {gallery.map((item, idx) =>
                  item.mp4Url ? (
                    <video
                      key={item.id}
                      src={item.mp4Url}
                      poster={item.url}
                      playsInline
                      autoPlay
                      loop
                      muted
                      className="h-[calc(var(--stage-h,100dvh)*var(--strip-zoom,1))] w-auto max-w-none shrink-0 select-none"
                    />
                  ) : (
                    <ProgressiveImage
                      key={item.id}
                      src={item.gifUrl || resolveGalleryItemUrlForQuality(item, activeQuality)}
                      previewSrc={item.lowUrl || item.url}
                      alt={item.caption || `Page ${idx + 1}`}
                      className="h-[calc(var(--stage-h,100dvh)*var(--strip-zoom,1))] w-auto max-w-none shrink-0 select-none"
                    />
                  ),
                )}
              </div>
            ) : (
              <div className={`w-full my-auto py-3 ${activeFitMode === 'fit-width' ? 'px-0' : 'px-1.5 sm:px-3'}`}>
                <div
                  className="mx-auto flex flex-col items-center gap-0.5 w-full"
                  style={
                    activeFitMode === 'fit-width'
                      ? undefined
                      : { maxWidth: 'calc(880px * var(--strip-zoom, 1))' }
                  }
                >
                  {gallery.map((item, idx) =>
                    item.mp4Url ? (
                      <video
                        key={item.id}
                        src={item.mp4Url}
                        poster={item.url}
                        playsInline
                        autoPlay
                        loop
                        muted
                        className="w-full h-auto select-none"
                      />
                    ) : (
                      <ProgressiveImage
                        key={item.id}
                        src={item.gifUrl || resolveGalleryItemUrlForQuality(item, activeQuality)}
                        previewSrc={item.lowUrl || item.url}
                        alt={item.caption || `Page ${idx + 1}`}
                        className="w-full h-auto select-none"
                      />
                    ),
                  )}
                </div>
              </div>
            )}
          </PinchZoomContainer>
        ) : viewMode === 'spread' && gallery.length > 1 ? (
          <PinchZoomContainer
            resetKey={`${pinchResetKey}:${activeFitMode}`}
            zoomResetNonce={zoomResetNonce}
            zoomStepSignal={zoomStepSignal}
            carryRef={carriedZoomRef}
            minScale={isScrollableFitMode(activeFitMode) ? 0.5 : 1}
            onSwipePastEdge={handleSwipePastEdge}
            scrollable={isScrollableFitMode(activeFitMode)}
            scrollAxis={scrollAxisForFitMode(activeFitMode)}
            oneHandedWheelZoom={settings.reelWheelZoom}
            onHorizontalWheelStep={(dir) => (dir === 'next' ? goNextSlideOrPost() : goPrevSlideOrPost())}
            onDoubleClickStage={handleStageDoubleClick}
            hasEdgeTapZones={gallery.length > 1}
            className="no-scrollbar"
            doubleTapScale={2.2}
            onTap={handleTapWithEdges}
            onZoomChange={handleZoomChange}
          >
            <div
              className={
                activeFitMode === 'fit-height'
                  ? 'm-auto flex items-center justify-center gap-2 px-2 shrink-0'
                  : activeFitMode === 'fit-width'
                    ? 'w-full m-auto flex items-start justify-center gap-1 py-2'
                    : 'w-full h-full flex items-center justify-center gap-2 p-2 sm:p-4'
              }
            >
              {[gallery[slideIdx], gallery[slideIdx + 1]].filter(Boolean).map((item) => {
                const spreadMediaClass =
                  activeFitMode === 'fit-height'
                    ? 'h-[calc(var(--stage-h,100dvh)*var(--strip-zoom,1))] w-auto max-w-none shrink-0 select-none'
                    : activeFitMode === 'fit-width'
                      ? 'w-[49.5%] h-auto select-none'
                      : 'max-h-full max-w-[49%] object-contain select-none';
                return item.mp4Url ? (
                  <video
                    key={item.id}
                    src={item.mp4Url}
                    poster={item.url}
                    playsInline
                    autoPlay
                    loop
                    muted
                    className={spreadMediaClass}
                  />
                ) : (
                  <ProgressiveImage
                    key={item.id}
                    src={item.gifUrl || resolveGalleryItemUrlForQuality(item, activeQuality)}
                    previewSrc={item.lowUrl || item.url}
                    alt={item.caption || post.title}
                    className={spreadMediaClass}
                  />
                );
              })}
            </div>
          </PinchZoomContainer>
        ) : activeGalleryMp4 ? (
          <PinchZoomContainer
            resetKey={`${pinchResetKey}:${activeFitMode}`}
            zoomResetNonce={zoomResetNonce}
            zoomStepSignal={zoomStepSignal}
            carryRef={carriedZoomRef}
            minScale={isScrollableFitMode(activeFitMode) ? 0.5 : 1}
            onSwipePastEdge={handleSwipePastEdge}
            scrollable={isScrollableFitMode(activeFitMode)}
            scrollAxis={scrollAxisForFitMode(activeFitMode)}
            oneHandedWheelZoom={settings.reelWheelZoom}
            onHorizontalWheelStep={
              gallery.length > 1
                ? (dir) => (dir === 'next' ? goNextSlideOrPost() : goPrevSlideOrPost())
                : undefined
            }
            onDoubleClickStage={handleStageDoubleClick}
            hasEdgeTapZones={gallery.length > 1}
            className="no-scrollbar"
            doubleTapScale={2.2}
            onTap={handleTapWithEdges}
            onZoomChange={handleZoomChange}
          >
            <div
              className={
                activeFitMode === 'fit-width'
                  ? 'w-full m-auto flex items-center justify-center'
                  : activeFitMode === 'fit-height'
                    ? 'm-auto flex items-center shrink-0'
                    : activeFitMode === 'actual'
                      ? 'm-auto flex items-center justify-center'
                      : 'w-full h-full flex items-center justify-center'
              }
            >
              <video
                ref={galleryVideoRef}
                key={`${post.id}-${slideIdx}`}
                src={activeGalleryMp4}
                poster={activePreviewImage}
                playsInline
                autoPlay
                loop
                muted
                data-fit={activeFitMode}
                className={
                  activeFitMode === 'fit-width'
                    ? 'w-full h-auto block select-none'
                    : activeFitMode === 'fit-height'
                      ? 'h-[calc(var(--stage-h,100dvh)*var(--strip-zoom,1))] w-auto max-w-none block select-none'
                      : activeFitMode === 'actual'
                        ? 'max-w-none block select-none'
                        : 'max-w-full max-h-full w-full h-full object-contain select-none'
                }
              />
            </div>
          </PinchZoomContainer>
        ) : activeImage ? (
          <PinchZoomContainer
            resetKey={`${pinchResetKey}:${activeFitMode}`}
            zoomResetNonce={zoomResetNonce}
            zoomStepSignal={zoomStepSignal}
            carryRef={carriedZoomRef}
            minScale={isScrollableFitMode(activeFitMode) ? 0.5 : 1}
            onSwipePastEdge={handleSwipePastEdge}
            scrollable={isScrollableFitMode(activeFitMode)}
            scrollAxis={scrollAxisForFitMode(activeFitMode)}
            oneHandedWheelZoom={settings.reelWheelZoom}
            onHorizontalWheelStep={
              gallery.length > 1
                ? (dir) => (dir === 'next' ? goNextSlideOrPost() : goPrevSlideOrPost())
                : undefined
            }
            onDoubleClickStage={handleStageDoubleClick}
            hasEdgeTapZones={gallery.length > 1}
            className="no-scrollbar"
            doubleTapScale={settings.doubleClickZoomScale || 2.5}
            onTap={handleTapWithEdges}
            onZoomChange={handleZoomChange}
          >
            <div
              className={
                activeFitMode === 'fit-width'
                  ? 'w-full m-auto flex items-center justify-center py-2'
                  : activeFitMode === 'fit-height'
                    ? 'm-auto flex items-center shrink-0'
                    : activeFitMode === 'actual'
                      ? 'm-auto flex items-center justify-center'
                      : 'w-full h-full flex items-center justify-center'
              }
            >
              <ProgressiveImage
                key={`${post.id}-${slideIdx}`}
                src={activeImage}
                previewSrc={activePreviewImage}
                alt={post.title}
                loading="eager"
                className={
                  activeFitMode === 'fit-width'
                    ? 'w-full h-auto select-none'
                    : activeFitMode === 'fit-height'
                      ? 'h-[calc(var(--stage-h,100dvh)*var(--strip-zoom,1))] w-auto max-w-none select-none'
                      : activeFitMode === 'actual'
                        ? 'max-w-none select-none'
                        : 'max-w-full max-h-full object-contain select-none'
                }
                style={{
                  transform:
                    imgRotation !== 0 || imgFlipped
                      ? `rotate(${imgRotation}deg) scaleX(${imgFlipped ? -1 : 1})`
                      : undefined,
                }}
              />
            </div>
          </PinchZoomContainer>
        ) : (
          <div onClick={handleStageTap} className="w-full h-full flex items-center justify-center text-sm text-white/65">
            No visual media on this post.
          </div>
        )}

        {/* Edge slide arrows only when HUD is revealed */}
        {hudVisible && gallery.length > 1 && slideIdx > 0 && viewMode === 'slide' && (
          <button
            type="button"
            onClick={goPrevSlideOrPost}
            aria-label="Previous gallery slide"
            className="absolute left-2 top-1/2 -translate-y-1/2 w-9 h-9 rounded-full bg-black/55 hover:bg-black/85 text-white/80 hover:text-white flex items-center justify-center transition-colors z-10"
          >
            <ChevronLeft className="w-5 h-5" />
          </button>
        )}

        {hudVisible && gallery.length > 1 && slideIdx < gallery.length - 1 && viewMode === 'slide' && (
          <button
            type="button"
            onClick={goNextSlideOrPost}
            aria-label="Next gallery slide"
            className="absolute right-2 top-1/2 -translate-y-1/2 w-9 h-9 rounded-full bg-black/55 hover:bg-black/85 text-white/80 hover:text-white flex items-center justify-center transition-colors z-10"
          >
            <ChevronRight className="w-5 h-5" />
          </button>
        )}
      </div>

      {/* Bottom Unified Action Bar — floats when auto-hide is active so showing/hiding overlays never rescales media */}
      {hudVisible && (
        <div
          ref={bottomHudRef}
          data-testid="reel-bottom-hud"
          className={
            !floatingHud
              ? 'relative shrink-0 pb-safe border-t border-white/10 bg-[#07080b] z-20'
              : 'absolute inset-x-0 bottom-0 pb-safe border-t border-white/10 bg-black/84 backdrop-blur-md z-20'
          }
        >
          {reelBarMode === 'top-free' && (
            <div
              data-testid="reel-top-free-header"
              className="px-3 sm:px-4 pt-1.5 pb-1 border-b border-white/10 flex items-center justify-between gap-2"
            >
              <div className="min-w-0 flex items-center gap-2">
                <span className="font-mono-tabular text-[11px] text-white/60 shrink-0">
                  {postIdx + 1}/{posts.length}
                </span>
                <div className="min-w-0 flex items-center gap-1.5 text-xs truncate">
                  <AppLink
                    to={subPath(post.subreddit)}
                    onClick={() => {
                      if (!post.origin) closeReel({ syncScroll: false });
                      if (post.origin) window.open(post.url, '_blank', 'noopener');
                      else openSubreddit(post.subreddit);
                    }}
                    className="font-semibold text-white/90 hover:underline shrink-0"
                  >
                    {postOriginLabel(post)}
                  </AppLink>
                  <span className="text-white/40" aria-hidden="true">·</span>
                  <span className="font-display font-medium text-white/90 truncate">{post.title}</span>
                </div>
              </div>
              <div className="flex items-center gap-1 shrink-0">
                {gallery.length > 1 && (
                  <div className="flex items-center p-0.5 rounded-lg bg-white/[0.07] border border-white/10">
                    {galleryViewOptions.map((opt) => {
                      const active = viewMode === opt.id;
                      return (
                        <button
                          key={opt.id}
                          type="button"
                          onClick={() => setViewMode(opt.id)}
                          title={`${opt.label} (${opt.shortcut})`}
                          aria-label={`${opt.label} view`}
                          aria-pressed={active}
                          className={`px-1.5 py-0.5 rounded text-[11px] font-medium flex items-center gap-1 ${
                            active ? 'bg-[var(--accent)] text-white' : 'text-white/75 hover:bg-white/10'
                          }`}
                        >
                          {opt.icon}
                        </button>
                      );
                    })}
                  </div>
                )}
                <button
                  type="button"
                  onClick={() => setSlideshowOn((v) => !v)}
                  title="Auto-slideshow (P)"
                  aria-label={slideshowOn ? 'Pause slideshow' : 'Start slideshow'}
                  className={`p-1.5 rounded-lg ${slideshowOn ? 'bg-[var(--accent)]' : 'hover:bg-white/10'}`}
                >
                  {slideshowOn ? <Pause className="w-3.5 h-3.5" /> : <Play className="w-3.5 h-3.5" />}
                </button>
                <button
                  type="button"
                  onClick={toggleHud}
                  title="Hide bar for pure edge-to-edge view (H or tap media)"
                  aria-label="Hide control bar"
                  data-testid="reel-toggle-hud"
                  className="p-1.5 rounded-lg hover:bg-white/10 text-white/80 hover:text-white"
                >
                  <EyeOff className="w-3.5 h-3.5" />
                </button>
                <button
                  type="button"
                  onClick={() => closeReel()}
                  aria-label="Close fullscreen reel"
                  data-testid="reel-close-btn"
                  className="p-1.5 rounded-lg hover:bg-white/15"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
            </div>
          )}
          {reelContext.similarReasons?.[post.fullName] && (
            <div
              data-testid="reel-similar-caption"
              className="px-3 pt-1.5 text-[11px] text-white/75 flex items-center gap-1.5 truncate"
            >
              <Sparkles className="w-3 h-3 shrink-0" style={{ color: 'var(--accent)' }} />
              <span className="truncate">{reelContext.similarReasons[post.fullName]}</span>
            </div>
          )}
          <div className="min-h-[46px] px-2.5 sm:px-4 py-1 flex flex-wrap items-center justify-between gap-1.5 relative">
            <div className="flex items-center gap-0.5 sm:gap-1">
              <button
                type="button"
                data-reddit-only
                onClick={() => votePost(post, 1)}
                aria-label="Upvote post"
                className="min-h-[36px] px-2 rounded-lg hover:bg-white/10 flex items-center gap-1 text-xs font-mono-tabular"
                style={{ color: post.likes === 1 ? 'var(--upvote)' : '#ffffff' }}
              >
                <ArrowBigUp className={`w-4 h-4 ${post.likes === 1 ? 'fill-current' : ''}`} />
                <span>{post.score.toLocaleString()}</span>
              </button>
              <button
                type="button"
                data-reddit-only
                onClick={() => votePost(post, -1)}
                aria-label="Downvote post"
                className="min-h-[36px] px-1.5 rounded-lg hover:bg-white/10 flex items-center"
                style={{ color: post.likes === -1 ? 'var(--downvote)' : '#ffffff' }}
              >
                <ArrowBigDown className={`w-4 h-4 ${post.likes === -1 ? 'fill-current' : ''}`} />
              </button>
              <button
                type="button"
                data-reddit-only
                onClick={() => toggleSavePost(post)}
                aria-label={post.saved ? 'Unsave post' : 'Save post'}
                className="min-h-[36px] px-2 rounded-lg hover:bg-white/10 flex items-center gap-1 text-xs"
                style={{ color: post.saved ? 'var(--save)' : '#ffffff' }}
              >
                <Bookmark className={`w-4 h-4 ${post.saved ? 'fill-current' : ''}`} />
              </button>
              <AppLink
                to={postPath(post)}
                data-reddit-only
                onClick={() => {
                  closeReel();
                  openComments(post);
                }}
                aria-label="Open comments"
                className="min-h-[36px] px-2 rounded-lg hover:bg-white/10 flex items-center gap-1 text-xs font-mono-tabular"
              >
                <MessageSquare className="w-4 h-4" />
                <span>{post.numComments}</span>
              </AppLink>
              {settings.enableMoreLikeThis !== false && (
                <div className="relative">
                  <button
                    type="button"
                    onClick={() => setSimilarMenuOpen((v) => !v)}
                    aria-label="More like this"
                    aria-expanded={similarMenuOpen}
                    title="More like this"
                    data-testid="reel-more-like-this"
                    className="min-h-[36px] px-2 rounded-lg hover:bg-white/10 flex items-center gap-1 text-xs"
                    style={similarMenuOpen || reelContext.similarLoading ? { color: 'var(--accent)' } : undefined}
                  >
                    <Sparkles className={`w-3.5 h-3.5 ${reelContext.similarLoading ? 'animate-pulse' : ''}`} />
                  </button>
                  {similarMenuOpen && (
                    <div
                      data-testid="reel-similar-menu"
                      className="absolute bottom-full left-0 mb-2 w-60 rounded-xl border p-1.5 shadow-2xl z-30 space-y-1 text-xs"
                      style={{ backgroundColor: 'var(--bg-elevated)', borderColor: 'var(--border-strong)', color: 'var(--text-primary)' }}
                    >
                      <div className="px-2 py-1 text-[10px] font-semibold uppercase tracking-wide" style={{ color: 'var(--text-muted)' }}>
                        Play similar next (stay in Reels)
                      </div>
                      {(
                        [
                          ['balanced', 'Balanced', 'reel-queue-balanced'],
                          ['same-act', 'Same act, new people', 'reel-queue-same-act'],
                          ['same-mood', 'Same mood', 'reel-queue-same-mood'],
                          ['surprise', 'Surprise me', 'reel-queue-surprise'],
                        ] as const
                      ).map(([presetId, label, testId]) => (
                        <button
                          key={presetId}
                          type="button"
                          data-testid={testId}
                          onClick={() => {
                            setSimilarMenuOpen(false);
                            void queueSimilarInReel(post, postIdx, presetId);
                          }}
                          className="w-full px-2.5 py-2 rounded-lg text-left hover:bg-[var(--bg-hover)] font-medium flex items-center justify-between"
                        >
                          <span>{label}</span>
                          <Sparkles className="w-3 h-3 opacity-70" style={{ color: 'var(--accent)' }} />
                        </button>
                      ))}
                      <div className="border-t pt-1 mt-1" style={{ borderColor: 'var(--border-subtle)' }}>
                        <button
                          type="button"
                          data-testid="reel-open-full-similar"
                          onClick={() => {
                            setSimilarMenuOpen(false);
                            openSuggestions(post);
                          }}
                          className="w-full px-2.5 py-2 rounded-lg text-left hover:bg-[var(--bg-hover)] font-semibold"
                          style={{ color: 'var(--accent)' }}
                        >
                          Open full More like this page →
                        </button>
                      </div>
                    </div>
                  )}
                </div>
              )}
              {downloadableUrl && (
                <button
                  type="button"
                  onClick={handleDownload}
                  aria-label="Download media"
                  title="Download"
                  className="min-h-[36px] px-2 rounded-lg hover:bg-white/10 flex items-center"
                >
                  <Download className="w-3.5 h-3.5" />
                </button>
              )}
              <button
                type="button"
                onClick={async () => {
                  const res = await sharePostLink({
                    title: post.title,
                    url: post.origin ? post.url : `https://www.reddit.com${post.permalink}`,
                  });
                  if (res === 'copied') {
                    useViewerStore.getState().pushToast({ message: 'Post link copied.', tone: 'info' });
                  }
                }}
                aria-label="Share post"
                title="Share"
                className="min-h-[36px] px-2 rounded-lg hover:bg-white/10 flex items-center"
              >
                <Share2 className="w-3.5 h-3.5" />
              </button>
            </div>

            <div className="flex items-center gap-1 ml-auto">
              {Math.abs(currentZoom - 1) > 0.01 && (
                <button
                  type="button"
                  data-testid="reel-zoom-reset"
                  onClick={() => setZoomResetNonce((n) => n + 1)}
                  title="Reset zoom to 100%"
                  aria-label={`Reset zoom from ${Math.round(currentZoom * 100)}%`}
                  className="min-h-[30px] px-2 rounded-lg bg-white/10 hover:bg-white/20 border border-white/15 font-mono-tabular text-[11px] font-semibold"
                >
                  {Math.round(currentZoom * 100)}%
                </button>
              )}
              {isVisualStage && (
                <div
                  role="group"
                  aria-label="Fit media to screen"
                  className="flex items-center gap-0.5 px-1 py-0.5 rounded-lg bg-white/[0.06] border border-white/10"
                >
                  {FIT_BUTTONS.map(({ mode, label, shortcut, Icon }) => {
                    const active = activeFitMode === mode;
                    return (
                      <button
                        key={mode}
                        type="button"
                        onClick={() => setActiveFitMode(active ? 'fit' : mode)}
                        aria-label={label}
                        aria-pressed={active}
                        title={`${label} (${shortcut})`}
                        data-testid={`reel-${mode}`}
                        className={`p-1.5 min-h-[30px] min-w-[30px] flex items-center justify-center rounded ${
                          active ? 'bg-[var(--accent)] text-white' : 'hover:bg-white/15'
                        }`}
                      >
                        <Icon className="w-3.5 h-3.5" />
                      </button>
                    );
                  })}
                </div>
              )}
              {isVisualStage && (
                <div className="flex items-center gap-0.5 px-1 py-0.5 rounded-lg bg-white/[0.06] border border-white/10">
                  <button
                    type="button"
                    onClick={() => stepZoom(-0.05)}
                    aria-label="Zoom out 5%"
                    title="Zoom out 5% (or Middle-hold + wheel)"
                    data-testid="reel-zoom-out"
                    className="p-1.5 min-h-[30px] min-w-[30px] flex items-center justify-center rounded hover:bg-white/15"
                  >
                    <ZoomOut className="w-3.5 h-3.5" />
                  </button>
                  <button
                    type="button"
                    onClick={() => stepZoom(0.05)}
                    aria-label="Zoom in 5%"
                    title="Zoom in 5% (or Middle-hold + wheel)"
                    data-testid="reel-zoom-in"
                    className="p-1.5 min-h-[30px] min-w-[30px] flex items-center justify-center rounded hover:bg-white/15"
                  >
                    <ZoomIn className="w-3.5 h-3.5" />
                  </button>
                  <button
                    type="button"
                    onClick={() => useViewerStore.getState().updateSettings({ reelWheelZoom: !settings.reelWheelZoom })}
                    aria-label="Toggle one-handed wheel zoom"
                    aria-pressed={settings.reelWheelZoom}
                    title={
                      settings.reelWheelZoom
                        ? 'One-handed wheel zoom ON: side wheel zooms in Fit Width, main wheel zooms in Fit Height/Fit'
                        : 'One-handed wheel zoom OFF (click to enable; Middle-hold + wheel always zooms)'
                    }
                    data-testid="reel-wheel-zoom-toggle"
                    className={`p-1.5 min-h-[30px] min-w-[30px] flex items-center justify-center rounded ${
                      settings.reelWheelZoom ? 'bg-[var(--accent)] text-white' : 'hover:bg-white/15'
                    }`}
                  >
                    <Mouse className="w-3.5 h-3.5" />
                  </button>
                  <button
                    type="button"
                    onClick={toggleBrowserFullscreen}
                    aria-label={isBrowserFullscreen ? 'Exit browser fullscreen' : 'Enter browser fullscreen'}
                    aria-pressed={isBrowserFullscreen}
                    title={isBrowserFullscreen ? 'Exit browser fullscreen (F)' : 'Browser fullscreen (F)'}
                    data-testid="reel-browser-fullscreen"
                    className={`p-1.5 min-h-[30px] min-w-[30px] flex items-center justify-center rounded ${
                      isBrowserFullscreen ? 'bg-[var(--accent)] text-white' : 'hover:bg-white/15'
                    }`}
                  >
                    {isBrowserFullscreen ? <Minimize2 className="w-3.5 h-3.5" /> : <Maximize className="w-3.5 h-3.5" />}
                  </button>
                  {isSingleImageStage && (
                    <>
                      <button
                        type="button"
                        onClick={() => setActiveFitMode(activeFitMode === 'actual' ? 'fit' : 'actual')}
                        aria-label="Actual size"
                        aria-pressed={activeFitMode === 'actual'}
                        title="Actual size (1:1)"
                        className={`px-1.5 py-1 rounded font-mono-tabular text-[11px] ${
                          activeFitMode === 'actual' ? 'bg-[var(--accent)] text-white' : 'hover:bg-white/15'
                        }`}
                      >
                        1:1
                      </button>
                      <button
                        type="button"
                        onClick={() => setImgRotation((r) => (r + 90) % 360)}
                        aria-label="Rotate 90 degrees"
                        title="Rotate"
                        className="p-1.5 rounded hover:bg-white/15"
                      >
                        <RotateCw className="w-3.5 h-3.5" />
                      </button>
                      <button
                        type="button"
                        onClick={() => setImgFlipped((f) => !f)}
                        aria-label="Flip horizontally"
                        title="Flip"
                        className={`p-1.5 rounded ${imgFlipped ? 'bg-[var(--accent)] text-white' : 'hover:bg-white/15'}`}
                      >
                        <FlipHorizontal2 className="w-3.5 h-3.5" />
                      </button>
                    </>
                  )}
                </div>
              )}

              <button
                type="button"
                onClick={goPrevPost}
                disabled={postIdx <= 0}
                aria-label="Previous post in reel"
                className="min-h-[34px] px-2 rounded-lg bg-white/10 hover:bg-white/20 disabled:opacity-35 text-xs font-medium flex items-center gap-1"
              >
                <ChevronUp className="w-3.5 h-3.5" />
                <span className="hidden sm:inline">Prev</span>
              </button>
              <button
                type="button"
                onClick={goNextPost}
                disabled={postIdx >= posts.length - 1}
                aria-label="Next post in reel"
                className="min-h-[34px] px-2 rounded-lg bg-white/10 hover:bg-white/20 disabled:opacity-35 text-xs font-medium flex items-center gap-1"
              >
                <span className="hidden sm:inline">Next</span>
                <ChevronDown className="w-3.5 h-3.5" />
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
    </PostLinkContext.Provider>
  );
}
