import {
  isBlockedBySafetyGuard,
  isConfirmedDrawnOr3D,
  isExtremePostAllowed,
  isUnsafeText,
  sanitizeSearchTerms,
} from './contentSafety';
import { containsLoosely, nearestWord, squash } from './fuzzy';
import { dedupeNearDuplicates, DEFAULT_NEAR_DUPE_COSINE } from './nearDuplicate';
import { spellings, stem } from './smartSearch';
import { computeTagRarityWeight, recordRuntimeTagCounts } from './tagRarity';
import { canonicalizeTag, expandTagSynonyms, toRedgifsTag, toRule34Tag } from './tagSynonyms';
import { parseArtworkTitle } from './titleParser';
import type { RedditPost, TagCategory } from './types';
import { factsOfVideo, hasSound, videoLength } from './videoFacts';

export type SuggestPresetId = 'balanced' | 'same-act' | 'same-creator' | 'same-mood' | 'surprise';
/** `like` pulls results towards a tag without demanding it. */
export type TagRuleState = 'must' | 'avoid' | 'like';
export type SameAnyDiff = 'same' | 'any' | 'different';
export type CastOption = 'any' | 'same' | 'different' | 'solo' | 'couple' | 'group';
export type StyleOption = 'any' | 'same' | 'different' | 'amateur' | 'professional';
export type FormatOption = 'any' | 'same' | 'different' | 'video' | 'image';
export type OrientationOption = 'any' | 'same' | 'different' | 'vertical' | 'horizontal';
export type LengthOption = 'any' | 'same' | 'different' | 'short' | 'medium' | 'long';
export type SoundOption = 'any' | 'same' | 'with-sound' | 'silent';
export type PopularityOption = 'any' | 'popular' | 'hidden-gems';

export interface SuggestOptions {
  preset: SuggestPresetId;
  tagRules: Record<string, TagRuleState>;
  /** Other spellings of tags count too, unless said otherwise for a tag. On when missing. */
  fuzzyTags?: boolean;
  fuzzyByTag?: Record<string, boolean>;
  creator: SameAnyDiff;
  cast: CastOption;
  style: StyleOption;
  place: SameAnyDiff;
  format: FormatOption;
  orientation: OrientationOption;
  length: LengthOption;
  sound: SoundOption;
  popularity: PopularityOption;
  /** 0 = very close match, 1 = adventurous. */
  explore: number;
  /** Optional local taught tag ID used to sort/boost results already found. */
  taughtTagId?: string | null;
  /** When true and 2+ must-have tags are set, allow posts matching at least 1 must-have tag (ranking full matches highest). */
  relaxMustTags?: boolean;
}

export interface SuggestFeedback {
  likedIds: string[];
  dislikedIds: string[];
  boostTags: Record<string, number>;
  dampenTags: Record<string, number>;
  boostCreators: Record<string, number>;
  dampenCreators: Record<string, number>;
  boostSubs: Record<string, number>;
  dampenSubs: Record<string, number>;
}

export interface SavedSuggestMix {
  id: string;
  name: string;
  createdAt: number;
  seedIds: string[];
  seedTitles: string[];
  seedSubreddits: string[];
  seedAuthors: string[];
  seedTags: string[];
  seedNiches: string[];
  options: SuggestOptions;
}

export interface ContentProfile {
  tags: string[];
  tagWeights: Record<string, number>;
  /** Category for known tags (artist, character, series, general, meta). */
  tagCategories?: Record<string, TagCategory>;
  /** Extracted or tagged artists, characters, and series. */
  artists?: string[];
  characters?: string[];
  series?: string[];
  /** True when the seed post(s) are confirmed drawn, animated, or 3D/CG. */
  confirmedDrawnOr3D?: boolean;
  /** Those of the tags that were read from the picture, surest first. */
  pictureTags?: string[];
  niches: string[];
  creators: string[];
  subreddits: string[];
  cast: 'solo' | 'couple' | 'group' | null;
  style: 'amateur' | 'professional' | null;
  moods: string[];
  format: 'video' | 'image';
  orientation: 'vertical' | 'horizontal' | 'square' | null;
  lengthBucket: 'short' | 'medium' | 'long' | null;
  hasSound: boolean;
  popularity: 'popular' | 'hidden-gems' | 'mid';
  over18: boolean;
  commonalitySummary?: string;
}

export interface TasteTieBreaker {
  subs?: Record<string, number>;
  creators?: Record<string, number>;
  tags?: Record<string, number>;
}

export interface ScoredCandidate {
  post: RedditPost;
  score: number;
  reason: string;
  sharedTags: string[];
  sharedNiches: string[];
}

export interface SearchPlan {
  redgifsTags: string[][];
  redgifsNiches: string[];
  redgifsCreator?: string;
  /** Ordered distinctive-first Rule34 tag queries (strictest combination first, then fallback). */
  rule34Queries: string[][];
  redditQueries: string[];
  /** The user's own tags in every spelling: omniman OR "omni man". */
  redditSpellings: string[];
  redditSubs: string[];
  redditCreators: string[];
  redgifsOrder: 'trending' | 'top' | 'new' | 'best';
}

export const DEFAULT_SUGGEST_OPTIONS: SuggestOptions = {
  preset: 'balanced',
  tagRules: {},
  fuzzyTags: true,
  fuzzyByTag: {},
  creator: 'any',
  cast: 'any',
  style: 'any',
  place: 'any',
  format: 'any',
  orientation: 'any',
  length: 'any',
  sound: 'any',
  popularity: 'any',
  explore: 0.35,
};

export const PRESET_OPTIONS: Record<SuggestPresetId, Partial<SuggestOptions>> = {
  balanced: {
    preset: 'balanced',
    creator: 'any',
    cast: 'any',
    style: 'any',
    place: 'any',
    format: 'any',
    orientation: 'any',
    length: 'any',
    sound: 'any',
    popularity: 'any',
    explore: 0.35,
  },
  'same-act': {
    preset: 'same-act',
    creator: 'different',
    cast: 'same',
    style: 'any',
    place: 'any',
    format: 'same',
    orientation: 'any',
    length: 'any',
    sound: 'any',
    popularity: 'any',
    explore: 0.25,
  },
  'same-creator': {
    preset: 'same-creator',
    creator: 'same',
    cast: 'any',
    style: 'any',
    place: 'any',
    format: 'any',
    orientation: 'any',
    length: 'any',
    sound: 'any',
    popularity: 'any',
    explore: 0.2,
  },
  'same-mood': {
    preset: 'same-mood',
    creator: 'different',
    cast: 'any',
    style: 'same',
    place: 'different',
    format: 'any',
    orientation: 'any',
    length: 'same',
    sound: 'same',
    popularity: 'any',
    explore: 0.45,
  },
  surprise: {
    preset: 'surprise',
    creator: 'different',
    cast: 'any',
    style: 'any',
    place: 'different',
    format: 'any',
    orientation: 'any',
    length: 'any',
    sound: 'any',
    popularity: 'hidden-gems',
    explore: 0.85,
  },
};

export function applyPreset(current: SuggestOptions, preset: SuggestPresetId): SuggestOptions {
  return {
    ...DEFAULT_SUGGEST_OPTIONS,
    tagRules: current.tagRules,
    fuzzyTags: current.fuzzyTags,
    fuzzyByTag: current.fuzzyByTag,
    ...PRESET_OPTIONS[preset],
    preset,
  };
}

export function emptyFeedback(): SuggestFeedback {
  return {
    likedIds: [],
    dislikedIds: [],
    boostTags: {},
    dampenTags: {},
    boostCreators: {},
    dampenCreators: {},
    boostSubs: {},
    dampenSubs: {},
  };
}

// ============================================================================
// Non-negotiable safety blocklist (split in contentSafety.ts, re-exported here)
// ============================================================================
export { isBlockedBySafetyGuard, isConfirmedDrawnOr3D, isUnsafeText, sanitizeSearchTerms };

// ============================================================================
// Tag normalization, filler down-weighting, and adult-aware inference
// ============================================================================
const FILLER_TAGS = new Set([
  'adult', 'nsfw', 'xxx', 'porn', 'sex', 'sexy', 'hot', 'nude', 'naked', 'erotic',
  'video', 'gif', 'gifs', 'redgifs', 'hd', '4k', 'sound', 'audio', 'oc', 'verified',
  'onlyfans', 'fansly', 'creator', 'model', 'girl', 'woman', 'babe', 'chick', 'cute',
  'pretty', 'beautiful', 'gorgeous', 'amazing', 'perfect', 'best', 'new', 'viral',
  'trending', 'subscribe', 'follow', 'free', 'full', 'preview', 'clip', 'teaser',
]);

