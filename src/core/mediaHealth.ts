/**
 * Pure media playback health & error classification logic for fast broken/deleted video detection.
 */

export type MediaFailureReason =
  | 'deleted_or_removed'
  | 'timeout'
  | 'format_unsupported'
  | 'network_error';

export interface MediaFailureInfo {
  reason: MediaFailureReason;
  headline: string;
  detail: string;
  canRetry: boolean;
}

/**
 * Maximum milliseconds a video may remain stalled before readyState >= 2
 * before we inform the user instead of spinning indefinitely.
 */
export const VIDEO_LOAD_TIMEOUT_MS = 15000;

/**
 * Maximum milliseconds an embedded iframe (YouTube, Vimeo, Twitch, etc.)
 * may take before we surface a helpful fallback action bar.
 */
export const EMBED_LOAD_TIMEOUT_MS = 8500;

/**
 * Classify an HTTP status or HTMLMediaElement error code into an honest user-facing message.
 */
export function classifyMediaFailure(params: {
  httpStatus?: number | null;
  mediaErrorCode?: number | null;
  timedOut?: boolean;
  hostLabel?: string;
}): MediaFailureInfo {
  const host = params.hostLabel || 'its host';

  if (
    params.httpStatus === 404 ||
    params.httpStatus === 410 ||
    params.httpStatus === 403 ||
    params.httpStatus === 451
  ) {
    return {
      reason: 'deleted_or_removed',
      headline: 'Video unavailable or removed',
      detail: `This video appears to have been deleted, made private, or removed from ${host}.`,
      canRetry: false,
    };
  }

  if (params.timedOut) {
    return {
      reason: 'timeout',
      headline: 'Video is taking too long to load',
      detail: `The stream from ${host} stopped responding — it may be deleted, rate-limited, or blocked on your network.`,
      canRetry: true,
    };
  }

  // HTMLMediaElement.MEDIA_ERR_SRC_NOT_SUPPORTED === 4
  if (params.mediaErrorCode === 4) {
    return {
      reason: 'deleted_or_removed',
      headline: 'Video unavailable or deleted',
      detail: `Could not load this video from ${host}. It may have been deleted or uses a format blocked by this browser.`,
      canRetry: true,
    };
  }

  // HTMLMediaElement.MEDIA_ERR_DECODE === 3
  if (params.mediaErrorCode === 3) {
    return {
      reason: 'format_unsupported',
      headline: 'Video could not be decoded',
      detail: `Your browser could not decode this video stream from ${host}. Try opening the original source.`,
      canRetry: true,
    };
  }

  // HTMLMediaElement.MEDIA_ERR_NETWORK === 2 or fallback
  return {
    reason: 'network_error',
    headline: 'Failed to load video',
    detail: `A network error interrupted playback from ${host}. It may be temporarily down or removed.`,
    canRetry: true,
  };
}

/**
 * Extracts a clean, human-readable host name from a media or source URL.
 */
export function extractHostLabel(url?: string | null): string {
  if (!url) return 'the source host';
  if (url.startsWith('/api/redgifs-video/')) return 'RedGIFs';
  if (url.startsWith('/api/streamable-video/')) return 'Streamable';
  try {
    const host = new URL(url).hostname.replace(/^www\./, '').toLowerCase();
    if (host.includes('redd.it') || host.includes('reddit.com')) return 'Reddit';
    if (host.includes('redgifs.com')) return 'RedGIFs';
    if (host.includes('streamable.com')) return 'Streamable';
    if (host.includes('imgur.com')) return 'Imgur';
    if (host.includes('youtube.com') || host.includes('youtu.be') || host.includes('youtube-nocookie.com')) {
      return 'YouTube';
    }
    if (host.includes('vimeo.com')) return 'Vimeo';
    if (host.includes('twitch.tv')) return 'Twitch';
    if (host.includes('tiktok.com')) return 'TikTok';
    if (host.includes('dailymotion.com') || host.includes('dai.ly')) return 'Dailymotion';
    if (host.includes('giphy.com')) return 'Giphy';
    if (host.includes('tenor.com')) return 'Tenor';
    return host;
  } catch {
    return 'the source host';
  }
}

/**
 * Decides whether tapping the video surface should first reveal the controls overlay
 * instead of immediately toggling playback or entering fullscreen.
 * On touch/mobile devices, tapping a video when controls are hidden always shows
 * the overlay options first so users can tap Fullscreen or other controls deliberately.
 */
export function resolveVideoTapAction(params: {
  isTouchInteraction: boolean;
  controlsVisible: boolean;
}): 'show_overlay' | 'toggle_play' | 'hide_overlay' {
  if (params.isTouchInteraction) {
    return params.controlsVisible ? 'hide_overlay' : 'show_overlay';
  }
  return 'toggle_play';
}

export type VideoRecoveryStage = 'primary' | 'sd_direct' | 'sd_proxy' | 'exhausted';

/**
 * Computes the next automatic recovery stage for a stalled or errored video stream
 * before surfacing an error card. For RedGIFs/Streamable HD clips (which can exceed 50 MB),
 * smoothly stepping down to SD direct and then streaming SD proxy recovers almost all flaky loads.
 */
export function nextVideoRecoveryStage(
  current: VideoRecoveryStage,
  opts: { hasRedgifsId?: boolean; isStreamable?: boolean; isNative?: boolean },
): VideoRecoveryStage {
  const supportsQualityAndProxy = Boolean(opts.hasRedgifsId || opts.isStreamable);
  if (!supportsQualityAndProxy) return 'exhausted';
  if (current === 'primary') return 'sd_direct';
  if (current === 'sd_direct') return opts.isNative ? 'exhausted' : 'sd_proxy';
  return 'exhausted';
}

/**
 * Picks the lowest-bandwidth direct MP4 URL suitable for the tiny hover scrubber preview video.
 */
export function getLowBandwidthPreviewUrl(params: {
  redgifsId?: string;
  sdMp4Url?: string;
  mp4Url?: string;
}): string | null {
  if (params.redgifsId) {
    return `/api/redgifs-video/${params.redgifsId}?quality=sd`;
  }
  if (params.sdMp4Url) return params.sdMp4Url;
  if (params.mp4Url) {
    if (params.mp4Url.startsWith('/api/streamable-video/') && !params.mp4Url.includes('quality=sd')) {
      return `${params.mp4Url}${params.mp4Url.includes('?') ? '&' : '?'}quality=sd`;
    }
    return params.mp4Url;
  }
  return null;
}

export interface ScrubberPreviewMetrics {
  ratio: number;
  timeSec: number;
  clampedLeftPct: number;
}

/**
 * Calculates hover timestamp and clamped popover horizontal percentage along a scrubber track.
 */
export function buildScrubberPreviewMetrics(params: {
  clientX: number;
  rectLeft: number;
  rectWidth: number;
  duration: number;
  edgePaddingPct?: number;
}): ScrubberPreviewMetrics | null {
  if (!Number.isFinite(params.duration) || params.duration <= 0 || params.rectWidth <= 0) {
    return null;
  }
  const rawRatio = (params.clientX - params.rectLeft) / params.rectWidth;
  const ratio = Math.max(0, Math.min(1, rawRatio));
  const pad = params.edgePaddingPct ?? 12;
  const clampedLeftPct = Math.max(pad, Math.min(100 - pad, ratio * 100));
  return {
    ratio,
    timeSec: ratio * params.duration,
    clampedLeftPct,
  };
}

