import type { RedditPost, StatsNsfwDisplay } from './types';
import { isComicPost } from './postFilter';
import { normalizeSubKey } from './ranking';

export type StatsMediaCategory = 'video' | 'image' | 'gallery' | 'comics' | 'embed' | 'text';
export type StatsTimeframe = 'today' | '7d' | '30d' | 'all';

export interface RevisitedPostRecord {
  fullName: string;
  id: string;
  title: string;
  subreddit: string;
  author: string;
  permalink: string;
  thumbnailUrl?: string;
  over18: boolean;
  count: number;
  lastViewedAt: number;
}

export interface DailyActivityRecord {
  postsViewed: number;
  activeTimeSec: number;
  scrollPixels: number;
  nsfwViews: number;
  sfwViews: number;
  byMedia: Record<StatsMediaCategory, number>;
  /** Only recorded from `detailFrom` on. */
  videoWatchSec?: number;
}

/** What was watched in one day or one month. Lets a recap cover a period instead of a lifetime. */
export interface PeriodDetail {
  /** Posts viewed per hour of the day (24). */
  h: number[];
  /** Posts viewed per subreddit. */
  s: Record<string, number>;
  /** Posts viewed per creator. */
  u: Record<string, number>;
}

export interface PostPlayRecord {
  count: number;
  watchSec: number;
  lastAt: number;
  sub: string;
  author: string;
  title: string;
  over18?: boolean;
}

export interface DeviceStatsBucket {
  deviceId: string;
  updatedAt: number;
  postsViewedTotal: number;
  activeTimeSec: number;
  videoWatchSec: number;
  scrollPixelsTotal: number;
  nsfwViews: number;
  sfwViews: number;
  byMedia: Record<StatsMediaCategory, number>;
  hourlyBuckets: number[]; // length 24 (0..23)
  daily: Record<string, DailyActivityRecord>; // YYYY-MM-DD
  subVisits: Record<string, { visits: number; postsViewed: number; over18?: boolean }>;
  feedVisits: Record<string, { name: string; visits: number }>;
  /** `nsfw`/`sfw`: posts of that kind since they began to be counted. */
  userVisits: Record<string, { visits: number; postsViewed: number; nsfw?: number; sfw?: number }>;
  postRevisits: Record<string, RevisitedPostRecord>;
  postPlays?: Record<string, PostPlayRecord>;
  /** First day with per-period detail and rewatch counts (YYYY-MM-DD). */
  detailFrom?: string;
  /** Per day, the last 70 days. */
  days?: Record<string, PeriodDetail>;
  /** Per month (YYYY-MM). */
  months?: Record<string, PeriodDetail>;
  /** The reset this bucket was started after (ms). */
  epoch?: number;
}

export interface ActivityStatsLedger {
  version: 1;
  devices: Record<string, DeviceStatsBucket>;
  updatedAt: number;
  /** When the user last cleared the stats. Older numbers must not come back from another device. */
  resetAt?: number;
}

export interface AggregatedStatsSummary {
  timeframe: StatsTimeframe;
  postsViewed: number;
  activeTimeSec: number;
  videoWatchSec: number;
  scrollPixels: number;
  nsfwViews: number;
  sfwViews: number;
  nsfwPercent: number;
  byMedia: Record<StatsMediaCategory, number>;
  topMediaCategory: StatsMediaCategory;
  hourlyBuckets: number[];
  /** Null when there is nothing to tell a peak from. */
  peakHour: number | null;
  activeDaysCount: number;
  currentStreakDays: number;
  longestStreakDays: number;
  topSubs: Array<{ name: string; visits: number; postsViewed: number; over18?: boolean }>;
  topFeeds: Array<{ id: string; name: string; visits: number }>;
  topUsers: Array<{ username: string; visits: number; postsViewed: number; over18?: boolean }>;
  mostRevisitedPosts: RevisitedPostRecord[];
  archetype: { title: string; subtitle: string };
}

export function emptyMediaMap(): Record<StatsMediaCategory, number> {
  return { video: 0, image: 0, gallery: 0, comics: 0, embed: 0, text: 0 };
}

export function createEmptyDeviceBucket(deviceId: string): DeviceStatsBucket {
  return {
    deviceId,
    updatedAt: Date.now(),
    postsViewedTotal: 0,
    activeTimeSec: 0,
    videoWatchSec: 0,
    scrollPixelsTotal: 0,
    nsfwViews: 0,
    sfwViews: 0,
    byMedia: emptyMediaMap(),
    hourlyBuckets: Array.from({ length: 24 }, () => 0),
    daily: {},
    subVisits: {},
    feedVisits: {},
    userVisits: {},
    postRevisits: {},
  };
}

export function createEmptyStatsLedger(): ActivityStatsLedger {
  return {
    version: 1,
    devices: {},
    updatedAt: Date.now(),
  };
}

/** Seeing a post again sooner than this is the same viewing, not a second one. */
export const REVIEW_GAP_MS = 30 * 60_000;
export const MAX_POST_PLAYS = 400;
export const MAX_DAY_DETAILS = 70;
const MAX_MONTH_DETAILS = 36;
const MAX_DAILY = 800;
const MAX_VISIT_ENTRIES = 1500;

/** Local calendar day, moved by whole days. Safe across clock changes, unlike adding 24 hours. */
export function shiftDateKey(key: string, days: number): string {
  const [y, m, d] = key.split('-').map(Number);
  return getDateKey(new Date(y, m - 1, d + days, 12).getTime());
}

