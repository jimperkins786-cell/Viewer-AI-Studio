import test from 'node:test';
import assert from 'node:assert/strict';
import {
  applyHygieneFilters,
  applyReverseAndAnchorOrder,
  computeVisibleCountForAnchor,
  extractRelatedSubreddits,
  filterSourceComments,
  findIndexByProgress,
  findIndexByTimestamp,
  findWindowAnchorIndexInReversed,
  formatShortDateAge,
  getPostMediaFingerprint,
  hashPinCode,
  isSourceComment,
  isWiderTimeWindow,
} from './qolLogic';
import type { CommentNode, RedditPost } from './types';

function makePost(overrides: Partial<RedditPost> = {}): RedditPost {
  return {
    id: overrides.id || 'p1',
    fullName: overrides.fullName || `t3_${overrides.id || 'p1'}`,
    subreddit: overrides.subreddit || 'photography',
    subredditPrefixed: `r/${overrides.subreddit || 'photography'}`,
    title: overrides.title || 'Sample Post Title',
    author: overrides.author || 'creator1',
    score: overrides.score ?? 100,
    upvoteRatio: 0.95,
    numComments: overrides.numComments ?? 10,
    createdUtc: overrides.createdUtc ?? 1_700_000_000,
    permalink: overrides.permalink || '/r/photography/comments/p1/sample/',
    url: overrides.url || 'https://i.redd.it/sample.jpg',
    domain: overrides.domain || 'i.redd.it',
    over18: overrides.over18 ?? false,
    spoiler: false,
    stickied: false,
    isComic: false,
    selftext: overrides.selftext || '',
    likes: 0,
    saved: false,
    hidden: false,
    mediaKind: overrides.mediaKind || 'image',
    imageUrl: overrides.imageUrl || 'https://i.redd.it/sample.jpg',
    ...overrides,
  };
}

function makeComment(overrides: Partial<CommentNode> = {}): CommentNode {
  return {
    id: overrides.id || 'c1',
    fullName: overrides.fullName || `t1_${overrides.id || 'c1'}`,
    author: overrides.author || 'commenter',
    body: overrides.body || 'hello world',
    score: overrides.score ?? 10,
    likes: 0,
    createdUtc: 1_700_000_000,
    depth: overrides.depth ?? 0,
    isSubmitter: overrides.isSubmitter ?? false,
    inlineMedia: [],
    replies: overrides.replies || [],
  };
}

test('isWiderTimeWindow compares Reddit Top windows accurately', () => {
  assert.equal(isWiderTimeWindow('day', 'month'), true);
  assert.equal(isWiderTimeWindow('hour', 'all'), true);
  assert.equal(isWiderTimeWindow('month', 'day'), false);
  assert.equal(isWiderTimeWindow('week', 'week'), false);
});

test('applyReverseAndAnchorOrder stays strictly monotonic and findWindowAnchorIndexInReversed locates anchor cleanly', () => {
  const monthTop = [
    makePost({ id: 'm1', fullName: 't3_m1', score: 9000 }),
    makePost({ id: 'm2', fullName: 't3_m2', score: 6500 }),
    makePost({ id: 'today_top', fullName: 't3_today_top', score: 4200 }),
    makePost({ id: 'm4', fullName: 't3_m4', score: 2100 }),
  ];

  // Reverse flips entire list strictly ascending (lowest -> highest) with zero mid-list inversions
  const simpleRev = applyReverseAndAnchorOrder(monthTop, { reverseOrder: true });
  assert.deepEqual(
    simpleRev.map((p) => p.id),
    ['m4', 'today_top', 'm2', 'm1'],
  );

  // Even when anchorClimbActive is true, order remains strictly monotonic ascending!
  const anchor = {
    postId: 'today_top',
    fullName: 't3_today_top',
    score: 4200,
    createdUtc: 1_700_000_000,
    fromWindow: 'day' as const,
    toWindow: 'month' as const,
  };
  const climbed = applyReverseAndAnchorOrder(monthTop, {
    reverseOrder: true,
    anchorClimbActive: true,
    windowAnchor: anchor,
  });
  assert.deepEqual(
    climbed.map((p) => p.id),
    ['m4', 'today_top', 'm2', 'm1'],
  );
  // Anchor finder pinpoints today_top at index 1 so viewport opens there (m2 -> m1 below, m4 above)
  assert.equal(findWindowAnchorIndexInReversed(climbed, anchor), 1);

  // Score fallback when exact post isn't in wider window
  assert.equal(
    findWindowAnchorIndexInReversed(climbed, {
      ...anchor,
      postId: 'missing',
      fullName: 't3_missing',
      score: 5000,
    }),
    2,
  );

  // Expanding visibleCount keeps an anchored post rendered (both forward and fromEnd reverse slicing)
  const reversedIds = Array.from({ length: 80 }, (_, i) => `p${79 - i}`);
  assert.equal(computeVisibleCountForAnchor(reversedIds, 'p2', 20, 8, false), 80);
  assert.equal(computeVisibleCountForAnchor(reversedIds, 'p2', 20, 8, true), 20);
  assert.equal(computeVisibleCountForAnchor(reversedIds, 'p65', 20, 8, true), 74);
});

