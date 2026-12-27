import test from 'node:test';
import assert from 'node:assert/strict';
import { forgives, matchingKey, onlyAsTyped, readLimit, toggleDifference, withExact, withinLimits, type Matching, type SearchLimits } from './searchOptions';
import { addToPool, matchesExactly, orderSearch, parseSearch, planSearch, type SearchPool } from './smartSearch';
import type { RedditPost } from './types';

let n = 0;
const post = (title: string, over: Partial<RedditPost> = {}): RedditPost =>
  ({ id: String((n += 1)), fullName: `t3_o${n}`, title, selftext: '', subreddit: 'x', author: 'a', over18: false, score: 10, numComments: 0, createdUtc: 1, url: '', permalink: '', ...over }) as RedditPost;
const search = (posts: RedditPost[], text: string, m: Partial<Matching> = {}) => {
  const pool: SearchPool = new Map();
  addToPool(pool, posts, { q: '', sort: 'relevance', t: 'all', trust: 1 });
  return orderSearch([...pool.values()], parseSearch(text), { exact: false, sort: 'relevance', ...m }).map((p) => p.title).sort();
};

test('switching all three spelling differences off is Exact, and back', () => {
  let m: Matching = { exact: false, strict: [] };
  for (const d of ['marks', 'forms', 'typos'] as const) {
    assert.equal(onlyAsTyped(m), false);
    const next = toggleDifference(m, d);
    m = { exact: next.searchExact, strict: next.searchStrict };
  }
  assert.deepEqual(m, { exact: true, strict: [] });
  const back = toggleDifference(m, 'marks');
  assert.deepEqual(back, { searchExact: false, searchStrict: ['forms', 'typos'] });
  assert.equal(forgives({ exact: true }, 'caps'), true);
  assert.deepEqual(withExact({ exact: false, strict: ['caps', 'typos'] }, true), { searchExact: true, searchStrict: ['caps'] });
  assert.equal(matchingKey({ exact: true }), matchingKey({ exact: false, strict: ['marks', 'forms', 'typos'] }));
});

test('dashes, spaces and capitals each count only when asked', () => {
  const posts = [post('Omni-Man wins'), post('omniman wins'), post('Omniman wins'), post('omni_man wins')];
  assert.equal(search(posts, 'omniman').length, 4);
  assert.deepEqual(search(posts, 'omniman', { strict: ['marks', 'typos'] }), ['Omniman wins', 'omniman wins']);
  assert.deepEqual(search(posts, 'Omniman', { strict: ['marks', 'typos', 'caps'] }), ['Omniman wins']);
  assert.deepEqual(search(posts, 'omniman', { exact: true, strict: ['caps'] }), ['omniman wins']);
});

test('looking only in one place', () => {
  const posts = [post('dune art'), post('other', { selftext: 'my dune art' }), post('third', { flairText: 'dune art' })];
  assert.equal(search(posts, 'dune art', { exact: true }).length >= 2, true);
  assert.deepEqual(search(posts, 'dune art', { exact: true, places: ['title'] }), ['dune art']);
  assert.deepEqual(search(posts, 'dune art', { exact: true, places: ['text'] }), ['other']);
  assert.deepEqual(search(posts, 'dune art', { exact: true, places: ['flair'] }), ['third']);
  assert.deepEqual(search(posts, 'dune art', { exact: true, places: ['title', 'text'] }), ['dune art', 'other']);
});

test('plus, minus, or', () => {
  const posts = [post('red cat'), post('red cats'), post('red dog'), post('blue cat')];
  // "red" may be missing, "cat" may not, nor be spelled in another way
  assert.deepEqual(search(posts, 'red +cat'), ['blue cat', 'red cat']);
  assert.deepEqual(search(posts, 'red +cat', { exact: true }), ['red cat']);
  assert.deepEqual(search(posts, 'red -dog', { exact: true }), ['red cat', 'red cats']);
  assert.deepEqual(search(posts, 'cat OR dog', { exact: true }), ['blue cat', 'red cat', 'red dog']);
  assert.equal(parseSearch('cat | dog').custom, true);
  assert.deepEqual(parseSearch('by:ann sub:r/art site:imgur.com').fields, ['author:ann', 'subreddit:art', 'site:imgur.com']);
});

test('score, comments and dates are conditions, not words', () => {
  const l: SearchLimits = {};
  for (const x of ['score:>1.5k', 'comments:<10', 'after:2025-06', 'before:2026']) assert.equal(readLimit(x, l), true);
  assert.equal(readLimit('score:high', l), false);
  assert.equal(l.minScore, 1501);
  assert.equal(l.maxComments, 9);
  assert.equal(withinLimits({ score: 2000, numComments: 3, createdUtc: new Date(2025, 8, 1).getTime() / 1000 }, l), true);
  assert.equal(withinLimits({ score: 2000, numComments: 3, createdUtc: new Date(2024, 8, 1).getTime() / 1000 }, l), false);
  assert.deepEqual(search([post('cat', { score: 5 }), post('cat two', { score: 500 })], 'cat score:>100'), ['cat two']);
  assert.ok(planSearch(parseSearch('score:>100'), { exact: false, sort: 'top', t: 'all' }).every((q) => q.q && !q.q.includes('score')));
});

test('exactly, with a place', () => {
  const p = parseSearch('dune art');
  assert.equal(matchesExactly(post('x', { selftext: 'dune art' }), p, false, { exact: true, places: ['title'] }), false);
});
