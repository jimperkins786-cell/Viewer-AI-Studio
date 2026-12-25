/**
 * Pure UI scale & device ergonomics utilities (shared by desktop & mobile).
 */

export const MIN_UI_SCALE = 0.85;
export const MAX_UI_SCALE = 1.2;
export const UI_SCALE_STEP = 0.05;
export const DEFAULT_UI_SCALE = 1.0;

export const UI_SCALE_PRESETS = [
  { label: 'Compact', value: 0.9 },
  { label: 'Default', value: 1.0 },
  { label: 'Large', value: 1.1 },
] as const;

export function clampUiScale(value: unknown): number {
  const num = typeof value === 'number' ? value : Number(value);
  if (!Number.isFinite(num)) return DEFAULT_UI_SCALE;
  const clamped = Math.min(MAX_UI_SCALE, Math.max(MIN_UI_SCALE, num));
  return Math.round(clamped * 100) / 100;
}

export function stepUiScale(current: number, deltaSteps: number): number {
  const base = clampUiScale(current);
  return clampUiScale(Math.round((base + deltaSteps * UI_SCALE_STEP) * 100) / 100);
}

export function formatUiScalePercent(scale: number): string {
  return `${Math.round(clampUiScale(scale) * 100)}%`;
}

export function computeRootFontSizePx(scale: number): number {
  return Math.round(clampUiScale(scale) * 16 * 100) / 100;
}

/**
 * Triggers a light tactile haptic pulse on supported mobile devices without throwing on desktop/iOS.
 */
export function triggerHaptic(pattern: number | number[] = 10, enabled = true): void {
  if (!enabled) return;
  if (typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function') {
    try {
      navigator.vibrate(pattern);
    } catch {
      // Ignore if user gesture or permissions disallow vibration
    }
  }
}

/**
 * Shares a post via the native Web Share API on mobile/supported browsers,
 * falling back cleanly to clipboard copy.
 */
export async function sharePostLink(input: {
  title: string;
  url: string;
}): Promise<'shared' | 'copied' | 'failed'> {
  if (typeof navigator !== 'undefined' && typeof navigator.share === 'function') {
    try {
      await navigator.share({ title: input.title, url: input.url });
      return 'shared';
    } catch (err) {
      // User dismissed share sheet — do not treat as failure or overwrite clipboard
      if (err instanceof DOMException && err.name === 'AbortError') {
        return 'shared';
      }
    }
  }
  if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
    try {
      await navigator.clipboard.writeText(input.url);
      return 'copied';
    } catch {
      return 'failed';
    }
  }
  return 'failed';
}
