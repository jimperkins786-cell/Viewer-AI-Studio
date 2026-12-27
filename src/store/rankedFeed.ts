import { makeSessionKey, orderByFeedSession } from '../core/feedSession';
import { applyHygieneFilters, applyReverseAndAnchorOrder } from '../core/qolLogic';
import {
  hasActivePostFilter,
  matchesPostFilter,
  type PostFilterCriteria,
} from '../core/postFilter';
import { mergeFrozenPrefix, normalizeSubKey, rankEqualizedPosts } from '../core/ranking';
import type { RankedPost, RedditPost } from '../core/types';
import type { ViewerStoreState } from './viewerStore';

/** Runs `compute` again only when one of its inputs is a different value. */
export function memoOnInputs<T>(): (inputs: unknown[], compute: () => T) => T {
  let last: { inputs: unknown[]; value: T } | null = null;
  return (inputs, compute) => {
    if (last && last.inputs.length === inputs.length && last.inputs.every((v, i) => Object.is(v, inputs[i]))) {
      return last.value;
    }
    const value = compute();
    last = { inputs, value };
    return value;
  };
}

export function filterCriteriaOf(st: ViewerStoreState): PostFilterCriteria {
  return {
    includeWords: st.inlineQuery,
    excludeWords: st.excludeWords,
    mediaFilter: st.mediaFilter,
    mediaTypes: st.mediaTypes,
    minScore: st.minScore,
    hasSoundOnly: st.hasSoundOnly,
    durationFilter: st.durationFilter,
    nsfwFilter: st.nsfwFilter,
    flairs: st.activeFlairFilters,
    excludedFlairs: st.excludedFlairFilters,
  };
}

/** Names what a background search was for, so its results are not mixed into another filter. */
export function filterScopeKey(st: ViewerStoreState): string {
  const mediaKey = st.mediaTypes.length > 0 ? [...st.mediaTypes].sort().join(',') : st.mediaFilter;
  return [
    st.activeSubreddit || st.activeFeedId,
    st.sortMode,
    st.timeWindow,
    st.inlineQuery.trim().toLowerCase(),
    st.excludeWords.trim().toLowerCase(),
    mediaKey,
    st.minScore,
    st.hasSoundOnly ? 'sound' : '',
    st.durationFilter,
    st.nsfwFilter,
    st.activeFlairFilters.join(','),
    st.excludedFlairFilters.join(','),
  ].join('|');
}

/** Deterministic session key for the currently open feed, sort, algorithm, and seed. */
export function activeFeedSessionKey(st: ViewerStoreState): string {
  const scope = st.activeSubreddit ? `r/${st.activeSubreddit}` : st.activeFeedId;
  const seed = st.algorithmSeeds[`${scope}:${st.algorithm}`] || 1;
  return makeSessionKey(scope, st.sortMode, st.timeWindow, st.algorithm, seed);
}

export interface FeedRanking {
  ranked: RankedPost[];
  /** Rank by post name. */
  order: Map<string, number>;
}

const memoRanking = memoOnInputs<FeedRanking>();
let previousRanked = new Map<string, { source: RedditPost; ranked: RankedPost }>();

/** Ranks everything loaded for the open feed, before any filter. */
export function rankFeed(st: ViewerStoreState): FeedRanking {
  const filterActive = hasActivePostFilter(filterCriteriaOf(st));
  const supplement =
    filterActive && st.filterSupplementKey === filterScopeKey(st) ? st.filterSupplementIds : null;
  const isNativeHome = !st.activeSubreddit && st.activeFeedId === 'reddit-home';
  const isGlobal =
    !st.activeSubreddit && (st.activeFeedId === 'global-popular' || st.activeFeedId === 'global-all');
  const seed = st.algorithmSeeds[`${st.activeSubreddit ? `r/${st.activeSubreddit}` : st.activeFeedId}:${st.algorithm}`];
  const sessionKey = activeFeedSessionKey(st);
  const session = st.feedSessions[sessionKey];
  const deckOffset = st.algorithm === 'round-robin' ? (session?.deckPos || 0) : 0;

  return memoRanking(
    [
      st.postsBySub, st.entities, st.nativeOrder, st.activeFeedId, st.activeSubreddit, st.feeds, st.feedGroups,
      st.account.subscribedSubs, st.followedUsers, st.settings.mutedSubreddits, st.sortMode,
      st.timeWindow, st.algorithm, st.weightsBySub, st.historicalMedians, seed, deckOffset,
      st.algorithm === 'zscore' ? st.readPostIds : null, supplement,
    ],
    () => {
      const activeSubs = isNativeHome || isGlobal
        ? Object.keys(st.postsBySub)
        : st.getActiveSubreddits().map(normalizeSubKey);
      const muted = new Set(st.settings.mutedSubreddits.map(normalizeSubKey));
      const postsMap: Record<string, RedditPost[]> = {};
      const seen = new Set<string>();
      for (const sub of activeSubs) {
        if (muted.has(sub) && !st.activeSubreddit) continue;
        const subPosts: RedditPost[] = [];
        for (const id of st.postsBySub[sub] || []) {
          const post = st.entities[id];
          if (post && !seen.has(post.fullName)) {
            seen.add(post.fullName);
            subPosts.push(post);
          }
        }
        if (subPosts.length > 0) postsMap[sub] = subPosts;
      }

      const allowed = isGlobal ? null : new Set(st.getActiveSubreddits().map(normalizeSubKey));
      for (const id of supplement || []) {
        const post = st.entities[id];
        if (!post || seen.has(post.fullName)) continue;
        const subKey = normalizeSubKey(post.subreddit);
        if (allowed && allowed.size > 0 && !allowed.has(subKey)) continue;
        seen.add(post.fullName);
        (postsMap[subKey] ||= []).push(post);
      }

      const nextRanked = new Map<string, { source: RedditPost; ranked: RankedPost }>();
      const sources = st.entities;
      const ranked = rankEqualizedPosts(postsMap, {
        sortMode: st.sortMode,
        timeWindow: st.timeWindow,
        algorithm: st.algorithm,
        weightsBySub: st.weightsBySub,
        historicalMedians: st.historicalMedians,
        readIds: st.readPostIds,
        seed,
        deckOffset,
        nativeOrder: st.nativeOrder,
      }).map((post) => {
        // Unchanged posts keep their object, so their cards do not have to be drawn again
        const source = sources[post.fullName];
        const old = previousRanked.get(post.fullName);
        const same = old && old.source === source && old.ranked.badgeText === post.badgeText;
        const kept = same ? old.ranked : post;
        nextRanked.set(post.fullName, { source, ranked: kept });
        return kept;
      });
      previousRanked = nextRanked;
      return { ranked, order: new Map(ranked.map((p, i) => [p.fullName, i])) };
    },
  );
}

