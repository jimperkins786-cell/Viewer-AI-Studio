import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { closestLooks, lookPictureUrl, lookStrengths } from './lookMatch';
import { redgifsSearchUrl } from './redgifsPosts';

const unit = (...v: number[]) => {
  const length = Math.hypot(...v);
  return Float32Array.from(v, (x) => x / length);
};

describe('lookMatch', () => {
  /** Pictures that all share a lot, such as the results of one search, and differ in one direction each. */
  const pool = Array.from({ length: 12 }, (_, i) => unit(5, i % 3 === 0 ? 1 : 0, i % 3 === 1 ? 1 : 0, i % 3 === 2 ? 1 : 0));

  it('judges by what sets pictures apart from the rest, not by what they all share', () => {
    const close = closestLooks([unit(5, 1, 0, 0)], pool);
    assert.ok(close[0]! > 0.9);
    // Before the common part is taken out, this one is 0.96 too
    assert.ok(close[1]! < 0);
  });

  it('takes the closest of several starting posts', () => {
    const close = closestLooks([unit(5, 1, 0, 0), unit(5, 0, 1, 0)], pool);
    assert.ok(close[0]! > 0.9);
    assert.ok(close[1]! > 0.9);
    assert.ok(close[2]! < 0);
  });

  it('gives no answer for pictures that could not be read, or when there are too few to compare', () => {
    assert.equal(closestLooks([unit(5, 1, 0, 0)], [null, ...pool])[0], null);
    assert.deepEqual(closestLooks([unit(5, 1, 0, 0)], pool.slice(0, 4)), [null, null, null, null]);
    assert.deepEqual(closestLooks([], pool.slice(0, 1)), [null]);
  });

  it('pulls close pictures up, holds different ones back and leaves the typical ones alone', () => {
    const s = lookStrengths(new Map([['opposite', -0.6], ['other', -0.2], ['typical', 0], ['near', 0.3], ['twin', 0.9]]));
    assert.equal(s.get('opposite'), -0.5);
    assert.ok(s.get('other')! < 0 && s.get('other')! > -0.5);
    assert.equal(s.has('typical'), false);
    assert.ok(s.get('near')! > 0 && s.get('near')! < 1);
    assert.equal(s.get('twin'), 1);
  });

  it('leaves out pictures without an answer', () => {
    assert.equal(lookStrengths(new Map([['a', null]])).size, 0);
  });

  it('picks the smallest picture that is big enough, and no placeholder words', () => {
    const variants = [
      { url: 'https://preview.redd.it/a?width=1080', width: 1080, height: 1080 },
      { url: 'https://preview.redd.it/a?width=108', width: 108, height: 108 },
      { url: 'https://preview.redd.it/a?width=320', width: 320, height: 320 },
    ];
    assert.equal(lookPictureUrl({ imageVariants: variants, thumbnailUrl: 'https://x/t.jpg' }), 'https://preview.redd.it/a?width=320');
    assert.equal(lookPictureUrl({ imageVariants: variants }, 448), 'https://preview.redd.it/a?width=1080');
    assert.equal(lookPictureUrl({ thumbnailUrl: 'https://x/t.jpg' }), 'https://x/t.jpg');
    const gallery = [{ id: 'g', url: 'https://x/big.jpg', originalUrl: 'https://x/full.jpg', lowUrl: 'https://x/low.jpg', isAnimated: false, width: 900, height: 900 }];
    assert.equal(lookPictureUrl({ gallery, thumbnailUrl: 'https://x/t.jpg' }), 'https://x/low.jpg');
    assert.equal(lookPictureUrl({ thumbnailUrl: 'nsfw' }), undefined);
    assert.equal(lookPictureUrl({}), undefined);
  });
});

describe('RedGIFs orders', () => {
  const orderOf = (url: string) => new URL(url).searchParams.get('order');

  it('uses only orders that RedGIFs accepts for tags', () => {
    const accepted = ['top', 'top7', 'top28', 'latest', 'score', 'trending'];
    for (const order of ['best', 'new', 'top', 'trending'] as const) {
      assert.ok(accepted.includes(orderOf(redgifsSearchUrl({ tags: ['a'], order }))!), order);
    }
    assert.ok(accepted.includes(orderOf(redgifsSearchUrl({ tags: ['a'] }))!));
  });

  it('uses only orders that RedGIFs accepts for niches', () => {
    for (const order of ['best', 'new', 'top', 'trending'] as const) {
      assert.notEqual(orderOf(redgifsSearchUrl({ niche: 'some-niche', order })), 'trending');
    }
    assert.equal(orderOf(redgifsSearchUrl({ niche: 'some-niche', order: 'best' })), 'best');
  });
});
