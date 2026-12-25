import {
  capPostPlays,
  createEmptyDeviceBucket,
  emptyMediaMap,
  type ActivityStatsLedger,
  type DailyActivityRecord,
  type DeviceStatsBucket,
  type PeriodDetail,
  type PostPlayRecord,
  type StatsMediaCategory,
} from './activityStats';
import { isStorableKey } from './prefsSync';

/**
 * How the stats ledger is stored in Firestore.
 *
 * Older app versions read and write the plain fields of a device, so those stay. Everything newer sits in
 * one packed string, `x`, for two reasons: Firestore refuses a document with more than 40,000 index
 * entries (every number in a map counts twice), and it refuses names that start and end with two
 * underscores, which some Reddit users have.
 */

const MAX_BYTES = 850_000;
const MAX_INDEX_ENTRIES = 34_000;
const MAX_DEVICES = 20;

const MEDIA_ORDER: StatsMediaCategory[] = ['video', 'image', 'gallery', 'comics', 'embed', 'text'];

/** How much of a device is stored. Only used beyond level 0 when the document gets too large. */
const LEVELS = [
  { plainDays: 90, subs: 350, feeds: 100, users: 250, revisits: 120, plays: 400, days: 70, months: 36, allDays: 800 },
  { plainDays: 45, subs: 150, feeds: 50, users: 100, revisits: 40, plays: 150, days: 35, months: 18, allDays: 400 },
  { plainDays: 14, subs: 50, feeds: 20, users: 40, revisits: 10, plays: 40, days: 14, months: 12, allDays: 120 },
];

interface PackedBucket {
  /** posts, active seconds, scroll, nsfw, sfw, six media counts, video seconds */
  dy?: Record<string, number[]>;
  pp?: Record<string, PostPlayRecord>;
  df?: string;
  ds?: Record<string, PeriodDetail>;
  mo?: Record<string, PeriodDetail>;
  ep?: number;
  /** [nsfw, sfw] posts per creator */
  us?: Record<string, [number, number]>;
  /** Entries whose name Firestore refuses. */
  od?: Pick<DeviceStatsBucket, 'subVisits' | 'feedVisits' | 'userVisits'>;
}

export function measureDocument(value: unknown): { bytes: number; indexEntries: number } {
  let indexEntries = 0;
  const walk = (v: unknown): void => {
    if (Array.isArray(v)) indexEntries += v.length;
    else if (v && typeof v === 'object') Object.values(v).forEach(walk);
    else indexEntries += 2;
  };
  walk(value);
  return { bytes: new TextEncoder().encode(JSON.stringify(value)).length, indexEntries };
}

function top<T>(rec: Record<string, T> | undefined, max: number, score: (v: T) => number): Record<string, T> {
  const entries = Object.entries(rec || {}).filter(([k, v]) => isStorableKey(k) && v && typeof v === 'object');
  if (entries.length > max) {
    entries.sort((a, b) => score(b[1]) - score(a[1]) || (a[0] < b[0] ? -1 : 1));
    entries.length = max;
  }
  return Object.fromEntries(entries.map(([k, v]) => [k, clean(v)]));
}

function clean<T>(value: T): T {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return value;
  return Object.fromEntries(Object.entries(value).filter(([, v]) => v !== undefined)) as T;
}

function oddOnly<T>(rec: Record<string, T> | undefined): Record<string, T> {
  return Object.fromEntries(Object.entries(rec || {}).filter(([k]) => k !== '' && !isStorableKey(k)));
}

function lastKeys<T>(rec: Record<string, T> | undefined, max: number): Record<string, T> {
  const keys = Object.keys(rec || {}).filter(isStorableKey).sort().slice(-max);
  return Object.fromEntries(keys.map((k) => [k, rec![k]]));
}

