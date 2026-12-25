import test from 'node:test';
import assert from 'node:assert/strict';
import {
  clampWeight,
  computeMedian,
  mergeFrozenPrefix,
  normalizeUrlForDedupe,
  rankEqualizedPosts,
} from './ranking';
import type { RedditPost } from './types';

function makePost(overrides: Partial<RedditPost> & { id: string; subreddit: string; score: number }): RedditPost {
  return {
    fullName: `t3_${overrides.id}`,
    subredditPrefixed: `r/${overrides.subreddit}`,
    author: 'tester',
    title: `Post ${overrides.id}`,
    selftext: '',
    url: `https://i.redd.it/${overrides.id}.jpg`,
    permalink: `/r/${overrides.subreddit}/comments/${overrides.id}/`,
    domain: 'i.redd.it',
    createdUtc: 1_700_000_000,
    upvoteRatio: 0.95,
    numComments: 10,
    likes: 0,
    saved: false,
    hidden: false,
    over18: false,
    spoiler: false,
    stickied: false,
    mediaKind: 'image',
    isComic: false,
    ...overrides,
  };
}

test('computeMedian handles odd, even, and empty arrays', () => {
  assert.equal(computeMedian([]), 0);
  assert.equal(computeMedian([100]), 100);
  assert.equal(computeMedian([10, 50, 20]), 20);
  assert.equal(computeMedian([10, 20, 30, 40]), 25);
});

test('median equalization surfaces breakout niche post above average mega-sub post', () => {
  const postsBySub = {
    megasub: [
      makePost({ id: 'm1', subreddit: 'megasub', score: 12000 }),
      makePost({ id: 'm2', subreddit: 'megasub', score: 10000 }),
      makePost({ id: 'm3', subreddit: 'megasub', score: 9000 }),
    ],
    nichesub: [
      makePost({ id: 'n1', subreddit: 'nichesub', score: 400 }), // 4x its median of 100
      makePost({ id: 'n2', subreddit: 'nichesub', score: 100 }),
      makePost({ id: 'n3', subreddit: 'nichesub', score: 80 }),
    ],
  };

  const ranked = rankEqualizedPosts(postsBySub, {
    sortMode: 'top',
    algorithm: 'median',
    weightsBySub: {},
  });

  assert.equal(ranked[0].id, 'n1');
  assert.equal(ranked[0].relativeScore, 4);
  assert.equal(ranked[0].badgeText, '4.0× MED');
});

test('per-subreddit weights scale final ranking and clamp safely between 0.1 and 5.0', () => {
  assert.equal(clampWeight(0), 0.1);
  assert.equal(clampWeight(9.9), 5.0);

  const postsBySub = {
    a: [makePost({ id: 'a1', subreddit: 'a', score: 100 })],
    b: [makePost({ id: 'b1', subreddit: 'b', score: 100 })],
  };

  const ranked = rankEqualizedPosts(postsBySub, {
    sortMode: 'top',
    algorithm: 'median',
    weightsBySub: { a: 0.5, b: 2.5 },
  });

  assert.equal(ranked[0].id, 'b1');
  assert.equal(ranked[0].weight, 2.5);
  assert.equal(ranked[1].id, 'a1');
});

