import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildFilterSupplementQuery,
  hasActivePostFilter,
  isComicPost,
  isVisualMediaPreset,
  mapFeedSortToSearchSort,
  matchesMediaTypes,
  matchesPostFilter,
  parseKeywordQuery,
  toggleMediaTypeToken,
  VISUAL_MEDIA_TYPES,
} from './postFilter';
import type { RedditPost } from './types';

function makePost(overrides: Partial<RedditPost>): RedditPost {
  return {
    id: 'p1',
    fullName: 't3_p1',
    subreddit: 'pics',
    subredditPrefixed: 'r/pics',
    author: 'user1',
    title: 'Default title',
    selftext: '',
    permalink: '/r/pics/comments/p1/',
    url: 'https://i.redd.it/p1.jpg',
    domain: 'i.redd.it',
    score: 150,
    upvoteRatio: 0.95,
    numComments: 12,
    createdUtc: 1700000000,
    over18: false,
    spoiler: false,
    stickied: false,
    mediaKind: 'image',
    isComic: false,
    likes: 0,
    saved: false,
    hidden: false,
    ...overrides,
  };
}

test('parseKeywordQuery handles AND terms, comma/OR alternatives, quoted phrases, and -exclusions', () => {
  const q1 = parseKeywordQuery('comic, webtoon -repost', 'meta');
  assert.deepEqual(q1.includeGroups, [['comic'], ['webtoon']]);
  assert.deepEqual(q1.excludeTerms, ['meta', 'repost']);

  const q2 = parseKeywordQuery('"dark souls" art OR boss');
  assert.deepEqual(q2.includeGroups, [['dark souls', 'art'], ['boss']]);
});

test('matchesPostFilter matches partial title words, flairs, exclusions, and min score accurately', () => {
  const comicPost = makePost({
    title: 'My new OC Webcomic about cats [Part 1]',
    flairText: 'OC Comic',
    score: 520,
  });
  const photoPost = makePost({
    title: 'Sunset over the Pacific',
    score: 80,
  });
  const repostComic = makePost({
    title: 'Classic comic repost from 2019',
    score: 900,
  });

  const criteria = {
    includeWords: 'comic -repost',
    excludeWords: '',
    mediaFilter: 'all' as const,
    minScore: 100,
  };

  assert.equal(matchesPostFilter(comicPost, criteria), true);
  assert.equal(matchesPostFilter(photoPost, criteria), false);
  assert.equal(matchesPostFilter(repostComic, criteria), false);
});

test('isComicPost detects landscape comics by title/flair/subreddit as well as tall comic strips', () => {
  assert.equal(isComicPost(makePost({ title: '4-panel comic I drew today', isComic: false })), true);
  assert.equal(isComicPost(makePost({ subreddit: 'comics', title: 'Monday mood', isComic: false })), true);
  assert.equal(isComicPost(makePost({ flairText: 'Webcomic', title: 'Episode 4', isComic: false })), true);
  assert.equal(isComicPost(makePost({ subreddit: 'earthporn', title: 'Yosemite Valley', isComic: false })), false);
});

test('hasActivePostFilter, buildFilterSupplementQuery, and mapFeedSortToSearchSort behave predictably', () => {
  assert.equal(
    hasActivePostFilter({ includeWords: '', excludeWords: '', mediaFilter: 'all', minScore: 0 }),
    false,
  );
  assert.equal(
    hasActivePostFilter({ includeWords: 'comic', excludeWords: '', mediaFilter: 'all', minScore: 0 }),
    true,
  );
  assert.equal(
    buildFilterSupplementQuery({ includeWords: 'comic, manga', excludeWords: '', mediaFilter: 'all', minScore: 0 }),
    'comic OR manga',
  );
  assert.equal(
    buildFilterSupplementQuery({ includeWords: '', excludeWords: '', mediaFilter: 'comics', minScore: 0 }),
    'comic OR comics OR webcomic OR strip',
  );
  assert.equal(mapFeedSortToSearchSort('new'), 'new');
  assert.equal(mapFeedSortToSearchSort('top'), 'top');
  assert.equal(mapFeedSortToSearchSort('hot'), 'hot');
});

test('combinable multi-media types filter gifs + photos + videos independently and accurately', () => {
  const photo = makePost({ mediaKind: 'image' });
  const gif = makePost({ mediaKind: 'gif' });
  const silentMp4Gif = makePost({ mediaKind: 'video', video: { isGif: true, hasAudio: false } as any });
  const video = makePost({ mediaKind: 'video', video: { isGif: false, hasAudio: true } as any });
  const gallery = makePost({ mediaKind: 'gallery' });
  const text = makePost({ mediaKind: 'self' });

  const combo = ['gifs', 'photos', 'videos'] as const;
  assert.equal(matchesMediaTypes(photo, combo), true);
  assert.equal(matchesMediaTypes(gif, combo), true);
  assert.equal(matchesMediaTypes(silentMp4Gif, combo), true);
  assert.equal(matchesMediaTypes(video, combo), true);
  assert.equal(matchesMediaTypes(gallery, combo), false);
  assert.equal(matchesMediaTypes(text, combo), false);

  // GIFs-only should match animated GIFs & silent GIF-videos, not sound videos
  assert.equal(matchesMediaTypes(gif, ['gifs']), true);
  assert.equal(matchesMediaTypes(silentMp4Gif, ['gifs']), true);
  assert.equal(matchesMediaTypes(video, ['gifs']), false);

  // Toggling all 6 tokens collapses back to [] ("All")
  let tokens = toggleMediaTypeToken([], 'photos');
  tokens = toggleMediaTypeToken(tokens, 'gifs');
  assert.deepEqual(tokens, ['photos', 'gifs']);
  assert.equal(isVisualMediaPreset(VISUAL_MEDIA_TYPES), true);
  assert.equal(isVisualMediaPreset(['photos', 'gifs']), false);
});

test('excludedFlairs hides posts with excluded flairs even when other filters match', () => {
  const meme = makePost({ flairText: ':lol: Meme' });
  const art = makePost({ flairText: 'Fan Art' });
  const criteria = {
    includeWords: '',
    excludeWords: '',
    mediaFilter: 'all' as const,
    minScore: 0,
    excludedFlairs: ['Meme'],
  };
  assert.equal(hasActivePostFilter(criteria), true);
  assert.equal(matchesPostFilter(meme, criteria), false);
  assert.equal(matchesPostFilter(art, criteria), true);
});