export function getDateKey(tsMs = Date.now()): string {
  const d = new Date(tsMs);
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

export function classifyPostForStats(post: RedditPost): StatsMediaCategory {
  if (post.mediaKind === 'video' || post.mediaKind === 'gif') return 'video';
  if (post.mediaKind === 'embed') return 'embed';
  if (isComicPost(post)) return 'comics';
  if (post.mediaKind === 'gallery') return 'gallery';
  if (post.mediaKind === 'image') return 'image';
  return 'text';
}

function emptyDay(): DailyActivityRecord {
  return {
    postsViewed: 0,
    activeTimeSec: 0,
    scrollPixels: 0,
    nsfwViews: 0,
    sfwViews: 0,
    byMedia: emptyMediaMap(),
  };
}

const emptyDetail = (): PeriodDetail => ({ h: Array.from({ length: 24 }, () => 0), s: {}, u: {} });

/** Keeps the entries that score highest; ties go by key so every device keeps the same ones. */
function keepTop<T>(rec: Record<string, T>, max: number, score: (v: T, key: string) => number): Record<string, T> {
  const entries = Object.entries(rec);
  if (entries.length <= max) return rec;
  entries.sort((a, b) => score(b[1], b[0]) - score(a[1], a[0]) || (a[0] < b[0] ? -1 : 1));
  return Object.fromEntries(entries.slice(0, max));
}

function keepLatestKeys<T>(rec: Record<string, T>, max: number): Record<string, T> {
  const keys = Object.keys(rec);
  if (keys.length <= max) return rec;
  return Object.fromEntries(keys.sort().slice(-max).map((k) => [k, rec[k]]));
}

/** 250 places for the most repeated posts, the rest for the latest ones. */
export function capPostPlays(
  plays: Record<string, PostPlayRecord>,
  max = MAX_POST_PLAYS,
): Record<string, PostPlayRecord> {
  const entries = Object.entries(plays);
  if (entries.length <= max) return plays;
  const byKey = (a: [string, unknown], b: [string, unknown]) => (a[0] < b[0] ? -1 : 1);
  const best = [...entries]
    .sort(
      (a, b) =>
        b[1].count - a[1].count || b[1].watchSec - a[1].watchSec || b[1].lastAt - a[1].lastAt || byKey(a, b),
    )
    .slice(0, Math.floor(max * 0.625));
  const kept = new Map(best);
  for (const e of entries.sort((a, b) => b[1].lastAt - a[1].lastAt || byKey(a, b))) {
    if (kept.size >= max) break;
    kept.set(e[0], e[1]);
  }
  return Object.fromEntries(kept);
}

/** Stops a bucket from growing without end. Totals are kept separately, so they are not affected. */
export function compactBucket(b: DeviceStatsBucket): DeviceStatsBucket {
  return {
    ...b,
    daily: keepLatestKeys(b.daily || {}, MAX_DAILY),
    subVisits: keepTop(b.subVisits || {}, MAX_VISIT_ENTRIES, (v) => v.postsViewed + v.visits * 2),
    userVisits: keepTop(b.userVisits || {}, MAX_VISIT_ENTRIES, (v) => v.postsViewed + v.visits * 2),
    feedVisits: keepTop(b.feedVisits || {}, 300, (v) => v.visits),
    postRevisits: keepTop(b.postRevisits || {}, 220, (v) => v.count * 1e14 + v.lastViewedAt),
    ...(b.postPlays ? { postPlays: capPostPlays(b.postPlays) } : {}),
    ...(b.days ? { days: keepLatestKeys(b.days, MAX_DAY_DETAILS) } : {}),
    ...(b.months ? { months: keepLatestKeys(b.months, MAX_MONTH_DETAILS) } : {}),
  };
}

/**
 * What is left of a bucket after a reset at `resetAt` that its device had not heard of: only whole days
 * after the reset. Lifetime lists cannot be split by date, so they start over.
 */
function trimToReset(b: DeviceStatsBucket, resetAt: number): DeviceStatsBucket {
  if (!resetAt || (b.epoch || 0) >= resetAt) return b;
  const resetDay = getDateKey(resetAt);
  const after = <T>(rec: Record<string, T> | undefined): Record<string, T> =>
    Object.fromEntries(Object.entries(rec || {}).filter(([k]) => k > resetDay));
  const out: DeviceStatsBucket = {
    ...createEmptyDeviceBucket(b.deviceId),
    updatedAt: b.updatedAt,
    epoch: resetAt,
    daily: after(b.daily),
    ...(b.days ? { days: after(b.days) } : {}),
    ...(b.months ? { months: Object.fromEntries(Object.entries(b.months).filter(([k]) => k > resetDay.slice(0, 7))) } : {}),
    ...(b.detailFrom ? { detailFrom: b.detailFrom > resetDay ? b.detailFrom : shiftDateKey(resetDay, 1) } : {}),
  };
  for (const d of Object.values(out.daily)) {
    out.postsViewedTotal += d.postsViewed || 0;
    out.activeTimeSec += d.activeTimeSec || 0;
    out.videoWatchSec += d.videoWatchSec || 0;
    out.scrollPixelsTotal += d.scrollPixels || 0;
    out.nsfwViews += d.nsfwViews || 0;
    out.sfwViews += d.sfwViews || 0;
    for (const k of Object.keys(out.byMedia) as StatsMediaCategory[]) out.byMedia[k] += d.byMedia?.[k] || 0;
  }
  return out;
}

/** The later reset either side knows about. */
function latestReset(...ledgers: Array<ActivityStatsLedger | null | undefined>): number {
  let at = 0;
  for (const l of ledgers) {
    at = Math.max(at, l?.resetAt || 0);
    for (const b of Object.values(l?.devices || {})) at = Math.max(at, b?.epoch || 0);
  }
  return at;
}

/**
 * Conflict-free merge of two ledgers. Each device only adds to its own bucket, so for the same device the
 * larger counter is always the later one. The result does not depend on order and merging twice changes
 * nothing.
 */
export function mergeActivityStats(
  local: ActivityStatsLedger | null | undefined,
  remote: ActivityStatsLedger | null | undefined,
): ActivityStatsLedger {
  const resetAt = latestReset(local, remote);
  const result: ActivityStatsLedger = {
    version: 1,
    devices: {},
    updatedAt: Math.max(local?.updatedAt || 0, remote?.updatedAt || 0),
    ...(resetAt ? { resetAt } : {}),
  };
  const ids = new Set([...Object.keys(local?.devices || {}), ...Object.keys(remote?.devices || {})]);
  for (const id of ids) {
    const a = local?.devices?.[id];
    const b = remote?.devices?.[id];
    const ta = a && typeof a === 'object' ? trimToReset(a, resetAt) : null;
    const tb = b && typeof b === 'object' ? trimToReset(b, resetAt) : null;
    const merged = ta && tb && ta !== tb ? mergeSameDeviceBucket(ta, tb) : ta || tb;
    if (merged) result.devices[id] = merged;
  }
  return result;
}

/**
 * True when `candidate` carries any data `base` does not have yet (higher monotonic counts,
 * newer timestamps, new days/months/plays, or an earlier `detailFrom`). Handles clock skew
 * between devices where `updatedAt` alone may not reflect richer history.
 */
export function bucketHasMoreData(
  base: DeviceStatsBucket | null | undefined,
  candidate: DeviceStatsBucket | null | undefined,
): boolean {
  if (!candidate) return false;
  if (!base) return true;
  if ((candidate.epoch || 0) > (base.epoch || 0)) return true;
  if ((candidate.updatedAt || 0) > (base.updatedAt || 0)) return true;
  if (
    (candidate.postsViewedTotal || 0) > (base.postsViewedTotal || 0) ||
    (candidate.activeTimeSec || 0) > (base.activeTimeSec || 0) ||
    (candidate.videoWatchSec || 0) > (base.videoWatchSec || 0) ||
    (candidate.scrollPixelsTotal || 0) > (base.scrollPixelsTotal || 0) ||
    (candidate.nsfwViews || 0) > (base.nsfwViews || 0) ||
    (candidate.sfwViews || 0) > (base.sfwViews || 0)
  ) {
    return true;
  }
  if (candidate.detailFrom && (!base.detailFrom || candidate.detailFrom < base.detailFrom)) return true;

  for (const [day, d] of Object.entries(candidate.daily || {})) {
    const mine = base.daily?.[day];
    if (
      !mine ||
      (d.postsViewed || 0) > (mine.postsViewed || 0) ||
      (d.activeTimeSec || 0) > (mine.activeTimeSec || 0) ||
      (d.videoWatchSec || 0) > (mine.videoWatchSec || 0) ||
      (d.scrollPixels || 0) > (mine.scrollPixels || 0)
    ) {
      return true;
    }
  }
  if (candidate.days) {
    for (const day of Object.keys(candidate.days)) {
      if (!base.days?.[day]) return true;
    }
  }
  if (candidate.months) {
    for (const month of Object.keys(candidate.months)) {
      if (!base.months?.[month]) return true;
    }
  }
  if (candidate.postPlays) {
    for (const [id, play] of Object.entries(candidate.postPlays)) {
      const mine = base.postPlays?.[id];
      if (!mine || play.count > mine.count || play.watchSec > mine.watchSec) return true;
    }
  }
  return false;
}

/** True when `remote` holds anything `local` does not have yet. */
export function ledgerHasNews(local: ActivityStatsLedger, remote: ActivityStatsLedger): boolean {
  const localReset = latestReset(local);
  const remoteReset = latestReset(remote);
  if (remoteReset > localReset) return true;
  const effectiveReset = Math.max(localReset, remoteReset);
  return Object.entries(remote.devices || {}).some(([id, b]) => {
    if (!b) return false;
    const candidate = effectiveReset ? trimToReset(b, effectiveReset) : b;
    const mineRaw = local.devices[id];
    const mine = mineRaw && effectiveReset ? trimToReset(mineRaw, effectiveReset) : mineRaw;
    return bucketHasMoreData(mine, candidate);
  });
}

function joinRecords<T>(
  a: Record<string, T> | undefined,
  b: Record<string, T> | undefined,
  join: (x: T, y: T) => T,
): Record<string, T> {
  const out: Record<string, T> = { ...(a || {}) };
  for (const [k, v] of Object.entries(b || {})) {
    out[k] = Object.prototype.hasOwnProperty.call(out, k) ? join(out[k], v) : v;
  }
  return out;
}

const maxOf = (a?: number, b?: number) => Math.max(a || 0, b || 0);

function joinMedia(
  a?: Record<StatsMediaCategory, number>,
  b?: Record<StatsMediaCategory, number>,
): Record<StatsMediaCategory, number> {
  const out = emptyMediaMap();
  for (const k of Object.keys(out) as StatsMediaCategory[]) out[k] = maxOf(a?.[k], b?.[k]);
  return out;
}

const joinHours = (a?: number[], b?: number[]) =>
  Array.from({ length: 24 }, (_, h) => maxOf(a?.[h], b?.[h]));

const joinDetail = (a: PeriodDetail, b: PeriodDetail): PeriodDetail => ({
  h: joinHours(a.h, b.h),
  s: joinRecords(a.s, b.s, maxOf),
  u: joinRecords(a.u, b.u, maxOf),
});

function mergeSameDeviceBucket(a: DeviceStatsBucket, b: DeviceStatsBucket): DeviceStatsBucket {
  const newer = a.updatedAt >= b.updatedAt ? a : b;
  const older = newer === a ? b : a;
  const from = [a.detailFrom, b.detailFrom].filter((x): x is string => Boolean(x)).sort()[0];
  const epoch = maxOf(a.epoch, b.epoch);
  return compactBucket({
    deviceId: newer.deviceId,
    updatedAt: Math.max(a.updatedAt || 0, b.updatedAt || 0),
    postsViewedTotal: maxOf(a.postsViewedTotal, b.postsViewedTotal),
    activeTimeSec: maxOf(a.activeTimeSec, b.activeTimeSec),
    videoWatchSec: maxOf(a.videoWatchSec, b.videoWatchSec),
    scrollPixelsTotal: maxOf(a.scrollPixelsTotal, b.scrollPixelsTotal),
    nsfwViews: maxOf(a.nsfwViews, b.nsfwViews),
    sfwViews: maxOf(a.sfwViews, b.sfwViews),
    byMedia: joinMedia(a.byMedia, b.byMedia),
    hourlyBuckets: joinHours(a.hourlyBuckets, b.hourlyBuckets),
    daily: joinRecords(a.daily, b.daily, (x, y) => {
      const video = maxOf(x.videoWatchSec, y.videoWatchSec);
      return {
        postsViewed: maxOf(x.postsViewed, y.postsViewed),
        activeTimeSec: maxOf(x.activeTimeSec, y.activeTimeSec),
        scrollPixels: maxOf(x.scrollPixels, y.scrollPixels),
        nsfwViews: maxOf(x.nsfwViews, y.nsfwViews),
        sfwViews: maxOf(x.sfwViews, y.sfwViews),
        byMedia: joinMedia(x.byMedia, y.byMedia),
        ...(video ? { videoWatchSec: video } : {}),
      };
    }),
    subVisits: joinRecords(a.subVisits, b.subVisits, (x, y) => ({
      visits: maxOf(x.visits, y.visits),
      postsViewed: maxOf(x.postsViewed, y.postsViewed),
      over18: Boolean(x.over18 || y.over18),
    })),
    feedVisits: joinRecords(older.feedVisits, newer.feedVisits, (x, y) => ({
      name: y.name || x.name,
      visits: maxOf(x.visits, y.visits),
    })),
    userVisits: joinRecords(a.userVisits, b.userVisits, (x, y) => ({
      visits: maxOf(x.visits, y.visits),
      postsViewed: maxOf(x.postsViewed, y.postsViewed),
      ...(x.nsfw || y.nsfw ? { nsfw: maxOf(x.nsfw, y.nsfw) } : {}),
      ...(x.sfw || y.sfw ? { sfw: maxOf(x.sfw, y.sfw) } : {}),
    })),
    postRevisits: joinRecords(a.postRevisits, b.postRevisits, (x, y) => ({
      ...(x.lastViewedAt >= y.lastViewedAt ? x : y),
      count: maxOf(x.count, y.count),
      lastViewedAt: maxOf(x.lastViewedAt, y.lastViewedAt),
    })),
    ...(a.postPlays || b.postPlays
      ? {
          postPlays: joinRecords(a.postPlays, b.postPlays, (x, y) => ({
            ...(x.lastAt >= y.lastAt ? x : y),
            count: maxOf(x.count, y.count),
            watchSec: maxOf(x.watchSec, y.watchSec),
            lastAt: maxOf(x.lastAt, y.lastAt),
          })),
        }
      : {}),
    ...(from ? { detailFrom: from } : {}),
    ...(a.days || b.days ? { days: joinRecords(a.days, b.days, joinDetail) } : {}),
    ...(a.months || b.months ? { months: joinRecords(a.months, b.months, joinDetail) } : {}),
    ...(epoch ? { epoch } : {}),
  });
}

/** Marks the first day with full detail, so a recap can say from when it knows more. */
const withDetailFrom = (b: DeviceStatsBucket, day: string): DeviceStatsBucket =>
  b.detailFrom ? b : { ...b, detailFrom: day };

function countInDetail(prev: PeriodDetail | undefined, hour: number, sub: string, user: string): PeriodDetail {
  const base = prev || emptyDetail();
  const h = [...base.h];
  h[hour] = (h[hour] || 0) + 1;
  const add = (rec: Record<string, number>, key: string) => {
    if (!key) return rec;
    const next = { ...rec, [key]: (rec[key] || 0) + 1 };
    return Object.keys(next).length > 160 ? keepTop(next, 120, (n) => n) : next;
  };
  return { h, s: add(base.s, sub), u: add(base.u, user) };
}

function touchPostPlay(
  bucket: DeviceStatsBucket,
  post: RedditPost,
  nowMs: number,
  add: { count?: number; watchSec?: number },
): Record<string, PostPlayRecord> {
  const prev = bucket.postPlays?.[post.fullName];
  const next = {
    ...(bucket.postPlays || {}),
    [post.fullName]: {
      count: (prev?.count || 0) + (add.count || 0),
      watchSec: Math.round(((prev?.watchSec || 0) + (add.watchSec || 0)) * 10) / 10,
      lastAt: Math.max(nowMs, prev?.lastAt || 0),
      sub: normalizeSubKey(post.subreddit),
      author: post.author || '',
      title: (post.title || '').slice(0, 140),
      ...(post.over18 ? { over18: true } : {}),
    },
  };
  return capPostPlays(next);
}

/** Every post with a play count, summed over all devices, most played first. */
export function getPostPlays(ledger: ActivityStatsLedger): Array<{
  fullName: string;
  count: number;
  watchSec: number;
  lastAt: number;
  sub: string;
  author: string;
  title: string;
  over18: boolean;
}> {
  const totals = new Map<string, PostPlayRecord>();
  for (const b of Object.values(ledger?.devices || {})) {
    for (const [id, p] of Object.entries(b?.postPlays || {})) {
      const cur = totals.get(id);
      totals.set(
        id,
        cur
          ? {
              ...(p.lastAt >= cur.lastAt ? p : cur),
              count: cur.count + p.count,
              watchSec: cur.watchSec + p.watchSec,
              over18: Boolean(cur.over18 || p.over18),
            }
          : p,
      );
    }
  }
  return Array.from(totals, ([fullName, p]) => ({ fullName, ...p, over18: Boolean(p.over18) })).sort(
    (a, b) => b.count - a.count || b.watchSec - a.watchSec || b.lastAt - a.lastAt,
  );
}

function withDay(
  bucket: DeviceStatsBucket,
  nowMs: number,
  change: (day: DailyActivityRecord) => DailyActivityRecord,
): Record<string, DailyActivityRecord> {
  const dk = getDateKey(nowMs);
  return { ...bucket.daily, [dk]: change(bucket.daily[dk] || emptyDay()) };
}

export function recordActiveTimeInBucket(
  bucket: DeviceStatsBucket,
  seconds: number,
  nowMs = Date.now(),
): DeviceStatsBucket {
  return {
    ...bucket,
    updatedAt: nowMs,
    activeTimeSec: bucket.activeTimeSec + seconds,
    daily: withDay(bucket, nowMs, (d) => ({ ...d, activeTimeSec: d.activeTimeSec + seconds })),
  };
}

export function recordScrollInBucket(
  bucket: DeviceStatsBucket,
  pixels: number,
  nowMs = Date.now(),
): DeviceStatsBucket {
  return {
    ...bucket,
    updatedAt: nowMs,
    scrollPixelsTotal: bucket.scrollPixelsTotal + pixels,
    daily: withDay(bucket, nowMs, (d) => ({ ...d, scrollPixels: d.scrollPixels + pixels })),
  };
}

export function recordVideoWatchInBucket(
  bucket: DeviceStatsBucket,
  seconds: number,
  post?: RedditPost,
  nowMs = Date.now(),
): DeviceStatsBucket {
  return withDetailFrom(
    {
      ...bucket,
      updatedAt: nowMs,
      videoWatchSec: bucket.videoWatchSec + seconds,
      daily: withDay(bucket, nowMs, (d) => ({ ...d, videoWatchSec: (d.videoWatchSec || 0) + seconds })),
      ...(post ? { postPlays: touchPostPlay(bucket, post, nowMs, { watchSec: seconds }) } : {}),
    },
    getDateKey(nowMs),
  );
}

/**
 * Counts a viewed post. A post reports itself several times while it is on screen (the card, its video
 * starting, the comments, fullscreen), so anything within 30 minutes of the last sighting is the same view.
 */
export function recordPostViewInBucket(
  bucket: DeviceStatsBucket,
  post: RedditPost,
  nowMs = Date.now(),
): DeviceStatsBucket {
  const prevRevisit = bucket.postRevisits[post.fullName];
  const play = bucket.postPlays?.[post.fullName];
  // Watch time that arrived before the view itself is not an earlier view.
  const lastSeen = Math.max(prevRevisit?.lastViewedAt || 0, play && play.count > 0 ? play.lastAt : 0);
  const isNewView = lastSeen === 0 || nowMs - lastSeen >= REVIEW_GAP_MS;
  const plays = touchPostPlay(bucket, post, nowMs, {
    // Seen before this version counted plays: that earlier view is the first one.
    count: isNewView || !bucket.postPlays?.[post.fullName]?.count ? 1 : 0,
  });
  if (!isNewView) {
    return {
      ...bucket,
      updatedAt: nowMs,
      postPlays: plays,
      ...(prevRevisit
        ? {
            postRevisits: {
              ...bucket.postRevisits,
              [post.fullName]: { ...prevRevisit, lastViewedAt: Math.max(nowMs, prevRevisit.lastViewedAt) },
            },
          }
        : {}),
    };
  }

  const cat = classifyPostForStats(post);
  const dk = getDateKey(nowMs);
  const mk = dk.slice(0, 7);
  const hour = new Date(nowMs).getHours();
  const subKey = normalizeSubKey(post.subreddit);
  const authorRaw = (post.author || '').toLowerCase();
  const authorKey = authorRaw === '[deleted]' ? '' : authorRaw;

  const nextHourly = [...bucket.hourlyBuckets];
  nextHourly[hour] = (nextHourly[hour] || 0) + 1;

  const prevSub = bucket.subVisits[subKey] || { visits: 0, postsViewed: 0, over18: post.over18 };
  const prevUser = bucket.userVisits[authorKey] || { visits: 0, postsViewed: 0 };

  const nextRevisits = {
    ...bucket.postRevisits,
    [post.fullName]: {
      fullName: post.fullName,
      id: post.id,
      title: post.title,
      subreddit: post.subreddit,
      author: post.author,
      permalink: post.permalink,
      thumbnailUrl:
        post.thumbnailUrl ||
        post.imageUrl ||
        post.video?.posterUrl ||
        post.embed?.posterUrl ||
        post.gallery?.[0]?.url,
      over18: post.over18,
      count: (prevRevisit?.count || 0) + 1,
      lastViewedAt: nowMs,
    },
  };

  const next: DeviceStatsBucket = {
    ...bucket,
    updatedAt: nowMs,
    postsViewedTotal: bucket.postsViewedTotal + 1,
    nsfwViews: bucket.nsfwViews + (post.over18 ? 1 : 0),
    sfwViews: bucket.sfwViews + (post.over18 ? 0 : 1),
    byMedia: { ...bucket.byMedia, [cat]: (bucket.byMedia[cat] || 0) + 1 },
    hourlyBuckets: nextHourly,
    daily: withDay(bucket, nowMs, (d) => ({
      ...d,
      postsViewed: d.postsViewed + 1,
      nsfwViews: d.nsfwViews + (post.over18 ? 1 : 0),
      sfwViews: d.sfwViews + (post.over18 ? 0 : 1),
      byMedia: { ...d.byMedia, [cat]: (d.byMedia[cat] || 0) + 1 },
    })),
    subVisits: subKey
      ? {
          ...bucket.subVisits,
          [subKey]: {
            visits: prevSub.visits,
            postsViewed: prevSub.postsViewed + 1,
            over18: Boolean(prevSub.over18 || post.over18),
          },
        }
      : bucket.subVisits,
    userVisits: authorKey
      ? {
          ...bucket.userVisits,
          [authorKey]: {
            ...prevUser,
            postsViewed: prevUser.postsViewed + 1,
            ...(post.over18 ? { nsfw: (prevUser.nsfw || 0) + 1 } : { sfw: (prevUser.sfw || 0) + 1 }),
          },
        }
      : bucket.userVisits,
    postRevisits:
      Object.keys(nextRevisits).length > 220
        ? keepTop(nextRevisits, 180, (v) => v.count * 1e14 + v.lastViewedAt)
        : nextRevisits,
    postPlays: plays,
    days: { ...(bucket.days || {}), [dk]: countInDetail(bucket.days?.[dk], hour, subKey, authorKey) },
    months: { ...(bucket.months || {}), [mk]: countInDetail(bucket.months?.[mk], hour, subKey, authorKey) },
  };
  // Trimming is only worth the work when a new day starts.
  return withDetailFrom(bucket.daily[dk] ? next : compactBucket(next), dk);
}

export interface StatsRange {
  /** First and last day, inclusive. Null = everything. */
  from: string;
  to: string;
}

/** How much of a period's views come with the detail needed for hours, subreddits and creators. */
export interface DetailCoverage {
  status: 'full' | 'partial' | 'none';
  /** First day with detail on any device, if there is one. */
  since: string | null;
}

export type RangeStats = Omit<AggregatedStatsSummary, 'timeframe'> & { detail: DetailCoverage };

export function rangeForTimeframe(timeframe: StatsTimeframe, nowMs = Date.now()): StatsRange | null {
  const days = timeframe === 'today' ? 1 : timeframe === '7d' ? 7 : timeframe === '30d' ? 30 : 0;
  if (!days) return null;
  const to = getDateKey(nowMs);
  return { from: shiftDateKey(to, 1 - days), to };
}

export function aggregateStatsForRange(
  ledger: ActivityStatsLedger,
  timeframe: StatsTimeframe,
  nowMs = Date.now(),
  nsfwDisplay: StatsNsfwDisplay = 'show',
): AggregatedStatsSummary {
  const { detail: _detail, ...rest } = aggregateStats(
    ledger,
    rangeForTimeframe(timeframe, nowMs),
    nowMs,
    nsfwDisplay,
  );
  return { timeframe, ...rest };
}

/** The per-day or per-month details that cover exactly this range. */
function detailsIn(b: DeviceStatsBucket, range: StatsRange, today: string): PeriodDetail[] {
  const monthEnd = shiftDateKey(`${nextMonth(range.to.slice(0, 7))}-01`, -1);
  if (range.from.endsWith('-01') && (range.to === monthEnd || range.to === today)) {
    return Object.entries(b.months || {})
      .filter(([m]) => m >= range.from.slice(0, 7) && m <= range.to.slice(0, 7))
      .map(([, d]) => d);
  }
  return Object.entries(b.days || {})
    .filter(([d]) => d >= range.from && d <= range.to)
    .map(([, d]) => d);
}

function nextMonth(ym: string): string {
  const [y, m] = ym.split('-').map(Number);
  return m === 12 ? `${y + 1}-01` : `${y}-${String(m + 1).padStart(2, '0')}`;
}

/** Totals over all devices for a range of days, or for everything when `range` is null. */
export function aggregateStats(
  ledger: ActivityStatsLedger,
  range: StatsRange | null,
  nowMs = Date.now(),
  nsfwDisplay: StatsNsfwDisplay = 'show',
): RangeStats {
  const buckets = Object.values(ledger.devices || {});
  const today = getDateKey(nowMs);

  let postsViewed = 0;
  let activeTimeSec = 0;
  let videoWatchSec = 0;
  let scrollPixels = 0;
  let nsfwViews = 0;
  let sfwViews = 0;
  let detailedPosts = 0;
  let detailSince: string | null = null;
  const byMedia = emptyMediaMap();
  const hourlyBuckets = Array.from({ length: 24 }, () => 0);
  const activeDaySet = new Set<string>();
  const rangeDays = new Set<string>();

  const subTotals = new Map<string, { visits: number; postsViewed: number; over18?: boolean }>();
  const subIs18 = new Map<string, boolean>();
  const feedTotals = new Map<string, { name: string; visits: number }>();
  const userTotals = new Map<string, { visits: number; postsViewed: number }>();
  const revisitTotals = new Map<string, RevisitedPostRecord>();
  // Creators whose posts were all NSFW are treated like NSFW subreddits.
  const authorSafety = new Map<string, { hasSfw: boolean; hasNsfw: boolean }>();
  const noteAuthor = (name: string, nsfw: boolean, sfw: boolean) => {
    const key = (name || '').toLowerCase();
    if (!key || key === '[deleted]') return;
    const prev = authorSafety.get(key) || { hasSfw: false, hasNsfw: false };
    authorSafety.set(key, { hasSfw: prev.hasSfw || sfw, hasNsfw: prev.hasNsfw || nsfw });
  };
  const addSub = (sub: string, visits: number, posts: number) => {
    const cur = subTotals.get(sub) || { visits: 0, postsViewed: 0 };
    subTotals.set(sub, { visits: cur.visits + visits, postsViewed: cur.postsViewed + posts });
  };
  const addUser = (user: string, visits: number, posts: number) => {
    const cur = userTotals.get(user) || { visits: 0, postsViewed: 0 };
    userTotals.set(user, { visits: cur.visits + visits, postsViewed: cur.postsViewed + posts });
  };

  for (const b of buckets) {
    if (!b || typeof b !== 'object') continue;
    if (b.detailFrom && (!detailSince || b.detailFrom < detailSince)) detailSince = b.detailFrom;
    const sum = { posts: 0, active: 0, video: 0, scroll: 0, nsfw: 0, sfw: 0, media: emptyMediaMap() };
    for (const [dk, rec] of Object.entries(b.daily || {})) {
      const isActive = rec.postsViewed > 0 || rec.activeTimeSec > 0;
      if (isActive) activeDaySet.add(dk);
      if (range && (dk < range.from || dk > range.to)) continue;
      if (isActive) rangeDays.add(dk);
      sum.posts += rec.postsViewed || 0;
      sum.active += rec.activeTimeSec || 0;
      sum.video += rec.videoWatchSec || 0;
      sum.scroll += rec.scrollPixels || 0;
      sum.nsfw += rec.nsfwViews || 0;
      sum.sfw += rec.sfwViews || 0;
      for (const k of Object.keys(byMedia) as StatsMediaCategory[]) sum.media[k] += rec.byMedia?.[k] || 0;
    }
    if (!range) {
      // Lifetime counters also cover days that are no longer kept one by one.
      sum.posts = Math.max(sum.posts, b.postsViewedTotal || 0);
      sum.active = Math.max(sum.active, b.activeTimeSec || 0);
      sum.video = Math.max(sum.video, b.videoWatchSec || 0);
      sum.scroll = Math.max(sum.scroll, b.scrollPixelsTotal || 0);
      sum.nsfw = Math.max(sum.nsfw, b.nsfwViews || 0);
      sum.sfw = Math.max(sum.sfw, b.sfwViews || 0);
      for (const k of Object.keys(byMedia) as StatsMediaCategory[]) {
        sum.media[k] = Math.max(sum.media[k], b.byMedia?.[k] || 0);
      }
    }
    postsViewed += sum.posts;
    activeTimeSec += sum.active;
    videoWatchSec += sum.video;
    scrollPixels += sum.scroll;
    nsfwViews += sum.nsfw;
    sfwViews += sum.sfw;
    for (const k of Object.keys(byMedia) as StatsMediaCategory[]) byMedia[k] += sum.media[k];

    for (const [sub, val] of Object.entries(b.subVisits || {})) {
      subIs18.set(sub, Boolean(subIs18.get(sub) || val.over18));
      if (!range) addSub(sub, val.visits || 0, val.postsViewed || 0);
    }
    for (const [uname, val] of Object.entries(b.userVisits || {})) {
      if (val.nsfw || val.sfw) noteAuthor(uname, Boolean(val.nsfw), Boolean(val.sfw));
      if (!range) addUser(uname, val.visits || 0, val.postsViewed || 0);
    }
    if (range) {
      for (const d of detailsIn(b, range, today)) {
        for (let h = 0; h < 24; h += 1) {
          hourlyBuckets[h] += d.h?.[h] || 0;
          detailedPosts += d.h?.[h] || 0;
        }
        for (const [sub, n] of Object.entries(d.s || {})) addSub(sub, 0, n);
        for (const [user, n] of Object.entries(d.u || {})) addUser(user, 0, n);
      }
    } else {
      for (let h = 0; h < 24; h += 1) hourlyBuckets[h] += b.hourlyBuckets?.[h] || 0;
      for (const [fid, val] of Object.entries(b.feedVisits || {})) {
        const cur = feedTotals.get(fid) || { name: val.name || fid, visits: 0 };
        feedTotals.set(fid, { name: val.name || cur.name, visits: cur.visits + (val.visits || 0) });
      }
    }

    for (const [fn, rec] of Object.entries(b.postRevisits || {})) {
      noteAuthor(rec.author, rec.over18, !rec.over18);
      if (range) {
        const day = getDateKey(rec.lastViewedAt);
        if (day < range.from || day > range.to) continue;
      }
      const cur = revisitTotals.get(fn);
      if (!cur) {
        revisitTotals.set(fn, { ...rec });
      } else {
        revisitTotals.set(fn, {
          ...(rec.lastViewedAt >= cur.lastViewedAt ? rec : cur),
          count: cur.count + rec.count,
          lastViewedAt: Math.max(cur.lastViewedAt, rec.lastViewedAt),
        });
      }
    }
  }

  const detail: DetailCoverage = {
    status:
      !range || detailedPosts >= postsViewed ? 'full' : detailedPosts > 0 ? 'partial' : 'none',
    since: detailSince,
  };

  // Today not having started yet does not break a streak.
  let streak = 0;
  for (let day = activeDaySet.has(today) ? today : shiftDateKey(today, -1); activeDaySet.has(day); ) {
    streak += 1;
    day = shiftDateKey(day, -1);
  }
  let longest = 0;
  let run = 0;
  let prevDay = '';
  for (const day of Array.from(activeDaySet).sort()) {
    run = prevDay && shiftDateKey(prevDay, 1) === day ? run + 1 : 1;
    longest = Math.max(longest, run);
    prevDay = day;
  }

  let peakHour: number | null = null;
  for (let h = 0; h < 24; h += 1) {
    if (hourlyBuckets[h] > (peakHour === null ? 0 : hourlyBuckets[peakHour])) peakHour = h;
  }

  const topMediaCategory = (Object.entries(byMedia).sort((a, b) => b[1] - a[1])[0]?.[0] ||
    'video') as StatsMediaCategory;

  const totalTagged = nsfwViews + sfwViews;
  const nsfwPercent = totalTagged > 0 ? Math.round((nsfwViews / totalTagged) * 100) : 0;

  const hideNsfw = nsfwDisplay === 'hide';

  const isNsfwAuthor = (name: string) => {
    const safety = authorSafety.get(name.toLowerCase());
    return Boolean(safety && safety.hasNsfw && !safety.hasSfw);
  };

  const topSubs = Array.from(subTotals.entries())
    .map(([name, val]) => ({ name, ...val, over18: Boolean(subIs18.get(name)) }))
    .filter((s) => !(hideNsfw && (s.over18 || !subIs18.has(s.name))))
    .sort((a, b) => b.postsViewed + b.visits * 3 - (a.postsViewed + a.visits * 3))
    .slice(0, 10);

  const topFeeds = Array.from(feedTotals.entries())
    .map(([id, val]) => ({ id, ...val }))
    .sort((a, b) => b.visits - a.visits)
    .slice(0, 8);

  const topUsers = Array.from(userTotals.entries())
    .map(([username, val]) => ({ username, ...val, over18: isNsfwAuthor(username) }))
    .filter((u) => !(hideNsfw && u.over18))
    .sort((a, b) => b.postsViewed + b.visits * 3 - (a.postsViewed + a.visits * 3))
    .slice(0, 10);

  const mostRevisitedPosts = Array.from(revisitTotals.values())
    .filter((p) => !(hideNsfw && p.over18))
    .sort((a, b) => b.count - a.count || b.lastViewedAt - a.lastViewedAt)
    .slice(0, 10);

  const effectivePostsViewed = hideNsfw ? sfwViews : postsViewed;
  const effectiveNsfwPercent = hideNsfw ? 0 : nsfwPercent;

  const archetype = computeReaderArchetype({
    topMediaCategory,
    peakHour,
    scrollPixels,
    postsViewed: effectivePostsViewed,
    nsfwPercent: effectiveNsfwPercent,
  });

  return {
    detail,
    postsViewed: effectivePostsViewed,
    activeTimeSec,
    videoWatchSec,
    scrollPixels,
    nsfwViews: hideNsfw ? 0 : nsfwViews,
    sfwViews,
    nsfwPercent: effectiveNsfwPercent,
    byMedia,
    topMediaCategory,
    hourlyBuckets,
    peakHour,
    activeDaysCount: rangeDays.size,
    currentStreakDays: streak,
    longestStreakDays: longest,
    topSubs,
    topFeeds,
    topUsers,
    mostRevisitedPosts,
    archetype,
  };
}

export function formatScrollDistance(pixels: number): {
  primary: string;
  comparison: string;
  meters: number;
} {
  // ~3,780 CSS px per physical meter at 96dpi (approx 0.0002646m per px)
  const meters = Math.max(0, pixels * 0.0002646);
  const primary =
    meters >= 1000
      ? `${(meters / 1000).toFixed(2)} km`
      : meters >= 10
        ? `${Math.round(meters)} m`
        : `${meters.toFixed(1)} m`;

  let comparison = 'Just warming up your thumb';
  if (meters >= 42195) {
    comparison = `${(meters / 42195).toFixed(1)} full marathons scrolled`;
  } else if (meters >= 330) {
    comparison = `${(meters / 330).toFixed(1)}× the height of the Eiffel Tower`;
  } else if (meters >= 91.4) {
    comparison = `${(meters / 91.4).toFixed(1)} football fields scrolled`;
  } else if (meters >= 12) {
    comparison = `${(meters / 12).toFixed(1)} city buses end-to-end`;
  } else if (meters >= 1.8) {
    comparison = `${Math.round(meters / 1.8)}× human height`;
  }

  return { primary, comparison, meters };
}

export function formatDurationShort(totalSec: number): string {
  const s = Math.max(0, Math.floor(totalSec));
  if (s < 60) return `${s}s`;
  const mins = Math.floor(s / 60);
  if (mins < 60) return `${mins}m`;
  const hrs = Math.floor(mins / 60);
  const remMins = mins % 60;
  return remMins > 0 ? `${hrs}h ${remMins}m` : `${hrs}h`;
}

export function formatHourLabel(hour: number | null): string {
  if (hour === null) return '—';
  const h = ((hour % 24) + 24) % 24;
  if (h === 0) return '12 AM';
  if (h < 12) return `${h} AM`;
  if (h === 12) return '12 PM';
  return `${h - 12} PM`;
}

function computeReaderArchetype(input: {
  topMediaCategory: StatsMediaCategory;
  peakHour: number | null;
  scrollPixels: number;
  postsViewed: number;
  nsfwPercent: number;
}): { title: string; subtitle: string } {
  if (input.postsViewed === 0) {
    return { title: 'Nothing yet', subtitle: 'Views in this period will shape your profile.' };
  }
  if (input.peakHour !== null && (input.peakHour >= 22 || input.peakHour <= 4)) {
    return {
      title: 'After-Hours Explorer',
      subtitle: `Peak activity around ${formatHourLabel(input.peakHour)} with deep late-night sessions.`,
    };
  }
  if (input.topMediaCategory === 'comics') {
    return {
      title: 'Panel Collector',
      subtitle: 'Comics and illustrated strips dominate your reading queue.',
    };
  }
  if (input.topMediaCategory === 'video' || input.topMediaCategory === 'embed') {
    return {
      title: 'Motion Binger',
      subtitle: 'Clips, loops, and fullscreen Reels make up the bulk of your viewing.',
    };
  }
  if (input.scrollPixels > 300000) {
    return {
      title: 'Deep-Archive Scroller',
      subtitle: 'You cover serious mileage hunting down gems across communities.',
    };
  }
  return {
    title: 'Visual Curator',
    subtitle: 'Balanced browsing across visual feeds, communities, and creators.',
  };
}

export const MEDIA_LABELS: Record<StatsMediaCategory, string> = {
  video: 'Videos & Clips',
  image: 'Images',
  gallery: 'Galleries',
  comics: 'Comics & Strips',
  embed: 'YouTube & Embeds',
  text: 'Text & Links',
};
