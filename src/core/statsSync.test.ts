import { after, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  MAX_POST_PLAYS,
  aggregateStats,
  aggregateStatsForRange,
  createEmptyDeviceBucket,
  createEmptyStatsLedger,
  getDateKey,
  getPostPlays,
  ledgerHasNews,
  mergeActivityStats,
  recordActiveTimeInBucket,
  recordPostViewInBucket,
  recordScrollInBucket,
  recordVideoWatchInBucket,
  shiftDateKey,
  type ActivityStatsLedger,
  type DeviceStatsBucket,
} from './activityStats';
import { claimWatch, elapsedSeconds, isPresent, isVideoAdvancing } from './activityClock';
import { mergeCloudStats, sanitizeCloudStats } from './cloudSyncSanitizer';
import { decodeCloudStats } from './statsWire';
import { canonicalJson } from './prefsSync';
import { buildRecap, recapSlides } from './recap';
import { FakeDoc, assertAccepted } from './testing/cloudFake';
import { oldMergeBucket } from './testing/oldClient';
import type { RedditPost } from './types';

process.env.TZ = 'America/New_York';
after(() => setTimeout(() => process.exit(process.exitCode ?? 0), 50).unref());

const MIN = 60_000;
const DAY = 86_400_000;
/** Wednesday, 14 October 2026, noon in New York. */
const NOON = new Date(2026, 9, 14, 12).getTime();

function post(id: string, over: Partial<RedditPost> = {}): RedditPost {
  return {
    id,
    fullName: `t3_${id}`,
    title: `Title ${id}`,
    subreddit: 'pics',
    author: 'ann',
    permalink: `/r/pics/${id}`,
    mediaKind: 'image',
    over18: false,
    ...over,
  } as RedditPost;
}

const bucketOf = (id: string): DeviceStatsBucket => ({ ...createEmptyDeviceBucket(id), updatedAt: 0 });
const ledgerOf = (...bs: DeviceStatsBucket[]): ActivityStatsLedger => ({
  version: 1,
  devices: Object.fromEntries(bs.map((b) => [b.deviceId, b])),
  updatedAt: Math.max(0, ...bs.map((b) => b.updatedAt)),
});

class Device {
  ledger = createEmptyStatsLedger();
  constructor(readonly id: string) {}
  record(fn: (b: DeviceStatsBucket) => DeviceStatsBucket) {
    const b = this.ledger.devices[this.id] || bucketOf(this.id);
    this.ledger = { ...this.ledger, devices: { ...this.ledger.devices, [this.id]: fn(b) } };
  }
  sync(cloud: FakeDoc): boolean {
    const stored = cloud.read();
    const { fields, changed } = mergeCloudStats(stored, this.ledger, 'u');
    if (changed) cloud.write(fields);
    if (stored) this.ledger = mergeActivityStats(this.ledger, decodeCloudStats(stored));
    return changed;
  }
  reset(now: number) {
    this.ledger = { version: 1, devices: { [this.id]: { ...bucketOf(this.id), epoch: now, updatedAt: now } }, updatedAt: now, resetAt: now };
  }
}

