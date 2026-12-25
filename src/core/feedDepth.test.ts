import test from 'node:test';
import assert from 'node:assert/strict';
import { depthCutoff, sourcesToDeepen } from './feedDepth';
import { mulberry32, rankEqualizedPosts } from './ranking';
import type { RankingAlgorithm, RedditPost } from './types';

/** Subs of very different sizes and shapes, each listed best first like Reddit's "top". */
function makeWorld(seed: number): Record<string, RedditPost[]> {
  const rnd = mulberry32(seed);
  const world: Record<string, RedditPost[]> = {};
  for (let s = 0; s < 14; s += 1) {
    const size = Math.round(10 ** (1.5 + rnd() * 3));
    const steep = 0.2 + rnd() * 0.9;
    const count = 60 + Math.floor(rnd() * 400);
    world[`s${s}`] = Array.from({ length: count }, (_, i) => ({
      id: `s${s}_${i}`,
      fullName: `t3_s${s}_${i}`,
      subreddit: `s${s}`,
      url: `https://x/${s}/${i}`,
      permalink: '',
      score: Math.round((size * (0.8 + rnd() * 0.05)) / Math.pow(i + 1, steep)),
      numComments: 5,
      createdUtc: 1_700_000_000 - i,
      upvoteRatio: 0.9,
      stickied: false,
    })) as unknown as RedditPost[];
    world[`s${s}`].sort((a, b) => b.score - a.score || b.createdUtc - a.createdUtc);
  }
  return world;
}

const rank = (posts: Record<string, RedditPost[]>, algorithm: RankingAlgorithm) =>
  rankEqualizedPosts(posts, {
    sortMode: 'top',
    algorithm,
    weightsBySub: { s1: 2, s4: 0.5 },
    seed: 7,
    nowSec: 1_700_000_100,
  }).map((p) => p.fullName);

test('reading on where needed gives exactly the order of a fully loaded feed', () => {
  for (let seed = 1; seed <= 12; seed += 1) {
    const world = makeWorld(seed);
    for (const algorithm of ['median', 'zscore', 'round-robin', 'random', 'raw'] as const) {
      const truth = rank(world, algorithm);
      const loaded: Record<string, RedditPost[]> = {};
      for (const s of Object.keys(world)) loaded[s] = world[s].slice(0, 25);

      for (const want of [25, 65, 145, 305]) {
        for (let round = 0; round < 40; round += 1) {
          const order = rank(loaded, algorithm);
          const rankOf = new Map(order.map((id, i) => [id, i]));
          const deepen = sourcesToDeepen(
            Object.keys(world)
              .filter((s) => loaded[s].length < world[s].length)
              .map((s) => ({ key: s, ids: loaded[s].map((p) => p.fullName) })),
            rankOf,
            depthCutoff(order, rankOf, want),
          );
          if (deepen.length === 0) break;
          for (const s of deepen) loaded[s] = world[s].slice(0, loaded[s].length + 50);
        }
        assert.deepEqual(
          rank(loaded, algorithm).slice(0, want),
          truth.slice(0, want),
          `${algorithm}, seed ${seed}, first ${want}`,
        );
      }
    }
  }
});

test('a filtered feed that is short of posts reads on everywhere', () => {
  const rankOf = new Map([['a', 0], ['b', 1]]);
  assert.equal(depthCutoff(['b'], rankOf, 5), Infinity);
  assert.deepEqual(sourcesToDeepen([{ key: 'x', ids: ['b', 'dropped'] }, { key: 'y', ids: [] }], rankOf, Infinity), ['y', 'x']);
  assert.deepEqual(sourcesToDeepen([{ key: 'x', ids: ['b', 'dropped'] }], rankOf, 1), []);
});
