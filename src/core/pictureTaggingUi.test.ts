import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { describePictureTagEligibility, describePictureTagIndicator } from './pictureTaggingUi';
import type { RedditPost } from './types';

function makePost(overrides: Partial<RedditPost> = {}): RedditPost {
  return {
    id: 'p1',
    fullName: 't3_p1',
    subreddit: 'testsub',
    subredditPrefixed: 'r/testsub',
    author: 'alice',
    title: 'Sample post',
    selftext: '',
    url: 'https://i.redd.it/sample.jpg',
    permalink: '/r/testsub/comments/p1/sample',
    domain: 'i.redd.it',
    createdUtc: 1_700_000_000,
    score: 120,
    upvoteRatio: 0.95,
    numComments: 10,
    likes: 0,
    saved: false,
    hidden: false,
    over18: true,
    spoiler: false,
    stickied: false,
    mediaKind: 'image',
    isComic: false,
    ...overrides,
  };
}

describe('picture tagging status & eligibility indicator', () => {
  it('qualifies untagged adult posts and explains why SFW, tagged, or NSFW-hidden posts do not qualify', () => {
    const untaggedAdult = makePost({ over18: true });
    assert.deepEqual(describePictureTagEligibility([untaggedAdult], 'show'), {
      qualifies: true,
      note: null,
    });

    const sfwPost = makePost({ over18: false });
    const sfw = describePictureTagEligibility([sfwPost], 'show');
    assert.equal(sfw.qualifies, false);
    assert.match(sfw.note || '', /adult/i);

    const alreadyTagged = makePost({ over18: true, redgifsTags: ['dance'] });
    const tagged = describePictureTagEligibility([alreadyTagged], 'show');
    assert.equal(tagged.qualifies, false);
    assert.match(tagged.note || '', /already has tags/i);

    const hiddenNsfw = describePictureTagEligibility([untaggedAdult], 'hide');
    assert.equal(hiddenNsfw.qualifies, false);
    assert.match(hiddenNsfw.note || '', /hidden/i);

    const taggedFromPic = makePost({ over18: true, pictureTags: ['close up'] });
    assert.deepEqual(describePictureTagEligibility([taggedFromPic], 'show'), {
      qualifies: true,
      note: 'Tagged from picture',
    });
  });

  it('formats off, loading with percent, on, and failed states cleanly', () => {
    const seed = [makePost({ over18: true })];

    const off = describePictureTagIndicator({ state: 'off' }, seed, 'show');
    assert.equal(off.checked, false);
    assert.equal(off.label, 'Off');

    const loading = describePictureTagIndicator({ state: 'loading', percent: 42.6 }, seed, 'show');
    assert.equal(loading.checked, true);
    assert.equal(loading.label, 'Getting ready (43%)');

    const on = describePictureTagIndicator({ state: 'on' }, seed, 'show');
    assert.equal(on.checked, true);
    assert.equal(on.label, 'On');
    assert.equal(on.tone, 'ok');

    const failed = describePictureTagIndicator({ state: 'failed' }, seed, 'show');
    assert.equal(failed.checked, true);
    assert.equal(failed.label, 'Failed to start');
    assert.equal(failed.tone, 'error');
  });
});
