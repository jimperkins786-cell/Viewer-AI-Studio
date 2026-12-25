/** Number of columns that lets these clips (width / height) fill the most of a screen. */
export function wallColumns(width: number, height: number, aspects: number[]): number {
  const n = aspects.length;
  let best = 1;
  let bestArea = -1;
  for (let cols = 1; cols <= n; cols += 1) {
    const rows = Math.ceil(n / cols);
    const w = width / cols;
    const h = height / rows;
    const area = aspects.reduce((sum, a) => sum + (a > w / h ? w * (w / a) : h * h * a), 0);
    if (area > bestArea * 1.001) {
      best = cols;
      bestArea = area;
    }
  }
  return best;
}

/** The next clip that is not on the wall already. Starts over at the end. */
export function nextOnWall(shown: number[], after: number, count: number): number {
  for (let i = 1; i <= count; i += 1) {
    const at = (after + i) % count;
    if (!shown.includes(at)) return at;
  }
  return (after + 1) % Math.max(1, count);
}
