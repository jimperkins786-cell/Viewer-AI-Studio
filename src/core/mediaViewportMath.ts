import type { ImageFitMode } from '../components/ZoomableImageStage';

export type ViewportWheelAction =
  | { kind: 'zoom'; factor: number; stepDelta?: number }
  | { kind: 'scroll'; dx: number; dy: number }
  | { kind: 'pan'; dx: number; dy: number }
  | { kind: 'slide'; dir: 'prev' | 'next' }
  | { kind: 'passthrough' };

export function normalizeWheelDelta(delta: number, deltaMode: number): number {
  if (!Number.isFinite(delta) || delta === 0) return 0;
  if (deltaMode === 1) return delta * 16;
  if (deltaMode === 2) return delta * 400;
  return delta;
}

export interface ViewportWheelParams {
  deltaX: number;
  deltaY: number;
  deltaMode: number;
  ctrlKey: boolean;
  metaKey: boolean;
  shiftKey: boolean;
  scrollable: boolean;
  scrollAxis: 'both' | 'x' | 'y';
  canScrollX: boolean;
  canScrollY: boolean;
  scale: number;
  /** True while holding middle mouse button: any wheel notch zooms by 5% without Chrome conflict. */
  middleHeld?: boolean;
  /** Cross-axis one-handed wheel zoom: side wheel zooms in fit-width, main wheel zooms in fit-height/fit. */
  oneHandedWheelZoom?: boolean;
  /** True when horizontal thumb wheel / wheel tilt can step gallery slides (carousel mode at 1x). */
  canSlideHorizontally?: boolean;
}

function stepZoomAction(delta: number): ViewportWheelAction {
  if (delta === 0) return { kind: 'passthrough' };
  const dir = delta < 0 ? 1 : -1;
  return { kind: 'zoom', factor: dir > 0 ? 1.05 : 1 / 1.05, stepDelta: dir * 0.05 };
}

/**
 * Resolves mouse wheel, Keychron M6 side thumb wheel, middle-hold+wheel, Shift+wheel,
 * trackpad 2-finger scroll, and Ctrl+wheel / trackpad 2-finger pinch without conflicts.
 */
