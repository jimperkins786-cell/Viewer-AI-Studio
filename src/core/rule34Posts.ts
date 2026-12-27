import { hasBlockedRawTags, isLeakedText, isUnderageText } from './contentSafety';
import { decodeHtmlEntities } from './mediaResolver';
import type { RedditPost, TagCategory, TypedTag } from './types';

export const RULE34_MIN_SCORE = 20;
export const RULE34_MIN_AGE_SECONDS = 7 * 24 * 60 * 60; // 7 days

export const RULE34_AI_TAGS = new Set([
  'ai_generated',
  'ai-generated',
  'ai_assisted',
  'ai_art',
  'stable_diffusion',
  'novelai',
  'nai_diffusion',
  'midjourney',
  'dall-e',
  'dall_e',
  'bing_image_creator',
  'generated_by_ai',
  'flux',
]);

/** Tags indicating real photographs or live-action cosplay — never confirmed drawn/3D, blocked at Rule34 entry. */
const RULE34_REAL_PHOTO_TAGS = new Set([
  'real',
  'irl',
  'photo',
  'photograph',
  'live_action',
  'cosplay',
  'cosplay_photo',
  '3dpd',
]);

const COMIC_TAGS = new Set([
  'comic',
  '4koma',
  '2koma',
  '3koma',
  'doujinshi',
  'manga',
  'webcomic',
  'western_comic',
  'multi-panel',
  'multiple_panels',
]);

export interface Rule34TagInfoRaw {
  tag?: string;
  count?: number;
  type?: string;
}

export interface Rule34PostRaw {
  id?: number | string;
  hash?: string;
  score?: number | string;
  change?: number | string;
  created_at?: string | number;
  width?: number | string;
  height?: number | string;
  parent_id?: number | string;
  file_url?: string;
  sample_url?: string;
  preview_url?: string;
  source?: string;
  rating?: string;
  owner?: string;
  tags?: string;
  tag_info?: Rule34TagInfoRaw[];
}

export interface Rule34TagEntry {
  name: string;
  count: number;
  category: TagCategory;
}

export interface Rule34Item {
  id: string;
  hash: string;
  score: number;
  createdUtc: number;
  width: number;
  height: number;
  parentId?: string;
  fileUrl: string;
  sampleUrl?: string;
  previewUrl?: string;
  source?: string;
  owner?: string;
  rawTags: string[];
  typedTags: TypedTag[];
}

export interface Rule34SearchResult {
  items: Rule34Item[];
  pid: number;
  error?: string;
  filteredCount: number;
}

function mapRule34TagType(rawType: string | number | undefined): TagCategory {
  const s = String(rawType ?? '').toLowerCase().trim();
  if (s === 'artist' || s === '1') return 'artist';
  if (s === 'copyright' || s === 'series' || s === '3') return 'series';
  if (s === 'character' || s === '4') return 'character';
  if (s === 'metadata' || s === 'meta' || s === '5') return 'meta';
  return 'general';
}

export function cleanRawTagName(raw: string): string {
  return decodeHtmlEntities(String(raw || '')).trim().toLowerCase();
}

export function displayTagName(rawTag: string): string {
  return cleanRawTagName(rawTag).replace(/_+/g, ' ').replace(/\s+/g, ' ').trim();
}

/**
 * Parses created_at / change timestamps from Rule34 JSON.
 * Rule34 returns Unix seconds in `change` and sometimes RFC date strings in `created_at`.
 */
export function parseRule34Timestamp(raw: Pick<Rule34PostRaw, 'created_at' | 'change'>): number {
  if (raw.created_at !== undefined && raw.created_at !== null && raw.created_at !== '') {
    if (typeof raw.created_at === 'number' && Number.isFinite(raw.created_at) && raw.created_at > 0) {
      return Math.floor(raw.created_at);
    }
    const asNum = Number(raw.created_at);
    if (Number.isFinite(asNum) && asNum > 1_000_000_000) {
      return Math.floor(asNum);
    }
    const parsed = Date.parse(String(raw.created_at));
    if (Number.isFinite(parsed) && parsed > 0) {
      return Math.floor(parsed / 1000);
    }
  }
  const ch = Number(raw.change);
  if (Number.isFinite(ch) && ch > 0) {
    return Math.floor(ch);
  }
  return 0;
}

/**
 * Checks whether a Rule34 API response body is an error (Rule34 often returns HTTP 200 with an error string or object).
 */
