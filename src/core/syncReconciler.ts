import type { FeedConfig, Multireddit, OutboxMutation, RedditPost } from './types';
import { normalizeSubKey } from './ranking';

export interface EntityPatch {
  likes?: 1 | 0 | -1;
  scoreDelta?: number;
  saved?: boolean;
  hidden?: boolean;
}

/**
 * Computes optimistic vote transition (t3_* or t1_*) and exact score delta.
 */
export function computeVoteTransition(
  currentLikes: 1 | 0 | -1,
  currentScore: number,
  targetDir: 1 | 0 | -1,
): { nextLikes: 1 | 0 | -1; nextScore: number; delta: number } {
  const nextLikes: 1 | 0 | -1 = currentLikes === targetDir ? 0 : targetDir;
  const delta = nextLikes - currentLikes;
  return {
    nextLikes,
    nextScore: Math.max(0, currentScore + delta),
    delta,
  };
}

/**
 * Reconciles incoming Reddit posts with our normalized entity map,
 * respecting pending outbox mutations (so in-flight votes/saves/hides never flicker back)
 * while letting Reddit be authoritative once no outbox job is pending.
 */
export function reconcilePostEntity(
  incoming: RedditPost,
  existing: RedditPost | undefined,
  pendingMutations: OutboxMutation[],
): RedditPost {
  const activeForPost = pendingMutations.filter(
    (m) => m.targetFullName === incoming.fullName,
  );
  if (activeForPost.length === 0) {
    // Reddit is authoritative: never OR with stale local arrays!
    return {
      ...incoming,
      // Preserve media if incoming came from a sparse listing while keeping authoritative flags
      gallery: incoming.gallery ?? existing?.gallery,
      video: incoming.video ?? existing?.video,
    };
  }

  // Re-apply only active unconfirmed outbox mutations on top of fresh Reddit data
  const merged: RedditPost = { ...incoming };
  for (const mut of activeForPost) {
    if (mut.type === 'vote') {
      const dir = mut.payload.dir as 1 | 0 | -1;
      const diff = dir - merged.likes;
      merged.likes = dir;
      merged.score = Math.max(0, merged.score + diff);
    } else if (mut.type === 'save') {
      merged.saved = Boolean(mut.payload.save);
    } else if (mut.type === 'hide') {
      merged.hidden = Boolean(mut.payload.hide);
    }
  }
  return merged;
}

/**
 * Authoritatively reconciles Reddit subscriptions:
 * Replaces synced subscriptions cleanly (unsubscribes made on official Reddit disappear locally)
 * while preserving user's custom per-subreddit weights in weightsBySub.
 */
export function reconcileSubscriptions(
  remoteSubs: string[],
  pendingMutations: OutboxMutation[],
): string[] {
  const set = new Set(remoteSubs.map(normalizeSubKey).filter(Boolean));
  for (const mut of pendingMutations) {
    if (mut.type !== 'subscribe') continue;
    const sub = normalizeSubKey(String(mut.payload.subreddit || ''));
    if (!sub) continue;
    if (mut.payload.action === 'sub') set.add(sub);
    else if (mut.payload.action === 'unsub') set.delete(sub);
  }
  return Array.from(set).sort((a, b) => a.localeCompare(b));
}

/**
 * Reconciles remote Reddit multireddits with local FeedConfig list by canonical sourcePath.
 * Eliminates duplicate feeds on re-sync and reflects upstream renames, additions, and removals.
 */
export function reconcileMultireddits(
  localCustomFeeds: FeedConfig[],
  remoteMultis: Multireddit[],
): FeedConfig[] {
  const nonMultiFeeds = localCustomFeeds.filter((f) => f.kind !== 'multi');
  const existingByPath = new Map(
    localCustomFeeds
      .filter((f) => f.kind === 'multi' && f.sourcePath)
      .map((f) => [f.sourcePath!.toLowerCase(), f]),
  );

  const syncedMultis: FeedConfig[] = remoteMultis.map((m) => {
    const normPath = m.path.replace(/^\/+/, '').toLowerCase();
    const prev = existingByPath.get(normPath);
    return {
      id: prev?.id || `multi-${normPath.replace(/[^a-z0-9]+/g, '-')}`,
      name: m.displayName || m.name,
      kind: 'multi',
      sourcePath: normPath,
      visibility: m.visibility,
      description: m.description,
      subreddits: Array.from(new Set(m.subreddits.map(normalizeSubKey).filter(Boolean))),
    };
  });

  return [...syncedMultis, ...nonMultiFeeds];
}

/**
 * Authoritatively reconciles a user library tab (Saved, Upvoted, Downvoted, Hidden)
 * from Reddit so items unsaved/unvoted on official Reddit are cleanly removed locally.
 */
export function reconcileLibraryList(
  remotePosts: RedditPost[],
  tab: 'saved' | 'upvoted' | 'downvoted' | 'hidden',
  pendingMutations: OutboxMutation[],
  localEntities: Record<string, RedditPost>,
): RedditPost[] {
  const byFullName = new Map<string, RedditPost>();

  for (const p of remotePosts) {
    byFullName.set(p.fullName, reconcilePostEntity(p, localEntities[p.fullName], pendingMutations));
  }

  // Apply optimistic local additions/removals currently in outbox
  for (const mut of pendingMutations) {
    const existing = byFullName.get(mut.targetFullName) || localEntities[mut.targetFullName];
    if (tab === 'saved' && mut.type === 'save') {
      if (mut.payload.save && existing) {
        byFullName.set(mut.targetFullName, { ...existing, saved: true });
      } else if (!mut.payload.save) {
        byFullName.delete(mut.targetFullName);
      }
    } else if (tab === 'hidden' && mut.type === 'hide') {
      if (mut.payload.hide && existing) {
        byFullName.set(mut.targetFullName, { ...existing, hidden: true });
      } else if (!mut.payload.hide) {
        byFullName.delete(mut.targetFullName);
      }
    } else if (tab === 'upvoted' && mut.type === 'vote') {
      if (mut.payload.dir === 1 && existing) {
        byFullName.set(mut.targetFullName, { ...existing, likes: 1 });
      } else {
        byFullName.delete(mut.targetFullName);
      }
    } else if (tab === 'downvoted' && mut.type === 'vote') {
      if (mut.payload.dir === -1 && existing) {
        byFullName.set(mut.targetFullName, { ...existing, likes: -1 });
      } else {
        byFullName.delete(mut.targetFullName);
      }
    }
  }

  return Array.from(byFullName.values());
}
