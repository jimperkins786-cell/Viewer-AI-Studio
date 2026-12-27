/**
 * Serializes heavy on-device vision models so at most ONE big model (~76–380 MB)
 * is resident in memory at a time, and releases it when switching or when idle.
 *
 * This keeps peak memory well inside the ~3.4 GB headroom on a typical laptop.
 */

export type BigModelSlot = 'tagger' | 'looks' | 'gore';

type ReleaseFn = () => void;

const activeReleasers = new Map<BigModelSlot, ReleaseFn>();
let lockChain: Promise<void> = Promise.resolve();

/**
 * Registers a release callback for a model slot (called automatically before
 * another big model acquires the slot, or when `releaseAllPictureModels` runs).
 */
export function registerModelSlot(slot: BigModelSlot, release: ReleaseFn): void {
  activeReleasers.set(slot, release);
}

export function releaseOtherBigModels(keep: BigModelSlot): void {
  for (const [slot, release] of activeReleasers.entries()) {
    if (slot === keep) continue;
    // The tiny 23.7 MB gore model may stay or be released cleanly; release all other big models
    if (slot !== 'gore' || keep !== 'tagger') {
      try {
        release();
      } catch {
        // ignore
      }
    }
  }
}

export function releaseAllPictureModels(): void {
  for (const release of activeReleasers.values()) {
    try {
      release();
    } catch {
      // ignore
    }
  }
}

/**
 * Runs a model operation exclusively (one big model task at a time), releasing any
 * other loaded big model before starting `work`.
 */
export function withExclusiveBigModel<T>(slot: BigModelSlot, work: () => Promise<T>): Promise<T> {
  const run = lockChain.then(async () => {
    releaseOtherBigModels(slot);
    return work();
  });
  lockChain = run.then(
    () => undefined,
    () => undefined,
  );
  return run;
}
