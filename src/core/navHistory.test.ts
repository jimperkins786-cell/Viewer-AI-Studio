import test from 'node:test';
import assert from 'node:assert/strict';
import {
  formatNavEntryLabel,
  popNavEntry,
  pushNavEntry,
  type NavEntry,
} from './navHistory';

test('pushNavEntry and popNavEntry preserve multi-subreddit browsing chains in LIFO order', () => {
  let stack: NavEntry[] = [];
  stack = pushNavEntry(stack, { kind: 'feed', feedId: 'feed-visual', subreddit: null, label: 'Visual Discovery' });
  stack = pushNavEntry(stack, { kind: 'feed', feedId: 'feed-visual', subreddit: 'architecture', label: 'r/architecture', scrollTop: 320 });
  stack = pushNavEntry(stack, { kind: 'feed', feedId: 'feed-visual', subreddit: 'space', label: 'r/space', scrollTop: 140 });
  stack = pushNavEntry(stack, { kind: 'feed', feedId: 'feed-visual', subreddit: 'comics', label: 'r/comics', scrollTop: 500 });

  assert.equal(stack.length, 4);

  const step1 = popNavEntry(stack);
  assert.equal(step1.previous?.kind, 'feed');
  if (step1.previous?.kind === 'feed') {
    assert.equal(step1.previous.subreddit, 'comics');
    assert.equal(step1.previous.scrollTop, 500);
  }

  const step2 = popNavEntry(step1.nextStack);
  if (step2.previous?.kind === 'feed') {
    assert.equal(step2.previous.subreddit, 'space');
  }

  const step3 = popNavEntry(step2.nextStack);
  if (step3.previous?.kind === 'feed') {
    assert.equal(step3.previous.subreddit, 'architecture');
  }

  const step4 = popNavEntry(step3.nextStack);
  if (step4.previous?.kind === 'feed') {
    assert.equal(step4.previous.subreddit, null);
    assert.equal(step4.previous.label, 'Visual Discovery');
  }
  assert.equal(step4.nextStack.length, 0);
});

test('pushNavEntry deduplicates consecutive identical entries and enforces max depth', () => {
  let stack: NavEntry[] = [];
  stack = pushNavEntry(stack, { kind: 'feed', feedId: 'f1', subreddit: 'space', label: 'r/space', scrollTop: 10 });
  stack = pushNavEntry(stack, { kind: 'feed', feedId: 'f1', subreddit: 'Space', label: 'r/space', scrollTop: 450 });
  assert.equal(stack.length, 1);
  assert.equal(stack[0].scrollTop, 450);

  for (let i = 0; i < 20; i += 1) {
    stack = pushNavEntry(
      stack,
      { kind: 'feed', feedId: 'f1', subreddit: `sub${i}`, label: `r/sub${i}` },
      10,
    );
  }
  assert.equal(stack.length, 10);
  assert.equal(stack[stack.length - 1].label, 'r/sub19');
});

test('formatNavEntryLabel returns Post when an entry restores a post comments drawer', () => {
  const entry: NavEntry = {
    kind: 'feed',
    feedId: 'f1',
    subreddit: 'videos',
    label: 'r/videos',
    restoreCommentsPost: {
      id: 'p1',
      fullName: 't3_p1',
      subreddit: 'videos',
      subredditPrefixed: 'r/videos',
      author: 'op',
      title: 'Sample',
      selftext: '',
      permalink: '/r/videos/comments/p1/',
      url: 'https://v.redd.it/x',
      domain: 'v.redd.it',
      score: 10,
      upvoteRatio: 0.95,
      numComments: 2,
      createdUtc: 1000,
      over18: false,
      spoiler: false,
      stickied: false,
      mediaKind: 'video',
      isComic: false,
      likes: 0,
      saved: false,
      hidden: false,
    },
  };
  assert.equal(formatNavEntryLabel(entry), 'Post');
});
