import test from 'node:test';
import assert from 'node:assert/strict';
import {
  detectIsComic,
  extractImgurAlbumId,
  isSafeDownloadUrl,
  normalizeRedditPost,
  sanitizeExternalUrl,
} from './mediaResolver';

test('normalizeRedditPost inherits media from crosspost parent when child has none', () => {
  const post = normalizeRedditPost({
    id: 'child1',
    subreddit: 'design',
    author: 'crossposter',
    title: 'Crossposted build',
    permalink: '/r/design/comments/child1/',
    score: 120,
    crosspost_parent_list: [
      {
        subreddit: 'architecture',
        title: 'Original Pavilion',
        permalink: '/r/architecture/comments/parent1/',
        url: 'https://i.redd.it/pavilion.jpg',
        post_hint: 'image',
      },
    ],
  });

  assert.equal(post.mediaKind, 'image');
  assert.equal(post.imageUrl, 'https://i.redd.it/pavilion.jpg');
  assert.equal(post.crosspostParentSub, 'architecture');
  assert.equal(post.crosspostParentTitle, 'Original Pavilion');
});

test('external RedGIFs video takes priority over silent reddit_video_preview', () => {
  const post = normalizeRedditPost({
    id: 'rg1',
    subreddit: 'gifs',
    author: 'clipper',
    title: 'RedGIFs clip with audio',
    url: 'https://www.redgifs.com/watch/SwiftGoldenFox',
    preview: {
      reddit_video_preview: {
        fallback_url: 'https://v.redd.it/silentpreview/DASH_720.mp4',
        is_gif: true,
      },
    },
  });

  assert.equal(post.mediaKind, 'video');
  assert.equal(post.video?.redgifsId, 'swiftgoldenfox');
  assert.equal(post.video?.hasAudio, true);
});

test('gallery extraction preserves order and captions', () => {
  const post = normalizeRedditPost({
    id: 'gal1',
    subreddit: 'photography',
    is_gallery: true,
    gallery_data: {
      items: [
        { media_id: 'second', caption: 'Shot 2' },
        { media_id: 'first', caption: 'Shot 1' },
      ],
    },
    media_metadata: {
      first: { status: 'valid', s: { u: 'https://i.redd.it/1.jpg', x: 1600, y: 1200 } },
      second: { status: 'valid', s: { u: 'https://i.redd.it/2.jpg', x: 1600, y: 1200 } },
    },
  });

  assert.equal(post.mediaKind, 'gallery');
  assert.equal(post.gallery?.length, 2);
  assert.equal(post.gallery?.[0].id, 'second');
  assert.equal(post.gallery?.[0].caption, 'Shot 2');
});

test('comic auto-detection triggers on tall aspect ratios and comic subreddits, but not vertical GIF collections', () => {
  assert.equal(detectIsComic('pics', 800, 1400), true);
  assert.equal(detectIsComic('pics', 1600, 900), false);
  assert.equal(detectIsComic('comics', 1200, 900), true);
  assert.equal(
    detectIsComic('gifs', 720, 1280, [
      {
        id: 'g1',
        url: 'https://i.redd.it/g1.gif',
        originalUrl: 'https://i.redd.it/g1.gif',
        mp4Url: 'https://i.redd.it/g1.mp4',
        isAnimated: true,
        width: 720,
        height: 1280,
      },
    ]),
    false,
  );
});

test('sanitizeExternalUrl and isSafeDownloadUrl block javascript: and SSRF targets', () => {
  assert.equal(sanitizeExternalUrl('javascript:alert(1)'), null);
  assert.equal(sanitizeExternalUrl('data:text/html,<h1>x</h1>'), null);
  assert.equal(sanitizeExternalUrl('https://i.redd.it/ok.jpg'), 'https://i.redd.it/ok.jpg');

  assert.equal(isSafeDownloadUrl('https://i.redd.it/image.png'), true);
  assert.equal(isSafeDownloadUrl('https://i.imgur.com/abc.mp4'), true);
  assert.equal(isSafeDownloadUrl('http://127.0.0.1/secret'), false);
  assert.equal(isSafeDownloadUrl('http://169.254.169.254/latest/meta-data/'), false);
  assert.equal(isSafeDownloadUrl('https://evil.example.com/file.jpg'), false);
});

