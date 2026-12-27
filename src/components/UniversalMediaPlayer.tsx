import { canLevel, evenedVolume, firstGain, levelVolume, listenable } from '../core/evenVolume';
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import Hls from 'hls.js';
import {
  AlertTriangle,
  Clapperboard,
  Download,
  ExternalLink,
  Gauge,
  Maximize,
  Minimize,
  Pause,
  PictureInPicture2,
  Play,
  RefreshCw,
  Repeat,
  RotateCcw,
  RotateCw,
  Volume1,
  Volume2,
  VolumeX,
  ZoomIn,
} from 'lucide-react';
import type { MediaQuality, RedditPost, VideoMedia } from '../core/types';
import { extractRedditVideoId, sanitizeExternalUrl } from '../core/mediaResolver';
import { isNativeCapacitor, resolveDirectMediaUrl } from '../core/apiClient';
import { getMediaAccelerator, needsAsyncMediaResolution } from '../core/mediaAccelerator';
import {
  MEDIA_QUALITY_META,
  computeHlsQualityConfig,
  resolveVideoMp4ForQuality,
} from '../core/mediaQuality';
import {
  VIDEO_LOAD_TIMEOUT_MS,
  buildScrubberPreviewMetrics,
  classifyMediaFailure,
  extractHostLabel,
  nextVideoRecoveryStage,
  resolveVideoTapAction,
  type MediaFailureInfo,
  type VideoRecoveryStage,
} from '../core/mediaHealth';
import { ScrubPreviewEngine, getScrubPreviewCandidates } from '../core/scrubPreview';
import { useViewerStore } from '../store/viewerStore';
import { consumePendingVideoTime } from '../core/tabClone';
import { type StageFit } from '../core/stageFit';
import { videoCoordinator } from '../core/videoCoordinator';
import { claimWatch, isPresentNow, isVideoAdvancing } from '../core/activityClock';
import { PinchZoomContainer, type PinchZoomStatus } from './PinchZoomContainer';
import type { SwipeEdge } from '../core/pinchZoom';

const AUDIO_SYNC_EVENT = 'viewer:audio-pref-sync';
const AUDIO_GESTURE_UNLOCKED_EVENT = 'viewer:audio-gesture-unlocked';
const PLAYBACK_RATES = [0.25, 0.5, 0.75, 1, 1.25, 1.5, 2];
const QUALITY_CYCLE: MediaQuality[] = ['max', 'high', 'data-saver'];
const MAX_AB_LOOP_BLOB_BYTES = 28 * 1024 * 1024;

let audioGestureUnlocked = typeof window !== 'undefined' && isNativeCapacitor();
let gestureListenerInstalled = false;
let nextPlayerInstanceId = 1;

function ensureGlobalAudioGestureListener(): void {
  if (typeof window === 'undefined' || gestureListenerInstalled || audioGestureUnlocked) return;
  gestureListenerInstalled = true;
  const unlock = () => {
    if (audioGestureUnlocked) return;
    audioGestureUnlocked = true;
    window.dispatchEvent(new CustomEvent(AUDIO_GESTURE_UNLOCKED_EVENT));
    window.removeEventListener('pointerdown', unlock, true);
    window.removeEventListener('touchstart', unlock, true);
    window.removeEventListener('keydown', unlock, true);
  };
  window.addEventListener('pointerdown', unlock, { capture: true, passive: true });
  window.addEventListener('touchstart', unlock, { capture: true, passive: true });
  window.addEventListener('keydown', unlock, { capture: true });
}

interface UniversalMediaPlayerProps {
  video: VideoMedia;
  post?: RedditPost;
  title: string;
  sourceUrl?: string;
  isFullscreen?: boolean;
  hideOverlayControls?: boolean;
  externalControlsVisible?: boolean;
  /** Space to leave under the controls for a bar docked over the bottom of the stage. */
  controlsBottomInset?: number;
  fitMode?: StageFit;
  /** Reset key & callbacks for fullscreen zoom/pan stage. */
  resetKey?: string | number;
  zoomResetNonce?: number;
  zoomStepSignal?: { delta: number; nonce: number } | null;
  oneHandedWheelZoom?: boolean;
  onZoomChange?: (status: PinchZoomStatus) => void;
  onSwipePastEdge?: (edge: SwipeEdge) => void;
  /** Sizes the video to a box chosen by the parent instead of the usual height limit. */
  boxStyle?: React.CSSProperties;
  boxCrops?: boolean;
  boxStretches?: boolean;
  /** True for foreground drawers (like CommentsDrawer) so it loads & plays immediately without fighting background feed cards. */
  priority?: boolean;
  onAspect?: (aspect: number) => void;
  onSurfaceTap?: () => void;
  /** Center double-click in FullscreenReel: hides HUD + enters browser fullscreen, or reveals HUD while staying fullscreen. */
  onDoubleClickStage?: () => void;
  onHoldBoostChange?: (active: boolean) => void;
  onOpenFullscreen?: () => void;
  onLoopComplete?: () => void;
  className?: string;
}