describe('counting', () => {
  it('a day has 23 or 25 hours twice a year, a streak does not care', () => {
    let b = bucketOf('d');
    const end = new Date(2026, 10, 3, 23, 30).getTime(); // the clocks went back on 1 November
    const days = Array.from({ length: 5 }, (_, i) => new Date(2026, 9, 30 + i, 23, 30).getTime());
    assert.equal(days[4], end);
    days.forEach((t, i) => (b = recordPostViewInBucket(b, post(`p${i}`), t)));
    const s = aggregateStatsForRange(ledgerOf(b), 'all', end);
    assert.equal(s.currentStreakDays, 5);
    assert.equal(s.longestStreakDays, 5);
    assert.equal(shiftDateKey('2026-11-02', -1), '2026-11-01');
    assert.equal(shiftDateKey('2026-03-08', 1), '2026-03-09');
    assert.equal(aggregateStatsForRange(ledgerOf(b), 'all', end + DAY).currentStreakDays, 5);
    assert.equal(aggregateStatsForRange(ledgerOf(b), 'all', end + 2 * DAY).currentStreakDays, 0);
    assert.equal(aggregateStatsForRange(ledgerOf(b), 'all', end + 2 * DAY).longestStreakDays, 5);
  });

  it('days follow the local clock, not UTC', () => {
    assert.equal(getDateKey(new Date(2026, 9, 14, 23, 59).getTime()), '2026-10-14');
  });

  it('today shows what was watched today, not the lifetime figures', () => {
    let b = bucketOf('d');
    b = recordVideoWatchInBucket(b, 7000, post('a'), NOON - 3 * DAY);
    b = recordPostViewInBucket(b, post('a', { subreddit: 'old', author: 'bob' }), NOON - 3 * DAY);
    b = recordVideoWatchInBucket(b, 30, post('b'), NOON);
    b = recordPostViewInBucket(b, post('b'), NOON);
    const s = aggregateStatsForRange(ledgerOf(b), 'today', NOON);
    assert.equal(s.videoWatchSec, 30);
    assert.deepEqual(s.topSubs.map((x) => x.name), ['pics']);
    assert.deepEqual(s.topUsers.map((x) => x.username), ['ann']);
    assert.equal(s.hourlyBuckets.reduce((x, y) => x + y, 0), 1);
    assert.equal(s.activeDaysCount, 1);
  });

  it('does not invent a peak hour', () => {
    assert.equal(aggregateStatsForRange(createEmptyStatsLedger(), 'all', NOON).peakHour, null);
  });

  it('counts a rewatch only half an hour after the last one, and sums over devices', () => {
    let a = bucketOf('desktop-a');
    let b = bucketOf('mobile-b');
    a = recordPostViewInBucket(a, post('x'), NOON);
    a = recordPostViewInBucket(a, post('x'), NOON + 29 * MIN);
    a = recordVideoWatchInBucket(a, 12, post('x'), NOON + 29 * MIN);
    a = recordPostViewInBucket(a, post('x'), NOON + 60 * MIN);
    b = recordPostViewInBucket(b, post('x', { over18: true }), NOON + 300 * MIN);
    b = recordPostViewInBucket(b, post('y'), NOON);
    const plays = getPostPlays(ledgerOf(a, b));
    assert.deepEqual(plays[0], {
      fullName: 't3_x',
      count: 3,
      watchSec: 12,
      lastAt: NOON + 300 * MIN,
      sub: 'pics',
      author: 'ann',
      title: 'Title x',
      over18: true,
    });
    assert.equal(plays[1].fullName, 't3_y');
  });

  it('stays bounded and keeps the most rewatched posts', () => {
    let b = bucketOf('d');
    let t = NOON - 600 * DAY;
    for (let i = 0; i < 3; i += 1) b = recordPostViewInBucket(b, post('fav'), (t += 40 * MIN));
    for (let i = 0; i < 2500; i += 1) {
      t += 5 * 60 * MIN;
      b = recordPostViewInBucket(b, post(`n${i}`, { subreddit: `s${i}`, author: `u${i}` }), t);
    }
    assert.ok(Object.keys(b.postPlays!).length <= MAX_POST_PLAYS);
    assert.equal(b.postPlays!.t3_fav.count, 3);
    assert.ok('t3_n2499' in b.postPlays!);
    assert.ok(Object.keys(b.days!).length <= 71);
    assert.ok(JSON.stringify(b).length < 700_000, `${JSON.stringify(b).length}`);
    assert.equal(b.postsViewedTotal, 2503);
  });
});

