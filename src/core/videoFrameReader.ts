import { pickGallerySampleUrls, pickVideoFrameTimes, MAX_GALLERY_PAGES } from './mediaFrames';
import { lookPictureUrl } from './lookMatch';
import type { RedditPost } from './types';

/**
 * Phase 5: Detached offscreen video frame & gallery page sampler.
 *
 * - Reads 4 evenly spaced frames from a video without touching visible playback.
 * - Tries direct CORS read first; on cross-site canvas taint / load error, retries via
 *   the app's own server route (/api/redgifs-video/:id?proxy=1 or /api/download-media?url=...),
 *   then falls back cleanly to the thumbnail/poster image.
 * - Cancellable via AbortSignal so leaving the page stops work immediately.
 */

const META_TIMEOUT_MS = 8000;
const SEEK_TIMEOUT_MS = 3500;
const MAX_FRAME_DIM = 448;

function proxyVideoUrl(post: RedditPost): string | null {
  if (post.video?.redgifsId) {
    return `/api/redgifs-video/${encodeURIComponent(post.video.redgifsId)}?quality=sd&proxy=1`;
  }
  const direct = post.video?.sdMp4Url || post.video?.mp4Url;
  if (!direct) return null;
  if (direct.startsWith('/api/redgifs-video/')) {
    return direct.includes('?') ? `${direct}&proxy=1` : `${direct}?proxy=1`;
  }
  if (/^https?:\/\//i.test(direct)) {
    return `/api/download-media?url=${encodeURIComponent(direct)}`;
  }
  return direct;
}

function directVideoUrl(post: RedditPost): string | null {
  const direct = post.video?.sdMp4Url || post.video?.mp4Url;
  if (!direct) return null;
  return direct;
}

/** Captures 4 evenly spaced JPEG blobs from a detached <video> element at `src`. */
async function extractFramesFromSrc(src: string, signal?: AbortSignal): Promise<Blob[]> {
  if (typeof document === 'undefined' || signal?.aborted) return [];

  const video = document.createElement('video');
  video.muted = true;
  video.playsInline = true;
  video.crossOrigin = 'anonymous';
  video.preload = 'metadata';
  video.src = src;

  const cleanup = () => {
    try {
      video.pause();
      video.removeAttribute('src');
      video.load();
    } catch {
      // ignore
    }
  };

  const onAbort = () => cleanup();
  signal?.addEventListener('abort', onAbort, { once: true });

  try {
    await new Promise<void>((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('video metadata timeout')), META_TIMEOUT_MS);
      const finish = (err?: Error) => {
        clearTimeout(timer);
        video.onloadeddata = null;
        video.onloadedmetadata = null;
        video.onerror = null;
        if (err) reject(err);
        else resolve();
      };
      video.onloadeddata = () => finish();
      video.onerror = () => finish(new Error('video load failed'));
      if (signal?.aborted) finish(new Error('aborted'));
    });

    if (signal?.aborted || !video.videoWidth || !video.videoHeight) return [];

    const dur = Number.isFinite(video.duration) && video.duration > 0.3 ? video.duration : 0;
    const times = dur > 0 ? pickVideoFrameTimes(dur, 4) : [0];

    const scale = Math.min(1, MAX_FRAME_DIM / Math.max(video.videoWidth, video.videoHeight));
    const w = Math.max(16, Math.round(video.videoWidth * scale));
    const h = Math.max(16, Math.round(video.videoHeight * scale));
    const canvas = document.createElement('canvas');
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext('2d');
    if (!ctx) return [];

    const blobs: Blob[] = [];
    for (const ts of times) {
      if (signal?.aborted) break;
      await new Promise<void>((resolve) => {
        if (Math.abs(video.currentTime - ts) < 0.05) {
          resolve();
          return;
        }
        const timer = setTimeout(resolve, SEEK_TIMEOUT_MS);
        video.onseeked = () => {
          clearTimeout(timer);
          video.onseeked = null;
          resolve();
        };
        try {
          video.currentTime = ts;
        } catch {
          clearTimeout(timer);
          resolve();
        }
      });

      if (signal?.aborted) break;
      ctx.drawImage(video, 0, 0, w, h);
      // Reading pixels tests CORS taint immediately (throws SecurityError if cross-site tainted)
      const blob = await new Promise<Blob | null>((resolve, reject) => {
        try {
          canvas.toBlob((b) => resolve(b), 'image/jpeg', 0.85);
        } catch (err) {
          reject(err);
        }
      });
      if (blob && blob.size > 200) blobs.push(blob);
    }
    return blobs;
  } finally {
    signal?.removeEventListener('abort', onAbort);
    cleanup();
  }
}

export interface MediaFrameSample {
  /** Image URLs (for single images, galleries, or thumbnail fallback). */
  urls: string[];
  /** Extracted video frame blobs (when multi-frame video read succeeded). */
  blobs: Blob[];
}

/**
 * Collects the best multi-frame / multi-page visual samples for a post:
 * - Galleries: up to 6 evenly spaced page URLs.
 * - Videos: 4 evenly spaced video frames (direct -> server proxy -> fallback to thumbnail).
 * - Images: single best-sized thumbnail/image URL.
 */
export async function samplePostVisuals(
  post: RedditPost,
  options?: { allowVideoFrames?: boolean; signal?: AbortSignal; targetSize?: number },
): Promise<MediaFrameSample> {
  const targetSize = options?.targetSize ?? 448;

  // 1. Galleries: sample up to MAX_GALLERY_PAGES evenly spaced pages
  if (post.gallery && post.gallery.length > 1) {
    const pageUrls = post.gallery
      .map((g) => g.lowUrl || g.url || g.originalUrl)
      .filter((u): u is string => Boolean(u));
    const sampled = pickGallerySampleUrls(pageUrls, MAX_GALLERY_PAGES);
    if (sampled.length > 0) {
      return { urls: sampled, blobs: [] };
    }
  }

  // 2. Videos: attempt 4 evenly spaced frames if requested and supported
  if (
    options?.allowVideoFrames !== false &&
    (post.mediaKind === 'video' || (post.video && !post.video.isGif)) &&
    typeof document !== 'undefined' &&
    !options?.signal?.aborted
  ) {
    const direct = directVideoUrl(post);
    const proxied = proxyVideoUrl(post);
    const sources = Array.from(new Set([direct, proxied].filter((u): u is string => Boolean(u))));
    for (const src of sources) {
      if (options?.signal?.aborted) break;
      try {
        const blobs = await extractFramesFromSrc(src, options?.signal);
        if (blobs.length >= 2) {
          return { urls: [], blobs };
        }
      } catch {
        // Cross-site taint or load failure -> try next (proxy) or fall back to thumbnail
      }
    }
  }

  // 3. Single image or thumbnail fallback
  const url = lookPictureUrl(post, targetSize);
  return { urls: url ? [url] : [], blobs: [] };
}