test('round-robin, zscore, velocity, and new algorithms all produce valid badges and orderings', () => {
  const nowSec = 1_700_010_000;
  const postsBySub = {
    sub1: [
      makePost({ id: 's1_a', subreddit: 'sub1', score: 500, createdUtc: nowSec - 7200 }),
      makePost({ id: 's1_b', subreddit: 'sub1', score: 100, createdUtc: nowSec - 600 }),
    ],
    sub2: [
      makePost({ id: 's2_a', subreddit: 'sub2', score: 80, createdUtc: nowSec - 900 }),
      makePost({ id: 's2_b', subreddit: 'sub2', score: 20, createdUtc: nowSec - 14400 }),
    ],
  };

  const rr = rankEqualizedPosts(postsBySub, { sortMode: 'top', algorithm: 'round-robin', weightsBySub: {}, nowSec });
  assert.match(rr[0].badgeText, /^#1 in sub/);

  const zs = rankEqualizedPosts(postsBySub, { sortMode: 'top', algorithm: 'zscore', weightsBySub: {}, nowSec });
  assert.match(zs[0].badgeText, /σ/);

  const vel = rankEqualizedPosts(postsBySub, { sortMode: 'top', algorithm: 'velocity', weightsBySub: {}, nowSec });
  assert.match(vel[0].badgeText, /\/hr/);

  const newest = rankEqualizedPosts(postsBySub, { sortMode: 'new', algorithm: 'median', weightsBySub: {}, nowSec });
  assert.equal(newest[0].id, 's1_b');
});

test('stickied posts are stripped and duplicate URLs keep the highest-ranked post', () => {
  const sharedUrl = 'https://www.example.com/gallery/photo/?v=1';
  const postsBySub = {
    a: [
      makePost({ id: 'sticky', subreddit: 'a', score: 99999, stickied: true }),
      makePost({ id: 'low', subreddit: 'a', score: 100, url: 'https://example.com/gallery/photo?v=1' }),
    ],
    b: [
      makePost({ id: 'high', subreddit: 'b', score: 500, url: sharedUrl }),
      makePost({ id: 'base', subreddit: 'b', score: 100 }),
    ],
  };

  assert.equal(
    normalizeUrlForDedupe(sharedUrl, ''),
    normalizeUrlForDedupe('https://example.com/gallery/photo?v=1', ''),
  );

  const ranked = rankEqualizedPosts(postsBySub, {
    sortMode: 'top',
    algorithm: 'median',
    weightsBySub: {},
  });

  assert.equal(ranked.some((p) => p.id === 'sticky'), false);
  assert.equal(ranked.filter((p) => p.id === 'high' || p.id === 'low').length, 1);
  assert.equal(ranked[0].id, 'high');
});

test('mergeFrozenPrefix locks already visible post order while appending newly loaded posts below', () => {
  const initial = rankEqualizedPosts(
    {
      a: [makePost({ id: 'p1', subreddit: 'a', score: 200 }), makePost({ id: 'p2', subreddit: 'a', score: 100 })],
    },
    { sortMode: 'top', algorithm: 'median', weightsBySub: {} },
  );
  const locked = initial.map((p) => p.id);

  // Page 2 discovers a massive post 'p3' that would normally jump to slot 0
  const expanded = rankEqualizedPosts(
    {
      a: [
        makePost({ id: 'p1', subreddit: 'a', score: 200 }),
        makePost({ id: 'p2', subreddit: 'a', score: 100 }),
        makePost({ id: 'p3', subreddit: 'a', score: 900 }),
      ],
    },
    { sortMode: 'top', algorithm: 'median', weightsBySub: {} },
  );

  const merged = mergeFrozenPrefix(locked, expanded);
  assert.deepEqual(
    merged.map((p) => p.id),
    ['p1', 'p2', 'p3'],
  );
});

test('best sort, comments (Discussion First), and raw (Pure Score) modes rank as expected', () => {
  const nowSec = 1_700_020_000;
  const postsBySub = {
    big: [
      makePost({
        id: 'big_high_score',
        subreddit: 'big',
        score: 8000,
        numComments: 40,
        upvoteRatio: 0.92,
        createdUtc: nowSec - 3600,
      }),
      makePost({
        id: 'big_avg',
        subreddit: 'big',
        score: 4000,
        numComments: 50,
        upvoteRatio: 0.9,
        createdUtc: nowSec - 7200,
      }),
    ],
    small: [
      makePost({
        id: 'small_chatty',
        subreddit: 'small',
        score: 300,
        numComments: 240,
        upvoteRatio: 0.97,
        createdUtc: nowSec - 1800,
      }),
      makePost({
        id: 'small_quiet',
        subreddit: 'small',
        score: 120,
        numComments: 12,
        upvoteRatio: 0.85,
        createdUtc: nowSec - 14400,
      }),
    ],
  };

  // Pure Score (raw) puts the highest raw score first
  const rawRanked = rankEqualizedPosts(postsBySub, {
    sortMode: 'top',
    algorithm: 'raw',
    weightsBySub: {},
    nowSec,
  });
  assert.equal(rawRanked[0].id, 'big_high_score');

  // Discussion First (comments) promotes the small sub post with massive comment-to-median ratio
  const commentsRanked = rankEqualizedPosts(postsBySub, {
    sortMode: 'top',
    algorithm: 'comments',
    weightsBySub: {},
    nowSec,
  });
  assert.equal(commentsRanked[0].id, 'small_chatty');

  // Best sort respects balancing (median) and produces valid ranked posts
  const bestRanked = rankEqualizedPosts(postsBySub, {
    sortMode: 'best',
    algorithm: 'median',
    weightsBySub: {},
    nowSec,
  });
  assert.equal(bestRanked.length, 4);
  assert.equal(bestRanked[0].id, 'small_chatty');

  // No Balancing (raw) ignores subreddit weights and sorts strictly by raw Reddit score
  const rawUnbalanced = rankEqualizedPosts(postsBySub, {
    sortMode: 'top',
    algorithm: 'raw',
    weightsBySub: { big: 0.2, small: 5.0 },
    nowSec,
  });
  assert.deepEqual(
    rawUnbalanced.map((p) => p.id),
    ['big_high_score', 'big_avg', 'small_chatty', 'small_quiet'],
  );
});



test('round-robin and random algorithms enforce strict round separation without early subreddit repeats and respect reset seeds', () => {
  const postsBySub: Record<string, RedditPost[]> = {};
  for (let s = 0; s < 40; s += 1) {
    const sub = `sub_${s}`;
    postsBySub[sub] = [
      makePost({ id: `${sub}_1`, subreddit: sub, score: 500 + s * 10 }),
      makePost({ id: `${sub}_2`, subreddit: sub, score: 200 + s * 5 }),
    ];
  }

  for (const algorithm of ['round-robin', 'random'] as const) {
    const runA = rankEqualizedPosts(postsBySub, {
      sortMode: 'top',
      algorithm,
      weightsBySub: {},
      seed: 101,
    });
    const runASameSeed = rankEqualizedPosts(postsBySub, {
      sortMode: 'top',
      algorithm,
      weightsBySub: {},
      seed: 101,
    });
    const runB = rankEqualizedPosts(postsBySub, {
      sortMode: 'top',
      algorithm,
      weightsBySub: {},
      seed: 202,
    });

    // Persisted seed reproduces exact order; fresh seed shuffles into a different order
    assert.deepEqual(
      runA.map((p) => p.id),
      runASameSeed.map((p) => p.id),
    );
    assert.notDeepEqual(
      runA.slice(0, 40).map((p) => p.id),
      runB.slice(0, 40).map((p) => p.id),
    );

    // First 40 posts must cover all 40 distinct subreddits before ANY subreddit repeats with its #2 post
    const first40Subs = new Set(runA.slice(0, 40).map((p) => p.subreddit));
    assert.equal(first40Subs.size, 40);
    assert.ok(runA.slice(0, 40).every((p) => p.intraSubRank === 1));
    assert.ok(runA.slice(40, 80).every((p) => p.intraSubRank === 2));
  }
});

test('reading a sub further does not change how its posts compare with other subs', () => {
  const a = Array.from({ length: 100 }, (_, i) =>
    makePost({ id: `a${i}`, subreddit: 'a', score: 1000 - i * 9 }),
  );
  const b = Array.from({ length: 25 }, (_, i) =>
    makePost({ id: `b${i}`, subreddit: 'b', score: 500 - i * 5 }),
  );
  const options = { sortMode: 'top', algorithm: 'median', weightsBySub: {} } as const;
  const shallow = rankEqualizedPosts({ a: a.slice(0, 25), b }, options).map((p) => p.id);
  const deep = rankEqualizedPosts({ a, b }, options).map((p) => p.id);
  assert.deepEqual(deep.slice(0, 20), shallow.slice(0, 20));
});

test('without balancing, hot and controversial keep the order Reddit listed them in', () => {
  const posts = {
    a: [makePost({ id: 'a1', subreddit: 'a', score: 5 }), makePost({ id: 'a2', subreddit: 'a', score: 900 })],
    b: [makePost({ id: 'b1', subreddit: 'b', score: 50 })],
  };
  for (const sortMode of ['hot', 'best', 'controversial'] as const) {
    const ranked = rankEqualizedPosts(posts, {
      sortMode,
      algorithm: 'raw',
      weightsBySub: {},
      nativeOrder: { t3_a1: 0, t3_a2: 1, t3_b1: 2 },
    });
    assert.deepEqual(ranked.map((p) => p.id), ['a1', 'a2', 'b1'], sortMode);
  }
});
