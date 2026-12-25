export interface PinchZoomState {
  scale: number;
  x: number;
  y: number;
  isPinching: boolean;
  lastPinchEndMs: number;
}

export interface Point2D {
  x: number;
  y: number;
}

export const INITIAL_PINCH_STATE: PinchZoomState = {
  scale: 1,
  x: 0,
  y: 0,
  isPinching: false,
  lastPinchEndMs: 0,
};

export function touchDistance(a: Point2D, b: Point2D): number {
  return Math.hypot(b.x - a.x, b.y - a.y);
}

export function touchMidpoint(a: Point2D, b: Point2D): Point2D {
  return { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
}

export function clampPan(
  x: number,
  y: number,
  scale: number,
  width: number,
  height: number,
): Point2D {
  if (scale <= 1.001) return { x: 0, y: 0 };
  const maxX = Math.max(0, ((scale - 1) * width) / 2);
  const maxY = Math.max(0, ((scale - 1) * height) / 2);
  return {
    x: Math.max(-maxX, Math.min(maxX, x)),
    y: Math.max(-maxY, Math.min(maxY, y)),
  };
}

export function computePinchTransform(params: {
  startScale: number;
  startX: number;
  startY: number;
  startDist: number;
  currentDist: number;
  startMid: Point2D;
  currentMid: Point2D;
  containerCenter: Point2D;
  width: number;
  height: number;
  minScale?: number;
  maxScale?: number;
}): { scale: number; x: number; y: number } {
  const minScale = params.minScale ?? 1;
  const maxScale = params.maxScale ?? 5;
  const ratio = params.startDist > 1 ? params.currentDist / params.startDist : 1;
  const nextScale = Math.max(minScale, Math.min(maxScale, params.startScale * ratio));
  if (nextScale <= 1.01) {
    return { scale: 1, x: 0, y: 0 };
  }

  const focalX = params.startMid.x - params.containerCenter.x;
  const focalY = params.startMid.y - params.containerCenter.y;
  const scaleFactor = nextScale / Math.max(0.01, params.startScale);
  const panDeltaX = params.currentMid.x - params.startMid.x;
  const panDeltaY = params.currentMid.y - params.startMid.y;

  const rawX = focalX - (focalX - params.startX) * scaleFactor + panDeltaX;
  const rawY = focalY - (focalY - params.startY) * scaleFactor + panDeltaY;
  const clamped = clampPan(rawX, rawY, nextScale, params.width, params.height);

  return {
    scale: Number(nextScale.toFixed(3)),
    x: clamped.x,
    y: clamped.y,
  };
}

export function shouldBlockSwipe(
  state: Pick<PinchZoomState, 'scale' | 'isPinching' | 'lastPinchEndMs'>,
  nowMs: number,
  cooldownMs = 280,
): boolean {
  if (state.isPinching) return true;
  if (state.scale > 1.02) return true;
  if (state.lastPinchEndMs > 0 && nowMs - state.lastPinchEndMs < cooldownMs) return true;
  return false;
}

export type SwipeEdge = 'left' | 'right' | 'up' | 'down';

/**
 * While zoomed, a drag pans. One that starts with the picture already against an edge and keeps
 * pulling past it is a swipe to the next or previous post instead.
 */
export function swipePastEdge(params: {
  startX: number;
  startY: number;
  dx: number;
  dy: number;
  scale: number;
  width: number;
  height: number;
  minTravel?: number;
}): SwipeEdge | null {
  const { startX, startY, dx, dy, scale, width, height, minTravel = 80 } = params;
  const maxX = Math.max(0, ((scale - 1) * width) / 2);
  const maxY = Math.max(0, ((scale - 1) * height) / 2);
  if (Math.abs(dx) >= minTravel && Math.abs(dx) > Math.abs(dy) * 1.5) {
    if (dx < 0 && startX <= -maxX + 1) return 'left';
    if (dx > 0 && startX >= maxX - 1) return 'right';
  }
  if (Math.abs(dy) >= minTravel && Math.abs(dy) > Math.abs(dx) * 1.5) {
    if (dy < 0 && startY <= -maxY + 1) return 'up';
    if (dy > 0 && startY >= maxY - 1) return 'down';
  }
  return null;
}

/** Vertical offset that shows the top of a newly opened picture, or centres it if it all fits. */
export function topAlignedOffset(contentHeight: number, scale: number, height: number): number {
  return Math.max(0, (contentHeight * scale - height) / 2);
}
