/**
 * What app versions up to 1.3.3 do with the shared documents (copied from that version, minus the store).
 * The phone may stay on such a version, so new versions are tested against it.
 */
type Rec = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any

const cap = (rec: Rec | undefined, n: number): Rec => Object.fromEntries(Object.entries(rec || {}).slice(0, n));
const clone = <T>(v: T): T => JSON.parse(JSON.stringify(v)) as T;

export function oldSanitize(p: Rec, now: number): Rec {
  return clone({
    ownerId: 'u',
    weightsBySub: cap(p.weightsBySub, 500),
    customFeeds: p.customFeeds.slice(0, 100).map((f: Rec) => ({
      id: f.id,
      name: String(f.name).slice(0, 120),
      subreddits: f.subreddits.slice(0, 500),
      kind: 'custom',
      ...(f.description ? { description: f.description } : {}),
    })),
    readPostIds: p.readPostIds.slice(-1500),
    settings: cap(p.settings, 120),
    searchHistory: p.searchHistory.slice(0, 500),
    savedFolders: p.savedFolders.slice(0, 100),
    followedUsers: p.followedUsers.slice(0, 500),
    mutedUsers: p.mutedUsers.slice(0, 500),
    userTags: cap(p.userTags, 500),
    filterPresets: p.filterPresets.slice(0, 50),
    sortBySubreddit: cap(p.sortBySubreddit, 500),
    viewedMediaUrls: p.viewedMediaUrls.slice(-1000),
    savedAtByPost: cap(p.savedAtByPost, 1000),
    clientUpdatedAt: now,
  });
}

export function oldMerge(s: Rec, r: Rec): Rec {
  const union = (a: string[], b: string[] = []) => Array.from(new Set([...a, ...b]));
  const orLocal = (remote: unknown[], local: unknown[]) => (remote?.length ? remote : local);
  const history = new Map<string, Rec>();
  for (const e of [...s.searchHistory, ...(r.searchHistory || [])]) {
    const prev = history.get(e.id);
    if (!prev || e.timestamp > prev.timestamp) history.set(e.id, e);
  }
  return clone({
    settings: { ...s.settings, ...(r.settings || {}) },
    weightsBySub: { ...s.weightsBySub, ...(r.weightsBySub || {}) },
    customFeeds: orLocal(r.customFeeds, s.customFeeds),
    readPostIds: union(s.readPostIds, r.readPostIds),
    searchHistory: Array.from(history.values()).sort((a, b) => b.timestamp - a.timestamp),
    savedFolders: orLocal(r.savedFolders, s.savedFolders),
    followedUsers: union(s.followedUsers, r.followedUsers),
    mutedUsers: union(s.mutedUsers, r.mutedUsers),
    userTags: { ...s.userTags, ...(r.userTags || {}) },
    filterPresets: orLocal(r.filterPresets, s.filterPresets),
    sortBySubreddit: { ...s.sortBySubreddit, ...(r.sortBySubreddit || {}) },
    viewedMediaUrls: union(s.viewedMediaUrls, r.viewedMediaUrls),
    savedAtByPost: { ...s.savedAtByPost, ...(r.savedAtByPost || {}) },
  });
}

/** The fields an old version keeps when it merges two copies of the same device's stats. */
export function oldMergeBucket(a: Rec, b: Rec): Rec {
  const max = (x = 0, y = 0) => Math.max(x, y);
  const join = (x: Rec = {}, y: Rec = {}, f: (p: Rec, q: Rec) => Rec) =>
    Object.fromEntries(
      Array.from(new Set([...Object.keys(x), ...Object.keys(y)])).map((k) => [k, x[k] && y[k] ? f(x[k], y[k]) : x[k] || y[k]]),
    );
  const nums = (x: Rec = {}, y: Rec = {}) =>
    Object.fromEntries(Array.from(new Set([...Object.keys(x), ...Object.keys(y)])).map((k) => [k, max(x[k], y[k])]));
  const counts = ['postsViewedTotal', 'activeTimeSec', 'videoWatchSec', 'scrollPixelsTotal', 'nsfwViews', 'sfwViews', 'updatedAt'];
  return {
    deviceId: a.deviceId,
    ...Object.fromEntries(counts.map((k) => [k, max(a[k], b[k])])),
    byMedia: nums(a.byMedia, b.byMedia),
    hourlyBuckets: a.hourlyBuckets.map((n: number, i: number) => max(n, b.hourlyBuckets[i])),
    daily: join(a.daily, b.daily, (x, y) => ({ ...nums({ ...x, byMedia: 0 }, { ...y, byMedia: 0 }), byMedia: nums(x.byMedia, y.byMedia) })),
    subVisits: join(a.subVisits, b.subVisits, (x, y) => ({ visits: max(x.visits, y.visits), postsViewed: max(x.postsViewed, y.postsViewed), over18: Boolean(x.over18 || y.over18) })),
    feedVisits: join(a.feedVisits, b.feedVisits, (x, y) => ({ name: x.name || y.name, visits: max(x.visits, y.visits) })),
    userVisits: join(a.userVisits, b.userVisits, nums),
    postRevisits: join(a.postRevisits, b.postRevisits, (x, y) => ({ ...x, count: max(x.count, y.count), lastViewedAt: max(x.lastViewedAt, y.lastViewedAt) })),
  };
}
