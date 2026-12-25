import React, { useEffect, useRef, useState } from 'react';
import {
  FlipHorizontal2,
  Minimize2,
  RotateCw,
  Search,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import { isImageLoaded, markImageLoaded, preloadImageUrl } from './ProgressiveImage';
import {
  isScrollableFitMode,
  resolveViewportWheelAction,
  scrollAxisForFitMode,
} from '../core/mediaViewportMath';

export type ImageFitMode = 'fit' | 'fit-width' | 'fit-height' | 'actual';

interface ZoomableImageStageProps {
  src: string;
  previewSrc?: string;
  alt: string;
  isComic?: boolean;
  fitMode?: ImageFitMode;
  onFitModeChange?: (mode: ImageFitMode) => void;
  scale?: number;
  onScaleChange?: (scale: number) => void;
  rotation?: number;
  onRotationChange?: (rotation: number) => void;
  flipped?: boolean;
  onFlippedChange?: (flipped: boolean) => void;
  loupeActive?: boolean;
  onLoupeActiveChange?: (active: boolean) => void;
  resetSignal?: number;
  showFloatingToolbar?: boolean;
  doubleClickScale?: number;
  enableHoverLoupe?: boolean;
  hudVisible?: boolean;
  onCenterTap?: () => void;
  onEdgeTap?: (dir: 'prev' | 'next') => void;
}

export function ZoomableImageStage({
  src,
  previewSrc,
  alt,
  isComic = false,
  fitMode: controlledFitMode,
  onFitModeChange,
  scale: controlledScale,
  onScaleChange,
  rotation: controlledRotation,
  onRotationChange,
  flipped: controlledFlipped,
  onFlippedChange,
  loupeActive: controlledLoupeActive,
  onLoupeActiveChange,
  resetSignal = 0,
  showFloatingToolbar = true,
  doubleClickScale = 2.5,
  enableHoverLoupe = true,
  hudVisible = true,
  onCenterTap,
  onEdgeTap,
}: ZoomableImageStageProps) {
  const stageRef = useRef<HTMLDivElement>(null);
  const singleTapTimer = useRef<number | null>(null);

  const [internalScale, setInternalScale] = useState(1);
  const [offset, setOffset] = useState({ x: 0, y: 0 });
  const [internalRotation, setInternalRotation] = useState(0);
  const [internalFlipped, setInternalFlipped] = useState(false);
  const [internalFitMode, setInternalFitMode] = useState<ImageFitMode>(
    isComic ? 'fit-width' : 'fit',
  );
  const [internalLoupeActive, setInternalLoupeActive] = useState(false);

  const scale = controlledScale ?? internalScale;
  const rotation = controlledRotation ?? internalRotation;
  const flipped = controlledFlipped ?? internalFlipped;
  const fitMode = controlledFitMode ?? internalFitMode;
  const loupeActive = controlledLoupeActive ?? internalLoupeActive;

  const updateScale = (next: number) => {
    const clamped = Math.min(8, Math.max(1, Number(next.toFixed(2))));
    if (clamped === 1) setOffset({ x: 0, y: 0 });
    if (onScaleChange) onScaleChange(clamped);
    else setInternalScale(clamped);
  };

  const updateRotation = (next: number) => {
    const norm = ((next % 360) + 360) % 360;
    if (onRotationChange) onRotationChange(norm);
    else setInternalRotation(norm);
  };

  const updateFlipped = (next: boolean) => {
    if (onFlippedChange) onFlippedChange(next);
    else setInternalFlipped(next);
  };

  const updateFitMode = (next: ImageFitMode) => {
    if (onFitModeChange) onFitModeChange(next);
    else setInternalFitMode(next);
  };

  const updateLoupeActive = (next: boolean) => {
    if (onLoupeActiveChange) onLoupeActiveChange(next);
    else setInternalLoupeActive(next);
  };

  const [dragging, setDragging] = useState(false);
  const [dragStart, setDragStart] = useState({ x: 0, y: 0 });
  const [loupePos, setLoupePos] = useState<{ x: number; y: number; rx: number; ry: number } | null>(
    null,
  );
  const [imgError, setImgError] = useState(false);

  // Instant-preview -> seamless HD upgrade (zero black screen, zero double load when URLs match!)
  const hasDistinctPreview = Boolean(previewSrc && previewSrc !== src);
  const [displaySrc, setDisplaySrc] = useState<string>(
    !hasDistinctPreview || isImageLoaded(src) ? src : previewSrc!,
  );
  const [sharpeningHd, setSharpeningHd] = useState(false);

  useEffect(() => {
    setOffset({ x: 0, y: 0 });
  }, [resetSignal]);

  useEffect(() => {
    setImgError(false);
    setOffset({ x: 0, y: 0 });
    const distinct = Boolean(previewSrc && previewSrc !== src);
    if (!distinct || isImageLoaded(src)) {
      setDisplaySrc(src);
      setSharpeningHd(false);
      return;
    }

    // Show the already-cached preview image on frame 0!
    setDisplaySrc(previewSrc!);
    setSharpeningHd(false);

    let cancelled = false;
    const badgeTimer = window.setTimeout(() => {
      if (!cancelled) setSharpeningHd(true);
    }, 280);

    preloadImageUrl(src).then((ok) => {
      window.clearTimeout(badgeTimer);
      if (cancelled) return;
      setSharpeningHd(false);
      if (ok) {
        setDisplaySrc(src);
      }
    });

    return () => {
      cancelled = true;
      window.clearTimeout(badgeTimer);
    };
  }, [src, previewSrc]);

  const resetTransform = () => {
    updateScale(1);
    setOffset({ x: 0, y: 0 });
    updateRotation(0);
    updateFlipped(false);
  };

  const handleWheel = (e: React.WheelEvent) => {
    const el = stageRef.current;
    const scrollable = isScrollableFitMode(fitMode);
    const canScrollX = el ? el.scrollWidth > el.clientWidth + 1 : false;
    const canScrollY = el ? el.scrollHeight > el.clientHeight + 1 : false;
    const action = resolveViewportWheelAction({
      deltaX: e.deltaX,
      deltaY: e.deltaY,
      deltaMode: e.deltaMode,
      ctrlKey: e.ctrlKey,
      metaKey: e.metaKey,
      shiftKey: e.shiftKey,
      scrollable,
      scrollAxis: scrollAxisForFitMode(fitMode),
      canScrollX,
      canScrollY,
      scale,
    });
    if (action.kind === 'zoom') {
      e.preventDefault();
      updateScale(scale * action.factor);
    } else if (action.kind === 'scroll' && el) {
      e.preventDefault();
      if (action.dx !== 0) el.scrollLeft += action.dx;
      if (action.dy !== 0) el.scrollTop += action.dy;
    } else if (action.kind === 'pan') {
      e.preventDefault();
      setOffset((o) => ({ x: o.x + action.dx, y: o.y + action.dy }));
    }
  };

  const handleDoubleClick = () => {
    if (singleTapTimer.current) {
      window.clearTimeout(singleTapTimer.current);
      singleTapTimer.current = null;
    }
    if (isComic) {
      updateFitMode(fitMode === 'fit-width' ? 'fit' : 'fit-width');
      resetTransform();
      return;
    }
    if (scale > 1.05) {
      resetTransform();
    } else {
      updateScale(doubleClickScale);
    }
  };

  // Single click/tap when unzoomed: left 22% = prev panel, right 22% = next panel, center = toggle HUD
  const handleStageClick = (e: React.MouseEvent<HTMLDivElement>) => {
    if (scale > 1.05 || dragging) return;
    const rect = e.currentTarget.getBoundingClientRect();
    const relX = (e.clientX - rect.left) / Math.max(1, rect.width);
    if (singleTapTimer.current) window.clearTimeout(singleTapTimer.current);
    singleTapTimer.current = window.setTimeout(() => {
      singleTapTimer.current = null;
      if (relX < 0.22 && onEdgeTap) {
        onEdgeTap('prev');
      } else if (relX > 0.78 && onEdgeTap) {
        onEdgeTap('next');
      } else if (onCenterTap) {
        onCenterTap();
      }
    }, 210);
  };

  const scrollDragRef = useRef<{ clientX: number; clientY: number; scrollLeft: number; scrollTop: number } | null>(null);

  const handlePointerDown = (e: React.PointerEvent) => {
    if (e.button !== 0) return;
    const el = stageRef.current;
    if (isScrollableFitMode(fitMode) && el && (el.scrollWidth > el.clientWidth + 1 || el.scrollHeight > el.clientHeight + 1)) {
      setDragging(true);
      scrollDragRef.current = {
        clientX: e.clientX,
        clientY: e.clientY,
        scrollLeft: el.scrollLeft,
        scrollTop: el.scrollTop,
      };
      (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
      return;
    }
    if (scale <= 1) return;
    setDragging(true);
    scrollDragRef.current = null;
    setDragStart({ x: e.clientX - offset.x, y: e.clientY - offset.y });
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
  };

  const handlePointerMove = (e: React.PointerEvent) => {
    if (dragging && scrollDragRef.current && stageRef.current) {
      stageRef.current.scrollLeft = scrollDragRef.current.scrollLeft - (e.clientX - scrollDragRef.current.clientX);
      stageRef.current.scrollTop = scrollDragRef.current.scrollTop - (e.clientY - scrollDragRef.current.clientY);
    } else if (dragging && scale > 1) {
      setOffset({ x: e.clientX - dragStart.x, y: e.clientY - dragStart.y });
    }
    if (loupeActive && stageRef.current) {
      const rect = stageRef.current.getBoundingClientRect();
      const x = e.clientX - rect.left;
      const y = e.clientY - rect.top;
      setLoupePos({
        x,
        y,
        rx: (x / rect.width) * 100,
        ry: (y / rect.height) * 100,
      });
    }
  };

  const handlePointerUp = () => {
    setDragging(false);
    scrollDragRef.current = null;
  };

  if (imgError) {
    return (
      <div className="w-full h-full flex items-center justify-center text-sm text-white/70 p-8 text-center">
        Unable to load image asset.
      </div>
    );
  }

  return (
    <div className="relative w-full h-full flex flex-col">
      <div
        ref={stageRef}
        onWheel={handleWheel}
        onClick={handleStageClick}
        onDoubleClick={handleDoubleClick}
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={handlePointerUp}
        onPointerLeave={() => {
          setDragging(false);
          setLoupePos(null);
        }}
        className={`relative flex-1 w-full flex justify-center ${
          fitMode === 'fit-width'
            ? 'overflow-y-auto items-start py-2'
            : fitMode === 'fit-height'
              ? 'overflow-x-auto overflow-y-hidden items-center'
              : fitMode === 'actual'
                ? 'overflow-auto items-center'
                : 'overflow-hidden items-center'
        } ${scale > 1 || isScrollableFitMode(fitMode) ? 'cursor-grab active:cursor-grabbing' : 'cursor-pointer'}`}
      >
        <img
          src={displaySrc}
          alt={alt}
          referrerPolicy="no-referrer"
          decoding="async"
          draggable={false}
          onLoad={() => markImageLoaded(displaySrc)}
          onError={() => {
            if (displaySrc === src && previewSrc && previewSrc !== src) {
              setDisplaySrc(previewSrc);
              return;
            }
            setImgError(true);
          }}
          style={{
            transform: `translate(${offset.x}px, ${offset.y}px) scale(${scale}) rotate(${rotation}deg) scaleX(${flipped ? -1 : 1})`,
            transition: dragging ? 'none' : 'transform 160ms cubic-bezier(0.16, 1, 0.3, 1)',
          }}
          className={
            fitMode === 'fit-width'
              ? 'w-full max-w-[920px] h-auto select-none'
              : fitMode === 'fit-height'
                ? 'h-full w-auto max-w-none select-none'
                : fitMode === 'actual'
                  ? 'max-w-none select-none'
                  : 'max-w-full max-h-full object-contain select-none'
          }
        />

        {/* Non-intrusive HD sharpening badge (hidden completely when HUD is hidden) */}
        {hudVisible && sharpeningHd && (
          <div className="pointer-events-none absolute top-3 right-3 px-2.5 py-1 rounded-full bg-black/70 backdrop-blur-md border border-white/15 text-[11px] font-mono-tabular text-white/85 flex items-center gap-1.5">
            <span className="w-2.5 h-2.5 rounded-full border border-white/40 border-t-white animate-spin" />
            <span>Loading HD</span>
          </div>
        )}

        {/* Circular Hover Magnifier Loupe */}
        {enableHoverLoupe && loupeActive && loupePos && (
          <div
            aria-hidden="true"
            className="pointer-events-none absolute w-[200px] h-[200px] rounded-full border-2 border-white/60 shadow-2xl overflow-hidden"
            style={{
              left: loupePos.x - 100,
              top: loupePos.y - 100,
              backgroundImage: `url("${displaySrc}")`,
              backgroundRepeat: 'no-repeat',
              backgroundSize: '300%',
              backgroundPosition: `${loupePos.rx}% ${loupePos.ry}%`,
            }}
          />
        )}
      </div>

      {/* Optional standalone floating toolbar (disabled inside FullscreenReel where tools are cleanly docked in the bottom bar!) */}
      {showFloatingToolbar && hudVisible && (
        <div
          onClick={(e) => e.stopPropagation()}
          className="absolute bottom-3 left-1/2 -translate-x-1/2 flex items-center gap-0.5 px-2 py-1 rounded-full bg-black/70 backdrop-blur-md border border-white/15 text-white text-xs opacity-85 hover:opacity-100 transition-opacity"
        >
          <button
            type="button"
            onClick={() => updateScale(scale - 0.5)}
            aria-label="Zoom out"
            className="p-1.5 rounded-full hover:bg-white/15"
          >
            <ZoomOut className="w-3.5 h-3.5" />
          </button>
          <span className="font-mono-tabular w-10 text-center text-[11px]">
            {Math.round(scale * 100)}%
          </span>
          <button
            type="button"
            onClick={() => updateScale(scale + 0.5)}
            aria-label="Zoom in"
            className="p-1.5 rounded-full hover:bg-white/15"
          >
            <ZoomIn className="w-3.5 h-3.5" />
          </button>
          <span className="w-px h-3.5 bg-white/15 mx-0.5" />
          <button
            type="button"
            onClick={() => {
              const next: ImageFitMode =
                fitMode === 'fit' ? 'fit-width' : fitMode === 'fit-width' ? 'actual' : 'fit';
              updateFitMode(next);
              resetTransform();
            }}
            aria-label="Cycle image fit mode"
            className="px-2 py-1 rounded-full hover:bg-white/15 font-mono-tabular text-[11px]"
          >
            {fitMode === 'fit' ? 'Fit' : fitMode === 'fit-width' ? 'Width' : '1:1'}
          </button>
          <button
            type="button"
            onClick={() => updateRotation(rotation + 90)}
            aria-label="Rotate image 90 degrees"
            className="p-1.5 rounded-full hover:bg-white/15"
          >
            <RotateCw className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            onClick={() => updateFlipped(!flipped)}
            aria-label="Flip image horizontally"
            className="p-1.5 rounded-full hover:bg-white/15"
          >
            <FlipHorizontal2 className="w-3.5 h-3.5" />
          </button>
          {enableHoverLoupe && (
            <button
              type="button"
              onClick={() => updateLoupeActive(!loupeActive)}
              aria-label="Toggle hover magnifier loupe"
              className={`p-1.5 rounded-full ${loupeActive ? 'bg-[var(--accent)]' : 'hover:bg-white/15'}`}
            >
              <Search className="w-3.5 h-3.5" />
            </button>
          )}
          {(scale !== 1 || rotation !== 0 || flipped) && (
            <button
              type="button"
              onClick={resetTransform}
              aria-label="Reset zoom and rotation"
              className="p-1.5 rounded-full hover:bg-white/15"
            >
              <Minimize2 className="w-3.5 h-3.5" />
            </button>
          )}
        </div>
      )}
    </div>
  );
}
