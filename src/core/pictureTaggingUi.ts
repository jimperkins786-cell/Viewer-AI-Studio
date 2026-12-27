import type { TagStatus } from './pictureTagger';
import { getPostTagsAndNiches, isBlockedBySafetyGuard } from './similarityEngine';
import type { NsfwMode, RedditPost } from './types';

export interface PictureTagIndicatorInfo {
  checked: boolean;
  label: string;
  tone: 'muted' | 'accent' | 'ok' | 'error';
  eligibilityNote: string | null;
  qualifies: boolean;
}

/**
 * Explains whether the current "More like this" seed post(s) qualify for on-device picture tagging.
 * Mirrors the exact conditions in store/suggestions.ts (`needPictureTags`).
 */
export function describePictureTagEligibility(
  seeds: readonly RedditPost[],
  nsfwMode: NsfwMode,
): { qualifies: boolean; note: string | null } {
  if (seeds.length === 0) return { qualifies: false, note: null };
  if (nsfwMode === 'hide') {
    return { qualifies: false, note: 'Only used on adult posts (NSFW is hidden)' };
  }
  const adultSeeds = seeds.filter((s) => s.over18);
  if (adultSeeds.length === 0) {
    return { qualifies: false, note: 'Only used on untagged adult posts' };
  }
  const allowedAdult = adultSeeds.filter((s) => !isBlockedBySafetyGuard(s));
  if (allowedAdult.length === 0) {
    return { qualifies: false, note: 'Not available for this post' };
  }
  if (allowedAdult.some((s) => (s.pictureTags?.length || 0) > 0)) {
    return { qualifies: true, note: 'Tagged from picture' };
  }
  const untagged = allowedAdult.filter((s) => getPostTagsAndNiches(s).tags.length === 0);
  if (untagged.length === 0) {
    return { qualifies: false, note: 'Post already has tags — picture tagging not needed' };
  }
  return { qualifies: true, note: null };
}

export function describePictureTagIndicator(
  status: TagStatus,
  seeds: readonly RedditPost[],
  nsfwMode: NsfwMode,
): PictureTagIndicatorInfo {
  const { qualifies, note } = describePictureTagEligibility(seeds, nsfwMode);
  if (status.state === 'loading') {
    const pct = Math.max(0, Math.min(100, Math.round(status.percent || 0)));
    return {
      checked: true,
      label: `Getting ready (${pct}%)`,
      tone: 'accent',
      eligibilityNote: qualifies ? null : note,
      qualifies,
    };
  }
  if (status.state === 'failed') {
    return {
      checked: true,
      label: 'Failed to start',
      tone: 'error',
      eligibilityNote: qualifies ? null : note,
      qualifies,
    };
  }
  if (status.state === 'on') {
    return {
      checked: true,
      label: 'On',
      tone: 'ok',
      eligibilityNote: note,
      qualifies,
    };
  }
  return {
    checked: false,
    label: 'Off',
    tone: 'muted',
    eligibilityNote: qualifies ? null : note,
    qualifies,
  };
}
