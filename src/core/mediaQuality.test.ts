import test from 'node:test';
import assert from 'node:assert/strict';
import {
  computeHlsQualityConfig,
  resolveGalleryItemUrlForQuality,
  resolveImageUrlForQuality,
  resolveVideoMp4ForQuality,
} from './mediaQuality';

test('resolveImageUrlForQuality returns original for max, ~1080p for high, and ~480p for data-saver', () => {
  const post = {
    originalImageUrl: 'https://i.redd.it/full-4k.png',
    imageUrl: 'https://preview.redd.it/1080.jpg',
    thumbnailUrl: 'https://preview.redd.it/320.jpg',
    imageVariants: [
      { url: 'https://preview.redd.it/320.jpg', width: 320, height: 240 },
      { url: 'https://preview.redd.it/640.jpg', width: 640, height: 480 },
      { url: 'https://preview.redd.it/1080.jpg', width: 1080, height: 810 },
    ],
  };

  assert.equal(resolveImageUrlForQuality(post, 'max'), 'https://i.redd.it/full-4k.png');
  assert.equal(resolveImageUrlForQuality(post, 'high'), 'https://preview.redd.it/1080.jpg');
  assert.equal(resolveImageUrlForQuality(post, 'data-saver'), 'https://preview.redd.it/640.jpg');
});

test('resolveImageUrlForQuality rewrites Imgur direct images when preview variants are absent', () => {
  const post = {
    originalImageUrl: 'https://i.imgur.com/abc1234.jpg',
    imageUrl: 'https://i.imgur.com/abc1234.jpg',
  };

  assert.equal(resolveImageUrlForQuality(post, 'max'), 'https://i.imgur.com/abc1234.jpg');
  assert.equal(resolveImageUrlForQuality(post, 'high'), 'https://i.imgur.com/abc1234h.jpg');
  assert.equal(resolveImageUrlForQuality(post, 'data-saver'), 'https://i.imgur.com/abc1234l.jpg');
});

test('resolveGalleryItemUrlForQuality picks original, balanced, and lowUrl variants cleanly', () => {
  const item = {
    originalUrl: 'https://i.redd.it/slide-orig.png',
    url: 'https://preview.redd.it/slide-1080.jpg',
    lowUrl: 'https://preview.redd.it/slide-480.jpg',
  };

  assert.equal(resolveGalleryItemUrlForQuality(item, 'max'), 'https://i.redd.it/slide-orig.png');
  assert.equal(resolveGalleryItemUrlForQuality(item, 'high'), 'https://preview.redd.it/slide-1080.jpg');
  assert.equal(resolveGalleryItemUrlForQuality(item, 'data-saver'), 'https://preview.redd.it/slide-480.jpg');
});

test('resolveVideoMp4ForQuality requests real SD/HD streams for RedGIFs, Streamable, and v.redd.it', () => {
  assert.equal(
    resolveVideoMp4ForQuality({ mp4Url: '/api/redgifs-video/testclip' }, 'max'),
    '/api/redgifs-video/testclip?quality=hd',
  );
  assert.equal(
    resolveVideoMp4ForQuality({ mp4Url: '/api/redgifs-video/testclip' }, 'data-saver'),
    '/api/redgifs-video/testclip?quality=sd',
  );
  assert.equal(
    resolveVideoMp4ForQuality({ mp4Url: 'https://v.redd.it/abc123/DASH_1080.mp4' }, 'max'),
    'https://v.redd.it/abc123/DASH_1080.mp4',
  );
  assert.equal(
    resolveVideoMp4ForQuality({ mp4Url: 'https://v.redd.it/abc123/DASH_1080.mp4' }, 'high'),
    'https://v.redd.it/abc123/DASH_720.mp4',
  );
  assert.equal(
    resolveVideoMp4ForQuality({ mp4Url: 'https://v.redd.it/abc123/DASH_1080.mp4' }, 'data-saver'),
    'https://v.redd.it/abc123/DASH_360.mp4',
  );
});

test('computeHlsQualityConfig maps max, high, and data-saver to real HLS level indices', () => {
  const levels = [
    { height: 240, bitrate: 300_000 },
    { height: 480, bitrate: 800_000 },
    { height: 720, bitrate: 2_000_000 },
    { height: 1080, bitrate: 5_000_000 },
  ];

  assert.deepEqual(computeHlsQualityConfig(levels, 'max'), {
    startLevel: 3,
    autoLevelCapping: -1,
    targetLevel: 3,
  });
  assert.deepEqual(computeHlsQualityConfig(levels, 'high'), {
    startLevel: 2,
    autoLevelCapping: 2,
    targetLevel: 2,
  });
  assert.deepEqual(computeHlsQualityConfig(levels, 'data-saver'), {
    startLevel: 1,
    autoLevelCapping: 1,
    targetLevel: 1,
  });
});