export function detectRule34BodyError(bodyText: string): string | null {
  const trimmed = String(bodyText || '').trim();
  if (!trimmed) return null; // empty body means 0 results on Rule34
  if (trimmed.startsWith('Missing authentication') || /missing\s+auth|invalid\s+api|access\s+denied/i.test(trimmed)) {
    return 'Rule34 API rejected the credentials or key is missing.';
  }
  if (/^<\?xml|<response\s+success="false"|<error/i.test(trimmed)) {
    const msgMatch = trimmed.match(/message="([^"]+)"/i);
    return msgMatch ? msgMatch[1] : 'Rule34 API returned an XML error response.';
  }
  if (/^<!doctype\s+html|<html/i.test(trimmed)) {
    return 'Rule34 API returned an HTML page instead of JSON.';
  }
  try {
    const parsed = JSON.parse(trimmed) as unknown;
    if (parsed && !Array.isArray(parsed) && typeof parsed === 'object') {
      const obj = parsed as Record<string, unknown>;
      if (obj['success'] === false || typeof obj['error'] === 'string' || typeof obj['message'] === 'string') {
        const msg = String(obj['message'] || obj['error'] || 'Rule34 API error');
        return msg.slice(0, 160);
      }
      return 'Rule34 API returned an unexpected non-list response.';
    }
  } catch {
    return trimmed.slice(0, 160);
  }
  return null;
}

export function isAiMadeTags(rawTags: readonly string[]): boolean {
  for (const t of rawTags) {
    const clean = cleanRawTagName(t);
    if (RULE34_AI_TAGS.has(clean)) return true;
  }
  return false;
}

export interface Rule34EntryRuleOptions {
  nowSec?: number;
  minScore?: number;
  minAgeSec?: number;
  hideAiMade?: boolean;
}

/**
 * Strict entry rules applied to every Rule34 post BEFORE normalization or display:
 * - Score >= 20
 * - Older than 7 days
 * - Blocklist on ORIGINAL raw tags (underage, leaked, real-photo/cosplay)
 * - Hide AI-made (on by default)
 */
export function passesRule34EntryRules(item: Rule34Item, opts: Rule34EntryRuleOptions = {}): boolean {
  const minScore = opts.minScore ?? RULE34_MIN_SCORE;
  const minAgeSec = opts.minAgeSec ?? RULE34_MIN_AGE_SECONDS;
  const nowSec = opts.nowSec ?? Math.floor(Date.now() / 1000);
  const hideAiMade = opts.hideAiMade !== false;

  if (!item.id || !item.fileUrl) return false;
  if (item.score < minScore) return false;
  if (!item.createdUtc || nowSec - item.createdUtc < minAgeSec) return false;

  // Check ORIGINAL raw tags before any cleanup/filtering
  if (hasBlockedRawTags(item.rawTags, true)) return false;

  for (const raw of item.rawTags) {
    const clean = cleanRawTagName(raw);
    if (RULE34_REAL_PHOTO_TAGS.has(clean)) return false;
    if (isUnderageText(clean) || isLeakedText(clean)) return false;
  }

  if (hideAiMade && isAiMadeTags(item.rawTags)) return false;
  return true;
}

function isValidHttpUrl(url: unknown): url is string {
  if (typeof url !== 'string' || !url.trim()) return false;
  try {
    const u = new URL(url.trim());
    return u.protocol === 'https:' || u.protocol === 'http:';
  } catch {
    return false;
  }
}

