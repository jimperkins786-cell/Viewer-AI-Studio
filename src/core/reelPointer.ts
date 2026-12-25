import type { ReelSideButtons } from './types';

/** Within this many pixels of the right edge the mouse counts as put away. */
const PARK_EDGE_PX = 6;
/** It has to come back this far before movement reveals the controls again. */
const UNPARK_EDGE_PX = 48;

/**
 * A maximised window ends at the screen edge, so a mouse pushed "off screen" to the right never
 * leaves the page: it just stops on the last pixel. Treat that strip as off screen.
 */
export function isMouseParked(wasParked: boolean, clientX: number, viewportWidth: number): boolean {
  return clientX >= viewportWidth - (wasParked ? UNPARK_EDGE_PX : PARK_EDGE_PX);
}

export type ReelStep = 'next' | 'prev' | null;

/** MouseEvent.button is 3 for the back side button and 4 for forward. */
export function stepForSideButton(button: number, mapping: ReelSideButtons): ReelStep {
  if (mapping === 'off' || (button !== 3 && button !== 4)) return null;
  const forward = button === 4;
  return forward === (mapping === 'forward-next') ? 'next' : 'prev';
}

/** Mouse software often sends the side buttons as keyboard shortcuts instead of mouse buttons. */
export function sideButtonForKey(e: { key: string; code?: string; altKey: boolean }): 3 | 4 | null {
  if (e.key === 'BrowserBack' || e.code === 'BrowserBack' || (e.altKey && e.key === 'ArrowLeft')) return 3;
  if (e.key === 'BrowserForward' || e.code === 'BrowserForward' || (e.altKey && e.key === 'ArrowRight')) return 4;
  return null;
}

/**
 * Deduplicates a single mouse side-button press across pointerdown, mousedown, pointerup, mouseup,
 * and auxclick. If the browser swallows mousedown (for example at the right edge of a maximised
 * window), the trailing mouseup or auxclick still steps once instead of doing nothing.
 */
export function createSideButtonDeduper(windowMs = 280) {
  let lastButton: number | null = null;
  let lastAt = -Infinity;
  let lastPhase: 'down' | 'up' | null = null;

  return {
    shouldStep(button: number, phase: 'down' | 'up', nowMs = Date.now()): boolean {
      if (button !== 3 && button !== 4) return false;
      const elapsed = nowMs - lastAt;
      const samePress =
        lastButton === button &&
        elapsed >= 0 &&
        elapsed < windowMs &&
        (phase === lastPhase || (lastPhase === 'down' && phase === 'up'));
      if (samePress) {
        if (lastPhase === 'down' && phase === 'up') lastPhase = 'up';
        return false;
      }
      lastButton = button;
      lastAt = nowMs;
      lastPhase = phase;
      return true;
    },
    reset() {
      lastButton = null;
      lastAt = -Infinity;
      lastPhase = null;
    },
  };
}

let lastSideButtonAtMs = 0;

/** Marks that a mouse side button was handled in the reel, so a stray OS-level popstate won't close it. */
export function markSideButtonHandled(nowMs = Date.now()): void {
  lastSideButtonAtMs = nowMs;
}

export function wasSideButtonJustHandled(nowMs = Date.now(), windowMs = 350): boolean {
  return lastSideButtonAtMs > 0 && nowMs - lastSideButtonAtMs < windowMs;
}
