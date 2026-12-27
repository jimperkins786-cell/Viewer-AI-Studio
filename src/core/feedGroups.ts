import { normalizeSubKey } from './ranking';
import type { FeedConfig, FeedGroup } from './types';

export const COMBO_FEED_PREFIX = 'combo:';
export const GROUP_FEED_PREFIX = 'group-';

export function isComboFeedId(feedId: string): boolean {
  return feedId.startsWith(COMBO_FEED_PREFIX);
}

export function isGroupFeedId(feedId: string): boolean {
  return feedId.startsWith(GROUP_FEED_PREFIX);
}

export function makeComboFeedId(feedIds: readonly string[]): string {
  const unique = Array.from(new Set(feedIds.map((id) => id.trim()).filter(Boolean)));
  return `${COMBO_FEED_PREFIX}${unique.map(encodeURIComponent).join(',')}`;
}

export function parseComboFeedId(feedId: string): string[] {
  if (!isComboFeedId(feedId)) return [];
  const body = feedId.slice(COMBO_FEED_PREFIX.length);
  if (!body) return [];
  const out: string[] = [];
  const seen = new Set<string>();
  for (const raw of body.split(',')) {
    if (!raw) continue;
    let decoded = raw;
    try {
      decoded = decodeURIComponent(raw);
    } catch {
      // Keep raw token if malformed
    }
    if (decoded && !seen.has(decoded)) {
      seen.add(decoded);
      out.push(decoded);
    }
  }
  return out;
}

export interface ResolvedFeedCollection {
  subreddits: string[];
  resolvedFeeds: FeedConfig[];
  missingFeedIds: string[];
}

/**
 * Resolves a list of member feed IDs into deduplicated subreddits.
 * Missing or not-yet-loaded member IDs are listed in `missingFeedIds` without breaking the group.
 */
export function resolveMemberFeeds(
  feedIds: readonly string[],
  feeds: readonly FeedConfig[],
): ResolvedFeedCollection {
  const byId = new Map<string, FeedConfig>();
  for (const f of feeds) byId.set(f.id, f);

  const subSet = new Set<string>();
  const resolvedFeeds: FeedConfig[] = [];
  const missingFeedIds: string[] = [];
  const seenFeed = new Set<string>();

  for (const id of feedIds) {
    if (!id || seenFeed.has(id)) continue;
    seenFeed.add(id);
    const feed = byId.get(id);
    if (!feed) {
      missingFeedIds.push(id);
      continue;
    }
    resolvedFeeds.push(feed);
    for (const raw of feed.subreddits) {
      const key = normalizeSubKey(raw);
      if (key) subSet.add(key);
    }
  }

  return {
    subreddits: Array.from(subSet),
    resolvedFeeds,
    missingFeedIds,
  };
}

/**
 * Resolves subreddits for a group or ad-hoc multi-browse feedId.
 * Returns `null` when `feedId` is neither a known group nor a combo feed.
 */
export function resolveGroupOrComboSubs(
  feedId: string,
  feeds: readonly FeedConfig[],
  feedGroups: readonly FeedGroup[],
): ResolvedFeedCollection | null {
  if (isComboFeedId(feedId)) {
    return resolveMemberFeeds(parseComboFeedId(feedId), feeds);
  }
  const group = feedGroups.find((g) => g.id === feedId);
  if (group) {
    return resolveMemberFeeds(group.feedIds, feeds);
  }
  if (isGroupFeedId(feedId)) {
    // Group link opened before prefs finished syncing or after group was deleted: never crash or fall back to starter subs
    return { subreddits: [], resolvedFeeds: [], missingFeedIds: [] };
  }
  return null;
}

export function resolveGroupOrComboName(
  feedId: string,
  feeds: readonly FeedConfig[],
  feedGroups: readonly FeedGroup[],
): string | null {
  const group = feedGroups.find((g) => g.id === feedId);
  if (group) return group.name;
  if (isComboFeedId(feedId)) {
    const ids = parseComboFeedId(feedId);
    const { resolvedFeeds } = resolveMemberFeeds(ids, feeds);
    if (resolvedFeeds.length === 0) return ids.length > 0 ? `${ids.length} feeds` : 'Combined Feed';
    if (resolvedFeeds.length <= 2) return resolvedFeeds.map((f) => f.name).join(' + ');
    return `${resolvedFeeds[0].name} + ${resolvedFeeds.length - 1} more`;
  }
  if (isGroupFeedId(feedId)) return 'Feed Group';
  return null;
}

export function reorderGroupsList(
  groups: readonly FeedGroup[],
  fromIndex: number,
  toIndex: number,
): FeedGroup[] {
  if (
    fromIndex < 0 ||
    toIndex < 0 ||
    fromIndex >= groups.length ||
    toIndex >= groups.length ||
    fromIndex === toIndex
  ) {
    return [...groups];
  }
  const next = [...groups];
  const [moved] = next.splice(fromIndex, 1);
  next.splice(toIndex, 0, moved);
  return next;
}
