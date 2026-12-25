import test from 'node:test';
import assert from 'node:assert/strict';
import {
  aggregateStatsForRange,
  createEmptyDeviceBucket,
  createEmptyStatsLedger,
  formatDurationShort,
  formatScrollDistance,
  mergeActivityStats,
  recordPostViewInBucket,
} from './activityStats';
import type { RedditPost } from './types';

function makePost(overrides: Partial<RedditPost> = {}): RedditPost {
  return {
    id: overrides.id || 'p1',
    fullName: overrides.fullName || `t3_${overrides.id || 'p1'}`,
    subreddit: overrides.subreddit || 'comics',
    subredditPrefixed: `r/${overrides.subreddit || 'comics'}`,
    title: overrides.title || 'Funny Sunday Comic [OC]',
    author: overrides.author || 'artist_one',
    score: 500,
    upvoteRatio: 0.95,
    numComments: 40,
    createdUtc: 1_700_000_000,
    permalink: '/r/comics/comments/p1/funny/',
    url: 'https://i.redd.it/comic.png',
    domain: 'i.redd.it',
    over18: overrides.over18 ?? false,
    spoiler: false,
    stickied: false,
    isComic: false,
    selftext: '',
    likes: 0,
    saved: false,
    hidden: false,
    mediaKind: overrides.mediaKind || 'image',
    imageUrl: 'https://i.redd.it/comic.png',
    ...overrides,
  };
}

test('mergeActivityStats merges desktop and mobile buckets without overwriting either device', () => {
  const now = Date.now();
  const desktop = createEmptyStatsLedger();
  let dBucket = createEmptyDeviceBucket('desktop-1');
  const comicPost = makePost({ id: 'c1', subreddit: 'comics' });
  dBucket = recordPostViewInBucket(dBucket, comicPost, now);
  dBucket = recordPostViewInBucket(dBucket, comicPost, now + 31 * 60_000);
  dBucket.activeTimeSec = 600;
  dBucket.scrollPixelsTotal = 50_000;
  const dk = Object.keys(dBucket.daily).sort()[0];
  dBucket.daily[dk].activeTimeSec = 600;
  dBucket.daily[dk].scrollPixels = 50_000;
  desktop.devices['desktop-1'] = dBucket;

  const mobile = createEmptyStatsLedger();
  let mBucket = createEmptyDeviceBucket('mobile-1');
  const nsfwVid = makePost({
    id: 'v1',
    subreddit: 'afterhours_clips',
    title: 'Late night loop',
    mediaKind: 'video',
    over18: true,
    author: 'creator_two',
  });
  mBucket = recordPostViewInBucket(mBucket, nsfwVid, now);
  mBucket.activeTimeSec = 900;
  mBucket.scrollPixelsTotal = 400_000;
  const mdk = Object.keys(mBucket.daily)[0];
  mBucket.daily[mdk].activeTimeSec = 900;
  mBucket.daily[mdk].scrollPixels = 400_000;
  mobile.devices['mobile-1'] = mBucket;

  const merged = mergeActivityStats(desktop, mobile);
  assert.equal(Object.keys(merged.devices).length, 2);

  const summary = aggregateStatsForRange(merged, 'all', now);
  assert.equal(summary.postsViewed, 3);
  assert.equal(summary.activeTimeSec, 1500);
  assert.equal(summary.scrollPixels, 450_000);
  assert.equal(summary.byMedia.comics, 2);
  assert.equal(summary.byMedia.video, 1);
  assert.equal(summary.nsfwViews, 1);
  assert.equal(summary.sfwViews, 2);
  assert.equal(summary.mostRevisitedPosts[0].id, 'c1');
  assert.equal(summary.mostRevisitedPosts[0].count, 2);
});

test('formatScrollDistance and formatDurationShort produce readable metrics and comparisons', () => {
  assert.equal(formatDurationShort(45), '45s');
  assert.equal(formatDurationShort(135), '2m');
  assert.equal(formatDurationShort(3900), '1h 5m');

  const field = formatScrollDistance(400_000); // ~105.8m -> >1 football field
  assert.ok(field.comparison.includes('football fields'));
  const tower = formatScrollDistance(2_000_000); // ~529m -> Eiffel Tower comparison
  assert.ok(tower.comparison.includes('Eiffel Tower'));
});

test('vertical videos are classified as video rather than comics even if isComic aspect flag was set', () => {
  const now = Date.now();
  const ledger = createEmptyStatsLedger();
  let b = createEmptyDeviceBucket('dev-1');
  const tallVideo = makePost({
    id: 'v1',
    subreddit: 'videos',
    title: 'Vertical Clip',
    mediaKind: 'video',
    isComic: true,
  });
  b = recordPostViewInBucket(b, tallVideo, now);
  ledger.devices['dev-1'] = b;
  const summary = aggregateStatsForRange(ledger, 'all', now);
  assert.equal(summary.byMedia.video, 1);
  assert.equal(summary.byMedia.comics, 0);
});

test('one viewing counts once however often the post reports itself, a later one counts again', () => {
  const now = Date.now();
  let b = createEmptyDeviceBucket('dev-1');
  const nsfwComic = makePost({
    id: 'nc1',
    subreddit: 'nsfwcomics',
    title: 'Late Night Strip',
    author: 'comic_artist',
    over18: true,
    isComic: true,
    mediaKind: 'image',
  });

  // The card, its video starting and the comments being opened all report the same viewing
  b = recordPostViewInBucket(b, nsfwComic, now);
  b = recordPostViewInBucket(b, nsfwComic, now + 10_000);
  b = recordPostViewInBucket(b, nsfwComic, now + 15_000);
  assert.equal(b.postsViewedTotal, 1);
  // Coming back after more than half an hour is a second view
  b = recordPostViewInBucket(b, nsfwComic, now + 15_000 + 30 * 60_000);

  const ledger = createEmptyStatsLedger();
  ledger.devices['dev-1'] = b;

  const shown = aggregateStatsForRange(ledger, 'all', now + 15_000, 'show');
  assert.equal(shown.postsViewed, 2);
  assert.equal(shown.nsfwViews, 2);
  assert.equal(shown.byMedia.comics, 2);
  assert.equal(shown.topSubs[0].name, 'nsfwcomics');
  assert.equal(shown.topUsers[0].username, 'comic_artist');
  assert.equal(shown.mostRevisitedPosts[0].count, 2);

  // Hide mode removes NSFW counts, NSFW subs, NSFW-only creators, and NSFW revisited posts completely
  const hidden = aggregateStatsForRange(ledger, 'all', now + 15_000, 'hide');
  assert.equal(hidden.postsViewed, 0);
  assert.equal(hidden.topSubs.length, 0);
  assert.equal(hidden.topUsers.length, 0);
  assert.equal(hidden.mostRevisitedPosts.length, 0);
});