export function UniversalMediaPlayer({
  video,
  post,
  title,
  sourceUrl,
  isFullscreen = false,
  hideOverlayControls = false,
  externalControlsVisible,
  controlsBottomInset = 0,
  fitMode = 'fit',
  resetKey,
  zoomResetNonce = 0,
  zoomStepSignal = null,
  oneHandedWheelZoom = false,
  onZoomChange,
  onSwipePastEdge,
  boxStyle,
  boxCrops = false,
  boxStretches = false,
  priority = false,
  onAspect,
  onSurfaceTap,
  onDoubleClickStage,
  onHoldBoostChange,
  onOpenFullscreen,
  onLoopComplete,
  className = '',
}: UniversalMediaPlayerProps) {
  const {
    settings,
    reelContext,
    activeCommentsPost,
    globalVideoMuted,
    duplicatedTabMuted,
    setGlobalVideoMuted,
    updateSettings,
    recordVideoWatchSec,
    recordPostView,
  } = useViewerStore();
  const playerIdRef = useRef<number>(nextPlayerInstanceId++);
  const containerRef = useRef<HTMLDivElement>(null);
  const videoRef = useRef<HTMLVideoElement>(null);
  const audioRef = useRef<HTMLAudioElement>(null);
  const hlsRef = useRef<Hls | null>(null);
  const hideControlsTimer = useRef<number | null>(null);
  const loadTimeoutRef = useRef<number | null>(null);
  const holdTimerRef = useRef<number | null>(null);
  const holdBoostActiveRef = useRef(false);
  const pointerDownOriginRef = useRef<{ x: number; y: number } | null>(null);
  const lastPointerTypeRef = useRef<string>('mouse');
  const lastTapRef = useRef<{ time: number; side: 'left' | 'right' | 'center' }>({
    time: 0,
    side: 'center',
  });
  const lastClickToggledPlayRef = useRef(false);
  const singleClickTimerRef = useRef<number | null>(null);
  const mountedRef = useRef(true);
  const shouldPlayRef = useRef(false);

  // Force-release native video & audio decoders on unmount (prevents zombie background audio on Android WebView)
  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      shouldPlayRef.current = false;
      if (hlsRef.current) {
        hlsRef.current.destroy();
        hlsRef.current = null;
      }
      for (const el of [videoRef.current, audioRef.current]) {
        if (!el) continue;
        try {
          el.pause();
          el.muted = true;
          el.removeAttribute('src');
          el.load();
        } catch {
          // ignore cleanup errors on detached media elements
        }
      }
    };
  }, []);

  const activeQuality: MediaQuality = settings.mediaQuality || 'max';
  const qualityTargetMp4 = resolveVideoMp4ForQuality(video, activeQuality);
  const isNative = isNativeCapacitor();
  const accelerator = getMediaAccelerator();
  const cachedDirectInit = accelerator.getCachedDirectMediaUrl(qualityTargetMp4, activeQuality);
  const initialNeedsResolve =
    !cachedDirectInit && needsAsyncMediaResolution(qualityTargetMp4, isNative);

  const immediate = isFullscreen || priority;
  const [nearView, setNearView] = useState(immediate);
  const [inView, setInView] = useState(immediate);
  const [isActiveWinner, setIsActiveWinner] = useState(immediate);
  const [resolvedMp4, setResolvedMp4] = useState<string | undefined>(
    cachedDirectInit || (initialNeedsResolve ? undefined : qualityTargetMp4),
  );
  const [loopBlobUrl, setLoopBlobUrl] = useState<string | null>(null);
  const [resolvingUrl, setResolvingUrl] = useState<boolean>(initialNeedsResolve);

  const [hlsFailed, setHlsFailed] = useState(false);
  const [audioIndex, setAudioIndex] = useState(0);
  const [audioFailed, setAudioFailed] = useState(false);

  const computeInitialMuted = (): boolean => {
    if (video.isGif || duplicatedTabMuted) return true;
    if (settings.alwaysPlayWithSound) {
      return settings.stickyAudioPreference ? globalVideoMuted : false;
    }
    return settings.stickyAudioPreference ? globalVideoMuted : settings.defaultMuted;
  };

  const [playing, setPlaying] = useState(false);
  const [buffering, setBuffering] = useState(false);
  const [hasLoadedFrame, setHasLoadedFrame] = useState(false);
  const [muted, setMuted] = useState<boolean>(computeInitialMuted);
  const [, setAutoplayAudioBlocked] = useState(false);
  const [volume, setVolume] = useState(settings.defaultVolume);
  const [currentTime, setCurrentTime] = useState(0);
  const [bufferedEnd, setBufferedEnd] = useState(0);
  const [duration, setDuration] = useState(video.duration || 0);
  const [rate, setRate] = useState<number>(settings.defaultPlaybackRate);
  useEffect(() => {
    setRate(settings.defaultPlaybackRate);
  }, [settings.defaultPlaybackRate]);
  const [holdBoosted, setHoldBoosted] = useState(false);
  const [loopEnabled, setLoopEnabled] = useState<boolean>(settings.loopVideos);
  const [loopA, setLoopA] = useState<number | null>(null);
  const [loopB, setLoopB] = useState<number | null>(null);
  const [videoZoom, setVideoZoom] = useState<number>(1);
  const [nativeFs, setNativeFs] = useState(false);
  const [controlsVisible, setControlsVisible] = useState(false);
  const [speedMenuOpen, setSpeedMenuOpen] = useState(false);
  const [seekFlash, setSeekFlash] = useState<'-5s' | '+5s' | null>(null);
  const [failureInfo, setFailureInfo] = useState<MediaFailureInfo | null>(null);
  const [useEmbedFallback, setUseEmbedFallback] = useState(false);
  const [retryCount, setRetryCount] = useState(0);
  const [userPaused, setUserPaused] = useState(false);
  const loggedPlayViewRef = useRef<string | null>(null);
  const userManuallyMutedRef = useRef<boolean>(false);
  const resumeTimeAfterQualityRef = useRef<number | null>(consumePendingVideoTime(post?.id));
  const loopBlobOwnerRef = useRef<string | null>(null);

  const effectiveSourceUrl = sanitizeExternalUrl(sourceUrl || video.sourceUrl || video.mp4Url || video.hlsUrl);
  const hostLabel = extractHostLabel(sourceUrl || video.sourceUrl || video.mp4Url || video.hlsUrl);

  const useHls = Boolean(video.hlsUrl) && !hlsFailed;
  const videoId = video.mp4Url ? extractRedditVideoId(video.mp4Url) : null;
  const cachedAudioUrl = videoId ? accelerator.getCachedRedditAudio(videoId) : undefined;
  const effectivePosterUrl =
    video.posterUrl || (video.redgifsId ? accelerator.getCachedRedgifsPoster(video.redgifsId) : undefined);
  const audioCandidates = Array.from(
    new Set([
      ...(cachedAudioUrl ? [cachedAudioUrl] : []),
      ...(video.audioCandidates || []),
      ...(videoId && !isNative ? [`/api/reddit-audio/${videoId}`] : []),
    ]),
  );
  const needsSeparateAudio = !useHls && !video.isGif && audioCandidates.length > 0 && !audioFailed;
  const showAudioControls = !video.isGif;
  const canPiP =
    typeof document !== 'undefined' &&
    'pictureInPictureEnabled' in document &&
    Boolean(document.pictureInPictureEnabled);

  const [recoveryStage, setRecoveryStage] = useState<VideoRecoveryStage>('primary');
  const [scrubHover, setScrubHover] = useState<{
    timeSec: number;
    ratio: number;
  } | null>(null);
  const [scrubbing, setScrubbing] = useState(false);
  const scrubPointerRef = useRef<number | null>(null);
  const scrubEngineRef = useRef<ScrubPreviewEngine | null>(null);
  const [previewAspect, setPreviewAspect] = useState<number | null>(null);
  const visibilityRetriedRef = useRef(false);

  const activePlaybackRate = holdBoosted ? 2 : rate;

  // Even volume: every place that sets the volume goes through this
  const evenVolume = settings.evenVolume && canLevel();
  const levelKey = videoId || video.redgifsId || video.mp4Url || video.hlsUrl || '';
  const gainRef = useRef(1);
  const levelledKeyRef = useRef('');
  if (levelledKeyRef.current !== `${evenVolume}:${levelKey}`) {
    levelledKeyRef.current = `${evenVolume}:${levelKey}`;
    gainRef.current = evenVolume ? firstGain(levelKey) : 1;
  }
  const out = (v: number) => evenedVolume(v, gainRef.current);
  const volumeRef = useRef(volume);
  volumeRef.current = volume;
  const previewCandidateKey = useMemo(
    () => getScrubPreviewCandidates(video, resolvedMp4).join('\n'),
    [video.redgifsId, video.sdMp4Url, video.mp4Url, resolvedMp4],
  );

  // One preview engine per source; it survives hovers so frames already seen stay instant
  useEffect(() => {
    setPreviewAspect(null);
    if (!previewCandidateKey) return;
    const engine = new ScrubPreviewEngine({
      candidates: previewCandidateKey.split('\n'),
      resolveUrl: (url) => resolveDirectMediaUrl(url, 'data-saver'),
      prefill: activeQuality !== 'data-saver',
      onAspect: setPreviewAspect,
      crossOrigin: (url) => (evenVolume && listenable(url) ? 'anonymous' : null),
    });
    scrubEngineRef.current = engine;
    return () => {
      engine.dispose();
      scrubEngineRef.current = null;
    };
  }, [previewCandidateKey, activeQuality]);

  const attachPreviewCanvas = useCallback((el: HTMLCanvasElement | null) => {
    scrubEngineRef.current?.attachCanvas(el);
  }, []);

  // Reset source state when video URL changes (e.g., Reel switching posts)
  useEffect(() => {
    ensureGlobalAudioGestureListener();
    setHlsFailed(false);
    setAudioIndex(0);
    setAudioFailed(false);
    setFailureInfo(null);
    setRecoveryStage('primary');
    visibilityRetriedRef.current = false;
    setUseEmbedFallback(false);
    setHasLoadedFrame(false);
    setBuffering(false);
    setCurrentTime(0);
    setBufferedEnd(0);
    setDuration(video.duration || 0);
    setUserPaused(false);
    setLoopA(null);
    setLoopB(null);
    if (loopBlobOwnerRef.current) {
      URL.revokeObjectURL(loopBlobOwnerRef.current);
      loopBlobOwnerRef.current = null;
    }
    setLoopBlobUrl(null);
    setVideoZoom(1);
    setAutoplayAudioBlocked(false);
    setScrubHover(null);
    setScrubbing(false);
    scrubPointerRef.current = null;
    const nextTarget = resolveVideoMp4ForQuality(video, settings.mediaQuality || 'max');
    const cachedNext = accelerator.getCachedDirectMediaUrl(nextTarget, settings.mediaQuality || 'max');
    const needsAsync = !cachedNext && needsAsyncMediaResolution(nextTarget, isNative);
    setResolvedMp4(cachedNext || (needsAsync ? undefined : nextTarget));
    setResolvingUrl(needsAsync);
  }, [video.mp4Url, video.hlsUrl, video.duration, retryCount]);

  useEffect(() => {
    return () => {
      if (loopBlobOwnerRef.current) {
        URL.revokeObjectURL(loopBlobOwnerRef.current);
        loopBlobOwnerRef.current = null;
      }
    };
  }, []);

  useEffect(() => {
    if (loopA === null || loopB === null || loopB <= loopA + 0.3 || useHls || loopBlobUrl) return;
    const isStreamable = Boolean(video.mp4Url?.startsWith('/api/streamable-video/'));
    const fetchUrl = video.redgifsId && !isNative
      ? `/api/redgifs-video/${video.redgifsId}?proxy=1${activeQuality === 'data-saver' ? '&quality=sd' : ''}`
      : isStreamable && !isNative && video.mp4Url
        ? `${video.mp4Url.split('?')[0]}?proxy=1`
        : resolvedMp4;
    if (!fetchUrl || fetchUrl.startsWith('blob:')) return;

    const controller = new AbortController();
    fetch(fetchUrl, { signal: controller.signal })
      .then(async (res) => {
        if (!res.ok) return null;
        const len = Number(res.headers.get('content-length') || 0);
        if (len > MAX_AB_LOOP_BLOB_BYTES) return null;
        const blob = await res.blob();
        if (blob.size === 0 || blob.size > MAX_AB_LOOP_BLOB_BYTES) return null;
        return URL.createObjectURL(blob);
      })
      .then((objectUrl) => {
        if (!objectUrl || controller.signal.aborted) {
          if (objectUrl) URL.revokeObjectURL(objectUrl);
          return;
        }
        if (videoRef.current && videoRef.current.currentTime > 0) {
          resumeTimeAfterQualityRef.current = videoRef.current.currentTime;
        }
        if (loopBlobOwnerRef.current) URL.revokeObjectURL(loopBlobOwnerRef.current);
        loopBlobOwnerRef.current = objectUrl;
        setLoopBlobUrl(objectUrl);
      })
      .catch(() => {});

    return () => controller.abort();
  }, [loopA, loopB, useHls, loopBlobUrl, video.redgifsId, video.mp4Url, resolvedMp4, activeQuality, isNative]);

  // Report active video watch time + log a post view after 1.4s of playback so video stats never stay at 0
  useEffect(() => {
    if (!playing) return;
    let accum = 0;
    let viewTimer: number | null = null;
    if (post && loggedPlayViewRef.current !== post.id) {
      viewTimer = window.setTimeout(() => {
        if (document.visibilityState === 'visible' && loggedPlayViewRef.current !== post.id) {
          loggedPlayViewRef.current = post.id;
          recordPostView(post, { trackRevisit: false });
        }
      }, 1400);
    }
    const interval = window.setInterval(() => {
      const el = videoRef.current;
      if (el && isVideoAdvancing(el) && isPresentNow(true) && claimWatch(el)) {
        accum += 1;
        if (accum >= 5) {
          recordVideoWatchSec(accum, post);
          accum = 0;
        }
      }
    }, 1000);
    return () => {
      if (viewTimer !== null) window.clearTimeout(viewTimer);
      window.clearInterval(interval);
      if (accum >= 1) recordVideoWatchSec(accum, post);
    };
  }, [playing, post, recordVideoWatchSec, recordPostView]);

  // Resolve real quality-matched MP4 URL (RedGIFs HD/SD, Streamable HD/mobile, v.redd.it DASH)
  useEffect(() => {
    let active = true;
    const nextCandidate = resolveVideoMp4ForQuality(video, activeQuality);
    if (!nextCandidate) {
      setResolvingUrl(false);
      return;
    }
    const cached = accelerator.getCachedDirectMediaUrl(nextCandidate, activeQuality);
    if (cached) {
      setResolvingUrl(false);
      setResolvedMp4((prev) => {
        if (prev && prev !== cached && videoRef.current && videoRef.current.currentTime > 0.5) {
          resumeTimeAfterQualityRef.current = videoRef.current.currentTime;
        }
        return cached;
      });
      return;
    }
    const needsAsync = needsAsyncMediaResolution(nextCandidate, isNative);
    if (needsAsync) setResolvingUrl(true);
    resolveDirectMediaUrl(nextCandidate, activeQuality)
      .then((url) => {
        if (!active) return;
        setResolvingUrl(false);
        if (!url) return;
        setResolvedMp4((prev) => {
          if (prev && prev !== url && videoRef.current && videoRef.current.currentTime > 0.5) {
            resumeTimeAfterQualityRef.current = videoRef.current.currentTime;
          }
          return url;
        });
      })
      .catch(() => {
        if (active) setResolvingUrl(false);
      });
    return () => {
      active = false;
    };
  }, [video.mp4Url, video.sdMp4Url, video.redgifsId, activeQuality, retryCount, isNative]);

  // Dynamically apply live quality tier to active HLS.js instance without tearing down playback
  useEffect(() => {
    const hls = hlsRef.current;
    if (!hls || !hls.levels || hls.levels.length === 0) return;
    const cfg = computeHlsQualityConfig(hls.levels, activeQuality);
    hls.autoLevelCapping = cfg.autoLevelCapping;
    if (activeQuality === 'data-saver') {
      hls.currentLevel = cfg.targetLevel;
    } else if (activeQuality === 'max') {
      hls.nextLevel = cfg.targetLevel;
    } else {
      hls.nextLevel = cfg.targetLevel;
    }
  }, [activeQuality]);

  // Global mute/volume sync across cards
  useEffect(() => {
    const handler = (e: Event) => {
      const detail = (e as CustomEvent<{ muted: boolean; volume: number }>).detail;
      if (!detail) return;
      userManuallyMutedRef.current = detail.muted;
      setAutoplayAudioBlocked(false);
      setMuted(detail.muted);
      setVolume(detail.volume);
    };
    window.addEventListener(AUDIO_SYNC_EVENT, handler);
    return () => window.removeEventListener(AUDIO_SYNC_EVENT, handler);
  }, []);

  // Automatically unmute as soon as the user interacts anywhere on the page (first tap/click/key)
  useEffect(() => {
    const onGestureUnlock = () => {
      if (
        !settings.alwaysPlayWithSound ||
        video.isGif ||
        duplicatedTabMuted ||
        userManuallyMutedRef.current ||
        (settings.stickyAudioPreference && globalVideoMuted)
      ) {
        return;
      }
      if (!isActiveWinner && !isFullscreen) return;
      setAutoplayAudioBlocked(false);
      setMuted(false);
      const vEl = videoRef.current;
      const aEl = audioRef.current;
      if (vEl) {
        vEl.muted = needsSeparateAudio;
        vEl.volume = out(volume);
      }
      if (aEl && needsSeparateAudio) {
        aEl.muted = false;
        aEl.volume = out(volume);
        if (vEl && !vEl.paused) {
          aEl.currentTime = vEl.currentTime;
          aEl.play().catch(() => {});
        }
      }
    };
    window.addEventListener(AUDIO_GESTURE_UNLOCKED_EVENT, onGestureUnlock);
    return () => window.removeEventListener(AUDIO_GESTURE_UNLOCKED_EVENT, onGestureUnlock);
  }, [
    settings.alwaysPlayWithSound,
    settings.stickyAudioPreference,
    globalVideoMuted,
    duplicatedTabMuted,
    video.isGif,
    isActiveWinner,
    isFullscreen,
    needsSeparateAudio,
    volume,
  ]);

  // Single-winner playback coordination across all inline feed videos (prevents landscape videos fighting)
  useEffect(() => {
    if (isFullscreen) {
      setIsActiveWinner(true);
      videoCoordinator.setFullscreenActive(true);
      return () => {
        videoCoordinator.setFullscreenActive(false);
      };
    }
    if (priority) {
      setIsActiveWinner(true);
      return;
    }
    const el = containerRef.current;
    if (!el) return;
    const id = playerIdRef.current;
    videoCoordinator.register(id, el, (active) => {
      setIsActiveWinner(active);
    });
    return () => {
      videoCoordinator.unregister(id);
    };
  }, [isFullscreen, priority]);

  // Track native browser fullscreen changes
  useEffect(() => {
    const onFsChange = () => {
      setNativeFs(document.fullscreenElement === containerRef.current);
    };
    document.addEventListener('fullscreenchange', onFsChange);
    return () => document.removeEventListener('fullscreenchange', onFsChange);
  }, []);

  // Two-way IntersectionObserver virtualization: pre-warm 1400px ahead, release far-offscreen decoders >2600px away
  useEffect(() => {
    if (isFullscreen || priority) {
      setNearView(true);
      setInView(true);
      return;
    }
    const el = containerRef.current;
    if (!el) return;

    const enterObs = new IntersectionObserver(
      ([entry]) => {
        if (entry.isIntersecting) setNearView(true);
      },
      { rootMargin: '1400px 0px' },
    );
    const leaveObs = new IntersectionObserver(
      ([entry]) => {
        if (!entry.isIntersecting) setNearView(false);
      },
      { rootMargin: '2600px 0px' },
    );
    const playObs = new IntersectionObserver(
      ([entry]) => {
        setInView(entry.isIntersecting);
        if (!entry.isIntersecting) setUserPaused(false);
        videoCoordinator.refresh();
      },
      { threshold: 0.18 },
    );

    enterObs.observe(el);
    leaveObs.observe(el);
    playObs.observe(el);
    return () => {
      enterObs.disconnect();
      leaveObs.disconnect();
      playObs.disconnect();
    };
  }, [isFullscreen, priority]);

  // Apply mute, volume, and effective playback rate directly to video/audio elements
  useEffect(() => {
    const vEl = videoRef.current;
    const aEl = audioRef.current;
    if (vEl) {
      vEl.muted = muted || needsSeparateAudio;
      vEl.volume = out(volume);
      vEl.playbackRate = activePlaybackRate;
    }
    if (aEl) {
      aEl.muted = muted;
      aEl.volume = out(volume);
      aEl.playbackRate = activePlaybackRate;
    }
  }, [muted, volume, activePlaybackRate, needsSeparateAudio]);

  // Listens to the clip while its sound is on
  const audioSource = audioCandidates[audioIndex];
  const [plainLoad, setPlainLoad] = useState(false);
  useEffect(() => setPlainLoad(false), [levelKey]);
  const askToListen = evenVolume && !plainLoad;
  useEffect(() => {
    if (!evenVolume || video.isGif) return;
    const el = needsSeparateAudio ? audioRef.current : videoRef.current;
    const apply = (gain: number) => {
      gainRef.current = gain;
      if (videoRef.current) videoRef.current.volume = evenedVolume(volumeRef.current, gain);
      if (audioRef.current) audioRef.current.volume = evenedVolume(volumeRef.current, gain);
    };
    const source = needsSeparateAudio ? audioSource : useHls ? 'blob:' : resolvedMp4;
    if (!el || plainLoad || !listenable(source)) {
      apply(1);
      return;
    }
    if (muted || !playing) return;
    return levelVolume(el, levelKey, apply);
  }, [evenVolume, video.isGif, needsSeparateAudio, audioSource, useHls, resolvedMp4, plainLoad, muted, playing, levelKey, retryCount]);

  const advanceVideoRecovery = useCallback((): boolean => {
    const isStreamable = Boolean(video.mp4Url?.startsWith('/api/streamable-video/'));
    const nextStage = nextVideoRecoveryStage(recoveryStage, {
      hasRedgifsId: Boolean(video.redgifsId),
      isStreamable,
      isNative: isNativeCapacitor(),
    });
    if (nextStage === 'exhausted') return false;

    setRecoveryStage(nextStage);
    setHasLoadedFrame(false);
    setBuffering(true);
    setFailureInfo(null);

    if (video.redgifsId) {
      const nextUrl =
        nextStage === 'sd_direct'
          ? `/api/redgifs-video/${video.redgifsId}?quality=sd`
          : `/api/redgifs-video/${video.redgifsId}?quality=sd&proxy=1`;
      resolveDirectMediaUrl(nextUrl, 'data-saver').then((resolved) => {
        setResolvedMp4(resolved || nextUrl);
      });
      return true;
    }

    if (isStreamable && video.mp4Url) {
      const base = video.mp4Url.split('?')[0];
      const nextUrl =
        nextStage === 'sd_direct' ? `${base}?quality=sd` : `${base}?quality=sd&proxy=1`;
      resolveDirectMediaUrl(nextUrl, 'data-saver').then((resolved) => {
        setResolvedMp4(resolved || nextUrl);
      });
      return true;
    }

    return false;
  }, [recoveryStage, video.redgifsId, video.mp4Url]);

  // Auto-recover once when the user returns to the app/tab after a transient failure
  useEffect(() => {
    if (!failureInfo) return;
    const onVisChange = () => {
      if (document.visibilityState === 'visible' && !visibilityRetriedRef.current) {
        visibilityRetriedRef.current = true;
        setFailureInfo(null);
        setRecoveryStage('primary');
        setHlsFailed(false);
        setHasLoadedFrame(false);
        setBuffering(true);
        setRetryCount((c) => c + 1);
      }
    };
    document.addEventListener('visibilitychange', onVisChange);
    return () => document.removeEventListener('visibilitychange', onVisChange);
  }, [failureInfo]);

  // Load Timeout / Dead-Stream Watchdog: step down quality/proxy before showing error card
  useEffect(() => {
    if (loadTimeoutRef.current) {
      window.clearTimeout(loadTimeoutRef.current);
      loadTimeoutRef.current = null;
    }
    if (failureInfo || useEmbedFallback || hasLoadedFrame || (!inView && !isFullscreen)) {
      return;
    }
    const hasAnySource = Boolean(useHls ? video.hlsUrl : resolvedMp4);
    if (!hasAnySource) {
      if (resolvingUrl) return;
      setFailureInfo(
        classifyMediaFailure({
          mediaErrorCode: 4,
          hostLabel,
        }),
      );
      return;
    }

    loadTimeoutRef.current = window.setTimeout(() => {
      const vEl = videoRef.current;
      if (!vEl || vEl.readyState < 2) {
        if (useHls && resolvedMp4) {
          // Give MP4 fallback a chance if HLS hung
          setHlsFailed(true);
          return;
        }
        // Automatically step down large HD RedGIFs/Streamable to SD or streaming proxy first!
        if (advanceVideoRecovery()) {
          return;
        }
        setBuffering(false);
        setPlaying(false);
        setFailureInfo(
          classifyMediaFailure({
            timedOut: true,
            hostLabel,
          }),
        );
      }
    }, VIDEO_LOAD_TIMEOUT_MS);

    return () => {
      if (loadTimeoutRef.current) {
        window.clearTimeout(loadTimeoutRef.current);
        loadTimeoutRef.current = null;
      }
    };
  }, [
    inView,
    isFullscreen,
    hasLoadedFrame,
    failureInfo,
    useEmbedFallback,
    useHls,
    video.hlsUrl,
    resolvedMp4,
    resolvingUrl,
    hostLabel,
    retryCount,
    recoveryStage,
    advanceVideoRecovery,
  ]);

  // Robust play helper: plays unmuted when Always Play With Sound is enabled, and cleanly unlocks
  // on the very first user gesture anywhere if browser autoplay policy blocks initial unmuted play!
  const attemptPlay = useCallback(async () => {
    const vEl = videoRef.current;
    if (!vEl || failureInfo) return;
    const wantsSound =
      !video.isGif &&
      !userManuallyMutedRef.current &&
      (settings.alwaysPlayWithSound
        ? !(settings.stickyAudioPreference && globalVideoMuted)
        : !muted);
    const shouldMuteNow = !wantsSound;

    vEl.playbackRate = activePlaybackRate;
    vEl.volume = out(volume);
    vEl.muted = shouldMuteNow || needsSeparateAudio;

    try {
      await vEl.play();
      if (!mountedRef.current || !shouldPlayRef.current || !vEl.isConnected) {
        vEl.pause();
        vEl.muted = true;
        audioRef.current?.pause();
        return;
      }
      setPlaying(true);
      if (wantsSound) {
        setMuted(false);
        setAutoplayAudioBlocked(false);
      }
      if (audioRef.current && needsSeparateAudio && wantsSound) {
        audioRef.current.currentTime = vEl.currentTime;
        audioRef.current.muted = false;
        audioRef.current.volume = out(volume);
        try {
          await audioRef.current.play();
          if (!mountedRef.current || !shouldPlayRef.current || !audioRef.current.isConnected) {
            audioRef.current.pause();
            audioRef.current.muted = true;
          }
        } catch {
          setAutoplayAudioBlocked(true);
        }
      }
    } catch {
      if (!vEl.muted || wantsSound) {
        vEl.muted = true;
        setMuted(true);
        if (wantsSound && settings.alwaysPlayWithSound) {
          setAutoplayAudioBlocked(true);
        }
        try {
          await vEl.play();
          setPlaying(true);
          return;
        } catch {
          // Ignore if still blocked before metadata ready
        }
      }
      setPlaying(false);
    }
  }, [
    muted,
    needsSeparateAudio,
    activePlaybackRate,
    volume,
    failureInfo,
    video.isGif,
    settings.alwaysPlayWithSound,
    settings.stickyAudioPreference,
    globalVideoMuted,
  ]);

  // Attach HLS stream FIRST for muxed Reddit video + audio with real quality-tier ABR tuning
  useEffect(() => {
    const vEl = videoRef.current;
    if (!nearView || !vEl || !useHls || !video.hlsUrl || failureInfo) return;

    if (Hls.isSupported()) {
      const initialBitrateEstimate =
        activeQuality === 'max'
          ? 12_000_000
          : activeQuality === 'data-saver'
            ? 550_000
            : 3_000_000;
      const hls = new Hls({
        enableWorker: true,
        startLevel: -1,
        startFragPrefetch: true,
        testBandwidth: false,
        capLevelOnFPSDrop: true,
        abrEwmaDefaultEstimate: initialBitrateEstimate,
        backBufferLength: 15,
        maxBufferLength: activeQuality === 'data-saver' ? 10 : 18,
        maxMaxBufferLength: activeQuality === 'data-saver' ? 20 : 35,
        manifestLoadingTimeOut: 7500,
        manifestLoadingMaxRetry: 1,
        levelLoadingTimeOut: 7500,
        levelLoadingMaxRetry: 1,
        fragLoadingTimeOut: 9000,
      });
      hls.loadSource(video.hlsUrl);
      hls.attachMedia(vEl);
      hls.on(Hls.Events.MANIFEST_PARSED, () => {
        const cfg = computeHlsQualityConfig(hls.levels, activeQuality);
        hls.autoLevelCapping = cfg.autoLevelCapping;
        if (cfg.startLevel >= 0) {
          hls.startLevel = cfg.startLevel;
          hls.nextLevel = cfg.targetLevel;
        }
        if (!mountedRef.current) return;
        const backgroundPaused =
          !isFullscreen && (priority ? Boolean(reelContext) : Boolean(reelContext) || Boolean(activeCommentsPost));
        if (isActiveWinner && !backgroundPaused && !userPaused && (settings.autoplayVideos || isFullscreen || priority)) {
          shouldPlayRef.current = true;
          attemptPlay();
        }
      });
      hls.on(Hls.Events.ERROR, (_evt, data) => {
        if (data.fatal) {
          const httpStatus = (data as { response?: { code?: number } }).response?.code;
          hls.destroy();
          hlsRef.current = null;
          if (resolvedMp4) {
            setHlsFailed(true);
          } else {
            setFailureInfo(classifyMediaFailure({ httpStatus, hostLabel }));
          }
        }
      });
      hlsRef.current = hls;
      return () => {
        hls.destroy();
        hlsRef.current = null;
      };
    } else if (vEl.canPlayType('application/vnd.apple.mpegurl')) {
      vEl.src = video.hlsUrl;
    } else {
      setHlsFailed(true);
    }
  }, [nearView, useHls, video.hlsUrl, retryCount, failureInfo]);

  // Autoplay / pause when designated sole active winner or fullscreen reel opens
  useEffect(() => {
    const vEl = videoRef.current;
    if (!vEl || failureInfo) return;
    const backgroundPaused =
      !isFullscreen && (priority ? Boolean(reelContext) : Boolean(reelContext) || Boolean(activeCommentsPost));
    const shouldPlay =
      nearView &&
      isActiveWinner &&
      !backgroundPaused &&
      !userPaused &&
      (settings.autoplayVideos || isFullscreen || priority);
    shouldPlayRef.current = shouldPlay;

    if (shouldPlay) {
      attemptPlay();
    } else {
      vEl.pause();
      audioRef.current?.pause();
      setPlaying(false);
    }
  }, [nearView, isActiveWinner, isFullscreen, priority, reelContext, activeCommentsPost, settings.autoplayVideos, userPaused, attemptPlay, failureInfo]);

  // High-precision rAF A-B loop watcher (eliminates 250ms timeupdate lag)
  useEffect(() => {
    if (loopA === null || loopB === null || loopB <= loopA + 0.3) return;
    let rafId = 0;
    const tick = () => {
      const vEl = videoRef.current;
      if (vEl && !vEl.paused && vEl.currentTime >= loopB - 0.03) {
        vEl.currentTime = loopA;
        if (audioRef.current && needsSeparateAudio) {
          audioRef.current.currentTime = loopA;
        }
      }
      rafId = window.requestAnimationFrame(tick);
    };
    rafId = window.requestAnimationFrame(tick);
    return () => window.cancelAnimationFrame(rafId);
  }, [loopA, loopB, needsSeparateAudio]);

  // Sync timeline, buffer bar, and fallback separate audio track
  useEffect(() => {
    const vEl = videoRef.current;
    const aEl = audioRef.current;
    if (!vEl) return;

    const syncTimeline = () => {
      // Enforce A-B segment loop when both markers are set
      if (loopA !== null && loopB !== null && loopB > loopA + 0.3 && vEl.currentTime >= loopB) {
        vEl.currentTime = loopA;
        if (aEl && needsSeparateAudio) aEl.currentTime = loopA;
      }
      setCurrentTime(vEl.currentTime);
      if (vEl.duration && Number.isFinite(vEl.duration)) setDuration(vEl.duration);
      if (vEl.buffered.length > 0) {
        setBufferedEnd(vEl.buffered.end(vEl.buffered.length - 1));
      }
      if (aEl && needsSeparateAudio) {
        aEl.muted = muted;
        aEl.volume = out(volume);
        aEl.playbackRate = activePlaybackRate;
        if (!vEl.paused && !muted) {
          if (aEl.paused) {
            aEl.currentTime = vEl.currentTime;
            aEl.play().catch(() => {});
          } else if (Math.abs(aEl.currentTime - vEl.currentTime) > 0.22) {
            aEl.currentTime = vEl.currentTime;
          }
        }
      }
    };

    const onEnded = () => {
      onLoopComplete?.();
      if (loopEnabled) {
        vEl.currentTime = 0;
        vEl.play().catch(() => {});
        if (aEl && needsSeparateAudio && !muted) {
          aEl.currentTime = 0;
          aEl.play().catch(() => {});
        }
      } else {
        setPlaying(false);
      }
    };

    const onWaiting = () => setBuffering(true);
    const onLoadedData = () => {
      setHasLoadedFrame(true);
      setBuffering(false);
      setFailureInfo(null);
    };
    const onPlaying = () => {
      setHasLoadedFrame(true);
      setBuffering(false);
      setFailureInfo(null);
      setPlaying(true);
    };
    const onPause = () => setPlaying(false);

    vEl.addEventListener('timeupdate', syncTimeline);
    vEl.addEventListener('progress', syncTimeline);
    vEl.addEventListener('ended', onEnded);
    vEl.addEventListener('waiting', onWaiting);
    vEl.addEventListener('loadeddata', onLoadedData);
    vEl.addEventListener('playing', onPlaying);
    vEl.addEventListener('pause', onPause);
    return () => {
      vEl.removeEventListener('timeupdate', syncTimeline);
      vEl.removeEventListener('progress', syncTimeline);
      vEl.removeEventListener('ended', onEnded);
      vEl.removeEventListener('waiting', onWaiting);
      vEl.removeEventListener('loadeddata', onLoadedData);
      vEl.removeEventListener('playing', onPlaying);
      vEl.removeEventListener('pause', onPause);
    };
  }, [muted, volume, activePlaybackRate, needsSeparateAudio, loopEnabled, loopA, loopB, onLoopComplete]);

  // Reel HUD drives visibility there: get the preview ready as controls appear, close menus as they go
  const controlsUp = externalControlsVisible ?? controlsVisible;
  useEffect(() => {
    if (!controlsUp) {
      if (externalControlsVisible !== undefined) setSpeedMenuOpen(false);
      return;
    }
    if (isActiveWinner && activeQuality !== 'data-saver') scrubEngineRef.current?.warm();
  }, [controlsUp, externalControlsVisible, isActiveWinner, activeQuality, previewCandidateKey]);

  const revealControlsBriefly = useCallback((durationMs = 1100) => {
    setControlsVisible(true);
    if (hideControlsTimer.current) window.clearTimeout(hideControlsTimer.current);
    hideControlsTimer.current = window.setTimeout(() => {
      setControlsVisible(false);
      setSpeedMenuOpen(false);
    }, durationMs);
  }, []);

  const hideControlsNow = () => {
    if (hideControlsTimer.current) window.clearTimeout(hideControlsTimer.current);
    setControlsVisible(false);
    setSpeedMenuOpen(false);
  };

  const togglePlay = (e?: React.MouseEvent) => {
    e?.stopPropagation();
    const vEl = videoRef.current;
    if (!vEl) return;
    if (vEl.paused) {
      setUserPaused(false);
      if (!isFullscreen) videoCoordinator.requestManualPlay(playerIdRef.current);
      attemptPlay();
    } else {
      setUserPaused(true);
      if (!isFullscreen) videoCoordinator.clearManualPlay(playerIdRef.current);
      vEl.pause();
      audioRef.current?.pause();
      setPlaying(false);
    }
    if (!onSurfaceTap) {
      revealControlsBriefly(lastPointerTypeRef.current === 'touch' ? 2600 : 1100);
    }
  };

  const skipBy = (delta: number, e?: React.MouseEvent, silent = false) => {
    e?.stopPropagation();
    const vEl = videoRef.current;
    if (!vEl) return;
    const maxD = Number.isFinite(vEl.duration) ? vEl.duration : duration || 0;
    const next = Math.max(0, Math.min(maxD || 99999, vEl.currentTime + delta));
    vEl.currentTime = next;
    if (audioRef.current) audioRef.current.currentTime = next;
    setCurrentTime(next);
    setSeekFlash(delta < 0 ? '-5s' : '+5s');
    window.setTimeout(() => setSeekFlash(null), 550);
    if (!silent) {
      revealControlsBriefly(lastPointerTypeRef.current === 'touch' ? 2600 : 1100);
    }
  };

  const skipByRef = useRef(skipBy);
  skipByRef.current = skipBy;

  useEffect(() => {
    return () => {
      if (singleClickTimerRef.current) {
        window.clearTimeout(singleClickTimerRef.current);
        singleClickTimerRef.current = null;
      }
    };
  }, []);

  // Left/Right arrow keys seek the active video by ±5s both inside Reels and outside Reels
  useEffect(() => {
    if (isFullscreen) {
      const onSeekEvent = (e: Event) => {
        const delta = (e as CustomEvent<{ delta?: number }>).detail?.delta;
        if (typeof delta === 'number' && Number.isFinite(delta)) skipByRef.current(delta, undefined, true);
      };
      window.addEventListener('viewer:video-seek', onSeekEvent);
      return () => window.removeEventListener('viewer:video-seek', onSeekEvent);
    }

    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return;
      if (e.ctrlKey || e.metaKey || e.altKey || e.shiftKey) return;
      if (
        e.target instanceof HTMLInputElement ||
        e.target instanceof HTMLTextAreaElement ||
        e.target instanceof HTMLSelectElement ||
        (e.target instanceof HTMLElement && e.target.isContentEditable)
      ) {
        return;
      }
      if (useViewerStore.getState().reelContext) return;
      const focusedHere =
        document.activeElement && containerRef.current?.contains(document.activeElement);
      if (!isActiveWinner && !focusedHere) return;
      if (!inView && !focusedHere) return;
      e.preventDefault();
      skipByRef.current(e.key === 'ArrowLeft' ? -5 : 5, undefined, true);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [isFullscreen, isActiveWinner, inView]);

  // Press-and-hold on video surface for temporary 2x playback boost (cancels immediately if user drags to pan or pinches!)
  const handleSurfacePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    lastPointerTypeRef.current = e.pointerType || 'mouse';
    if (!e.isPrimary) {
      clearHoldBoost();
      return;
    }
    if (e.button !== 0 || !playing || failureInfo) return;
    pointerDownOriginRef.current = { x: e.clientX, y: e.clientY };
    if (holdTimerRef.current) window.clearTimeout(holdTimerRef.current);
    holdBoostActiveRef.current = false;
    holdTimerRef.current = window.setTimeout(() => {
      holdBoostActiveRef.current = true;
      setHoldBoosted(true);
      hideControlsNow();
      onHoldBoostChange?.(true);
    }, 420);
  };

  const handleSurfacePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!pointerDownOriginRef.current) return;
    const dist = Math.hypot(
      e.clientX - pointerDownOriginRef.current.x,
      e.clientY - pointerDownOriginRef.current.y,
    );
    if (dist > 6) {
      pointerDownOriginRef.current = null;
      if (holdTimerRef.current) {
        window.clearTimeout(holdTimerRef.current);
        holdTimerRef.current = null;
      }
    }
  };

  const clearHoldBoost = () => {
    pointerDownOriginRef.current = null;
    if (holdTimerRef.current) {
      window.clearTimeout(holdTimerRef.current);
      holdTimerRef.current = null;
    }
    if (holdBoostActiveRef.current) {
      setHoldBoosted(false);
      onHoldBoostChange?.(false);
      window.setTimeout(() => {
        holdBoostActiveRef.current = false;
      }, 60);
    }
  };

  // Mobile tap reveals the video options overlay FIRST (never instant fullscreen!);
  // Desktop click toggles play/pause; double-click left/right seeks -5s / +5s silently (no overlays);
  // double-click center in Reels/Fullscreen toggles hidden overlays & browser fullscreen just like comics.
  const handleSurfaceClick = (e: React.MouseEvent<HTMLDivElement>) => {
    e.stopPropagation();
    if (holdBoostActiveRef.current) return;

    const rect = e.currentTarget.getBoundingClientRect();
    const relX = (e.clientX - rect.left) / Math.max(1, rect.width);
    const side: 'left' | 'right' | 'center' = relX < 0.28 ? 'left' : relX > 0.72 ? 'right' : 'center';
    const now = Date.now();

    if (
      now - lastTapRef.current.time < 280 &&
      lastTapRef.current.side === side
    ) {
      if (side !== 'center' && settings.enableDoubleTapSeek) {
        if (singleClickTimerRef.current) {
          window.clearTimeout(singleClickTimerRef.current);
          singleClickTimerRef.current = null;
        }
        if (lastClickToggledPlayRef.current) {
          togglePlay();
          lastClickToggledPlayRef.current = false;
        }
        // Silent seek: show only the ±5s pill, never reveal controls or fullscreen HUD
        skipBy(side === 'left' ? -5 : 5, undefined, true);
        lastTapRef.current.time = 0;
        return;
      }
      if (side === 'center' && onDoubleClickStage) {
        if (singleClickTimerRef.current) {
          window.clearTimeout(singleClickTimerRef.current);
          singleClickTimerRef.current = null;
        }
        if (lastClickToggledPlayRef.current) {
          togglePlay();
          lastClickToggledPlayRef.current = false;
        }
        onDoubleClickStage();
        lastTapRef.current.time = 0;
        return;
      }
    }

    lastTapRef.current = { time: now, side };
    lastClickToggledPlayRef.current = false;

    const runSingleClick = () => {
      // In the reel a mouse reveals the controls just by moving, so a click is free to play/pause.
      if (
        isFullscreen &&
        onSurfaceTap &&
        (lastPointerTypeRef.current !== 'mouse' || settings.reelMouseReveal === 'click')
      ) {
        onSurfaceTap();
        return;
      }
      if (isFullscreen && onSurfaceTap) {
        lastClickToggledPlayRef.current = true;
        togglePlay();
        return;
      }

      const isTouchOrMobileViewport =
        lastPointerTypeRef.current === 'touch' ||
        lastPointerTypeRef.current === 'pen' ||
        (typeof window !== 'undefined' &&
          (window.matchMedia('(pointer: coarse)').matches || window.innerWidth < 768));

      const action = resolveVideoTapAction({
        isTouchInteraction: isTouchOrMobileViewport,
        controlsVisible,
      });

      if (action === 'show_overlay') {
        revealControlsBriefly(lastPointerTypeRef.current === 'touch' ? 2600 : 1100);
      } else if (action === 'hide_overlay') {
        hideControlsNow();
      } else {
        lastClickToggledPlayRef.current = true;
        togglePlay();
      }
    };

    if (singleClickTimerRef.current) {
      window.clearTimeout(singleClickTimerRef.current);
      singleClickTimerRef.current = null;
    }
    const shouldDeferForDoubleClick =
      (side !== 'center' && settings.enableDoubleTapSeek) ||
      (side === 'center' && Boolean(onDoubleClickStage));
    if (shouldDeferForDoubleClick) {
      singleClickTimerRef.current = window.setTimeout(() => {
        singleClickTimerRef.current = null;
        runSingleClick();
      }, 220);
    } else {
      runSingleClick();
    }
  };

  const toggleMute = (e: React.MouseEvent) => {
    e.stopPropagation();
    const nextMuted = !muted;
    const nextVol = !nextMuted && volume === 0 ? 0.85 : volume;
    userManuallyMutedRef.current = nextMuted;
    setAutoplayAudioBlocked(false);
    setMuted(nextMuted);
    setVolume(nextVol);
    if (videoRef.current) {
      videoRef.current.muted = nextMuted || needsSeparateAudio;
      videoRef.current.volume = out(nextVol);
    }
    if (audioRef.current) {
      audioRef.current.muted = nextMuted;
      audioRef.current.volume = out(nextVol);
      if (!nextMuted && playing && needsSeparateAudio) {
        audioRef.current.currentTime = videoRef.current?.currentTime || 0;
        audioRef.current.play().catch(() => {});
      } else {
        audioRef.current.pause();
      }
    }
    if (!nextMuted && !isFullscreen) {
      videoCoordinator.requestManualPlay(playerIdRef.current);
    }
    if (settings.stickyAudioPreference) {
      setGlobalVideoMuted(nextMuted);
    }
    window.dispatchEvent(
      new CustomEvent(AUDIO_SYNC_EVENT, { detail: { muted: nextMuted, volume: nextVol } }),
    );
    if (!onSurfaceTap) revealControlsBriefly(lastPointerTypeRef.current === 'touch' ? 2600 : 1100);
  };

  const cycleMediaQuality = (e: React.MouseEvent) => {
    e.stopPropagation();
    const idx = QUALITY_CYCLE.indexOf(activeQuality);
    const nextQ = QUALITY_CYCLE[(idx + 1) % QUALITY_CYCLE.length];
    updateSettings({ mediaQuality: nextQ });
    revealControlsBriefly(lastPointerTypeRef.current === 'touch' ? 2600 : 1100);
  };

  const handleVolumeChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    e.stopPropagation();
    const nextVol = Number(e.target.value);
    const nextMuted = nextVol <= 0.01;
    setVolume(nextVol);
    setMuted(nextMuted);
    if (settings.stickyAudioPreference) {
      setGlobalVideoMuted(nextMuted);
    }
    if (videoRef.current) {
      videoRef.current.volume = out(nextVol);
      videoRef.current.muted = nextMuted || needsSeparateAudio;
    }
    if (audioRef.current) {
      audioRef.current.volume = out(nextVol);
      audioRef.current.muted = nextMuted;
      if (!nextMuted && playing && needsSeparateAudio && audioRef.current.paused) {
        audioRef.current.currentTime = videoRef.current?.currentTime || 0;
        audioRef.current.play().catch(() => {});
      }
    }
    window.dispatchEvent(
      new CustomEvent(AUDIO_SYNC_EVENT, { detail: { muted: nextMuted, volume: nextVol } }),
    );
  };

  const cycleAbLoop = (e: React.MouseEvent) => {
    e.stopPropagation();
    const vEl = videoRef.current;
    if (!vEl) return;
    if (loopA === null) {
      setLoopA(vEl.currentTime);
      setLoopB(null);
    } else if (loopB === null) {
      if (vEl.currentTime > loopA + 0.35) {
        setLoopB(vEl.currentTime);
        vEl.currentTime = loopA;
        if (audioRef.current) audioRef.current.currentTime = loopA;
      } else {
        setLoopA(null);
        setLoopB(null);
      }
    } else {
      setLoopA(null);
      setLoopB(null);
    }
    revealControlsBriefly(4200);
  };

  const cycleVideoZoom = (e: React.MouseEvent) => {
    e.stopPropagation();
    const steps = [1, 1.5, 2, 3];
    const idx = steps.indexOf(videoZoom);
    setVideoZoom(steps[(idx + 1) % steps.length]);
    revealControlsBriefly(4000);
  };

  const seekTo = (timeSec: number) => {
    if (videoRef.current) videoRef.current.currentTime = timeSec;
    if (audioRef.current) audioRef.current.currentTime = timeSec;
    setCurrentTime(timeSec);
  };

  const handleSeek = (e: React.ChangeEvent<HTMLInputElement>) => {
    e.stopPropagation();
    const nextTime = Number(e.target.value);
    seekTo(nextTime);
    revealControlsBriefly(4000);
  };

  const selectRate = (nextRate: number, e: React.MouseEvent) => {
    e.stopPropagation();
    setRate(nextRate);
    if (videoRef.current) videoRef.current.playbackRate = nextRate;
    if (audioRef.current) audioRef.current.playbackRate = nextRate;
    setSpeedMenuOpen(false);
    revealControlsBriefly(4000);
  };

  const toggleNativeFullscreen = async (e: React.MouseEvent) => {
    e.stopPropagation();
    const container = containerRef.current;
    const vEl = videoRef.current as (HTMLVideoElement & { webkitEnterFullscreen?: () => void }) | null;
    try {
      if (document.fullscreenElement === container) {
        await document.exitFullscreen();
      } else if (container?.requestFullscreen) {
        await container.requestFullscreen();
      } else if (onOpenFullscreen && !isFullscreen) {
        onOpenFullscreen();
      } else if (vEl?.webkitEnterFullscreen) {
        vEl.webkitEnterFullscreen();
      }
    } catch {
      onOpenFullscreen?.();
    }
  };

  const togglePiP = async (e: React.MouseEvent) => {
    e.stopPropagation();
    const vEl = videoRef.current;
    if (!vEl || !canPiP) return;
    try {
      if (document.pictureInPictureElement === vEl) {
        await document.exitPictureInPicture();
      } else {
        await vEl.requestPictureInPicture();
      }
    } catch {
      // Ignore PiP rejection
    }
  };

  const handleDownload = (e: React.MouseEvent) => {
    e.stopPropagation();
    const url = resolvedMp4 || video.mp4Url;
    if (!url) return;
    const safeName = `${title.replace(/[^a-zA-Z0-9_-]+/g, '_').slice(0, 40) || 'viewer_video'}.mp4`;
    const link = document.createElement('a');
    if (isNativeCapacitor()) {
      link.href = url;
      link.target = '_blank';
      link.rel = 'noopener noreferrer';
    } else {
      link.href = `/api/download-media?url=${encodeURIComponent(url)}&filename=${encodeURIComponent(safeName)}`;
      link.download = safeName;
    }
    document.body.appendChild(link);
    link.click();
    link.remove();
  };

  const handleVideoError = () => {
    if (askToListen && !useHls && listenable(resolvedMp4)) {
      // The host did not allow listening after all: play it the ordinary way
      setPlainLoad(true);
      return;
    }
    if (useHls && resolvedMp4) {
      setHlsFailed(true);
      return;
    }
    // If a downshifted v.redd.it quality stream (e.g. DASH_360.mp4) returned 404, fall back to original MP4
    if (
      !useHls &&
      video.mp4Url &&
      resolvedMp4 &&
      resolvedMp4 !== video.mp4Url &&
      !video.redgifsId &&
      !resolvedMp4.includes('proxy=1')
    ) {
      setResolvedMp4(video.mp4Url);
      return;
    }
    // Automatically step down RedGIFs/Streamable HD -> SD -> streaming SD proxy before showing error
    if (advanceVideoRecovery()) {
      return;
    }
    const errCode = videoRef.current?.error?.code ?? 4;
    setBuffering(false);
    setPlaying(false);
    setFailureInfo(
      classifyMediaFailure({
        mediaErrorCode: errCode,
        hostLabel,
      }),
    );
  };

  const handleRetry = (e: React.MouseEvent) => {
    e.stopPropagation();
    setFailureInfo(null);
    setRecoveryStage('primary');
    visibilityRetriedRef.current = false;
    setUseEmbedFallback(false);
    setHlsFailed(false);
    setHasLoadedFrame(false);
    setBuffering(true);
    setRetryCount((c) => c + 1);
  };

  const updateScrub = (e: React.PointerEvent<HTMLDivElement>): number | null => {
    const rect = e.currentTarget.getBoundingClientRect();
    const metrics = buildScrubberPreviewMetrics({
      clientX: e.clientX,
      rectLeft: rect.left,
      rectWidth: rect.width,
      duration,
    });
    if (!metrics) return null;
    setScrubHover({ timeSec: metrics.timeSec, ratio: metrics.ratio });
    scrubEngineRef.current?.request(metrics.timeSec);
    return metrics.timeSec;
  };

  const endScrub = (keepHover: boolean) => {
    scrubPointerRef.current = null;
    setScrubbing(false);
    if (!keepHover) {
      setScrubHover(null);
      scrubEngineRef.current?.release();
    }
  };

  // The track handles its own pointer so the preview and the committed seek share one calculation
  const handleScrubDown = (e: React.PointerEvent<HTMLDivElement>) => {
    e.stopPropagation();
    lastPointerTypeRef.current = e.pointerType || 'mouse';
    if (e.button !== 0 || scrubPointerRef.current !== null) return;
    if (updateScrub(e) === null) return;
    scrubPointerRef.current = e.pointerId;
    e.currentTarget.setPointerCapture(e.pointerId);
    setScrubbing(true);
  };

  const handleScrubMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const dragging = scrubPointerRef.current === e.pointerId;
    if (!dragging && (e.pointerType === 'touch' || scrubPointerRef.current !== null)) return;
    const timeSec = updateScrub(e);
    // Without a preview stream the main video is the only feedback, so let it follow the drag
    if (dragging && timeSec !== null && !previewCandidateKey && !videoRef.current?.seeking) {
      seekTo(timeSec);
    }
  };

  const handleScrubUp = (e: React.PointerEvent<HTMLDivElement>) => {
    e.stopPropagation();
    if (scrubPointerRef.current !== e.pointerId) return;
    const timeSec = updateScrub(e);
    if (timeSec !== null) seekTo(Math.min(timeSec, Math.max(0, duration - 0.1)));
    endScrub(e.pointerType === 'mouse');
    revealControlsBriefly(4000);
  };

  const handleScrubCancel = (e: React.PointerEvent<HTMLDivElement>) => {
    if (scrubPointerRef.current === e.pointerId) endScrub(false);
  };

  const handleScrubLeave = () => {
    if (scrubPointerRef.current === null) endScrub(false);
  };

  const handleAudioError = () => {
    if (askToListen && listenable(audioCandidates[audioIndex]) && audioIndex + 1 >= audioCandidates.length) {
      setAudioIndex(0);
      setPlainLoad(true);
      return;
    }
    if (audioIndex + 1 < audioCandidates.length) {
      setAudioIndex((i) => i + 1);
    } else {
      setAudioFailed(true);
    }
  };

  const formatTime = (sec: number) => {
    const s = Math.max(0, Math.floor(sec));
    const m = Math.floor(s / 60);
    const rem = s % 60;
    return `${m}:${rem < 10 ? '0' : ''}${rem}`;
  };

  if (useEmbedFallback && video.embedFallbackUrl) {
    return (
      <div className={`relative w-full aspect-video bg-black ${className}`}>
        <iframe
          src={video.embedFallbackUrl}
          title={title}
          allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; fullscreen"
          allowFullScreen
          className="w-full h-full border-0"
        />
      </div>
    );
  }

  if (failureInfo && video.gifFallbackUrl) {
    return (
      <div className={`relative w-full flex items-center justify-center bg-black ${className}`}>
        <img
          src={video.gifFallbackUrl}
          alt={title}
          referrerPolicy="no-referrer"
          className="max-h-[80vh] w-auto object-contain"
        />
      </div>
    );
  }

  // Honest, actionable error state when a video is deleted, removed, or timed out
  if (failureInfo) {
    return (
      <div
        onClick={(e) => e.stopPropagation()}
        data-testid="video-error-state"
        className={`relative w-full min-h-[220px] sm:min-h-[260px] flex items-center justify-center overflow-hidden p-5 ${className}`}
        style={{ backgroundColor: 'var(--bg-stage)' }}
      >
        {video.posterUrl && (
          <img
            src={video.posterUrl}
            alt=""
            aria-hidden="true"
            referrerPolicy="no-referrer"
            className="absolute inset-0 w-full h-full object-cover opacity-20 blur-md scale-105 pointer-events-none"
          />
        )}
        <div
          className="relative z-10 max-w-[360px] w-full rounded-2xl border p-4 sm:p-5 text-center space-y-3 backdrop-blur-md"
          style={{
            backgroundColor: 'color-mix(in srgb, var(--bg-surface) 88%, transparent)',
            borderColor: 'var(--border-strong)',
          }}
        >
          <div
            className="w-10 h-10 rounded-full mx-auto flex items-center justify-center"
            style={{ backgroundColor: 'rgba(239, 68, 68, 0.14)', color: '#f87171' }}
          >
            <AlertTriangle className="w-5 h-5" />
          </div>
          <div className="space-y-1">
            <p className="text-sm font-semibold" style={{ color: 'var(--text-primary)' }}>
              {failureInfo.headline}
            </p>
            <p className="text-xs leading-relaxed" style={{ color: 'var(--text-secondary)' }}>
              {failureInfo.detail}
            </p>
          </div>
          <div className="flex flex-wrap items-center justify-center gap-2 pt-1">
            <button
              type="button"
              onClick={handleRetry}
              className="min-h-[38px] px-3.5 rounded-lg text-xs font-semibold flex items-center gap-1.5 transition-opacity hover:opacity-90"
              style={{ backgroundColor: 'var(--accent)', color: 'var(--accent-fg)' }}
            >
              <RefreshCw className="w-3.5 h-3.5" />
              <span>Retry</span>
            </button>
            {video.embedFallbackUrl && (
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  setUseEmbedFallback(true);
                }}
                className="min-h-[38px] px-3 rounded-lg border text-xs font-medium hover:bg-[var(--bg-hover)]"
                style={{ borderColor: 'var(--border-strong)', color: 'var(--text-primary)' }}
              >
                Try Embed
              </button>
            )}
            {effectiveSourceUrl && (
              <a
                href={effectiveSourceUrl}
                target="_blank"
                rel="noopener noreferrer"
                onClick={(e) => e.stopPropagation()}
                className="min-h-[38px] px-3 rounded-lg border text-xs font-medium flex items-center gap-1.5 hover:bg-[var(--bg-hover)]"
                style={{ borderColor: 'var(--border-strong)', color: 'var(--text-primary)' }}
              >
                <ExternalLink className="w-3.5 h-3.5" />
                <span>Open Source</span>
              </a>
            )}
          </div>
        </div>
      </div>
    );
  }

  const shownTime = scrubbing && scrubHover ? scrubHover.timeSec : currentTime;
  const playedPct = duration > 0 ? Math.min(100, (shownTime / duration) * 100) : 0;
  const bufferedPct = duration > 0 ? Math.min(100, (bufferedEnd / duration) * 100) : 0;
  const overlayShown =
    !holdBoosted &&
    (scrubbing ||
      (externalControlsVisible !== undefined
        ? externalControlsVisible
        : controlsVisible || speedMenuOpen));
  const effectiveVideoSrc = nearView && !useHls ? loopBlobUrl || resolvedMp4 : undefined;

  const mediaAspect =
    previewAspect || (video.width && video.height ? video.width / video.height : 16 / 9);
  const previewWidth = Math.round(Math.min(176, 150 * mediaAspect));
  const previewHeight = Math.round(previewWidth / mediaAspect);

  const fullscreenScrollable = isFullscreen && !nativeFs && (fitMode === 'fit-width' || fitMode === 'fit-height');
  const videoElement = (
    <video
      key={`${retryCount}${plainLoad ? 'p' : ''}`}
      ref={videoRef}
      data-video-post-id={post?.id}
      crossOrigin={askToListen && !useHls && listenable(resolvedMp4) ? 'anonymous' : undefined}
      src={effectiveVideoSrc}
      poster={effectivePosterUrl}
      playsInline
      disableRemotePlayback={false}
      autoPlay={settings.autoplayVideos || isFullscreen}
      muted={muted || needsSeparateAudio}
      loop={loopEnabled}
      preload={nearView ? 'auto' : 'metadata'}
      onLoadedMetadata={() => {
        const vEl = videoRef.current;
        if (vEl && vEl.duration && Number.isFinite(vEl.duration)) {
          setDuration(vEl.duration);
        }
        if (vEl && vEl.videoWidth && vEl.videoHeight) {
          setPreviewAspect(vEl.videoWidth / vEl.videoHeight);
          onAspect?.(vEl.videoWidth / vEl.videoHeight);
        }
        if (vEl && resumeTimeAfterQualityRef.current !== null) {
          const seekTarget = Math.min(
            resumeTimeAfterQualityRef.current,
            Number.isFinite(vEl.duration) ? Math.max(0, vEl.duration - 0.25) : resumeTimeAfterQualityRef.current,
          );
          vEl.currentTime = seekTarget;
          resumeTimeAfterQualityRef.current = null;
        }
        const backgroundPaused =
          !isFullscreen && (priority ? Boolean(reelContext) : Boolean(reelContext) || Boolean(activeCommentsPost));
        if (isActiveWinner && !backgroundPaused && !userPaused && (settings.autoplayVideos || isFullscreen || priority)) {
          attemptPlay();
        }
      }}
      onCanPlay={() => {
        setHasLoadedFrame(true);
        setBuffering(false);
        const backgroundPaused =
          !isFullscreen && (priority ? Boolean(reelContext) : Boolean(reelContext) || Boolean(activeCommentsPost));
        if (
          isActiveWinner &&
          !backgroundPaused &&
          !userPaused &&
          videoRef.current?.paused &&
          (settings.autoplayVideos || isFullscreen || priority)
        ) {
          attemptPlay();
        }
      }}
      onError={handleVideoError}
      style={
        !isFullscreen && videoZoom > 1
          ? {
              ...(nativeFs ? undefined : boxStyle),
              transform: `scale(${videoZoom})`,
              transition: 'transform 180ms ease-out',
            }
          : nativeFs || isFullscreen
            ? undefined
            : boxStyle
      }
      data-fit={isFullscreen ? fitMode : undefined}
      className={
        nativeFs
          ? 'w-full h-full max-h-screen object-contain select-none'
          : isFullscreen
            ? fitMode === 'fit-width'
              ? 'w-full h-auto block select-none'
              : fitMode === 'fit-height'
                ? 'h-[calc(var(--stage-h,100dvh)*var(--strip-zoom,1))] w-auto max-w-none block select-none'
                : 'max-w-full max-h-[var(--stage-h,100dvh)] w-full h-full object-contain select-none'
            : `w-full ${boxStyle && boxStretches ? 'object-fill' : boxStyle && boxCrops ? 'object-cover' : 'object-contain'} ${boxStyle ? '' : 'max-h-[75dvh]'}`
      }
    />
  );

  return (
    <div
      ref={containerRef}
      onMouseMove={() => {
        if (externalControlsVisible === undefined && lastPointerTypeRef.current === 'mouse') {
          revealControlsBriefly(1100);
        }
      }}
      onMouseLeave={() => {
        if (externalControlsVisible === undefined && lastPointerTypeRef.current === 'mouse') {
          setControlsVisible(false);
          setSpeedMenuOpen(false);
        }
        clearHoldBoost();
      }}
      onPointerDown={handleSurfacePointerDown}
      onPointerMove={handleSurfacePointerMove}
      onPointerUp={clearHoldBoost}
      onPointerCancel={clearHoldBoost}
      onClick={isFullscreen && !nativeFs ? undefined : handleSurfaceClick}
      data-testid="universal-video-player"
      data-controls-visible={overlayShown ? 'true' : 'false'}
      className={`group relative w-full flex items-center justify-center overflow-hidden select-none cursor-pointer ${
        nativeFs ? 'h-screen w-screen bg-black' : ''
      } ${isFullscreen && !nativeFs ? 'h-full' : ''} ${className}`}
      style={{ backgroundColor: nativeFs ? '#000000' : 'var(--bg-stage)' }}
    >
      {isFullscreen && !nativeFs ? (
        <PinchZoomContainer
          resetKey={`${resetKey ?? ''}:${fitMode}`}
          zoomResetNonce={zoomResetNonce}
          zoomStepSignal={zoomStepSignal}
          minScale={fullscreenScrollable ? 0.5 : 1}
          scrollable={fullscreenScrollable}
          scrollAxis={fitMode === 'fit-height' ? 'x' : 'y'}
          oneHandedWheelZoom={oneHandedWheelZoom}
          doubleTapScale={0}
          className="no-scrollbar"
          onZoomChange={onZoomChange}
          onSwipePastEdge={onSwipePastEdge}
          onTap={handleSurfaceClick}
        >
          <div
            className={
              fitMode === 'fit-width'
                ? 'w-full m-auto flex items-center justify-center'
                : fitMode === 'fit-height'
                  ? 'm-auto flex items-center shrink-0'
                  : 'w-full h-full flex items-center justify-center'
            }
          >
            {videoElement}
          </div>
        </PinchZoomContainer>
      ) : (
        videoElement
      )}

      {nearView && needsSeparateAudio && audioCandidates[audioIndex] && (
        <audio
          ref={audioRef}
          crossOrigin={askToListen && listenable(audioCandidates[audioIndex]) ? 'anonymous' : undefined}
          src={audioCandidates[audioIndex]}
          muted={muted}
          onError={handleAudioError}
          preload="auto"
        />
      )}

      {holdBoosted && (
        <div className="pointer-events-none absolute top-3 left-1/2 -translate-x-1/2 z-20 px-3 py-1 rounded-full bg-black/75 backdrop-blur-md border border-white/20 text-white font-mono-tabular text-xs font-semibold">
          2× Speed
        </div>
      )}

      {seekFlash && (
        <div
          className={`pointer-events-none absolute top-1/2 -translate-y-1/2 px-3 py-1.5 rounded-full bg-black/75 backdrop-blur-md text-white font-mono-tabular text-xs font-semibold ${
            seekFlash === '-5s' ? 'left-6' : 'right-6'
          }`}
        >
          {seekFlash}
        </div>
      )}

      {(buffering || (isActiveWinner && !hasLoadedFrame && !userPaused && settings.autoplayVideos)) && (
        <div className="pointer-events-none absolute inset-0 flex items-center justify-center">
          <div className="w-9 h-9 rounded-full border-2 border-white/25 border-t-white animate-spin" />
        </div>
      )}

      {!hideOverlayControls && overlayShown && (
        <div
          onClick={(e) => e.stopPropagation()}
          data-testid="video-controls-overlay"
          style={{ bottom: nativeFs ? 0 : controlsBottomInset }}
          className="absolute inset-x-0 px-2.5 sm:px-3.5 pb-2.5 pt-10 bg-gradient-to-t from-black/92 via-black/60 to-transparent transition-opacity duration-200 z-10 opacity-100 pointer-events-auto"
        >
          {/* Custom Buffered + Played Progress Scrubber */}
          {duration > 0 && (
            <div className="relative flex items-center gap-2.5 mb-2">
              <div
                className="relative flex-1 h-9 sm:h-5 flex items-center group/scrub cursor-pointer touch-none"
                data-testid="video-scrubber-track"
                onPointerEnter={() => scrubEngineRef.current?.warm()}
                onPointerDown={handleScrubDown}
                onPointerMove={handleScrubMove}
                onPointerUp={handleScrubUp}
                onPointerCancel={handleScrubCancel}
                onPointerLeave={handleScrubLeave}
                onMouseDown={(e) => e.stopPropagation()}
                onTouchStart={(e) => e.stopPropagation()}
                onTouchMove={(e) => e.stopPropagation()}
                onTouchEnd={(e) => e.stopPropagation()}
              >
                {scrubHover && (
                  <div
                    data-testid="video-scrubber-preview"
                    className="pointer-events-none absolute bottom-full mb-1.5 -translate-x-1/2 z-30 rounded-lg overflow-hidden border border-white/20 bg-black shadow-2xl"
                    style={{
                      width: previewWidth,
                      height: previewHeight,
                      left: `clamp(${previewWidth / 2}px, ${scrubHover.ratio * 100}%, calc(100% - ${previewWidth / 2}px))`,
                    }}
                  >
                    {previewCandidateKey && (
                      <canvas ref={attachPreviewCanvas} className="w-full h-full" style={{ opacity: 0 }} />
                    )}
                    <span className="absolute bottom-1 left-1/2 -translate-x-1/2 px-1.5 py-0.5 rounded bg-black/85 border border-white/15 font-mono-tabular text-[10px] font-semibold text-white tabular-nums">
                      {formatTime(scrubHover.timeSec)}
                    </span>
                  </div>
                )}

                <div className="w-full h-1.5 sm:h-1 group-hover/scrub:h-1.5 transition-all rounded-full bg-white/25 overflow-hidden">
                  <div
                    className="h-full bg-white/40 transition-all"
                    style={{ width: `${bufferedPct}%` }}
                  />
                </div>
                <div
                  className="pointer-events-none absolute left-0 h-1.5 sm:h-1 group-hover/scrub:h-1.5 transition-all rounded-full"
                  style={{ width: `${playedPct}%`, backgroundColor: 'var(--accent)' }}
                />
                {loopA !== null && duration > 0 && (
                  <div
                    className="pointer-events-none absolute h-2 rounded-sm bg-amber-400/80"
                    style={{
                      left: `${Math.min(100, (loopA / duration) * 100)}%`,
                      width:
                        loopB !== null
                          ? `${Math.max(1.5, ((loopB - loopA) / duration) * 100)}%`
                          : '3px',
                    }}
                  />
                )}
                <input
                  type="range"
                  min={0}
                  max={duration || 1}
                  step={0.05}
                  value={Math.min(shownTime, duration || 1)}
                  onChange={handleSeek}
                  aria-label="Seek video timeline"
                  className="pointer-events-none absolute inset-0 w-full h-full opacity-0"
                />
              </div>
              <span className="font-mono-tabular text-[11px] text-white/90 shrink-0 tabular-nums">
                {formatTime(shownTime)} / {formatTime(duration)}
              </span>
            </div>
          )}

          {/* Controls Bar */}
          <div className="flex items-center justify-between gap-1 text-white">
            <div className="flex items-center gap-0.5 sm:gap-1">
              <button
                type="button"
                onClick={togglePlay}
                aria-label={playing ? 'Pause video' : 'Play video'}
                className="min-w-[38px] min-h-[38px] sm:min-w-[32px] sm:min-h-[32px] flex items-center justify-center rounded-md hover:bg-white/15 transition-colors"
              >
                {playing ? <Pause className="w-4 h-4" /> : <Play className="w-4 h-4 fill-current" />}
              </button>

              {duration > 6 && (
                <>
                  <button
                    type="button"
                    onClick={(e) => skipBy(-5, e)}
                    title="Rewind 5 seconds"
                    aria-label="Rewind 5 seconds"
                    className="min-w-[36px] min-h-[38px] sm:min-w-[32px] sm:min-h-[32px] flex items-center justify-center rounded-md hover:bg-white/15 transition-colors"
                  >
                    <RotateCcw className="w-3.5 h-3.5" />
                  </button>
                  <button
                    type="button"
                    onClick={(e) => skipBy(5, e)}
                    title="Forward 5 seconds"
                    aria-label="Forward 5 seconds"
                    className="min-w-[36px] min-h-[38px] sm:min-w-[32px] sm:min-h-[32px] flex items-center justify-center rounded-md hover:bg-white/15 transition-colors"
                  >
                    <RotateCw className="w-3.5 h-3.5" />
                  </button>
                </>
              )}

              {showAudioControls && (
                <div className="flex items-center gap-1 group/vol">
                  <button
                    type="button"
                    onClick={toggleMute}
                    aria-label={muted ? 'Unmute video' : 'Mute video'}
                    className="min-w-[38px] min-h-[38px] sm:min-w-[32px] sm:min-h-[32px] flex items-center justify-center rounded-md hover:bg-white/15 transition-colors"
                  >
                    {muted || volume === 0 ? (
                      <VolumeX className="w-4 h-4 text-white/80" />
                    ) : volume < 0.5 ? (
                      <Volume1 className="w-4 h-4" />
                    ) : (
                      <Volume2 className="w-4 h-4" />
                    )}
                  </button>
                  <input
                    type="range"
                    min={0}
                    max={1}
                    step={0.05}
                    value={muted ? 0 : volume}
                    onChange={handleVolumeChange}
                    aria-label="Volume"
                    className="hidden sm:block w-14 h-1 accent-[var(--accent)] cursor-pointer opacity-80 hover:opacity-100"
                  />
                </div>
              )}
            </div>

            <div className="flex items-center gap-0.5 sm:gap-1 relative">
              {video.isGif && (
                <span className="text-[10px] font-mono-tabular text-white/70 px-1.5">GIF</span>
              )}

              {/* Real Bandwidth-Saving Quality Switcher (MAX / HD / FAST) */}
              <button
                type="button"
                onClick={cycleMediaQuality}
                data-testid="video-quality-btn"
                title={`Stream quality: ${MEDIA_QUALITY_META[activeQuality].label} — tap to switch`}
                aria-label={`Stream quality ${MEDIA_QUALITY_META[activeQuality].label}`}
                className={`min-h-[38px] sm:min-h-[32px] px-1.5 flex items-center justify-center rounded-md text-[10px] font-mono-tabular font-semibold hover:bg-white/15 transition-colors ${
                  activeQuality === 'data-saver'
                    ? 'text-amber-400'
                    : activeQuality === 'max'
                      ? 'text-[var(--accent)]'
                      : 'text-white/90'
                }`}
              >
                {MEDIA_QUALITY_META[activeQuality].shortLabel}
              </button>

              {/* Playback Speed Menu */}
              <div className="relative">
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    setSpeedMenuOpen((v) => !v);
                  }}
                  aria-label="Playback speed"
                  title="Playback speed (or hold video for 2×)"
                  className="min-h-[38px] sm:min-h-[32px] px-2 flex items-center gap-1 text-[11px] font-mono-tabular rounded-md hover:bg-white/15 transition-colors"
                >
                  <Gauge className="w-3.5 h-3.5 hidden sm:inline" />
                  <span>{rate}×</span>
                </button>
                {speedMenuOpen && (
                  <div
                    onClick={(e) => e.stopPropagation()}
                    className="absolute right-0 bottom-11 w-24 py-1 rounded-lg bg-black/92 backdrop-blur-md border border-white/15 shadow-xl z-20"
                  >
                    {PLAYBACK_RATES.map((r) => (
                      <button
                        key={r}
                        type="button"
                        onClick={(e) => selectRate(r, e)}
                        className={`w-full px-3 py-1.5 text-left text-xs font-mono-tabular flex items-center justify-between hover:bg-white/15 ${
                          rate === r ? 'text-[var(--accent)] font-semibold' : 'text-white/90'
                        }`}
                      >
                        <span>{r}×</span>
                        {rate === r && <span>•</span>}
                      </button>
                    ))}
                  </div>
                )}
              </div>

              {/* A-B Segment Loop */}
              {settings.enableVideoAbLoop && duration > 3 && (
                <button
                  type="button"
                  onClick={cycleAbLoop}
                  title={
                    loopA === null
                      ? 'Set A-B loop start (A)'
                      : loopB === null
                        ? 'Set A-B loop end (B)'
                        : 'Clear A-B loop'
                  }
                  aria-label="Toggle A-B segment loop"
                  className={`min-h-[38px] sm:min-h-[32px] px-1.5 flex items-center justify-center rounded-md text-[10px] font-mono-tabular font-semibold hover:bg-white/15 transition-colors ${
                    loopA !== null ? 'text-amber-400' : 'text-white/75'
                  }`}
                >
                  {loopA === null ? 'A–B' : loopB === null ? 'A…' : 'A↔B'}
                </button>
              )}

              {/* Inline Video Zoom (fullscreen uses native 2-finger pinch-zoom) */}
              {!isFullscreen && settings.enableVideoZoom && (
                <button
                  type="button"
                  onClick={cycleVideoZoom}
                  title="Cycle video zoom (1×–3×)"
                  aria-label={`Video zoom ${videoZoom}x`}
                  className={`min-h-[38px] sm:min-h-[32px] px-1.5 flex items-center gap-0.5 rounded-md text-[10px] font-mono-tabular font-semibold hover:bg-white/15 transition-colors ${
                    videoZoom > 1 ? 'text-[var(--accent)]' : 'text-white/75'
                  }`}
                >
                  <ZoomIn className="w-3.5 h-3.5" />
                  <span>{videoZoom}×</span>
                </button>
              )}

              {/* Loop Toggle */}
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  setLoopEnabled((v) => !v);
                }}
                title={loopEnabled ? 'Looping on' : 'Looping off'}
                aria-label="Toggle loop"
                className={`min-w-[36px] min-h-[38px] sm:min-w-[32px] sm:min-h-[32px] flex items-center justify-center rounded-md hover:bg-white/15 transition-colors ${
                  loopEnabled ? 'text-[var(--accent)]' : 'text-white/70'
                }`}
              >
                <Repeat className="w-3.5 h-3.5" />
              </button>

              {/* Picture-in-Picture */}
              {canPiP && (
                <button
                  type="button"
                  onClick={togglePiP}
                  title="Picture-in-Picture"
                  aria-label="Picture in picture"
                  className="hidden sm:flex min-w-[32px] min-h-[32px] items-center justify-center rounded-md hover:bg-white/15 transition-colors"
                >
                  <PictureInPicture2 className="w-3.5 h-3.5" />
                </button>
              )}

              {/* Download MP4 */}
              {(resolvedMp4 || video.mp4Url) && (
                <button
                  type="button"
                  onClick={handleDownload}
                  title="Download video"
                  aria-label="Download video"
                  className="min-w-[36px] min-h-[38px] sm:min-w-[32px] sm:min-h-[32px] flex items-center justify-center rounded-md hover:bg-white/15 transition-colors"
                >
                  <Download className="w-3.5 h-3.5" />
                </button>
              )}

              {/* Open in Reel */}
              {onOpenFullscreen && !isFullscreen && !nativeFs && (
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    onOpenFullscreen();
                  }}
                  title="Open in Reel viewer"
                  aria-label="Open in Reel viewer"
                  className="min-w-[36px] min-h-[38px] sm:min-w-[32px] sm:min-h-[32px] flex items-center justify-center rounded-md hover:bg-white/15 transition-colors"
                >
                  <Clapperboard className="w-3.5 h-3.5" />
                </button>
              )}

              {/* Explicit Fullscreen Button */}
              <button
                type="button"
                onClick={toggleNativeFullscreen}
                title={nativeFs ? 'Exit fullscreen' : 'Fullscreen'}
                aria-label={nativeFs ? 'Exit fullscreen' : 'Enter fullscreen'}
                data-testid="video-fullscreen-btn"
                className="min-w-[38px] min-h-[38px] sm:min-w-[32px] sm:min-h-[32px] flex items-center justify-center rounded-md hover:bg-white/15 transition-colors"
              >
                {nativeFs ? <Minimize className="w-4 h-4" /> : <Maximize className="w-4 h-4" />}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
