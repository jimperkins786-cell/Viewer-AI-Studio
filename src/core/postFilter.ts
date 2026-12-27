import { flairKey } from './flairs';
import { containsLoosely } from './fuzzy';
import { hasSound, videoLength } from './videoFacts';
import type {
  MediaFilter,
  MediaTypeToken,
  NsfwFilter,
  RedditPost,
  SortMode,
  VideoDurationFilter,
} from './types';

export const ALL_MEDIA_TYPES: readonly MediaTypeToken[] = [
  'photos',
  'gifs',
  'videos',
  'galleries',
  'comics',
  'text',
];

export const VISUAL_MEDIA_TYPES: readonly MediaTypeToken[] = [
  'photos',
  'gifs',
  'videos',
  'galleries',
  'comics',
];

export const MEDIA_TYPE_LABELS: Record<MediaTypeToken, string> = {
  photos: 'Photos',
  gifs: 'GIFs',
  videos: 'Videos',
  galleries: 'Galleries',
  comics: 'Comics',
  text: 'Text / Links',
};

export interface PostFilterCriteria {
  includeWords: string;
  excludeWords: string;
  mediaFilter: MediaFilter;
  /** Combinable media types (OR logic). When present and non-empty, supersedes legacy `mediaFilter`. */
  mediaTypes?: MediaTypeToken[];
  minScore: number;
  hasSoundOnly?: boolean;
  durationFilter?: VideoDurationFilter;
  nsfwFilter?: NsfwFilter;
  /** Flair names; a post matches if it carries any of them. */
  flairs?: string[];
  /** Flair names to hide; a post carrying any of them is excluded. */
  excludedFlairs?: string[];
}

export interface ParsedKeywordQuery {
  /** OR-groups of AND-terms: a post matches if ANY group has ALL its terms present */
  includeGroups: string[][];
  /** Any single excluded term present disqualifies the post */
  excludeTerms: string[];
  /** Terms that were typed in quotes and are only met by exactly that text. */
  quoted: Set<string>;
}

/** Whether a text (in lower case) has a term. Without quotes, "omniman" also finds "Omni-Man". */
export function hasTerm(haystack: string, term: string, quoted: ReadonlySet<string>): boolean {
  return quoted.has(term) ? haystack.includes(term) : containsLoosely(haystack, term);
}

const COMIC_KEYWORD_REGEX =
  /\b(comic|comics|webcomic|webcomics|comic\s*strip|manga|manhwa|manhua|cartoon|4-panel|oc\s*comic|strip)\b/i;

/**
 * Parses flexible user filter input:
 * - "comic, manga" or "comic OR manga" -> matches posts containing "comic" OR "manga"
 * - "dune art" -> matches posts containing BOTH "dune" AND "art"
 * - "omniman" -> also matches "Omni-Man" and "omni man"; quotes turn that off
 * - '"web comic" -repost' -> matches exact phrase "web comic" and excludes "repost"
 */
export function parseKeywordQuery(includeRaw: string, excludeRaw = ''): ParsedKeywordQuery {
  const excludeTerms: string[] = [];
  const quoted = new Set<string>();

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
    return { includeGroups: [], excludeTerms, quoted };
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
        if (inc && tok.startsWith('"')) quoted.add(inc);
      }
    }
    if (andTerms.length > 0) {
      includeGroups.push(andTerms);
    }
  }

  return { includeGroups, excludeTerms, quoted };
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

/** Distinguishes animated GIF / silent looping GIF-clips from regular videos. */
export function isGifPost(post: RedditPost): boolean {
  if (post.mediaKind === 'gif') return true;
  if (post.mediaKind === 'video' && Boolean(post.video?.isGif) && !post.video?.hasAudio) return true;
  return false;
}

/** Converts legacy single-value `MediaFilter` into canonical combinable `MediaTypeToken[]`. */
export function mediaTypesFromLegacy(mediaFilter?: MediaFilter): MediaTypeToken[] {
  switch (mediaFilter) {
    case 'media':
      return [...VISUAL_MEDIA_TYPES];
    case 'images':
      return ['photos'];
    case 'galleries':
      return ['galleries'];
    case 'video':
      return ['videos', 'gifs'];
    case 'comics':
      return ['comics'];
    case 'text':
      return ['text'];
    case 'all':
    default:
      return [];
  }
}

/** Resolves effective combinable media types from either `mediaTypes` or legacy `mediaFilter`. */
export function normalizeMediaTypes(
  mediaTypes?: readonly MediaTypeToken[],
  legacyMediaFilter?: MediaFilter,
): MediaTypeToken[] {
  if (Array.isArray(mediaTypes)) {
    const valid = new Set(ALL_MEDIA_TYPES);
    const deduped = Array.from(new Set(mediaTypes.filter((t): t is MediaTypeToken => valid.has(t))));
    // Selecting all 6 types is equivalent to "All" (no filter)
    if (deduped.length >= ALL_MEDIA_TYPES.length) return [];
    if (deduped.length > 0) return deduped;
  }
  return mediaTypesFromLegacy(legacyMediaFilter);
}

