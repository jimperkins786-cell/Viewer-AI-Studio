import React, { useEffect, useRef, useState } from 'react';
import { ImageOff, RotateCw } from 'lucide-react';
import { PostPictureLink } from './AppLink';

const IREDDIT_FALLBACK_EXTS = ['jpeg', 'jpg', 'png', 'webp', 'gif'] as const;

function nextIRedditFallbackUrl(currentUrl: string, tried: Set<string>): string | null {
  const match = currentUrl.match(/^https:\/\/i\.redd\.it\/([a-z0-9]{8,20})\.(jpeg|jpg|png|webp|gif)$/i);
  if (!match) return null;
  const id = match[1];
  for (const ext of IREDDIT_FALLBACK_EXTS) {
    const candidate = `https://i.redd.it/${id}.${ext}`;
    if (!tried.has(candidate)) return candidate;
  }
  return null;
}

// Global memory registry of image URLs that have finished decoding in this session.
// Prevents redundant reloads, spinners, or black flashes when moving between Feed, Comments, and Fullscreen Reel.
const loadedImageUrls = new Set<string>();
const inflightPreloads = new Map<string, Promise<boolean>>();

export function markImageLoaded(url?: string | null): void {
  if (!url) return;
  loadedImageUrls.add(url);
}

export function isImageLoaded(url?: string | null): boolean {
  if (!url) return false;
  return loadedImageUrls.has(url);
}

/**
 * Warms the browser HTTP & image decode cache in the background without blocking UI.
 */
export function preloadImageUrl(url?: string | null): Promise<boolean> {
  if (!url) return Promise.resolve(false);
  if (loadedImageUrls.has(url)) return Promise.resolve(true);
  const existing = inflightPreloads.get(url);
  if (existing) return existing;

  const p = new Promise<boolean>((resolve) => {
    if (typeof window === 'undefined') {
      resolve(false);
      return;
    }
    const img = new Image();
    img.referrerPolicy = 'no-referrer';
    img.decoding = 'async';
    img.onload = () => {
      const finish = () => {
        loadedImageUrls.add(url);
        inflightPreloads.delete(url);
        resolve(true);
      };
      if (typeof img.decode === 'function') {
        img.decode().then(finish, finish);
      } else {
        finish();
      }
    };
    img.onerror = () => {
      inflightPreloads.delete(url);
      resolve(false);
    };
    img.src = url;
  });

  inflightPreloads.set(url, p);
  return p;
}

export interface ProgressiveImageProps {
  /** Target (full-resolution) image URL */
  src: string;
  /** Already-loaded lower-res preview URL to display instantly while `src` loads */
  previewSrc?: string;
  alt: string;
  className?: string;
  style?: React.CSSProperties;
  draggable?: boolean;
  loading?: 'eager' | 'lazy';
  fetchPriority?: 'high' | 'low' | 'auto';
  showHdBadge?: boolean;
  onClick?: React.MouseEventHandler<HTMLImageElement>;
  onError?: () => void;
  onLoad?: () => void;
}

/**
 * Zero-black-flash progressive image renderer with fetchPriority and broken-image recovery.
 */
export function ProgressiveImage({
  src,
  previewSrc,
  alt,
  className = '',
  style,
  draggable,
  loading = 'eager',
  fetchPriority,
  showHdBadge = false,
  onClick,
  onError,
  onLoad,
}: ProgressiveImageProps) {
  const hasDistinctPreview = Boolean(previewSrc && previewSrc !== src);
  const alreadyLoadedHd = loadedImageUrls.has(src);

  const [hdReady, setHdReady] = useState<boolean>(alreadyLoadedHd || !hasDistinctPreview);
  const [showSpinner, setShowSpinner] = useState(false);
  const [broken, setBroken] = useState(false);
  const [retryKey, setRetryKey] = useState(0);
  const triedFallbacksRef = useRef<Set<string>>(new Set());
  const [activeSrc, setActiveSrc] = useState<string>(
    alreadyLoadedHd || !hasDistinctPreview ? src : previewSrc!,
  );

  useEffect(() => {
    setBroken(false);
    triedFallbacksRef.current = new Set([src]);
    const distinct = Boolean(previewSrc && previewSrc !== src);
    if (!distinct || loadedImageUrls.has(src)) {
      setActiveSrc(src);
      setHdReady(true);
      setShowSpinner(false);
      return;
    }

    setActiveSrc(previewSrc!);
    setHdReady(false);
    setShowSpinner(false);

    let cancelled = false;
    const badgeTimer = window.setTimeout(() => {
      if (!cancelled) setShowSpinner(true);
    }, 300);

    preloadImageUrl(src).then((ok) => {
      window.clearTimeout(badgeTimer);
      if (cancelled) return;
      setShowSpinner(false);
      if (ok) {
        setActiveSrc(src);
        setHdReady(true);
        onLoad?.();
      }
    });

    return () => {
      cancelled = true;
      window.clearTimeout(badgeTimer);
    };
  }, [src, previewSrc, retryKey]);

  if (broken) {
    return (
      <div
        className="w-full min-h-[160px] flex flex-col items-center justify-center gap-2 p-5 text-center"
        style={{ backgroundColor: 'var(--bg-stage)', color: 'var(--text-secondary)' }}
      >
        <ImageOff className="w-6 h-6 opacity-60" />
        <p className="text-xs font-medium" style={{ color: 'var(--text-primary)' }}>
          Image unavailable or deleted
        </p>
        <button
          type="button"
          onClick={(e) => {
            e.stopPropagation();
            setBroken(false);
            setRetryKey((k) => k + 1);
          }}
          className="px-3 py-1.5 rounded-lg border text-xs font-medium flex items-center gap-1.5 hover:bg-[var(--bg-hover)]"
          style={{ borderColor: 'var(--border-strong)', color: 'var(--text-primary)' }}
        >
          <RotateCw className="w-3.5 h-3.5" />
          <span>Retry</span>
        </button>
      </div>
    );
  }

  return (
    <>
      <PostPictureLink>
        <img
          key={retryKey}
          src={activeSrc}
          alt={alt}
          referrerPolicy="no-referrer"
          decoding="async"
          loading={loading}
          fetchPriority={fetchPriority}
          draggable={draggable}
          onClick={onClick}
          style={style}
          className={className}
          onLoad={() => {
            markImageLoaded(activeSrc);
            if (activeSrc === src) {
              setHdReady(true);
              setShowSpinner(false);
              onLoad?.();
            }
          }}
          onError={() => {
            triedFallbacksRef.current.add(activeSrc);
            const extFallback = nextIRedditFallbackUrl(activeSrc, triedFallbacksRef.current);
            if (extFallback) {
              triedFallbacksRef.current.add(extFallback);
              setActiveSrc(extFallback);
              return;
            }
            if (activeSrc === src && previewSrc && previewSrc !== src) {
              setActiveSrc(previewSrc);
              setHdReady(false);
              return;
            }
            setBroken(true);
            onError?.();
          }}
        />
      </PostPictureLink>
      {showHdBadge && !hdReady && showSpinner && (
        <span className="pointer-events-none fixed bottom-16 right-4 z-30 px-2.5 py-1 rounded-full bg-black/70 backdrop-blur-md border border-white/15 text-[11px] font-mono-tabular text-white/85 flex items-center gap-1.5">
          <span className="w-2 h-2 rounded-full border border-white/40 border-t-white animate-spin" />
          <span>Sharpening HD</span>
        </span>
      )}
    </>
  );
}
