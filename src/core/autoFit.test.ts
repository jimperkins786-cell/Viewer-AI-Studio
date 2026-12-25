import test from 'node:test';
import assert from 'node:assert/strict';
import { autoFitStyles, postMediaAspect } from './autoFit';
import type { RedditPost } from './types';

test('aspect comes from the shown gallery slide, the video, or the image', () => {
  const gallery = [
    { width: 100, height: 200 },
    { width: 300, height: 100 },
  ];
  assert.equal(postMediaAspect({ gallery } as unknown as RedditPost, 1), 3);
  assert.equal(postMediaAspect({ video: { width: 1080, height: 1920 } } as RedditPost), 0.5625);
  assert.equal(postMediaAspect({ imageWidth: 400, imageHeight: 200 } as RedditPost), 2);
  assert.equal(postMediaAspect({} as RedditPost), null);
});

test('auto keeps media whole, width ignores height, height crops', () => {
  assert.equal(autoFitStyles('auto', 0.5625).crops, false);
  assert.match(autoFitStyles('auto', 0.5625).card.width, /0\.5625/);
  assert.equal(autoFitStyles('width', 0.2).media.maxHeight, undefined);
  assert.equal(autoFitStyles('height', 1.78).crops, true);
  assert.equal(autoFitStyles('auto', null).card.width, '100%');
});
