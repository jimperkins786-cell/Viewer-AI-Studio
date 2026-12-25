import type { VideoMedia } from './types';
import { getLowBandwidthPreviewUrl } from './mediaHealth';

/** Frames closer than this to the requested time count as exact. */
const EXACT_TOLERANCE_SEC = 0.04;
const MAX_CACHED_FRAMES = 90;
const PREFILL_FRAME_COUNT = 20;
const SEEK_WATCHDOG_MS = 4000;
const FRAME_WIDTH_PX = 320;

/**
 * Smallest-first list of streams to try for the scrub preview. Reddit serves small renditions next
 * to the main MP4 (CMAF_220 is about a tenth of the 720p file) but which ones exist varies with the
 * age of the post, so callers step through the list when one fails to load.
 */
export function getScrubPreviewCandidates(
  video: Pick<VideoMedia, 'redgifsId' | 'sdMp4Url' | 'mp4Url'>,
  resolvedMp4?: string,
): string[] {
  const base = getLowBandwidthPreviewUrl({
    redgifsId: video.redgifsId,
    sdMp4Url: video.sdMp4Url,
    mp4Url: video.mp4Url || resolvedMp4,
  });
  const out: string[] = [];
  const reddit = base?.match(/^(https:\/\/v\.redd\.it\/[^/]+\/)(DASH|CMAF)_(\d+)\.mp4/i);
  if (reddit) {
    const [, root, kind, height] = reddit;
    for (const h of [220, 240, 360]) {
      if (h < Number(height)) out.push(`${root}${kind}_${h}.mp4`);
    }
  }
  if (base) out.push(base);
  if (resolvedMp4) out.push(resolvedMp4);
  return Array.from(new Set(out));
}

/** Evenly spaced times ordered coarse-to-fine, so early frames already cover the whole timeline. */
export function buildPrefillTimes(duration: number, count = PREFILL_FRAME_COUNT): number[] {
  if (!Number.isFinite(duration) || duration <= 0 || count <= 0) return [];
  const times: number[] = [];
  const seen = new Set<number>();
  for (let stride = count; stride >= 1; stride = Math.floor(stride / 2)) {
    for (let i = Math.floor(stride / 2); i < count; i += stride) {
      if (seen.has(i)) continue;
      seen.add(i);
      times.push(((i + 0.5) / count) * duration);
    }
  }
  return times;
}

export function findNearestTime(times: Iterable<number>, target: number): number | null {
  let best: number | null = null;
  for (const t of times) {
    if (best === null || Math.abs(t - target) < Math.abs(best - target)) best = t;
  }
  return best;
}

export interface ScrubPreviewOptions {
  candidates: string[];
  crossOrigin?: (url: string) => 'anonymous' | null;
  /** Turns an app URL into one a <video> can load (needed for RedGIFs/Streamable on Android). */
  resolveUrl: (url: string) => Promise<string | undefined>;
  /** Capture evenly spaced frames while idle so later hovers are instant. */
  prefill: boolean;
  onAspect?: (aspect: number) => void;
  createVideo?: () => HTMLVideoElement;
  captureFrame?: (video: HTMLVideoElement) => HTMLCanvasElement | null;
}

function captureVideoFrame(video: HTMLVideoElement): HTMLCanvasElement | null {
  if (!video.videoWidth || !video.videoHeight) return null;
  const canvas = document.createElement('canvas');
  canvas.width = Math.min(FRAME_WIDTH_PX, video.videoWidth);
  canvas.height = Math.max(1, Math.round((canvas.width * video.videoHeight) / video.videoWidth));
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;
  ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
  return canvas;
}

/**
 * Drives one hidden low-resolution video for the lifetime of a player and paints its frames onto
 * the visible preview canvas.
 *
 * Only one seek is ever in flight: moving the pointer replaces the pending target rather than
 * aborting the current decode, and the newest target always gets its own seek. That keeps frames
 * flowing during a drag and guarantees the frame shown at rest is the one under the pointer.
 */
export class ScrubPreviewEngine {
  private video: HTMLVideoElement | null = null;
  private canvas: HTMLCanvasElement | null = null;
  private frames = new Map<number, HTMLCanvasElement>();
  private target: number | null = null;
  private seekingTo: number | null = null;
  private watchdog: ReturnType<typeof setTimeout> | null = null;
  private candidateIdx = -1;
  private prefillQueue: number[] = [];
  private active = false;
  private disposed = false;

  constructor(private readonly opts: ScrubPreviewOptions) {}

  /** Loads just enough to seek. Safe to call repeatedly. */
  warm(): void {
    if (this.disposed || this.video || this.candidateIdx >= 0) return;
    void this.loadNextCandidate();
  }

  attachCanvas(canvas: HTMLCanvasElement | null): void {
    this.canvas = canvas;
    if (canvas && this.target !== null) this.paintBest(this.target);
  }