describe('time that counts', () => {
  const base = { visible: true, playing: false, now: NOON, lastInputAt: NOON - 30_000 };
  it('stops when hidden or idle, later when a video plays', () => {
    assert.equal(isPresent(base), true);
    assert.equal(isPresent({ ...base, visible: false }), false);
    assert.equal(isPresent({ ...base, lastInputAt: NOON - 2 * MIN }), false);
    assert.equal(isPresent({ ...base, lastInputAt: NOON - 2 * MIN, playing: true }), true);
    assert.equal(isPresent({ ...base, lastInputAt: NOON - 16 * MIN, playing: true }), false);
  });
  it('does not count a night of sleep as one tick', () => {
    assert.equal(elapsedSeconds(NOON, NOON + 5000, 5000), 5);
    assert.equal(elapsedSeconds(NOON, NOON + 8 * 60 * MIN, 5000), 10);
    assert.equal(elapsedSeconds(NOON, NOON - 1000, 5000), 0);
  });
  it('counts a video only while it moves, and two at once only once', () => {
    const on = { paused: false, ended: false, seeking: false, readyState: 4 };
    assert.equal(isVideoAdvancing(on), true);
    for (const off of [{ paused: true }, { ended: true }, { seeking: true }, { readyState: 2 }]) {
      assert.equal(isVideoAdvancing({ ...on, ...off }), false);
    }
    assert.equal(claimWatch('a', NOON), true);
    assert.equal(claimWatch('b', NOON + 500), false);
    assert.equal(claimWatch('a', NOON + 1000), true);
    assert.equal(claimWatch('b', NOON + 3000), true);
  });
});

