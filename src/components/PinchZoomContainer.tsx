import React, { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import {
  clampPan,
  computePinchTransform,
  shouldBlockSwipe,
  swipePastEdge,
  topAlignedOffset,
  touchDistance,
  touchMidpoint,
  type Point2D,
  type SwipeEdge,
} from '../core/pinchZoom';
import {
  resolveScrollEdgeSwipe,
  resolveViewportWheelAction,
} from '../core/mediaViewportMath';

export interface PinchZoomStatus {
  scale: number;
  isPinching: boolean;
  blockSwipe: boolean;
}

/** Zoom level handed from one picture to the next. */
export interface CarriedZoom {
  scale: number;
  x: number;
}

interface PinchZoomContainerProps {
  children: React.ReactNode;
  resetKey?: string | number;
  /** Incrementing this forces a clean reset back to 1x zoom (even when carryRef is set). */
  zoomResetNonce?: number;
  /** Stepped zoom command (e.g. +0.05 / -0.05 from toolbar buttons). */
  zoomStepSignal?: { delta: number; nonce: number } | null;
  /** Keeps the zoom level when resetKey changes, instead of going back to 1x. */
  carryRef?: React.RefObject<CarriedZoom>;
  onSwipePastEdge?: (edge: SwipeEdge) => void;
  minScale?: number;
  maxScale?: number;
  scrollable?: boolean;
  /** Axis preference when scrollable: 'y' = fit-width, 'x' = fit-height, 'both' = 1:1 / free pan. */
  scrollAxis?: 'both' | 'y' | 'x';
  /** Whether fit-height ('x') should start centered horizontally (true for single image/video, false for horizontal strips). */
  centerHorizontalOnLoad?: boolean;
  doubleTapScale?: number;
  /** Cross-axis one-handed wheel zoom (side wheel zooms in fit-width, main wheel zooms in fit-height/fit). */
  oneHandedWheelZoom?: boolean;
  /** Called when horizontal side wheel / tilt steps slides in carousel mode. */
  onHorizontalWheelStep?: (dir: 'prev' | 'next') => void;
  /** Optional double-click override (e.g. hide/show UI while keeping fullscreen). */
  onDoubleClickStage?: () => void;
  /** When true, clicks in the left/right 22% edge zones fire onTap immediately (bypassing double-click delay so rapid page-flipping never triggers double-click HUD toggle). */
  hasEdgeTapZones?: boolean;
  className?: string;
  onTap?: (e: React.MouseEvent<HTMLDivElement>) => void;
  onZoomChange?: (status: PinchZoomStatus) => void;
}

const INTERACTIVE_TARGET_SELECTOR =
  'button, a:not([data-picture-link]), input, textarea, select, [data-testid="video-controls-overlay"]';
const SCROLL_OVERFLOW_EPS = 4;

export function PinchZoomContainer({
  children,
  resetKey,
  zoomResetNonce = 0,
  zoomStepSignal = null,
  carryRef,
  onSwipePastEdge,
  minScale = 1,
  maxScale = 5,
  scrollable = false,
  scrollAxis = 'both',
  centerHorizontalOnLoad = true,
  doubleTapScale = 2.4,
  oneHandedWheelZoom = false,
  onHorizontalWheelStep,
  onDoubleClickStage,
  hasEdgeTapZones = false,
  className = '',
  onTap,
  onZoomChange,
}: PinchZoomContainerProps) {
  const containerRef = useRef<HTMLDivElement>(null);
  const contentRef = useRef<HTMLDivElement>(null);
  const alignTopRef = useRef(false);
  const [scale, setScale] = useState(1);
  const [offset, setOffset] = useState<Point2D>({ x: 0, y: 0 });
  const [activeGesture, setActiveGesture] = useState(false);

  const stateRef = useRef({
    scale: 1,
    x: 0,
    y: 0,
    isPinching: false,
    lastPinchEndMs: 0,
  });

  const pinchStartRef = useRef<{
    dist: number;
    mid: Point2D;
    scale: number;
    x: number;
    y: number;
  } | null>(null);

  const panStartRef = useRef<{
    clientX: number;
    clientY: number;
    x: number;
    y: number;
    moved: boolean;
  } | null>(null);

  const touchScrollStartRef = useRef<{
    clientX: number;
    clientY: number;
    scrollLeft: number;
    scrollTop: number;
    maxScrollLeft: number;
    maxScrollTop: number;
    canScroll: boolean;
    moved: boolean;
  } | null>(null);

  const mousePanRef = useRef<{
    clientX: number;
    clientY: number;
    x: number;
    y: number;
    scrollLeft: number;
    scrollTop: number;
    mode: 'transform' | 'scroll';
    moved: boolean;
  } | null>(null);
  const [dragging, setDragging] = useState(false);

  const suppressClickUntilRef = useRef(0);
  const suppressAuxClickUntilRef = useRef(0);
  const lastTapTimeRef = useRef(0);
  const singleTapTimerRef = useRef<number | null>(null);
  const safariGestureStartScaleRef = useRef<number | null>(null);
  const middleHeldRef = useRef(false);
  const middleUsedRef = useRef(false);
  const lastWheelSlideAtRef = useRef(0);

  // Keep frequently-changing callbacks in refs so HUD visibility toggles never tear down wheel/mouse listeners
  const onHorizontalWheelStepRef = useRef(onHorizontalWheelStep);
  onHorizontalWheelStepRef.current = onHorizontalWheelStep;
  const onDoubleClickStageRef = useRef(onDoubleClickStage);
  onDoubleClickStageRef.current = onDoubleClickStage;
  const onTapRef = useRef(onTap);
  onTapRef.current = onTap;

  // Measure actual stage size into CSS vars (--stage-w / --stage-h) so fit-height and comic layouts
  // match the real stage box both when docked HUD bars are shown and when UI is hidden.
  useLayoutEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    const syncStageVars = () => {
      const w = el.clientWidth;
      const h = el.clientHeight;
      if (w > 0) el.style.setProperty('--stage-w', `${w}px`);
      if (h > 0) el.style.setProperty('--stage-h', `${h}px`);
      if (
        scrollable &&
        scrollAxis === 'x' &&
        centerHorizontalOnLoad &&
        Math.abs(stateRef.current.scale - 1) <= 0.02
      ) {
        const spare = el.scrollWidth - el.clientWidth;
        if (spare > SCROLL_OVERFLOW_EPS) el.scrollLeft = spare / 2;
      }
    };
    syncStageVars();
    if (typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(() => syncStageVars());
    ro.observe(el);
    return () => ro.disconnect();
  }, [scrollable, scrollAxis, centerHorizontalOnLoad]);

  const emitStatus = useCallback(
    (s: number, isPinching: boolean, lastPinchEndMs: number) => {
      stateRef.current = { ...stateRef.current, scale: s, isPinching, lastPinchEndMs };
      onZoomChange?.({
        scale: s,
        isPinching,
        blockSwipe: shouldBlockSwipe({ scale: s, isPinching, lastPinchEndMs }, Date.now()),
      });
    },
    [onZoomChange],
  );

  const reset = useCallback(
    (forceOne = false) => {
      const carried = !forceOne ? carryRef?.current : undefined;
      const nextScale =
        carried && Math.abs(carried.scale - 1) > 0.01
          ? Math.max(minScale, Math.min(maxScale, carried.scale))
          : 1;
      const nextX = nextScale > 1 ? carried?.x || 0 : 0;
      if (forceOne && carryRef) {
        carryRef.current = { scale: 1, x: 0 };
      }
      alignTopRef.current = nextScale > 1;
      setScale(nextScale);
      setOffset({ x: nextX, y: 0 });
      setActiveGesture(false);
      pinchStartRef.current = null;
      panStartRef.current = null;
      touchScrollStartRef.current = null;
      stateRef.current = { scale: nextScale, x: nextX, y: 0, isPinching: false, lastPinchEndMs: 0 };
      onZoomChange?.({ scale: nextScale, isPinching: false, blockSwipe: nextScale > 1.02 });
    },
    [onZoomChange, carryRef, minScale, maxScale],
  );

  useEffect(() => {
    if (zoomResetNonce === 0) return;
    reset(true);
    const el = containerRef.current;
    const content = contentRef.current;
    if (content) {
      content.style.setProperty('--strip-zoom', '1');
      if (scrollable && scrollAxis !== 'x') {
        content.style.width = '100%';
      }
    }
    if (el && scrollable) {
      el.scrollTop = 0;
      const spare = el.scrollWidth - el.clientWidth;
      el.scrollLeft = scrollAxis === 'x' && spare > 0 ? spare / 2 : 0;
    }
  }, [zoomResetNonce, reset, scrollable, scrollAxis]);

  useLayoutEffect(() => {
    reset(false);
    const el = containerRef.current;
    const content = contentRef.current;
    if (!el || !content) return;

    const showTop = () => {
      if (!alignTopRef.current) return;
      if (scrollable) {
        el.scrollTop = 0;
        const spare = el.scrollWidth - el.clientWidth;
        el.scrollLeft = Math.max(0, spare / 2 - stateRef.current.x);
        return;
      }
      const media = content.querySelector<HTMLElement>('img, video');
      if (!media || !media.offsetHeight) return;
      const fitted = Math.min(media.offsetHeight, el.clientHeight);
      const y = topAlignedOffset(fitted, stateRef.current.scale, el.clientHeight);
      stateRef.current.y = y;
      setOffset({ x: stateRef.current.x, y });
    };

    const centerHorizontal = () => {
      if (scrollable && scrollAxis === 'x' && centerHorizontalOnLoad && !alignTopRef.current) {
        const spare = el.scrollWidth - el.clientWidth;
        if (spare > 0) el.scrollLeft = spare / 2;
      }
    };

    showTop();
    if (scrollable && !alignTopRef.current) {
      el.scrollTop = 0;
      el.scrollLeft = 0;
      centerHorizontal();
    }

    const onMediaReady = () => {
      showTop();
      centerHorizontal();
    };
    content.addEventListener('load', onMediaReady, true);
    content.addEventListener('loadedmetadata', onMediaReady, true);
    return () => {
      content.removeEventListener('load', onMediaReady, true);
      content.removeEventListener('loadedmetadata', onMediaReady, true);
    };
  }, [resetKey, reset, scrollable, scrollAxis, centerHorizontalOnLoad]);

  useEffect(() => {
    return () => {
      if (singleTapTimerRef.current) window.clearTimeout(singleTapTimerRef.current);
    };
  }, []);

  const applyTransform = useCallback(
    (nextScale: number, nextX: number, nextY: number, isPinching: boolean, lastPinchEndMs?: number) => {
      alignTopRef.current = false;
      const rect = containerRef.current?.getBoundingClientRect();
      const clamped =
        rect && nextScale > 1.01
          ? clampPan(nextX, nextY, nextScale, rect.width, rect.height)
          : { x: 0, y: 0 };
      const bounded = Math.max(minScale, Math.min(maxScale, nextScale));
      const finalScale = Math.abs(bounded - 1) <= 0.01 ? 1 : Number(bounded.toFixed(3));
      const endMs = lastPinchEndMs ?? stateRef.current.lastPinchEndMs;
      stateRef.current = {
        scale: finalScale,
        x: clamped.x,
        y: clamped.y,
        isPinching,
        lastPinchEndMs: endMs,
      };
      setScale(finalScale);
      setOffset(clamped);
      if (carryRef) carryRef.current = { scale: finalScale, x: clamped.x };
      emitStatus(finalScale, isPinching, endMs);
    },
    [minScale, maxScale, emitStatus, carryRef],
  );

  /**
   * Scrollable modes (fit-width, fit-height, comic strips, 1:1 actual) zoom by scaling content
   * dimensions + `--strip-zoom` CSS var and keeping the focal point anchored in scroll coordinates,
   * so both mouse wheels, left-click drag, trackpad 2-finger scroll, and mobile touch reach every pixel.
   */
  const applyScrollZoom = useCallback(
    (nextScale: number, focal: Point2D, isPinching: boolean, lastPinchEndMs?: number) => {
      const el = containerRef.current;
      const content = contentRef.current;
      if (!el || !content) return;
      alignTopRef.current = false;
      const bounded = Math.max(minScale, Math.min(maxScale, nextScale));
      const finalScale = Math.abs(bounded - 1) <= 0.01 ? 1 : Number(bounded.toFixed(3));
      const rect = el.getBoundingClientRect();
      const fx = focal.x - rect.left;
      const fy = focal.y - rect.top;
      const prevW = Math.max(1, el.scrollWidth);
      const prevH = Math.max(1, el.scrollHeight);
      const ratioX = (el.scrollLeft + fx) / prevW;
      const ratioY = (el.scrollTop + fy) / prevH;

      content.style.setProperty('--strip-zoom', String(finalScale));
      if (scrollAxis !== 'x') {
        content.style.width = `${finalScale * 100}%`;
      } else {
        content.style.width = '';
      }

      // Measure updated scroll dimensions synchronously (browser reflows scrollWidth/scrollHeight)
      const nextW = Math.max(1, el.scrollWidth);
      const nextH = Math.max(1, el.scrollHeight);
      el.scrollLeft = Math.max(0, ratioX * nextW - fx);
      el.scrollTop = Math.max(0, ratioY * nextH - fy);

      const endMs = lastPinchEndMs ?? stateRef.current.lastPinchEndMs;
      stateRef.current = { scale: finalScale, x: 0, y: 0, isPinching, lastPinchEndMs: endMs };
      setScale(finalScale);
      setOffset({ x: 0, y: 0 });
      if (carryRef) {
        const spare = el.scrollWidth - el.clientWidth;
        carryRef.current = { scale: finalScale, x: spare / 2 - el.scrollLeft };
      }
      emitStatus(finalScale, isPinching, endMs);
    },
    [minScale, maxScale, emitStatus, carryRef, scrollAxis],
  );

  // Respond to toolbar +/- 5% zoom buttons
  useEffect(() => {
    if (!zoomStepSignal || zoomStepSignal.nonce === 0) return;
    const el = containerRef.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    const nextScale = Math.round((stateRef.current.scale + zoomStepSignal.delta) * 100) / 100;
    if (scrollable) {
      applyScrollZoom(nextScale, { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 }, false);
    } else {
      const clampedNext = Math.max(minScale, Math.min(maxScale, nextScale));
      if (clampedNext <= 1.01 && minScale >= 1) {
        applyTransform(1, 0, 0, false);
      } else {
        const ratio = clampedNext / Math.max(0.01, stateRef.current.scale);
        applyTransform(clampedNext, stateRef.current.x * ratio, stateRef.current.y * ratio, false);
      }
    }
  }, [zoomStepSignal?.nonce, zoomStepSignal?.delta, scrollable, minScale, maxScale, applyScrollZoom, applyTransform]);

  const handleTouchStart = (e: React.TouchEvent<HTMLDivElement>) => {
    const target = e.target as HTMLElement | null;
    if (target?.closest('[data-testid="video-controls-overlay"]')) return;

    if (e.touches.length >= 2) {
      e.stopPropagation();
      const p1 = { x: e.touches[0].clientX, y: e.touches[0].clientY };
      const p2 = { x: e.touches[1].clientX, y: e.touches[1].clientY };
      pinchStartRef.current = {
        dist: touchDistance(p1, p2),
        mid: touchMidpoint(p1, p2),
        scale: stateRef.current.scale,
        x: stateRef.current.x,
        y: stateRef.current.y,
      };
      panStartRef.current = null;
      touchScrollStartRef.current = null;
      setActiveGesture(true);
      emitStatus(stateRef.current.scale, true, stateRef.current.lastPinchEndMs);
      return;
    }

    if (scrollable && e.touches.length === 1) {
      const el = containerRef.current;
      if (el) {
        const maxScrollLeft = Math.max(0, el.scrollWidth - el.clientWidth);
        const maxScrollTop = Math.max(0, el.scrollHeight - el.clientHeight);
        const canScroll = maxScrollLeft > 1 || maxScrollTop > 1;
        touchScrollStartRef.current = {
          clientX: e.touches[0].clientX,
          clientY: e.touches[0].clientY,
          scrollLeft: el.scrollLeft,
          scrollTop: el.scrollTop,
          maxScrollLeft,
          maxScrollTop,
          canScroll,
          moved: false,
        };
        // Keep FullscreenReel's swipe-to-next-post from hijacking mobile pan inside fitted media!
        if (canScroll) {
          e.stopPropagation();
        }
      }
      return;
    }

    if (!scrollable && e.touches.length === 1 && stateRef.current.scale > 1.02) {
      e.stopPropagation();
      panStartRef.current = {
        clientX: e.touches[0].clientX,
        clientY: e.touches[0].clientY,
        x: stateRef.current.x,
        y: stateRef.current.y,
        moved: false,
      };
      setActiveGesture(true);
    }
  };

  const handleTouchMove = (e: React.TouchEvent<HTMLDivElement>) => {
    if (e.touches.length >= 2 && pinchStartRef.current) {
      e.stopPropagation();
      const rect = containerRef.current?.getBoundingClientRect();
      if (!rect) return;
      const p1 = { x: e.touches[0].clientX, y: e.touches[0].clientY };
      const p2 = { x: e.touches[1].clientX, y: e.touches[1].clientY };
      if (scrollable) {
        const ratio = touchDistance(p1, p2) / Math.max(1, pinchStartRef.current.dist);
        applyScrollZoom(
          Math.max(1, pinchStartRef.current.scale * ratio),
          touchMidpoint(p1, p2),
          true,
        );
        return;
      }
      const res = computePinchTransform({
        startScale: pinchStartRef.current.scale,
        startX: pinchStartRef.current.x,
        startY: pinchStartRef.current.y,
        startDist: pinchStartRef.current.dist,
        currentDist: touchDistance(p1, p2),
        startMid: pinchStartRef.current.mid,
        currentMid: touchMidpoint(p1, p2),
        containerCenter: { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 },
        width: rect.width,
        height: rect.height,
        minScale: 1,
        maxScale,
      });
      applyTransform(res.scale, res.x, res.y, true);
      return;
    }

    if (scrollable && e.touches.length === 1 && touchScrollStartRef.current) {
      const dx = e.touches[0].clientX - touchScrollStartRef.current.clientX;
      const dy = e.touches[0].clientY - touchScrollStartRef.current.clientY;
      if (Math.hypot(dx, dy) > 6) touchScrollStartRef.current.moved = true;
      if (touchScrollStartRef.current.canScroll) {
        e.stopPropagation();
      }
      return;
    }

    if (e.touches.length === 1 && panStartRef.current && stateRef.current.scale > 1.02) {
      e.stopPropagation();
      const dx = e.touches[0].clientX - panStartRef.current.clientX;
      const dy = e.touches[0].clientY - panStartRef.current.clientY;
      if (Math.hypot(dx, dy) > 4) panStartRef.current.moved = true;
      applyTransform(
        stateRef.current.scale,
        panStartRef.current.x + dx,
        panStartRef.current.y + dy,
        false,
      );
    }
  };

  const handleTouchEnd = (e: React.TouchEvent<HTMLDivElement>) => {
    const now = Date.now();
    if (pinchStartRef.current && e.touches.length < 2) {
      e.stopPropagation();
      pinchStartRef.current = null;
      suppressClickUntilRef.current = now + 320;
      const snapScale = stateRef.current.scale < 1.06 ? 1 : stateRef.current.scale;
      if (scrollable) {
        const t = e.changedTouches[0];
        applyScrollZoom(snapScale, { x: t.clientX, y: t.clientY }, false, now);
        setActiveGesture(false);
        return;
      }
      applyTransform(
        snapScale,
        snapScale === 1 ? 0 : stateRef.current.x,
        snapScale === 1 ? 0 : stateRef.current.y,
        false,
        now,
      );
      if (e.touches.length === 1 && snapScale > 1.02) {
        panStartRef.current = {
          clientX: e.touches[0].clientX,
          clientY: e.touches[0].clientY,
          x: stateRef.current.x,
          y: stateRef.current.y,
          moved: true,
        };
      } else {
        setActiveGesture(false);
      }
      return;
    }

    if (scrollable && touchScrollStartRef.current && e.touches.length === 0) {
      const start = touchScrollStartRef.current;
      touchScrollStartRef.current = null;
      if (start.canScroll) {
        e.stopPropagation();
        if (start.moved) {
          suppressClickUntilRef.current = now + 220;
        }
        const touch = e.changedTouches[0];
        if (touch && onSwipePastEdge) {
          const edge = resolveScrollEdgeSwipe({
            startScrollLeft: start.scrollLeft,
            startScrollTop: start.scrollTop,
            maxScrollLeft: start.maxScrollLeft,
            maxScrollTop: start.maxScrollTop,
            dx: touch.clientX - start.clientX,
            dy: touch.clientY - start.clientY,
          });
          if (edge) {
            onSwipePastEdge(edge);
          }
        }
      }
      return;
    }

    if (panStartRef.current) {
      e.stopPropagation();
      const start = panStartRef.current;
      if (start.moved) {
        suppressClickUntilRef.current = now + 260;
      }
      panStartRef.current = null;
      setActiveGesture(false);
      const touch = e.changedTouches[0];
      const rect = containerRef.current?.getBoundingClientRect();
      const edge =
        onSwipePastEdge && touch && rect && e.touches.length === 0
          ? swipePastEdge({
              startX: start.x,
              startY: start.y,
              dx: touch.clientX - start.clientX,
              dy: touch.clientY - start.clientY,
              scale: stateRef.current.scale,
              width: rect.width,
              height: rect.height,
            })
          : null;
      if (edge) {
        onSwipePastEdge?.(edge);
        return;
      }
      emitStatus(stateRef.current.scale, false, stateRef.current.lastPinchEndMs);
    }
  };

  // Attach native non-passive wheel + Safari gesture + touchmove listeners for conflict-free
  // Ctrl+wheel / trackpad 2-finger pinch zoom & middle/Keychron M6 side thumb wheel scrolling.
  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;

    const onWheelNative = (e: WheelEvent) => {
      const target = e.target as HTMLElement | null;
      if (target?.closest('[data-testid="video-controls-overlay"]')) return;

      const canScrollX = el.scrollWidth > el.clientWidth + SCROLL_OVERFLOW_EPS;
      const canScrollY = el.scrollHeight > el.clientHeight + SCROLL_OVERFLOW_EPS;

      const action = resolveViewportWheelAction({
        deltaX: e.deltaX,
        deltaY: e.deltaY,
        deltaMode: e.deltaMode,
        ctrlKey: e.ctrlKey,
        metaKey: e.metaKey,
        shiftKey: e.shiftKey,
        scrollable,
        scrollAxis,
        canScrollX,
        canScrollY,
        scale: stateRef.current.scale,
        middleHeld: middleHeldRef.current,
        oneHandedWheelZoom,
        canSlideHorizontally: Boolean(onHorizontalWheelStepRef.current),
      });

      if (action.kind === 'zoom') {
        e.preventDefault();
        e.stopPropagation();
        if (middleHeldRef.current) middleUsedRef.current = true;
        const rawNext =
          typeof action.stepDelta === 'number'
            ? Math.round((stateRef.current.scale + action.stepDelta) * 100) / 100
            : stateRef.current.scale * action.factor;
        const nextScale = Math.max(minScale, Math.min(maxScale, rawNext));
        if (scrollable) {
          applyScrollZoom(nextScale, { x: e.clientX, y: e.clientY }, false);
          return;
        }
        const rect = el.getBoundingClientRect();
        const prevScale = stateRef.current.scale;
        if (nextScale <= 1.01 && minScale >= 1) {
          applyTransform(1, 0, 0, false);
          return;
        }
        const focalX = e.clientX - (rect.left + rect.width / 2);
        const focalY = e.clientY - (rect.top + rect.height / 2);
        const ratio = nextScale / Math.max(0.01, prevScale);
        applyTransform(
          nextScale,
          focalX - (focalX - stateRef.current.x) * ratio,
          focalY - (focalY - stateRef.current.y) * ratio,
          false,
        );
        return;
      }

      if (action.kind === 'slide' && onHorizontalWheelStepRef.current) {
        e.preventDefault();
        e.stopPropagation();
        const now = Date.now();
        if (now - lastWheelSlideAtRef.current >= 220) {
          lastWheelSlideAtRef.current = now;
          onHorizontalWheelStepRef.current(action.dir);
        }
        return;
      }

      if (action.kind === 'scroll') {
        e.preventDefault();
        e.stopPropagation();
        if (action.dx !== 0) el.scrollLeft += action.dx;
        if (action.dy !== 0) el.scrollTop += action.dy;
        return;
      }

      if (action.kind === 'pan') {
        e.preventDefault();
        e.stopPropagation();
        applyTransform(
          stateRef.current.scale,
          stateRef.current.x + action.dx,
          stateRef.current.y + action.dy,
          false,
        );
      }
    };

    const onTouchMoveNative = (e: TouchEvent) => {
      // Prevent browser whole-page zoom while 2-finger pinching media on mobile/touchscreen
      if (e.touches.length >= 2) {
        e.preventDefault();
      }
    };

    // Safari trackpad pinch emits non-standard GestureEvent (gesturestart / gesturechange / gestureend)
    type SafariGestureEvent = Event & { scale?: number; clientX?: number; clientY?: number };
    const onGestureStart = (e: SafariGestureEvent) => {
      e.preventDefault();
      safariGestureStartScaleRef.current = stateRef.current.scale;
    };
    const onGestureChange = (e: SafariGestureEvent) => {
      e.preventDefault();
      if (safariGestureStartScaleRef.current === null || !e.scale) return;
      const nextScale = Math.max(1, Math.min(maxScale, safariGestureStartScaleRef.current * e.scale));
      const rect = el.getBoundingClientRect();
      const cx = e.clientX ?? rect.left + rect.width / 2;
      const cy = e.clientY ?? rect.top + rect.height / 2;
      if (scrollable) {
        applyScrollZoom(nextScale, { x: cx, y: cy }, true);
      } else if (nextScale <= 1.01) {
        applyTransform(1, 0, 0, true);
      } else {
        applyTransform(nextScale, stateRef.current.x, stateRef.current.y, true);
      }
    };
    const onGestureEnd = () => {
      safariGestureStartScaleRef.current = null;
      emitStatus(stateRef.current.scale, false, Date.now());
    };

    el.addEventListener('wheel', onWheelNative, { passive: false });
    el.addEventListener('touchmove', onTouchMoveNative, { passive: false });
    el.addEventListener('gesturestart', onGestureStart as EventListener, { passive: false });
    el.addEventListener('gesturechange', onGestureChange as EventListener, { passive: false });
    el.addEventListener('gestureend', onGestureEnd as EventListener);
    return () => {
      el.removeEventListener('wheel', onWheelNative);
      el.removeEventListener('touchmove', onTouchMoveNative);
      el.removeEventListener('gesturestart', onGestureStart as EventListener);
      el.removeEventListener('gesturechange', onGestureChange as EventListener);
      el.removeEventListener('gestureend', onGestureEnd as EventListener);
    };
  }, [minScale, maxScale, scrollable, scrollAxis, oneHandedWheelZoom, applyScrollZoom, applyTransform, emitStatus]);

  // Window-level mousemove/mouseup tracking so left-click drag pans smoothly past container edges
  useEffect(() => {
    const onWinMove = (e: MouseEvent) => {
      const drag = mousePanRef.current;
      if (!drag) return;
      const dx = e.clientX - drag.clientX;
      const dy = e.clientY - drag.clientY;
      if (Math.hypot(dx, dy) > 6) drag.moved = true;
      if (drag.mode === 'scroll') {
        const el = containerRef.current;
        if (el) {
          el.scrollLeft = drag.scrollLeft - dx;
          el.scrollTop = drag.scrollTop - dy;
        }
      } else {
        applyTransform(stateRef.current.scale, drag.x + dx, drag.y + dy, false);
      }
    };
    const onWinUp = (e: MouseEvent) => {
      if (e.button === 1 && middleHeldRef.current) {
        const wasUsed = middleUsedRef.current;
        middleHeldRef.current = false;
        middleUsedRef.current = false;
        if (wasUsed) {
          // Suppress browser auxclick (new-tab open) when middle-button was held to wheel-zoom
          suppressAuxClickUntilRef.current = Date.now() + 350;
          e.preventDefault();
        }
      }
      const drag = mousePanRef.current;
      if (!drag) return;
      if (drag.moved) {
        suppressClickUntilRef.current = Date.now() + 260;
      }
      mousePanRef.current = null;
      setActiveGesture(false);
      setDragging(false);
    };
    const onWinAuxClick = (e: MouseEvent) => {
      if (e.button === 1 && (middleUsedRef.current || Date.now() < suppressAuxClickUntilRef.current)) {
        e.preventDefault();
        e.stopPropagation();
      }
    };
    window.addEventListener('mousemove', onWinMove);
    window.addEventListener('mouseup', onWinUp);
    window.addEventListener('auxclick', onWinAuxClick, true);
    return () => {
      window.removeEventListener('mousemove', onWinMove);
      window.removeEventListener('mouseup', onWinUp);
      window.removeEventListener('auxclick', onWinAuxClick, true);
    };
  }, [applyTransform]);

  const handleMouseDown = (e: React.MouseEvent<HTMLDivElement>) => {
    const target = e.target as HTMLElement | null;
    if (target?.closest(INTERACTIVE_TARGET_SELECTOR)) {
      return;
    }
    // Middle mouse button: suppress Chrome autoscroll; hold+wheel zooms 5% (short middle-click does not toggle UI)
    if (e.button === 1) {
      e.preventDefault();
      middleHeldRef.current = true;
      middleUsedRef.current = false;
      return;
    }
    if (e.button !== 0) return;
    const el = containerRef.current;
    if (scrollable && el) {
      const canPan =
        el.scrollWidth > el.clientWidth + SCROLL_OVERFLOW_EPS ||
        el.scrollHeight > el.clientHeight + SCROLL_OVERFLOW_EPS;
      if (!canPan) return;
      e.preventDefault();
      mousePanRef.current = {
        clientX: e.clientX,
        clientY: e.clientY,
        x: 0,
        y: 0,
        scrollLeft: el.scrollLeft,
        scrollTop: el.scrollTop,
        mode: 'scroll',
        moved: false,
      };
      setActiveGesture(true);
      setDragging(true);
      return;
    }
    if (stateRef.current.scale <= 1.02) return;
    e.preventDefault();
    mousePanRef.current = {
      clientX: e.clientX,
      clientY: e.clientY,
      x: stateRef.current.x,
      y: stateRef.current.y,
      scrollLeft: 0,
      scrollTop: 0,
      mode: 'transform',
      moved: false,
    };
    setActiveGesture(true);
    setDragging(true);
  };

  // Capture-phase click suppression guarantees a drag-pan or pinch NEVER triggers play/pause or HUD toggle on child elements!
  const handleClickCapture = (e: React.MouseEvent<HTMLDivElement>) => {
    if (Date.now() < suppressClickUntilRef.current) {
      e.preventDefault();
      e.stopPropagation();
    }
  };

  const handleClick = (e: React.MouseEvent<HTMLDivElement>) => {
    if (Date.now() < suppressClickUntilRef.current) {
      e.stopPropagation();
      return;
    }
    const target = e.target as HTMLElement | null;
    if (target?.closest(INTERACTIVE_TARGET_SELECTOR)) {
      return;
    }

    const now = Date.now();
    const doubleClickStage = onDoubleClickStageRef.current;
    const tapHandler = onTapRef.current;

    // Edge tap zones (e.g. left/right 22% of a multi-page comic, including when cursor is parked at the far right edge):
    // fire immediately with zero double-click wait so rapid clicking flips pages smoothly without popping overlays up.
    if (hasEdgeTapZones && tapHandler) {
      const rect = containerRef.current?.getBoundingClientRect();
      if (rect && rect.width > 0) {
        const relX = (e.clientX - rect.left) / rect.width;
        if (relX < 0.22 || relX > 0.78) {
          lastTapTimeRef.current = 0;
          if (singleTapTimerRef.current) {
            window.clearTimeout(singleTapTimerRef.current);
            singleTapTimerRef.current = null;
          }
          tapHandler(e);
          return;
        }
      }
    }

    if ((doubleClickStage || doubleTapScale > 1) && now - lastTapTimeRef.current < 260) {
      lastTapTimeRef.current = 0;
      if (singleTapTimerRef.current) {
        window.clearTimeout(singleTapTimerRef.current);
        singleTapTimerRef.current = null;
      }
      if (doubleClickStage) {
        doubleClickStage();
        return;
      }
      if (scrollable) {
        const next = stateRef.current.scale > 1.05 ? 1 : doubleTapScale;
        applyScrollZoom(next, { x: e.clientX, y: e.clientY }, false);
      } else if (stateRef.current.scale > 1.05) {
        applyTransform(1, 0, 0, false);
      } else {
        const rect = containerRef.current?.getBoundingClientRect();
        if (rect) {
          const focalX = e.clientX - (rect.left + rect.width / 2);
          const focalY = e.clientY - (rect.top + rect.height / 2);
          applyTransform(
            doubleTapScale,
            -focalX * (doubleTapScale - 1),
            -focalY * (doubleTapScale - 1),
            false,
          );
        } else {
          applyTransform(doubleTapScale, 0, 0, false);
        }
      }
      return;
    }

    lastTapTimeRef.current = now;
    if (tapHandler) {
      if (!doubleClickStage && doubleTapScale <= 1) {
        tapHandler(e);
        return;
      }
      const capturedCurrentTarget = e.currentTarget || containerRef.current;
      const capturedClientX = e.clientX;
      const capturedClientY = e.clientY;
      const safeEvent = {
        ...e,
        clientX: capturedClientX,
        clientY: capturedClientY,
        currentTarget: capturedCurrentTarget,
      } as React.MouseEvent<HTMLDivElement>;
      if (singleTapTimerRef.current) window.clearTimeout(singleTapTimerRef.current);
      singleTapTimerRef.current = window.setTimeout(() => {
        singleTapTimerRef.current = null;
        onTapRef.current?.(safeEvent);
      }, 220);
    }
  };

  const zoomed = scale > 1.02;
  const canDragCursor = zoomed || scrollable;
  const scrollOverflowClass = !scrollable
    ? 'overflow-hidden'
    : zoomed || scrollAxis === 'both'
      ? 'overflow-auto'
      : scrollAxis === 'x'
        ? 'overflow-x-auto overflow-y-hidden'
        : 'overflow-y-auto overflow-x-hidden';
  // Never set 'pinch-zoom' on touchAction — we handle 2-finger pinch in JS so Android/iOS WebView doesn't fight us
  const touchActionValue = !scrollable
    ? 'none'
    : zoomed || scrollAxis === 'both'
      ? 'pan-x pan-y'
      : scrollAxis === 'x'
        ? 'pan-x'
        : 'pan-y';

  return (
    <div
      ref={containerRef}
      data-testid="pinch-zoom-container"
      data-zoom-scale={scale.toFixed(2)}
      data-scrollable={scrollable ? 'true' : 'false'}
      data-scroll-axis={scrollAxis}
      onTouchStart={handleTouchStart}
      onTouchMove={handleTouchMove}
      onTouchEnd={handleTouchEnd}
      onTouchCancel={handleTouchEnd}
      onMouseDown={handleMouseDown}
      onClickCapture={handleClickCapture}
      onClick={handleClick}
      className={`relative w-full h-full ${scrollOverflowClass} ${
        dragging ? 'cursor-grabbing' : canDragCursor ? 'cursor-grab' : ''
      } ${className}`}
      style={{
        touchAction: touchActionValue,
      }}
    >
      <div
        ref={contentRef}
        className={
          scrollable
            ? scrollAxis === 'x'
              ? 'min-w-full min-h-full flex items-center w-max'
              : 'w-full min-h-full mx-auto flex flex-col'
            : 'w-full h-full flex items-center justify-center'
        }
        style={
          scrollable
            ? ({
                ...(scrollAxis !== 'x' ? { width: `${scale * 100}%`, marginInline: 'auto' } : {}),
                '--strip-zoom': scale,
              } as React.CSSProperties)
            : {
                transform:
                  scale > 1.001 || offset.x !== 0 || offset.y !== 0
                    ? `translate3d(${offset.x}px, ${offset.y}px, 0) scale(${scale})`
                    : undefined,
                transformOrigin: 'center center',
                transition: activeGesture ? 'none' : 'transform 160ms cubic-bezier(0.16, 1, 0.3, 1)',
                willChange: zoomed || activeGesture ? 'transform' : undefined,
              }
        }
      >
        {children}
      </div>
    </div>
  );
}
