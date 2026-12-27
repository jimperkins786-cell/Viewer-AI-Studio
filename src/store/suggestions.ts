import type { StoreApi } from 'zustand';
import { apiClient, isNativeCapacitor, type SearchAsk } from '../core/apiClient';
import type { getPostPlays } from '../core/activityStats';
import { lookStrengths } from '../core/lookMatch';
import { ACTIVE_EMBEDDING_REVISION, compareLooks, knownPostEmbeddings, lookMatchingOn } from '../core/lookMatcher';
import { DRAWN_ONLY_SUBREDDITS, isExtremePostAllowed } from '../core/contentSafety';
import { personalIndex } from '../core/personalIndex';
import { knownPictureTags, pictureTaggingOn, tagPictures, verifySourcePostsProgressively } from '../core/pictureTagger';
import { getPostMediaFingerprint } from '../core/qolLogic';
import { normalizeSubKey } from '../core/ranking';
import { redgifsToPost } from '../core/redgifsPosts';
import { rule34ToPost } from '../core/rule34Posts';
import { isRule34Enabled, isRule34HideAiMade } from '../core/taggedSource';
import { loadTaughtTags, scoreTaughtTag } from '../core/taughtTags';
import {
  applyFeedbackToState,
  applyPreset,
  buildDeepSearchPlan,
  buildMultiSeedProfile,
  buildSearchPlan,
  dedupeCrossPlatform,
  DEFAULT_SUGGEST_OPTIONS,
  emptyFeedback,
  extractContentProfile,
  getPostTagsAndNiches,
  isBlockedBySafetyGuard,
  normalizeTag,
  rankCandidates,
  type ContentProfile,
  type SavedSuggestMix,
  type SuggestFeedback,
  type SuggestOptions,
  type SuggestPresetId,
  type TagRuleState,
  type TasteTieBreaker,
} from '../core/similarityEngine';
import { arrangeSuggestions, buildTaste, rateForTaste, type Suggestion, type Taste, type TasteSignal } from '../core/taste';
import type { RedditPost, TimeWindow } from '../core/types';
import { rememberVideoFacts } from '../core/videoFacts';
import type { ViewerStoreState } from './viewerStore';

export interface SuggestTrailEntry {
  key: string;
  label: string;
  seeds: RedditPost[];
  options: SuggestOptions;
  savedMixId?: string | null;
  savedMixName?: string | null;
}

/** The page with suggestions. `seed` / `seeds` are the starting post(s), or empty for "For You". */
export interface SuggestState {
  seed: RedditPost | null;
  seeds: RedditPost[];
  posts: RedditPost[];
  reasons: Record<string, string>;
  loading: boolean;
  loadingMore: boolean;
  refining: boolean;
  /** True while an explicit "Search deeper" sweep is running. */
  deepSearching: boolean;
  /** Number of deeper sweeps run on this suggestion page. */
  deepRounds: number;
  /** Pictures are being compared, see lookMatcher.ts. */
  comparing: boolean;
  /** The picture of the starting post is being read, see pictureTagger.ts. */
  tagging: boolean;
  done: boolean;
  /** Number of liked posts it is based on (For You). */
  basedOn: number;
  /** What it thinks the user likes most, to show on the page (For You). */
  likes: string[];
  /** Extracted tags/niches from the seed(s) for tri-state chips. */
  seedTags: string[];
  seedNiches: string[];
  commonalitySummary: string | null;
  options: SuggestOptions;
  feedback: SuggestFeedback;
  trail: SuggestTrailEntry[];
  activeMixId: string | null;
  activeMixName: string | null;
  relatedSubs: string[];
}

export const EMPTY_SUGGEST: SuggestState = {
  seed: null,
  seeds: [],
  posts: [],
  reasons: {},
  loading: false,
  loadingMore: false,
  refining: false,
  deepSearching: false,
  deepRounds: 0,
  comparing: false,
  tagging: false,
  done: false,
  basedOn: 0,
  likes: [],
  seedTags: [],
  seedNiches: [],
  commonalitySummary: null,
  options: { ...DEFAULT_SUGGEST_OPTIONS },
  feedback: emptyFeedback(),
  trail: [],
  activeMixId: null,
  activeMixName: null,
  relatedSubs: [],
};

interface Deps {
  store: StoreApi<ViewerStoreState>;
  reconcile: (post: RedditPost, existing: RedditPost | undefined) => RedditPost;
  plays: () => ReturnType<typeof getPostPlays>;
  loadLibrary: (tab: 'saved' | 'upvoted', posts: number) => Promise<void>;
}

interface Run {
  key: string;
  seeds: RedditPost[];
  profile: ContentProfile | null;
  round: number;
  emptyRounds: number;
  pool: Map<string, RedditPost>;
  shown: Set<string>;
  relatedSubs: Set<string>;
  busy: Promise<void> | null;
  startedAt: number;
  answers: number;
  taste: Taste | null;
  onNews: (() => void) | null;
  options: SuggestOptions;
  feedback: SuggestFeedback;
  /** Post -> how close its picture is to the seeds, or null when it could not be read. */
  looks: Map<string, number | null>;
  comparing: boolean;
}

const PAGE = 30;
/** How long the viewer waits for pictures to be compared before it queues what it has. */
const REEL_LOOKS_MS = 5000;
/** The same for reading the picture. The model alone needs five seconds to start. */
const REEL_TAGS_MS = 7000;
const WINDOWS: TimeWindow[] = ['month', 'year', 'week', 'all'];

function seedsKey(seeds: RedditPost[], mixId?: string | null): string {
  if (mixId) return `mix:${mixId}`;
  if (seeds.length === 0) return '';
  return seeds
    .map((s) => s.fullName)
    .sort()
    .join(',');
}

