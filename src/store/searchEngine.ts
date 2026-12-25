import type { StoreApi } from 'zustand';
import { apiClient, type SearchAnswer, type SearchAsk } from '../core/apiClient';
import { normalizeSubKey } from '../core/ranking';
import {
  addToPool,
  countOtherCapitals,
  matchesExactly,
  orderCommunities,
  orderSearch,
  parseSearch,
  planSearch,
  type ParsedSearch,
  type SearchPool,
  type SearchQuery,
} from '../core/smartSearch';
import type { RedditPost } from '../core/types';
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
  exact: boolean;
  asks: Ask[];
  pool: SearchPool;
  wentFurther: boolean;
  busy: Promise<void> | null;
}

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
  const get = store.getState;

  const keyOf = (sv: SearchViewState, exact: boolean) =>
    [sv.query, sv.scope, sv.scope === 'subreddit' ? sv.targetSub : '', sv.sort, sv.timeWindow, exact].join('\n');

  const createRun = (sv: SearchViewState, exact: boolean): SearchRun => {
    const st = get();
    const parsed = parseSearch(sv.query);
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
    const plan = planSearch(parsed, { exact, sort: sv.sort, t: sv.timeWindow });
    // A feed of hundreds of subs is asked in parts, each with fewer questions
    const perGroup = groups.length > 6 ? plan.slice(0, 2) : groups.length > 2 ? plan.slice(0, 3) : plan;
    return {
      key: keyOf(sv, exact),
      text: sv.query,
      parsed,
      exact,
      asks: groups.flatMap((subs) => perGroup.map((query) => ({ query, subs, after: null, fetched: 0, done: false, failed: false }))),
      pool: new Map(),
      wentFurther: groups.length > 2,
      busy: null,
    };
  };

  /** Puts everything found so far in order, below what the user has already looked at. */
  const show = (r: SearchRun, extra: Partial<SearchViewState> = {}) => {
    const st = get();
    const sv = st.searchView;
    const hits = [...r.pool.values()];
    const ordered = orderSearch(hits, r.parsed, { exact: r.exact, sort: sv.sort });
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
        otherCapitals: countOtherCapitals(hits, r.parsed),
        after: r.asks.some((a) => !a.done) || !r.wentFurther ? 'more' : null,
        ...extra,
      },
    });
  };

  const isCurrent = (r: SearchRun) => run === r;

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
    const strict = r.asks.filter((a) => a.query.sort === 'relevance').slice(0, 2);
    for (const t of ['month', 'year'] as const) {
      for (const a of strict) {
        r.asks.push({ ...a, query: { ...a.query, t, trust: a.query.trust * 0.7 }, after: null, fetched: 0, done: false, failed: false });
      }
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
    const exact = get().settings.searchExact;
    const previous = run;
    const r = createRun(sv, exact);
    run = r;
    // Switching between exact and similar starts from what is already here
    if (previous && previous.text === r.text && previous.key.split('\n').slice(1, 5).join() === r.key.split('\n').slice(1, 5).join()) {
      r.pool = new Map(previous.pool);
      show(r, { loading: false });
    }

    // Fetch adult communities & users as well and filter locally so toggling "Only NSFW" works immediately
    const patch = (extra: Partial<SearchViewState>) => {
      if (isCurrent(r)) store.setState((st) => ({ searchView: { ...st.searchView, ...extra } }));
    };
    const plain = sv.query.replace(/["“”]/g, '').trim();
    void apiClient
      .searchSubreddits(plain.replace(/^\/?r\//i, ''), true, null, 100)
      .then((res) => patch({ subreddits: orderCommunities(res.subreddits || [], r.parsed), subredditsAfter: res.after || null }))
      .catch(() => patch({ subreddits: [], subredditsAfter: null }));
    void apiClient
      .searchUsers(plain.replace(/^\/?u\//i, ''), true, null, 100)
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
      for (const { post } of r.pool.values()) if (matchesExactly(post, r.parsed)) good += 1;
      return good >= 6 || r.pool.size >= 15;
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
    show(r, { loading: false, failed: answered === 0 && r.pool.size === 0 });
    if (answered > 0) void deepen(r);
  };

  const more = async (): Promise<void> => {
    const st = get();
    const sv = st.searchView;
    if (!sv.query.trim() || sv.loading) return;
    const exact = st.settings.searchExact;
    if (!run || run.key !== keyOf(sv, exact)) {
      // Came back to an older search: carry on below what it shows
      run = createRun(sv, exact);
      addToPool(run.pool, sv.posts, { q: sv.query, sort: sv.sort, t: sv.timeWindow, trust: 1 });
    }
    const r = run;
    store.setState({ searchView: { ...sv, visible: Math.min(sv.visible, sv.posts.length) + SEARCH_PAGE } });
    if (sv.posts.length - sv.visible > READY_AHEAD || (r.wentFurther && r.asks.every((a) => a.done))) return;
    const waiting = sv.posts.length <= sv.visible;
    if (waiting) store.setState((s) => ({ searchView: { ...s.searchView, loadingMore: true } }));
    const work = deepen(r);
    if (waiting) await work;
  };

  /** Asks the main questions while the user is still typing, so the answers are on their way already. */
  const warm = (text: string, scope: SearchViewState['scope'], targetSub: string) => {
    const st = get();
    if (text.trim().length < 3 || (st.rateLimitRemaining ?? 1000) < 150) return;
    const sv = { ...st.searchView, query: text.trim(), scope, targetSub };
    const asks = createRun(sv, st.settings.searchExact).asks.slice(0, 2);
    void askReddit(
      asks.flatMap((a) => {
        const full = requestOf(a.query, a.subs, null);
        return [{ ...full, limit: 25 }, full];
      }),
      () => {},
    );
  };

  return { start, more, warm };
}