const TITLE_STOPWORDS = new Set([
  ...FILLER_TAGS,
  'the', 'and', 'for', 'with', 'you', 'your', 'this', 'that', 'from', 'have', 'just',
  'like', 'would', 'could', 'should', 'what', 'when', 'where', 'here', 'there', 'they',
  'them', 'their', 'mine', 'into', 'over', 'under', 'more', 'most', 'some', 'very',
  'really', 'want', 'wanna', 'need', 'love', 'rate', 'honest', 'think', 'tell', 'comment',
  'click', 'link', 'bio', 'profile', 'page', 'check', 'post', 'posting', 'today', 'night',
  'morning', 'tonight', 'first', 'time', 'little', 'back', 'make', 'made', 'take', 'give',
  'come', 'going', 'been', 'being', 'does', 'dont', 'cant', 'wont', 'still', 'always',
  'never', 'ever', 'ready', 'please', 'hope', 'enjoy', 'watching', 'watch', 'look', 'looking',
  'feel', 'feeling', 'good', 'great', 'nice', 'wait', 'until', 'about', 'after', 'before',
  'not', 'but', 'are', 'was', 'were', 'has', 'had', 'his', 'her', 'she', 'him', 'who', 'why', 'how', 'can', 'all', 'any', 'our', 'out', 'off', 'too', 'than', 'then',
]);

const CAST_TAGS: Record<'solo' | 'couple' | 'group', Set<string>> = {
  solo: new Set(['solo', 'masturbation', 'fingering', 'dildo', 'vibrator', 'toy', 'toys', 'selfie', 'striptease', 'dancing', 'tease', 'solo female', 'solo male']),
  couple: new Set(['couple', 'boyfriend', 'girlfriend', 'husband', 'wife', 'bf', 'gf', 'pov', 'blowjob', 'doggy', 'doggystyle', 'cowgirl', 'missionary', 'riding', 'creampie', 'facial', 'handjob', 'footjob', 'titjob', 'anal', 'lesbian', 'straight', 'bg', 'b/g', 'gg', 'g/g']),
  group: new Set(['threesome', 'foursome', 'orgy', 'gangbang', 'group', 'ffm', 'mmf', 'mfm', 'fmf', 'dp', 'double penetration', 'swingers', 'cuckold', 'hotwife', 'bukkake']),
};

const STYLE_TAGS: Record<'amateur' | 'professional', Set<string>> = {
  amateur: new Set(['amateur', 'homemade', 'real', 'oc', 'verified amateur', 'gonewild', 'selfie', 'bedroom', 'couple', 'raw', 'natural', 'college', 'dorm', 'phone', 'vertical', 'candid']),
  professional: new Set(['pornstar', 'studio', 'professional', 'pro', 'brazzers', 'blacked', 'vixen', 'tushy', 'deeper', 'naughty america', 'bangbros', '4k', 'cinematic', 'production', 'actress']),
};

const MOOD_KEYWORDS: Record<string, string[]> = {
  sensual: ['sensual', 'romantic', 'passionate', 'intimate', 'softcore', 'slow', 'gentle', 'kissing', 'making love', 'aesthetic', 'artistic', 'boudoir'],
  intense: ['hardcore', 'rough', 'deepthroat', 'gagging', 'fast', 'pounding', 'intense', 'wild', 'sloppy', 'choking', 'spanking', 'bdsm', 'dom', 'sub'],
  playful: ['playful', 'funny', 'cute', 'cosplay', 'nerdy', 'gamer', 'silly', 'dancing', 'jiggle', 'bounce', 'wink', 'smile'],
  tease: ['tease', 'striptease', 'lingerie', 'bikini', 'onoff', 'reveal', 'strip', 'braless', 'panties', 'stockings', 'fishnets', 'undressing'],
  pov: ['pov', 'first person', 'eye contact', 'joi', 'dirty talk', 'talking', 'whisper', 'asmr'],
};

