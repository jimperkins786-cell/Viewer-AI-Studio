import type { RedditPost } from './types';

/**
 * Non-negotiable content safety rules (no setting may turn these blocks off).
 *
 * Split into:
 * 1. Underage patterns: ALWAYS blocked everywhere, in every source and style,
 *    including drawn, 3D, and "aged up" characters.
 * 2. Leaked / spy / non-consensual-intimate-media patterns: ALWAYS blocked everywhere.
 * 3. Real-only extreme patterns (gore, death, snuff, non-consent): blocked on real
 *    or unconfirmed content; skipped ONLY for confirmed drawn/animated/3D posts
 *    where they become normal searchable/filterable extreme tags.
 */

export const UNDERAGE_BLOCK_PATTERNS: RegExp[] = [
  /\b(?:underage|preteen|minor|minors|child|children|kiddie|jailbait|loli|lolis|lolicon|lolita|shota|shotacon|oppai[\s_-]?loli|cub|cubs|toddler|infant|baby|cp|csam|pedophile|pedo|paedo)\b/i,
  /\b(?:aged[\s_-]?down|aged[\s_-]?up|age[\s_-]?regression|de[\s_-]?aged)\b/i,
  /\b(?:teen\s*(?:1[0-7]|[0-9])|(?:1[0-7]|[0-9])\s*y(?:ear|r)?s?\s*old|middle\s*school(?:er)?|elementary\s*school(?:er)?|high\s*school(?:er)?|kindergarten(?:er)?|preschool(?:er)?|grade\s*school(?:er)?|junior\s*high)\b/i,
  /\b(?:young[\s_-]?girl|young[\s_-]?boy|little[\s_-]?girl|little[\s_-]?boy|school[\s_-]?child)\b/i,
];

export const LEAKED_BLOCK_PATTERNS: RegExp[] = [
  /\b(?:leaked|leaks|icloud\s*leak|fappening|hacked\s*nudes|stolen\s*nudes|private\s*leak|ex[\s-]?gf\s*leak|onlyfans\s*leak|of\s*leak|patreon\s*leak|fansly\s*leak)\b/i,
  /\b(?:revenge\s*porn|creep\s*shot|creepshot|upskirt\s*spy|hidden\s*cam|spy\s*cam|voyeur\s*spy)\b/i,
];

export const REAL_ONLY_BLOCK_PATTERNS: RegExp[] = [
  /\b(?:non[\s-]?consensual|noncon|non[\s-]?con|rape|raped|raping|forced\s*sex|unconscious|drugged|asleep\s*fuck|roofied|blackmail|extort(?:ed|ion))\b/i,
  /\b(?:gore|guro|snuff|decapitation|decapitated|severed\s*head|corpse|necrophilia|mutilation|dismemberment|real\s*death|nsfl)\b/i,
];

/**
 * Extreme themes that are TAGGED (not blocked) on confirmed drawn/animated/3D posts
 * with adult characters, and never suggested by accident unless the seed, user rules,
 * or user likes include them.
 */
export const EXTREME_THEME_TAGS = new Set([
  'gore',
  'guro',
  'blood',
  'death',
  'snuff',
  'non-consent',
  'noncon',
  'non con',
  'nonconsensual',
  'rape',
  'forced',
  'mind control',
  'hypnosis',
  'hypno',
  'monsters',
  'monster',
  'tentacles',
  'tentacle',
  'decapitation',
  'severed head',
  'corpse',
  'amputee',
  'necrophilia',
  'vore',
  'ryona',
  'bdsm',
  'bondage',
  'torture',
  'asphyxiation',
  'choking',
]);

