import test from 'node:test';
import assert from 'node:assert/strict';
import { collectFlairs, fetchFlairsOfSub, flairKey, groupPostsByFlair } from './flairs';
import { buildFilterSupplementQuery, hasActivePostFilter, matchesPostFilter } from './postFilter';
import type { PostFilterCriteria } from './postFilter';
import type { RedditPost } from './types';

const post = (x: Partial<RedditPost>) =>
  ({ title: 't', subreddit: 's', author: 'a', domain: 'd', score: 1, mediaKind: 'image', ...x }) as RedditPost;
const crit = (x: Partial<PostFilterCriteria>): PostFilterCriteria => ({
  includeWords: '',
  excludeWords: '',
  mediaFilter: 'all',
  minScore: 0,
  ...x,
});

test('spellings of one flair are joined under the name the sub gave it', () => {
  const out = collectFlairs(
    [
      { flairText: 'Photos', subreddit: 'pics' },
      { flairText: 'photos', subreddit: 'earthporn' },
      { flairText: 'Photos', subreddit: 'pics' },
      { flairText: ':cat: Meme', subreddit: 'memes' },
      {},
    ],
    [{ raw: 'Guide', count: 0 }, { raw: 'meme', count: 0 }],
  );
  assert.deepEqual(out.map((f) => [f.label, f.count]), [['Photos', 3], ['meme', 1], ['Guide', 0]]);
  assert.deepEqual(out[0].subs, ['pics', 'earthporn']);
  assert.equal(out[1].raw, 'meme');
  assert.equal(flairKey(':x:'), ':x:');
});

test('a sub without a flair box still gets the flairs on its posts, each post counted once', async () => {
  const out = await fetchFlairsOfSub('s', async (path) => {
    if (path.includes('widgets')) throw new Error('403');
    return { data: { children: [{ data: { name: 't3_1', link_flair_text: 'OC' } }, { data: { name: 't3_2', link_flair_text: null } }] } };
  });
  assert.deepEqual(out.map((f) => [f.raw, f.count]), [['OC', 1]]);
});

test('several flairs match any of them, and rating can be only NSFW or none', () => {
  const c = crit({ flairs: ['Photos', ':cat: Meme'] });
  assert.ok(matchesPostFilter(post({ flairText: 'photos' }), c));
  assert.ok(matchesPostFilter(post({ flairText: 'Meme' }), c));
  assert.ok(!matchesPostFilter(post({ flairText: 'Guide' }), c));
  assert.ok(!matchesPostFilter(post({}), c));
  assert.ok(matchesPostFilter(post({ over18: true }), crit({ nsfwFilter: 'only' })));
  assert.ok(!matchesPostFilter(post({ over18: false }), crit({ nsfwFilter: 'only' })));
  assert.ok(!matchesPostFilter(post({ over18: true }), crit({ nsfwFilter: 'sfw' })));
  assert.ok(hasActivePostFilter(c) && !hasActivePostFilter(crit({ flairs: [], nsfwFilter: 'all' })));
});

test('the search for more matches asks Reddit for the same thing', () => {
  assert.equal(
    buildFilterSupplementQuery(crit({ includeWords: 'cat, dog', flairs: ['A', 'B'], nsfwFilter: 'only' })),
    '(cat OR dog) AND (flair_name:"A" OR flair_name:"B") AND nsfw:yes',
  );
  assert.equal(buildFilterSupplementQuery(crit({ flairs: ['A'] })), 'flair_name:"A"');
  assert.equal(buildFilterSupplementQuery(crit({ nsfwFilter: 'sfw' })), null);
});

test('groupPostsByFlair groups by normalized flair, largest first, with No flair at the end', () => {
  const posts = [
    post({ id: '1', flairText: 'OC' }),
    post({ id: '2' }),
    post({ id: '3', flairText: ':star: Meme' }),
    post({ id: '4', flairText: 'meme' }),
    post({ id: '5', flairText: 'Meme' }),
  ];
  const groups = groupPostsByFlair(posts);
  assert.deepEqual(
    groups.map((g) => [g.key, g.posts.length]),
    [
      ['meme', 3],
      ['oc', 1],
      ['__unflaired__', 1],
    ],
  );
  assert.equal(groups[2].label, 'No flair');
});