export function parseRule34PostsBody(
  bodyText: string,
  pid = 0,
  opts: Rule34EntryRuleOptions = {},
): Rule34SearchResult {
  const err = detectRule34BodyError(bodyText);
  if (err) {
    return { items: [], pid, error: err, filteredCount: 0 };
  }
  const trimmed = String(bodyText || '').trim();
  if (!trimmed) {
    return { items: [], pid, filteredCount: 0 };
  }

  let rawList: unknown;
  try {
    rawList = JSON.parse(trimmed);
  } catch {
    return { items: [], pid, error: 'Rule34 API returned unreadable JSON.', filteredCount: 0 };
  }
  if (!Array.isArray(rawList)) {
    return { items: [], pid, error: 'Rule34 API returned an unexpected payload.', filteredCount: 0 };
  }

  const items: Rule34Item[] = [];
  let filteredCount = 0;

  for (const entry of rawList) {
    if (!entry || typeof entry !== 'object') {
      filteredCount += 1;
      continue;
    }
    const raw = entry as Rule34PostRaw;
    const id = raw.id !== undefined && raw.id !== null ? String(raw.id).trim() : '';
    if (!id || !/^\d+$/.test(id)) {
      filteredCount += 1;
      continue;
    }
    if (!isValidHttpUrl(raw.file_url)) {
      filteredCount += 1;
      continue;
    }

    const rawTagsFromStr = String(raw.tags || '')
      .split(/\s+/)
      .map(cleanRawTagName)
      .filter(Boolean);

    const typedMap = new Map<string, TypedTag>();
    if (Array.isArray(raw.tag_info)) {
      for (const ti of raw.tag_info) {
        if (!ti || typeof ti.tag !== 'string') continue;
        const cleanRaw = cleanRawTagName(ti.tag);
        if (!cleanRaw) continue;
        rawTagsFromStr.push(cleanRaw);
        const display = displayTagName(cleanRaw);
        if (!display) continue;
        typedMap.set(cleanRaw, {
          name: display,
          category: mapRule34TagType(ti.type),
          count: typeof ti.count === 'number' && Number.isFinite(ti.count) ? ti.count : undefined,
        });
      }
    }

    const rawTags = Array.from(new Set(rawTagsFromStr));
    // Fill in any tags missing from tag_info as general
    for (const rt of rawTags) {
      if (!typedMap.has(rt)) {
        const display = displayTagName(rt);
        if (display) typedMap.set(rt, { name: display, category: 'general' });
      }
    }

    const parentNum = Number(raw.parent_id);
    const item: Rule34Item = {
      id,
      hash: String(raw.hash || '').trim(),
      score: Number(raw.score) || 0,
      createdUtc: parseRule34Timestamp(raw),
      width: Number(raw.width) || 0,
      height: Number(raw.height) || 0,
      parentId: Number.isFinite(parentNum) && parentNum > 0 ? String(parentNum) : undefined,
      fileUrl: raw.file_url.trim(),
      sampleUrl: isValidHttpUrl(raw.sample_url) ? raw.sample_url.trim() : undefined,
      previewUrl: isValidHttpUrl(raw.preview_url) ? raw.preview_url.trim() : undefined,
      source: typeof raw.source === 'string' && raw.source.trim() ? raw.source.trim() : undefined,
      owner: typeof raw.owner === 'string' && raw.owner.trim() ? raw.owner.trim() : undefined,
      rawTags,
      typedTags: [...typedMap.values()],
    };

    if (!passesRule34EntryRules(item, opts)) {
      filteredCount += 1;
      continue;
    }

    // Strip any blocked tag from typedTags (belt and suspenders; item already passed raw check)
    item.typedTags = item.typedTags.filter((t) => !isUnderageText(t.name) && !isLeakedText(t.name));
    items.push(item);
  }

  return { items, pid, filteredCount };
}

export function parseRule34TagsBody(bodyText: string): { tags: Rule34TagEntry[]; error?: string } {
  const trimmed = String(bodyText || '').trim();
  if (!trimmed) return { tags: [] };

  // Tag endpoint may return XML (<tags><tag .../></tags>) or JSON array depending on json=1 support
  if (/^<\?xml\b|^<tags\b/i.test(trimmed)) {
    if (/<response\s+success="false"|<error\b/i.test(trimmed)) {
      const err = detectRule34BodyError(trimmed);
      return { tags: [], error: err || 'Rule34 API returned an XML error response.' };
    }
    const tags: Rule34TagEntry[] = [];
    const tagRe = /<tag\s+([^>]+?)\/?>/gi;
    let m: RegExpExecArray | null;
    while ((m = tagRe.exec(trimmed)) !== null) {
      const attrs = m[1];
      const nameMatch = attrs.match(/\bname="([^"]+)"/i);
      const countMatch = attrs.match(/\bcount="(\d+)"/i);
      const typeMatch = attrs.match(/\btype="([^"]+)"/i);
      if (!nameMatch) continue;
      const rawName = cleanRawTagName(nameMatch[1]);
      if (!rawName || isUnderageText(rawName) || isLeakedText(rawName)) continue;
      tags.push({
        name: displayTagName(rawName),
        count: countMatch ? Number(countMatch[1]) : 0,
        category: mapRule34TagType(typeMatch?.[1]),
      });
    }
    return { tags };
  }

  const err = detectRule34BodyError(trimmed);
  if (err) return { tags: [], error: err };

  try {
    const parsed = JSON.parse(trimmed) as unknown;
    if (!Array.isArray(parsed)) return { tags: [], error: 'Unexpected tag list format.' };
    const tags: Rule34TagEntry[] = [];
    for (const row of parsed) {
      if (!row || typeof row !== 'object') continue;
      const r = row as { name?: string; tag?: string; count?: number | string; type?: string | number };
      const rawName = cleanRawTagName(r.name || r.tag || '');
      if (!rawName || isUnderageText(rawName) || isLeakedText(rawName)) continue;
      tags.push({
        name: displayTagName(rawName),
        count: Number(r.count) || 0,
        category: mapRule34TagType(r.type),
      });
    }
    return { tags };
  } catch {
    return { tags: [], error: 'Unreadable tag response.' };
  }
}

