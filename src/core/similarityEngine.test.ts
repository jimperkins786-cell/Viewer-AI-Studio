import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import type { RedditPost } from './types';
import {
  applyFeedbackToState,
  applyPreset,
  buildMultiSeedProfile,
  buildSearchPlan,
  dedupeCrossPlatform,
  DEFAULT_SUGGEST_OPTIONS,
  emptyFeedback,
  extractContentProfile,
  isBlockedBySafetyGuard,
  rankCandidates,
  tagRarityWeight,
} from './similarityEngine';

function makePost(id: string, over: Partial<RedditPost> = {}): RedditPost {
  return {
    id,
    fullName: id.startsWith('rg_') ? id : `t3_${id}`,
    subreddit: 'amateur_clips',
    subredditPrefixed: 'r/amateur_clips',
    author: 'creator_a',
    title: 'Would you?',
    selftext: '',
    url: `https://www.redgifs.com/watch/${id}`,
    permalink: `/r/amateur_clips/comments/${id}/would_you/`,
    domain: 'redgifs.com',
    createdUtc: 1700000000,
    score: 500,
    upvoteRatio: 0.95,
    numComments: 12,
    likes: 0,
    saved: false,
    hidden: false,
    over18: true,
    spoiler: false,
    stickied: false,
    mediaKind: 'video',
    video: {
      redgifsId: id,
      hasAudio: true,
      isGif: false,
      width: 720,
      height: 1280,
      duration: 24,
    },
    isComic: false,
    ...over,
  };
}

describe('similarityEngine', () => {
  it('weights rare content tags higher than generic adult filler tags', () => {
    assert.ok(tagRarityWeight('reverse cowgirl') > tagRarityWeight('sexy'));
    assert.ok(tagRarityWeight('deepthroat') > tagRarityWeight('nsfw'));
    assert.ok(tagRarityWeight('amateur') > tagRarityWeight('hot'));
  });

  it('matches on clip tags rather than vague adult titles ("would you?")', () => {
    const seed = makePost('seed1', {
      title: 'Would you?',
      redgifsTags: ['reverse cowgirl', 'lingerie', 'amateur', 'hot'],
      redgifsNiches: ['lingerie-lovers'],
    });
    const sameTitleWrongContent = makePost('c1', {
      title: 'Would you? rate me',
      author: 'creator_b',
      subreddit: 'amateur_clips',
      redgifsTags: ['footjob', 'solo', 'hot'],
    });
    const differentTitleRightContent = makePost('c2', {
      title: 'Late night fun',
      author: 'creator_c',
      subreddit: 'other_sub',
      redgifsTags: ['reverse cowgirl', 'lingerie', 'amateur'],
      redgifsNiches: ['lingerie-lovers'],
    });

    const profile = extractContentProfile(seed);
    const ranked = rankCandidates(
      [sameTitleWrongContent, differentTitleRightContent],
      profile,
      DEFAULT_SUGGEST_OPTIONS,
      emptyFeedback(),
      new Set(['other_sub']),
    );
    assert.equal(ranked[0].post.id, 'c2');
    assert.ok(ranked[0].reason.includes('Shares 3 tags'));
  });

  it('enforces tri-state tag rules (must-have and avoid) and Same Act, New People preset', () => {
    const seed = makePost('seed2', {
      author: 'alice',
      redgifsTags: ['pov', 'cowgirl', 'lingerie'],
    });
    const sameCreatorClip = makePost('c_alice', {
      author: 'alice',
      redgifsTags: ['pov', 'cowgirl', 'lingerie'],
    });
    const newCreatorMustTag = makePost('c_bob', {
      author: 'bob',
      redgifsTags: ['pov', 'cowgirl', 'stockings'],
    });
    const hasAvoidTag = makePost('c_avoid', {
      author: 'carol',
      redgifsTags: ['pov', 'cowgirl', 'lingerie', 'anal'],
    });

    const opts = {
      ...applyPreset(DEFAULT_SUGGEST_OPTIONS, 'same-act'),
      tagRules: { stockings: 'must' as const, anal: 'avoid' as const },
    };
    const ranked = rankCandidates(
      [sameCreatorClip, newCreatorMustTag, hasAvoidTag],
      extractContentProfile(seed),
      opts,
      emptyFeedback(),
      new Set(),
    );
    assert.deepEqual(ranked.map((r) => r.post.id), ['c_bob']);
  });

  it('always blocks minors, leaked, and non-consensual content with no override', () => {
    const unsafe1 = makePost('u1', { title: 'leaked onlyfans private video' });
    const unsafe2 = makePost('u2', { redgifsTags: ['nonconsensual', 'pov'] });
    const unsafe3 = makePost('u3', { subreddit: 'underage_clips' });
    const safe = makePost('s1', { title: 'verified adult couple', redgifsTags: ['couple', 'amateur'] });

    assert.equal(isBlockedBySafetyGuard(unsafe1), true);
    assert.equal(isBlockedBySafetyGuard(unsafe2), true);
    assert.equal(isBlockedBySafetyGuard(unsafe3), true);
    assert.equal(isBlockedBySafetyGuard(safe), false);

    const ranked = rankCandidates(
      [unsafe1, unsafe2, unsafe3, safe],
      extractContentProfile(safe),
      DEFAULT_SUGGEST_OPTIONS,
      emptyFeedback(),
      new Set(),
    );
    assert.deepEqual(ranked.map((r) => r.post.id), ['s1']);
  });

  it('deduplicates Reddit and RedGIFs copies of the same clip while preserving RedGIFs tags', () => {
    const redditCopy = makePost('clip99', {
      subreddit: 'gif_sub',
      video: { redgifsId: 'clip99', hasAudio: true, isGif: false },
    });
    const redgifsCopy = makePost('rg_clip99', {
      origin: 'redgifs',
      subreddit: 'RedGIFs',
      redgifsTags: ['cowgirl', 'pov'],
      redgifsNiches: ['amateur-pov'],
      video: { redgifsId: 'clip99', hasAudio: true, isGif: false },
    });

    const deduped = dedupeCrossPlatform([redgifsCopy, redditCopy]);
    assert.equal(deduped.length, 1);
    assert.equal(deduped[0].subreddit, 'gif_sub');
    assert.deepEqual(deduped[0].redgifsTags, ['cowgirl', 'pov']);
    assert.deepEqual(deduped[0].redgifsNiches, ['amateur-pov']);
  });

  it('keeps user taste strictly as a tie-breaker so favorites never override content', () => {
    const seed = makePost('seed3', { redgifsTags: ['cosplay', 'lingerie', 'solo'] });
    const strongContentMatch = makePost('m1', {
      subreddit: 'new_sub',
      author: 'new_creator',
      redgifsTags: ['cosplay', 'lingerie', 'solo'],
    });
    const weakFavorite = makePost('m2', {
      subreddit: 'my_fav_sub',
      author: 'my_fav_creator',
      redgifsTags: ['fitness'],
    });

    const ranked = rankCandidates(
      [weakFavorite, strongContentMatch],
      extractContentProfile(seed),
      DEFAULT_SUGGEST_OPTIONS,
      emptyFeedback(),
      new Set(),
      { subs: { my_fav_sub: 100 }, creators: { my_fav_creator: 100 } },
    );
    assert.equal(ranked[0].post.id, 'm1');
  });

  it('supports multi-seed commonality blending and live feedback steering', () => {
    const p1 = makePost('s1', { redgifsTags: ['cosplay', 'solo', 'lingerie'], redgifsNiches: ['cosplay-nsfw'] });
    const p2 = makePost('s2', { redgifsTags: ['cosplay', 'lingerie', 'stockings'], redgifsNiches: ['cosplay-nsfw'] });
    const multi = buildMultiSeedProfile([p1, p2]);
    assert.ok(multi.commonalitySummary?.includes('cosplay'));
    assert.equal(multi.tags[0] === 'cosplay' || multi.tags[0] === 'lingerie', true);

    const plan = buildSearchPlan(multi, DEFAULT_SUGGEST_OPTIONS, ['cosplaylewd']);
    assert.ok(plan.redgifsTags.length >= 1);
    assert.ok(plan.redditSubs.includes('cosplaylewd'));

    const c1 = makePost('c1', { author: 'x1', redgifsTags: ['cosplay', 'stockings'] });
    const c2 = makePost('c2', { author: 'x2', redgifsTags: ['cosplay', 'goth'] });
    const fb = applyFeedbackToState(emptyFeedback(), c2, 'less');
    const ranked = rankCandidates([c1, c2], multi, DEFAULT_SUGGEST_OPTIONS, fb, new Set());
    assert.deepEqual(ranked.map((r) => r.post.id), ['c1']);
  });
});

