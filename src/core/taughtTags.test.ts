import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  filterSafeTrainingPosts,
  scoreTaughtTag,
  trainTaughtTagClassifier,
  validateTaughtTagName,
} from './taughtTags';
import type { RedditPost } from './types';

function makeRandVec(seed: number, dim: number, biasAxis?: number, biasStrength = 0): Float32Array {
  const out = new Float32Array(dim);
  let s = seed * 2654435761;
  for (let i = 0; i < dim; i += 1) {
    s = (s ^ (s << 13)) >>> 0;
    s = (s ^ (s >>> 17)) >>> 0;
    s = (s ^ (s << 5)) >>> 0;
    out[i] = (s / 0xffffffff) * 2 - 1;
  }
  if (biasAxis !== undefined) {
    for (let k = 0; k < 6; k += 1) {
      out[(biasAxis + k) % dim] += biasStrength;
    }
  }
  return out;
}

describe('Phase 6: teach a tag classifier and safety rules', () => {
  it('enforces safety rules on tag names and training examples', () => {
    assert.equal(validateTaughtTagName('cyberpunk neon').ok, true);
    assert.equal(validateTaughtTagName('loli art').ok, false);
    assert.equal(validateTaughtTagName('onlyfans leak').ok, false);
    assert.equal(validateTaughtTagName('a').ok, false);

    const safe = { id: '1', fullName: 't3_1', title: 'cyberpunk portrait', subreddit: 'hentai' } as RedditPost;
    const unsafe = { id: '2', fullName: 't3_2', title: 'underage sketch', subreddit: 'hentai' } as RedditPost;
    assert.deepEqual(filterSafeTrainingPosts([safe, unsafe]).map((p) => p.id), ['1']);
  });

  it('trains fast on 15 examples, separates 10 unseen matches into top 20 of 200, and rejects mismatched model revisions', () => {
    const dim = 128;
    const t0 = performance.now();
    const posTrain = Array.from({ length: 15 }, (_, i) => makeRandVec(100 + i, dim, 10, 1.4));
    const negTrain = Array.from({ length: 60 }, (_, i) => makeRandVec(500 + i, dim));
    const trained = trainTaughtTagClassifier(posTrain, negTrain);
    const elapsedMs = performance.now() - t0;
    assert.ok(elapsedMs < 1000, `Training took too long: ${elapsedMs}ms`);

    const model = { ...trained, modelRevision: 'wd-vit-v3-rev1' };

    // Mismatched revision must return null (never mix embeddings across model versions!)
    assert.equal(scoreTaughtTag(model, posTrain[0], 'other-model-rev'), null);

    // Evaluate 10 unseen positives mixed with 190 unseen negatives
    const pool = [
      ...Array.from({ length: 10 }, (_, i) => ({ isPos: true, vec: makeRandVec(2000 + i, dim, 10, 1.35) })),
      ...Array.from({ length: 190 }, (_, i) => ({ isPos: false, vec: makeRandVec(3000 + i, dim) })),
    ];
    const ranked = pool
      .map((item) => ({ isPos: item.isPos, score: scoreTaughtTag(model, item.vec, 'wd-vit-v3-rev1')! }))
      .sort((a, b) => b.score - a.score);

    const hitsInTop20 = ranked.slice(0, 20).filter((r) => r.isPos).length;
    assert.ok(hitsInTop20 >= 8, `Expected >= 8/10 unseen matches in top 20, got ${hitsInTop20}`);
  });
});
