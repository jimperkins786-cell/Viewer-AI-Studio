import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { createLibrarySearch } from './librarySearch';
import type { RedditPost, SavedFolder } from './types';

const posts = [
  { fullName: 't3_a', title: 'Old houses in Porto', author: 'SunnyAnn', subreddit: 'Architecture', selftext: '' },
  { fullName: 't3_b', title: 'A lady dancing', author: 'bob', subreddit: 'dance', selftext: '', flairText: 'OC' },
  { fullName: 't3_c', title: 'Space Needle at night', author: 'eve', subreddit: 'pics', selftext: 'shot on film' },
] as unknown as RedditPost[];
const folders = [{ id: 'f', name: 'Travel plans', postIds: ['t3_c'] }] as unknown as SavedFolder[];
const find = (q: string) => {
  const fits = createLibrarySearch(q, folders, { bob: { label: 'favourite', color: 'sage', updatedAt: 1 } });
  return fits ? posts.filter(fits).map((p) => p.fullName.slice(3)).join('') : null;
};

describe('searching the library', () => {
  it('finds title, creator, subreddit, flair, tag, folder and text', () => {
    assert.deepEqual(['porto', 'sunny', 'r/architecture', 'u/bob', 'oc', 'favourite', 'travel', 'film'].map(find), ['a', 'a', 'a', 'b', 'b', 'b', 'c', 'c']);
  });
  it('needs every word, in any place', () => {
    assert.equal(find('ann porto'), 'a');
    assert.equal(find('ann night'), '');
  });
  it('knows other forms and words with the same meaning', () => {
    assert.equal(find('house'), 'a');
    assert.equal(find('dance woman'), 'b');
  });
  it('takes quotes with their capitals, and a minus', () => {
    assert.equal(find('"Space Needle"'), 'c');
    assert.equal(find('"space needle"'), '');
    assert.equal(find('-porto -space'), 'b');
    assert.equal(find('  '), null);
  });
});