test('findIndexByTimestamp and findIndexByProgress target exact long-distance positions', () => {
  const now = 1_700_000_000;
  const posts = [
    { fullName: 't3_0', createdUtc: now - 86400 * 1 },
    { fullName: 't3_1', createdUtc: now - 86400 * 14 },
    { fullName: 't3_2', createdUtc: now - 86400 * 45 },
    { fullName: 't3_3', createdUtc: now - 86400 * 120 },
  ];
  assert.equal(findIndexByTimestamp(posts, now - 86400 * 15, undefined, 'created'), 1);
  assert.equal(findIndexByTimestamp(posts, now - 86400 * 110, undefined, 'created'), 3);

  // Saved-time mode uses savedAtByPost when provided
  const savedAt = {
    t3_0: (now - 86400 * 100) * 1000,
    t3_1: (now - 86400 * 2) * 1000,
  };
  assert.equal(findIndexByTimestamp(posts, now - 86400 * 95, savedAt, 'saved'), 0);

  assert.equal(findIndexByProgress(100, 0), 0);
  assert.equal(findIndexByProgress(100, 0.5), 50);
  assert.equal(findIndexByProgress(100, 1), 99);
  assert.equal(formatShortDateAge(now - 86400 * 21, now), '3w ago');
});

test('source/sauce comment detector ignores requests and ranks URL credits highest', () => {
  const askSauce = makeComment({ id: 'c1', body: 'sauce?', score: 500 });
  const askAnyone = makeComment({ id: 'c2', body: 'Anyone know the source?', score: 300 });
  const opCredit = makeComment({
    id: 'c3',
    body: 'Artist is @studio_nord, full gallery here',
    isSubmitter: true,
    score: 40,
  });
  const nestedLink = makeComment({
    id: 'c4',
    body: 'Here is the original link: https://example.com/artist/work',
    score: 25,
    depth: 1,
  });
  const rootWithReply = makeComment({
    id: 'c5',
    body: 'Nice lighting on this shot!',
    replies: [nestedLink],
  });

  assert.equal(isSourceComment(askSauce), false);
  assert.equal(isSourceComment(askAnyone), false);
  assert.equal(isSourceComment(opCredit), true);
  assert.equal(isSourceComment(nestedLink), true);

  const filtered = filterSourceComments([askSauce, askAnyone, opCredit, rootWithReply]);
  assert.equal(filtered.length, 2);
  assert.equal(filtered[0].id, 'c4'); // URL ranked first
  assert.equal(filtered[1].id, 'c3'); // OP credit ranked second
});

test('applyHygieneFilters removes muted users, viewed duplicates, and crosspost spam floods', () => {
  const p1 = makePost({
    id: 'a',
    author: 'MutedCreator',
    title: 'Blocked post from muted user',
    imageUrl: 'https://i.redd.it/one.jpg',
  });
  const p2 = makePost({
    id: 'b',
    author: 'normal',
    title: 'Already viewed media clip',
    imageUrl: 'https://i.redd.it/seen.jpg',
  });
  const p3 = makePost({
    id: 'c',
    author: 'spammer',
    subreddit: 'sub1',
    title: 'Check out my new photo set from tonight!',
    imageUrl: 'https://i.redd.it/spam1.jpg',
  });
  const p4 = makePost({
    id: 'd',
    author: 'spammer',
    subreddit: 'sub2',
    title: '[OC] Check out my new photo set from tonight!',
    imageUrl: 'https://i.redd.it/spam2.jpg',
  });

  const fpSeen = getPostMediaFingerprint(p2)!;
  const cleaned = applyHygieneFilters([p1, p2, p3, p4], {
    mutedUsers: new Set(['mutedcreator']),
    viewedMediaUrls: new Set([fpSeen]),
    suppressCrossSessionDupes: true,
    reduceSpamFloods: true,
  });

  assert.deepEqual(
    cleaned.map((p) => p.id),
    ['c'],
  );
});

test('extractRelatedSubreddits extracts crosspost parents and text mentions', () => {
  const posts = [
    makePost({ id: '1', crosspostParentSub: 'Analog', title: 'Shot on Portra' }),
    makePost({ id: '2', crosspostParentSub: 'Analog', title: 'Also see r/streetphotography' }),
  ];
  const related = extractRelatedSubreddits('photography', posts, ['naturephotography']);
  assert.equal(related[0], 'analog');
  assert.ok(related.includes('streetphotography'));
  assert.ok(related.includes('naturephotography'));
});

test('hashPinCode produces deterministic non-plaintext hashes', async () => {
  const h1 = await hashPinCode('1234');
  const h2 = await hashPinCode('1234');
  const h3 = await hashPinCode('9999');
  assert.equal(h1, h2);
  assert.notEqual(h1, h3);
  assert.ok(!h1.includes('1234'));
});
