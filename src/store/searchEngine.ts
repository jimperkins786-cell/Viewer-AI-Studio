import type { StoreApi } from 'zustand';
import { apiClient, type SearchAnswer, type SearchAsk } from '../core/apiClient';
import { squash } from '../core/fuzzy';
import { commentAuthor, flattenThread, orderComments, planThreads, type CommentListAsk } from '../core/commentSearch';
import { normalizeSubKey } from '../core/ranking';
import { forgives, matchingKey, onlyAsTyped, withinLimits, type Matching } from '../core/searchOptions';
import {
  addToPool,
  correctedSearch,
  countOtherCapitals,
  fit,
  matchesExactly,
  orderCommunities,
  orderSearch,
  parseSearch,
  plainWords,
  planSearch,
  spellingsFound,
  type ParsedSearch,
  type SearchMediaHint,
  type SearchPool,
  type SearchQuery,
} from '../core/smartSearch';
import { normalizeMediaTypes } from '../core/postFilter';
import type { FoundComment, RedditPost, TimeWindow } from '../core/types';
import type { SearchViewState, ViewerStoreState } from './viewerStore';

/** One question to Reddit and how far its answer has been read. */
interface Ask {
  query: SearchQuery;
  subs: string[];
  after: string | null;
  fetched: number;
  done: boolean;
  failed: boolean;
}

interface SearchRun {
  key: string;
  text: string;
  parsed: ParsedSearch;
  match: Matching;
  asks: Ask[];
  pool: SearchPool;
  wentFurther: boolean;
  appliedMediaHints: Set<SearchMediaHint>;
  busy: Promise<void> | null;
}

/** Looking through comments: which discussions are still to be read, and everything read so far. */
interface CommentRun {
  key: string;
  parsed: ParsedSearch;
  threads: Map<string, { post: RedditPost; worth: number }>;
  read: Set<string>;
  lists: Array<{ ask: CommentListAsk; after: string | null; pages: number; done: boolean }>;
  pool: Map<string, FoundComment>;
  prepared: boolean;
  failed: boolean;
  busy: Promise<void> | null;
}

const COMMENT_PAGE = 30;
/** Browsers allow six connections to one server, and pictures want some too. */
const COMMENT_READERS = 5;
const THREADS_PER_ROUND = 15;
const MOST_THREADS = 150;
/** Reddit lists the newest thousand and no more. */
const MOST_LIST_PAGES = 10;

const WINDOW_SECONDS: Record<TimeWindow, number> = {
  hour: 3600,
  day: 86_400,
  week: 7 * 86_400,
  month: 31 * 86_400,
  year: 366 * 86_400,
  all: Number.POSITIVE_INFINITY,
};

export const SEARCH_PAGE = 20;
const SUBS_PER_ASK = 45;
/** Cards already looked at keep their place; everything below may still be put in a better order. */
const FIRST_LOOK = 3;
const READY_AHEAD = 60;

interface SearchDeps {
  store: StoreApi<ViewerStoreState>;
  reconcile: (post: RedditPost, existing: RedditPost | undefined) => RedditPost;
  scrollTop: () => number;
}

/** Answers are kept for a while: going back, switching to exact words or searching again is instant. */
const ANSWER_TTL_MS = 6 * 60_000;
const MAX_ANSWERS = 150;
type Kept = { at: number; answer: Promise<SearchAnswer | null> };
const answers = new Map<string, Kept>();

function requestOf(query: SearchQuery, subs: string[], after: string | null): SearchAsk {
  // Adult posts are asked for too and left out on this device, so the page can say how many there are
  return { q: query.q, subs, sort: query.sort, t: query.t, after, nsfw: true, limit: 100 };
}

