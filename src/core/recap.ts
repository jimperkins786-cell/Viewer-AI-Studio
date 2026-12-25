import {
  MEDIA_LABELS,
  aggregateStats,
  formatDurationShort,
  formatHourLabel,
  formatScrollDistance,
  getDateKey,
  getPostPlays,
  shiftDateKey,
  type ActivityStatsLedger,
  type DeviceStatsBucket,
  type RangeStats,
  type StatsRange,
} from './activityStats';
import type { StatsNsfwDisplay } from './types';

export type RecapPeriod = 'today' | 'week' | 'month' | 'year' | 'all';

export interface RecapDevice {
  id: string;
  label: string;
  isCurrent: boolean;
  postsViewed: number;
  activeTimeSec: number;
  scrollPixels: number;
  /** When this device last recorded anything. */
  lastActiveAt: number;
}

export interface RecapDelta {
  label: string;
  postsViewed: number;
  activeTimeSec: number;
  scrollPixels: number;
  activeDays: number;
}

export interface RewatchedPost {
  fullName: string;
  title: string;
  sub: string;
  author: string;
  over18: boolean;
  count: number;
  watchSec: number;
  lastAt: number;
  thumbnailUrl?: string;
}

export interface Recap {
  period: RecapPeriod;
  /** 0 = the running period, 1 = the one before, ... */
  offset: number;
  title: string;
  range: StatsRange | null;
  stats: RangeStats;
  /** The same stretch of the period before, or null when there is nothing to compare with. */
  previous: RecapDelta | null;
  /** Why there is no comparison, or what to keep in mind about it. */
  compareNote: string | null;
  /** What hiding NSFW posts cannot leave out. */
  hideNote: string | null;
  canGoBack: boolean;
  trackingSince: string | null;
  /** Null when playback time in this period was not recorded. */
  videoWatchSec: number | null;
  videoNote: string | null;
  detailNote: string | null;
  devices: RecapDevice[];
  /** Posts per weekday, Monday first. */
  weekdays: number[];
  bestDay: { key: string; postsViewed: number } | null;
  /** Bars for the chart: days for week and month, months for year and all time. */
  series: Array<{ key: string; label: string; postsViewed: number; future: boolean }>;
  rewatched: RewatchedPost[];
  rewatchNote: string;
}

const at = (key: string) => {
  const [y, m, d] = key.split('-').map(Number);
  return new Date(y, m - 1, d, 12);
};

const fmt = (key: string, opts: Intl.DateTimeFormatOptions) => at(key).toLocaleDateString(undefined, opts);
export const formatDay = (key: string): string => fmt(key, { day: 'numeric', month: 'short', year: 'numeric' });

/** Monday = 0. */
const weekdayOf = (key: string) => (at(key).getDay() + 6) % 7;

function firstOfMonth(key: string, back = 0): string {
  const d = at(key);
  return getDateKey(new Date(d.getFullYear(), d.getMonth() - back, 1, 12).getTime());
}

/** Whole calendar period, `offset` periods back. */
function periodBounds(period: RecapPeriod, offset: number, today: string): StatsRange | null {
  if (period === 'all') return null;
  if (period === 'today') {
    const day = shiftDateKey(today, -offset);
    return { from: day, to: day };
  }
  if (period === 'week') {
    const from = shiftDateKey(today, -weekdayOf(today) - offset * 7);
    return { from, to: shiftDateKey(from, 6) };
  }
  if (period === 'month') {
    const from = firstOfMonth(today, offset);
    return { from, to: shiftDateKey(firstOfMonth(today, offset - 1), -1) };
  }
  const year = at(today).getFullYear() - offset;
  return { from: `${year}-01-01`, to: `${year}-12-31` };
}

const dayCount = (r: StatsRange) => Math.round((at(r.to).getTime() - at(r.from).getTime()) / 86_400_000) + 1;

function titleOf(period: RecapPeriod, offset: number, range: StatsRange | null): string {
  if (!range) return 'All time';
  if (period === 'today') return offset === 0 ? 'Today' : offset === 1 ? 'Yesterday' : formatDay(range.from);
  if (period === 'week') {
    const span = `${fmt(range.from, { day: 'numeric', month: 'short' })} – ${fmt(range.to, { day: 'numeric', month: 'short' })}`;
    return offset === 0 ? `This week, ${span}` : span;
  }
  if (period === 'month') return fmt(range.from, { month: 'long', year: 'numeric' });
  return range.from.slice(0, 4);
}