describe('matching by looks', () => {
  const seed = extractContentProfile(makePost('seed', { redgifsTags: ['Beach', 'Sunset'] }));
  const rank = (looks?: Map<string, number>) =>
    rankCandidates(
      [
        makePost('tagged', { author: 'a1', redgifsTags: ['Beach'] }),
        makePost('alike', { author: 'a2', redgifsTags: [] }),
        makePost('other', { author: 'a3', redgifsTags: [] }),
      ],
      seed,
      DEFAULT_SUGGEST_OPTIONS,
      emptyFeedback(),
      new Set(),
      undefined,
      new Set(),
      looks,
    );

  it('moves a post that looks alike up and says so', () => {
    assert.equal(rank()[0].post.id, 'tagged');
    const [first] = rank(new Map([['t3_alike', 1]]));
    assert.equal(first.post.id, 'alike');
    assert.match(first.reason, /^Looks alike/);
  });

  it('changes nothing without looks', () => {
    assert.deepEqual(rank(new Map()), rank());
  });

  it('never brings back what a rule or the safety list leaves out', () => {
    const options = { ...DEFAULT_SUGGEST_OPTIONS, tagRules: { beach: 'must' as const } };
    const ids = rankCandidates(
      [makePost('alike', { author: 'a2', redgifsTags: [] }), makePost('tagged', { author: 'a1', redgifsTags: ['Beach'] })],
      seed, options, emptyFeedback(), new Set(), undefined, new Set(), new Map([['t3_alike', 1]]),
    ).map((s) => s.post.id);
    assert.deepEqual(ids, ['tagged']);
  });
});
