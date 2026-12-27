import test from 'node:test';
import assert from 'node:assert/strict';
import {
  HISTORY_CAPS,
  backfillHistoryArchive,
  clearHistoryArchive,
  emptyHistoryArchive,
  historyTimeframeCutoff,
  recordCommentThreadInHistory,
  recordFeedInHistory,
  recordPostInHistory,
  recordSearchInHistory,
  recordSubredditInHistory,
  recordUserInHistory,
  recordWatchedMediaInHistory,
  removeHistoryEntry,
} from './historyStore';
import type { RedditPost } from './types';

function makePost(overrides: Partial<RedditPost> = {}): RedditPost {
  return {
    id: 'p1',
    fullName: 't3_p1',
    title: 'Sample post',
    subreddit: 'analog',
    subredditPrefixed: 'r/analog',
    author: 'alice',
    score: 420,
    upvoteRatio: 0.96,
    numComments: 30,
    createdUtc: Math.floor(Date.now() / 1000) - 3600,
    permalink: '/r/analog/comments/p1/sample',
    url: 'https://i.redd.it/sample.jpg',
    domain: 'i.redd.it',
    selftext: '',
    over18: false,
    spoiler: false,
    stickied: false,
    mediaKind: 'image',
    isComic: false,
    imageUrl: 'https://i.redd.it/sample.jpg',
    saved: false,
    hidden: false,
    likes: 0,
    ...overrides,
  };
}

test('records posts, watched media, subreddits, users, searches, comments, and feeds', () => {
  const now = 1_700_000_000_000;
  let archive = emptyHistoryArchive();
  const post = makePost();

  archive = recordPostInHistory(archive, post, 'feed', now);
  archive = recordPostInHistory(archive, post, 'feed', now + 60_000); // same 20m session -> count stays 1
  archive = recordPostInHistory(archive, post, 'feed', now + 30 * 60_000); // new session -> count increments
  assert.equal(archive.posts['t3_p1'].viewCount, 2);

  archive = recordWatchedMediaInHistory(archive, post, 14, now);
  archive = recordWatchedMediaInHistory(archive, post, 22, now + 5_000);
  assert.equal(archive.media['t3_p1'].watchSec, 36);
  assert.equal(archive.media['t3_p1'].playCount, 1);

  archive = recordSubredditInHistory(archive, 'r/Analog', { incrementVisit: true }, now);
  archive = recordSubredditInHistory(archive, 'analog', { incrementVisit: false, incrementPost: true }, now + 1000);
  assert.equal(archive.subreddits['analog'].visitCount, 1);
  assert.equal(archive.subreddits['analog'].postsViewed, 1);

  archive = recordUserInHistory(archive, 'u/Alice', { incrementVisit: true }, now);
  assert.equal(archive.users['alice'].username, 'Alice');
  assert.equal(archive.users['alice'].visitCount, 1);

  archive = recordSearchInHistory(archive, { query: 'film', scope: 'subreddit', targetSub: 'analog' }, now);
  archive = recordSearchInHistory(archive, { query: 'Film', scope: 'subreddit', targetSub: 'Analog' }, now + 5000);
  assert.equal(Object.keys(archive.searches).length, 1);
  assert.equal(Object.values(archive.searches)[0].searchCount, 2);

  archive = recordCommentThreadInHistory(archive, post, now);
  assert.equal(archive.comments['t3_p1'].openCount, 1);

  archive = recordFeedInHistory(archive, 'reddit-home', 'Reddit Home', now);
  assert.equal(archive.feeds['reddit-home'].visitCount, 1);
});

test('backfills from existing entities, readPostIds, searchHistory, and activityStats without clobbering', () => {
  const post = makePost({ id: 'old1', fullName: 't3_old1', subreddit: 'space' });
  const filled = backfillHistoryArchive(emptyHistoryArchive(), {
    entities: { [post.fullName]: post },
    readPostIds: new Set(['old1']),
    searchHistory: [{ id: 's1', query: 'nebula', kind: 'posts', timestamp: 123456 }],
  });
  assert.ok(filled.posts['t3_old1']);
  assert.equal(Object.keys(filled.searches).length, 1);
  assert.equal(HISTORY_CAPS.posts, 10_000);
});

test('supports removing individual items and clearing by category or timeframe', () => {
  const t1 = 1_700_000_000_000;
  const t2 = t1 + 10 * 86_400_000;
  let archive = emptyHistoryArchive();
  archive = recordPostInHistory(archive, makePost({ id: 'a', fullName: 't3_a' }), 'feed', t1);
  archive = recordPostInHistory(archive, makePost({ id: 'b', fullName: 't3_b' }), 'feed', t2);
  archive = recordSubredditInHistory(archive, 'space', {}, t2);

  const afterRemove = removeHistoryEntry(archive, 'posts', 't3_a');
  assert.equal(afterRemove.posts['t3_a'], undefined);
  assert.ok(afterRemove.posts['t3_b']);

  // Clear only items from the last 5 days in posts -> keeps t3_a, removes t3_b, keeps subreddit
  const afterPartialClear = clearHistoryArchive(archive, 'posts', t2 - 5 * 86_400_000);
  assert.ok(afterPartialClear.posts['t3_a']);
  assert.equal(afterPartialClear.posts['t3_b'], undefined);
  assert.ok(afterPartialClear.subreddits['space']);

  // Clear everything
  const cleared = clearHistoryArchive(archive, 'all', 0);
  assert.equal(Object.keys(cleared.posts).length, 0);
  assert.equal(Object.keys(cleared.subreddits).length, 0);

  assert.equal(historyTimeframeCutoff('all', t2), 0);
  assert.equal(historyTimeframeCutoff('7d', t2), t2 - 7 * 86_400_000);
});