const packDay = (d: DailyActivityRecord): number[] => [
  d.postsViewed || 0,
  Math.round(d.activeTimeSec || 0),
  Math.round(d.scrollPixels || 0),
  d.nsfwViews || 0,
  d.sfwViews || 0,
  ...MEDIA_ORDER.map((k) => d.byMedia?.[k] || 0),
  Math.round(d.videoWatchSec || 0),
];

function unpackDay(n: number[]): DailyActivityRecord {
  const byMedia = emptyMediaMap();
  MEDIA_ORDER.forEach((k, i) => (byMedia[k] = Number(n[5 + i]) || 0));
  return {
    postsViewed: Number(n[0]) || 0,
    activeTimeSec: Number(n[1]) || 0,
    scrollPixels: Number(n[2]) || 0,
    nsfwViews: Number(n[3]) || 0,
    sfwViews: Number(n[4]) || 0,
    byMedia,
    ...(n[11] ? { videoWatchSec: Number(n[11]) } : {}),
  };
}

/** Whole seconds and pixels, so a value survives storing and reading unchanged. */
const wholeDay = (d: DailyActivityRecord): DailyActivityRecord => {
  const { videoWatchSec: _v, ...plain } = unpackDay(packDay(d));
  return plain;
};

function encodeBucket(id: string, b: DeviceStatsBucket, level: number): Record<string, unknown> {
  const lim = LEVELS[level];
  const packed: PackedBucket = {
    dy: Object.fromEntries(Object.entries(lastKeys(b.daily, lim.allDays)).map(([k, d]) => [k, packDay(d)])),
  };
  if (b.postPlays) packed.pp = capPostPlays(b.postPlays, lim.plays);
  if (b.detailFrom) packed.df = b.detailFrom;
  if (b.days) packed.ds = lastKeys(b.days, lim.days);
  if (b.months) packed.mo = lastKeys(b.months, lim.months);
  if (b.epoch) packed.ep = b.epoch;
  const kinds = Object.entries(b.userVisits || {}).filter(([, v]) => v.nsfw || v.sfw);
  if (kinds.length > 0) {
    const rank = (v: { postsViewed: number }) => v.postsViewed;
    kinds.sort((x, y) => rank(y[1]) - rank(x[1]) || (x[0] < y[0] ? -1 : 1));
    packed.us = Object.fromEntries(kinds.slice(0, lim.users * 2).map(([k, v]) => [k, [v.nsfw || 0, v.sfw || 0]]));
  }
  const odd = { subVisits: oddOnly(b.subVisits), feedVisits: oddOnly(b.feedVisits), userVisits: oddOnly(b.userVisits) };
  if (Object.values(odd).some((r) => Object.keys(r).length > 0)) packed.od = odd;

  return {
    deviceId: String(b.deviceId || id).slice(0, 80),
    updatedAt: b.updatedAt || 0,
    postsViewedTotal: b.postsViewedTotal || 0,
    activeTimeSec: Math.round(b.activeTimeSec || 0),
    videoWatchSec: Math.round(b.videoWatchSec || 0),
    scrollPixelsTotal: Math.round(b.scrollPixelsTotal || 0),
    nsfwViews: b.nsfwViews || 0,
    sfwViews: b.sfwViews || 0,
    byMedia: { ...emptyMediaMap(), ...clean(b.byMedia) },
    hourlyBuckets: Array.from({ length: 24 }, (_, h) => Number(b.hourlyBuckets?.[h]) || 0),
    daily: Object.fromEntries(Object.entries(lastKeys(b.daily, lim.plainDays)).map(([k, d]) => [k, wholeDay(d)])),
    subVisits: top(b.subVisits, lim.subs, (v) => (v.postsViewed || 0) + (v.visits || 0) * 2),
    feedVisits: top(b.feedVisits, lim.feeds, (v) => v.visits || 0),
    userVisits: Object.fromEntries(
      Object.entries(top(b.userVisits, lim.users, (v) => (v.postsViewed || 0) + (v.visits || 0) * 2)).map(
        ([k, v]) => [k, { visits: v.visits || 0, postsViewed: v.postsViewed || 0 }],
      ),
    ),
    postRevisits: top(b.postRevisits, lim.revisits, (v) => (v.count || 0) * 1e14 + (v.lastViewedAt || 0)),
    x: JSON.stringify(packed),
  };
}