const PERIOD_WORD: Record<Exclude<RecapPeriod, 'all'>, string> = {
  today: 'day',
  week: 'week',
  month: 'month',
  year: 'year',
};

export function labelDevices(ledger: ActivityStatsLedger, currentId: string): Map<string, string> {
  const kinds = new Map<string, string[]>();
  const idOrder = Object.keys(ledger.devices || {}).sort((a, b) =>
    a === currentId ? -1 : b === currentId ? 1 : a < b ? -1 : 1,
  );
  for (const id of idOrder) {
    const kind = id.startsWith('mobile') ? 'Phone' : id.startsWith('desktop') ? 'Computer' : 'Other device';
    kinds.set(kind, [...(kinds.get(kind) || []), id]);
  }
  const out = new Map<string, string>();
  for (const [kind, ids] of kinds) {
    ids.forEach((id, i) => out.set(id, ids.length > 1 ? `${kind} ${i + 1}` : kind));
  }
  return out;
}

export function buildRecap(
  ledger: ActivityStatsLedger,
  opts: {
    period: RecapPeriod;
    offset?: number;
    nowMs?: number;
    nsfwDisplay?: StatsNsfwDisplay;
    currentDeviceId?: string;
  },
): Recap {
  const { period, offset = 0, nowMs = Date.now(), nsfwDisplay = 'show', currentDeviceId = '' } = opts;
  const today = getDateKey(nowMs);
  const hide = nsfwDisplay === 'hide';
  const buckets = Object.entries(ledger.devices || {}).filter(([, b]) => b && typeof b === 'object');
  const postsOf = (d: { postsViewed: number; sfwViews: number }) => (hide ? d.sfwViews : d.postsViewed) || 0;

  const byDay = new Map<string, number>();
  let trackingSince: string | null = null;
  for (const [, b] of buckets) {
    for (const [day, d] of Object.entries(b.daily || {})) {
      if (!(d.postsViewed > 0 || d.activeTimeSec > 0)) continue;
      if (!trackingSince || day < trackingSince) trackingSince = day;
      byDay.set(day, (byDay.get(day) || 0) + postsOf(d));
    }
  }

  const full = periodBounds(period, offset, today);
  const range = full && { from: full.from, to: full.to > today ? today : full.to };
  const stats = aggregateStats(ledger, range, nowMs, nsfwDisplay);

  // Compare like with like: the first N days of this period with the first N days of the one before.
  let previous: RecapDelta | null = null;
  let compareNote: string | null = null;
  const before = periodBounds(period, offset + 1, today);
  if (range && before && period !== 'all') {
    const days = dayCount(range);
    const running = full!.to > today;
    const cut = shiftDateKey(before.from, days - 1);
    const prevRange = { from: before.from, to: running && cut < before.to ? cut : before.to };
    if (!trackingSince || prevRange.from < trackingSince) {
      compareNote = trackingSince
        ? `No comparison: tracking began on ${formatDay(trackingSince)}.`
        : 'No comparison: nothing has been tracked yet.';
    } else {
      const p = aggregateStats(ledger, prevRange, nowMs, nsfwDisplay);
      previous = {
        label:
          period === 'today'
            ? 'the day before'
            : running && days < dayCount(full!)
              ? `the same ${days === 1 ? 'day' : `${days} days`} of the ${PERIOD_WORD[period]} before`
              : `the ${PERIOD_WORD[period]} before`,
        postsViewed: p.postsViewed,
        activeTimeSec: p.activeTimeSec,
        scrollPixels: p.scrollPixels,
        activeDays: p.activeDaysCount,
      };
      if (stats.detail.since && prevRange.from < stats.detail.since) {
        compareNote = `Before ${formatDay(stats.detail.since)} the app also counted quick repeats and idle time, so those numbers run high.`;
      }
    }
  }

  // A device that never recorded detail (an older app version) leaves a gap in the period lists.
  const since = stats.detail.since;
  const detailNote =
    stats.detail.status === 'full'
      ? null
      : since
        ? `${stats.detail.status === 'none' ? 'Not tracked for this period.' : 'Incomplete for this period.'} Hours, communities and creators per period are tracked from ${formatDay(since)}, and only by devices on this app version.`
        : 'Not tracked for this period yet. It starts with the next post you view on this app version.';

  const videoTracked = range ? Boolean(since && range.to >= since) : true;
  const videoNote =
    range && since && range.from < since && stats.postsViewed > 0
      ? `tracked from ${formatDay(since)}`
      : range && !since
        ? 'not tracked for this period'
        : null;

  const labels = labelDevices(ledger, currentDeviceId);
  const devices: RecapDevice[] = buckets
    .map(([id, b]) => {
      const one = aggregateStats({ version: 1, devices: { [id]: b as DeviceStatsBucket }, updatedAt: 0 }, range, nowMs, nsfwDisplay);
      return {
        id,
        label: labels.get(id) || id,
        isCurrent: id === currentDeviceId,
        postsViewed: one.postsViewed,
        activeTimeSec: one.activeTimeSec,
        scrollPixels: one.scrollPixels,
        lastActiveAt: b.updatedAt || 0,
      };
    })
    .filter((d) => d.postsViewed > 0 || d.activeTimeSec > 0 || d.scrollPixels > 0)
    .sort((a, b) => b.activeTimeSec - a.activeTimeSec || b.postsViewed - a.postsViewed);

  const weekdays = [0, 0, 0, 0, 0, 0, 0];
  let bestDay: Recap['bestDay'] = null;
  for (const [day, posts] of byDay) {
    if (range && (day < range.from || day > range.to)) continue;
    weekdays[weekdayOf(day)] += posts;
    if (posts > 0 && (!bestDay || posts > bestDay.postsViewed || (posts === bestDay.postsViewed && day > bestDay.key))) {
      bestDay = { key: day, postsViewed: posts };
    }
  }

  const series: Recap['series'] = [];
  if (period === 'week' || period === 'month') {
    for (let day = full!.from; day <= full!.to; day = shiftDateKey(day, 1)) {
      series.push({
        key: day,
        label: period === 'week' ? fmt(day, { weekday: 'short' }) : String(at(day).getDate()),
        postsViewed: byDay.get(day) || 0,
        future: day > today,
      });
    }
  } else if (period === 'year' || (period === 'all' && trackingSince)) {
    const byMonth = new Map<string, number>();
    for (const [day, posts] of byDay) byMonth.set(day.slice(0, 7), (byMonth.get(day.slice(0, 7)) || 0) + posts);
    let month = period === 'year' ? full!.from : firstOfMonth(trackingSince!);
    const last = period === 'year' ? full!.to : today;
    while (month <= last) {
      series.push({
        key: month.slice(0, 7),
        label: fmt(month, { month: 'short' }),
        postsViewed: byMonth.get(month.slice(0, 7)) || 0,
        future: month > today,
      });
      month = firstOfMonth(month, -1);
    }
    if (period === 'all' && series.length > 24) series.splice(0, series.length - 24);
  }

  const thumbs = new Map<string, string>();
  for (const [, b] of buckets) {
    for (const r of Object.values(b.postRevisits || {})) if (r.thumbnailUrl) thumbs.set(r.fullName, r.thumbnailUrl);
  }
  let rewatched: RewatchedPost[] = getPostPlays(ledger)
    .filter((p) => p.count >= 2 && !(hide && p.over18))
    .filter((p) => {
      const day = getDateKey(p.lastAt);
      return !range || (day >= range.from && day <= range.to);
    })
    .slice(0, 10)
    .map((p) => ({ ...p, thumbnailUrl: thumbs.get(p.fullName) }));
  let rewatchNote = since
    ? `Views at least 30 minutes apart, counted from ${formatDay(since)}.${range ? ' Listed when last seen in this period. The count covers all time.' : ''}`
    : 'Rewatches are counted from the next post you view.';
  const older = range ? [] : stats.mostRevisitedPosts.filter((p) => p.count >= 2);
  if (rewatched.length === 0 && older.length > 0) {
    rewatched = older.map((p) => ({ ...p, sub: p.subreddit, watchSec: 0, lastAt: p.lastViewedAt }));
    rewatchNote = 'Counted by an earlier app version, which also counted quick repeats.';
  }

  return {
    period,
    offset,
    title: titleOf(period, offset, full),
    range,
    stats,
    previous,
    compareNote,
    hideNote: hide
      ? 'NSFW posts are left out of the post counts and the lists. Time, distance, formats and hours are not recorded separately, so they include them.'
      : null,
    canGoBack: Boolean(range && trackingSince && range.from > trackingSince),
    trackingSince,
    videoWatchSec: videoTracked ? stats.videoWatchSec : null,
    videoNote,
    detailNote,
    devices,
    weekdays,
    bestDay,
    series,
    rewatched,
    rewatchNote,
  };
}