describe('stats between devices', () => {
  it('phone and desktop show the same totals, an old version in between takes nothing away', () => {
    const cloud = new FakeDoc('stats');
    const desk = new Device('desktop-a');
    const phone = new Device('mobile-b');
    let old: Record<string, any> = {}; // eslint-disable-line @typescript-eslint/no-explicit-any
    let views = 0;
    let seconds = 0;
    let t = NOON - 20 * DAY;
    for (let i = 0; i < 400; i += 1) {
      t += (i % 37) * MIN;
      const d = i % 3 ? desk : phone;
      d.record((b) => recordPostViewInBucket(b, post(`p${i}`, { subreddit: `s${i % 9}`, author: i % 50 ? 'ann' : '__neo__', over18: i % 4 === 0 }), t));
      views += 1;
      d.record((b) => recordActiveTimeInBucket(b, 5, t));
      seconds += 5;
      d.record((b) => recordScrollInBucket(b, 900, t));
      if (i % 11 === 0) desk.sync(cloud);
      if (i % 17 === 0) phone.sync(cloud);
      if (i % 40 === 0 && cloud.data) {
        // The old version merges what it reads and writes the result, dropping what it does not know.
        const remote = cloud.read()!.devices as Record<string, never>;
        for (const [id, b] of Object.entries(remote)) old[id] = old[id] ? oldMergeBucket(old[id], b) : oldMergeBucket(b, b);
        old['mobile-old'] = { ...bucketOf('mobile-old'), postsViewedTotal: i, updatedAt: t };
        cloud.write({ ownerId: 'u', version: 1, devices: old, clientUpdatedAt: t });
      }
    }
    for (const d of [desk, phone, desk, phone]) d.sync(cloud);
    for (const id of Object.keys(desk.ledger.devices)) {
      const [x, y] = [desk, phone].map((d) => d.ledger.devices[id] as unknown as Record<string, unknown>);
      for (const k of new Set([...Object.keys(x), ...Object.keys(y)])) {
        if (k === 'postRevisits') continue; // the cloud keeps the top 120 of it
        assert.equal(canonicalJson(x[k]), canonicalJson(y[k]), `${id}: ${k}`);
      }
    }
    const oldViews = desk.ledger.devices['mobile-old'].postsViewedTotal;
    const s = aggregateStats(phone.ledger, null, t);
    assert.equal(s.postsViewed, views + oldViews);
    assert.equal(s.activeTimeSec, seconds);
    assert.ok(phone.ledger.devices['desktop-a'].userVisits.__neo__.postsViewed > 0);
    assert.equal(getPostPlays(desk.ledger).length, 400);
    const before = cloud.writes;
    for (const d of [desk, phone, desk, phone]) assert.equal(d.sync(cloud), false);
    assert.equal(cloud.writes, before);
    assert.equal(ledgerHasNews(desk.ledger, phone.ledger), false);
  });

  it('cleared stats stay cleared on every device', () => {
    const cloud = new FakeDoc('stats');
    const desk = new Device('desktop-a');
    const phone = new Device('mobile-b');
    for (const d of [desk, phone]) d.record((b) => recordPostViewInBucket(b, post('a'), NOON));
    desk.sync(cloud);
    phone.sync(cloud);
    desk.sync(cloud);
    desk.reset(NOON + 1000);
    desk.sync(cloud);
    phone.sync(cloud);
    phone.record((b) => recordPostViewInBucket(b, post('new'), NOON + 90 * MIN));
    phone.sync(cloud);
    desk.sync(cloud);
    for (const d of [desk, phone]) assert.equal(aggregateStats(d.ledger, null, NOON + 90 * MIN).postsViewed, 1, d.id);
  });

  it('merging does not depend on order or repetition', () => {
    const a = new Device('desktop-a');
    for (let i = 0; i < 30; i += 1) a.record((b) => recordPostViewInBucket(b, post(`p${i}`), NOON + i * 7 * MIN));
    const early = a.ledger;
    for (let i = 0; i < 30; i += 1) a.record((b) => recordPostViewInBucket(b, post(`p${i}`), NOON + DAY + i * 7 * MIN));
    const x = mergeActivityStats(early, a.ledger);
    const y = mergeActivityStats(a.ledger, early);
    assert.equal(canonicalJson(x), canonicalJson(y));
    assert.equal(canonicalJson(mergeActivityStats(x, x)), canonicalJson(x));
  });

  it('five devices with years of history fit into one document', () => {
    const big = ledgerOf(
      ...Array.from({ length: 5 }, (_, d) => {
        const b = bucketOf(`mobile-${d}`);
        b.updatedAt = NOON - d;
        b.detailFrom = '2024-01-01';
        const names = (n: number, p: string) => Array.from({ length: n }, (_, i) => `${p}_a_rather_long_name_${i}`);
        const today = getDateKey(NOON);
        b.days = {};
        b.months = {};
        b.postPlays = {};
        for (let i = 0; i < 800; i += 1) {
          const day = shiftDateKey(today, -i);
          b.daily[day] = { postsViewed: 100, activeTimeSec: 5000, scrollPixels: 90_000, nsfwViews: 1, sfwViews: 99, byMedia: { video: 1, image: 2, gallery: 3, comics: 4, embed: 5, text: 6 }, videoWatchSec: 7 };
          if (i < 70) b.days[day] = { h: Array(24).fill(4), s: Object.fromEntries(names(40, 's').map((k) => [k, 3])), u: Object.fromEntries(names(40, 'u').map((k) => [k, 2])) };
        }
        for (const k of names(400, 's')) b.subVisits[k] = { visits: 1, postsViewed: 9, over18: false };
        for (const k of names(400, 'u')) b.userVisits[k] = { visits: 1, postsViewed: 9, nsfw: 1, sfw: 8 };
        for (const k of names(180, 'p')) b.postRevisits[k] = { fullName: k, id: k, title: 'T'.repeat(120), subreddit: 's', author: 'a', permalink: '/x', over18: false, count: 2, lastViewedAt: NOON };
        for (const k of names(400, 'p')) b.postPlays[k] = { count: 3, watchSec: 9, lastAt: NOON, sub: 's', author: 'a', title: 'T'.repeat(120) };
        return b;
      }),
    );
    const fields = sanitizeCloudStats(big, 'u') as unknown as Record<string, unknown>;
    assertAccepted('stats', fields);
    const back = decodeCloudStats(JSON.parse(JSON.stringify(fields)));
    assert.equal(Object.keys(back.devices).length, 5);
    assert.equal(Object.keys(back.devices['mobile-0'].daily).length >= 400, true, 'the device in use keeps the most');
    // Another device that only knows the trimmed copy does not start rewriting it.
    assert.equal(mergeCloudStats(fields, back, 'u').changed, false);
    assert.equal(mergeCloudStats(fields, big, 'u').changed, false);
  });

  it('syncs missing device buckets and richer history even when updatedAt is equal or behind', () => {
    const cloud = new FakeDoc('stats');
    const web = new Device('desktop-web');
    const laptop = new Device('desktop-laptop');

    web.record((b) => recordPostViewInBucket(b, post('w1'), NOON));
    web.sync(cloud);

    for (let d = 1; d <= 3; d += 1) {
      laptop.record((b) => recordPostViewInBucket(b, post(`l${d}`), NOON - d * DAY));
      laptop.record((b) => recordActiveTimeInBucket(b, 120, NOON - d * DAY));
    }
    assert.equal(laptop.sync(cloud), true);

    web.sync(cloud);
    const webStats = aggregateStats(web.ledger, null, NOON);
    const laptopStats = aggregateStats(laptop.ledger, null, NOON);
    assert.equal(webStats.postsViewed, 4);
    assert.equal(laptopStats.postsViewed, 4);
    assert.equal(webStats.activeTimeSec, 360);

    const skewed = structuredClone(laptop.ledger);
    skewed.devices['desktop-laptop'].postsViewedTotal += 5;
    skewed.devices['desktop-laptop'].updatedAt = NOON - 10 * DAY;
    assert.equal(ledgerHasNews(laptop.ledger, skewed), true);
    assert.equal(mergeCloudStats(cloud.read(), skewed, 'u').changed, true);
  });
});

