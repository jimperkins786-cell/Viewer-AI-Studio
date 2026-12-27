import test from 'node:test';
import assert from 'node:assert/strict';
import { buildSearchPlan, DEFAULT_SUGGEST_OPTIONS, emptyFeedback, extractContentProfile, hasTag, isTagFuzzy, rankCandidates, type SuggestOptions } from './similarityEngine';
import type { RedditPost } from './types';

let n = 0;
const make = (title: string, tags: string[] = [], over: Partial<RedditPost> = {}): RedditPost =>
  ({ id: `k${(n += 1)}`, fullName: `t3_k${n}`, subreddit: `sub${n}`, author: `a${n}`, title, selftext: '', url: `https://i.redd.it/${n}.jpg`, permalink: `/r/sub${n}/comments/k${n}/x/`, score: 500, numComments: 3, createdUtc: 1, over18: false, redgifsTags: tags, ...over }) as RedditPost;
const seed = extractContentProfile(make('seed', ['landscape', 'mountain', 'sunset']));
const rank = (pool: RedditPost[], over: Partial<SuggestOptions>) =>
  rankCandidates(pool, seed, { ...DEFAULT_SUGGEST_OPTIONS, ...over }, emptyFeedback(), new Set()).map((r) => r.post.title);

test('nice to have: such posts come first and the others stay', () => {
  const pool = [make('plain', ['landscape', 'mountain']), make('castle walls', ['landscape'])];
  assert.deepEqual(rank(pool, {}), ['plain', 'castle walls']);
  assert.deepEqual(rank(pool, { tagRules: { castle: 'like' } }), ['castle walls', 'plain']);
  assert.deepEqual(rank(pool, { tagRules: { castle: 'must' } }), ['castle walls']);
  assert.deepEqual(rank(pool, { tagRules: { castle: 'avoid' } }), ['plain']);
});

test('fuzzy tags count dashes, underscores, capitals, forms and slips', () => {
  const tags = new Set<string>();
  for (const text of ['omni-man', 'omni man', 'omnimam', 'omniman']) assert.equal(hasTag('omniman', tags, text, true), true, text);
  assert.equal(hasTag('omniman', tags, 'omni-man', false), false);
  assert.equal(hasTag('castle', new Set(['castles']), '', true), true);
  assert.equal(hasTag('art', tags, 'party time', false), false);
  assert.equal(hasTag('art', tags, 'party time', true), false);
  assert.equal(hasTag('art', tags, 'my arts', true), true);
});

test('one tag can differ from the rest', () => {
  assert.equal(isTagFuzzy({}, 'x'), true);
  assert.equal(isTagFuzzy({ fuzzyTags: false, fuzzyByTag: { x: true } }, 'x'), true);
  const pool = [make('Omni-Man wins'), make('omniman wins')];
  assert.equal(rank(pool, { tagRules: { omniman: 'must' } }).length, 2);
  assert.deepEqual(rank(pool, { tagRules: { omniman: 'must' }, fuzzyByTag: { omniman: false } }), ['omniman wins']);
});

test('Reddit is asked for the tags that are nice to have, in their spellings', () => {
  const plan = buildSearchPlan(seed, { ...DEFAULT_SUGGEST_OPTIONS, tagRules: { 'omni man': 'like' } });
  assert.ok(plan.redditQueries[0].includes('omni man'));
  assert.deepEqual(plan.redditSpellings, ['("omni man" OR omniman)']);
});