/** Devices for the Firestore document, trimmed (least recently used device first) only if it must be. */
export function encodeCloudDevices(ledger: ActivityStatsLedger): Record<string, Record<string, unknown>> {
  const list = Object.entries(ledger.devices || {})
    .filter(([id, b]) => isStorableKey(id) && b && typeof b === 'object')
    .sort((a, b) => (b[1].updatedAt || 0) - (a[1].updatedAt || 0) || (a[0] < b[0] ? -1 : 1))
    .slice(0, MAX_DEVICES);
  const levels = list.map(() => 0);
  const parts = list.map(([id, b]) => encodeBucket(id, b, 0));
  const sizes = parts.map(measureDocument);
  const tooLarge = () =>
    sizes.reduce((n, s) => n + s.bytes, 0) > MAX_BYTES ||
    sizes.reduce((n, s) => n + s.indexEntries, 0) > MAX_INDEX_ENTRIES;
  for (let level = 1; level < LEVELS.length; level += 1) {
    for (let i = list.length - 1; i >= 0 && tooLarge(); i -= 1) {
      levels[i] = level;
      parts[i] = encodeBucket(list[i][0], list[i][1], level);
      sizes[i] = measureDocument(parts[i]);
    }
  }
  return Object.fromEntries(list.map(([id], i) => [id, parts[i]]));
}

export function decodeCloudStats(data: Record<string, unknown>): ActivityStatsLedger {
  const devices: ActivityStatsLedger['devices'] = {};
  let resetAt = 0;
  for (const [id, raw] of Object.entries((data.devices as Record<string, unknown>) || {})) {
    if (!raw || typeof raw !== 'object') continue;
    const { x, ...plain } = raw as Record<string, unknown>;
    const bucket: DeviceStatsBucket = {
      ...createEmptyDeviceBucket(id),
      updatedAt: 0,
      ...(plain as Partial<DeviceStatsBucket>),
    };
    let packed: PackedBucket = {};
    try {
      if (typeof x === 'string') packed = (JSON.parse(x) as PackedBucket) || {};
    } catch {
      // An unreadable extra part must not cost the plain numbers.
    }
    if (packed.dy) {
      const days = Object.fromEntries(Object.entries(packed.dy).map(([k, n]) => [k, unpackDay(n)]));
      bucket.daily = { ...bucket.daily, ...days };
    }
    if (packed.pp) bucket.postPlays = packed.pp;
    if (packed.df) bucket.detailFrom = packed.df;
    if (packed.ds) bucket.days = packed.ds;
    if (packed.mo) bucket.months = packed.mo;
    if (packed.ep) {
      bucket.epoch = packed.ep;
      resetAt = Math.max(resetAt, packed.ep);
    }
    if (packed.od) {
      bucket.subVisits = { ...bucket.subVisits, ...packed.od.subVisits };
      bucket.feedVisits = { ...bucket.feedVisits, ...packed.od.feedVisits };
      bucket.userVisits = { ...bucket.userVisits, ...packed.od.userVisits };
    }
    if (packed.us) {
      bucket.userVisits = { ...bucket.userVisits };
      for (const [k, [nsfw, sfw]] of Object.entries(packed.us)) {
        const cur = bucket.userVisits[k];
        if (cur) bucket.userVisits[k] = { ...cur, ...(nsfw ? { nsfw } : {}), ...(sfw ? { sfw } : {}) };
      }
    }
    devices[id] = bucket;
  }
  return {
    version: 1,
    devices,
    updatedAt: typeof data.clientUpdatedAt === 'number' ? data.clientUpdatedAt : 0,
    ...(resetAt ? { resetAt } : {}),
  };
}