describe('recap', () => {
  function history() {
    let a = bucketOf('desktop-a');
    let b = bucketOf('mobile-b');
    // Ten weeks, one to three posts a day, more on Saturdays, up to now.
    for (let d = 69; d >= 0; d -= 1) {
      const t = NOON - d * DAY;
      const n = new Date(t).getDay() === 6 ? 6 : 2;
      for (let i = 0; i < n; i += 1) {
        a = recordPostViewInBucket(a, post(`a${d}_${i}`, { over18: i === 0, subreddit: i === 0 ? 'spicy' : 'pics', author: i === 0 ? 'ruby' : 'ann' }), t + i * MIN);
      }
      a = recordActiveTimeInBucket(a, 600, t);
      b = recordPostViewInBucket(b, post(`b${d}`, { subreddit: 'analog' }), t + 5 * 60 * MIN);
      b = recordActiveTimeInBucket(b, 300, t);
    }
    for (let i = 0; i < 4; i += 1) a = recordPostViewInBucket(a, post('fav', { over18: true, title: 'Spicy Title', subreddit: 'spicy' }), NOON + 60 * MIN + i * 31 * MIN);
    return ledgerOf(a, b);
  }
  const now = NOON + 8 * 60 * MIN;

  it('compares the running week with the same days of the week before', () => {
    const r = buildRecap(history(), { period: 'week', nowMs: now, currentDeviceId: 'mobile-b' });
    assert.deepEqual(r.range, { from: '2026-10-12', to: '2026-10-14' });
    assert.equal(r.stats.postsViewed, 3 * 3 + 4);
    assert.equal(r.previous!.postsViewed, 3 * 3);
    assert.match(r.previous!.label, /same 3 days of the week before/);
    assert.equal(r.compareNote, null);
    assert.equal(r.series.length, 7);
    assert.equal(r.series[6].future, true);
    assert.deepEqual(r.devices.map((d) => [d.label, d.isCurrent, d.activeTimeSec]), [['Computer', false, 1800], ['Phone', true, 900]]);
    const last = buildRecap(history(), { period: 'week', offset: 1, nowMs: now });
    assert.deepEqual(last.range, { from: '2026-10-05', to: '2026-10-11' });
    assert.equal(last.weekdays[5], 7);
    assert.equal(last.stats.topSubs.length, 3);
    assert.equal(last.previous!.label, 'the week before');
  });

  it('gives months and years their own bounds', () => {
    const m = buildRecap(history(), { period: 'month', nowMs: now });
    assert.deepEqual(m.range, { from: '2026-10-01', to: '2026-10-14' });
    assert.equal(m.series.length, 31);
    const y = buildRecap(history(), { period: 'year', nowMs: now });
    assert.equal(y.title, '2026');
    assert.equal(y.series.length, 12);
    assert.equal(y.previous, null);
    assert.match(y.compareNote!, /tracking began on/);
    assert.equal(y.stats.peakHour, 12);
    const sept = buildRecap(history(), { period: 'month', offset: 1, nowMs: now });
    assert.deepEqual(sept.range, { from: '2026-09-01', to: '2026-09-30' });
    assert.equal(sept.stats.detail.status, 'full');
    // A month whose predecessor is only partly tracked is not compared.
    assert.equal(sept.previous, null);
  });

  it('says what was not tracked instead of showing lifetime numbers', () => {
    const b = bucketOf('desktop-a');
    b.postsViewedTotal = 500;
    b.videoWatchSec = 9000;
    b.hourlyBuckets[21] = 500;
    b.subVisits.pics = { visits: 5, postsViewed: 500 };
    b.daily['2026-10-13'] = { postsViewed: 500, activeTimeSec: 60, scrollPixels: 1, nsfwViews: 0, sfwViews: 500, byMedia: { video: 0, image: 500, gallery: 0, comics: 0, embed: 0, text: 0 } };
    const r = buildRecap(ledgerOf(b), { period: 'week', nowMs: NOON });
    assert.equal(r.stats.postsViewed, 500);
    assert.equal(r.stats.peakHour, null);
    assert.equal(r.videoWatchSec, null);
    assert.equal(r.stats.topSubs.length, 0);
    assert.match(r.detailNote!, /Not tracked/);
    assert.ok(!recapSlides(r).some((s) => s.id === 'subs' || s.id === 'rhythm'));
    const all = buildRecap(ledgerOf(b), { period: 'all', nowMs: NOON });
    assert.equal(all.videoWatchSec, 9000);
    assert.equal(all.stats.peakHour, 21);
    const later = buildRecap(ledgerOf(recordPostViewInBucket(b, post('z'), NOON)), { period: 'week', nowMs: NOON });
    assert.match(later.detailNote!, /Incomplete.*tracked from/);
  });

  it('blurs and hides NSFW names, titles and creators', () => {
    const open = recapSlides(buildRecap(history(), { period: 'week', nowMs: now }), 'show');
    assert.equal(open.find((s) => s.id === 'rewatched')!.headline, 'Spicy Title');
    const blurred = JSON.stringify(recapSlides(buildRecap(history(), { period: 'week', nowMs: now, nsfwDisplay: 'blur' }), 'blur'));
    assert.doesNotMatch(blurred, /spicy|ruby/i);
    const hiddenRecap = buildRecap(history(), { period: 'week', nowMs: now, nsfwDisplay: 'hide' });
    assert.doesNotMatch(JSON.stringify([hiddenRecap.stats.topSubs, hiddenRecap.stats.topUsers, hiddenRecap.stats.mostRevisitedPosts, hiddenRecap.rewatched, recapSlides(hiddenRecap, 'hide')]), /spicy|ruby/i);
    assert.equal(hiddenRecap.stats.postsViewed, 3 * 2);
    assert.equal(hiddenRecap.series.reduce((n, s) => n + s.postsViewed, 0), 3 * 2);
    assert.ok(hiddenRecap.hideNote);
  });

  it('is empty without data', () => {
    for (const period of ['today', 'week', 'month', 'year', 'all'] as const) {
      const r = buildRecap(createEmptyStatsLedger(), { period, nowMs: NOON });
      assert.equal(r.canGoBack, false);
      assert.equal(recapSlides(r).length, 1);
    }
  });
});
