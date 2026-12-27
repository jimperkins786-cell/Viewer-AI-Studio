import type { RedditPost } from './types';

/** With fewer pictures, their average says too little about what they have in common. */
const ENOUGH = 8;

// Measured on 350 adult clips: once the average is taken out, the typical picture is at 0, one in ten is
// above 0.2 and the closest is at 0.3 to 0.6. That holds for mixed results and for those of a single search.
const ALIKE_FROM = 0.1;
/** From here on, two pictures could hardly be closer. */
const SAME_FROM = 0.5;
const DIFFERENT_BELOW = -0.1;
const OPPOSITE_FROM = -0.35;
/** The most that a different picture is held back. Less than the pull up, as the tags may still fit. */
const MOST_BACK = 0.5;

function without(vector: Float32Array, average: Float32Array): Float32Array {
  const out = vector.map((v, i) => v - average[i]);
  const length = Math.hypot(...out) || 1;
  return out.map((v) => v / length);
}

/**
 * How close each picture is to the closest of the starting posts, from -1 to 1. What the pictures have in
 * common is taken out first, as posts found by one search all look a bit alike.
 */
export function closestLooks(seeds: Float32Array[], pictures: Array<Float32Array | null>): Array<number | null> {
  const known = pictures.filter((p): p is Float32Array => p !== null);
  if (seeds.length === 0 || known.length < ENOUGH) return pictures.map(() => null);
  const average = new Float32Array(known[0].length);
  for (const vector of known) for (let i = 0; i < average.length; i += 1) average[i] += vector[i] / known.length;
  const from = seeds.map((s) => without(s, average));
  return pictures.map((picture) => {
    if (!picture) return null;
    const own = without(picture, average);
    return Math.max(...from.map((seed) => seed.reduce((sum, v, i) => sum + v * own[i], 0)));
  });
}

/** Turns closeness into a pull, from 1 for the closest down to -0.5 for clearly different pictures. */
export function lookStrengths(closeness: ReadonlyMap<string, number | null>): Map<string, number> {
  const out = new Map<string, number>();
  for (const [id, value] of closeness) {
    if (value === null) continue;
    if (value > ALIKE_FROM) out.set(id, Math.min(1, (value - ALIKE_FROM) / (SAME_FROM - ALIKE_FROM)));
    else if (value < DIFFERENT_BELOW) {
      out.set(id, -MOST_BACK * Math.min(1, (DIFFERENT_BELOW - value) / (DIFFERENT_BELOW - OPPOSITE_FROM)));
    }
  }
  return out;
}

/** The smallest picture of a post that is still big enough to compare. */
export function lookPictureUrl(
  post: Partial<Pick<RedditPost, 'thumbnailUrl' | 'imageUrl' | 'imageVariants' | 'gallery' | 'video'>>,
  minWidth = 256,
): string | undefined {
  const variant = (post.imageVariants || [])
    .filter((v) => v?.url && v.width >= minWidth && v.height >= 200)
    .sort((a, b) => a.width - b.width)[0];
  // The thumbnail of an album is often only 140 pixels wide
  const album = post.gallery?.[0]?.lowUrl;
  // Reddit writes words such as "nsfw" or "self" where there is no picture
  return [variant?.url, album, post.thumbnailUrl, post.video?.posterUrl, post.imageUrl].find((u) => u && /^(https?:|\/|blob:)/.test(u));
}
