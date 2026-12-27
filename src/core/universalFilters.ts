import { hasTerm, parseKeywordQuery, type PostFilterCriteria } from './postFilter';
import type { SubredditAbout, UserSearchResult } from './types';

function matchesTextKeywords(haystack: string, includeWords: string, excludeWords: string): boolean {
  const parsed = parseKeywordQuery(includeWords, excludeWords);
  if (parsed.includeGroups.length === 0 && parsed.excludeTerms.length === 0) return true;
  const lower = haystack.toLowerCase();
  if (parsed.excludeTerms.some((term) => lower.includes(term))) return false;
  if (parsed.includeGroups.length > 0) {
    return parsed.includeGroups.some((andTerms) => andTerms.every((term) => hasTerm(lower, term, parsed.quoted)));
  }
  return true;
}

/**
 * Whether a search view should reveal NSFW items even if global nsfwMode is 'hide'.
 */
export function shouldRevealSearchNsfw(
  nsfwMode: 'show' | 'blur' | 'hide',
  showNsfwOverride: boolean,
  criteria: Pick<PostFilterCriteria, 'nsfwFilter'>,
): boolean {
  if (criteria.nsfwFilter === 'only') return true;
  if (nsfwMode !== 'hide') return true;
  return showNsfwOverride;
}

/**
 * Universal filter check for subreddits/communities (used in Search Communities tab & pickers).
 */
export function matchesCommunityFilter(
  sub: SubredditAbout,
  criteria: Pick<PostFilterCriteria, 'includeWords' | 'excludeWords' | 'nsfwFilter'>,
  hideNsfw: boolean,
): boolean {
  if (criteria.nsfwFilter === 'only') {
    if (!sub.over18) return false;
  } else if (criteria.nsfwFilter === 'sfw') {
    if (sub.over18) return false;
  } else if (hideNsfw && sub.over18) {
    return false;
  }

  const haystack = `${sub.name} r/${sub.name} ${sub.title || ''} ${sub.publicDescription || ''}`;
  return matchesTextKeywords(haystack, criteria.includeWords, criteria.excludeWords);
}

/**
 * Universal filter check for user accounts (used in Search Users tab).
 */
export function matchesUserFilter(
  user: UserSearchResult,
  criteria: Pick<PostFilterCriteria, 'includeWords' | 'excludeWords' | 'nsfwFilter'>,
  hideNsfw: boolean,
): boolean {
  if (criteria.nsfwFilter === 'only') {
    if (!user.over18) return false;
  } else if (criteria.nsfwFilter === 'sfw') {
    if (user.over18) return false;
  } else if (hideNsfw && user.over18) {
    return false;
  }

  const haystack = `${user.name} u/${user.name} ${user.description || ''}`;
  return matchesTextKeywords(haystack, criteria.includeWords, criteria.excludeWords);
}

/**
 * True when any community/user-applicable filter criterion is active.
 */
export function hasActiveDirectoryFilter(
  criteria: Pick<PostFilterCriteria, 'includeWords' | 'excludeWords' | 'nsfwFilter'>,
): boolean {
  return Boolean(
    criteria.includeWords.trim() ||
      criteria.excludeWords.trim() ||
      (criteria.nsfwFilter && criteria.nsfwFilter !== 'all'),
  );
}
