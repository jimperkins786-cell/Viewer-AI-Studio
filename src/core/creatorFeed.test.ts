import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { accountFromPosts, creatorPosts, isNewSince, mergeCreators, sameName, visitBefore, type CreatorFeed } from './creatorFeed';
import type { RedditPost } from './types';

const post = (id: string, createdUtc: number, origin?: 'redgifs', score = 0) =>
  ({ id, fullName: origin ? `rg_${id}` : `t3_${id}`, createdUtc, origin, score, author: 'ann', title: id }) as RedditPost;
const feed = (p: Partial<CreatorFeed>): CreatorFeed => ({
  user: 'ann', sort: 'new', reddit: [], redgifs: [], after: null, redgifsUser: 'ann', redgifsSure: true, redgifsTotal: 0,
  redgifsPage: 1, redgifsPages: 1, loaded: true, failed: false, loadedAt: 0, ...p,
});
const ids = (l: RedditPost[]) => l.map((p) => p.id).join(' ');

describe('creator pages', () => {
  it('mixes both sites by date', () => {
    assert.equal(ids(creatorPosts(feed({ reddit: [post('a', 9), post('b', 5)], redgifs: [post('x', 7, 'redgifs')] }), 'all')), 'a x b');
  });
  it('holds back posts that others could still come before', () => {
    const f = feed({ reddit: [post('a', 90), post('b', 80)], after: 'more', redgifs: [post('x', 85, 'redgifs'), post('y', 10, 'redgifs')] });
    assert.equal(ids(creatorPosts(f, 'all')), 'a x b');
    assert.equal(ids(creatorPosts(f, 'redgifs')), 'x y');
  });
  it('leaves out an account that may be someone else, until asked for', () => {
    const f = feed({ reddit: [post('a', 9)], redgifs: [post('x', 7, 'redgifs')], redgifsSure: false });
    assert.equal(ids(creatorPosts(f, 'all')), 'a');
    assert.equal(ids(creatorPosts(f, 'redgifs')), 'x');
  });
  it('sorts strictly by score descending when sorting by top across Reddit and RedGIFs', () => {
    const f = feed({
      sort: 'top',
      reddit: [post('pinned', 10, undefined, 50), post('r1', 2, undefined, 2700), post('r2', 1, undefined, 900)],
      redgifs: [post('rg1', 7, 'redgifs', 6300), post('rg2', 5, 'redgifs', 1400)],
    });
    assert.equal(ids(creatorPosts(f, 'all')), 'rg1 r1 rg2 r2 pinned');
  });
  it('recognises the account by the videos someone posts', () => {
    assert.equal(accountFromPosts('ann', ['annie', 'Annie', 'zed']), 'annie');
    assert.equal(accountFromPosts('ann', ['zed']), null);
    assert.equal(accountFromPosts('Ann_Lee', ['annlee']), 'annlee');
    assert.equal(accountFromPosts('ann', ['a', 'b', 'c']), null);
    assert.equal(sameName('ann_lee22', 'AnnLee'), true);
  });
  it('merges creators only as far back as all of them are known', () => {
    const a = feed({ reddit: [post('a', 90), post('b', 60)], after: 'more' });
    const b = feed({ user: 'bob', reddit: [post('c', 70), post('d', 20)] });
    assert.equal(ids(mergeCreators([a, b])), 'a c b');
  });
  it('keeps the earlier visit while the page is opened again', () => {
    assert.equal(visitBefore('Ann', { ann: 5000 }), 5000);
    assert.equal(visitBefore('ann', { ann: 99999 }), 5000);
    assert.equal(visitBefore('new', {}), null);
    assert.equal(isNewSince(post('a', 6), 5000), true);
    assert.equal(isNewSince(post('a', 4), 5000), false);
    assert.equal(isNewSince(post('a', 4), null), false);
  });
});