test('resolves Streamable, Vimeo, YouTube live, direct HLS, and Imgur webm videos cleanly', () => {
  const streamable = normalizeRedditPost({
    id: 'st1',
    subreddit: 'soccer',
    url: 'https://streamable.com/abc123',
  });
  assert.equal(streamable.mediaKind, 'video');
  assert.equal(streamable.video?.mp4Url, '/api/streamable-video/abc123');
  assert.equal(streamable.video?.hasAudio, true);

  const vimeo = normalizeRedditPost({
    id: 'vm1',
    subreddit: 'filmmakers',
    url: 'https://vimeo.com/987654321',
  });
  assert.equal(vimeo.mediaKind, 'embed');
  assert.equal(vimeo.embed?.provider, 'vimeo');

  const ytLive = normalizeRedditPost({
    id: 'yt1',
    subreddit: 'space',
    url: 'https://www.youtube.com/live/dQw4w9WgXcQ',
  });
  assert.equal(ytLive.mediaKind, 'embed');
  assert.equal(ytLive.embed?.provider, 'youtube');

  const hls = normalizeRedditPost({
    id: 'hls1',
    subreddit: 'videos',
    url: 'https://v.redd.it/xyz/HLSPlaylist.m3u8',
  });
  assert.equal(hls.mediaKind, 'video');
  assert.equal(hls.video?.hlsUrl, 'https://v.redd.it/xyz/HLSPlaylist.m3u8');

  const imgurWebm = normalizeRedditPost({
    id: 'im1',
    subreddit: 'gifs',
    url: 'https://i.imgur.com/sampleClip.webm',
  });
  assert.equal(imgurWebm.mediaKind, 'video');
  assert.equal(imgurWebm.video?.mp4Url, 'https://i.imgur.com/sampleClip.mp4');
});

test('resolves YouTube Shorts, timestamps, music.youtube.com, and attribution links', () => {
  const short = normalizeRedditPost({
    id: 'yts1',
    subreddit: 'videos',
    url: 'https://www.youtube.com/shorts/dQw4w9WgXcQ?feature=share',
  });
  assert.equal(short.mediaKind, 'embed');
  assert.equal(short.embed?.provider, 'youtube');
  assert.equal(short.embed?.videoId, 'dQw4w9WgXcQ');
  assert.equal(short.embed?.isPortrait, true);
  assert.ok(short.embed?.embedUrl.includes('playsinline=1'));

  const stamped = normalizeRedditPost({
    id: 'ytt1',
    subreddit: 'music',
    url: 'https://youtu.be/dQw4w9WgXcQ?t=1m35s',
  });
  assert.equal(stamped.mediaKind, 'embed');
  assert.equal(stamped.embed?.startSeconds, 95);
  assert.ok(stamped.embed?.embedUrl.includes('start=95'));

  const musicYt = normalizeRedditPost({
    id: 'ytm1',
    subreddit: 'listentothis',
    url: 'https://music.youtube.com/watch?v=dQw4w9WgXcQ',
  });
  assert.equal(musicYt.mediaKind, 'embed');
  assert.equal(musicYt.embed?.provider, 'youtube');
  assert.equal(musicYt.embed?.videoId, 'dQw4w9WgXcQ');

  const attrLink = normalizeRedditPost({
    id: 'yta1',
    subreddit: 'videos',
    url: 'https://www.youtube.com/attribution_link?a=abc&u=%2Fwatch%3Fv%3DdQw4w9WgXcQ%26t%3D42',
  });
  assert.equal(attrLink.mediaKind, 'embed');
  assert.equal(attrLink.embed?.videoId, 'dQw4w9WgXcQ');
  assert.equal(attrLink.embed?.startSeconds, 42);
});

