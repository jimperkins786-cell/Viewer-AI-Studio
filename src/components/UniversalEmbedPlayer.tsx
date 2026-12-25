import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  Clapperboard,
  ExternalLink,
  Maximize,
  Minimize,
  Play,
  RefreshCw,
} from 'lucide-react';
import type { EmbedMedia, EmbedProvider } from '../core/types';
import { sanitizeExternalUrl } from '../core/mediaResolver';
import { EMBED_LOAD_TIMEOUT_MS } from '../core/mediaHealth';

const PROVIDER_LABELS: Record<EmbedProvider, string> = {
  youtube: 'YouTube',
  vimeo: 'Vimeo',
  streamable: 'Streamable',
  twitch: 'Twitch',
  tiktok: 'TikTok',
  dailymotion: 'Dailymotion',
  coub: 'Coub',
  rumble: 'Rumble',
  kick: 'Kick',
  oembed: 'Video Embed',
  generic: 'Video',
};

interface UniversalEmbedPlayerProps {
  embed: EmbedMedia;
  title: string;
  sourceUrl?: string;
  isFullscreen?: boolean;
  onOpenFullscreen?: () => void;
  className?: string;
}

/**
 * Lightweight facade + inline embed player for YouTube (including Shorts & timestamps),
 * Vimeo, Twitch, TikTok, Dailymotion, Coub, Rumble, Kick, and safe Reddit oEmbeds.
 *
 * Mobile tap behavior:
 * - Tapping the poster reveals video options overlay first (Play inline, Fullscreen, Open on host)
 *   rather than immediately jumping to fullscreen or hijacking the screen.
 * - Iframes load with `playsinline=1` and a load-timeout helper if a video was deleted or blocked.
 */