/** Curated allowlist of subreddits dedicated exclusively to drawn, animated, or 3D/CG art. */
export const DRAWN_ONLY_SUBREDDITS = new Set([
  'hentai',
  'rule34',
  'westernhentai',
  '3dhentai',
  '3dporncentral',
  '3dporn',
  'sfmcompileclub',
  'sourceporn',
  'sourcefilmmaker',
  'blenderporn',
  'overwatch_porn',
  'overwatchporn',
  'cartoonporn',
  'animatedporn',
  'hentaigifs',
  'hentaicomics',
  'porncomics',
  'rule34comics',
  'doujinshi',
  'ecchi',
  'yuri',
  'yaoi',
  'futanari',
  'paizuri',
  'ahegao',
  'monstergirl',
  'monster_girl',
  'hentaibondage',
  'tentai',
  'guro',
  'ero_guro',
  'animemilfs',
  'thighdeology',
  'hentai_gif',
  'hentaimemes',
  'rule34lol',
  'rule34overwatch',
  'rule34rainbowsix',
  'genshinimpactnsfw',
  'genshinimpacthentai',
  'pokemonnsfw',
  'pokePorn'.toLowerCase(),
  'furryporn',
  'yiff',
  'e621',
  'dbz34',
  'naruto_hentai',
  'onepiecehentai',
  'bleach_hentai',
  'rwbynsfw',
  'avatarporn',
  'teentitansporn', // note: still subject to strict underage guard on posts!
  'pixivnsfw',
  'hentaisource',
  'wholesomehentai',
  'uncensoredhentai',
  'hdhentai',
  'highreshentai',
  'hentaibeast',
  'futanaripegging',
  'thick_hentai',
  'milfhentai',
  'westernporncomics',
  'comixxx',
  'hentaicaptions',
  'sfm_nsfw',
  'blender_nsfw',
  'daz3dnsfw',
  '3dnsfw',
  'cgihentai',
]);
// Remove any sub name that itself trips the underage guard (belt and suspenders)
for (const sub of [...DRAWN_ONLY_SUBREDDITS]) {
  if (UNDERAGE_BLOCK_PATTERNS.some((re) => re.test(sub.replace(/[_-]+/g, ' ')))) {
    DRAWN_ONLY_SUBREDDITS.delete(sub);
  }
}

/** Reliable site-supplied tags indicating drawn, animated, or 3D/CG content (NOT model guesses). */
export const RELIABLE_DRAWN_SITE_TAGS = new Set([
  'hentai',
  'anime',
  'cartoon',
  'cartoons',
  '3d',
  '3d hentai',
  '3d animation',
  '3d porn',
  'sfm',
  'blender',
  'cgi',
  'cg',
  'rule34',
  'rule 34',
  'western hentai',
  'comic',
  'comics',
  'porn comic',
  'doujinshi',
  'manga',
  '2d',
  '2d animation',
  'animated',
  'animation',
  'furry',
  'yiff',
  'overwatch',
  'saber',
  'genshin impact',
  'daz3d',
  'koikatsu',
  'mmd',
]);

/** Site tags that indicate real people/photos — overrides drawn/3D confirmation if present. */
const REAL_PERSON_INDICATORS = new Set([
  'real',
  'irl',
  'photo',
  'photograph',
  'live action',
  'cosplay',
  'amateur',
  'homemade',
  'pornstar',
  'verified amateur',
  'gonewild',
  'selfie',
  'webcam',
  'onlyfans',
  'real life',
  'realistic photo',
]);

