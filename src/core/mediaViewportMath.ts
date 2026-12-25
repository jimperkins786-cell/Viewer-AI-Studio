import type { ImageFitMode } from '../components/ZoomableImageStage';

export type ViewportWheelAction =
  | { kind: 'zoom'; factor: number }
  | { kind: 'scroll'; dx: number; dy: number }
  | { kind: 'pan'; dx: number; dy: number }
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
}

/**
 * Resolves mouse wheel, Keychron M6 side thumb wheel, Shift+wheel, trackpad 2-finger scroll,
 * and Ctrl+wheel / trackpad 2-finger pinch without conflicts across images, videos, and galleries.
 */
export function resolveViewportWheelAction(params: ViewportWheelParams): ViewportWheelAction {
  const rawHx = normalizeWheelDelta(params.deltaX, params.deltaMode);
  const rawVy = normalizeWheelDelta(params.deltaY, params.deltaMode);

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
