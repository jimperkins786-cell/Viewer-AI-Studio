import test from 'node:test';
import assert from 'node:assert/strict';
import {
  computeVoteTransition,
  reconcileLibraryList,
  reconcileMultireddits,
  reconcilePostEntity,
  reconcileSubscriptions,
} from './syncReconciler';
import type { FeedConfig, Multireddit, OutboxMutation, RedditPost } from './types';

function postFixture(overrides: Partial<RedditPost> = {}): RedditPost {
  return {
    id: 'abc123',
    fullName: 't3_abc123',
    subreddit: 'design',
    subredditPrefixed: 'r/design',
    author: 'alice',
    title: 'Sample',
    selftext: '',
    url: 'https://i.redd.it/abc.jpg',
    permalink: '/r/design/comments/abc123/',
    domain: 'i.redd.it',
    createdUtc: 1_700_000_000,
    score: 100,
    upvoteRatio: 0.95,
    numComments: 5,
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

test('computeVoteTransition handles upvote, unvote toggle, and flip from upvote to downvote', () => {
  const up = computeVoteTransition(0, 100, 1);
  assert.deepEqual(up, { nextLikes: 1, nextScore: 101, delta: 1 });

  const unvote = computeVoteTransition(1, 101, 1);
  assert.deepEqual(unvote, { nextLikes: 0, nextScore: 100, delta: -1 });

  const flip = computeVoteTransition(1, 101, -1);
  assert.deepEqual(flip, { nextLikes: -1, nextScore: 99, delta: -2 });
});

test('reconcilePostEntity trusts Reddit authoritatively when no outbox mutation is pending (no ghost state)', () => {
  const existing = postFixture({ saved: true, likes: 1, score: 101 });
  const fromReddit = postFixture({ saved: false, likes: 0, score: 100 });

  const reconciled = reconcilePostEntity(fromReddit, existing, []);
  assert.equal(reconciled.saved, false);
  assert.equal(reconciled.likes, 0);
});

test('reconcilePostEntity preserves in-flight optimistic outbox mutation until confirmed', () => {
  const fromReddit = postFixture({ saved: false, likes: 0, score: 100 });
  const pending: OutboxMutation[] = [
    {
      id: 'm1',
      type: 'save',
      targetFullName: 't3_abc123',
      payload: { save: true },
      createdAt: Date.now(),
      attempts: 0,
    },
  ];

  const reconciled = reconcilePostEntity(fromReddit, undefined, pending);
  assert.equal(reconciled.saved, true);
});

test('reconcileSubscriptions removes subreddits unsubscribed on official Reddit', () => {
  const result = reconcileSubscriptions(['architecture', 'space'], []);
  assert.deepEqual(result, ['architecture', 'space']);

  const withPending = reconcileSubscriptions(['architecture'], [
    {
      id: 'sub1',
      type: 'subscribe',
      targetFullName: 'r/analog',
      payload: { subreddit: 'analog', action: 'sub' },
      createdAt: Date.now(),
      attempts: 0,
    },
  ]);
  assert.deepEqual(withPending, ['analog', 'architecture']);
});

test('reconcileMultireddits updates by sourcePath without creating duplicates', () => {
  const local: FeedConfig[] = [
    {
      id: 'multi-existing',
      name: 'Old Name',
      kind: 'multi',
      sourcePath: 'user/me/m/visuals',
      subreddits: ['pics'],
    },
    {
      id: 'custom-1',
      name: 'My Custom Feed',
      kind: 'custom',
      subreddits: ['space'],
    },
  ];
  const remote: Multireddit[] = [
    {
      name: 'visuals',
      displayName: 'Renamed Visuals',
      path: '/user/me/m/visuals',
      subreddits: ['architecture', 'analog'],
      visibility: 'private',
    },
  ];

  const merged = reconcileMultireddits(local, remote);
  assert.equal(merged.length, 2);
  assert.equal(merged[0].id, 'multi-existing');
  assert.equal(merged[0].name, 'Renamed Visuals');
  assert.deepEqual(merged[0].subreddits, ['architecture', 'analog']);
  assert.equal(merged[1].id, 'custom-1');
});

test('reconcileLibraryList drops items unsaved on official Reddit cleanly', () => {
  const p1 = postFixture({ id: 'keep', fullName: 't3_keep', saved: true });
  const p2 = postFixture({ id: 'removed', fullName: 't3_removed', saved: true });
  const list = reconcileLibraryList([p1], 'saved', [], {
    t3_keep: p1,
    t3_removed: p2,
  });
  assert.deepEqual(
    list.map((p) => p.id),
    ['keep'],
  );
});