/** Converts a sanitized Rule34Item into the app's RedditPost representation. */
export function rule34ToPost(item: Rule34Item): RedditPost {
  const lowerUrl = item.fileUrl.toLowerCase().split('?')[0];
  const isVideo = /\.(?:mp4|webm)$/.test(lowerUrl);
  const isGif = /\.gif$/.test(lowerUrl);

  const artists = item.typedTags.filter((t) => t.category === 'artist').map((t) => t.name);
  const characters = item.typedTags.filter((t) => t.category === 'character').map((t) => t.name);
  const series = item.typedTags.filter((t) => t.category === 'series').map((t) => t.name);
  const generals = item.typedTags.filter((t) => t.category === 'general').map((t) => t.name);

  const primaryAuthor = artists[0] || item.owner || 'Rule34';
  const titleParts: string[] = [];
  if (characters.length > 0) titleParts.push(characters.slice(0, 2).join(', '));
  if (series.length > 0) titleParts.push(`(${series[0]})`);
  if (artists.length > 0) titleParts.push(`[${artists[0]}]`);
  const title =
    titleParts.length > 0
      ? titleParts.join(' ').slice(0, 200)
      : generals.slice(0, 5).join(', ').slice(0, 200) || `Rule34 #${item.id}`;

  const isComic = item.rawTags.some((t) => COMIC_TAGS.has(cleanRawTagName(t)));
  const pageUrl = `https://rule34.xxx/index.php?page=post&s=view&id=${item.id}`;
  const poster = item.sampleUrl || item.previewUrl;

  return {
    id: `r34_${item.id}`,
    fullName: `r34_${item.id}`,
    origin: 'rule34',
    subreddit: 'Rule34',
    subredditPrefixed: 'Rule34',
    author: primaryAuthor,
    title,
    selftext: '',
    url: pageUrl,
    permalink: '',
    domain: 'rule34.xxx',
    createdUtc: item.createdUtc,
    score: item.score,
    upvoteRatio: 1,
    numComments: 0,
    likes: 0,
    saved: false,
    hidden: false,
    over18: true,
    spoiler: false,
    stickied: false,
    mediaKind: isVideo ? 'video' : isGif ? 'gif' : 'image',
    thumbnailUrl: item.previewUrl || item.sampleUrl || (!isVideo ? item.fileUrl : undefined),
    imageUrl: isVideo ? poster : item.sampleUrl || item.fileUrl,
    originalImageUrl: isVideo ? undefined : item.fileUrl,
    imageWidth: item.width || undefined,
    imageHeight: item.height || undefined,
    ...(isVideo
      ? {
          video: {
            mp4Url: item.fileUrl,
            posterUrl: poster,
            sourceUrl: pageUrl,
            hasAudio: item.rawTags.includes('sound') || item.rawTags.includes('audio'),
            isGif: false,
            width: item.width || undefined,
            height: item.height || undefined,
          },
        }
      : {}),
    typedTags: item.typedTags,
    rawSourceTags: item.rawTags,
    sourceParentId: item.parentId ? `r34_${item.parentId}` : undefined,
    isComic,
  };
}

/** Turns normalized tag strings into a safe Rule34 space-separated query string. */
export function buildRule34TagQuery(tags: readonly string[], hideAiMade = true): string {
  const parts: string[] = [];
  for (const raw of tags) {
    const clean = raw
      .trim()
      .toLowerCase()
      .replace(/\s+/g, '_')
      .replace(/[^a-z0-9_()\-:/~*]/g, '');
    if (!clean) continue;
    if (isUnderageText(clean) || isLeakedText(clean)) continue;
    parts.push(clean);
  }
  if (parts.length === 0) return '';
  // Always exclude obvious underage/real-photo tags server-side as a belt-and-suspenders filter
  const excludes = ['-loli', '-shota', '-cub', '-aged_down', '-aged_up', '-real', '-cosplay'];
  if (hideAiMade) excludes.push('-ai_generated');
  const existing = new Set(parts);
  for (const ex of excludes) {
    if (!existing.has(ex)) parts.push(ex);
  }
  return parts.join(' ');
}
