import { apiClient, isNativeCapacitor } from './apiClient';
import { getMediaAccelerator } from './mediaAccelerator';
import { mergeCreatorPosts, likelyRedgifsUser, redgifsToPost, type RedgifsPage } from './redgifsPosts';
import type { RedditPost, SortMode, TimeWindow } from './types';
import { factsOfVideo } from './videoFacts';

/** Someone's posts on Reddit and RedGIFs, read page by page and shown as one list. */
export interface CreatorFeed {
  user: string;
  sort: SortMode;
  timeWindow?: TimeWindow;
  reddit: RedditPost[];
  redgifs: RedditPost[];
  after: string | null;
  redgifsUser: string | null;
  /** False when the account only has the same name, so it may be someone else. */
  redgifsSure: boolean;
  redgifsTotal: number;
  redgifsPage: number;
  redgifsPages: number;
  loaded: boolean;
  failed: boolean;
  loadedAt: number;
}

export type CreatorSource = 'all' | 'reddit' | 'redgifs';

const KEEP_MS = 10 * 60_000;
const feeds = new Map<string, { feed: CreatorFeed; promise: Promise<void> }>();

const ACCOUNTS_KEY = 'viewer_redgifs_accounts_v1';
type Account = { name: string | null; sure: boolean; at: number };

function readAccounts(): Record<string, Account> {
  try {
    return JSON.parse(localStorage.getItem(ACCOUNTS_KEY) || '{}') as Record<string, Account>;
  } catch {
    return {};
  }
}

function rememberAccount(user: string, account: Account): void {
  try {
    const all = Object.entries({ ...readAccounts(), [user]: account }).sort((a, b) => b[1].at - a[1].at);
    localStorage.setItem(ACCOUNTS_KEY, JSON.stringify(Object.fromEntries(all.slice(0, 400))));
  } catch {
    // Looked up again next time
  }
}

/** Whether two names are the same apart from capitals, dots, lines and digits at the end. */
export function sameName(a: string, b: string): boolean {
  const bare = (s: string) => s.toLowerCase().replace(/[^a-z0-9]/g, '');
  return bare(a).length > 2 && (bare(a) === bare(b) || bare(a).replace(/\d+$/, '') === bare(b).replace(/\d+$/, ''));
}

/** Who on RedGIFs this is, judged by whose videos they post. */
export function accountFromPosts(user: string, uploaders: Array<string | undefined>): string | null {
  const name = likelyRedgifsUser(uploaders);
  if (!name) return null;
  // One video of somebody else says nothing; the same name or several videos do
  const times = uploaders.filter((u) => u?.toLowerCase() === name).length;
  return times >= 2 || sameName(user, name) ? name : null;
}

const orderOf = (sort: SortMode): 'new' | 'top' => (sort === 'top' ? 'top' : 'new');

const addRedgifs = (feed: CreatorFeed, page: RedgifsPage) => {
  const native = isNativeCapacitor();
  const known = new Set(feed.redgifs.map((p) => p.fullName));
  feed.redgifs = [
    ...feed.redgifs,
    ...page.items.map((i) => redgifsToPost(i, feed.user, native)).filter((p) => !known.has(p.fullName)),
  ];
  feed.redgifsPage = page.page;
  feed.redgifsPages = page.pages;
  feed.redgifsTotal = page.total;
};

async function findRedgifs(feed: CreatorFeed, remember: boolean, onChange: () => void): Promise<void> {
  const key = feed.user.toLowerCase();
  let account: Account | undefined = readAccounts()[key];
  if (account && Date.now() - account.at > (account.name ? 60 : 3) * 86_400_000) account = undefined;
  let page: RedgifsPage | null = null;
  if (!account) {
    const ids = feed.reddit.map((p) => p.video?.redgifsId?.toLowerCase()).filter((id): id is string => Boolean(id));
    const unknown = ids.filter((id) => !factsOfVideo(id)).slice(0, 12);
    if (unknown.length > 0) await getMediaAccelerator().batchResolve({ redgifs: unknown }).catch(() => {});
    const name = accountFromPosts(feed.user, ids.map((id) => factsOfVideo(id)?.user));
    if (name) account = { name, sure: true, at: Date.now() };
    else {
      page = await apiClient.fetchRedgifsUser(feed.user, 1, orderOf(feed.sort)).catch(() => null);
      if (!page) return;
      account = { name: page.items.length > 0 ? feed.user : null, sure: false, at: Date.now() };
    }
    if (remember) rememberAccount(key, account);
  }
  if (!account.name) return;
  page ??= await apiClient.fetchRedgifsUser(account.name, 1, orderOf(feed.sort)).catch(() => null);
  if (!page || page.items.length === 0) return;
  feed.redgifsUser = account.name;
  feed.redgifsSure = account.sure;
  addRedgifs(feed, page);
  onChange();
}

