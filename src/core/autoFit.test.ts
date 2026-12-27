import test from 'node:test';
import assert from 'node:assert/strict';
import {
  DEFAULT_AUTOFIT_MARGIN_PX,
  MAX_AUTOFIT_MARGIN_PX,
  MIN_AUTOFIT_MARGIN_PX,
  autoFitStyles,
  clampAutoFitMargin,
  postMediaAspect,
} from './autoFit';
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

test('auto keeps media whole, width ignores height, height crops, stretch fills both', () => {
  const autoPortrait = autoFitStyles('auto', 0.5625, 0);
  assert.equal(autoPortrait.crops, false);
  assert.equal(autoPortrait.stretches, false);
  assert.match(autoPortrait.card.width, /0\.5625/);
  assert.match(autoPortrait.card.width, /^min\(100%/);

  assert.equal(autoFitStyles('width', 0.2, 0).media.maxHeight, undefined);
  assert.equal(autoFitStyles('width', 0.2, 0).card.width, '100%');

  const heightLandscape = autoFitStyles('height', 1.78, 0);
  assert.equal(heightLandscape.crops, true);
  assert.equal(heightLandscape.stretches, false);

  const stretchPortrait = autoFitStyles('stretch', 0.5625, 0);
  assert.equal(stretchPortrait.stretches, true);
  assert.equal(stretchPortrait.crops, false);
  assert.equal(stretchPortrait.card.width, '100%');
  assert.equal(stretchPortrait.media.width, '100%');
  assert.equal(stretchPortrait.media.height, 'calc(100dvh - var(--autofit-chrome))');

  assert.equal(autoFitStyles('auto', null, 0).card.width, '100%');
});

test('outer screen border margin scales cleanly from 0px edge-to-edge to 96px framed', () => {
  assert.equal(clampAutoFitMargin(undefined), DEFAULT_AUTOFIT_MARGIN_PX);
  assert.equal(clampAutoFitMargin(-10), MIN_AUTOFIT_MARGIN_PX);
  assert.equal(clampAutoFitMargin(999), MAX_AUTOFIT_MARGIN_PX);

  const buffered = autoFitStyles('auto', 1.7778, 24);
  assert.match(buffered.card.width, /calc\(100% - 48px\)/);
  assert.match(buffered.card.width, /- 48px\)/);

  const stretchBuffered = autoFitStyles('stretch', 0.75, 32);
  assert.equal(stretchBuffered.card.width, 'calc(100% - 64px)');
  assert.equal(stretchBuffered.media.height, 'calc(100dvh - var(--autofit-chrome) - 64px)');
  assert.equal(stretchBuffered.stretches, true);
});
