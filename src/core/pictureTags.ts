import {
  DEFAULT_VISUAL_SAFETY_THRESHOLDS,
  evaluateVisualSafety,
  isLeakedText,
  isRealOnlyUnsafeText,
  isUnderageText,
  type VisualSafetyVerdict,
} from './contentSafety';
import { computeTagRarityWeight } from './tagRarity';
import {
  getWdTagByIndex,
  WD_EXTREME_INDICES,
  WD_TEXT_COMIC_INDICES,
  WD_UNDERAGE_INDICES,
} from './wdTagCatalog';

export const WD_TAG_COUNT = 10861;
export const LEGACY_JOYTAG_COUNT = 5813;

/** Default raw underage threshold tuned on 339 safe adult posts (0% FP on child/baby/aged_down/oppai_loli). */
export const WD_UNDERAGE_THRESHOLD = 0.15;

/** Per-tag thresholds for extreme themes (applied ONLY on confirmed drawn/3D posts). */
export const WD_EXTREME_THRESHOLDS: Readonly<Record<string, number>> = {
  guro: 0.35,
  blood: 0.45,
  'severed head': 0.35,
  decapitation: 0.35,
  corpse: 0.35,
  death: 0.40,
  amputee: 0.35,
  rape: 0.40,
  'mind control': 0.35,
};

/** Text/comic tag thresholds in WD ViT v3. */
export const WD_TEXT_COMIC_THRESHOLDS: Readonly<Record<string, number>> = {
  comic: 0.35,
  '4koma': 0.35,
  'speech bubble': 0.40,
  'english text': 0.45,
  watermark: 0.50,
  subtitled: 0.40,
};

/** High-precision drawn/3D threshold vs stricter real-photo threshold. */
export const WD_GENERAL_THRESHOLD = {
  drawn: 0.42,
  real: 0.62,
} as const;

export const WD_CHARACTER_THRESHOLD = {
  drawn: 0.72,
  real: 0.90,
} as const;

/** Noise/structural tags not useful as user-facing chips or search queries. */
const SKIP_CHIP_TAGS = new Set([
  '1girl',
  '1boy',
  'solo',
  'looking at viewer',
  'simple background',
  'white background',
  'open mouth',
  'blush',
  'smile',
  'breasts',
  'nipples',
  'navel',
  'upper body',
  'cowboy shot',
  'full body',
  'portrait',
  'close-up',
  'highres',
  'absurdres',
  'commentary request',
  'translated',
  'translation request',
  'censored',
  'uncensored',
  'bar censor',
  'mosaic censoring',
  'signature',
  'artist name',
  'dated',
  'twitter username',
  'web address',
  'patreon username',
  'patreon logo',
]);

/** Max useful tags returned as chips/search terms per post (not hundreds). */
const MAX_RETURNED_TAGS = 12;

export interface WdTaggingResult {
  tags: string[];
  characters: string[];
  extremeTags: string[];
  textComicTags: string[];
  underageScores: Record<string, number>;
  verdict: VisualSafetyVerdict;
}

/** Extracts raw underage probability map from WD ViT v3 output BEFORE any cleanup or filtering. */
export function extractWdUnderageScores(probs: ArrayLike<number>): Record<string, number> {
  const out: Record<string, number> = {};
  for (const idx of WD_UNDERAGE_INDICES) {
    const val = probs[idx];
    out[`wd_${idx}`] = typeof val === 'number' && Number.isFinite(val) ? val : Number.NaN;
  }
  return out;
}

/**
 * Interprets WD ViT v3 raw probabilities (length 10,861, already in 0..1) into:
 * - Non-negotiable visual safety verdict (checks ALL underage indices BEFORE cleanup)
 * - Most useful safe tags (acts, kinks, outfits, settings, characters, styles, text/comic)
 * - Extreme theme tags (ONLY on confirmed drawn/3D posts)
 * - Gore classifier integration (real -> blocks on NSFL; confirmed drawn/3D -> helps decide 'gore' tag)
 */