async function askReddit(asks: SearchAsk[], onAnswer: (i: number, answer: SearchAnswer | null) => void) {
  const now = Date.now();
  for (const [key, kept] of answers) if (now - kept.at > ANSWER_TTL_MS || answers.size > MAX_ANSWERS) answers.delete(key);
  const missing: Array<{ ask: SearchAsk; key: string; settle: (a: SearchAnswer | null) => void }> = [];
  const waits = asks.map((ask, i) => {
    const key = JSON.stringify(ask);
    let kept = answers.get(key);
    if (!kept) {
      let settle: (a: SearchAnswer | null) => void = () => {};
      kept = { at: now, answer: new Promise((resolve) => (settle = resolve)) };
      answers.set(key, kept);
      missing.push({ ask, key, settle });
    }
    return kept.answer.then((answer) => onAnswer(i, answer));
  });
  if (missing.length > 0) {
    void apiClient.searchMany(
      missing.map((m) => m.ask),
      (i, answer) => {
        if (!answer) answers.delete(missing[i].key);
        missing[i].settle(answer);
      },
    );
  }
  await Promise.all(waits);
}

export function createSearchEngine({ store, reconcile, scrollTop }: SearchDeps) {
  let run: SearchRun | null = null;
  let commentRun: CommentRun | null = null;
  const get = store.getState;

  const matchOf = (sv: SearchViewState): Matching => {
    const { searchExact, searchStrict } = get().settings;
    return { exact: searchExact, strict: searchStrict, places: sv.places };
  };

  const keyOf = (sv: SearchViewState, match: Matching) =>
    [sv.query, sv.scope, sv.scope === 'subreddit' ? sv.targetSub : '', sv.sort, sv.timeWindow, matchingKey(match)].join('\n');

  /** The communities to ask, in groups small enough for one question. An empty group is all of Reddit. */
  const groupsOf = (sv: SearchViewState): string[][] => {
    const st = get();
    let groups: string[][] = [[]];
    if (sv.scope === 'subreddit' && sv.targetSub) groups = [[sv.targetSub]];
    if (sv.scope === 'feed') {
      const muted = new Set(st.settings.mutedSubreddits.map(normalizeSubKey));
      const subs = st.getActiveSubreddits().map(normalizeSubKey).filter((s) => s && !muted.has(s));
      const global = subs.length === 1 && (subs[0] === 'popular' || subs[0] === 'all');
      if (!global && subs.length > 0) {
        groups = [];
        for (let i = 0; i < subs.length; i += SUBS_PER_ASK) groups.push(subs.slice(i, i + SUBS_PER_ASK));
      }
    }
    return groups;
  };

  /** Asking for a shorter time finds more of what was posted after a date. */
  const windowFor = (parsed: ParsedSearch, chosen: TimeWindow): TimeWindow => {
    const after = parsed.limits.after;
    if (chosen !== 'all' || !after) return chosen;
    const age = Date.now() / 1000 - after;
    return (['day', 'week', 'month', 'year'] as const).find((t) => WINDOW_SECONDS[t] >= age) || 'all';
  };

  const activeMediaHintOf = (sv: SearchViewState): SearchMediaHint | undefined => {
    const st = get();
    const combined = Array.from(
      new Set([
        ...normalizeMediaTypes(sv.mediaTypes, sv.mediaFilter),
        ...normalizeMediaTypes(st.mediaTypes, st.mediaFilter),
      ]),
    );
    if (combined.length === 0 || combined.includes('text')) return undefined;
    if (combined.every((t) => t === 'videos' || t === 'gifs')) return 'video';
    if (combined.every((t) => t === 'photos')) return 'photo';
    if (combined.every((t) => t === 'galleries' || t === 'comics')) return 'gallery';
    return 'media';
  };

  const createRun = (sv: SearchViewState, match: Matching): SearchRun => {
    const parsed = parseSearch(sv.query);
    const groups = groupsOf(sv);
    const mediaHint = activeMediaHintOf(sv);
    const plan = planSearch(parsed, { ...match, sort: sv.sort, t: windowFor(parsed, sv.timeWindow), mediaHint });
    // A feed of hundreds of subs is asked in parts, each with fewer questions
    const perGroup = groups.length > 6 ? plan.slice(0, 2) : groups.length > 2 ? plan.slice(0, 3) : plan;
    return {
      key: keyOf(sv, match),
      text: sv.query,
      parsed,
      match,
      asks: groups.flatMap((subs) => perGroup.map((query) => ({ query, subs, after: null, fetched: 0, done: false, failed: false }))),
      pool: new Map(),
      wentFurther: groups.length > 2,
      appliedMediaHints: new Set(mediaHint ? [mediaHint] : []),
      busy: null,
    };
  };

  /** Puts everything found so far in order, below what the user has already looked at. */
  const show = (r: SearchRun, extra: Partial<SearchViewState> = {}) => {
    const st = get();
    const sv = st.searchView;
    const hits = [...r.pool.values()];
    const ordered = orderSearch(hits, r.parsed, { ...r.match, sort: sv.sort });
    const looked = sv.loading ? 0 : scrollTop() < 150 ? FIRST_LOOK : sv.visible;
    const kept = sv.posts.slice(0, looked);
    const keptNames = new Set(kept.map((p) => p.fullName));
    const entities = { ...st.entities };
    for (const { post } of hits) entities[post.fullName] = reconcile(post, entities[post.fullName]);
    store.setState({
      entities,
      searchView: {
        ...sv,
        posts: [...kept, ...ordered.filter((p) => !keptNames.has(p.fullName))],
        otherCapitals: countOtherCapitals(hits, r.parsed, r.match),
        otherSpellings: spellingsFound(ordered, r.parsed, r.match),
        after: r.asks.some((a) => !a.done) || !r.wentFurther ? 'more' : null,
        ...extra,
      },
    });
  };

  const isCurrent = (r: SearchRun) => run === r;

  /** Posts of the searched communities that are here already count at once, without waiting for Reddit. */
  const addLoaded = (r: SearchRun, sv: SearchViewState) => {
    const p = r.parsed;
    if (sv.scope === 'reddit' || p.custom || p.fields.length > 0 || p.words.length + p.phrases.length === 0) return;
    const st = get();
    const since = Date.now() / 1000 - WINDOW_SECONDS[sv.timeWindow];
    // A quick look at the letters alone spares most posts the full comparison
    const letters = [...p.phrases, ...p.words].map((w) => squash(w).slice(0, 4));
    const found: RedditPost[] = [];
    for (const sub of new Set(r.asks.flatMap((a) => a.subs))) {
      for (const id of st.postsBySub[sub] || []) {
        const post = st.entities[id];
        if (!post || post.createdUtc < since || !withinLimits(post, p.limits)) continue;
        const title = squash(post.title);
        if (letters.every((x) => title.includes(x)) && fit(post, p, false, r.match) >= 0.85) found.push(post);
      }
    }
    addToPool(r.pool, found, { q: sv.query, sort: sv.sort, t: sv.timeWindow, trust: 0.4 });
  };

  /** Reddit forgives a slip but finds fewer posts that way, so the word that was meant is asked for too. */
  const askCorrected = (r: SearchRun, sv: SearchViewState) => {
    if (!forgives(r.match, 'typos')) return;
    const meant = correctedSearch([...r.pool.values()].map((h) => h.post), r.parsed);
    if (!meant) return;
    const groups = new Map(r.asks.map((a) => [a.subs.join('+'), a.subs]));
    if (groups.size > 6) return;
    const plan = planSearch(meant, { ...r.match, sort: sv.sort, t: sv.timeWindow }).slice(0, 3);
    for (const subs of groups.values()) {
      for (const query of plan) {
        r.asks.push({ query: { ...query, trust: query.trust * 0.9 }, subs, after: null, fetched: 0, done: false, failed: false });
      }
    }
  };

  /** Reads the next page of every question. Resolves to how many of them answered. */
  const readPage = async (r: SearchRun, onAnswer?: () => void): Promise<number> => {
    let answered = 0;
    const open = r.asks.filter((a) => !a.done);
    await askReddit(
      open.map((a) => requestOf(a.query, a.subs, a.after)),
      (i, res) => {
        const ask = open[i];
        if (res) {
          answered += 1;
          addToPool(r.pool, res.posts, ask.query, ask.fetched);
          ask.fetched += res.posts.length;
          ask.after = res.after;
          ask.done = !res.after || res.posts.length === 0;
        } else {
          // Tried once more with the next page, then left alone
          ask.done = ask.failed;
          ask.failed = true;
        }
        if (isCurrent(r)) onAnswer?.();
      },
    );
    return answered;
  };

  /** Reddit stops at about 240 posts per question. Asking per period reaches past that. */
  const goFurther = (r: SearchRun, sv: SearchViewState) => {
    if (r.wentFurther) return;
    r.wentFurther = true;
    if (sv.timeWindow !== 'all') return;
    const strict = r.asks.filter((a) => a.query.sort === 'relevance').slice(0, 3);
    for (const t of ['month', 'year'] as const) {
      for (const a of strict) {
        r.asks.push({ ...a, query: { ...a.query, t, trust: a.query.trust * 0.7 }, after: null, fetched: 0, done: false, failed: false });
      }
    }
    // Also try top/all for the best relevance query if not already asked
    if (strict[0] && !r.asks.some((a) => a.query.q === strict[0].query.q && a.query.sort === 'top')) {
      r.asks.push({
        ...strict[0],
        query: { ...strict[0].query, sort: 'top', t: 'all', trust: strict[0].query.trust * 0.75 },
        after: null,
        fetched: 0,
        done: false,
        failed: false,
      });
    }
  };

  /**
   * When the user toggles a media filter (e.g. Videos, Photos, All media) on an already-loaded search,
   * add targeted `self:no` (and video-site) Reddit queries into the live run so media results stream in
   * instead of only filtering text/RP posts already in the pool.
   */
  const ensureMediaQueries = async (hint?: SearchMediaHint): Promise<void> => {
    const sv = get().searchView;
    const targetHint = hint ?? activeMediaHintOf(sv);
    if (!targetHint || !run || !sv.query.trim()) return;
    const r = run;
    if (r.appliedMediaHints.has(targetHint)) return;
    r.appliedMediaHints.add(targetHint);
    const groups = groupsOf(sv);
    if (groups.length > 6) return;
    const plan = planSearch(r.parsed, {
      ...r.match,
      sort: sv.sort,
      t: windowFor(r.parsed, sv.timeWindow),
      mediaHint: targetHint,
    }).filter((q) => q.q.includes('self:no'));
    const existingKeys = new Set(r.asks.map((a) => `${a.subs.join('+')}|${a.query.sort}|${a.query.t}|${a.query.q}`));
    let added = 0;
    for (const subs of groups) {
      for (const query of plan.slice(0, 3)) {
        const k = `${subs.join('+')}|${query.sort}|${query.t}|${query.q}`;
        if (!existingKeys.has(k)) {
          existingKeys.add(k);
          r.asks.push({ query, subs, after: null, fetched: 0, done: false, failed: false });
          added += 1;
        }
      }
    }
    if (added > 0 && isCurrent(r)) {
      store.setState((s) => ({ searchView: { ...s.searchView, loadingMore: true } }));
      await deepen(r);
    }
  };

  const deepen = (r: SearchRun): Promise<void> => {
    r.busy ||= (async () => {
      if (r.asks.every((a) => a.done)) goFurther(r, get().searchView);
      await readPage(r);
      r.busy = null;
      if (isCurrent(r)) show(r, { loadingMore: false });
    })();
    return r.busy;
  };

  const start = async (): Promise<void> => {
    const sv = get().searchView;
    const match = matchOf(sv);
    const previous = run;
    const r = createRun(sv, match);
    run = r;
    if (sv.activeTab === 'comments') void startComments();
    addLoaded(r, sv);
    // Switching between exact and similar starts from what is already here
    if (previous && previous.text === r.text && previous.key.split('\n').slice(1, 5).join() === r.key.split('\n').slice(1, 5).join()) {
      r.pool = new Map([...r.pool, ...previous.pool]);
      show(r, { loading: false });
    }

    // Fetch adult communities & users as well and filter locally so toggling "Only NSFW" works immediately
    const patch = (extra: Partial<SearchViewState>) => {
      if (isCurrent(r)) store.setState((st) => ({ searchView: { ...st.searchView, ...extra } }));
    };
    void apiClient
      .searchSubreddits(plainWords(r.parsed, 'subreddit').replace(/^\/?r\//i, ''), true, null, 100)
      .then((res) => patch({ subreddits: orderCommunities(res.subreddits || [], r.parsed, onlyAsTyped(match)), subredditsAfter: res.after || null }))
      .catch(() => patch({ subreddits: [], subredditsAfter: null }));
    void apiClient
      .searchUsers(plainWords(r.parsed, 'author').replace(/^\/?u\//i, ''), true, null, 100)
      .then((res) => patch({ users: res.users || [], usersAfter: res.after || null }))
      .catch(() => patch({ users: [], usersAfter: null }));

    // Shown as soon as something good is there; later answers are worked in below what is on screen
    let shown = false;
    const showFirst = () => {
      if (shown || !isCurrent(r) || r.pool.size === 0) return;
      shown = true;
      show(r, { loading: false });
    };
    const hasGoodStart = () => {
      let good = 0;
      for (const { post } of r.pool.values()) if (matchesExactly(post, r.parsed, false, { exact: true, places: match.places })) good += 1;
      // With a place or a spelling chosen, most of an answer may not count
      return good >= 6 || (r.pool.size >= 15 && !match.places?.length && !match.strict?.length);
    };
    const onAnswer = () => {
      if (shown) show(r);
      else if (hasGoodStart()) showFirst();
    };
    const timer = setTimeout(showFirst, 650);
    // Reddit answers a short page much sooner than a full one
    const quick = r.asks.filter((a) => a.query.sort === sv.sort || a.query.sort === 'relevance').slice(0, 2);
    void askReddit(
      quick.map((a) => ({ ...requestOf(a.query, a.subs, null), limit: 25 })),
      (i, res) => {
        if (!res || shown || !isCurrent(r)) return;
        addToPool(r.pool, res.posts, quick[i].query);
        onAnswer();
      },
    );
    const answered = await readPage(r, onAnswer);
    clearTimeout(timer);
    if (!isCurrent(r)) return;
    askCorrected(r, sv);
    show(r, { loading: false, failed: answered === 0 && r.pool.size === 0 });
    if (answered > 0) void deepen(r);
  };

  const more = async (forceFetch = false): Promise<void> => {
    const st = get();
    const sv = st.searchView;
    if (!sv.query.trim() || sv.loading) return;
    const match = matchOf(sv);
    if (!run || run.key !== keyOf(sv, match)) {
      // Came back to an older search: carry on below what it shows
      run = createRun(sv, match);
      addToPool(run.pool, sv.posts, { q: sv.query, sort: sv.sort, t: sv.timeWindow, trust: 1 });
    }
    const r = run;
    store.setState({ searchView: { ...sv, visible: Math.min(sv.visible, sv.posts.length) + SEARCH_PAGE } });
    if (r.wentFurther && r.asks.every((a) => a.done)) return;
    if (!forceFetch && sv.posts.length - sv.visible > READY_AHEAD) return;
    const waiting = forceFetch || sv.posts.length <= sv.visible;
    if (waiting) store.setState((s) => ({ searchView: { ...s.searchView, loadingMore: true } }));
    const work = deepen(r);
    if (waiting) await work;
  };

  /** Asks the main questions while the user is still typing, so the answers are on their way already. */
  const warm = (text: string, scope: SearchViewState['scope'], targetSub: string) => {
    const st = get();
    if (text.trim().length < 3 || (st.rateLimitRemaining ?? 1000) < 150) return;
    const sv = { ...st.searchView, query: text.trim(), scope, targetSub };
    const asks = createRun(sv, matchOf(sv)).asks.slice(0, 2);
    void askReddit(
      asks.flatMap((a) => {
        const full = requestOf(a.query, a.subs, null);
        return [{ ...full, limit: 25 }, full];
      }),
      () => {},
    );
  };

  const commentKeyOf = (sv: SearchViewState) =>
    [sv.query, sv.scope, sv.scope === 'subreddit' ? sv.targetSub : '', sv.scope === 'feed' ? get().activeFeedId : '', sv.timeWindow].join('\n');

  const showComments = (r: CommentRun, extra: Partial<SearchViewState> = {}) => {
    if (commentRun !== r) return;
    const st = get();
    const sv = st.searchView;
    const muted = new Set(st.mutedUsers.map((u) => u.toLowerCase()));
    const window = WINDOW_SECONDS[sv.timeWindow];
    const ordered = orderComments(r.pool.values(), r.parsed, {
      ...matchOf(sv),
      sort: sv.sort,
      since: Number.isFinite(window) ? Date.now() / 1000 - window : 0,
    }).filter((c) => !muted.has(c.author.toLowerCase()));
    // What has been looked at stays where it is
    const looked = sv.commentsLoading || scrollTop() < 150 ? 0 : sv.commentsVisible;
    const kept = sv.comments.slice(0, looked);
    const names = new Set(kept.map((c) => c.fullName));
    store.setState({
      searchView: {
        ...sv,
        comments: [...kept, ...ordered.filter((c) => !names.has(c.fullName))],
        commentsRead: r.read.size,
        commentsMore: hasMoreComments(r),
        commentsFailed: r.failed && r.pool.size === 0,
        ...extra,
      },
    });
  };

  const openThreads = (r: CommentRun) =>
    r.read.size >= MOST_THREADS ? [] : [...r.threads.values()].filter((x) => !r.read.has(x.post.fullName)).sort((a, b) => b.worth - a.worth);
  const hasMoreComments = (r: CommentRun) => !r.prepared || openThreads(r).length > 0 || r.lists.some((l) => !l.done);

  /** Finds the discussions that are worth reading. */
  const prepareComments = async (r: CommentRun, sv: SearchViewState) => {
    const groups = groupsOf(sv);
    const author = commentAuthor(r.parsed);
    if (author) {
      // Everything a person wrote is one list, so there is no need to guess where they wrote it
      r.lists = [{ ask: { author, sort: sv.sort, t: sv.timeWindow }, after: null, pages: 0, done: false }];
      r.prepared = true;
      return;
    }
    r.lists = groups
      .filter((subs) => subs.length > 0)
      .slice(0, 6)
      .map((subs) => ({ ask: { subs }, after: null, pages: 0, done: false }));
    const plan = planThreads(r.parsed, sv.timeWindow);
    const asks = groups.slice(0, 11).flatMap((subs) => plan.slice(0, groups.length > 3 ? 2 : 3).map((query) => ({ query, subs })));
    const { minComments = 1, maxComments = Infinity } = r.parsed.limits;
    let answered = 0;
    let enough = () => {};
    const started = new Promise<void>((resolve) => (enough = resolve));
    const all = askReddit(
      asks.map((a) => requestOf(a.query, a.subs, null)),
      (i, res) => {
        if (!res) return;
        answered += 1;
        res.posts.forEach((post, at) => {
          if (post.numComments < minComments || post.numComments > maxComments) return;
          const about = r.parsed.custom ? 0.5 : fit(post, r.parsed);
          const worth = asks[i].query.trust * (1 - at / 250) + about * 0.5 + Math.log10(1 + post.numComments) * 0.25;
          const known = r.threads.get(post.fullName);
          if (!known || known.worth < worth) r.threads.set(post.fullName, { post, worth });
        });
        // Reading can begin with the first good answer; the others add to what is left to read
        if (r.threads.size >= THREADS_PER_ROUND) enough();
      },
    ).finally(() => {
      r.failed = asks.length > 0 && answered === 0 && r.pool.size === 0;
    });
    await Promise.race([started, all]);
    r.prepared = true;
  };

  /** Reads until a page of new finds is there or this round's share has been read. */
  const readComments = async (r: CommentRun) => {
    const sv = get().searchView;
    if (!r.prepared) await prepareComments(r, sv);
    if (commentRun !== r) return;
    const wanted = sv.commentsLoading ? COMMENT_PAGE : sv.comments.length + COMMENT_PAGE;
    const jobs: Array<() => Promise<void>> = [];
    for (const list of r.lists.filter((l) => !l.done).slice(0, 2)) {
      jobs.push(async () => {
        const pages = list.ask.author ? 3 : 2;
        for (let i = 0; i < pages && !list.done && commentRun === r; i += 1) {
          try {
            const res = await apiClient.fetchCommentList({ ...list.ask, after: list.after });
            for (const c of res.comments) if (!r.pool.has(c.fullName)) r.pool.set(c.fullName, c);
            list.after = res.after;
            list.pages += 1;
            list.done = !res.after || list.pages >= MOST_LIST_PAGES;
            r.failed = false;
          } catch {
            list.done = true;
            r.failed = r.pool.size === 0;
          }
        }
      });
    }
    for (const { post } of openThreads(r).slice(0, THREADS_PER_ROUND)) {
      jobs.push(async () => {
        r.read.add(post.fullName);
        try {
          const res = await apiClient.fetchComments(post.permalink, 'top');
          for (const c of flattenThread(post, res.comments)) r.pool.set(c.fullName, c);
        } catch {
          // One discussion less
        }
      });
    }
    let next = 0;
    let shownAt = Date.now();
    const work = async () => {
      while (next < jobs.length && commentRun === r) {
        const job = jobs[next];
        next += 1;
        await job();
        // The first finds are shown at once, then now and then: putting them in order is the costly part
        const isFirst = get().searchView.commentsLoading;
        if (commentRun === r && Date.now() - shownAt > (isFirst ? 250 : 700)) {
          showComments(r);
          if (isFirst && get().searchView.comments.length > 0) showComments(r, { commentsLoading: false, commentsLoadingMore: true });
          shownAt = Date.now();
          if (get().searchView.comments.length >= wanted) return;
        }
      }
    };
    await Promise.all(Array.from({ length: COMMENT_READERS }, work));
  };

  const runComments = (r: CommentRun): Promise<void> => {
    r.busy ||= (async () => {
      const before = get().searchView.comments.length;
      // Rare words may need more than one round
      for (let round = 0; round < 3 && commentRun === r; round += 1) {
        await readComments(r);
        if (commentRun !== r) return;
        showComments(r);
        if (get().searchView.comments.length >= before + 10 || !hasMoreComments(r)) break;
      }
      r.busy = null;
      showComments(r, { commentsLoading: false, commentsLoadingMore: false });
    })();
    return r.busy;
  };

  const startComments = async (): Promise<void> => {
    const sv = get().searchView;
    if (!sv.query.trim()) return;
    const key = commentKeyOf(sv);
    if (commentRun?.key === key) {
      // Another order or other options: everything read so far is looked through again
      showComments(commentRun, { commentsVisible: COMMENT_PAGE });
      if (get().searchView.comments.length < 10 && hasMoreComments(commentRun)) {
        store.setState((s) => ({ searchView: { ...s.searchView, commentsLoadingMore: true } }));
        await runComments(commentRun);
      }
      return;
    }
    const r: CommentRun = {
      key, parsed: parseSearch(sv.query), threads: new Map(), read: new Set(), lists: [], pool: new Map(), prepared: false, failed: false, busy: null,
    };
    commentRun = r;
    store.setState({
      searchView: { ...sv, comments: [], commentsVisible: COMMENT_PAGE, commentsLoading: true, commentsLoadingMore: false, commentsMore: true, commentsRead: 0, commentsFailed: false },
    });
    await runComments(r);
  };

  const moreComments = async (): Promise<void> => {
    const sv = get().searchView;
    const r = commentRun;
    if (!r || r.key !== commentKeyOf(sv)) return startComments();
    store.setState({ searchView: { ...sv, commentsVisible: Math.min(sv.commentsVisible, sv.comments.length) + COMMENT_PAGE } });
    if (sv.comments.length - sv.commentsVisible > COMMENT_PAGE || !hasMoreComments(r) || r.busy) return;
    store.setState((s) => ({ searchView: { ...s.searchView, commentsLoadingMore: true } }));
    await runComments(r);
  };

  return { start, more, ensureMediaQueries, warm, startComments, moreComments };
}