  request(timeSec: number): void {
    if (this.disposed) return;
    this.active = true;
    this.target = Math.max(0, timeSec);
    this.warm();
    if (this.video && this.video.preload !== 'auto') this.video.preload = 'auto';
    this.paintBest(this.target);
    this.pump();
  }

  /** Pointer left the timeline: stop working, keep the frames. */
  release(): void {
    this.active = false;
    this.target = null;
  }

  dispose(): void {
    this.disposed = true;
    this.release();
    this.canvas = null;
    this.frames.clear();
    this.dropVideo();
  }

  private dropVideo(): void {
    this.clearWatchdog();
    this.seekingTo = null;
    const v = this.video;
    this.video = null;
    if (!v) return;
    v.onloadeddata = null;
    v.onseeked = null;
    v.onerror = null;
    v.removeAttribute('src');
    v.load();
  }

  private async loadNextCandidate(): Promise<void> {
    this.candidateIdx += 1;
    const raw = this.opts.candidates[this.candidateIdx];
    if (!raw || this.disposed) return;
    const url = await this.opts.resolveUrl(raw).catch(() => undefined);
    if (this.disposed) return;
    if (!url) {
      void this.loadNextCandidate();
      return;
    }

    const v = (this.opts.createVideo || (() => document.createElement('video')))();
    this.video = v;
    v.muted = true;
    v.playsInline = true;
    v.preload = this.active ? 'auto' : 'metadata';
    v.onloadeddata = () => {
      if (v.videoWidth && v.videoHeight) this.opts.onAspect?.(v.videoWidth / v.videoHeight);
      if (this.opts.prefill) this.prefillQueue = buildPrefillTimes(v.duration);
      this.pump();
    };
    v.onseeked = () => this.handleSeeked();
    v.onerror = () => {
      if (this.video !== v) return;
      this.dropVideo();
      void this.loadNextCandidate();
    };
    // The same way the player asks, so both can use one stored copy
    const cors = this.opts.crossOrigin?.(url);
    if (cors) v.crossOrigin = cors;
    v.src = url;
    v.load();
  }

  private pump(): void {
    const v = this.video;
    if (!v || !this.active || this.seekingTo !== null || v.readyState < 1) return;

    const max = Number.isFinite(v.duration) ? Math.max(0, v.duration - 0.05) : Infinity;
    let next: number | null = null;
    if (this.target !== null) {
      const wanted = Math.min(this.target, max);
      if (!this.hasExact(wanted)) next = wanted;
    }
    while (next === null && this.prefillQueue.length > 0) {
      const t = Math.min(this.prefillQueue.shift()!, max);
      if (!this.hasExact(t)) next = t;
    }
    if (next === null) return;

    this.seekingTo = next;
    this.watchdog = setTimeout(() => {
      // Stalled network: give up on this frame, but only retry if the pointer has moved on.
      const stalled = this.seekingTo;
      this.seekingTo = null;
      this.watchdog = null;
      if (this.target !== stalled) this.pump();
    }, SEEK_WATCHDOG_MS);
    v.currentTime = next;
  }

  private handleSeeked(): void {
    const v = this.video;
    const time = this.seekingTo;
    if (!v || time === null) return;
    this.clearWatchdog();
    this.seekingTo = null;
    const frame = (this.opts.captureFrame || captureVideoFrame)(v);
    if (!frame) return;
    this.storeFrame(time, frame);
    if (this.target !== null) this.paintBest(this.target);
    this.pump();
  }

  private storeFrame(time: number, frame: HTMLCanvasElement): void {
    this.frames.set(time, frame);
    if (this.frames.size > MAX_CACHED_FRAMES) {
      const oldest = this.frames.keys().next().value;
      if (oldest !== undefined) this.frames.delete(oldest);
    }
  }

  private hasExact(time: number): boolean {
    const nearest = findNearestTime(this.frames.keys(), time);
    return nearest !== null && Math.abs(nearest - time) <= EXACT_TOLERANCE_SEC;
  }

  private paintBest(time: number): void {
    const canvas = this.canvas;
    if (!canvas) return;
    const nearest = findNearestTime(this.frames.keys(), time);
    if (nearest === null) {
      canvas.style.opacity = '0';
      return;
    }
    const frame = this.frames.get(nearest)!;
    if (canvas.width !== frame.width) canvas.width = frame.width;
    if (canvas.height !== frame.height) canvas.height = frame.height;
    canvas.getContext('2d')?.drawImage(frame, 0, 0);
    // A far-away stand-in is dimmed so it never passes for the real frame.
    const span = this.video && Number.isFinite(this.video.duration) ? this.video.duration : 0;
    const closeEnough = Math.max(0.5, span / PREFILL_FRAME_COUNT);
    canvas.style.opacity = Math.abs(nearest - time) <= closeEnough ? '1' : '0.45';
    canvas.dataset.frameTime = nearest.toFixed(3);
  }

  private clearWatchdog(): void {
    if (this.watchdog !== null) clearTimeout(this.watchdog);
    this.watchdog = null;
  }
}
