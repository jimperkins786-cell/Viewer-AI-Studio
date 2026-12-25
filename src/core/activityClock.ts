/**
 * Decides whether time counts as time spent. A page that is merely open (nobody at the desk, a clip
 * looping overnight, the laptop asleep) must not add up.
 */

export const IDLE_AFTER_MS = 60_000;
/** Watching needs no input, but not forever. */
export const IDLE_WHILE_PLAYING_MS = 15 * 60_000;

let lastInputAt = Date.now();

export function noteUserInput(now = Date.now()): void {
  lastInputAt = now;
}

export function lastUserInputAt(): number {
  return lastInputAt;
}

export function isPresent(input: { visible: boolean; playing: boolean; now: number; lastInputAt: number }): boolean {
  if (!input.visible) return false;
  const limit = input.playing ? IDLE_WHILE_PLAYING_MS : IDLE_AFTER_MS;
  return input.now - input.lastInputAt < limit;
}

/**
 * Seconds to add for a tick. Uses the real time since the last tick, but never more than twice the
 * interval, so waking from sleep does not count the night.
 */
export function elapsedSeconds(lastTickAt: number, now: number, intervalMs: number): number {
  return Math.max(0, Math.min(now - lastTickAt, intervalMs * 2)) / 1000;
}

/** True when a video on the page is really moving: not paused, ended, seeking or waiting for data. */
export function isVideoAdvancing(v: {
  paused: boolean;
  ended: boolean;
  seeking: boolean;
  readyState: number;
}): boolean {
  return !v.paused && !v.ended && !v.seeking && v.readyState >= 3;
}

let watchHolder: unknown = null;
let watchHeldAt = 0;

/** Two clips playing side by side are still one person watching: only the first of them counts. */
export function claimWatch(key: unknown, now = Date.now()): boolean {
  if (watchHolder !== key && now - watchHeldAt < 1500) return false;
  watchHolder = key;
  watchHeldAt = now;
  return true;
}

export function isPresentNow(playing: boolean): boolean {
  return isPresent({
    visible: typeof document === 'undefined' || document.visibilityState === 'visible',
    playing,
    now: Date.now(),
    lastInputAt,
  });
}