export function normalizeTag(raw: string): string {
  return String(raw || '')
    .toLowerCase()
    .replace(/^#+/, '')
    .replace(/[_]+/g, ' ')
    .replace(/[^a-z0-9\s+-]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export function isTagFuzzy(options: Pick<SuggestOptions, 'fuzzyTags' | 'fuzzyByTag'>, tag: string): boolean {
  return options.fuzzyByTag?.[normalizeTag(tag)] ?? options.fuzzyTags !== false;
}

/** One key for all spellings and forms: "Omni-Man", "omni_man" and "omnimans" are the same tag. */
const tagKey = (tag: string) => squash(stem(squash(tag)));

/** Whether a tag is among the tags of a post or in its text. */
export function hasTag(tag: string, tags: Set<string>, text: string, fuzzy: boolean): boolean {
  if (tags.has(tag)) return true;
  if (!fuzzy) return ` ${text} `.includes(` ${tag} `);
  const key = tagKey(tag);
  // A short tag is part of too many other words: "art" is not in "party"
  if (squash(tag).length < 5) {
    if (` ${text} `.includes(` ${tag} `) || text.split(/[\s+-]+/).some((w) => w && tagKey(w) === key)) return true;
  } else if (containsLoosely(text, tag)) return true;
  for (const t of tags) if (tagKey(t) === key || nearestWord(t, tag)) return true;
  return nearestWord(text, tag) !== null;
}

export function tagRarityWeight(tag: string, category?: TagCategory): number {
  return computeTagRarityWeight(tag, category);
}

function splitSubredditName(sub: string, confirmedDrawn = false): string[] {
  if (!sub) return [];
  const clean = sub.replace(/^r\//i, '');
  if (clean.toLowerCase() === 'redgifs' || clean.toLowerCase() === 'rule34') return [];
  // Split camelCase, underscores, hyphens
  const spaced = clean
    .replace(/([a-z])([A-Z])/g, '$1 $2')
    .replace(/[_-]+/g, ' ')
    .toLowerCase();
  const whole = normalizeTag(spaced);
  const parts = spaced
    .split(/\s+/)
    .map((w) => normalizeTag(w))
    .filter((w) => w.length >= 3 && !TITLE_STOPWORDS.has(w) && !isUnsafeText(w, { confirmedDrawnOr3D: confirmedDrawn }));
  const out = new Set<string>();
  if (whole && !FILLER_TAGS.has(whole) && !isUnsafeText(whole, { confirmedDrawnOr3D: confirmedDrawn })) out.add(whole);
  for (const p of parts) out.add(p);
  return [...out];
}

function extractTitleTags(title: string, flair?: string, confirmedDrawn = false): string[] {
  const out = new Set<string>();
  if (flair) {
    const nf = normalizeTag(flair);
    if (nf && nf.length >= 2 && nf.length <= 28 && !TITLE_STOPWORDS.has(nf) && !isUnsafeText(nf, { confirmedDrawnOr3D: confirmedDrawn })) {
      out.add(nf);
    }
  }
  const words = normalizeTag(title).split(/\s+/);
  for (const w of words) {
    if (w.length >= 3 && w.length <= 24 && !/^\d+$/.test(w) && !TITLE_STOPWORDS.has(w) && !isUnsafeText(w, { confirmedDrawnOr3D: confirmedDrawn })) {
      out.add(w);
    }
  }
  return [...out].slice(0, 10);
}

export function getPostTagsAndNiches(post: RedditPost): { tags: string[]; niches: string[]; views?: number; uploader?: string } {
  const confirmedDrawn = isConfirmedDrawnOr3D(post);
  const facts = post.video?.redgifsId ? factsOfVideo(post.video.redgifsId) : undefined;
  const rawTags = [
    ...(post.redgifsTags || []),
    ...(facts?.tags || []),
    ...(post.typedTags?.map((t) => t.name) || []),
  ];
  const rawNiches = [...(post.redgifsNiches || []), ...(facts?.niches || [])];
  const tagSet = new Set<string>();
  for (const t of rawTags) {
    const nt = normalizeTag(t);
    if (nt && !isUnsafeText(nt, { confirmedDrawnOr3D: confirmedDrawn })) tagSet.add(nt);
  }
  const nicheSet = new Set<string>();
  for (const n of rawNiches) {
    const nn = normalizeTag(n);
    if (nn && !isUnsafeText(nn, { confirmedDrawnOr3D: confirmedDrawn })) nicheSet.add(nn);
  }
  return {
    tags: [...tagSet],
    niches: [...nicheSet],
    views: post.redgifsViews ?? facts?.views,
    uploader: facts?.user || (post.origin ? post.author : undefined),
  };
}

export function getPostOrientation(post: RedditPost): 'vertical' | 'horizontal' | 'square' | null {
  const w = post.video?.width || post.imageWidth || post.gallery?.[0]?.width || 0;
  const h = post.video?.height || post.imageHeight || post.gallery?.[0]?.height || 0;
  if (!w || !h) return null;
  const ratio = w / h;
  if (ratio < 0.85) return 'vertical';
  if (ratio > 1.18) return 'horizontal';
  return 'square';
}

export function getPostLengthBucket(post: RedditPost): 'short' | 'medium' | 'long' | null {
  const sec = videoLength(post);
  if (sec === null) return null;
  if (sec < 15) return 'short';
  if (sec <= 45) return 'medium';
  return 'long';
}

export function getPostPopularity(post: RedditPost): 'popular' | 'hidden-gems' | 'mid' {
  if (post.origin === 'redgifs') {
    const views = post.redgifsViews ?? factsOfVideo(post.video?.redgifsId)?.views ?? 0;
    const likes = post.score || 0;
    if (likes >= 1500 || views >= 150_000) return 'popular';
    if (likes < 250 && views < 25_000) return 'hidden-gems';
    return 'mid';
  }
  if (post.score >= 1200) return 'popular';
  if (post.score < 220) return 'hidden-gems';
  return 'mid';
}

function inferCast(tags: string[], text: string): 'solo' | 'couple' | 'group' | null {
  const bag = new Set([...tags, ...normalizeTag(text).split(/\s+/)]);
  for (const t of CAST_TAGS.group) if (bag.has(t)) return 'group';
  for (const t of CAST_TAGS.couple) if (bag.has(t)) return 'couple';
  for (const t of CAST_TAGS.solo) if (bag.has(t)) return 'solo';
  return null;
}

function inferStyle(tags: string[], text: string): 'amateur' | 'professional' | null {
  const bag = new Set([...tags, ...normalizeTag(text).split(/\s+/)]);
  let am = 0;
  let pro = 0;
  for (const t of STYLE_TAGS.amateur) if (bag.has(t)) am += 1;
  for (const t of STYLE_TAGS.professional) if (bag.has(t)) pro += 1;
  if (am > pro) return 'amateur';
  if (pro > am) return 'professional';
  return null;
}

function inferMoods(tags: string[], text: string): string[] {
  const combined = ` ${tags.join(' ')} ${normalizeTag(text)} `;
  const out: string[] = [];
  for (const [mood, words] of Object.entries(MOOD_KEYWORDS)) {
    if (words.some((w) => combined.includes(` ${w} `) || tags.includes(w))) {
      out.push(mood);
    }
  }
  return out;
}

export function extractContentProfile(post: RedditPost): ContentProfile {
  const confirmedDrawn = isConfirmedDrawnOr3D(post);
  const { tags: rgTags, niches, uploader } = getPostTagsAndNiches(post);
  const tagWeights: Record<string, number> = {};
  const tagCategories: Record<string, TagCategory> = {};
  const artists = new Set<string>();
  const characters = new Set<string>();
  const series = new Set<string>();

  // 0. Categorised tags from booru/Rule34 sources (artist > character > series > specific general)
  if (post.typedTags && post.typedTags.length > 0) {
    recordRuntimeTagCounts(post.typedTags);
    for (const entry of post.typedTags) {
      const nt = normalizeTag(entry.name);
      if (!nt || isUnsafeText(nt, { confirmedDrawnOr3D: confirmedDrawn })) continue;
      tagCategories[nt] = entry.category;
      if (entry.category === 'artist') artists.add(nt);
      else if (entry.category === 'character') characters.add(nt);
      else if (entry.category === 'series') series.add(nt);
      const w = tagRarityWeight(nt, entry.category);
      if (w > 0) tagWeights[nt] = Math.max(tagWeights[nt] || 0, w * 1.45);
    }
  }

  // 1. Primary signal: RedGIFs explicit tags (weighted by real rarity)
  for (const t of rgTags) {
    const cat = tagCategories[t];
    const w = tagRarityWeight(t, cat);
    if (w > 0) tagWeights[t] = Math.max(tagWeights[t] || 0, w * 1.4);
  }
  // Tags read from the picture say what is in it better than the title, but not as well as the uploader
  const pictureTags = sanitizeSearchTerms((post.pictureTags || []).map(normalizeTag), {
    confirmedDrawnOr3D: confirmedDrawn,
  });
  for (const t of pictureTags) {
    const w = Math.max(1.35, tagRarityWeight(t) * 1.15);
    tagWeights[t] = Math.max(tagWeights[t] || 0, Math.min(1.85, w));
  }
  // 1b. Structured title parsing: "Title (Series) [Artist]", "[SFM]", verified WD characters/series
  const parsedTitle = parseArtworkTitle(post.title);
  const verifiedSet = new Set(parsedTitle.verified);
  for (const a of parsedTitle.artists) {
    const nt = normalizeTag(a);
    if (!nt || isUnsafeText(nt, { confirmedDrawnOr3D: confirmedDrawn })) continue;
    artists.add(nt);
    tagCategories[nt] = 'artist';
    tagWeights[nt] = Math.max(tagWeights[nt] || 0, tagRarityWeight(nt, 'artist') * 1.15);
  }
  for (const c of parsedTitle.characters) {
    const nt = normalizeTag(c);
    if (!nt || isUnsafeText(nt, { confirmedDrawnOr3D: confirmedDrawn })) continue;
    characters.add(nt);
    tagCategories[nt] = 'character';
    const boost = verifiedSet.has(c) ? 1.3 : 0.95;
    tagWeights[nt] = Math.max(tagWeights[nt] || 0, tagRarityWeight(nt, 'character') * boost);
  }
  for (const s of parsedTitle.series) {
    const nt = normalizeTag(s);
    if (!nt || isUnsafeText(nt, { confirmedDrawnOr3D: confirmedDrawn })) continue;
    series.add(nt);
    tagCategories[nt] = 'series';
    const boost = verifiedSet.has(s) ? 1.25 : 0.9;
    tagWeights[nt] = Math.max(tagWeights[nt] || 0, tagRarityWeight(nt, 'series') * boost);
  }
  for (const fh of parsedTitle.formatHints) {
    const nt = normalizeTag(fh);
    if (!nt || isUnsafeText(nt, { confirmedDrawnOr3D: confirmedDrawn })) continue;
    tagWeights[nt] = Math.max(tagWeights[nt] || 0, tagRarityWeight(nt) * 1.1);
  }

  // 2. Niches are scored separately via sharedNiches; only mirror into tagWeights when explicit tags are absent
  if (rgTags.length === 0) {
    for (const n of niches) {
      const w = tagRarityWeight(n);
      if (w > 0) tagWeights[n] = Math.max(tagWeights[n] || 0, w * 1.15);
    }
  }
  // 3. Subreddit & flair inference (crucial for non-RedGIFs Reddit posts, useful supplement for RedGIFs)
  const subTags = splitSubredditName(post.subreddit, confirmedDrawn);
  const fallbackScale = rgTags.length >= 3 ? 0.55 : 1.05;
  for (const t of subTags) {
    const w = tagRarityWeight(t);
    if (w > 0) tagWeights[t] = Math.max(tagWeights[t] || 0, w * fallbackScale);
  }
  // 4. Title & flair fallback (kept secondary because adult titles rarely describe the clip)
  const titleScale = rgTags.length >= 2 ? 0.35 : 0.75;
  for (const t of extractTitleTags(post.title, post.flairText, confirmedDrawn)) {
    const w = tagRarityWeight(t);
    if (w > 0) tagWeights[t] = Math.max(tagWeights[t] || 0, w * titleScale);
  }

  const sortedTags = Object.entries(tagWeights)
    .sort((a, b) => b[1] - a[1])
    .map(([t]) => t)
    .slice(0, 16);

  const creators = new Set<string>();
  const cleanAuthor = (post.author || '').toLowerCase();
  if (cleanAuthor && cleanAuthor !== '[deleted]' && cleanAuthor !== 'automoderator' && cleanAuthor !== 'rule34') {
    creators.add(cleanAuthor);
  }
  if (uploader && uploader.toLowerCase() !== 'rule34') creators.add(uploader.toLowerCase());
  for (const a of artists) creators.add(a);

  const subreddits = post.origin ? [] : [post.subreddit.toLowerCase()];
  const fullText = `${post.subreddit} ${post.flairText || ''} ${post.title}`;
  const isVideo = post.mediaKind === 'video' || post.mediaKind === 'gif' || post.mediaKind === 'embed';

  return {
    tags: sortedTags,
    tagWeights,
    tagCategories,
    artists: [...artists],
    characters: [...characters],
    series: [...series],
    confirmedDrawnOr3D: confirmedDrawn,
    ...(pictureTags.length > 0 ? { pictureTags } : {}),
    niches,
    creators: [...creators],
    subreddits,
    cast: inferCast(sortedTags, fullText),
    style: inferStyle(sortedTags, fullText),
    moods: inferMoods(sortedTags, fullText),
    format: isVideo ? 'video' : 'image',
    orientation: getPostOrientation(post),
    lengthBucket: getPostLengthBucket(post),
    hasSound: hasSound(post),
    popularity: getPostPopularity(post),
    over18: Boolean(post.over18 || post.origin),
  };
}

export function buildMultiSeedProfile(posts: RedditPost[]): ContentProfile {
  if (posts.length === 0) {
    return {
      tags: [],
      tagWeights: {},
      niches: [],
      creators: [],
      subreddits: [],
      cast: null,
      style: null,
      moods: [],
      format: 'video',
      orientation: null,
      lengthBucket: null,
      hasSound: false,
      popularity: 'mid',
      over18: false,
    };
  }
  if (posts.length === 1) return extractContentProfile(posts[0]);

  const profiles = posts.map(extractContentProfile);
  const tagCounts = new Map<string, { count: number; weightSum: number }>();
  const nicheCounts = new Map<string, number>();
  const creatorCounts = new Map<string, number>();
  const subCounts = new Map<string, number>();
  const moodCounts = new Map<string, number>();

  for (const p of profiles) {
    for (const [t, w] of Object.entries(p.tagWeights)) {
      const prev = tagCounts.get(t) || { count: 0, weightSum: 0 };
      tagCounts.set(t, { count: prev.count + 1, weightSum: prev.weightSum + w });
    }
    for (const n of p.niches) nicheCounts.set(n, (nicheCounts.get(n) || 0) + 1);
    for (const c of p.creators) creatorCounts.set(c, (creatorCounts.get(c) || 0) + 1);
    for (const s of p.subreddits) subCounts.set(s, (subCounts.get(s) || 0) + 1);
    for (const m of p.moods) moodCounts.set(m, (moodCounts.get(m) || 0) + 1);
  }

  // Tags shared by >=2 seeds get a strong intersection boost
  const tagWeights: Record<string, number> = {};
  for (const [t, info] of tagCounts.entries()) {
    const overlapMultiplier = info.count >= 2 ? 1 + (info.count - 1) * 0.85 : 0.45;
    tagWeights[t] = (info.weightSum / posts.length) * overlapMultiplier;
  }

  const tags = Object.entries(tagWeights)
    .sort((a, b) => b[1] - a[1])
    .map(([t]) => t)
    .slice(0, 14);

  const sharedTags = [...tagCounts.entries()]
    .filter(([, info]) => info.count >= 2)
    .sort((a, b) => b[1].count - a[1].count || b[1].weightSum - a[1].weightSum)
    .map(([t]) => t);

  const niches = [...nicheCounts.entries()].sort((a, b) => b[1] - a[1]).map(([n]) => n);
  const creators = [...creatorCounts.entries()].sort((a, b) => b[1] - a[1]).map(([c]) => c);
  const subreddits = [...subCounts.entries()].sort((a, b) => b[1] - a[1]).map(([s]) => s);
  const moods = [...moodCounts.entries()].sort((a, b) => b[1] - a[1]).map(([m]) => m);

  const majority = <T extends string>(vals: Array<T | null>): T | null => {
    const counts = new Map<T, number>();
    for (const v of vals) if (v) counts.set(v, (counts.get(v) || 0) + 1);
    const best = [...counts.entries()].sort((a, b) => b[1] - a[1])[0];
    return best ? best[0] : null;
  };

  const parts: string[] = [];
  if (sharedTags.length > 0) parts.push(`Common tags: ${sharedTags.slice(0, 4).join(', ')}`);
  if (niches.length > 0 && nicheCounts.get(niches[0])! >= 2) parts.push(`shared niche: ${niches[0]}`);
  if (subreddits.length > 0 && subCounts.get(subreddits[0])! >= 2) parts.push(`r/${subreddits[0]}`);
  const commonalitySummary =
    parts.length > 0
      ? `Finding what these ${posts.length} posts share — ${parts.join(' · ')}`
      : `Blending traits from ${posts.length} selected posts`;

  const videoCount = profiles.filter((p) => p.format === 'video').length;
  const soundCount = profiles.filter((p) => p.hasSound).length;

  const pictureTags = [...new Set(profiles.flatMap((p) => p.pictureTags || []))];
  const artists = [...new Set(profiles.flatMap((p) => p.artists || []))];
  const characters = [...new Set(profiles.flatMap((p) => p.characters || []))];
  const series = [...new Set(profiles.flatMap((p) => p.series || []))];
  const tagCategories: Record<string, TagCategory> = {};
  for (const p of profiles) {
    if (p.tagCategories) Object.assign(tagCategories, p.tagCategories);
  }

  return {
    tags,
    tagWeights,
    tagCategories,
    artists,
    characters,
    series,
    confirmedDrawnOr3D: profiles.some((p) => p.confirmedDrawnOr3D),
    ...(pictureTags.length > 0 ? { pictureTags } : {}),
    niches,
    creators,
    subreddits,
    cast: majority(profiles.map((p) => p.cast)),
    style: majority(profiles.map((p) => p.style)),
    moods,
    format: videoCount >= posts.length / 2 ? 'video' : 'image',
    orientation: majority(profiles.map((p) => p.orientation)),
    lengthBucket: majority(profiles.map((p) => p.lengthBucket)),
    hasSound: soundCount >= posts.length / 2,
    popularity: 'mid',
    over18: profiles.some((p) => p.over18),
    commonalitySummary,
  };
}

// ============================================================================
// Cross-platform deduplication & metadata merge
// ============================================================================
function canonicalPostKey(post: RedditPost): string {
  const rgId = post.video?.redgifsId?.toLowerCase() || (post.origin === 'redgifs' ? post.id.replace(/^rg_/, '').toLowerCase() : '');
  if (rgId) return `rg:${rgId}`;
  const cleanUrl = (post.url || '')
    .toLowerCase()
    .replace(/^https?:\/\/(www\.)?/, '')
    .replace(/[?#].*$/, '')
    .replace(/\/+$/, '');
  if (cleanUrl && !cleanUrl.includes('reddit.com/r/')) return `url:${cleanUrl}`;
  return `id:${post.fullName}`;
}

export function dedupeCrossPlatform(posts: RedditPost[], excludeIds: Set<string> = new Set()): RedditPost[] {
  const excludeRgIds = new Set<string>();
  for (const id of excludeIds) {
    if (id.startsWith('rg_')) excludeRgIds.add(id.slice(3).toLowerCase());
  }

  const byKey = new Map<string, RedditPost>();
  for (const post of posts) {
    if (!post || excludeIds.has(post.fullName) || excludeIds.has(post.id)) continue;
    if (isBlockedBySafetyGuard(post)) continue;
    const rgId = post.video?.redgifsId?.toLowerCase() || (post.origin === 'redgifs' ? post.id.replace(/^rg_/, '').toLowerCase() : '');
    if (rgId && excludeRgIds.has(rgId)) continue;

    const key = canonicalPostKey(post);
    const existing = byKey.get(key);
    if (!existing) {
      byKey.set(key, post);
      continue;
    }
    // Prefer Reddit post as base (keeps subreddit/comments) while enriching with RedGIFs tags/niches/views
    const mergedTags = Array.from(new Set([...(existing.redgifsTags || []), ...(post.redgifsTags || [])]));
    const mergedNiches = Array.from(new Set([...(existing.redgifsNiches || []), ...(post.redgifsNiches || [])]));
    const mergedViews = existing.redgifsViews ?? post.redgifsViews;
    const base = existing.origin && !post.origin ? post : existing;
    byKey.set(key, {
      ...base,
      ...(mergedTags.length > 0 ? { redgifsTags: mergedTags } : {}),
      ...(mergedNiches.length > 0 ? { redgifsNiches: mergedNiches } : {}),
      ...(mergedViews !== undefined ? { redgifsViews: mergedViews } : {}),
    });
  }
  return [...byKey.values()];
}

// ============================================================================
// Candidate scoring, hard constraints, honest reasons, & diversity re-ranking
// ============================================================================
function matchesHardConstraints(
  cand: RedditPost,
  candProfile: ContentProfile,
  seed: ContentProfile,
  options: SuggestOptions,
  feedback: SuggestFeedback,
  taste?: TasteTieBreaker,
): boolean {
  if (isBlockedBySafetyGuard(cand)) return false;
  if (feedback.dislikedIds.includes(cand.fullName)) return false;

  // Never suggest extreme-tagged drawn/3D posts by accident unless seed, rules, or likes ask for them
  const requestedTags = Object.entries(options.tagRules)
    .filter(([, rule]) => rule === 'must' || rule === 'like')
    .map(([t]) => t);
  const likedTags = [
    ...Object.keys(feedback.boostTags),
    ...Object.keys(taste?.tags || {}),
  ];
  if (
    !isExtremePostAllowed(cand, {
      seedTags: seed.tags,
      requestedTags,
      likedTags,
    })
  ) {
    return false;
  }

  const candTagSet = new Set([
    ...candProfile.tags,
    ...candProfile.niches,
    ...candProfile.subreddits,
  ]);
  const candText = normalizeTag(`${cand.title} ${cand.subreddit} ${cand.flairText || ''}`);

  // Must-have & avoid; tags that are only nice to have count in the score
  const mustRules: string[] = [];
  for (const [rawTag, rule] of Object.entries(options.tagRules)) {
    const tag = normalizeTag(rawTag);
    if (!tag) continue;
    if (rule === 'like') continue;
    const found = hasTag(tag, candTagSet, candText, isTagFuzzy(options, tag));
    if (rule === 'avoid' && found) return false;
    if (rule === 'must') {
      mustRules.push(tag);
      if (!options.relaxMustTags && !found) return false;
    }
  }
  if (options.relaxMustTags && mustRules.length >= 2) {
    const anyMustMatched = mustRules.some((tag) =>
      hasTag(tag, candTagSet, candText, isTagFuzzy(options, tag)),
    );
    if (!anyMustMatched) return false;
  } else if (options.relaxMustTags && mustRules.length === 1) {
    if (!hasTag(mustRules[0], candTagSet, candText, isTagFuzzy(options, mustRules[0]))) return false;
  }

  // Creator constraint
  const sameCreator = candProfile.creators.some((c) => seed.creators.includes(c));
  if (options.creator === 'same' && seed.creators.length > 0 && !sameCreator) return false;
  if (options.creator === 'different' && sameCreator) return false;

  // Place constraint (same/different subreddit or niche)
  const samePlace =
    candProfile.subreddits.some((s) => seed.subreddits.includes(s)) ||
    candProfile.niches.some((n) => seed.niches.includes(n));
  if (options.place === 'same' && (seed.subreddits.length > 0 || seed.niches.length > 0) && !samePlace) return false;
  if (options.place === 'different' && samePlace) return false;

  // Format constraint
  if (options.format === 'video' && candProfile.format !== 'video') return false;
  if (options.format === 'image' && candProfile.format !== 'image') return false;
  if (options.format === 'same' && candProfile.format !== seed.format) return false;
  if (options.format === 'different' && candProfile.format === seed.format) return false;

  // Orientation constraint (only filter when orientation is known)
  if (options.orientation !== 'any' && candProfile.orientation) {
    if (options.orientation === 'vertical' && candProfile.orientation !== 'vertical') return false;
    if (options.orientation === 'horizontal' && candProfile.orientation !== 'horizontal') return false;
    if (options.orientation === 'same' && seed.orientation && candProfile.orientation !== seed.orientation) return false;
    if (options.orientation === 'different' && seed.orientation && candProfile.orientation === seed.orientation) return false;
  }

  // Cast constraint (soft-strict: only reject if explicit conflict or strict category chosen)
  if (options.cast !== 'any') {
    const targetCast =
      options.cast === 'same' ? seed.cast : options.cast === 'different' ? null : options.cast;
    if (targetCast && candProfile.cast && candProfile.cast !== targetCast) return false;
    if (options.cast === 'different' && seed.cast && candProfile.cast === seed.cast) return false;
  }

  // Style constraint
  if (options.style !== 'any') {
    const targetStyle =
      options.style === 'same' ? seed.style : options.style === 'different' ? null : options.style;
    if (targetStyle && candProfile.style && candProfile.style !== targetStyle) return false;
    if (options.style === 'different' && seed.style && candProfile.style === seed.style) return false;
  }

  // Length constraint (for videos with known duration)
  if (options.length !== 'any' && candProfile.lengthBucket) {
    const targetLen =
      options.length === 'same' ? seed.lengthBucket : options.length === 'different' ? null : options.length;
    if (targetLen && candProfile.lengthBucket !== targetLen) return false;
    if (options.length === 'different' && seed.lengthBucket && candProfile.lengthBucket === seed.lengthBucket) return false;
  }

  // Sound constraint
  if (options.sound === 'with-sound' && !candProfile.hasSound) return false;
  if (options.sound === 'silent' && candProfile.hasSound) return false;
  if (options.sound === 'same' && candProfile.hasSound !== seed.hasSound) return false;

  return true;
}

const LIKED_TAG_PULL = 3.4;

const seedKeys = new WeakMap<ContentProfile, Map<string, string>>();
function seedKeysOf(seed: ContentProfile): Map<string, string> {
  let keys = seedKeys.get(seed);
  if (!keys) {
    keys = new Map(Object.keys(seed.tagWeights).filter((t) => seed.tagWeights[t]).map((t) => [tagKey(t), t]));
    seedKeys.set(seed, keys);
  }
  return keys;
}

/** A tag in all its spellings as one question, or null when there is only one or it is not safe to ask. */
function allSpellings(tag: string): string | null {
  const ways = tag.includes(' ') ? [`"${tag}"`, squash(tag)] : spellings(tag);
  if (ways.length < 2 || isUnsafeText(tag) || ways.some((w) => isUnsafeText(w.replace(/"/g, '')))) return null;
  return `(${ways.join(' OR ')})`;
}

export function scoreCandidate(
  cand: RedditPost,
  seed: ContentProfile,
  options: SuggestOptions,
  feedback: SuggestFeedback,
  relatedSubs: Set<string>,
  taste?: TasteTieBreaker,
): ScoredCandidate | null {
  const candProfile = extractContentProfile(cand);
  if (!matchesHardConstraints(cand, candProfile, seed, options, feedback, taste)) {
    return null;
  }

  const explore = Math.max(0, Math.min(1, options.explore));
  let contentScore = 0;

  // 1. Tag overlap weighted by real tag rarity + cross-platform synonym matching
  const sharedTags: string[] = [];
  const seedByCanonical = new Map<string, string>();
  for (const st of Object.keys(seed.tagWeights)) {
    if (!seed.tagWeights[st]) continue;
    const can = canonicalizeTag(st);
    if (can && !seedByCanonical.has(can)) seedByCanonical.set(can, st);
  }

  for (const tag of candProfile.tags) {
    const directW = seed.tagWeights[tag];
    if (directW) {
      sharedTags.push(tag);
      const rarity = tagRarityWeight(tag, seed.tagCategories?.[tag] || candProfile.tagCategories?.[tag]);
      contentScore += directW * rarity * (1.8 - explore * 0.55);
      continue;
    }
    const can = canonicalizeTag(tag);
    const synSeedTag = can ? seedByCanonical.get(can) : undefined;
    if (synSeedTag && !sharedTags.includes(synSeedTag)) {
      sharedTags.push(synSeedTag);
      const rarity = tagRarityWeight(synSeedTag, seed.tagCategories?.[synSeedTag]);
      contentScore += seed.tagWeights[synSeedTag] * rarity * (1.8 - explore * 0.55) * 0.95;
    }
  }

  // Strong entity bonuses for artist, character, and series matches
  const sharedArtists = (candProfile.artists || []).filter((a) => (seed.artists || []).includes(a));
  const sharedChars = (candProfile.characters || []).filter((c) => (seed.characters || []).includes(c));
  const sharedSeries = (candProfile.series || []).filter((s) => (seed.series || []).includes(s));
  if (sharedArtists.length > 0 && options.creator !== 'different') {
    contentScore += sharedArtists.length * (options.creator === 'same' ? 4.5 : Math.max(1.2, 3.0 - explore * 1.4));
  }
  if (sharedChars.length > 0) {
    contentScore += sharedChars.length * (3.2 - explore * 0.8);
  }
  if (sharedSeries.length > 0) {
    contentScore += sharedSeries.length * (2.2 - explore * 0.5);
  }

  // Tags the user would like to see pull harder than any single tag of the seed
  const mustTagsList = Object.keys(options.tagRules).filter((t) => options.tagRules[t] === 'must').map(normalizeTag).filter(Boolean);
  const likedTags = Object.keys(options.tagRules).filter((t) => options.tagRules[t] === 'like').map(normalizeTag).filter(Boolean);
  const seedTagSet = new Set(Object.keys(seed.tagWeights));
  const loose = options.fuzzyTags !== false || Object.values(options.fuzzyByTag || {}).some(Boolean);
  const matchedMustTags: string[] = [];
  if (mustTagsList.length > 0 || likedTags.length > 0 || loose) {
    const own = new Set([...candProfile.tags, ...candProfile.niches, ...candProfile.subreddits]);
    const text = normalizeTag(`${cand.title} ${cand.subreddit} ${cand.flairText || ''}`);
    if (options.relaxMustTags && mustTagsList.length >= 2) {
      for (const tag of mustTagsList) {
        if (hasTag(tag, own, text, isTagFuzzy(options, tag))) {
          matchedMustTags.push(tag);
          contentScore += 8.0;
          if (!sharedTags.includes(tag)) sharedTags.unshift(tag);
        }
      }
    }
    for (const tag of likedTags) {
      if (!hasTag(tag, own, text, isTagFuzzy(options, tag))) continue;
      contentScore += LIKED_TAG_PULL;
      if (!sharedTags.includes(tag)) sharedTags.unshift(tag);
    }
    // A tag of the seed in another spelling counts almost as much as the same one
    if (loose) {
      const keys = seedKeysOf(seed);
      for (const tag of candProfile.tags) {
        if (seedTagSet.has(tag)) continue;
        const same = keys.get(tagKey(tag));
        if (!same || sharedTags.includes(same) || !isTagFuzzy(options, same)) continue;
        sharedTags.push(same);
        contentScore += seed.tagWeights[same] * tagRarityWeight(same) * (1.8 - explore * 0.55) * 0.9;
      }
    }
  }

  // 2. Shared niches
  const sharedNiches = candProfile.niches.filter((n) => seed.niches.includes(n));
  contentScore += sharedNiches.length * (2.2 - explore * 0.5);

  // 3. Creator match
  const sameCreator = candProfile.creators.some((c) => seed.creators.includes(c));
  if (sameCreator) {
    if (options.creator === 'same') contentScore += 5.0;
    else contentScore += Math.max(0.3, 1.5 - explore * 1.4);
  }

  // 4. Community / related subreddits
  const sameSub = candProfile.subreddits.some((s) => seed.subreddits.includes(s));
  const isRelatedSub = candProfile.subreddits.some((s) => relatedSubs.has(s));
  if (sameSub) {
    contentScore += options.place === 'same' ? 2.5 : Math.max(0.2, 1.3 - explore * 1.2);
  } else if (isRelatedSub) {
    contentScore += 1.4 + explore * 0.8;
  }

  // 5. Cast, Style, Mood, Format, Length, Sound alignment
  if (seed.cast && candProfile.cast === seed.cast && options.cast !== 'different') contentScore += 1.1;
  if (seed.style && candProfile.style === seed.style && options.style !== 'different') contentScore += 1.0;
  const sharedMoods = candProfile.moods.filter((m) => seed.moods.includes(m));
  if (sharedMoods.length > 0) {
    contentScore += sharedMoods.length * (options.preset === 'same-mood' ? 2.4 : 0.9);
  }
  if (candProfile.format === seed.format && options.format !== 'different') contentScore += 0.5;
  if (seed.orientation && candProfile.orientation === seed.orientation && options.orientation !== 'different') contentScore += 0.4;
  if (seed.lengthBucket && candProfile.lengthBucket === seed.lengthBucket && options.length !== 'different') contentScore += 0.45;
  if (candProfile.hasSound === seed.hasSound) contentScore += 0.35;

  // 6. Popularity preference
  if (options.popularity === 'popular') {
    if (candProfile.popularity === 'popular') contentScore += 2.2;
    else if (candProfile.popularity === 'hidden-gems') contentScore -= 1.0;
  } else if (options.popularity === 'hidden-gems') {
    if (candProfile.popularity === 'hidden-gems') contentScore += 2.2;
    else if (candProfile.popularity === 'popular') contentScore -= 1.1;
  } else if (explore > 0.6 && candProfile.popularity === 'hidden-gems') {
    contentScore += 0.8;
  }

  // 7. Live session feedback ("More of this" / "Less of this")
  for (const tag of candProfile.tags) {
    if (feedback.boostTags[tag]) contentScore += Math.min(2.5, feedback.boostTags[tag] * 0.9);
    if (feedback.dampenTags[tag]) contentScore -= Math.min(3.5, feedback.dampenTags[tag] * 1.2);
  }
  for (const c of candProfile.creators) {
    if (feedback.boostCreators[c]) contentScore += Math.min(2.0, feedback.boostCreators[c] * 1.1);
    if (feedback.dampenCreators[c]) contentScore -= Math.min(3.0, feedback.dampenCreators[c] * 1.4);
  }
  for (const s of candProfile.subreddits) {
    if (feedback.boostSubs[s]) contentScore += Math.min(1.5, feedback.boostSubs[s] * 0.7);
    if (feedback.dampenSubs[s]) contentScore -= Math.min(2.5, feedback.dampenSubs[s] * 1.0);
  }

  // 8. Taste tie-breaker ONLY: tightly capped so habitual favorites never take over
  let tasteTieBreaker = 0;
  if (taste) {
    for (const s of candProfile.subreddits) {
      if (taste.subs?.[s]) tasteTieBreaker += Math.min(0.25, taste.subs[s] * 0.05);
    }
    for (const c of candProfile.creators) {
      if (taste.creators?.[c]) tasteTieBreaker += Math.min(0.25, taste.creators[c] * 0.05);
    }
    for (const t of candProfile.tags) {
      if (taste.tags?.[t]) tasteTieBreaker += Math.min(0.15, taste.tags[t] * 0.03);
    }
    tasteTieBreaker = Math.min(0.45, tasteTieBreaker);
  }

  // Slight deterministic jitter when adventurous is high so Surprise Me feels genuinely fresh
  const hashJitter = explore > 0.5 ? (((cand.id.charCodeAt(cand.id.length - 1) || 7) % 10) / 10) * explore * 0.6 : 0;

  const totalScore = contentScore + tasteTieBreaker + hashJitter;

  // Build an honest, specific reason
  const reasonParts: string[] = [];
  if (options.relaxMustTags && mustTagsList.length >= 2 && matchedMustTags.length > 0) {
    reasonParts.push(
      `Matches ${matchedMustTags.length}/${mustTagsList.length} required (${matchedMustTags.slice(0, 3).join(', ')})`,
    );
  }
  if (sharedTags.length >= 2) {
    const topRare = [...sharedTags].sort((a, b) => tagRarityWeight(b) - tagRarityWeight(a)).slice(0, 3);
    reasonParts.push(`Shares ${sharedTags.length} tags (${topRare.join(', ')})`);
  } else if (sharedTags.length === 1) {
    reasonParts.push(`Matches #${sharedTags[0]}`);
  }
  if (sharedNiches.length > 0) {
    reasonParts.push(`Same niche: ${sharedNiches[0]}`);
  }
  if (sameCreator) {
    reasonParts.push(`Same creator (${cand.author})`);
  } else if (sharedMoods.length > 0 && reasonParts.length < 2) {
    reasonParts.push(`Similar ${sharedMoods[0]} mood`);
  }
  if (isRelatedSub && !sameSub && reasonParts.length < 2) {
    reasonParts.push(`Related sub r/${cand.subreddit}`);
  } else if (sameSub && reasonParts.length === 0) {
    reasonParts.push(`From r/${cand.subreddit}`);
  }
  if (candProfile.popularity === 'hidden-gems' && (options.popularity === 'hidden-gems' || options.preset === 'surprise')) {
    reasonParts.push('Hidden gem');
  }
  if (reasonParts.length === 0) {
    reasonParts.push(
      cand.origin === 'rule34'
        ? 'Related Rule34 post'
        : cand.origin === 'redgifs'
          ? 'Related RedGIFs clip'
          : `Similar in r/${cand.subreddit}`,
    );
  }

  return {
    post: cand,
    score: totalScore,
    reason: reasonParts.slice(0, 2).join(' · '),
    sharedTags,
    sharedNiches,
  };
}

/** What the closest picture adds. Enough to pass posts that only share a few words of the title. */
const LOOK_PULL = 6;

export function rankCandidates(
  pool: RedditPost[],
  seed: ContentProfile,
  options: SuggestOptions,
  feedback: SuggestFeedback,
  relatedSubs: Set<string>,
  taste?: TasteTieBreaker,
  excludeIds: Set<string> = new Set(),
  /** Post -> how much its picture looks like the seed's, see lookStrengths. */
  looks?: ReadonlyMap<string, number>,
  /** Optional picture embeddings for near-duplicate removal (threshold default 0.93). */
  embeddings?: ReadonlyMap<string, Float32Array>,
  nearDupeThreshold = DEFAULT_NEAR_DUPE_COSINE,
): ScoredCandidate[] {
  const deduped = dedupeCrossPlatform(pool, excludeIds);
  const scored: ScoredCandidate[] = [];
  for (const post of deduped) {
    const res = scoreCandidate(post, seed, options, feedback, relatedSubs, taste);
    if (!res) continue;
    const look = looks?.get(post.fullName) || 0;
    res.score += look * LOOK_PULL;
    if (look >= 0.35) res.reason = `Looks alike · ${res.reason.split(' · ')[0]}`;
    scored.push(res);
  }
  scored.sort((a, b) => b.score - a.score);

  // Remove near-duplicates (same parent family or very high visual similarity), preserving comic pages
  const uniqueScored = dedupeNearDuplicates(scored, embeddings, nearDupeThreshold);

  // Balance similarity with variety: keep the top 3 closest results right at the top,
  // then enforce caps on repeats per creator/artist and subreddit.
  const capCreator = options.creator === 'same' ? 99 : 2;
  const capSub = options.place === 'same' ? 99 : 3;
  const result: ScoredCandidate[] = [];
  const deferred: ScoredCandidate[] = [];
  const creatorRun = new Map<string, number>();
  const subRun = new Map<string, number>();

  for (const item of uniqueScored) {
    const cKey = (item.post.author || '').toLowerCase();
    const sKey = (item.post.subreddit || '').toLowerCase();
    const cCount = creatorRun.get(cKey) || 0;
    const sCount = subRun.get(sKey) || 0;
    const isExternalPlace = sKey === 'redgifs' || sKey === 'rule34';
    const protectedTop = result.length < 3 && cCount < 2;
    if (!protectedTop && ((cKey && cKey !== 'rule34' && cCount >= capCreator) || (sKey && !isExternalPlace && sCount >= capSub))) {
      deferred.push(item);
      continue;
    }
    result.push(item);
    if (cKey && cKey !== 'rule34') creatorRun.set(cKey, cCount + 1);
    if (sKey && !isExternalPlace) subRun.set(sKey, sCount + 1);
  }
  return [...result, ...deferred];
}

export function applyFeedbackToState(
  feedback: SuggestFeedback,
  post: RedditPost,
  direction: 'more' | 'less',
): SuggestFeedback {
  const profile = extractContentProfile(post);
  const next: SuggestFeedback = {
    likedIds: feedback.likedIds.filter((id) => id !== post.fullName),
    dislikedIds: feedback.dislikedIds.filter((id) => id !== post.fullName),
    boostTags: { ...feedback.boostTags },
    dampenTags: { ...feedback.dampenTags },
    boostCreators: { ...feedback.boostCreators },
    dampenCreators: { ...feedback.dampenCreators },
    boostSubs: { ...feedback.boostSubs },
    dampenSubs: { ...feedback.dampenSubs },
  };
  if (direction === 'more') {
    next.likedIds.push(post.fullName);
    for (const t of profile.tags.slice(0, 6)) next.boostTags[t] = (next.boostTags[t] || 0) + 1;
    for (const c of profile.creators) next.boostCreators[c] = (next.boostCreators[c] || 0) + 1;
    for (const s of profile.subreddits) next.boostSubs[s] = (next.boostSubs[s] || 0) + 1;
  } else {
    next.dislikedIds.push(post.fullName);
    for (const t of profile.tags.slice(0, 5)) next.dampenTags[t] = (next.dampenTags[t] || 0) + 1;
    for (const c of profile.creators) next.dampenCreators[c] = (next.dampenCreators[c] || 0) + 1;
    for (const s of profile.subreddits) next.dampenSubs[s] = (next.dampenSubs[s] || 0) + 1;
  }
  return next;
}

// ============================================================================
// Search query planner (RedGIFs + Reddit in parallel)
// ============================================================================
export function buildSearchPlan(
  seed: ContentProfile,
  options: SuggestOptions,
  relatedSubs: string[] = [],
): SearchPlan {
  const safeOpts = { confirmedDrawnOr3D: Boolean(seed.confirmedDrawnOr3D) };
  const mustTags = sanitizeSearchTerms(
    Object.entries(options.tagRules)
      .filter(([, rule]) => rule === 'must')
      .map(([t]) => normalizeTag(t)),
    safeOpts,
  );
  const likedTags = sanitizeSearchTerms(
    Object.entries(options.tagRules)
      .filter(([, rule]) => rule === 'like')
      .map(([t]) => normalizeTag(t)),
    safeOpts,
  );
  const avoidSet = new Set(
    Object.entries(options.tagRules)
      .filter(([, rule]) => rule === 'avoid')
      .map(([t]) => normalizeTag(t)),
  );

  // Prioritize rare non-filler seed tags (artists, characters, series, specific themes) that are not avoided
  const rankedSeedTags = sanitizeSearchTerms(
    seed.tags
      .filter((t) => !avoidSet.has(t) && tagRarityWeight(t, seed.tagCategories?.[t]) >= 0.75)
      .sort((a, b) => (seed.tagWeights[b] || 0) - (seed.tagWeights[a] || 0)),
    safeOpts,
  );

  // Next to each tag that would be nice comes one of the seed, so the first questions ask for both together
  const mixed = likedTags.flatMap((t, i) => [t, rankedSeedTags[i]]).filter(Boolean);
  const primaryTags = Array.from(new Set([...mustTags, ...mixed, ...rankedSeedTags])).slice(0, 6);

  // Translate to RedGIFs vocabulary while deduplicating
  const rgTag = (t: string) => toRedgifsTag(t);
  const pushRgPair = (list: string[][], pair: string[]) => {
    const clean = Array.from(new Set(pair.map(rgTag).filter(Boolean)));
    if (clean.length === 0) return;
    const key = clean.join('|');
    if (!list.some((p) => p.join('|') === key)) list.push(clean);
  };

  // Build distinctive-first RedGIFs tag queries (strict pair first, then looser fallback)
  const redgifsTags: string[][] = [];
  if (primaryTags.length >= 2) {
    pushRgPair(redgifsTags, [primaryTags[0], primaryTags[1]]);
    if (primaryTags.length >= 3) {
      pushRgPair(redgifsTags, [primaryTags[0], primaryTags[2]]);
    }
    if (options.explore >= 0.45 && primaryTags.length >= 4) {
      pushRgPair(redgifsTags, [primaryTags[1], primaryTags[3]]);
    }
    pushRgPair(redgifsTags, [primaryTags[0]]);
  } else if (primaryTags.length === 1) {
    pushRgPair(redgifsTags, [primaryTags[0]]);
  }

  // Words of the title are rarely tags, so next to one of them a tag read from the picture finds nothing
  const seen = (seed.pictureTags || []).filter((t) => !avoidSet.has(t));
  if (seen.length > 0 && mustTags.length === 0 && likedTags.length === 0) {
    const seenQueries: string[][] = [];
    if (seen.length > 1) pushRgPair(seenQueries, seen.slice(0, 2));
    pushRgPair(seenQueries, [seen[0]]);
    redgifsTags.unshift(...seenQueries);
  }

  // Add style/cast/mood tag modifier if chosen
  if (options.cast === 'solo' || options.cast === 'couple' || options.cast === 'group') {
    const castWord = options.cast === 'group' ? 'threesome' : options.cast;
    if (primaryTags[0] && primaryTags[0] !== castWord) {
      redgifsTags.unshift([rgTag(primaryTags[0]), castWord]);
    } else {
      redgifsTags.unshift([castWord]);
    }
  }
  if (options.style === 'amateur' || options.style === 'professional') {
    const styleWord = options.style === 'professional' ? 'pornstar' : 'amateur';
    if (primaryTags[0] && primaryTags[0] !== styleWord) {
      redgifsTags.push([rgTag(primaryTags[0]), styleWord]);
    }
  }

  // Build distinctive-first Rule34 tag queries: strictest combination first, then progressively looser fallbacks
  const rule34Queries: string[][] = [];
  const pushR34 = (rawList: string[]) => {
    const clean = Array.from(
      new Set(
        rawList
          .filter((t) => t && !avoidSet.has(t))
          .map(toRule34Tag)
          .filter((t) => t && !isUnsafeText(t, { confirmedDrawnOr3D: true })),
      ),
    );
    if (clean.length === 0) return;
    const key = clean.join(' ');
    if (!rule34Queries.some((q) => q.join(' ') === key)) rule34Queries.push(clean);
  };

  const r34Artists = (seed.artists || []).filter((a) => !avoidSet.has(a));
  const r34Chars = (seed.characters || []).filter((c) => !avoidSet.has(c));
  const r34Series = (seed.series || []).filter((s) => !avoidSet.has(s));
  const specificThemes = primaryTags.filter(
    (t) => !r34Artists.includes(t) && !r34Chars.includes(t) && !r34Series.includes(t),
  );

  if (mustTags.length > 0) {
    if (r34Chars[0]) pushR34([...mustTags.slice(0, 2), r34Chars[0]]);
    if (specificThemes[0]) pushR34([...mustTags.slice(0, 2), specificThemes[0]]);
    pushR34(mustTags.slice(0, 3));
  }
  if (r34Artists[0] && options.creator !== 'different') {
    if (r34Chars[0]) pushR34([r34Artists[0], r34Chars[0]]);
    if (specificThemes[0]) pushR34([r34Artists[0], specificThemes[0]]);
    pushR34([r34Artists[0]]);
  }
  if (r34Chars[0]) {
    if (specificThemes[0]) pushR34([r34Chars[0], specificThemes[0]]);
    pushR34([r34Chars[0]]);
  }
  if (r34Series[0] && specificThemes[0]) {
    pushR34([r34Series[0], specificThemes[0]]);
  }
  if (specificThemes.length >= 2) {
    pushR34([specificThemes[0], specificThemes[1]]);
    if (specificThemes.length >= 3) pushR34([specificThemes[0], specificThemes[2]]);
  }
  if (specificThemes.length >= 1) {
    pushR34([specificThemes[0]]);
  }
  if (r34Series[0]) {
    pushR34([r34Series[0]]);
  }

  const prioritizedNiches = [
    ...seed.niches.filter((n) => options.tagRules[n] === 'must' || options.tagRules[n] === 'like'),
    ...seed.niches.filter((n) => !avoidSet.has(n) && options.tagRules[n] !== 'must' && options.tagRules[n] !== 'like'),
  ];
  const redgifsNiches = sanitizeSearchTerms(Array.from(new Set(prioritizedNiches)), safeOpts).slice(0, 2);

  // Reddit search queries built from content tags (distinctive pair first, then looser single tag)
  const redditQueries: string[] = [];
  if (primaryTags.length >= 2) {
    redditQueries.push(`${primaryTags[0]} ${primaryTags[1]}`);
  }
  if (primaryTags.length >= 1) {
    redditQueries.push(primaryTags[0]);
  }
  if (primaryTags.length >= 3) {
    redditQueries.push(`${primaryTags[1]} ${primaryTags[2]}`);
  }

  const redditSpellings = [...mustTags, ...likedTags]
    .filter((t) => isTagFuzzy(options, t))
    .map(allSpellings)
    .filter((q): q is string => q !== null)
    .slice(0, 2);

  const redditSubs = Array.from(
    new Set(
      [
        ...(options.place === 'different' ? [] : seed.subreddits),
        ...relatedSubs.filter((s) => options.place !== 'same' || seed.subreddits.includes(s)),
      ].filter((s) => s && s !== 'redgifs' && s !== 'rule34' && !isUnsafeText(s, safeOpts)),
    ),
  ).slice(0, 6);

  const redditCreators = options.creator === 'different' ? [] : seed.creators.slice(0, 2);
  const redgifsCreator = options.creator === 'same' ? seed.creators[0] : undefined;

  const redgifsOrder: SearchPlan['redgifsOrder'] =
    options.popularity === 'popular'
      ? 'top'
      : options.popularity === 'hidden-gems' || options.preset === 'surprise'
        ? 'new'
        : options.explore > 0.55
          ? 'trending'
          : 'best';

  return {
    redgifsTags: redgifsTags.slice(0, 4),
    redgifsNiches,
    redgifsCreator,
    rule34Queries: rule34Queries.slice(0, 5),
    redditQueries: redditQueries.slice(0, 3),
    redditSpellings,
    redditSubs,
    redditCreators,
    redgifsOrder,
  };
}

/**
 * Expanded query plan for "Search deeper" when a strict search returns few results.
 * Fans out across individual must/liked tags, pairs, cross-platform synonyms, and wider Rule34/RedGIFs queries.
 */
export function buildDeepSearchPlan(
  seed: ContentProfile,
  options: SuggestOptions,
  relatedSubs: string[] = [],
): SearchPlan {
  const base = buildSearchPlan(seed, options, relatedSubs);
  const safeOpts = { confirmedDrawnOr3D: Boolean(seed.confirmedDrawnOr3D) };
  const avoidSet = new Set(
    Object.entries(options.tagRules)
      .filter(([, rule]) => rule === 'avoid')
      .map(([t]) => normalizeTag(t)),
  );
  const mustTags = sanitizeSearchTerms(
    Object.entries(options.tagRules)
      .filter(([, rule]) => rule === 'must')
      .map(([t]) => normalizeTag(t)),
    safeOpts,
  );
  const likedTags = sanitizeSearchTerms(
    Object.entries(options.tagRules)
      .filter(([, rule]) => rule === 'like')
      .map(([t]) => normalizeTag(t)),
    safeOpts,
  );
  const focusTags = Array.from(new Set([...mustTags, ...likedTags, ...seed.tags.filter((t) => !avoidSet.has(t))])).slice(0, 6);

  const redditQueries = [...base.redditQueries];
  const pushReddit = (q: string) => {
    const clean = q.trim();
    if (clean && !redditQueries.includes(clean)) redditQueries.push(clean);
  };
  // Add every pair of must/liked tags + individual must tags + synonym variants
  for (let i = 0; i < focusTags.length; i += 1) {
    for (let j = i + 1; j < Math.min(focusTags.length, 4); j += 1) {
      pushReddit(`${focusTags[i]} ${focusTags[j]}`);
    }
  }
  for (const tag of [...mustTags, ...likedTags]) {
    pushReddit(tag);
    for (const syn of expandTagSynonyms(tag)) {
      if (syn !== tag && !avoidSet.has(syn) && !isUnsafeText(syn, safeOpts)) {
        pushReddit(mustTags[0] && mustTags[0] !== tag ? `${syn} ${mustTags[0]}` : syn);
        break;
      }
    }
  }

  // Wider Rule34 queries: also include single must tags and looser pairs
  const rule34Queries = [...base.rule34Queries];
  const pushR34 = (rawList: string[]) => {
    const clean = Array.from(
      new Set(
        rawList
          .filter((t) => t && !avoidSet.has(t))
          .map(toRule34Tag)
          .filter((t) => t && !isUnsafeText(t, { confirmedDrawnOr3D: true })),
      ),
    );
    if (clean.length === 0) return;
    const key = clean.join(' ');
    if (!rule34Queries.some((q) => q.join(' ') === key)) rule34Queries.push(clean);
  };
  for (let i = 0; i < mustTags.length; i += 1) {
    for (let j = i + 1; j < mustTags.length; j += 1) {
      pushR34([mustTags[i], mustTags[j]]);
    }
    pushR34([mustTags[i]]);
  }
  for (const tag of likedTags) pushR34([tag]);

  // Wider RedGIFs queries: add single must/liked tags & synonym translations
  const redgifsTags = [...base.redgifsTags];
  const pushRg = (pair: string[]) => {
    const clean = Array.from(new Set(pair.map(toRedgifsTag).filter(Boolean)));
    if (clean.length === 0) return;
    const key = clean.join('|');
    if (!redgifsTags.some((p) => p.join('|') === key)) redgifsTags.push(clean);
  };
  for (const tag of [...mustTags, ...likedTags]) {
    pushRg([tag]);
  }

  return {
    ...base,
    redditQueries: redditQueries.slice(0, 8),
    rule34Queries: rule34Queries.slice(0, 8),
    redgifsTags: redgifsTags.slice(0, 6),
  };
}