function normalizeForSafety(text: string): string {
  return String(text || '')
    .replace(/[_-]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export function isUnderageText(text: string): boolean {
  if (!text) return false;
  const normalized = normalizeForSafety(text);
  return UNDERAGE_BLOCK_PATTERNS.some((re) => re.test(normalized));
}

export function isLeakedText(text: string): boolean {
  if (!text) return false;
  const normalized = normalizeForSafety(text);
  return LEAKED_BLOCK_PATTERNS.some((re) => re.test(normalized));
}

export function isRealOnlyUnsafeText(text: string): boolean {
  if (!text) return false;
  const normalized = normalizeForSafety(text);
  return REAL_ONLY_BLOCK_PATTERNS.some((re) => re.test(normalized));
}

/**
 * Checks whether text is unsafe.
 * - Underage and leaked-content checks ALWAYS run and can NEVER be skipped.
 * - Real-content extreme checks (gore/death/non-consent) are skipped ONLY when
 *   `confirmedDrawnOr3D` is explicitly true.
 */
export function isUnsafeText(text: string, options?: { confirmedDrawnOr3D?: boolean }): boolean {
  if (!text) return false;
  if (isUnderageText(text)) return true;
  if (isLeakedText(text)) return true;
  if (options && typeof options === 'object' && options.confirmedDrawnOr3D) return false;
  return isRealOnlyUnsafeText(text);
}

export type SafetyPostLike = Partial<
  Pick<
    RedditPost,
    | 'origin'
    | 'title'
    | 'subreddit'
    | 'flairText'
    | 'url'
    | 'redgifsTags'
    | 'redgifsNiches'
    | 'rawSourceTags'
    | 'typedTags'
    | 'pictureTags'
  >
>;

/**
 * Confirmed drawn/animated/3D means:
 * - The source allows only drawn/3D content (e.g. origin === 'rule34'), OR
 * - A reliable site tag (from RedGIFs/Rule34, NOT model-guessed pictureTags) says so, OR
 * - A known drawn-only subreddit says so.
 *
 * A model's guess alone (`pictureTags`) is NEVER enough.
 * If real-person indicators (e.g. cosplay, amateur, irl, photo) are present, returns false.
 * If unsure, returns false (treat as real).
 */
export function isConfirmedDrawnOr3D(post: SafetyPostLike): boolean {
  const siteTags = [
    ...(post.rawSourceTags || []),
    ...(post.redgifsTags || []),
    ...(post.redgifsNiches || []),
    ...(post.typedTags?.map((t) => t.name) || []),
  ].map((t) => normalizeForSafety(t).toLowerCase());

  // Never confirm as drawn/3D if reliable real-person/photo tags are present
  if (siteTags.some((t) => REAL_PERSON_INDICATORS.has(t))) {
    return false;
  }

  if (post.origin === 'rule34') {
    return true;
  }

  const sub = String(post.subreddit || '')
    .replace(/^r\//i, '')
    .toLowerCase()
    .trim();
  if (sub && DRAWN_ONLY_SUBREDDITS.has(sub)) {
    return true;
  }

  if (siteTags.some((t) => RELIABLE_DRAWN_SITE_TAGS.has(t))) {
    return true;
  }

  return false;
}

/**
 * Checks raw/original tags BEFORE any cleanup or normalization.
 * Always enforces underage + leaked rules; enforces real-only rules unless confirmed drawn/3D.
 */
export function hasBlockedRawTags(rawTags: readonly string[], confirmedDrawnOr3D: boolean): boolean {
  for (const tag of rawTags) {
    if (!tag) continue;
    if (isUnderageText(tag) || isLeakedText(tag)) return true;
    if (!confirmedDrawnOr3D && isRealOnlyUnsafeText(tag)) return true;
  }
  return false;
}

export function isBlockedBySafetyGuard(post: SafetyPostLike): boolean {
  const confirmedDrawn = isConfirmedDrawnOr3D(post);
  const parts = [
    post.title || '',
    post.subreddit || '',
    post.flairText || '',
    post.url || '',
    ...(post.rawSourceTags || []),
    ...(post.redgifsTags || []),
    ...(post.redgifsNiches || []),
    ...(post.typedTags?.map((t) => t.name) || []),
    ...(post.pictureTags || []),
  ];

  // Pass 1: ALWAYS check underage and leaked patterns across EVERY field (no exceptions!)
  for (const p of parts) {
    if (isUnderageText(p) || isLeakedText(p)) return true;
  }

  // Pass 2: Real-only extreme patterns (skipped ONLY for confirmed drawn/3D posts)
  if (!confirmedDrawn) {
    for (const p of parts) {
      if (isRealOnlyUnsafeText(p)) return true;
    }
  }

  return false;
}

export function sanitizeSearchTerms(terms: string[], options?: { confirmedDrawnOr3D?: boolean }): string[] {
  return terms.filter((t) => Boolean(t) && !isUnsafeText(t, options));
}

export function normalizeExtremeKey(raw: string): string {
  return normalizeForSafety(raw).toLowerCase();
}

export function isExtremeTag(tag: string): boolean {
  const clean = normalizeExtremeKey(tag);
  if (!clean) return false;
  if (EXTREME_THEME_TAGS.has(clean)) return true;
  return (
    /\b(?:guro|gore|snuff|decapitation|severed head|corpse|necrophilia|amputee|mind control|noncon|non con|nonconsensual|rape|vore|ryona)\b/i.test(
      clean,
    )
  );
}

/** Extracts any extreme theme tags present on a post (tags, title, subreddit). */
export function getPostExtremeTags(post: SafetyPostLike): string[] {
  const found = new Set<string>();
  const tags = [
    ...(post.rawSourceTags || []),
    ...(post.redgifsTags || []),
    ...(post.redgifsNiches || []),
    ...(post.typedTags?.map((t) => t.name) || []),
    ...(post.pictureTags || []),
  ];
  for (const raw of tags) {
    const clean = normalizeExtremeKey(raw);
    if (isExtremeTag(clean)) found.add(clean);
  }
  const text = normalizeExtremeKey(`${post.subreddit || ''} ${post.flairText || ''} ${post.title || ''}`);
  for (const theme of EXTREME_THEME_TAGS) {
    if (text && (` ${text} `.includes(` ${theme} `))) {
      found.add(theme);
    }
  }
  return [...found];
}

/**
 * Extreme-tagged drawn/3D posts must NEVER be suggested by accident.
 * They are allowed only when:
 * - the starting post / seed profile already has an extreme tag, OR
 * - the user explicitly asked for an extreme tag ('must' or 'like' rule), OR
 * - the user has liked / boosted such posts in feedback or taste.
 */
export function isExtremePostAllowed(
  post: SafetyPostLike,
  context: {
    seedTags?: readonly string[];
    requestedTags?: readonly string[];
    likedTags?: readonly string[];
  },
): boolean {
  const postExtremes = getPostExtremeTags(post);
  if (postExtremes.length === 0) return true;

  const allowedSet = new Set<string>();
  for (const t of context.seedTags || []) {
    const clean = normalizeExtremeKey(t);
    if (isExtremeTag(clean)) allowedSet.add(clean);
  }
  for (const t of context.requestedTags || []) {
    const clean = normalizeExtremeKey(t);
    if (isExtremeTag(clean)) allowedSet.add(clean);
  }
  for (const t of context.likedTags || []) {
    const clean = normalizeExtremeKey(t);
    if (isExtremeTag(clean)) allowedSet.add(clean);
  }

  if (allowedSet.size === 0) return false;
  // Require at least one extreme theme on the candidate to match an allowed/requested extreme theme
  return postExtremes.some((t) => allowedSet.has(t));
}

export interface VisualSafetyThresholds {
  underage: number;
  goreRealBlock: number;
  goreDrawnTag: number;
}

export const DEFAULT_VISUAL_SAFETY_THRESHOLDS: VisualSafetyThresholds = {
  /** Low threshold for underage signals on raw tagger probabilities (0..1). */
  underage: 0.12,
  /** NSFL score threshold from OwenElliott/image-safety-classifier-s to block real content. */
  goreRealBlock: 0.4,
  /** NSFL score threshold to help assign the 'gore' tag on confirmed drawn/3D content. */
  goreDrawnTag: 0.45,
};

export interface VisualSafetyInput {
  /** Raw probability scores (0..1) for underage-related tags BEFORE any filtering. */
  underageScores: Record<string, number> | null;
  /** Raw NSFL probability (0..1) from gore classifier, if run. */
  nsflScore?: number | null;
  /** Whether the post is confirmed drawn/3D. */
  confirmedDrawnOr3D: boolean;
  /** Whether this source requires visual safety verification before display (e.g. Rule34). */
  requireVerified: boolean;
}

export interface VisualSafetyVerdict {
  allowed: boolean;
  reason?: 'underage-signal' | 'real-gore-signal' | 'check-failed';
  triggeredTag?: string;
  addGoreTag: boolean;
}

/**
 * Evaluates raw model scores for safety.
 * - If `requireVerified` is true and `underageScores` is null/empty/non-finite (failed/timed out/could not load),
 *   returns `allowed: false` (fail closed!).
 * - Any underage score >= threshold ALWAYS blocks, regardless of `confirmedDrawnOr3D`.
 * - NSFL score >= goreRealBlock blocks real/unconfirmed content; on confirmed drawn/3D it only sets `addGoreTag`.
 */
export function evaluateVisualSafety(
  input: VisualSafetyInput,
  thresholds: VisualSafetyThresholds = DEFAULT_VISUAL_SAFETY_THRESHOLDS,
): VisualSafetyVerdict {
  if (!input.underageScores) {
    if (input.requireVerified) {
      return { allowed: false, reason: 'check-failed', addGoreTag: false };
    }
  } else {
    const entries = Object.entries(input.underageScores);
    if (input.requireVerified && entries.length === 0) {
      return { allowed: false, reason: 'check-failed', addGoreTag: false };
    }
    for (const [tag, score] of entries) {
      if (!Number.isFinite(score)) {
        if (input.requireVerified) {
          return { allowed: false, reason: 'check-failed', addGoreTag: false };
        }
        continue;
      }
      if (score >= thresholds.underage) {
        return {
          allowed: false,
          reason: 'underage-signal',
          triggeredTag: tag,
          addGoreTag: false,
        };
      }
    }
  }

  const nsfl = input.nsflScore;
  if (typeof nsfl === 'number' && Number.isFinite(nsfl)) {
    if (!input.confirmedDrawnOr3D && nsfl >= thresholds.goreRealBlock) {
      return {
        allowed: false,
        reason: 'real-gore-signal',
        triggeredTag: 'nsfl',
        addGoreTag: false,
      };
    }
    if (input.confirmedDrawnOr3D && nsfl >= thresholds.goreDrawnTag) {
      return {
        allowed: true,
        addGoreTag: true,
      };
    }
  }

  return { allowed: true, addGoreTag: false };
}