export function UniversalEmbedPlayer({
  embed,
  title,
  sourceUrl,
  isFullscreen = false,
  onOpenFullscreen,
  className = '',
}: UniversalEmbedPlayerProps) {
  const containerRef = useRef<HTMLDivElement>(null);
  const lastPointerTypeRef = useRef<string>('mouse');

  const [active, setActive] = useState(isFullscreen);
  const [overlayOpen, setOverlayOpen] = useState(false);
  const [iframeLoaded, setIframeLoaded] = useState(false);
  const [slowOrUnavailable, setSlowOrUnavailable] = useState(false);
  const [nativeFs, setNativeFs] = useState(false);
  const [reloadKey, setReloadKey] = useState(0);

  useEffect(() => {
    setActive(isFullscreen);
    setOverlayOpen(false);
    setIframeLoaded(false);
    setSlowOrUnavailable(false);
  }, [embed.embedUrl, isFullscreen]);

  useEffect(() => {
    const onFsChange = () => {
      setNativeFs(document.fullscreenElement === containerRef.current);
    };
    document.addEventListener('fullscreenchange', onFsChange);
    return () => document.removeEventListener('fullscreenchange', onFsChange);
  }, []);

  // Watchdog when iframe is mounted: if it hasn't loaded within EMBED_LOAD_TIMEOUT_MS, offer clear retry/open options
  useEffect(() => {
    if (!active || iframeLoaded) return;
    setSlowOrUnavailable(false);
    const timer = window.setTimeout(() => {
      setSlowOrUnavailable(true);
    }, EMBED_LOAD_TIMEOUT_MS);
    return () => window.clearTimeout(timer);
  }, [active, iframeLoaded, reloadKey]);

  const resolvedIframeSrc = useMemo(() => {
    try {
      const parsed = new URL(embed.embedUrl);
      if (embed.provider === 'twitch' && typeof window !== 'undefined' && window.location.hostname) {
        parsed.searchParams.set('parent', window.location.hostname);
      }
      if (embed.provider === 'youtube') {
        parsed.searchParams.set('playsinline', '1');
        parsed.searchParams.set('rel', '0');
        parsed.searchParams.set('modestbranding', '1');
        parsed.searchParams.set('autoplay', '1');
      }
      return parsed.toString();
    } catch {
      return embed.embedUrl;
    }
  }, [embed.embedUrl, embed.provider]);

  const effectiveSource = sanitizeExternalUrl(sourceUrl || embed.sourceUrl || embed.embedUrl);
  const providerLabel =
    embed.provider === 'youtube' && embed.isPortrait
      ? 'YouTube Shorts'
      : PROVIDER_LABELS[embed.provider] || 'Video';

  const handleToggleFullscreen = async (e: React.MouseEvent) => {
    e.stopPropagation();
    const el = containerRef.current;
    try {
      if (document.fullscreenElement === el) {
        await document.exitFullscreen();
      } else if (onOpenFullscreen && !isFullscreen) {
        onOpenFullscreen();
      } else if (el?.requestFullscreen) {
        await el.requestFullscreen();
      }
    } catch {
      onOpenFullscreen?.();
    }
  };

  const handlePosterClick = (e: React.MouseEvent) => {
    e.stopPropagation();
    const isTouchOrMobile =
      lastPointerTypeRef.current === 'touch' ||
      lastPointerTypeRef.current === 'pen' ||
      (typeof window !== 'undefined' &&
        (window.matchMedia('(pointer: coarse)').matches || window.innerWidth < 768));

    if (isTouchOrMobile && !overlayOpen) {
      // First tap on mobile reveals the options overlay (Play inline, Fullscreen, Open source)
      setOverlayOpen(true);
      return;
    }
    setActive(true);
    setIframeLoaded(false);
  };

  const aspectClass = embed.isPortrait
    ? 'aspect-[9/16] max-h-[75dvh] mx-auto max-w-[380px]'
    : 'aspect-video w-full';

  return (
    <div
      ref={containerRef}
      data-testid="universal-embed-player"
      data-provider={embed.provider}
      data-overlay-open={overlayOpen ? 'true' : 'false'}
      onPointerDown={(e) => {
        lastPointerTypeRef.current = e.pointerType || 'mouse';
      }}
      className={`relative overflow-hidden bg-black ${
        nativeFs ? 'h-screen w-screen flex flex-col justify-center' : aspectClass
      } ${className}`}
    >
      {!active ? (
        <div
          onClick={handlePosterClick}
          className="relative w-full h-full flex items-center justify-center cursor-pointer group select-none"
        >
          {embed.posterUrl ? (
            <img
              src={embed.posterUrl}
              alt={title}
              referrerPolicy="no-referrer"
              loading="lazy"
              decoding="async"
              className="absolute inset-0 w-full h-full object-cover opacity-85 group-hover:opacity-95 transition-opacity"
            />
          ) : (
            <div className="absolute inset-0 w-full h-full bg-gradient-to-br from-neutral-900 to-black" />
          )}

          <div className="absolute inset-0 bg-gradient-to-t from-black/80 via-black/20 to-black/35" />

          {/* Top-left host identifier (revealed only on hover/tap) */}
          <div
            className={`absolute top-2.5 left-3 flex items-center gap-2 text-white/90 text-xs font-medium drop-shadow transition-opacity duration-200 ${
              overlayOpen ? 'opacity-100' : 'opacity-0 group-hover:opacity-100'
            }`}
          >
            <span>{providerLabel}</span>
            {embed.startSeconds ? (
              <span className="font-mono-tabular text-[11px] text-white/75">
                · {Math.floor(embed.startSeconds / 60)}:
                {String(embed.startSeconds % 60).padStart(2, '0')}
              </span>
            ) : null}
          </div>

          {/* Center Play Button */}
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              setActive(true);
              setIframeLoaded(false);
            }}
            aria-label={`Play ${providerLabel} video`}
            className="relative z-10 w-14 h-14 rounded-full bg-black/75 backdrop-blur-md text-white border border-white/25 flex items-center justify-center shadow-2xl group-hover:scale-105 transition-transform"
          >
            <Play className="w-6 h-6 fill-current ml-0.5" />
          </button>

          {/* Bottom Video Options Overlay (always visible on hover OR after 1st mobile tap!) */}
          <div
            onClick={(e) => e.stopPropagation()}
            data-testid="embed-options-overlay"
            className={`absolute inset-x-0 bottom-0 p-2.5 sm:p-3 flex items-center justify-between gap-2 bg-gradient-to-t from-black/92 via-black/60 to-transparent transition-opacity duration-200 z-10 ${
              overlayOpen
                ? 'opacity-100 pointer-events-auto'
                : 'opacity-0 pointer-events-none group-hover:opacity-100 group-hover:pointer-events-auto'
            }`}
          >
            <button
              type="button"
              onClick={() => {
                setActive(true);
                setIframeLoaded(false);
              }}
              className="min-h-[38px] px-3 rounded-lg text-xs font-semibold flex items-center gap-1.5"
              style={{ backgroundColor: 'var(--accent)', color: 'var(--accent-fg)' }}
            >
              <Play className="w-3.5 h-3.5 fill-current" />
              <span>Play Inline</span>
            </button>

            <div className="flex items-center gap-1">
              {effectiveSource && (
                <a
                  href={effectiveSource}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="min-h-[38px] px-2.5 rounded-lg bg-white/10 hover:bg-white/20 text-white text-xs font-medium flex items-center gap-1.5"
                >
                  <ExternalLink className="w-3.5 h-3.5" />
                  <span className="hidden xs:inline">{providerLabel}</span>
                </a>
              )}
              {onOpenFullscreen && !isFullscreen && (
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    onOpenFullscreen();
                  }}
                  aria-label="Open in Reel viewer"
                  title="Open in Reel viewer"
                  className="min-h-[38px] min-w-[38px] rounded-lg bg-white/10 hover:bg-white/20 text-white flex items-center justify-center"
                >
                  <Clapperboard className="w-4 h-4" />
                </button>
              )}
              <button
                type="button"
                onClick={handleToggleFullscreen}
                aria-label={nativeFs ? 'Exit fullscreen' : 'Enter fullscreen'}
                title={nativeFs ? 'Exit fullscreen' : 'Fullscreen'}
                data-testid="embed-fullscreen-btn"
                className="min-h-[38px] min-w-[38px] rounded-lg bg-white/10 hover:bg-white/20 text-white flex items-center justify-center"
              >
                {nativeFs ? <Minimize className="w-4 h-4" /> : <Maximize className="w-4 h-4" />}
              </button>
            </div>
          </div>
        </div>
      ) : (
        <div className="relative w-full h-full flex flex-col bg-black">
          <div className="relative flex-1 min-h-0 w-full">
            <iframe
              key={reloadKey}
              src={resolvedIframeSrc}
              title={title}
              allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; web-share; fullscreen"
              allowFullScreen
              referrerPolicy="strict-origin-when-cross-origin"
              onLoad={() => {
                setIframeLoaded(true);
                setSlowOrUnavailable(false);
              }}
              className="w-full h-full border-0"
            />

            {!iframeLoaded && !slowOrUnavailable && (
              <div className="pointer-events-none absolute inset-0 flex items-center justify-center bg-black/50">
                <div className="w-9 h-9 rounded-full border-2 border-white/25 border-t-white animate-spin" />
              </div>
            )}

            {slowOrUnavailable && !iframeLoaded && (
              <div className="absolute inset-0 flex items-center justify-center bg-black/85 p-4 text-center z-20">
                <div className="max-w-[320px] space-y-2.5">
                  <AlertTriangle className="w-6 h-6 mx-auto text-amber-400" />
                  <p className="text-xs font-semibold text-white">
                    {providerLabel} video is taking too long or unavailable
                  </p>
                  <p className="text-[11px] text-white/70">
                    It may have been removed, made private, or restricted from embedding.
                  </p>
                  <div className="flex items-center justify-center gap-2 pt-1">
                    <button
                      type="button"
                      onClick={() => {
                        setSlowOrUnavailable(false);
                        setReloadKey((k) => k + 1);
                      }}
                      className="min-h-[36px] px-3 rounded-lg text-xs font-semibold flex items-center gap-1.5"
                      style={{ backgroundColor: 'var(--accent)', color: 'var(--accent-fg)' }}
                    >
                      <RefreshCw className="w-3.5 h-3.5" />
                      <span>Retry</span>
                    </button>
                    {effectiveSource && (
                      <a
                        href={effectiveSource}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="min-h-[36px] px-3 rounded-lg border border-white/25 text-white text-xs font-medium flex items-center gap-1.5 hover:bg-white/10"
                      >
                        <ExternalLink className="w-3.5 h-3.5" />
                        <span>Open on {providerLabel}</span>
                      </a>
                    )}
                  </div>
                </div>
              </div>
            )}
          </div>

          {/* Slim utility footer bar under active embed for deliberate Fullscreen & Open Original Source */}
          <div
            className="px-2.5 py-1.5 flex items-center justify-between gap-2 border-t text-[11px] bg-black/95 text-white/80 shrink-0"
            style={{ borderColor: 'rgba(255,255,255,0.12)' }}
          >
            <span className="truncate font-medium">{providerLabel}</span>
            <div className="flex items-center gap-1.5 shrink-0">
              {effectiveSource && (
                <a
                  href={effectiveSource}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="px-2 py-1 rounded hover:bg-white/10 flex items-center gap-1 text-white/85"
                >
                  <ExternalLink className="w-3 h-3" />
                  <span>Open</span>
                </a>
              )}
              <button
                type="button"
                onClick={handleToggleFullscreen}
                aria-label={nativeFs ? 'Exit fullscreen' : 'Fullscreen'}
                className="px-2 py-1 rounded hover:bg-white/10 flex items-center gap-1 text-white/90"
              >
                {nativeFs ? <Minimize className="w-3.5 h-3.5" /> : <Maximize className="w-3.5 h-3.5" />}
                <span>{nativeFs ? 'Exit' : 'Fullscreen'}</span>
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