const memoFiltered = memoOnInputs<RankedPost[]>();

/** The posts the open feed shows, in order. */
export function rankedFeedPosts(st: ViewerStoreState): RankedPost[] {
  const { ranked } = rankFeed(st);
  const s = st.settings;
  const keepsPlace = !st.reverseOrder;
  const session = keepsPlace ? st.feedSessions[activeFeedSessionKey(st)] || null : null;
  return memoFiltered(
    [
      ranked, session, keepsPlace ? st.lockedOrderIds : null, st.sweptReadIds, s.nsfwMode, s.hideRead,
      s.hideRead ? st.readPostIds : null, s.hideTextOnlyPosts, s.mutedKeywords, s.mutedDomains,
      s.suppressCrossSessionDupes, s.reduceSpamFloods, s.enableReverseScroll, st.subFilter,
      st.activeFlairFilters, st.excludedFlairFilters, st.nsfwFilter, st.inlineQuery, st.excludeWords,
      st.mediaFilter, st.mediaTypes, st.minScore, st.hasSoundOnly, st.durationFilter, st.mutedUsers,
      // Changes with every picture scrolled past, so only looked at when it matters
      s.suppressCrossSessionDupes ? st.viewedMediaUrls : null, st.reverseOrder, st.windowAnchor, st.anchorClimbActive,
      st.hasSoundOnly || st.durationFilter !== 'all' ? st.videoFactsVersion : 0,
    ],
    () => {
      const mutedKw = s.mutedKeywords.map((k) => k.toLowerCase()).filter(Boolean);
      const mutedDom = s.mutedDomains.map((d) => d.toLowerCase()).filter(Boolean);
      const criteria = filterCriteriaOf(st);
      const subFilter = st.subFilter ? normalizeSubKey(st.subFilter) : null;
      const ordered = !keepsPlace
        ? ranked
        : session && session.committed.length > 0
          ? orderByFeedSession(session, ranked)
          : mergeFrozenPrefix(st.lockedOrderIds, ranked);

      const matching = ordered.filter((p) => {
        if (p.hidden || st.sweptReadIds.has(p.id)) return false;
        if (s.nsfwMode === 'hide' && p.over18) return false;
        if (s.hideRead && st.readPostIds.has(p.id)) return false;
        if (s.hideTextOnlyPosts && p.mediaKind === 'self') return false;
        if (subFilter && normalizeSubKey(p.subreddit) !== subFilter) return false;
        if (mutedKw.length > 0) {
          const hay = `${p.title} ${p.flairText || ''}`.toLowerCase();
          if (mutedKw.some((kw) => hay.includes(kw))) return false;
        }
        if (mutedDom.length > 0) {
          const dom = p.domain.toLowerCase();
          if (mutedDom.some((d) => dom.includes(d))) return false;
        }
        return matchesPostFilter(p, criteria);
      });

      return applyReverseAndAnchorOrder(
        applyHygieneFilters(matching, {
          mutedUsers: new Set(st.mutedUsers.map((u) => u.toLowerCase())),
          viewedMediaUrls: st.viewedMediaUrls,
          suppressCrossSessionDupes: s.suppressCrossSessionDupes,
          reduceSpamFloods: s.reduceSpamFloods,
        }),
        {
          reverseOrder: s.enableReverseScroll && st.reverseOrder,
          windowAnchor: st.windowAnchor,
          anchorClimbActive: st.anchorClimbActive,
        },
      );
    },
  );
}