test('resolves Twitch clips/VODs, TikTok, Dailymotion, Coub, Rumble, Kick, MKV, and bare v.redd.it', () => {
  const twitchClip = normalizeRedditPost({
    id: 'tw1',
    subreddit: 'livestreamfail',
    url: 'https://clips.twitch.tv/FunAgileClipName',
  });
  assert.equal(twitchClip.mediaKind, 'embed');
  assert.equal(twitchClip.embed?.provider, 'twitch');
  assert.ok(twitchClip.embed?.embedUrl.includes('clip=FunAgileClipName'));

  const twitchVod = normalizeRedditPost({
    id: 'tw2',
    subreddit: 'gaming',
    url: 'https://www.twitch.tv/videos/1234567890',
  });
  assert.equal(twitchVod.mediaKind, 'embed');
  assert.equal(twitchVod.embed?.provider, 'twitch');
  assert.ok(twitchVod.embed?.embedUrl.includes('video=1234567890'));

  const tiktok = normalizeRedditPost({
    id: 'tt1',
    subreddit: 'tiktokcringe',
    url: 'https://www.tiktok.com/@creator/video/7123456789012345678',
  });
  assert.equal(tiktok.mediaKind, 'embed');
  assert.equal(tiktok.embed?.provider, 'tiktok');
  assert.equal(tiktok.embed?.isPortrait, true);

  const dailymotion = normalizeRedditPost({
    id: 'dm1',
    subreddit: 'videos',
    url: 'https://dai.ly/x8abcde',
  });
  assert.equal(dailymotion.mediaKind, 'embed');
  assert.equal(dailymotion.embed?.provider, 'dailymotion');

  const coub = normalizeRedditPost({
    id: 'cb1',
    subreddit: 'gifs',
    url: 'https://coub.com/view/2ab3cd',
  });
  assert.equal(coub.mediaKind, 'embed');
  assert.equal(coub.embed?.provider, 'coub');

  const mkv = normalizeRedditPost({
    id: 'mkv1',
    subreddit: 'videos',
    url: 'https://cdn.example.com/clip.mkv',
  });
  assert.equal(mkv.mediaKind, 'video');
  assert.equal(mkv.video?.mp4Url, 'https://cdn.example.com/clip.mkv');
  assert.equal(mkv.video?.sourceUrl, 'https://cdn.example.com/clip.mkv');

  const bareVreddit = normalizeRedditPost({
    id: 'vr1',
    subreddit: 'videos',
    url: 'https://v.redd.it/abc123xyz',
  });
  assert.equal(bareVreddit.mediaKind, 'video');
  assert.equal(bareVreddit.video?.hlsUrl, 'https://v.redd.it/abc123xyz/HLSPlaylist.m3u8');
  assert.equal(bareVreddit.video?.mp4Url, 'https://v.redd.it/abc123xyz/DASH_720.mp4');
});

test('extracts safe HTTPS oembed iframes and rejects untrusted or non-HTTPS hosts', () => {
  const safeOembed = normalizeRedditPost({
    id: 'oe1',
    subreddit: 'videos',
    url: 'https://medal.tv/games/clip/12345',
    secure_media: {
      oembed: {
        provider_name: 'Medal.tv',
        html: '&lt;iframe src=&quot;https://medal.tv/clip/12345/embed&quot; width=&quot;640&quot; height=&quot;360&quot;&gt;&lt;/iframe&gt;',
        thumbnail_url: 'https://cdn.medal.tv/thumb.jpg',
      },
    },
  });
  assert.equal(safeOembed.mediaKind, 'embed');
  assert.equal(safeOembed.embed?.provider, 'oembed');
  assert.equal(safeOembed.embed?.embedUrl, 'https://medal.tv/clip/12345/embed');

  const unsafeOembed = normalizeRedditPost({
    id: 'oe2',
    subreddit: 'videos',
    url: 'https://evil.example.com/watch/1',
    secure_media: {
      oembed: {
        html: '<iframe src="https://evil.example.com/embed/1"></iframe>',
      },
    },
  });
  assert.equal(unsafeOembed.mediaKind, 'link');
});



test('unwraps nested crossposts and external media parents even when outer post has partial metadata', () => {
  const redgifsCrosspost = normalizeRedditPost({
    id: 'xp_rg',
    subreddit: 'clips',
    title: 'Crossposted RedGIFs clip',
    url: 'https://www.reddit.com/r/origsub/comments/og1/clip/',
    domain: 'reddit.com',
    // Partial outer secure_media without video that previously blocked parent unwrapping
    secure_media: { oembed: { provider_name: 'Reddit' } },
    crosspost_parent_list: [
      {
        id: 'og1',
        subreddit: 'origsub',
        url: 'https://www.redgifs.com/watch/FancyDancingFox-mobile',
        domain: 'redgifs.com',
      },
    ],
  });
  assert.equal(redgifsCrosspost.mediaKind, 'video');
  assert.equal(redgifsCrosspost.video?.redgifsId, 'fancydancingfox');
  assert.equal(redgifsCrosspost.crosspostParentSub, 'origsub');

  const nestedGalleryCrosspost = normalizeRedditPost({
    id: 'xp_gal',
    subreddit: 'art',
    title: 'Nested gallery crosspost',
    url: 'https://www.reddit.com/r/mid/comments/m1/post/',
    crosspost_parent_list: [
      {
        id: 'm1',
        subreddit: 'mid',
        crosspost_parent_list: [
          {
            id: 'root1',
            subreddit: 'comics',
            is_gallery: true,
            gallery_data: { items: [{ media_id: 'img1' }, { media_id: 'img2' }] },
            media_metadata: {
              img1: { status: 'valid', s: { u: 'https://i.redd.it/p1.png', x: 1000, y: 1000 } },
              img2: { status: 'valid', s: { u: 'https://i.redd.it/p2.png', x: 1000, y: 1000 } },
            },
          },
        ],
      },
    ],
  });
  assert.equal(nestedGalleryCrosspost.mediaKind, 'gallery');
  assert.equal(nestedGalleryCrosspost.gallery?.length, 2);
});