/** Everything here happens on this device; Reddit and RedGIFs only see ordinary searches and listings. */
export function createSuggestions({ store, reconcile, plays, loadLibrary }: Deps) {
  const get = store.getState;
  const runs = new Map<string, Run>();
  let refineTimer: ReturnType<typeof setTimeout> | null = null;

  const signals = (): { list: TasteSignal[]; background: string[] } => {
    const st = get();
    const list: TasteSignal[] = [];
    const used = new Set<string>();
    const add = (p: RedditPost | undefined, weight: number) => {
      if (!p || p.origin || used.has(p.fullName)) return;
      used.add(p.fullName);
      list.push({ sub: p.subreddit, author: p.author, title: p.title, over18: p.over18, weight });
    };
    for (const id of st.libraryItems.saved.slice(0, 400)) add(st.entities[id], 3);
    for (const id of st.libraryItems.upvoted.slice(0, 400)) add(st.entities[id], 2);
    const background: string[] = [];
    for (const p of Object.values(st.entities)) {
      if (p.saved) add(p, 3);
      else if (p.likes === 1) add(p, 2);
      else if (p.likes === -1) add(p, -2);
      else if (p.hidden) add(p, -1.5);
      else if (background.length < 1500) background.push(p.title);
    }
    for (const folder of st.savedFolders) for (const id of folder.postIds.slice(0, 200)) add(st.entities[id], 3);
    for (const p of plays().slice(0, 200)) {
      if (p.count < 2 && p.watchSec < 40) continue;
      if (used.has(p.fullName) || p.fullName.startsWith('rg_')) continue;
      list.push({ sub: p.sub, author: p.author, title: p.title, over18: p.over18, weight: Math.min(3, p.count * 0.5 + p.watchSec / 60) });
    }
    for (const user of st.followedUsers) list.push({ author: user, weight: 3 });
    for (const sub of st.account.subscribedSubs) list.push({ sub, weight: 0.3 });
    return { list, background };
  };

  const tasteNow = (): Taste => {
    const { list, background } = signals();
    return buildTaste(list, background);
  };

  const tasteToTieBreaker = (taste: Taste): TasteTieBreaker => {
    const subs: Record<string, number> = {};
    const creators: Record<string, number> = {};
    const tags: Record<string, number> = {};
    for (const [k, v] of taste.subs.entries()) if (v > 0) subs[k.toLowerCase()] = v;
    for (const [k, v] of taste.authors.entries()) if (v > 0) creators[k.toLowerCase()] = v;
    for (const [k, v] of taste.words.entries()) if (v > 0) tags[k.toLowerCase()] = v;
    return { subs, creators, tags };
  };

  const likedKeys = (m: Map<string, number>, keep: number) =>
    Array.from(m).filter(([, w]) => w > 0).slice(0, keep).map(([k]) => k);

  const slice = <T,>(list: T[], round: number, size: number): T[] => {
    if (list.length <= size) return list;
    const from = (round * size) % list.length;
    return [...list, ...list].slice(from, from + size);
  };

  const either = (field: string, values: string[]) => values.map((v) => `${field}:${v}`).join(' OR ');

  /** Posts that nobody tagged. Only adult ones, as those are the tags the model is used for. */
  const needPictureTags = (seeds: RedditPost[]): RedditPost[] =>
    !pictureTaggingOn() || get().settings.nsfwMode === 'hide'
      ? []
      : seeds.filter((s) => s.over18 && !isBlockedBySafetyGuard(s) && getPostTagsAndNiches(s).tags.length === 0 && !knownPictureTags(s));

  const withPictureTags = (seed: RedditPost): RedditPost => {
    const pictureTags = seed.over18 && get().settings.nsfwMode !== 'hide' ? knownPictureTags(seed) : undefined;
    return pictureTags?.length && getPostTagsAndNiches(seed).tags.length === 0 ? { ...seed, pictureTags } : seed;
  };

  const enrichSeeds = async (seeds: RedditPost[]): Promise<RedditPost[]> => {
    const out = await Promise.all(
      seeds.map(async (seed) => {
        const rgId =
          seed.video?.redgifsId || (seed.origin === 'redgifs' ? seed.id.replace(/^rg_/, '') : undefined);
        if (!rgId || (seed.redgifsTags && seed.redgifsTags.length > 0)) return seed;
        const meta = await apiClient.fetchRedgifsGif(rgId).catch(() => null);
        if (!meta) return seed;
        if (meta.tags?.length || meta.niches?.length || meta.duration) {
          rememberVideoFacts(rgId, {
            duration: meta.duration || seed.video?.duration || 0,
            hasAudio: meta.hasAudio ?? seed.video?.hasAudio ?? false,
            user: meta.user || (seed.origin === 'redgifs' ? seed.author : ''),
            tags: meta.tags,
            niches: meta.niches,
            views: meta.views,
          });
        }
        return {
          ...seed,
          redgifsTags: meta.tags?.length ? meta.tags : seed.redgifsTags,
          redgifsNiches: meta.niches?.length ? meta.niches : seed.redgifsNiches,
          redgifsViews: meta.views ?? seed.redgifsViews,
          video: seed.video
            ? {
                ...seed.video,
                duration: seed.video.duration ?? meta.duration,
                hasAudio: seed.video.hasAudio ?? Boolean(meta.hasAudio),
                width: seed.video.width ?? meta.width,
                height: seed.video.height ?? meta.height,
              }
            : seed.video,
        };
      }),
    );
    return out.map(withPictureTags);
  };

  const mayShow = (isSeedMode: boolean): ((p: RedditPost) => boolean) => {
    const st = get();
    const users = new Set(st.mutedUsers.map((u) => u.toLowerCase()));
    const subs = new Set(st.settings.mutedSubreddits.map(normalizeSubKey));
    const words = st.settings.mutedKeywords.map((k) => k.toLowerCase()).filter(Boolean);
    const hide = st.settings.nsfwMode === 'hide';
    const liked = new Set([...st.libraryItems.saved, ...st.libraryItems.upvoted, ...st.libraryItems.hidden]);
    return (p) => {
      if (isBlockedBySafetyGuard(p)) return false;
      if (p.hidden || p.stickied || p.mediaKind === 'self') return false;
      if (!isSeedMode && (liked.has(p.fullName) || p.saved || p.likes !== 0 || st.readPostIds.has(p.id))) return false;
      if (hide && p.over18) return false;
      if (users.has((p.author || '').toLowerCase())) return false;
      if (!p.origin && subs.has(normalizeSubKey(p.subreddit))) return false;
      const title = (p.title || '').toLowerCase();
      return !words.some((w) => title.includes(w));
    };
  };

  const currentKey = () => seedsKey(get().suggest.seeds, get().suggest.activeMixId);
  const isOnScreen = (run: Run) => currentKey() === run.key;

  const discoverRelatedSubs = async (run: Run): Promise<void> => {
    if (run.seeds.length === 0 || run.relatedSubs.size >= 8) return;
    const creators = (run.profile?.creators || []).slice(0, 2);
    const seedSubSet = new Set(run.profile?.subreddits || []);
    const counts = new Map<string, number>();

    await Promise.all(
      creators.map((creator) =>
        apiClient
          .fetchUserPosts(creator, 'submitted', 'new', 'all', null, 25)
          .then((res) => {
            for (const p of res.posts || []) {
              const s = normalizeSubKey(p.subreddit);
              if (s && !s.startsWith('u_') && !seedSubSet.has(s) && !isBlockedBySafetyGuard(p)) {
                counts.set(s, (counts.get(s) || 0) + 1);
              }
            }
          })
          .catch(() => {}),
      ),
    );

    const discovered = [...counts.entries()]
      .sort((a, b) => b[1] - a[1])
      .map(([s]) => s)
      .slice(0, 8);
    for (const s of discovered) run.relatedSubs.add(s);
    if (discovered.length > 0 && isOnScreen(run)) {
      store.setState((cur) => ({
        suggest: { ...cur.suggest, relatedSubs: [...run.relatedSubs] },
      }));
    }
  };

  const askForYouRound = async (run: Run, taste: Taste, onNews: () => void): Promise<void> => {
    const st = get();
    const t = WINDOWS[run.round % WINDOWS.length];
    const hide = st.settings.nsfwMode === 'hide';
    const asks: SearchAsk[] = [];
    const ask = (q: string, sort: string, window: TimeWindow, subs: string[] = []) =>
      asks.push({ q, sort, t: window, subs, nsfw: !hide, limit: 100 });

    const rating = hide || (taste.size > 0 && taste.nsfwShare < 0.08) ? ' nsfw:no' : taste.nsfwShare > 0.6 ? ' nsfw:yes' : '';
    const pairs = slice(taste.pairs, run.round, 8);
    for (let i = 0; i < pairs.length; i += 4) {
      ask(`(${pairs.slice(i, i + 4).map(([a, b]) => `(title:${a} title:${b})`).join(' OR ')})${rating}`, 'top', t);
    }
    const words = slice(likedKeys(taste.words, 40), run.round, 6);
    const known = likedKeys(taste.subs, 30).filter((s) => !s.startsWith('u_'));
    if (words.length > 0 && known.length > 0) ask(either('title', words), 'top', t, known);
    const authors = slice(likedKeys(taste.authors, 60), run.round, 12);
    for (let i = 0; i < authors.length; i += 6) ask(either('author', authors.slice(i, i + 6)), run.round % 2 ? 'top' : 'new', 'all');
    const subs = slice(likedKeys(taste.subs, 60).filter((s) => !s.startsWith('u_')), run.round, 16);
    const targetSubs = subs.length > 0 ? subs : st.getActiveSubreddits().slice(0, 16);

    const before = run.pool.size;
    run.round += 1;
    const take = (posts: RedditPost[]) => {
      for (const p of posts) {
        if (!run.pool.has(p.fullName) && !isBlockedBySafetyGuard(p)) {
          run.pool.set(p.fullName, p);
          personalIndex.record(p);
        }
      }
      onNews();
    };

    const likesDrawnOr3D =
      likedKeys(taste.subs, 25).some((s) => DRAWN_ONLY_SUBREDDITS.has(s.toLowerCase())) ||
      likedKeys(taste.words, 25).some((w) => /^(?:hentai|anime|3d|sfm|blender|rule34|comic|comics|doujinshi|paizuri|futanari|yuri)$/i.test(w));

    const r34Task =
      !hide && isRule34Enabled() && pictureTaggingOn() && likesDrawnOr3D
        ? (async () => {
            const seedWords = likedKeys(taste.words, 8).filter((w) => w.length >= 3).slice(0, 2);
            const r34Query = seedWords.length > 0 ? seedWords : ['anime'];
            const res = await apiClient
              .searchRule34({ tags: r34Query, pid: run.round - 1, limit: 24, hideAiMade: isRule34HideAiMade() })
              .catch(() => ({ items: [], pid: 0, filteredCount: 0 }));
            if (res.items.length > 0) {
              const posts = res.items.map(rule34ToPost);
              void verifySourcePostsProgressively(
                posts,
                (safePost) => take([safePost]),
                () => isOnScreen(run) && runs.get(run.key) === run,
              );
            }
          })()
        : undefined;

    await Promise.all([
      asks.length > 0 ? apiClient.searchMany(asks, (_i, res) => res && take(res.posts)) : undefined,
      targetSubs.length > 0
        ? apiClient
            .fetchPosts({ subs: targetSubs, sort: 'top', t, limit: targetSubs.length > 1 ? 25 : 100, softDeadlineMs: 1800 })
            .then((res) => {
              if (res.source !== 'seed') take(Object.values(res.postsBySub).flat());
            })
            .catch(() => {})
        : undefined,
      r34Task,
    ]);
    run.emptyRounds = run.pool.size > before ? 0 : run.emptyRounds + 1;
  };

  const askSimilarRound = async (run: Run, onNews: () => void): Promise<void> => {
    const st = get();
    const hide = st.settings.nsfwMode === 'hide';
    const profile = run.profile || buildMultiSeedProfile(run.seeds);
    run.profile = profile;

    const excludeSet = new Set(run.seeds.map((s) => s.fullName));
    const plan = buildSearchPlan(profile, run.options, [...run.relatedSubs]);
    const before = run.pool.size;
    const pageNum = Math.min(6, run.round + 1);
    const t = WINDOWS[run.round % WINDOWS.length];
    run.round += 1;
    const native = isNativeCapacitor();

    const take = (posts: RedditPost[]) => {
      let added = 0;
      for (const p of posts) {
        if (!p || excludeSet.has(p.fullName) || isBlockedBySafetyGuard(p)) continue;
        const existing = run.pool.get(p.fullName);
        if (!existing) {
          run.pool.set(p.fullName, p);
          personalIndex.record(p);
          added += 1;
        } else if (p.redgifsTags?.length && !existing.redgifsTags?.length) {
          run.pool.set(p.fullName, {
            ...existing,
            redgifsTags: p.redgifsTags,
            redgifsNiches: p.redgifsNiches,
            redgifsViews: p.redgifsViews,
          });
        }
      }
      // Learn related subreddits from Reddit matches
      for (const p of posts) {
        if (p.origin) continue;
        const s = normalizeSubKey(p.subreddit);
        if (s && !profile.subreddits.includes(s) && !s.startsWith('u_') && run.relatedSubs.size < 12) {
          run.relatedSubs.add(s);
        }
      }
      if (added > 0) onNews();
    };

    // 0. Instant local recall from the personal index (re-checked by safety guard)
    if (run.round === 1) {
      const seedEmb = run.seeds.length > 0 ? personalIndex.getEmbedding(run.seeds[0].fullName, ACTIVE_EMBEDDING_REVISION) : null;
      const localHits = personalIndex.query({
        tags: profile.tags,
        embedding: seedEmb || undefined,
        modelRevision: ACTIVE_EMBEDDING_REVISION,
        excludeIds: excludeSet,
        hideNsfw: hide,
        limit: 40,
      });
      if (localHits.length > 0) take(localHits.map((h) => h.post));
    }

    const tasks: Array<Promise<unknown>> = [];

    // 1. RedGIFs parallel tag & niche searches with fallback when strict pair returns nothing
    if (!hide && (profile.over18 || run.seeds.some((s) => s.origin === 'redgifs' || s.video?.redgifsId))) {
      const rgType = run.options.format === 'image' ? 'i' : run.options.format === 'video' ? 'g' : undefined;
      const primaryRg = plan.redgifsTags[0];
      const fallbackRg = plan.redgifsTags[1];
      if (primaryRg) {
        tasks.push(
          apiClient
            .searchRedgifs({ tags: primaryRg, order: plan.redgifsOrder, count: 40, page: pageNum, type: rgType })
            .then(async (res) => {
              const posts = res.items.map((item) => redgifsToPost(item, item.userName, native));
              if (posts.length > 0) {
                take(posts);
              } else if (fallbackRg) {
                const fb = await apiClient
                  .searchRedgifs({ tags: fallbackRg, order: plan.redgifsOrder, count: 40, page: pageNum, type: rgType })
                  .catch(() => ({ items: [] }));
                take(fb.items.map((item) => redgifsToPost(item, item.userName, native)));
              }
            })
            .catch(() => {}),
        );
      }
      if (plan.redgifsTags[1] && primaryRg) {
        tasks.push(
          apiClient
            .searchRedgifs({ tags: plan.redgifsTags[1], order: plan.redgifsOrder, count: 40, page: pageNum, type: rgType })
            .then((res) => take(res.items.map((item) => redgifsToPost(item, item.userName, native))))
            .catch(() => {}),
        );
      }
      for (const niche of plan.redgifsNiches.slice(0, 1)) {
        tasks.push(
          apiClient
            .searchRedgifs({ niche, order: plan.redgifsOrder, count: 40, page: pageNum, type: rgType })
            .then((res) => take(res.items.map((item) => redgifsToPost(item, item.userName, native))))
            .catch(() => {}),
        );
      }
      if (plan.redgifsCreator) {
        tasks.push(
          apiClient
            .fetchRedgifsUser(plan.redgifsCreator, pageNum, run.options.popularity === 'popular' ? 'top' : 'new')
            .then((res) => take(res.items.map((item) => redgifsToPost(item, item.userName || plan.redgifsCreator!, native))))
            .catch(() => {}),
        );
      }
    }

    // 1b. Rule34.xxx distinctive-first search with looser fallback + progressive visual safety check
    if (
      !hide &&
      isRule34Enabled() &&
      pictureTaggingOn() &&
      (profile.confirmedDrawnOr3D || run.seeds.some((s) => s.origin === 'rule34')) &&
      plan.rule34Queries.length > 0
    ) {
      const hideAi = isRule34HideAiMade();
      const pid = Math.max(0, run.round - 1);
      tasks.push(
        (async () => {
          let foundItems = [] as Awaited<ReturnType<typeof apiClient.searchRule34>>['items'];
          for (const qTags of plan.rule34Queries.slice(0, 3)) {
            const res = await apiClient
              .searchRule34({ tags: qTags, pid, limit: 30, hideAiMade: hideAi })
              .catch(() => ({ items: [], pid, filteredCount: 0 }));
            if (res.items.length > 0) {
              foundItems = res.items;
              break;
            }
          }
          if (foundItems.length > 0) {
            const r34Posts = foundItems.map(rule34ToPost);
            // Progressive visual underage check: show each post only after it passes!
            void verifySourcePostsProgressively(
              r34Posts,
              (safePost) => {
                take([safePost]);
                if (isOnScreen(run) && runs.get(run.key) === run) {
                  renderSimilarPool(run, run.taste || tasteNow(), Math.max(PAGE, get().suggest.posts.length), {}, !atTop());
                }
              },
              () => isOnScreen(run) && runs.get(run.key) === run,
            );
          }
        })(),
      );
    }

    // 2. Reddit searches using content tags (NOT clickbait title words) + creator listings
    const asks: SearchAsk[] = [];
    const rating = hide ? ' nsfw:no' : profile.over18 ? ' nsfw:yes' : ' nsfw:no';
    for (const q of [...plan.redditQueries.slice(0, 2), ...plan.redditSpellings]) {
      asks.push({
        q: `${q}${rating}`,
        sort: run.options.popularity === 'popular' ? 'top' : run.round === 1 ? 'relevance' : 'top',
        t: run.round === 1 ? 'all' : t,
        subs: run.options.place === 'same' ? plan.redditSubs.slice(0, 3) : [],
        nsfw: !hide,
        limit: 60,
      });
    }
    if (plan.redditCreators.length > 0 && run.round <= 2) {
      for (const creator of plan.redditCreators) {
        asks.push({
          q: `author:${creator}`,
          sort: run.round === 1 ? 'top' : 'new',
          t: 'all',
          subs: [],
          nsfw: !hide,
          limit: 60,
        });
      }
    }
    if (asks.length > 0) {
      tasks.push(apiClient.searchMany(asks, (_i, res) => res && take(res.posts)).catch(() => {}));
    }

    // 3. Seed & related subreddits listing
    if (plan.redditSubs.length > 0) {
      const sort = run.options.popularity === 'hidden-gems' ? 'new' : 'top';
      tasks.push(
        apiClient
          .fetchPosts({ subs: plan.redditSubs.slice(0, 5), sort, t, limit: 30, softDeadlineMs: 1800 })
          .then((res) => {
            if (res.source !== 'seed') take(Object.values(res.postsBySub).flat());
          })
          .catch(() => {}),
      );
    }

    // 4. Related-sub discovery on round 1 in parallel
    if (run.round === 1) {
      tasks.push(discoverRelatedSubs(run));
    }

    await Promise.all(tasks);
    run.emptyRounds = run.pool.size > before ? 0 : run.emptyRounds + 1;
  };

  const strengthsOf = (looks: Map<string, number | null>) => (lookMatchingOn() ? lookStrengths(looks) : undefined);

  /** Later the page is no longer re-sorted under the user. What changed counts for what is added below. */
  const atTop = () => (document.getElementById('viewer-main-scroll')?.scrollTop || 0) < 240;

  const rankPool = (run: Run, taste: Taste) => {
    const st = get();
    const ok = mayShow(true);
    const excludeIds = new Set(run.seeds.map((s) => s.fullName));
    const eligible: RedditPost[] = [];
    for (const raw of run.pool.values()) {
      const post = st.entities[raw.fullName] ? { ...raw, ...st.entities[raw.fullName], redgifsTags: raw.redgifsTags || st.entities[raw.fullName].redgifsTags, redgifsNiches: raw.redgifsNiches || st.entities[raw.fullName].redgifsNiches } : raw;
      if (ok(post)) eligible.push(post);
    }
    const embeddings = knownPostEmbeddings(eligible);
    const ranked = rankCandidates(
      eligible,
      run.profile || buildMultiSeedProfile(run.seeds),
      run.options,
      run.feedback,
      run.relatedSubs,
      tasteToTieBreaker(taste),
      excludeIds,
      strengthsOf(run.looks),
      embeddings,
    );

    // Optional local taught-tag boost (sorts results already found on this device)
    if (run.options.taughtTagId) {
      const taught = loadTaughtTags().find((m) => m.id === run.options.taughtTagId);
      if (taught) {
        for (const item of ranked) {
          const vec = embeddings.get(item.post.fullName);
          if (!vec) continue;
          const prob = scoreTaughtTag(taught, vec, ACTIVE_EMBEDDING_REVISION);
          if (prob !== null) {
            item.score += (prob - 0.5) * 10;
            if (prob >= 0.65) item.reason = `★ ${taught.name} · ${item.reason.split(' · ')[0]}`;
          }
        }
        ranked.sort((a, b) => b.score - a.score);
      }
    }
    return ranked;
  };

  /**
   * Re-ranks the entire loaded pool instantly for More like this (used on initial load, pagination, and every option change).
   * `keep` leaves the posts on the page where they are and only ranks what comes after them.
   */
  const renderSimilarPool = (run: Run, taste: Taste, limit: number, patch: Partial<SuggestState>, keep = false) => {
    if (!isOnScreen(run)) return;
    const profile = run.profile || buildMultiSeedProfile(run.seeds);
    let scored = rankPool(run, taste);
    if (keep) {
      const byId = new Map(scored.map((s) => [s.post.fullName, s]));
      const onPage = get().suggest.posts.flatMap((p) => byId.get(p.fullName) || []);
      const there = new Set(onPage);
      scored = [...onPage, ...scored.filter((s) => !there.has(s))];
    }
    const sliced = scored.slice(0, limit);
    run.shown = new Set(sliced.map((s) => s.post.fullName));

    store.setState((cur) => {
      const entities = { ...cur.entities };
      const reasons: Record<string, string> = {};
      const posts = sliced.map(({ post, reason }) => {
        reasons[post.fullName] = reason;
        const merged = reconcile(post, cur.entities[post.fullName]);
        entities[post.fullName] = {
          ...merged,
          ...(post.redgifsTags?.length ? { redgifsTags: post.redgifsTags } : {}),
          ...(post.redgifsNiches?.length ? { redgifsNiches: post.redgifsNiches } : {}),
          ...(post.redgifsViews !== undefined ? { redgifsViews: post.redgifsViews } : {}),
        };
        return entities[post.fullName];
      });
      return {
        entities,
        suggest: {
          ...cur.suggest,
          posts,
          reasons,
          seedTags: profile.tags,
          seedNiches: profile.niches,
          commonalitySummary: profile.commonalitySummary || null,
          relatedSubs: [...run.relatedSubs],
          options: run.options,
          feedback: run.feedback,
          ...patch,
        },
      };
    });
  };

  /**
   * Compares the pictures of the best results with the seeds and moves those that look alike up.
   * The page is only re-sorted while the user is still at its top. Later it counts for what is added below.
   */
  const matchLooks = async (run: Run): Promise<void> => {
    if (!lookMatchingOn() || run.comparing || run.seeds.length === 0 || !isOnScreen(run)) return;
    const posts = rankPool(run, run.taste || tasteNow()).map((s) => s.post);
    if (posts.every((p) => run.looks.has(p.fullName))) return;
    run.comparing = true;
    store.setState((s) => ({ suggest: { ...s.suggest, comparing: true } }));
    const found = await compareLooks(run.seeds, posts).catch(() => new Map<string, number | null>());
    run.comparing = false;
    for (const [id, closeness] of found) run.looks.set(id, closeness);
    if (!isOnScreen(run)) return;
    if (found.size > 0 && atTop() && runs.get(run.key) === run) {
      renderSimilarPool(run, run.taste || tasteNow(), Math.max(PAGE, get().suggest.posts.length), { comparing: false });
    } else {
      store.setState((s) => ({ suggest: { ...s.suggest, comparing: false } }));
    }
  };

  /** Reads the picture of a post that nobody tagged, then searches again with what is in it. */
  const searchByPicture = async (run: Run): Promise<void> => {
    const bare = needPictureTags(run.seeds);
    // A saved mix has its own tags
    if (bare.length === 0 || run.key.startsWith('mix:') || !isOnScreen(run)) return;
    const wanted = () => isOnScreen(run) && runs.get(run.key) === run;
    store.setState((s) => ({ suggest: { ...s.suggest, tagging: true } }));
    await tagPictures(bare, wanted);
    if (!wanted()) return;
    const seeds = run.seeds.map(withPictureTags);
    store.setState((s) => ({ suggest: { ...s.suggest, tagging: false } }));
    if (!seeds.some((s) => s.pictureTags)) return;
    await run.busy?.catch(() => {});
    if (!wanted()) return;
    run.seeds = seeds;
    run.profile = buildMultiSeedProfile(seeds);
    // These are new questions, so they start at the first page again
    run.round = 0;
    run.emptyRounds = 0;
    const render = (patch: Partial<SuggestState>) =>
      renderSimilarPool(run, run.taste || tasteNow(), Math.max(PAGE, get().suggest.posts.length), patch, !atTop());
    render({ refining: true, done: false });
    run.busy = askSimilarRound(run, () => render({ refining: true })).finally(() => {
      run.busy = null;
    });
    await run.busy.catch(() => {});
    render({ refining: false });
  };

  /** Adds the next page for For You (non-seed mode). */
  const addForYouPage = (run: Run, taste: Taste, patch: Partial<SuggestState>) => {
    if (!isOnScreen(run)) return;
    const st = get();
    const ok = mayShow(false);
    const seen = new Set(st.suggest.posts.map((p) => getPostMediaFingerprint(p)).filter(Boolean));
    const candidates: Suggestion[] = [];
    const likedTasteWords = [...likedKeys(taste.words, 40), ...likedKeys(taste.subs, 40)];
    for (const raw of run.pool.values()) {
      if (run.shown.has(raw.fullName)) continue;
      const post = st.entities[raw.fullName] || raw;
      if (!ok(post)) continue;
      if (!isExtremePostAllowed(post, { likedTags: likedTasteWords })) continue;
      const fp = getPostMediaFingerprint(post);
      if (fp && seen.has(fp)) continue;
      if (fp) seen.add(fp);
      const own = rateForTaste(post, taste);
      candidates.push({ post, ...own });
    }
    const picked = arrangeSuggestions(candidates, st.suggest.posts, PAGE);
    store.setState((cur) => {
      const entities = { ...cur.entities };
      const reasons = { ...cur.suggest.reasons };
      const posts = picked.map(({ post, reason }) => {
        run.shown.add(post.fullName);
        reasons[post.fullName] = reason;
        entities[post.fullName] = reconcile(post, cur.entities[post.fullName]);
        return entities[post.fullName];
      });
      return {
        entities,
        suggest: {
          ...cur.suggest,
          posts: [...cur.suggest.posts, ...posts],
          reasons,
          basedOn: taste.size,
          likes: [
            ...likedKeys(taste.subs, 4).filter((s) => !s.startsWith('u_')).map((s) => `r/${s}`),
            ...likedKeys(taste.authors, 2).map((a) => `u/${a}`),
            ...likedKeys(taste.words, 4),
          ],
          ...patch,
        },
      };
    });
  };

  const unusedForYou = (run: Run) => {
    const ok = mayShow(false);
    let n = 0;
    for (const [id, p] of run.pool) if (!run.shown.has(id) && ok(p)) n += 1;
    return n;
  };

  const begin = (
    seeds: RedditPost[],
    options: SuggestOptions,
    mixId: string | null = null,
    initialProfile?: ContentProfile | null,
  ): Run => {
    const key = seedsKey(seeds, mixId);
    const known = runs.get(key);
    const run: Run = {
      key,
      seeds,
      profile: initialProfile || (seeds.length > 0 ? buildMultiSeedProfile(seeds) : null),
      round: seeds.length === 0 ? known?.round || 0 : 0,
      emptyRounds: 0,
      pool: new Map(),
      shown: seeds.length === 0 ? new Set(known?.shown) : new Set(),
      relatedSubs: new Set(),
      busy: null,
      startedAt: Date.now(),
      answers: 0,
      taste: null,
      onNews: null,
      options: { ...options, tagRules: { ...options.tagRules } },
      feedback: emptyFeedback(),
      looks: new Map(),
      comparing: false,
    };
    runs.delete(key);
    runs.set(key, run);
    if (runs.size > 10) runs.delete(runs.keys().next().value as string);

    run.busy = (async () => {
      if (seeds.length > 0) {
        const enriched = await enrichSeeds(seeds);
        run.seeds = enriched;
        const freshProfile = buildMultiSeedProfile(enriched);
        run.profile = initialProfile
          ? {
              ...freshProfile,
              tags: Array.from(new Set([...freshProfile.tags, ...initialProfile.tags])).slice(0, 14),
              niches: Array.from(new Set([...freshProfile.niches, ...initialProfile.niches])),
            }
          : freshProfile;
        if (isOnScreen(run)) {
          store.setState((cur) => ({
            suggest: {
              ...cur.suggest,
              seed: enriched[0] || cur.suggest.seed,
              seeds: enriched,
              seedTags: run.profile!.tags,
              seedNiches: run.profile!.niches,
              commonalitySummary: run.profile!.commonalitySummary || null,
            },
          }));
        }
        run.taste = tasteNow();
        await askSimilarRound(run, () => {
          run.answers += 1;
          run.onNews?.();
        });
      } else {
        const library = Promise.all([loadLibrary('saved', 300), loadLibrary('upvoted', 300)]).catch(() => {});
        if (tasteNow().size < 10) await Promise.race([library, new Promise((r) => setTimeout(r, 3500))]);
        run.taste = tasteNow();
        await askForYouRound(run, run.taste, () => {
          run.answers += 1;
          run.onNews?.();
        });
      }
    })().finally(() => {
      run.busy = null;
    });
    return run;
  };

  const isFresh = (run: Run | undefined) => Boolean(run && Date.now() - run.startedAt < 10 * 60_000);

  const prepare = (seed: RedditPost | null) => {
    const seeds = seed ? [seed] : [];
    const key = seedsKey(seeds);
    if ((get().rateLimitRemaining ?? 1000) < 200 || isFresh(runs.get(key))) return;
    begin(seeds, DEFAULT_SUGGEST_OPTIONS);
  };

  const startMany = async (
    seeds: RedditPost[],
    opts?: {
      fresh?: boolean;
      options?: SuggestOptions;
      trail?: SuggestTrailEntry[];
      mixId?: string | null;
      mixName?: string | null;
      initialProfile?: ContentProfile | null;
    },
  ): Promise<void> => {
    const fresh = Boolean(opts?.fresh);
    const mixId = opts?.mixId ?? null;
    const mixName = opts?.mixName ?? null;
    const key = seedsKey(seeds, mixId);
    const known = runs.get(key);
    const activeOptions = opts?.options
      ? { ...DEFAULT_SUGGEST_OPTIONS, ...opts.options, tagRules: { ...opts.options.tagRules } }
      : { ...DEFAULT_SUGGEST_OPTIONS };

    if (known && !fresh && !opts?.options && get().suggest.posts.length > 0 && isOnScreen(known)) return;
    const prepared = !fresh && !opts?.options && known && isFresh(known) && known.shown.size === 0;
    const run = prepared ? known : begin(seeds, activeOptions, mixId, opts?.initialProfile);
    const initialProf = run.profile || (seeds.length > 0 ? buildMultiSeedProfile(seeds) : null);

    store.setState({
      suggest: {
        ...EMPTY_SUGGEST,
        seed: seeds[0] || null,
        seeds,
        loading: true,
        options: activeOptions,
        seedTags: initialProf?.tags || [],
        seedNiches: initialProf?.niches || [],
        commonalitySummary: initialProf?.commonalitySummary || null,
        trail: opts?.trail ?? [],
        activeMixId: mixId,
        activeMixName: mixName,
      },
    });

    let shown = false;
    const showFirst = () => {
      if (shown || !run.taste || run.pool.size === 0 || runs.get(key) !== run) return;
      shown = true;
      if (seeds.length > 0) renderSimilarPool(run, run.taste, PAGE, { loading: false });
      else addForYouPage(run, run.taste, { loading: false });
    };
    run.onNews = () => {
      if (seeds.length > 0 ? run.answers >= 1 && run.pool.size >= 16 : run.answers >= 2 && unusedForYou(run) >= 90) {
        showFirst();
      }
    };
    run.onNews();
    const timer = setTimeout(showFirst, 2200);
    await run.busy?.catch(() => {});
    clearTimeout(timer);
    run.onNews = null;
    if (runs.get(key) !== run || !isOnScreen(run)) return;
    if (seeds.length > 0) {
      renderSimilarPool(run, run.taste || tasteNow(), Math.max(PAGE, get().suggest.posts.length), { loading: false });
    } else if (!shown) {
      addForYouPage(run, run.taste || tasteNow(), { loading: false });
    }
    if (get().suggest.posts.length < 10) await more();
    const looks = matchLooks(run);
    // The page is there already, this only improves it
    void searchByPicture(run)
      .then(() => looks)
      .then(() => matchLooks(run));
  };

  const start = async (seed: RedditPost | null, fresh = false): Promise<void> => {
    await startMany(seed ? [seed] : [], { fresh });
  };

  const startSavedMix = async (mix: SavedSuggestMix): Promise<void> => {
    const st = get();
    const resolvedSeeds: RedditPost[] = [];
    for (const id of mix.seedIds) {
      if (st.entities[id]) resolvedSeeds.push(st.entities[id]);
    }
    const syntheticProfile: ContentProfile = {
      tags: mix.seedTags,
      tagWeights: Object.fromEntries(mix.seedTags.map((t, i) => [t, Math.max(0.7, 1.4 - i * 0.08)])),
      niches: mix.seedNiches,
      creators: mix.seedAuthors.map((a) => a.toLowerCase()),
      subreddits: mix.seedSubreddits.map((s) => s.toLowerCase()),
      cast: null,
      style: null,
      moods: [],
      format: 'video',
      orientation: null,
      lengthBucket: null,
      hasSound: false,
      popularity: 'mid',
      over18: true,
      commonalitySummary: `Saved mix · ${mix.seedTags.slice(0, 5).join(', ')}`,
    };
    if (resolvedSeeds.length === 0) {
      // Build a lightweight synthetic seed post so all controls & search work seamlessly even after cache clear
      resolvedSeeds.push({
        id: mix.seedIds[0] || mix.id,
        fullName: mix.seedIds[0] || mix.id,
        subreddit: mix.seedSubreddits[0] || 'RedGIFs',
        subredditPrefixed: mix.seedSubreddits[0] ? `r/${mix.seedSubreddits[0]}` : 'RedGIFs',
        author: mix.seedAuthors[0] || 'SavedMix',
        title: mix.seedTitles[0] || mix.name,
        selftext: '',
        url: '',
        permalink: '',
        domain: 'redgifs.com',
        createdUtc: Math.floor(mix.createdAt / 1000),
        score: 0,
        upvoteRatio: 1,
        numComments: 0,
        likes: 0,
        saved: false,
        hidden: false,
        over18: true,
        spoiler: false,
        stickied: false,
        mediaKind: 'video',
        isComic: false,
        redgifsTags: mix.seedTags,
        redgifsNiches: mix.seedNiches,
      });
    }
    await startMany(resolvedSeeds, {
      fresh: true,
      options: mix.options,
      mixId: mix.id,
      mixName: mix.name,
      initialProfile: syntheticProfile,
    });
  };

  const scheduleBackgroundRefine = (run: Run) => {
    if (refineTimer) clearTimeout(refineTimer);
    refineTimer = setTimeout(() => {
      refineTimer = null;
      if (!isOnScreen(run) || run.seeds.length === 0) return;
      store.setState((s) => ({ suggest: { ...s.suggest, refining: true } }));
      void askSimilarRound(run, () => {
        if (isOnScreen(run)) {
          renderSimilarPool(run, run.taste || tasteNow(), Math.max(PAGE, get().suggest.posts.length), { refining: true });
        }
      }).finally(() => {
        if (isOnScreen(run)) {
          renderSimilarPool(run, run.taste || tasteNow(), Math.max(PAGE, get().suggest.posts.length), { refining: false });
          void matchLooks(run);
        }
      });
    }, 320);
  };

  const updateOptions = (patch: Partial<SuggestOptions>) => {
    const key = currentKey();
    const run = runs.get(key);
    const curSuggest = get().suggest;
    const nextOptions: SuggestOptions = {
      ...curSuggest.options,
      ...patch,
      tagRules: patch.tagRules ? { ...patch.tagRules } : { ...curSuggest.options.tagRules },
    };
    if (!run) {
      store.setState((s) => ({ suggest: { ...s.suggest, options: nextOptions } }));
      return;
    }
    run.options = nextOptions;
    // Instant local re-order on what's already loaded, then fetch more in background
    renderSimilarPool(run, run.taste || tasteNow(), Math.max(PAGE, curSuggest.posts.length), { options: nextOptions });
    scheduleBackgroundRefine(run);
  };

  const selectPreset = (preset: SuggestPresetId) => {
    const cur = get().suggest.options;
    updateOptions(applyPreset(cur, preset));
  };

  const toggleTagRule = (rawTag: string, forcedState?: TagRuleState | 'neutral') => {
    const tag = normalizeTag(rawTag);
    if (!tag) return;
    const curRules = { ...get().suggest.options.tagRules };
    const current = curRules[tag];
    const next =
      forcedState !== undefined
        ? forcedState
        : current === 'must'
          ? 'avoid'
          : current === 'avoid'
            ? // A tag or niche of the post counts a little by itself; one the user added has to say so
              get().suggest.seedTags.includes(tag) || get().suggest.seedNiches.includes(tag)
              ? 'neutral'
              : 'like'
            : 'must';
    if (next === 'neutral') delete curRules[tag];
    else curRules[tag] = next;
    updateOptions({ tagRules: curRules });
  };

  const resetOptions = () => {
    updateOptions({ ...DEFAULT_SUGGEST_OPTIONS, tagRules: {}, fuzzyByTag: {}, relaxMustTags: false });
  };

  /**
   * Explicit "Search deeper" sweep: fans out wider across Reddit (multiple time windows, pairs,
   * individual required tags, and synonyms), RedGIFs (deeper page + tags), and Rule34 (multiple queries).
   */
  const searchDeeper = async (): Promise<void> => {
    const st = get();
    const run = runs.get(currentKey());
    if (!run || run.seeds.length === 0 || st.suggest.deepSearching) return;

    const hide = st.settings.nsfwMode === 'hide';
    const native = isNativeCapacitor();
    const profile = run.profile || buildMultiSeedProfile(run.seeds);
    run.profile = profile;
    run.emptyRounds = 0;
    const excludeSet = new Set(run.seeds.map((s) => s.fullName));
    const plan = buildDeepSearchPlan(profile, run.options, [...run.relatedSubs]);
    const deepIdx = st.suggest.deepRounds;
    const targetCount = Math.max(PAGE, st.suggest.posts.length + PAGE);
    const taste = run.taste || tasteNow();

    store.setState((s) => ({
      suggest: { ...s.suggest, deepSearching: true, refining: true, done: false },
    }));

    const take = (posts: RedditPost[]) => {
      let added = 0;
      for (const p of posts) {
        if (!p || excludeSet.has(p.fullName) || isBlockedBySafetyGuard(p)) continue;
        const existing = run.pool.get(p.fullName);
        if (!existing) {
          run.pool.set(p.fullName, p);
          personalIndex.record(p);
          added += 1;
        } else if (p.redgifsTags?.length && !existing.redgifsTags?.length) {
          run.pool.set(p.fullName, {
            ...existing,
            redgifsTags: p.redgifsTags,
            redgifsNiches: p.redgifsNiches,
            redgifsViews: p.redgifsViews,
          });
        }
      }
      if (added > 0 && isOnScreen(run) && runs.get(run.key) === run) {
        renderSimilarPool(run, taste, targetCount, { deepSearching: true, refining: true }, !atTop());
      }
    };

    const tasks: Array<Promise<unknown>> = [];
    const rating = hide ? ' nsfw:no' : profile.over18 ? ' nsfw:yes' : ' nsfw:no';

    // 1. Deeper Reddit queries across multiple tag pairs, individual must-tags, and synonyms
    const timeWin: TimeWindow = deepIdx % 2 === 0 ? 'all' : 'year';
    const sortMode = deepIdx % 2 === 0 ? 'top' : 'new';
    const asks: SearchAsk[] = [];
    for (const q of plan.redditQueries.slice(0, 6)) {
      asks.push({
        q: `${q}${rating}`,
        sort: sortMode,
        t: timeWin,
        subs: run.options.place === 'same' ? plan.redditSubs.slice(0, 5) : [],
        nsfw: !hide,
        limit: 80,
      });
    }
    for (const q of plan.redditSpellings.slice(0, 2)) {
      asks.push({
        q: `${q}${rating}`,
        sort: 'relevance',
        t: 'all',
        subs: [],
        nsfw: !hide,
        limit: 80,
      });
    }
    if (asks.length > 0) {
      tasks.push(apiClient.searchMany(asks, (_i, res) => res && take(res.posts)).catch(() => {}));
    }

    // 2. Deeper subreddit listings (top/all + top/year)
    if (plan.redditSubs.length > 0) {
      tasks.push(
        apiClient
          .fetchPosts({ subs: plan.redditSubs.slice(0, 6), sort: 'top', t: timeWin, limit: 40, softDeadlineMs: 2500 })
          .then((res) => {
            if (res.source !== 'seed') take(Object.values(res.postsBySub).flat());
          })
          .catch(() => {}),
      );
    }

    // 3. Deeper RedGIFs queries (bounded to at most 3 calls to avoid 429)
    if (!hide && (profile.over18 || run.seeds.some((s) => s.origin === 'redgifs' || s.video?.redgifsId))) {
      const rgType = run.options.format === 'image' ? 'i' : run.options.format === 'video' ? 'g' : undefined;
      const rgPage = Math.min(8, run.round + deepIdx + 2);
      const rgBatch = plan.redgifsTags.slice(deepIdx * 2, deepIdx * 2 + 2);
      const fallbackBatch = rgBatch.length > 0 ? rgBatch : plan.redgifsTags.slice(0, 2);
      for (const tags of fallbackBatch) {
        tasks.push(
          apiClient
            .searchRedgifs({ tags, order: plan.redgifsOrder, count: 40, page: rgPage, type: rgType })
            .then((res) => take(res.items.map((item) => redgifsToPost(item, item.userName, native))))
            .catch(() => {}),
        );
      }
      if (plan.redgifsNiches[0]) {
        tasks.push(
          apiClient
            .searchRedgifs({ niche: plan.redgifsNiches[0], order: plan.redgifsOrder, count: 40, page: rgPage, type: rgType })
            .then((res) => take(res.items.map((item) => redgifsToPost(item, item.userName, native))))
            .catch(() => {}),
        );
      }
    }

    // 4. Deeper Rule34 queries (try up to 3 distinct query combos + next page, verified progressively)
    if (
      !hide &&
      isRule34Enabled() &&
      pictureTaggingOn() &&
      (profile.confirmedDrawnOr3D || run.seeds.some((s) => s.origin === 'rule34')) &&
      plan.rule34Queries.length > 0
    ) {
      const hideAi = isRule34HideAiMade();
      const pid = Math.min(10, run.round + deepIdx);
      const querySlice = plan.rule34Queries.slice(0, 3);
      tasks.push(
        (async () => {
          const collected: ReturnType<typeof rule34ToPost>[] = [];
          const seenR34 = new Set<string>();
          for (const qTags of querySlice) {
            const res = await apiClient
              .searchRule34({ tags: qTags, pid, limit: 30, hideAiMade: hideAi })
              .catch(() => ({ items: [], pid, filteredCount: 0 }));
            for (const item of res.items) {
              const p = rule34ToPost(item);
              if (!seenR34.has(p.fullName)) {
                seenR34.add(p.fullName);
                collected.push(p);
              }
            }
          }
          if (collected.length > 0) {
            void verifySourcePostsProgressively(
              collected,
              (safePost) => take([safePost]),
              () => isOnScreen(run) && runs.get(run.key) === run,
            );
          }
        })(),
      );
    }

    run.round += 1;
    await Promise.all(tasks);

    if (isOnScreen(run) && runs.get(run.key) === run) {
      renderSimilarPool(
        run,
        taste,
        targetCount,
        {
          deepSearching: false,
          refining: false,
          deepRounds: deepIdx + 1,
          done: false,
        },
        !atTop(),
      );
      void matchLooks(run);
    }
  };

  const steer = (post: RedditPost, direction: 'more' | 'less') => {
    const key = currentKey();
    const run = runs.get(key);
    const nextFeedback = applyFeedbackToState(get().suggest.feedback, post, direction);
    if (!run) {
      store.setState((s) => ({ suggest: { ...s.suggest, feedback: nextFeedback } }));
      return;
    }
    run.feedback = nextFeedback;
    renderSimilarPool(run, run.taste || tasteNow(), Math.max(PAGE, get().suggest.posts.length), { feedback: nextFeedback });
    if (direction === 'more') scheduleBackgroundRefine(run);
  };

  const more = async (): Promise<void> => {
    const st = get();
    const run = runs.get(currentKey());
    if (!run || st.suggest.loadingMore || st.suggest.done) return;
    const taste = tasteNow();

    if (run.seeds.length > 0) {
      const targetCount = st.suggest.posts.length + PAGE;
      const keep = run.looks.size > 0;
      store.setState((s) => ({ suggest: { ...s.suggest, loadingMore: true } }));
      for (let i = 0; i < 2 && run.emptyRounds < 2; i += 1) {
        await (run.busy ?? askSimilarRound(run, () => {}));
        renderSimilarPool(run, taste, targetCount, { loading: false, loadingMore: true }, keep);
        if (get().suggest.posts.length >= targetCount) break;
      }
      renderSimilarPool(run, taste, targetCount, {
        loading: false,
        loadingMore: false,
        done: run.emptyRounds >= 2 && get().suggest.posts.length < targetCount,
      }, keep);
      void matchLooks(run);
      return;
    }

    if (unusedForYou(run) < PAGE) {
      store.setState((s) => ({ suggest: { ...s.suggest, loadingMore: true } }));
      for (let i = 0; i < 3 && unusedForYou(run) < PAGE && run.emptyRounds < 2; i += 1) {
        await (run.busy ?? askForYouRound(run, taste, () => {}));
      }
    }
    addForYouPage(run, taste, { loading: false, loadingMore: false, done: run.emptyRounds >= 2 && unusedForYou(run) <= PAGE });
    if (!run.busy && unusedForYou(run) < PAGE * 3 && run.emptyRounds < 2) {
      run.busy = askForYouRound(run, taste, () => {}).finally(() => {
        run.busy = null;
      });
    }
  };

  /** Fast 1-round similar fetch specifically for "Stay in Reels" mode. */
  const fetchSimilarForReel = async (
    seed: RedditPost,
    preset: SuggestPresetId = 'balanced',
  ): Promise<{ posts: RedditPost[]; reasons: Record<string, string> }> => {
    let enriched = (await enrichSeeds([seed]))[0] || seed;
    const bare = needPictureTags([enriched]);
    if (bare.length > 0) {
      await Promise.race([tagPictures(bare, () => true), new Promise((r) => setTimeout(r, REEL_TAGS_MS))]);
      enriched = withPictureTags(enriched);
    }
    const profile = extractContentProfile(enriched);
    const options = applyPreset(DEFAULT_SUGGEST_OPTIONS, preset);
    const plan = buildSearchPlan(profile, options, []);
    const hide = get().settings.nsfwMode === 'hide';
    const native = isNativeCapacitor();
    const collected: RedditPost[] = [];

    const tasks: Array<Promise<unknown>> = [];
    if (
      !hide &&
      isRule34Enabled() &&
      pictureTaggingOn() &&
      (profile.confirmedDrawnOr3D || enriched.origin === 'rule34') &&
      plan.rule34Queries.length > 0
    ) {
      const hideAi = isRule34HideAiMade();
      tasks.push(
        (async () => {
          for (const qTags of plan.rule34Queries.slice(0, 2)) {
            const res = await apiClient
              .searchRule34({ tags: qTags, pid: 0, limit: 16, hideAiMade: hideAi })
              .catch(() => ({ items: [], pid: 0, filteredCount: 0 }));
            if (res.items.length > 0) {
              const verified: RedditPost[] = [];
              await Promise.race([
                verifySourcePostsProgressively(
                  res.items.map(rule34ToPost),
                  (safePost) => verified.push(safePost),
                  () => true,
                ),
                new Promise<void>((r) => setTimeout(r, REEL_TAGS_MS)),
              ]);
              collected.push(...verified);
              break;
            }
          }
        })(),
      );
    }
    if (!hide && (profile.over18 || enriched.origin === 'redgifs' || enriched.video?.redgifsId)) {
      for (const tags of plan.redgifsTags.slice(0, 2)) {
        tasks.push(
          apiClient
            .searchRedgifs({ tags, order: plan.redgifsOrder, count: 30, page: 1 })
            .then((res) => collected.push(...res.items.map((item) => redgifsToPost(item, item.userName, native))))
            .catch(() => {}),
        );
      }
      if (plan.redgifsNiches[0]) {
        tasks.push(
          apiClient
            .searchRedgifs({ niche: plan.redgifsNiches[0], order: plan.redgifsOrder, count: 30, page: 1 })
            .then((res) => collected.push(...res.items.map((item) => redgifsToPost(item, item.userName, native))))
            .catch(() => {}),
        );
      }
    }
    const asks: SearchAsk[] = plan.redditQueries.slice(0, 2).map((q) => ({
      q: `${q}${hide ? ' nsfw:no' : profile.over18 ? ' nsfw:yes' : ' nsfw:no'}`,
      sort: 'relevance',
      t: 'all',
      subs: [],
      nsfw: !hide,
      limit: 40,
    }));
    if (asks.length > 0) {
      tasks.push(
        apiClient.searchMany(asks, (_i, res) => {
          if (res?.posts) collected.push(...res.posts);
        }),
      );
    }
    if (plan.redditSubs.length > 0) {
      tasks.push(
        apiClient
          .fetchPosts({ subs: plan.redditSubs.slice(0, 3), sort: 'top', t: 'month', limit: 25, softDeadlineMs: 1600 })
          .then((res) => {
            if (res.source !== 'seed') collected.push(...Object.values(res.postsBySub).flat());
          })
          .catch(() => {}),
      );
    }
    await Promise.all(tasks);

    const ok = mayShow(true);
    const deduped = dedupeCrossPlatform(collected, new Set([enriched.fullName])).filter(ok);
    const taste = tasteToTieBreaker(tasteNow());
    const embeddings = knownPostEmbeddings(deduped);
    const rank = (looks?: Map<string, number>) =>
      rankCandidates(deduped, profile, options, emptyFeedback(), new Set(), taste, new Set([enriched.fullName]), looks, embeddings);
    let ranked = rank();
    if (lookMatchingOn()) {
      const looks = await Promise.race([
        compareLooks([enriched], ranked.map((s) => s.post)).catch(() => null),
        new Promise<null>((r) => setTimeout(r, REEL_LOOKS_MS, null)),
      ]);
      if (looks) ranked = rank(strengthsOf(looks));
    }
    const scored = ranked.slice(0, 24);

    const reasons: Record<string, string> = {};
    for (const s of scored) reasons[s.post.fullName] = s.reason;
    return { posts: scored.map((s) => s.post), reasons };
  };

  return {
    start,
    startMany,
    startSavedMix,
    more,
    prepare,
    updateOptions,
    selectPreset,
    toggleTagRule,
    resetOptions,
    searchDeeper,
    steer,
    fetchSimilarForReel,
  };
}