export interface LoadOptions {
  limit?: number;
  fresh?: boolean;
  redgifs?: boolean;
  timeWindow?: TimeWindow;
  /** False in a private session: nothing about it is kept. */
  remember?: boolean;
  onChange?: () => void;
}

const TIME_WINDOW_SECONDS: Record<TimeWindow, number> = {
  hour: 3600,
  day: 86_400,
  week: 7 * 86_400,
  month: 30 * 86_400,
  year: 365 * 86_400,
  all: Infinity,
};

const usesTimeWindow = (sort: SortMode) => sort === 'top' || sort === 'controversial';

/** Opens someone's posts. Coming back within a few minutes gives the same list at once. */
export function openCreatorFeed(user: string, sort: SortMode, opts: LoadOptions = {}): { feed: CreatorFeed; promise: Promise<void> } {
  const effectiveTime: TimeWindow = usesTimeWindow(sort) ? opts.timeWindow || 'all' : 'all';
  const key = usesTimeWindow(sort) ? `${user.toLowerCase()}:${sort}:${effectiveTime}` : `${user.toLowerCase()}:${sort}`;
  const known = feeds.get(key);
  if (known && !opts.fresh && !known.feed.failed && (!known.feed.loaded || Date.now() - known.feed.loadedAt < KEEP_MS)) {
    if (!known.feed.loaded) void known.promise.then(opts.onChange);
    return known;
  }
  const feed: CreatorFeed = {
    user, sort, timeWindow: effectiveTime, reddit: [], redgifs: [], after: null, redgifsUser: null, redgifsSure: false, redgifsTotal: 0,
    redgifsPage: 0, redgifsPages: 0, loaded: false, failed: false, loadedAt: Date.now(),
  };
  const promise = (async () => {
    try {
      const res = await apiClient.fetchUserPosts(user, 'submitted', sort, effectiveTime, null, opts.limit);
      feed.reddit = res.posts || [];
      feed.after = res.after || null;
    } catch {
      feed.failed = true;
    }
    feed.loaded = true;
    opts.onChange?.();
    if (opts.redgifs !== false) await findRedgifs(feed, opts.remember !== false, () => opts.onChange?.()).catch(() => {});
  })();
  const entry = { feed, promise };
  feeds.delete(key);
  feeds.set(key, entry);
  if (feeds.size > 90) feeds.delete(feeds.keys().next().value as string);
  return entry;
}

const uses = (feed: CreatorFeed, source: CreatorSource) => ({
  reddit: source !== 'redgifs',
  // An account that may be someone else's is only shown when asked for
  redgifs: source === 'redgifs' || (source === 'all' && feed.redgifsSure),
});

const oldest = (posts: RedditPost[]) => (posts.length > 0 ? posts[posts.length - 1].createdUtc : Infinity);
const lowestScore = (posts: RedditPost[]) => {
  if (posts.length === 0) return -Infinity;
  const unpinned = posts.filter((p) => !p.stickied);
  const sample = unpinned.length > 0 ? unpinned : posts;
  return sample.reduce((min, p) => Math.min(min, p.score ?? 0), Infinity);
};

/** Date down to which the list is complete: older posts could still get others between them. */
function completeUntil(feed: CreatorFeed, source: CreatorSource): number {
  const use = uses(feed, source);
  return Math.max(
    use.reddit && feed.after ? oldest(feed.reddit) : 0,
    use.redgifs && feed.redgifsPage < feed.redgifsPages ? oldest(feed.redgifs) : 0,
  );
}

export const hasMoreOf = (feed: CreatorFeed, source: CreatorSource): boolean => {
  const use = uses(feed, source);
  return (use.reddit && Boolean(feed.after)) || (use.redgifs && feed.redgifsPage < feed.redgifsPages);
};

