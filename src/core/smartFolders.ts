import {
  MEDIA_TYPE_LABELS,
  hasActivePostFilter,
  matchesPostFilter,
  normalizeMediaTypes,
  toLegacyMediaFilter,
  type PostFilterCriteria,
} from './postFilter';
import { normalizeSubKey } from './ranking';
import type { LibraryTab, RedditPost, SmartFolderRule } from './types';
import { hasSound, videoLength } from './videoFacts';

/** Where a folder that fills itself takes its posts from. */
export function libraryTabsOf(rule: SmartFolderRule): Array<Extract<LibraryTab, 'saved' | 'upvoted'>> {
  return rule.from === 'either' ? ['saved', 'upvoted'] : [rule.from === 'upvoted' ? 'upvoted' : 'saved'];
}

const TYPE_NAMES: Record<string, string> = {
  media: 'pictures and videos',
  images: 'images',
  galleries: 'galleries',
  video: 'videos',
  comics: 'comics',
  text: 'text posts',
};

/** Everything in the rule except what may need a lookup at RedGIFs. */
export function matchesKnownPartOfRule(post: RedditPost, rule: SmartFolderRule): boolean {
  if (rule.subs?.length && !rule.subs.some((s) => normalizeSubKey(s) === normalizeSubKey(post.subreddit))) return false;
  if (rule.authors?.length && !rule.authors.some((a) => a.toLowerCase() === post.author.toLowerCase())) return false;
  return matchesPostFilter(post, {
    includeWords: rule.words || '',
    excludeWords: rule.exclude || '',
    mediaFilter: rule.type || 'all',
    mediaTypes: rule.types && rule.types.length > 0 ? rule.types : undefined,
    minScore: rule.minScore || 0,
    nsfwFilter: rule.nsfw || 'all',
    flairs: rule.flairs || [],
    excludedFlairs: rule.excludedFlairs || [],
  });
}

export function needsVideoFacts(rule: SmartFolderRule): boolean {
  return Boolean(rule.minSec || rule.maxSec || rule.sound);
}

export function matchesSmartFolder(post: RedditPost, rule: SmartFolderRule): boolean {
  if (!matchesKnownPartOfRule(post, rule)) return false;
  if (rule.sound && !hasSound(post)) return false;
  if (rule.minSec || rule.maxSec) {
    const sec = videoLength(post);
    if (sec === null) return false;
    if (rule.minSec && sec < rule.minSec) return false;
    if (rule.maxSec && sec > rule.maxSec) return false;
  }
  return true;
}

export function isEmptyRule(rule: SmartFolderRule): boolean {
  return !Object.entries(rule).some(
    ([k, v]) => k !== 'from' && v && v !== 'all' && !(Array.isArray(v) && v.length === 0),
  );
}

/** Drops everything that is not set, so the rule stays small and two equal rules look the same. */
export function cleanRule(rule: SmartFolderRule): SmartFolderRule {
  const out: Record<string, unknown> = { from: rule.from || 'saved' };
  for (const [k, v] of Object.entries(rule)) {
    if (k === 'from' || v === undefined || v === '' || v === 0 || v === false || v === 'all') continue;
    if (Array.isArray(v) && v.length === 0) continue;
    out[k] = typeof v === 'string' ? v.trim() : v;
  }
  return out as unknown as SmartFolderRule;
}

export function ruleFromFilter(c: PostFilterCriteria, sub: string | null): SmartFolderRule | null {
  if (!hasActivePostFilter(c)) return null;
  const types = normalizeMediaTypes(c.mediaTypes, c.mediaFilter);
  return cleanRule({
    from: 'saved',
    words: c.includeWords,
    exclude: c.excludeWords,
    type: types.length > 0 ? toLegacyMediaFilter(types) : c.mediaFilter,
    types: types.length > 0 ? types : undefined,
    minScore: c.minScore,
    sound: c.hasSoundOnly,
    nsfw: c.nsfwFilter,
    flairs: c.flairs ? [...c.flairs] : [],
    excludedFlairs: c.excludedFlairs ? [...c.excludedFlairs] : [],
    subs: sub ? [sub] : [],
    ...(c.durationFilter === 'short' ? { maxSec: 15 } : {}),
    ...(c.durationFilter === 'medium' ? { minSec: 15, maxSec: 60 } : {}),
    ...(c.durationFilter === 'long' ? { minSec: 60 } : {}),
  });
}

function seconds(n: number): string {
  return n >= 60 && n % 60 === 0 ? `${n / 60} min` : `${n} s`;
}

/** "Saved photos + GIFs over 1 min with sound" */
export function describeRule(rule: SmartFolderRule): string {
  const from = rule.from === 'either' ? 'Saved or upvoted' : rule.from === 'upvoted' ? 'Upvoted' : 'Saved';
  const typeLabel =
    rule.types && rule.types.length > 0
      ? rule.types.map((t) => MEDIA_TYPE_LABELS[t].toLowerCase()).join(' + ')
      : TYPE_NAMES[rule.type || ''] || 'posts';
  const parts = [
    `${from} ${rule.nsfw === 'only' ? 'NSFW ' : rule.nsfw === 'sfw' ? 'non-NSFW ' : ''}${typeLabel}`,
  ];
  if (rule.minSec && rule.maxSec) parts.push(`${seconds(rule.minSec)} to ${seconds(rule.maxSec)} long`);
  else if (rule.minSec) parts.push(`over ${seconds(rule.minSec)}`);
  else if (rule.maxSec) parts.push(`under ${seconds(rule.maxSec)}`);
  if (rule.sound) parts.push('with sound');
  if (rule.words) parts.push(`about ${rule.words}`);
  if (rule.exclude) parts.push(`without ${rule.exclude}`);
  if (rule.subs?.length) parts.push(`from ${rule.subs.map((s) => `r/${s}`).join(', ')}`);
  if (rule.authors?.length) parts.push(`by ${rule.authors.map((a) => `u/${a}`).join(', ')}`);
  if (rule.flairs?.length) parts.push(`tagged ${rule.flairs.join(', ')}`);
  if (rule.excludedFlairs?.length) parts.push(`excluding ${rule.excludedFlairs.join(', ')}`);
  if (rule.minScore) parts.push(`with ${rule.minScore}+ points`);
  return parts.join(' ');
}