export function resolveViewportWheelAction(params: ViewportWheelParams): ViewportWheelAction {
  const rawHx = normalizeWheelDelta(params.deltaX, params.deltaMode);
  const rawVy = normalizeWheelDelta(params.deltaY, params.deltaMode);

  // Middle-button hold + any scroll wheel: universal 5% step zoom in every mode
  if (params.middleHeld) {
    const primary = Math.abs(rawVy) >= Math.abs(rawHx) ? rawVy : rawHx;
    return stepZoomAction(primary);
  }

  // Ctrl+wheel (or Cmd+wheel / browser trackpad pinch which sets ctrlKey=true) zooms cleanly.
  // Supports both vertical middle wheel and horizontal thumb wheel (fallback when deltaY === 0).
  if (params.ctrlKey || params.metaKey) {
    const primary = Math.abs(rawVy) >= Math.abs(rawHx) ? rawVy : rawHx;
    if (primary === 0) return { kind: 'passthrough' };
    const clamped = Math.max(-180, Math.min(180, primary));
    const factor = Math.exp(-clamped * 0.0085);
    return { kind: 'zoom', factor };
  }

  // Shift + vertical wheel acts as horizontal scroll/pan everywhere (standard desktop convention)
  const hx = rawHx !== 0 ? rawHx : params.shiftKey ? rawVy : 0;
  const vy = params.shiftKey && rawHx === 0 ? 0 : rawVy;

  // One-handed cross-axis wheel zoom (Keychron M6 side wheel + main wheel).
  // Behavior is strictly determined by the active fit mode so hiding/showing HUD or zooming
  // never unexpectedly flips what each wheel does.
  if (params.oneHandedWheelZoom) {
    if (params.scrollable && params.scrollAxis === 'y') {
      // Fit-width / vertical strip:
      // - Shift + main wheel pans horizontally if overflowing
      // - Side thumb wheel (rawHx) ALWAYS zooms 5%
      // - Main wheel (rawVy) ALWAYS scrolls vertically
      if (params.shiftKey && rawHx === 0 && rawVy !== 0 && params.canScrollX) {
        return { kind: 'scroll', dx: rawVy, dy: 0 };
      }
      if (rawHx !== 0 && Math.abs(rawHx) >= Math.abs(rawVy)) {
        return stepZoomAction(rawHx);
      }
      if (rawVy !== 0 && params.canScrollY) {
        return { kind: 'scroll', dx: 0, dy: rawVy };
      }
      return { kind: 'passthrough' };
    }
    if (params.scrollable && params.scrollAxis === 'x') {
      // Fit-height / horizontal strip:
      // - Side thumb wheel (or Shift + wheel) pans horizontally (or steps slides if no X overflow at 1x)
      // - Main wheel (vy) ALWAYS zooms 5%
      if (hx !== 0 && Math.abs(hx) > Math.abs(vy)) {
        if (params.canScrollX) return { kind: 'scroll', dx: hx, dy: 0 };
        if (params.scale <= 1.02 && params.canSlideHorizontally) {
          return { kind: 'slide', dir: hx > 0 ? 'next' : 'prev' };
        }
        return { kind: 'passthrough' };
      }
      if (vy !== 0) {
        return stepZoomAction(vy);
      }
      return { kind: 'passthrough' };
    }
    if (!params.scrollable) {
      // Fit-screen mode: side wheel switches carousel slides (when at 1x) or pans; main wheel zooms 5%
      if (hx !== 0 && Math.abs(hx) > Math.abs(vy)) {
        if (params.scale <= 1.02 && params.canSlideHorizontally) {
          return { kind: 'slide', dir: hx > 0 ? 'next' : 'prev' };
        }
        if (params.scale > 1.02) return { kind: 'pan', dx: -hx, dy: 0 };
      }
      if (vy !== 0) return stepZoomAction(vy);
      return { kind: 'passthrough' };
    }
  }

  if (params.scrollable) {
    if (!params.canScrollX && !params.canScrollY) {
      return { kind: 'passthrough' };
    }

    // Fit-height (horizontal overflow only): BOTH side thumb wheel (deltaX) AND middle wheel (deltaY)
    // scroll side to side so neither wheel feels dead!
    if (params.canScrollX && !params.canScrollY) {
      const dx = Math.abs(hx) >= Math.abs(vy) ? hx : vy;
      return dx !== 0 ? { kind: 'scroll', dx, dy: 0 } : { kind: 'passthrough' };
    }

    // Fit-width (vertical overflow only): BOTH middle wheel (deltaY) AND side thumb wheel (deltaX)
    // scroll up and down cleanly!
    if (params.canScrollY && !params.canScrollX) {
      const dy = Math.abs(vy) >= Math.abs(hx) ? vy : hx;
      return dy !== 0 ? { kind: 'scroll', dx: 0, dy } : { kind: 'passthrough' };
    }

    // Both axes overflow (e.g. zoomed inside fit-width/fit-height, or 1:1 actual size):
    // middle wheel scrolls vertically, side thumb wheel / Shift+wheel / trackpad X scrolls horizontally.
    if (hx !== 0 || vy !== 0) {
      return { kind: 'scroll', dx: hx, dy: vy };
    }
    return { kind: 'passthrough' };
  }

  // Non-scrollable carousel mode at 1x: side thumb wheel / middle-wheel tilt steps slides left & right
  if (params.scale <= 1.02 && params.canSlideHorizontally && hx !== 0 && Math.abs(hx) > Math.abs(vy)) {
    return { kind: 'slide', dir: hx > 0 ? 'next' : 'prev' };
  }

  // Non-scrollable fit mode when zoomed in: wheel & side thumb wheel pan cleanly in both directions.
  if (params.scale > 1.02 && (hx !== 0 || vy !== 0)) {
    return { kind: 'pan', dx: -hx, dy: -vy };
  }

  return { kind: 'passthrough' };
}

export interface ScrollEdgeSwipeParams {
  startScrollLeft: number;
  startScrollTop: number;
  maxScrollLeft: number;
  maxScrollTop: number;
  dx: number;
  dy: number;
  minTravel?: number;
}

/**
 * Inside a scrollable fitted view (fit-width / fit-height / strip / zoomed), determines whether
 * a 1-finger touch drag started already pinned against a scroll boundary and pulled past it,
 * so mobile scrolling never accidentally skips slides or closes the reel.
 */
export function resolveScrollEdgeSwipe(
  params: ScrollEdgeSwipeParams,
): 'left' | 'right' | 'up' | 'down' | null {
  const {
    startScrollLeft,
    startScrollTop,
    maxScrollLeft,
    maxScrollTop,
    dx,
    dy,
    minTravel = 76,
  } = params;
  const edgeTol = 3;

  if (Math.abs(dx) >= minTravel && Math.abs(dx) > Math.abs(dy) * 1.45) {
    if (dx < 0 && startScrollLeft >= maxScrollLeft - edgeTol) return 'left';
    if (dx > 0 && startScrollLeft <= edgeTol) return 'right';
  }
  if (Math.abs(dy) >= minTravel && Math.abs(dy) > Math.abs(dx) * 1.45) {
    if (dy < 0 && startScrollTop >= maxScrollTop - edgeTol) return 'up';
    if (dy > 0 && startScrollTop <= edgeTol) return 'down';
  }
  return null;
}

export function isScrollableFitMode(fitMode: ImageFitMode): boolean {
  return fitMode === 'fit-width' || fitMode === 'fit-height' || fitMode === 'actual';
}

export function scrollAxisForFitMode(fitMode: ImageFitMode): 'both' | 'x' | 'y' {
  if (fitMode === 'fit-height') return 'x';
  if (fitMode === 'fit-width') return 'y';
  return 'both';
}