test('recovers Reddit galleries when media_metadata reports status=failed (e.g. 1y1x1u7)', () => {
  const withThumbExt = normalizeRedditPost({
    id: '1y1x1u7',
    subreddit: 'sex_comics',
    title: 'Comic with failed gallery metadata',
    url: 'https://www.reddit.com/gallery/1y1x1u7',
    is_gallery: true,
    thumbnail: 'https://preview.redd.it/xf5yqntbwy2i1.jpeg?width=140&auto=webp',
    gallery_data: {
      items: [
        { media_id: 'xf5yqntbwy2i1', is_deleted: false },
        { media_id: 'prgt1bxbwy2i1', is_deleted: false },
      ],
    },
    media_metadata: {
      xf5yqntbwy2i1: { status: 'failed' },
      prgt1bxbwy2i1: { status: 'failed' },
    },
  });

  assert.equal(withThumbExt.mediaKind, 'gallery');
  assert.equal(withThumbExt.gallery?.length, 2);
  assert.equal(withThumbExt.gallery?.[0].url, 'https://i.redd.it/xf5yqntbwy2i1.jpeg');
  assert.equal(withThumbExt.gallery?.[1].url, 'https://i.redd.it/prgt1bxbwy2i1.jpeg');
  assert.equal(withThumbExt.isComic, true);

  const withoutThumbExt = normalizeRedditPost({
    id: '1y1x1u7b',
    subreddit: 'sex_comics',
    title: 'NSFW thumbnail hides extension',
    url: 'https://www.reddit.com/gallery/1y1x1u7b',
    is_gallery: true,
    thumbnail: 'nsfw',
    gallery_data: {
      items: [{ media_id: 'xf5yqntbwy2i1', is_deleted: false }],
    },
    media_metadata: {
      xf5yqntbwy2i1: { status: 'failed' },
    },
  });

  assert.equal(withoutThumbExt.mediaKind, 'gallery');
  assert.equal(withoutThumbExt.gallery?.[0].url, '/api/reddit-gallery-image/xf5yqntbwy2i1');

  const deletedEntry = normalizeRedditPost({
    id: '1y1x1u7c',
    subreddit: 'sex_comics',
    is_gallery: true,
    gallery_data: {
      items: [{ media_id: 'xf5yqntbwy2i1', is_deleted: true }],
    },
    media_metadata: {
      xf5yqntbwy2i1: { status: 'failed' },
    },
  });
  assert.equal(deletedEntry.mediaKind, 'link');
});

test('extracts Imgur album IDs and promotes Imgur album posts with Reddit previews to native images (e.g. 10fvhfj)', () => {
  assert.equal(extractImgurAlbumId('https://imgur.com/a/OIpz43S'), 'OIpz43S');
  assert.equal(extractImgurAlbumId('https://m.imgur.com/gallery/beach-trip-AbC1234'), 'AbC1234');
  assert.equal(extractImgurAlbumId('https://imgur.com/single1'), null);

  const post = normalizeRedditPost({
    id: '10fvhfj',
    subreddit: 'CartoonPorn',
    title: 'NaughtyComix - The Dawsons Beach Trip',
    url: 'https://imgur.com/a/OIpz43S',
    preview: {
      images: [
        {
          source: {
            url: 'https://external-preview.redd.it/sample-1200.jpg?auto=webp',
            width: 1200,
            height: 630,
          },
          resolutions: [
            {
              url: 'https://external-preview.redd.it/sample-1080.jpg?width=1080',
              width: 1080,
              height: 567,
            },
          ],
        },
      ],
    },
  });

  assert.equal(post.mediaKind, 'image');
  assert.equal(post.imageUrl, 'https://external-preview.redd.it/sample-1080.jpg?width=1080');
  assert.equal(post.originalImageUrl, 'https://external-preview.redd.it/sample-1200.jpg?auto=webp');
});
