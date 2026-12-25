/** How media fills the fullscreen stage: whole, top to bottom, or side to side. */
export type StageFit = 'fit' | 'fit-height' | 'fit-width';

/** True when filling the chosen direction pushes the other one past the edges of the stage. */
export function stageFitCrops(mode: StageFit, mediaAspect: number, stageAspect: number): boolean {
  if (!(mediaAspect > 0) || !(stageAspect > 0)) return false;
  if (mode === 'fit-height') return mediaAspect > stageAspect;
  if (mode === 'fit-width') return mediaAspect < stageAspect;
  return false;
}