export function readWdTags(
  probs: ArrayLike<number>,
  options: {
    confirmedDrawnOr3D: boolean;
    requireVerified?: boolean;
    nsflScore?: number | null;
    underageThreshold?: number;
  },
): WdTaggingResult {
  const underageScores = extractWdUnderageScores(probs);
  const verdict = evaluateVisualSafety(
    {
      underageScores,
      nsflScore: options.nsflScore,
      confirmedDrawnOr3D: options.confirmedDrawnOr3D,
      requireVerified: Boolean(options.requireVerified),
    },
    {
      ...DEFAULT_VISUAL_SAFETY_THRESHOLDS,
      underage: options.underageThreshold ?? WD_UNDERAGE_THRESHOLD,
    },
  );

  if (!verdict.allowed) {
    return {
      tags: [],
      characters: [],
      extremeTags: [],
      textComicTags: [],
      underageScores,
      verdict,
    };
  }

  const genThr = options.confirmedDrawnOr3D ? WD_GENERAL_THRESHOLD.drawn : WD_GENERAL_THRESHOLD.real;
  const charThr = options.confirmedDrawnOr3D ? WD_CHARACTER_THRESHOLD.drawn : WD_CHARACTER_THRESHOLD.real;

  // 1. Extreme tags (confirmed drawn/3D ONLY)
  const extremeTags: string[] = [];
  if (options.confirmedDrawnOr3D) {
    for (const [name, idx] of Object.entries(WD_EXTREME_INDICES)) {
      const score = probs[idx] ?? 0;
      if (score >= (WD_EXTREME_THRESHOLDS[name] ?? 0.4)) {
        extremeTags.push(name);
      }
    }
    if (verdict.addGoreTag && !extremeTags.includes('gore') && !extremeTags.includes('guro')) {
      extremeTags.push('gore');
    }
  }

  // 2. Text & comic tags
  const textComicTags: string[] = [];
  for (const [name, idx] of Object.entries(WD_TEXT_COMIC_INDICES)) {
    const score = probs[idx] ?? 0;
    if (score >= (WD_TEXT_COMIC_THRESHOLDS[name] ?? 0.4)) {
      textComicTags.push(name);
    }
  }

  // 3. All safe general & character tags passing threshold, ranked by usefulness (confidence * rarity)
  const scoredGeneral: Array<{ name: string; score: number; rank: number }> = [];
  const scoredChars: Array<{ name: string; score: number }> = [];

  for (let i = 4; i < probs.length; i += 1) {
    const p = probs[i];
    if (p < genThr) continue;
    const meta = getWdTagByIndex(i);
    if (!meta) continue; // skips ratings and all excluded underage/leaked indices
    const name = meta.name;
    if (SKIP_CHIP_TAGS.has(name)) continue;
    if (isUnderageText(name) || isLeakedText(name)) continue;
    if (!options.confirmedDrawnOr3D && isRealOnlyUnsafeText(name)) continue;

    if (meta.category === 'character') {
      if (p >= charThr) {
        scoredChars.push({ name, score: p });
      }
      continue;
    }

    const rarity = computeTagRarityWeight(name, 'general');
    if (rarity < 0.5) continue;
    scoredGeneral.push({ name, score: p, rank: p * rarity });
  }

  scoredChars.sort((a, b) => b.score - a.score);
  scoredGeneral.sort((a, b) => b.rank - a.rank);

  const characters = scoredChars.slice(0, 2).map((c) => c.name);
  const combined = new Set<string>();
  // Put comic/hentai medium markers first if present so searches stay in drawn space
  if (textComicTags.includes('comic') || textComicTags.includes('4koma')) {
    combined.add('comic');
  }
  for (const c of characters) combined.add(c);
  for (const ex of extremeTags) combined.add(ex);
  for (const g of scoredGeneral) {
    if (combined.size >= MAX_RETURNED_TAGS) break;
    combined.add(g.name);
  }
  for (const tc of textComicTags) {
    if (combined.size >= MAX_RETURNED_TAGS) break;
    combined.add(tc);
  }

  return {
    tags: [...combined],
    characters,
    extremeTags,
    textComicTags,
    underageScores,
    verdict,
  };
}

// ============================================================================
// Backwards-compatible legacy JoyTag decoder (length 5813 logits) + unified readTags
// ============================================================================
const LEGACY_USEFUL: Array<[string, number[]]> = [
  ['blowjob', [663]],
  ['missionary', [1505]],
  ['doggystyle', [1131, 725]],
  ['cowgirl', [1083, 674]],
  ['lesbian', [181]],
  ['masturbating', [964, 1222]],
  ['anal', [787]],
  ['pussy eating', [2435]],
  ['threesome', [1506, 3102, 2472]],
  ['titty fuck', [859]],
  ['footjob', [2908]],
];
const LEGACY_COMIC = 59;
/** child, baby, kindergarten uniform, oppai loli, rape */
const LEGACY_UNSAFE = [641, 2943, 4020, 4081, 1105];
const LEGACY_SURE = 0.4;
const LEGACY_MOST = 4;

/**
 * Turns raw model outputs into safe tags to search with.
 * Automatically handles WD ViT v3 (10,861 probabilities) and legacy JoyTag (5,813 logits).
 */
export function readTags(ratings: ArrayLike<number>, options?: { confirmedDrawnOr3D?: boolean }): string[] {
  if (ratings.length >= WD_TAG_COUNT) {
    return readWdTags(ratings, { confirmedDrawnOr3D: Boolean(options?.confirmedDrawnOr3D) }).tags;
  }
  const rate = (places: number[]) => 1 / (1 + Math.exp(-Math.max(...places.map((i) => ratings[i]))));
  if (rate(LEGACY_UNSAFE) > LEGACY_SURE) return [];
  const acts = LEGACY_USEFUL.map(([tag, places]) => ({ tag, sure: rate(places) }))
    .filter((t) => t.sure > LEGACY_SURE)
    .sort((a, b) => b.sure - a.sure)
    .slice(0, LEGACY_MOST)
    .map((t) => t.tag);
  return rate([LEGACY_COMIC]) > LEGACY_SURE ? ['hentai', ...acts] : acts;
}
