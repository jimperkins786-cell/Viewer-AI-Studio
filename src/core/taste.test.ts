import test from 'node:test';
import assert from 'node:assert/strict';
import { arrangeSuggestions, buildTaste, rateForTaste, titleWords } from './taste';
import type { RedditPost } from './types';

const post = (over: Partial<RedditPost>): RedditPost =>
  ({ id: 'x', fullName: 't3_x', subreddit: 'pics', author: 'someone', title: 'Untitled', score: 100, upvoteRatio: 0.9, mediaKind: 'image', ...over }) as RedditPost;

test('only words that say something about the subject are kept', () => {
  assert.deepEqual(titleWords("My new walnut desk [OC] 2024 - it's the best thing I've made (f)"), ['walnut', 'desk']);
  assert.deepEqual(titleWords('Zürich’s Straßenbahn, 日本語'), ['zürich', 'straßenbahn', '日本語']);
});

test('subreddits, creators and words that were liked more count more, dislikes count against', () => {
  const taste = buildTaste([
    { sub: 'Woodworking', author: 'Ann', title: 'Walnut desk', weight: 3 },
    { sub: 'woodworking', author: 'ann', title: 'Walnut shelf', weight: 3 },
    { sub: 'cars', author: 'bob', title: 'Red car', weight: 1 },
    { sub: 'politics', author: 'eve', title: 'Loud argument', weight: -2 },
    { sub: 'politics', author: 'automoderator', title: 'Loud thread', weight: -2 },
  ]);
  assert.equal(taste.subs.keys().next().value, 'woodworking');
  assert.equal(taste.authors.get('ann'), 1);
  assert.equal(taste.authors.has('automoderator'), false);
  assert.ok((taste.subs.get('politics') || 0) < 0);
  assert.ok((taste.words.get('loud') || 0) < 0);
  assert.deepEqual([...taste.words.keys()].slice(0, 1), ['walnut']);
  assert.equal(taste.words.has('car'), false, 'a word from one post is chance');

  const fits = rateForTaste(post({ subreddit: 'woodworking', author: 'ann', title: 'Walnut bowl' }), taste);
  const meh = rateForTaste(post({ subreddit: 'cars' }), taste);
  const bad = rateForTaste(post({ subreddit: 'politics', title: 'Loud day', score: 90000 }), taste);
  assert.ok(fits.score > meh.score && meh.score > bad.score);
  assert.match(fits.reason, /u\/ann/);
});

test('a word that is in every title says little', () => {
  const signals = [1, 2, 3].map((i) => ({ sub: 'a', title: `morning coffee ${i}xyz`, weight: 1 }));
  const taste = buildTaste(signals, Array.from({ length: 200 }, () => 'good morning'));
  assert.ok((taste.words.get('coffee') || 0) > (taste.words.get('morning') || 0));
});

test('suggestions are mixed instead of one subreddit after the other', () => {
  const list = Array.from({ length: 20 }, (_, i) => ({
    post: post({ fullName: `t3_${i}`, subreddit: i < 10 ? 'aaa' : 'bbb', author: `u${i}` }),
    score: i < 10 ? 2 - i * 0.01 : 1.6 - i * 0.01,
    reason: '',
  }));
  const out = arrangeSuggestions(list);
  assert.equal(out.length, 20);
  assert.equal(new Set(out.map((s) => s.post.fullName)).size, 20);
  assert.ok(new Set(out.slice(0, 6).map((s) => s.post.subreddit)).size === 2);
});
