import test from 'node:test';
import assert from 'node:assert/strict';
import { commentAuthor, excerptOf, flattenThread, orderComments, planThreads, readCommentList } from './commentSearch';
import { parseSearch } from './smartSearch';
import type { CommentNode, FoundComment, RedditPost } from './types';

let n = 0;
const comment = (body: string, over: Partial<FoundComment> = {}): FoundComment => {
  n += 1;
  return { id: `c${n}`, fullName: `t1_c${n}`, author: 'ann', body, score: 5, createdUtc: 1000, replies: 0, subreddit: 'x', over18: false, postFullName: 't3_p', postTitle: 'Post', postPermalink: '/r/x/comments/p/post/', ...over };
};
const find = (list: FoundComment[], text: string, over = {}) =>
  orderComments(list, parseSearch(text), { exact: false, sort: 'relevance', ...over }).map((c) => c.body).sort();

test('comments follow the same rules as posts', () => {
  const list = [comment('Omni-Man is strong'), comment('I like omniman'), comment('nothing here')];
  assert.deepEqual(find(list, 'omniman'), ['I like omniman', 'Omni-Man is strong']);
  assert.deepEqual(find(list, 'omniman', { exact: true }), ['I like omniman']);
  assert.deepEqual(find(list, 'omniman -like'), ['Omni-Man is strong']);
  assert.deepEqual(find(list, 'omnimam'), ['I like omniman', 'Omni-Man is strong']);
});

test('author, score and age apply to the comment', () => {
  const list = [comment('good cat', { author: 'Bob', score: 500 }), comment('good cat two', { score: 1 }), comment('good cat old', { createdUtc: 1 })];
  assert.deepEqual(find(list, 'cat author:bob'), ['good cat']);
  assert.deepEqual(find(list, 'cat score:>100'), ['good cat']);
  assert.deepEqual(find(list, 'cat', { since: 500 }), ['good cat', 'good cat two']);
  assert.equal(commentAuthor(parseSearch('cat by:u/Bob')), 'bob');
});

test('which discussions to read', () => {
  const asks = planThreads(parseSearch('red cat -dog author:ann sub:art'), 'year');
  assert.equal(asks[0].q, 'red cat subreddit:art');
  assert.ok(asks.some((a) => a.q.includes('red OR cat')));
});

test('a discussion becomes one list, without deleted comments', () => {
  const node = (id: string, body: string, replies: CommentNode[] = []) => ({ id, fullName: `t1_${id}`, author: 'a', body, score: 1, createdUtc: 1, replies, depth: 0 }) as unknown as CommentNode;
  const out = flattenThread({ fullName: 't3_p', title: 'T', subreddit: 'x', permalink: '/p/', over18: false } as RedditPost, [node('1', 'one', [node('2', '[deleted]', [node('3', 'three')])])]);
  assert.deepEqual(out.map((c) => c.id), ['1', '3']);
});

test('the excerpt shows and marks the found word, also in another spelling', () => {
  const parts = excerptOf(`${'filler words '.repeat(80)}and then Omni-Man came by. ${'more words '.repeat(80)}`, parseSearch('omniman'));
  assert.deepEqual(parts.filter((x) => x.hit).map((x) => x.text), ['Omni-Man']);
  assert.ok(parts.map((x) => x.text).join('').length < 420);
});

test('one page of newest comments', async () => {
  let asked = '';
  const res = await readCommentList({ subs: ['A', 'b'] }, async (path) => {
    asked = path;
    return { data: { after: 't1_z', children: [{ kind: 't1', data: { id: 'q', body: 'a &amp; b', author: 'x', link_id: 't3_1', link_title: 'T', link_permalink: 'https://www.reddit.com/r/a/comments/1/t/' } }, { kind: 't1', data: { id: 'r', body: '[removed]' } }] } };
  });
  assert.ok(asked.startsWith('/r/a+b/comments?'));
  assert.equal(res.after, 't1_z');
  assert.deepEqual(res.comments.map((c) => [c.body, c.postPermalink]), [['a & b', '/r/a/comments/1/t/']]);
});
