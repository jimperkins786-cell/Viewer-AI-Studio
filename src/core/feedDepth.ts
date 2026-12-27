/**
 * Decides which listings must be read further before part of a mixed feed can be trusted.
 *
 * Each source (a sub, or Reddit's own combined listing) gives posts best first. A post still on
 * Reddit's side can therefore rank no higher than the last one loaded from the same source, so
 * the feed is final up to the highest-ranked "last loaded post" of any source that has more.
 */
export interface FeedSource {
  key: string;
  /** Loaded posts in the order Reddit listed them. */
  ids: string[];
}

export function sourcesToDeepen(
  sources: FeedSource[],
  rankOf: ReadonlyMap<string, number>,
  cutoff: number,
): string[] {
  const needed: Array<{ key: string; tailRank: number }> = [];
  for (const source of sources) {
    let tailRank = -1;
    // Repeats of another post are dropped from the ranking, so look back for one that is in it
    for (let i = source.ids.length - 1; i >= 0; i -= 1) {
      const rank = rankOf.get(source.ids[i]);
      if (rank !== undefined) {
        tailRank = rank;
        break;
      }
    }
    if (tailRank < cutoff) needed.push({ key: source.key, tailRank });
  }
  return needed.sort((a, b) => a.tailRank - b.tailRank).map((n) => n.key);
}

/** Where in the full ranking the feed has to be final so that `want` filtered posts are. */
export function depthCutoff(
  filteredIds: string[],
  rankOf: ReadonlyMap<string, number>,
  want: number,
): number {
  if (filteredIds.length < want) return Number.POSITIVE_INFINITY;
  return rankOf.get(filteredIds[want - 1]) ?? Number.POSITIVE_INFINITY;
}

/**
 * Posts to ask for per sub: as many as Reddit gives when few subs share the feed. In a big feed only the
 * best few of each are ever near the top, and a sub's typical score is judged from its first 25 posts, so
 * 30 (a few may be pinned) give the same order as 100 in a third of the time. Subs that turn out to be
 * needed further down are read on by themselves.
 */
export function firstPageSize(subCount: number): number {
  if (subCount <= 12) return 100;
  if (subCount <= 30) return 60;
  return 30;
}
