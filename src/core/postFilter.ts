import { flairKey } from './flairs';
import { hasSound, videoLength } from './videoFacts';
import type { MediaFilter, NsfwFilter, RedditPost, SortMode, VideoDurationFilter } from './types';

export interface PostFilterCriteria {
  includeWords: string;
  excludeWords: string;
  mediaFilter: MediaFilter;
  minScore: number;
  hasSoundOnly?: boolean;
  durationFilter?: VideoDurationFilter;
  nsfwFilter?: NsfwFilter;
  /** Flair names; a post matches if it carries any of them. */
  flairs?: string[];
}

export interface ParsedKeywordQuery {
  /** OR-groups of AND-terms: a post matches if ANY group has ALL its terms present */
  includeGroups: string[][];
  /** Any single excluded term present disqualifies the post */
  excludeTerms: string[];
}

const COMIC_KEYWORD_REGEX =
  /\b(comic|comics|webcomic|webcomics|comic\s*strip|manga|manhwa|manhua|cartoon|4-panel|oc\s*comic|strip)\b/i;

/**
 * Parses flexible user filter input:
 * - "comic, manga" or "comic OR manga" -> matches posts containing "comic" OR "manga"
 * - "dune art" -> matches posts containing BOTH "dune" AND "art"
 * - '"web comic" -repost' -> matches exact phrase "web comic" and excludes "repost"
 */
export function parseKeywordQuery(includeRaw: string, excludeRaw = ''): ParsedKeywordQuery {
  const excludeTerms: string[] = [];

  const pushExcludes = (raw: string) => {
    const tokens = raw.match(/"[^"]+"|[^\s,]+/g) || [];
    for (const tok of tokens) {
      const cleaned = tok.replace(/^-+/, '').replace(/^"|"$/g, '').trim().toLowerCase();
      if (cleaned) excludeTerms.push(cleaned);
    }
  };
  pushExcludes(excludeRaw);

  const normalizedInclude = includeRaw.trim();
  if (!normalizedInclude) {
    return { includeGroups: [], excludeTerms };
  }

  // Split top-level OR groups by comma or standalone "OR" / "|"
  const rawGroups = normalizedInclude
    .split(/,|\s+\bOR\b\s+|\|/i)
    .map((g) => g.trim())
    .filter(Boolean);

  const includeGroups: string[][] = [];
  for (const group of rawGroups) {
    const tokens = group.match(/-?"[^"]+"|[^\s]+/g) || [];
    const andTerms: string[] = [];
    for (const tok of tokens) {
      if (tok.startsWith('-') && tok.length > 1) {
        const ex = tok.slice(1).replace(/^"|"$/g, '').trim().toLowerCase();
        if (ex) excludeTerms.push(ex);
      } else {
        const inc = tok.replace(/^"|"$/g, '').trim().toLowerCase();
        if (inc) andTerms.push(inc);
      }
    }
    if (andTerms.length > 0) {
      includeGroups.push(andTerms);
    }
  }

  return { includeGroups, excludeTerms };
}

/**
 * Broad, accurate comic detector for the "Comics" filter mode — catches vertical strips,
 * landscape 4-panel comics, comic galleries, comic flairs, and comic subreddits.
 */
export function isComicPost(post: RedditPost): boolean {
  const isMotion = post.mediaKind === 'video' || post.mediaKind === 'gif' || post.mediaKind === 'embed';
  if (post.isComic && !isMotion) return true;
  const sub = post.subreddit.toLowerCase();
  if (
    sub.includes('comic') ||
    sub.includes('manga') ||
    sub.includes('webtoon') ||
    sub.includes('cartoon')
  ) {
    return post.mediaKind !== 'self';
  }
  const text = `${post.title} ${post.flairText || ''}`;
  if (!isMotion && COMIC_KEYWORD_REGEX.test(text)) {
    return true;
  }
  return false;
}

export function matchesMediaFilter(post: RedditPost, mediaFilter: MediaFilter): boolean {
  switch (mediaFilter) {
    case 'all':
      return true;
    case 'media':
      return ['image', 'gallery', 'video', 'gif', 'embed'].includes(post.mediaKind);
    case 'images':
      return post.mediaKind === 'image';
    case 'galleries':
      return post.mediaKind === 'gallery';
    case 'video':
      return ['video', 'gif', 'embed'].includes(post.mediaKind);
    case 'comics':
      return isComicPost(post);
    case 'text':
      return post.mediaKind === 'self' || post.mediaKind === 'link';
    default:
      return true;
  }
}

let lastParsed: { include: string; exclude: string; query: ParsedKeywordQuery } | null = null;

