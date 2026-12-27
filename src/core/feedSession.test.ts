import test from 'node:test';
import assert from 'node:assert/strict';
import {
  createFeedSession,
  extendFeedSession,
  makeSessionKey,
  orderByFeedSession,
  trimFeedSession,
} from './feedSession';
import type { RankedPost } from './types';

function makeRanked(id: string, subreddit: string, finalScore: number): RankedPost {
  return {
    id,
    fullName: `t3_${id}`,
    subreddit,
    subredditPrefixed: `r/${subreddit}`,
    author: 'tester',
    title: `Title ${id}`,
    selftext: '',
    url: `https://i.redd.it/${id}.jpg`,
    permalink: `/r/${subreddit}/comments/${id}/`,
    domain: 'i.redd.it',
    score: Math.round(Math.exp(finalScore) * 100),
    upvoteRatio: 0.95,
    numComments: 20,
    createdUtc: 1_700_000_000,
    over18: false,
    spoiler: false,
    stickied: false,
    mediaKind: 'image',
    isComic: false,
    likes: 0,
    saved: false,
    hidden: false,
    rankPosition: 1,
    subMedian: 100,
    relativeScore: Math.exp(finalScore),
    zScore: 1,
    velocityScore: 1,
    weight: 1,
    finalScore,
    badgeText: '',
    intraSubRank: 1,
  };
}

test('extendFeedSession is strictly append-only even when higher-scoring late arrivals enter the pool', () => {
  const key = makeSessionKey('reddit-home', 'top', 'all', 'median', 42);
  let session = createFeedSession(key);

  const wave1 = [
    makeRanked('a1', 'alpha', 2.0),
    makeRanked('b1', 'beta', 1.9),
    makeRanked('c1', 'gamma', 1.8),
    makeRanked('d1', 'delta', 1.7),
  ];

  const step1 = extendFeedSession(session, wave1, {
    blockSize: 3,
    algorithm: 'median',
    sortMode: 'top',
  });
  session = step1.session;
  assert.equal(step1.addedCount, 3);
  const firstCommitted = [...session.committed];
  assert.equal(firstCommitted.length, 3);

  // Wave 2 introduces a huge viral post 'z_viral' with finalScore 9.9!
  const wave2 = [
    makeRanked('z_viral', 'zeta', 9.9),
    ...wave1,
    makeRanked('e1', 'epsilon', 1.6),
  ];

  // Ordering with existing session MUST keep committed prefix untouched at indices 0..2
  const orderedBeforeExtend = orderByFeedSession(session, wave2);
  assert.deepEqual(orderedBeforeExtend.slice(0, 3).map((p) => p.id), firstCommitted);
  assert.equal(orderedBeforeExtend[3].id, 'z_viral');

  // Extending appends z_viral BELOW the committed prefix, never above
  const step2 = extendFeedSession(session, wave2, {
    blockSize: 2,
    algorithm: 'median',
    sortMode: 'top',
  });
  session = step2.session;
  assert.deepEqual(session.committed.slice(0, 3), firstCommitted);
  assert.equal(session.committed[3], 'z_viral');
});

test('extendFeedSession applies soft spacing continuously across consecutive blocks', () => {
  const key = makeSessionKey('reddit-home', 'top', 'all', 'median', 7);
  let session = createFeedSession(key);

  // Dominant sub has 8 high-scoring posts, while 10 other subs have competitive posts
  const pool: RankedPost[] = [];
  for (let i = 0; i < 8; i += 1) {
    pool.push(makeRanked(`dom_${i}`, 'dominant', 3.0 - i * 0.05));
  }
  for (let s = 0; s < 10; s += 1) {
    pool.push(makeRanked(`other_${s}`, `other_${s}`, 2.6 - s * 0.04));
  }
  pool.sort((a, b) => b.finalScore - a.finalScore);

  const step1 = extendFeedSession(session, pool, { blockSize: 6, algorithm: 'median', sortMode: 'top' });
  session = step1.session;
  const step2 = extendFeedSession(session, pool, { blockSize: 6, algorithm: 'median', sortMode: 'top' });
  session = step2.session;

  const byId = new Map(pool.map((p) => [p.id, p]));
  const first6Subs = new Set(session.committed.slice(0, 6).map((id) => byId.get(id)!.subreddit));
  assert.ok(first6Subs.size >= 5, `expected diverse first block, got ${first6Subs.size} distinct subs`);
});

test('round-robin sessions track deckPos across appended blocks and keys isolate modes/seeds', () => {
  const k1 = makeSessionKey('reddit-home', 'top', 'all', 'round-robin', 1);
  const k2 = makeSessionKey('reddit-home', 'top', 'all', 'random', 1);
  const k3 = makeSessionKey('reddit-home', 'top', 'all', 'random', 2);
  assert.notEqual(k1, k2);
  assert.notEqual(k2, k3);

  const pool = Array.from({ length: 15 }, (_, i) => makeRanked(`p${i}`, `s${i}`, 2 - i * 0.05));
  let s = createFeedSession(k1);
  s = extendFeedSession(s, pool, { blockSize: 5, algorithm: 'round-robin', sortMode: 'top' }).session;
  assert.equal(s.deckPos, 5);
  s = extendFeedSession(s, pool, { blockSize: 5, algorithm: 'round-robin', sortMode: 'top' }).session;
  assert.equal(s.deckPos, 10);
});

test('trimming keeps what was seen and its bookkeeping, and lets the rest be ordered again', () => {
  const pool = Array.from({ length: 40 }, (_, i) => makeRanked(`p${i}`, `s${i % 5}`, 3 - i * 0.05));
  const subs = new Map(pool.map((p) => [p.id, p.subreddit]));
  const opts = { algorithm: 'median', sortMode: 'top' } as const;
  const ten = extendFeedSession(createFeedSession('k'), pool, { ...opts, blockSize: 10 }).session;
  const thirty = extendFeedSession(ten, pool, { ...opts, blockSize: 20 }).session;
  const cut = trimFeedSession(thirty, 10, (id) => subs.get(id));
  assert.deepEqual(cut.committed, ten.committed);
  assert.deepEqual(cut.lastPosBySub, ten.lastPosBySub);
  for (const [sub, n] of Object.entries(ten.recentBySub)) assert.ok(Math.abs(cut.recentBySub[sub] - n) < 0.03);
  const better = makeRanked('late', 'newcomer', 9);
  const again = extendFeedSession(cut, [better, ...pool], { ...opts, blockSize: 10 }).session;
  assert.deepEqual(again.committed.slice(0, 10), ten.committed);
  assert.equal(again.committed[10], 'late');
  assert.equal(trimFeedSession(ten, 50, () => 'x'), ten);
});
