import type { RedditPost } from './types';

export const DEFAULT_NEAR_DUPE_COSINE = 0.93;

const PAGE_NUMBER_RE =
  /(?:\b(?:page|pg|p|part|pt|panel|ch|chapter|ep|episode)\s*\.?\s*#?\s*(\d{1,3})\b|\[\s*(\d{1,3})\s*(?:\/|of)\s*\d{1,3}\s*\]|\(\s*(\d{1,3})\s*(?:\/|of)\s*\d{1,3}\s*\))/i;

/** Extracts a comic/sequence page marker number from a post title, if present. */
export function extractComicPageMarker(post: Pick<RedditPost, 'title'>): number | null {
  const m = String(post.title || '').match(PAGE_NUMBER_RE);
  if (!m) return null;
  const num = Number(m[1] || m[2] || m[3]);
  return Number.isFinite(num) ? num : null;
}

/**
 * Different pages of a comic are NOT near-duplicates even if they share a parent post,
 * artist, or visually similar art style/embeddings.
 */
export function areDifferentComicPages(
  a: Pick<RedditPost, 'id' | 'title' | 'isComic' | 'mediaKind' | 'rawSourceTags'>,
  b: Pick<RedditPost, 'id' | 'title' | 'isComic' | 'mediaKind' | 'rawSourceTags'>,
): boolean {
  if (a.id === b.id) return false;
  const pageA = extractComicPageMarker(a);
  const pageB = extractComicPageMarker(b);
  if (pageA !== null && pageB !== null && pageA !== pageB) return true;

  const isComicPost = (p: Pick<RedditPost, 'isComic' | 'rawSourceTags' | 'title'>) =>
    Boolean(p.isComic) ||
    Boolean(p.rawSourceTags?.some((t) => /^(?:comic|4koma|manga|doujinshi|webcomic)$/i.test(t))) ||
    /\b(?:comic|4koma|manga|doujinshi|page\s*\d+)\b/i.test(p.title || '');

  // Two distinct comic posts with different page markers or different titles are kept separate
  if (isComicPost(a) && isComicPost(b)) {
    if (pageA !== null || pageB !== null) return true;
    const ta = String(a.title || '').toLowerCase().trim();
    const tb = String(b.title || '').toLowerCase().trim();
    if (ta && tb && ta !== tb) return true;
  }

  return false;
}

export function cosineSimilarity(a: ArrayLike<number>, b: ArrayLike<number>): number {
  if (a.length === 0 || a.length !== b.length) return 0;
  let dot = 0;
  let normA = 0;
  let normB = 0;
  for (let i = 0; i < a.length; i += 1) {
    const x = a[i];
    const y = b[i];
    dot += x * y;
    normA += x * x;
    normB += y * y;
  }
  const denom = Math.sqrt(normA * normB);
  return denom > 0 ? dot / denom : 0;
}

/**
 * Checks whether two posts belong to the same parent-child variation family
 * (e.g. Rule34 variations / edits sharing a parent_id, or Reddit crosspost parent).
 */
export function shareParentFamily(
  a: Pick<RedditPost, 'fullName' | 'sourceParentId' | 'crosspostParent'>,
  b: Pick<RedditPost, 'fullName' | 'sourceParentId' | 'crosspostParent'>,
): boolean {
  const parentA = a.sourceParentId || a.crosspostParent;
  const parentB = b.sourceParentId || b.crosspostParent;
  if (parentA && parentA === b.fullName) return true;
  if (parentB && parentB === a.fullName) return true;
  if (parentA && parentB && parentA === parentB) return true;
  return false;
}

/**
 * Removes near-duplicates from an already-ordered list of items (keeping the higher-ranked item).
 * Checks:
 * 1. Same parent post family (Rule34 parent_id / Reddit crosspostParent)
 * 2. Very high picture embedding cosine similarity (>= threshold, default 0.93)
 * Always preserves different pages of a comic.
 */
export function dedupeNearDuplicates<T extends { post: RedditPost }>(
  ordered: readonly T[],
  embeddings?: ReadonlyMap<string, Float32Array>,
  cosineThreshold = DEFAULT_NEAR_DUPE_COSINE,
): T[] {
  const kept: T[] = [];
  const keptVectors: Array<Float32Array | undefined> = [];

  for (const item of ordered) {
    const cand = item.post;
    const candVec = embeddings?.get(cand.fullName);
    let isDupe = false;

    for (let i = 0; i < kept.length; i += 1) {
      const prev = kept[i].post;
      if (areDifferentComicPages(prev, cand)) continue;

      if (shareParentFamily(prev, cand)) {
        isDupe = true;
        break;
      }

      const prevVec = keptVectors[i];
      if (candVec && prevVec && cosineSimilarity(candVec, prevVec) >= cosineThreshold) {
        isDupe = true;
        break;
      }
    }

    if (!isDupe) {
      kept.push(item);
      keptVectors.push(candVec);
    }
  }

  return kept;
}
