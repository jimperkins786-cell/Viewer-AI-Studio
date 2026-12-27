import { isLeakedText, isUnderageText } from './contentSafety';
import { lookupSynonymGroup } from './tagSynonyms';
import type { TagCategory } from './types';
import { getWdTagByName } from './wdTagCatalog';

/** Generic filler tags that carry almost no matching signal. */
export const FILLER_TAGS = new Set([
  'adult', 'nsfw', 'xxx', 'porn', 'sex', 'sexy', 'hot', 'nude', 'naked', 'erotic',
  'video', 'gif', 'gifs', 'redgifs', 'hd', '4k', 'sound', 'audio', 'oc', 'verified',
  'onlyfans', 'fansly', 'creator', 'model', 'girl', 'woman', 'babe', 'chick', 'cute',
  'pretty', 'beautiful', 'gorgeous', 'amazing', 'perfect', 'best', 'new', 'viral',
  'trending', 'subscribe', 'follow', 'free', 'full', 'preview', 'clip', 'teaser',
]);

/** Ultra-common booru/drawn structural tags that should not outweigh specific acts, themes, artists, or characters. */
const ULTRA_GENERIC_BOORU_TAGS = new Set([
  '1girl', '1boy', 'solo', 'looking at viewer', 'simple background', 'white background',
  'open mouth', 'blush', 'smile', 'breasts', 'nipples', 'pussy', 'penis', 'nude',
  'female', 'male', 'long hair', 'short hair', 'highres', 'absurdres', 'commentary request',
]);

/** Category multipliers so artists, characters, and series rank above generic body/background tags. */
export const TAG_CATEGORY_MULTIPLIER: Record<TagCategory, number> = {
  artist: 2.15,
  character: 1.95,
  series: 1.7,
  general: 1.0,
  meta: 0.45,
};

/** Runtime tag counts learned from Rule34 tag_info or /api/rule34/tags (never stores blocked tags). */
const runtimeCounts = new Map<string, number>();

function cleanTagKey(raw: string): string {
  return String(raw || '')
    .toLowerCase()
    .replace(/^#+/, '')
    .replace(/[_]+/g, ' ')
    .replace(/[^a-z0-9\s()+-]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export function recordRuntimeTagCounts(entries: ReadonlyArray<{ name: string; count?: number }>): void {
  for (const e of entries) {
    if (typeof e.count !== 'number' || !Number.isFinite(e.count) || e.count <= 0) continue;
    const key = cleanTagKey(e.name);
    if (!key || isUnderageText(key) || isLeakedText(key)) continue;
    runtimeCounts.set(key, Math.round(e.count));
  }
}

export function clearRuntimeTagCounts(): void {
  runtimeCounts.clear();
}

/**
 * Looks up the real tag count from runtime Rule34 counts or the WD Tagger Danbooru catalog
 * (checking the Rule34/WD synonym form too, e.g. "titty fuck" -> "paizuri").
 */
export function lookupRealTagCount(raw: string): number | undefined {
  const key = cleanTagKey(raw);
  if (!key) return undefined;

  const rt = runtimeCounts.get(key);
  if (rt !== undefined) return rt;

  const wdDirect = getWdTagByName(key);
  if (wdDirect && wdDirect.count > 0) return wdDirect.count;

  const syn = lookupSynonymGroup(key);
  if (syn) {
    const r34Key = cleanTagKey(syn.rule34);
    const rtSyn = runtimeCounts.get(r34Key);
    if (rtSyn !== undefined) return rtSyn;
    const wdSyn = getWdTagByName(r34Key);
    if (wdSyn && wdSyn.count > 0) return wdSyn.count;
  }

  return undefined;
}

/**
 * Converts a real post count into a smooth IDF-like rarity weight in [0.45, 2.0]:
 * - ~5,000,000 posts (1girl / solo) -> ~0.48
 * - ~1,000,000 posts (blonde hair / skirt) -> ~0.67
 * - ~100,000 posts (lingerie / bondage) -> ~0.95
 * - ~40,000 posts (paizuri / cowgirl) -> ~1.07
 * - ~10,000 posts (mind control / cunnilingus) -> ~1.23
 * - ~2,000 posts (breast expansion / specific character) -> ~1.43
 * - ~500 posts (rare kink / artist) -> ~1.60
 */
export function rarityFromCount(count: number): number {
  const clamped = Math.max(200, count);
  const weight = 2.35 - 0.28 * Math.log10(clamped);
  return Math.max(0.45, Math.min(2.0, weight));
}

/**
 * Computes rarity weight for a tag using real counts first (Rule34 / WD Tagger catalog),
 * category priority (artist > character > series > specific theme > generic), and a sensible
 * fallback for unknown RedGIFs/Reddit tags so existing RedGIFs ranking stays strong.
 */
export function computeTagRarityWeight(tag: string, category?: TagCategory): number {
  const clean = cleanTagKey(tag);
  if (!clean || clean.length < 2) return 0;
  if (FILLER_TAGS.has(clean)) return 0.2;

  const catMult = category ? TAG_CATEGORY_MULTIPLIER[category] : 1.0;

  if (ULTRA_GENERIC_BOORU_TAGS.has(clean) && !category) {
    return 0.45;
  }

  const realCount = lookupRealTagCount(clean);
  if (realCount !== undefined) {
    const base = rarityFromCount(realCount);
    // Still honor WD character category if caller did not pass an explicit category
    const inferredCat = !category && getWdTagByName(clean)?.category === 'character' ? TAG_CATEGORY_MULTIPLIER.character : catMult;
    return Math.min(2.6, base * inferredCat);
  }

  // Fallback for unknown tags (e.g. RedGIFs-specific tags or artist names not in WD catalog)
  let fallback = 1.0;
  if (clean.includes(' ')) fallback = 1.3;
  else if (clean.length >= 7) fallback = 1.15;
  return Math.min(2.6, fallback * catMult);
}
