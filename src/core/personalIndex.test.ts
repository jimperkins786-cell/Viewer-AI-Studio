import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  createPersonalIndex,
  dequantizeEmbedding,
  quantizeEmbedding,
  type PersonalIndexEntry,
  type PersonalIndexPersistence,
} from './personalIndex';
import { cosineSimilarity } from './nearDuplicate';
import type { RedditPost } from './types';

function makePost(id: string, over: Partial<RedditPost> = {}): RedditPost {
  return {
    id,
    fullName: `t3_${id}`,
    subreddit: 'hentai',
    subredditPrefixed: 'r/hentai',
    author: 'artist_1',
    title: `Art ${id}`,
    selftext: '',
    url: `https://example.com/${id}.jpg`,
    permalink: '',
    domain: 'example.com',
    createdUtc: 1700000000,
    score: 50,
    upvoteRatio: 0.95,
    numComments: 1,
    likes: 0,
    saved: false,
    hidden: false,
    over18: true,
    spoiler: false,
    stickied: false,
    mediaKind: 'image',
    isComic: false,
    ...over,
  };
}

function makeMemoryPersistence(initial: PersonalIndexEntry[] = []): PersonalIndexPersistence {
  let saved = [...initial];
  return {
    async loadAll() {
      return [...saved];
    },
    async saveAll(entries) {
      saved = [...entries];
    },
    async clear() {
      saved = [];
    },
  };
}

describe('Phase 7: personal index limits, quantization, revision safety, and clear', () => {
  it('quantizes and reconstructs embeddings accurately with compact storage', () => {
    const orig = new Float32Array([0.5, -0.25, 0.85, -0.7, 0.12, 0.0, 0.33, -0.91]);
    const q = quantizeEmbedding(orig, 'revA');
    const rec = dequantizeEmbedding(q);
    assert.ok(cosineSimilarity(orig, rec) > 0.999);
  });

  it('enforces size limit by evicting oldest first, never mixes revisions, and re-checks safety on read', async () => {
    let clock = 1000;
    const unsafeLoaded: PersonalIndexEntry = {
      fullName: 't3_bad',
      post: makePost('bad', { title: 'underage loli sketch' }),
      tags: ['loli'],
      addedAt: 500,
      lastSeenAt: 500,
    };
    const persistence = makeMemoryPersistence([unsafeLoaded]);
    const idx = createPersonalIndex({ maxEntries: 10, persistence, now: () => (clock += 10) });

    await idx.hydrate();
    // Unsafe entry from disk must be dropped on read
    assert.equal(idx.stats().count, 0);

    // Record 12 safe posts -> oldest 2 evicted (limit 10)
    for (let i = 1; i <= 12; i += 1) {
      idx.record(makePost(`p${i}`), {
        tags: [i === 12 ? 'paizuri' : 'lingerie'],
        embedding: new Float32Array([i === 12 ? 1 : 0, i === 12 ? 0 : 1]),
        modelRevision: i === 11 ? 'old-rev' : 'new-rev',
      });
    }
    assert.equal(idx.stats().count, 10);
    // p1 and p2 were evicted
    assert.equal(idx.getEmbedding('t3_p1', 'new-rev'), null);
    assert.equal(idx.getEmbedding('t3_p2', 'new-rev'), null);
    // p11 has old-rev so querying with new-rev returns null
    assert.equal(idx.getEmbedding('t3_p11', 'new-rev'), null);
    assert.ok(idx.getEmbedding('t3_p12', 'new-rev'));

    // Query returns p12 first for matching tag + embedding
    const hits = idx.query({
      tags: ['paizuri'],
      embedding: new Float32Array([1, 0]),
      modelRevision: 'new-rev',
    });
    assert.equal(hits[0].post.id, 'p12');

    // Clear wipes everything
    await idx.clear();
    assert.equal(idx.stats().count, 0);
  });
});
