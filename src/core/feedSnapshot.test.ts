import test from 'node:test';
import assert from 'node:assert/strict';
import { emptySnapshot, mergeListings } from './feedSnapshot';
import { trimForSaving } from './savedFeeds';
import type { PostsApiResponse } from './apiClient';
import type { RedditPost } from './types';

const post = (id: string, sub: string, score = 10) =>
  ({ id, fullName: `t3_${id}`, subreddit: sub, score }) as RedditPost;
const resp = (x: Partial<PostsApiResponse>): PostsApiResponse => ({
  postsBySub: {},
  cursorsBySub: {},
  exhaustedSubs: [],
  errorsBySub: {},
  source: 'reddit-app',
  ...x,
});
const keep = (p: RedditPost) => p;

test('later pages go after earlier ones, repeats are skipped, answered subs stop pending, and medians require 10+ solo posts', () => {
  let m = mergeListings(
    emptySnapshot(['a', 'b', 'c']),
    resp({ postsBySub: { A: [post('1', 'a', 5), post('2', 'a', 9)] }, cursorsBySub: { a: 't3_2' }, errorsBySub: { b: 'x' }, deferredSubs: ['c'], soloSubs: ['a'] }),
    {},
    keep,
    { asked: ['a', 'b', 'c'] },
  );
  assert.deepEqual(m.snapshot.pendingSubs, ['c']);
  assert.equal(m.snapshot.errorsBySub.b, 'x');
  // Too few posts (< 10) must not persist a noisy median
  assert.equal(m.medians.a, undefined);

  const moreA = Array.from({ length: 9 }, (_, i) => post(String(i + 3), 'a', (i + 3) * 10));
  m = mergeListings(
    m.snapshot,
    resp({
      postsBySub: { a: [post('2', 'a', 12), ...moreA] },
      cursorsBySub: { a: null },
      exhaustedSubs: ['a'],
      soloSubs: ['a'],
    }),
    m.entities,
    keep,
    { asked: ['a', 'b'] },
  );
  assert.equal(m.snapshot.postsBySub.a.length, 11);
  assert.equal(m.entities.t3_2.score, 12);
  assert.equal(m.snapshot.errorsBySub.b, undefined);
  assert.deepEqual(m.snapshot.exhaustedSubs, ['a']);
  // Scores: [5, 12, 30, 40, 50, 60, 70, 80, 90, 100, 110] -> median is 60
  assert.equal(m.medians.a, 60);

  // Grouped fetches (missing from soloSubs) must NEVER save medians even with 10+ posts
  const grouped = mergeListings(
    emptySnapshot(['g']),
    resp({
      postsBySub: { g: Array.from({ length: 15 }, (_, i) => post(`g${i}`, 'g', 500 + i)) },
      soloSubs: [],
    }),
    {},
    keep,
    { asked: ['g'] },
  );
  assert.equal(grouped.medians.g, undefined);
});

test('the mixed order Reddit gave continues across pages', () => {
  const a = resp({ postsBySub: { a: [post('1', 'a')], b: [post('2', 'b')] }, listingOrder: ['t3_2', 't3_1'] });
  const m = mergeListings(emptySnapshot(), a, {}, keep);
  const n = mergeListings(m.snapshot, resp({ postsBySub: { a: [post('3', 'a')] }, listingOrder: ['t3_3', 't3_1'] }), m.entities, keep);
  assert.deepEqual(n.snapshot.nativeOrder, { t3_2: 0, t3_1: 1, t3_3: 2 });
});

test('a trimmed saved feed carries on from the last post it kept', () => {
  const ids = Array.from({ length: 1200 }, (_, i) => String(i));
  const entities = Object.fromEntries(ids.map((i) => [`t3_${i}`, post(i, 'a')]));
  const out = trimForSaving(
    { ...emptySnapshot(), postsBySub: { a: ids.map((i) => `t3_${i}`) }, cursorsBySub: { a: null }, exhaustedSubs: ['a'] },
    entities,
  );
  assert.equal(out.posts.length, 900);
  assert.equal(out.snapshot.cursorsBySub.a, 't3_899');
  assert.deepEqual(out.snapshot.exhaustedSubs, []);
});