/** Maps combinable media types back to a best-fit legacy `MediaFilter` for older clients/sync. */
export function toLegacyMediaFilter(mediaTypes: readonly MediaTypeToken[]): MediaFilter {
  const norm = normalizeMediaTypes(mediaTypes);
  if (norm.length === 0) return 'all';
  if (norm.length === 1) {
    const only = norm[0];
    if (only === 'photos') return 'images';
    if (only === 'gifs' || only === 'videos') return 'video';
    return only;
  }
  const set = new Set(norm);
  if (set.size === 2 && set.has('videos') && set.has('gifs')) return 'video';
  if (VISUAL_MEDIA_TYPES.every((t) => set.has(t)) && !set.has('text')) return 'media';
  return 'media';
}

export function isVisualMediaPreset(mediaTypes: readonly MediaTypeToken[]): boolean {
  const norm = normalizeMediaTypes(mediaTypes);
  if (norm.length !== VISUAL_MEDIA_TYPES.length) return false;
  const set = new Set(norm);
  return VISUAL_MEDIA_TYPES.every((t) => set.has(t));
}

export function toggleMediaTypeToken(
  current: readonly MediaTypeToken[],
  token: MediaTypeToken,
): MediaTypeToken[] {
  const set = new Set(normalizeMediaTypes(current));
  if (set.has(token)) set.delete(token);
  else set.add(token);
  if (set.size >= ALL_MEDIA_TYPES.length) return [];
  return ALL_MEDIA_TYPES.filter((t) => set.has(t));
}

export function matchesSingleMediaType(post: RedditPost, token: MediaTypeToken): boolean {
  switch (token) {
    case 'photos':
      return post.mediaKind === 'image';
    case 'gifs':
      return isGifPost(post);
    case 'videos':
      return (post.mediaKind === 'video' || post.mediaKind === 'embed') && !isGifPost(post);
    case 'galleries':
      return post.mediaKind === 'gallery';
    case 'comics':
      return isComicPost(post);
    case 'text':
      return post.mediaKind === 'self' || post.mediaKind === 'link';
    default:
      return true;
  }
}

export function matchesMediaTypes(
  post: RedditPost,
  mediaTypes?: readonly MediaTypeToken[],
  legacyMediaFilter: MediaFilter = 'all',
): boolean {
  const active = normalizeMediaTypes(mediaTypes, legacyMediaFilter);
  if (active.length === 0) return true;
  return active.some((token) => matchesSingleMediaType(post, token));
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
  if (criteria.mediaTypes && criteria.mediaTypes.length > 0) {
    if (!matchesMediaTypes(post, criteria.mediaTypes)) return false;
  } else if (!matchesMediaFilter(post, criteria.mediaFilter)) {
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

  const postFlairKey = flairKey(post.flairText);
  if (criteria.excludedFlairs && criteria.excludedFlairs.length > 0 && postFlairKey) {
    if (criteria.excludedFlairs.some((f) => flairKey(f) === postFlairKey)) return false;
  }
  if (criteria.flairs && criteria.flairs.length > 0) {
    if (!postFlairKey || !criteria.flairs.some((f) => flairKey(f) === postFlairKey)) return false;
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
      andTerms.every((term) => hasTerm(haystack, term, parsed.quoted)),
    );
    if (!matchedAnyGroup) return false;
  }

  return true;
}

export function countActivePostFilters(criteria: PostFilterCriteria): number {
  let count = 0;
  if (criteria.includeWords.trim()) count += 1;
  if (criteria.excludeWords.trim()) count += 1;
  const activeTypes = normalizeMediaTypes(criteria.mediaTypes, criteria.mediaFilter);
  if (activeTypes.length > 0) count += activeTypes.length;
  if (criteria.minScore > 0) count += 1;
  if (criteria.hasSoundOnly) count += 1;
  if (criteria.durationFilter && criteria.durationFilter !== 'all') count += 1;
  if (criteria.nsfwFilter && criteria.nsfwFilter !== 'all') count += 1;
  if (criteria.flairs && criteria.flairs.length > 0) count += criteria.flairs.length;
  if (criteria.excludedFlairs && criteria.excludedFlairs.length > 0) count += criteria.excludedFlairs.length;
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
  const activeTypes = normalizeMediaTypes(criteria.mediaTypes, criteria.mediaFilter);
  if (parsed.includeGroups.length > 0) {
    parts.push(
      parsed.includeGroups
        .map((terms) => terms.map((t) => (t.includes(' ') ? `"${t}"` : t)).join(' '))
        .join(' OR '),
    );
  } else if (activeTypes.length === 1 && activeTypes[0] === 'comics') {
    parts.push('comic OR comics OR webcomic OR strip');
  }
  if (criteria.flairs && criteria.flairs.length > 0) {
    parts.push(criteria.flairs.map((f) => `flair_name:"${f.replace(/"/g, '')}"`).join(' OR '));
  }
  if (criteria.nsfwFilter === 'only') parts.push('nsfw:yes');
  if (criteria.nsfwFilter === 'sfw' && parts.length > 0) parts.push('nsfw:no');
  if (parts.length === 0) return null;
  let query =
    parts.length === 1
      ? parts[0]
      : parts.map((p) => (p.includes(' OR ') ? `(${p})` : p)).join(' AND ');
  if (criteria.excludedFlairs && criteria.excludedFlairs.length > 0) {
    const negs = criteria.excludedFlairs
      .map((f) => `NOT flair_name:"${f.replace(/"/g, '')}"`)
      .join(' ');
    query = `${query} ${negs}`;
  }
  return query;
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
