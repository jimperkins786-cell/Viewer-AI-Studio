import assert from 'node:assert/strict';
import test from 'node:test';
import { likelyRedgifsUser, mergeCreatorPosts, readRedgifsPage, redgifsToPost } from './redgifsPosts';
import type { RedditPost } from './types';

const raw = { gifs: [
  { id: 'BlueKettle', createDate: 200, duration: 12.5, hasAudio: true, width: 10, height: 20, likes: 5, tags: ['Kettle', 'Tea'], type: 1, userName: 'maker', urls: { hd: 'h', sd: 's', poster: 'p' } },
  { id: 'gone', createDate: 1, userName: 'maker', urls: {} },
], page: 1, pages: 3, total: 90 };

test('reads a page and turns it into posts the app can show', () => {
  const page = readRedgifsPage(raw);
  assert.equal(page.items.length, 1);
  const post = redgifsToPost(page.items[0], 'Maker', false);
  assert.deepEqual([post.id, post.title, post.video?.duration, post.origin], ['rg_bluekettle', 'Kettle, Tea', 12.5, 'redgifs']);
  assert.equal(redgifsToPost(page.items[0], 'Maker', true).video?.mp4Url, undefined);
  assert.deepEqual(readRedgifsPage(null).items, []);
});

test('a video that is already in a Reddit post is shown once, and dates are mixed', () => {
  const [item] = readRedgifsPage(raw).items;
  const reddit = (id: string, createdUtc: number, redgifsId?: string) =>
    ({ id, fullName: `t3_${id}`, createdUtc, video: redgifsId ? { redgifsId } : undefined }) as RedditPost;
  const own = redgifsToPost(item, 'x', false);
  assert.deepEqual(mergeCreatorPosts([reddit('a', 300), reddit('b', 100)], [own], true).map((p) => p.id), ['a', 'rg_bluekettle', 'b']);
  assert.deepEqual(mergeCreatorPosts([reddit('a', 300, 'BlueKettle')], [own], true).map((p) => p.id), ['a']);
});

test('only a clear majority counts as the own account', () => {
  assert.equal(likelyRedgifsUser(['Me', 'me', 'other', undefined]), 'me');
  assert.equal(likelyRedgifsUser(['a', 'b', 'c']), null);
  assert.equal(likelyRedgifsUser([]), null);
});