/** The posts to show now, in order. */
export function creatorPosts(feed: CreatorFeed, source: CreatorSource): RedditPost[] {
  const use = uses(feed, source);
  const reddit = use.reddit ? feed.reddit : [];
  const win = feed.timeWindow && usesTimeWindow(feed.sort) ? feed.timeWindow : 'all';
  const cutoff = win === 'all' ? 0 : Math.floor(Date.now() / 1000) - TIME_WINDOW_SECONDS[win];
  const redgifs = use.redgifs ? (cutoff > 0 ? feed.redgifs.filter((p) => p.createdUtc >= cutoff) : feed.redgifs) : [];
  if (feed.sort === 'new') {
    const until = completeUntil(feed, source);
    return mergeCreatorPosts(reddit, redgifs, true).filter((p) => p.createdUtc >= until || p.stickied);
  }
  const only = mergeCreatorPosts(reddit, redgifs, false);
  if (feed.sort === 'top') {
    const sorted = [...only].sort(
      (a, b) => (b.score ?? 0) - (a.score ?? 0) || (b.createdUtc ?? 0) - (a.createdUtc ?? 0),
    );
    const redditMore = use.reddit && Boolean(feed.after) && reddit.length > 0;
    const redgifsMore = use.redgifs && feed.redgifsPage < feed.redgifsPages && redgifs.length > 0;
    if (redditMore && redgifsMore) {
      const floor = Math.max(lowestScore(reddit), lowestScore(redgifs));
      const complete = sorted.filter((p) => (p.score ?? 0) >= floor);
      if (complete.length >= Math.min(10, sorted.length)) {
        return complete;
      }
    }
    return sorted;
  }
  // Hot / best / rising / controversial have no single comparable ranking metric across sites
  const a = only.filter((p) => !p.origin);
  const b = only.filter((p) => p.origin);
  const complete = Math.min(
    use.reddit && feed.after ? a.length : Infinity,
    use.redgifs && feed.redgifsPage < feed.redgifsPages ? b.length : Infinity,
  );
  const out: RedditPost[] = [];
  for (let i = 0; i < Math.min(complete, Math.max(a.length, b.length)); i += 1) {
    if (a[i]) out.push(a[i]);
    if (b[i]) out.push(b[i]);
  }
  return out;
}

/** Reads on where the list ends first. */
export async function loadMoreOf(feed: CreatorFeed, source: CreatorSource): Promise<void> {
  const use = uses(feed, source);
  const reddit = use.reddit && Boolean(feed.after);
  const redgifs = use.redgifs && feed.redgifsPage < feed.redgifsPages;
  const both = reddit && redgifs;
  const redditFirst =
    feed.sort === 'new'
      ? oldest(feed.reddit) >= oldest(feed.redgifs)
      : feed.sort === 'top'
        ? lowestScore(feed.reddit) >= lowestScore(feed.redgifs)
        : feed.reddit.length <= feed.redgifs.length;
  const jobs: Array<Promise<void>> = [];
  if (reddit && (!both || redditFirst)) {
    const effectiveTime: TimeWindow = usesTimeWindow(feed.sort) ? feed.timeWindow || 'all' : 'all';
    jobs.push(
      apiClient.fetchUserPosts(feed.user, 'submitted', feed.sort, effectiveTime, feed.after, 100).then((res) => {
        const known = new Set(feed.reddit.map((p) => p.fullName));
        feed.reddit = [...feed.reddit, ...(res.posts || []).filter((p) => !known.has(p.fullName))];
        feed.after = res.after || null;
      }),
    );
  }
  if (redgifs && (!both || !redditFirst)) {
    jobs.push(
      apiClient.fetchRedgifsUser(feed.redgifsUser!, feed.redgifsPage + 1, orderOf(feed.sort)).then((page) => {
        if (page.items.length > 0) addRedgifs(feed, page);
        else feed.redgifsPages = feed.redgifsPage;
      }),
    );
  }
  await Promise.all(jobs);
}

/** Several creators as one list by date. Only shows what is complete for all of them. */
export function mergeCreators(list: CreatorFeed[]): RedditPost[] {
  const until = Math.max(0, ...list.filter((f) => f.loaded).map((f) => completeUntil(f, 'all')));
  const seen = new Set<string>();
  return list
    .flatMap((f) => creatorPosts(f, 'all'))
    .filter((p) => p.createdUtc >= until && !seen.has(p.fullName) && Boolean(seen.add(p.fullName)))
    .sort((a, b) => b.createdUtc - a.createdUtc);
}

/** Reads on for the creators whose posts run out first. */
export async function loadMoreCreators(list: CreatorFeed[]): Promise<void> {
  const open = list
    .filter((f) => hasMoreOf(f, 'all'))
    .sort((a, b) => completeUntil(b, 'all') - completeUntil(a, 'all'))
    .slice(0, 6);
  await Promise.all(open.map((f) => loadMoreOf(f, 'all').catch(() => {})));
}

const VISIT_MS = 30 * 60_000;
const visits = new Map<string, { before: number | null; at: number }>();

/**
 * When this creator was looked at before this visit, or null the first time. Going away and coming back
 * within half an hour is still the same visit, so the posts marked as new stay marked.
 */
export function visitBefore(user: string, stored: Record<string, number>): number | null {
  const key = user.toLowerCase();
  const known = visits.get(key);
  if (known && Date.now() - known.at < VISIT_MS) return known.before;
  const before = stored[key] || null;
  visits.set(key, { before, at: Date.now() });
  return before;
}

export const isNewSince = (post: RedditPost, before: number | null): boolean =>
  before !== null && post.createdUtc * 1000 > before;

export function forgetCreatorFeeds(): void {
  feeds.clear();
  visits.clear();
}