/** The same query is checked against every post of a feed, so it is parsed once. */
function parseCached(include: string, exclude: string): ParsedKeywordQuery {
  if (!lastParsed || lastParsed.include !== include || lastParsed.exclude !== exclude) {
    lastParsed = { include, exclude, query: parseKeywordQuery(include, exclude) };
  }
  return lastParsed.query;
}

export function matchesPostFilter(post: RedditPost, criteria: PostFilterCriteria): boolean {
  if (!matchesMediaFilter(post, criteria.mediaFilter)) {
    return false;
  }
  if (criteria.minScore > 0 && post.score < criteria.minScore) {
    return false;
  }
  if (criteria.hasSoundOnly) {
    if (!hasSound(post)) return false;
  }
  if (criteria.durationFilter && criteria.durationFilter !== 'all') {
    const dur = videoLength(post);
    if (dur === null) return false;
    if (criteria.durationFilter === 'short' && dur >= 15) return false;
    if (criteria.durationFilter === 'medium' && (dur < 15 || dur > 60)) return false;
    if (criteria.durationFilter === 'long' && dur <= 60) return false;
  }

  if (criteria.nsfwFilter === 'only' && !post.over18) return false;
  if (criteria.nsfwFilter === 'sfw' && post.over18) return false;
  if (criteria.flairs && criteria.flairs.length > 0) {
    const key = flairKey(post.flairText);
    if (!key || !criteria.flairs.some((f) => flairKey(f) === key)) return false;
  }

  const parsed = parseCached(criteria.includeWords, criteria.excludeWords);
  if (parsed.includeGroups.length === 0 && parsed.excludeTerms.length === 0) {
    return true;
  }

  const haystack = `${post.title} ${post.flairText || ''} ${post.subreddit} ${post.author} ${post.domain} ${post.selftext ? post.selftext.slice(0, 280) : ''}`.toLowerCase();

  if (parsed.excludeTerms.some((term) => haystack.includes(term))) {
    return false;
  }

  if (parsed.includeGroups.length > 0) {
    const matchedAnyGroup = parsed.includeGroups.some((andTerms) =>
      andTerms.every((term) => haystack.includes(term)),
    );
    if (!matchedAnyGroup) return false;
  }

  return true;
}

export function countActivePostFilters(criteria: PostFilterCriteria): number {
  let count = 0;
  if (criteria.includeWords.trim()) count += 1;
  if (criteria.excludeWords.trim()) count += 1;
  if (criteria.mediaFilter !== 'all') count += 1;
  if (criteria.minScore > 0) count += 1;
  if (criteria.hasSoundOnly) count += 1;
  if (criteria.durationFilter && criteria.durationFilter !== 'all') count += 1;
  if (criteria.nsfwFilter && criteria.nsfwFilter !== 'all') count += 1;
  if (criteria.flairs && criteria.flairs.length > 0) count += criteria.flairs.length;
  return count;
}

export function hasActivePostFilter(criteria: PostFilterCriteria): boolean {
  return countActivePostFilters(criteria) > 0;
}

/**
 * Builds a clean search supplement query for Reddit's search endpoint when
 * normal paginated feed scanning yields fewer matches than a full screen.
 */
export function buildFilterSupplementQuery(criteria: PostFilterCriteria): string | null {
  const parsed = parseKeywordQuery(criteria.includeWords, criteria.excludeWords);
  const parts: string[] = [];
  if (parsed.includeGroups.length > 0) {
    parts.push(
      parsed.includeGroups
        .map((terms) => terms.map((t) => (t.includes(' ') ? `"${t}"` : t)).join(' '))
        .join(' OR '),
    );
  } else if (criteria.mediaFilter === 'comics') {
    parts.push('comic OR comics OR webcomic OR strip');
  }
  if (criteria.flairs && criteria.flairs.length > 0) {
    parts.push(criteria.flairs.map((f) => `flair_name:"${f.replace(/"/g, '')}"`).join(' OR '));
  }
  if (criteria.nsfwFilter === 'only') parts.push('nsfw:yes');
  if (criteria.nsfwFilter === 'sfw' && parts.length > 0) parts.push('nsfw:no');
  if (parts.length === 0) return null;
  return parts.length === 1
    ? parts[0]
    : parts.map((p) => (p.includes(' OR ') ? `(${p})` : p)).join(' AND ');
}

/**
 * Maps feed sort mode to Reddit search sort so supplemented matches stay fresh
 * instead of returning stale years-old "relevance" posts.
 */
export function mapFeedSortToSearchSort(sortMode: SortMode): 'new' | 'top' | 'hot' | 'comments' {
  if (sortMode === 'new' || sortMode === 'rising') return 'new';
  if (sortMode === 'top') return 'top';
  return 'hot';
}