export interface RecapSlide {
  id: 'overview' | 'rhythm' | 'format' | 'subs' | 'creators' | 'rewatched' | 'devices' | 'profile';
  kicker: string;
  headline: string;
  bigMetric: string;
  subMetric: string;
}

const HIDDEN = 'Hidden (NSFW)';
const WEEKDAYS = ['Mondays', 'Tuesdays', 'Wednesdays', 'Thursdays', 'Fridays', 'Saturdays', 'Sundays'];
export const countOf = (n: number, one: string, many = `${one}s`): string =>
  `${n.toLocaleString()} ${n === 1 ? one : many}`;

/** Chapters with something to show. A chapter without data is left out rather than filled with zeros. */
export function recapSlides(r: Recap, nsfwDisplay: StatsNsfwDisplay = 'show'): RecapSlide[] {
  const s = r.stats;
  const redact = (label: string, over18?: boolean) => (nsfwDisplay === 'blur' && over18 ? HIDDEN : label);
  const distance = formatScrollDistance(s.scrollPixels);
  const slides: RecapSlide[] = [
    {
      id: 'overview',
      kicker: r.title,
      headline: s.postsViewed > 0 || s.activeTimeSec > 0 ? 'Time & Mileage' : 'Nothing recorded',
      bigMetric: formatDurationShort(s.activeTimeSec),
      subMetric: `${countOf(s.postsViewed, 'post')} viewed · ${distance.primary} scrolled (${distance.comparison})`,
    },
  ];
  if (s.postsViewed === 0) return slides;

  if (s.peakHour !== null) {
    const top = Math.max(...r.weekdays);
    const days = r.weekdays.filter((n) => n > 0).length;
    slides.push({
      id: 'rhythm',
      kicker: 'When you browse',
      headline: days > 1 ? `Mostly on ${WEEKDAYS[r.weekdays.indexOf(top)]}` : 'Your busiest hour',
      bigMetric: formatHourLabel(s.peakHour),
      subMetric: r.bestDay
        ? `Your busiest hour. The busiest day was ${formatDay(r.bestDay.key)} with ${countOf(r.bestDay.postsViewed, 'post')}.`
        : 'Your busiest hour.',
    });
  }
  slides.push({
    id: 'format',
    kicker: 'What you look at',
    headline: MEDIA_LABELS[s.topMediaCategory],
    bigMetric: (s.byMedia[s.topMediaCategory] || 0).toLocaleString(),
    subMetric:
      nsfwDisplay === 'hide'
        ? `${countOf(s.sfwViews, 'SFW post')} viewed`
        : `${s.nsfwPercent}% NSFW · ${100 - s.nsfwPercent}% SFW`,
  });
  const sub = s.topSubs[0];
  if (sub) {
    slides.push({
      id: 'subs',
      kicker: 'Communities',
      headline: redact(`r/${sub.name}`, sub.over18),
      bigMetric: sub.postsViewed.toLocaleString(),
      subMetric: `${sub.postsViewed === 1 ? 'post' : 'posts'} viewed${sub.visits > 0 ? ` · opened ${countOf(sub.visits, 'time')}` : ''}`,
    });
  }
  const user = s.topUsers[0];
  if (user) {
    slides.push({
      id: 'creators',
      kicker: 'Creators',
      headline: redact(`u/${user.username}`, user.over18),
      bigMetric: user.postsViewed.toLocaleString(),
      subMetric: `${user.postsViewed === 1 ? 'post' : 'posts'} viewed${user.visits > 0 ? ` · profile opened ${countOf(user.visits, 'time')}` : ''}`,
    });
  }
  const again = r.rewatched[0];
  if (again) {
    slides.push({
      id: 'rewatched',
      kicker: 'Worth another look',
      headline: redact(again.title, again.over18),
      bigMetric: `${again.count}×`,
      subMetric: `viewed in all${r.range ? ', and last seen in this period' : ''}${again.watchSec > 0 ? ` · ${formatDurationShort(again.watchSec)} watched` : ''}`,
    });
  }
  if (r.devices.length > 1) {
    const total = r.devices.reduce((n, d) => n + d.activeTimeSec, 0);
    const first = r.devices[0];
    if (total > 0) {
      slides.push({
        id: 'devices',
        kicker: 'Your devices',
        headline: first.label,
        bigMetric: `${Math.round((first.activeTimeSec / total) * 100)}%`,
        subMetric: 'of your time was spent on this device',
      });
    }
  }
  slides.push({
    id: 'profile',
    kicker: 'Browsing profile',
    headline: s.archetype.title,
    bigMetric: countOf(s.longestStreakDays, 'day'),
    subMetric: `Longest streak so far. Current streak: ${countOf(s.currentStreakDays, 'day')}. ${s.archetype.subtitle}`,
  });
  return slides;
}
