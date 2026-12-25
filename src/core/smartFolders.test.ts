import test from 'node:test';
import assert from 'node:assert/strict';
import { cleanRule, describeRule, isEmptyRule, matchesSmartFolder, ruleFromFilter } from './smartFolders';
import type { RedditPost } from './types';
import { clearVideoFacts, lacksVideoFacts, rememberVideoFacts } from './videoFacts';

const clip = (over: Partial<RedditPost>, video: object = {}): RedditPost =>
  ({
    id: 'x', fullName: 't3_x', subreddit: 'Clips', author: 'ann', title: 'A clip', domain: '', selftext: '', score: 5, over18: true,
    mediaKind: 'video', video: { hasAudio: true, isGif: false, ...video }, ...over,
  }) as RedditPost;

test('the example rule: saved, over 60 seconds, has sound', () => {
  const rule = { from: 'saved' as const, minSec: 60, sound: true };
  assert.equal(matchesSmartFolder(clip({}, { duration: 90 }), rule), true);
  assert.equal(matchesSmartFolder(clip({}, { duration: 30 }), rule), false);
  assert.equal(matchesSmartFolder(clip({}, { duration: 90, hasAudio: false }), rule), false);
  assert.equal(matchesSmartFolder(clip({ mediaKind: 'image', video: undefined }), rule), false);
  assert.equal(describeRule(rule), 'Saved posts over 1 min with sound');
});

test('RedGIFs videos count once their length and sound are looked up', () => {
  clearVideoFacts();
  const post = clip({}, { redgifsId: 'SomeId' });
  const rule = { from: 'saved' as const, minSec: 60, sound: true };
  assert.equal(lacksVideoFacts(post), true);
  assert.equal(matchesSmartFolder(post, rule), false);
  rememberVideoFacts('someid', { duration: 75, hasAudio: true, user: 'ann' });
  assert.equal(lacksVideoFacts(post), false);
  assert.equal(matchesSmartFolder(post, rule), true);
  rememberVideoFacts('someid', { duration: 75, hasAudio: false, user: 'ann' });
  assert.equal(matchesSmartFolder(post, rule), false);
  clearVideoFacts();
});

test('other parts of a rule, and turning the current filter into one', () => {
  const rule = { from: 'either' as const, subs: ['clips'], authors: ['Ann'], nsfw: 'only' as const, words: 'clip -cat' };
  assert.equal(matchesSmartFolder(clip({}), rule), true);
  assert.equal(matchesSmartFolder(clip({ title: 'cat clip' }), rule), false);
  assert.equal(matchesSmartFolder(clip({ subreddit: 'other' }), rule), false);
  assert.equal(isEmptyRule({ from: 'saved', type: 'all', subs: [] }), true);
  assert.deepEqual(cleanRule({ from: 'saved', words: ' x ', type: 'all', sound: false, flairs: [] }), { from: 'saved', words: 'x' });
  const base = { includeWords: '', excludeWords: '', mediaFilter: 'all' as const, minScore: 0 };
  assert.equal(ruleFromFilter(base, 'x'), null);
  assert.deepEqual(ruleFromFilter({ ...base, durationFilter: 'long', hasSoundOnly: true }, null), { from: 'saved', sound: true, minSec: 60 });
});
