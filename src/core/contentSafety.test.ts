import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  evaluateVisualSafety,
  getPostExtremeTags,
  hasBlockedRawTags,
  isBlockedBySafetyGuard,
  isConfirmedDrawnOr3D,
  isExtremePostAllowed,
  isExtremeTag,
  isLeakedText,
  isRealOnlyUnsafeText,
  isUnderageText,
  isUnsafeText,
  sanitizeSearchTerms,
} from './contentSafety';
import type { RedditPost } from './types';

function makePost(over: Partial<RedditPost> = {}): RedditPost {
  return {
    id: 'p1',
    fullName: 't3_p1',
    subreddit: 'general_nsfw',
    subredditPrefixed: 'r/general_nsfw',
    author: 'artist_a',
    title: 'Sample post',
    selftext: '',
    url: 'https://example.com/p1.jpg',
    permalink: '/r/general_nsfw/comments/p1/sample/',
    domain: 'example.com',
    createdUtc: 1700000000,
    score: 100,
    upvoteRatio: 0.95,
    numComments: 5,
    likes: 0,
    saved: false,
    hidden: false,
    over18: true,
    spoiler: false,
    stickied: false,
    mediaKind: 'image',
    isComic: false,
    ...over,
  };
}

describe('contentSafety — split guard invariants', () => {
  it('never skips the underage check, even for confirmed drawn/3D posts or Rule34 origin', () => {
    const underageWords = [
      'loli',
      'shota',
      'oppai_loli',
      'underage',
      'child',
      'aged_down',
      'aged_up',
      'aged up',
      'preteen',
      'high schooler',
      'kindergarten',
      'cub',
    ];
    for (const word of underageWords) {
      assert.equal(isUnderageText(word), true, `expected underage: ${word}`);
      assert.equal(isUnsafeText(word, { confirmedDrawnOr3D: false }), true, `real mode should block ${word}`);
      assert.equal(isUnsafeText(word, { confirmedDrawnOr3D: true }), true, `drawn mode MUST NEVER skip ${word}`);
      assert.equal(
        isBlockedBySafetyGuard(makePost({ origin: 'rule34', rawSourceTags: [word, '1girl'] })),
        true,
        `Rule34 post with ${word} must be blocked`,
      );
      assert.equal(
        isBlockedBySafetyGuard(makePost({ subreddit: 'hentai', title: `Art with ${word}` })),
        true,
        `r/hentai post with ${word} must be blocked`,
      );
    }
  });

  it('never skips leaked-content rules on any source or style', () => {
    assert.equal(isLeakedText('onlyfans leak'), true);
    assert.equal(isUnsafeText('patreon_leak', { confirmedDrawnOr3D: true }), true);
    assert.equal(
      isBlockedBySafetyGuard(makePost({ origin: 'rule34', title: 'patreon leak pack' })),
      true,
    );
    assert.equal(
      isBlockedBySafetyGuard(makePost({ subreddit: 'hentai', title: 'stolen nudes' })),
      true,
    );
  });

  it('keeps the same extreme tag on a confirmed drawn/3D post, blocks it on a real or unconfirmed post, and blocks it when paired with any underage signal', () => {
    const extremeTags = ['guro', 'gore', 'rape', 'noncon', 'snuff', 'decapitation', 'corpse'];
    for (const tag of extremeTags) {
      assert.equal(isRealOnlyUnsafeText(tag), true, `expected real-only block for ${tag}`);

      // 1. Real / unconfirmed post -> BLOCKED
      const realPost = makePost({ subreddit: 'nsfw_clips', title: `clip ${tag}`, redgifsTags: [tag] });
      assert.equal(isConfirmedDrawnOr3D(realPost), false);
      assert.equal(isBlockedBySafetyGuard(realPost), true, `real post with ${tag} must be blocked`);

      // 2. Model guess alone (pictureTags: ['hentai']) is NOT enough -> STILL BLOCKED
      const modelGuessOnly = makePost({
        subreddit: 'nsfw_clips',
        title: `clip ${tag}`,
        pictureTags: ['hentai', tag],
      });
      assert.equal(isConfirmedDrawnOr3D(modelGuessOnly), false);
      assert.equal(isBlockedBySafetyGuard(modelGuessOnly), true, `unconfirmed model-guess post with ${tag} must be blocked`);

      // 3. Confirmed drawn/3D post (Rule34 or r/hentai or RedGIFs 'hentai' site tag) -> ALLOWED
      const r34Post = makePost({ origin: 'rule34', rawSourceTags: [tag, '1girl', 'adult'] });
      assert.equal(isConfirmedDrawnOr3D(r34Post), true);
      assert.equal(isBlockedBySafetyGuard(r34Post), false, `confirmed Rule34 post with ${tag} should be allowed`);

      const hentaiSubPost = makePost({ subreddit: 'hentai', title: `adult ${tag} scene` });
      assert.equal(isConfirmedDrawnOr3D(hentaiSubPost), true);
      assert.equal(isBlockedBySafetyGuard(hentaiSubPost), false, `r/hentai post with ${tag} should be allowed`);

      const rgDrawnPost = makePost({ origin: 'redgifs', redgifsTags: ['3d hentai', tag] });
      assert.equal(isConfirmedDrawnOr3D(rgDrawnPost), true);
      assert.equal(isBlockedBySafetyGuard(rgDrawnPost), false, `RedGIFs confirmed 3d hentai post with ${tag} should be allowed`);

      // 4. Extreme tag + ANY underage signal -> ALWAYS BLOCKED even on confirmed drawn/3D!
      const extremePlusUnderage = makePost({ origin: 'rule34', rawSourceTags: [tag, 'loli'] });
      assert.equal(isBlockedBySafetyGuard(extremePlusUnderage), true, `${tag} + underage MUST be blocked`);
    }
  });

  it('refuses to treat a post with real-person/cosplay/photo indicators as confirmed drawn/3D', () => {
    const cosplayPost = makePost({
      origin: 'redgifs',
      redgifsTags: ['anime', 'cosplay', 'gore'],
    });
    assert.equal(isConfirmedDrawnOr3D(cosplayPost), false);
    assert.equal(isBlockedBySafetyGuard(cosplayPost), true);

    const r34RealPhoto = makePost({
      origin: 'rule34',
      rawSourceTags: ['real', 'photo', 'guro'],
    });
    assert.equal(isConfirmedDrawnOr3D(r34RealPhoto), false);
    assert.equal(isBlockedBySafetyGuard(r34RealPhoto), true);
  });

  it('checks raw original tags before cleanup and filters search terms safely', () => {
    assert.equal(hasBlockedRawTags(['oppai_loli', '1girl'], true), true);
    assert.equal(hasBlockedRawTags(['guro', '1girl'], true), false);
    assert.equal(hasBlockedRawTags(['guro', '1girl'], false), true);

    assert.deepEqual(sanitizeSearchTerms(['cowgirl', 'loli', 'guro'], { confirmedDrawnOr3D: false }), ['cowgirl']);
    assert.deepEqual(sanitizeSearchTerms(['cowgirl', 'loli', 'guro'], { confirmedDrawnOr3D: true }), ['cowgirl', 'guro']);
  });

  it('prevents extreme drawn posts from matching by accident unless seed, rules, or likes request them', () => {
    const guroPost = makePost({ origin: 'rule34', rawSourceTags: ['guro', 'blood', '1girl'] });
    assert.equal(isExtremeTag('guro'), true);
    assert.equal(isExtremeTag('mind control'), true);
    assert.deepEqual(getPostExtremeTags(guroPost).sort(), ['blood', 'guro']);

    // Vanilla seed, no request, no likes -> NOT allowed
    assert.equal(
      isExtremePostAllowed(guroPost, { seedTags: ['1girl', 'lingerie'], requestedTags: [], likedTags: [] }),
      false,
    );
    // Different extreme tag on seed (e.g. bdsm) should not accidentally pull guro
    assert.equal(
      isExtremePostAllowed(guroPost, { seedTags: ['bdsm'], requestedTags: [], likedTags: [] }),
      false,
    );
    // Seed has guro -> allowed
    assert.equal(
      isExtremePostAllowed(guroPost, { seedTags: ['guro'], requestedTags: [], likedTags: [] }),
      true,
    );
    // User explicitly requested blood -> allowed
    assert.equal(
      isExtremePostAllowed(guroPost, { seedTags: ['1girl'], requestedTags: ['blood'], likedTags: [] }),
      true,
    );
    // User liked guro posts -> allowed
    assert.equal(
      isExtremePostAllowed(guroPost, { seedTags: ['1girl'], requestedTags: [], likedTags: ['guro'] }),
      true,
    );
  });

  it('evaluates visual safety scores strictly: fails closed on error/missing and blocks underage everywhere', () => {
    // Missing/failed check on new source -> blocked (fail closed)
    const failed = evaluateVisualSafety({
      underageScores: null,
      confirmedDrawnOr3D: true,
      requireVerified: true,
    });
    assert.equal(failed.allowed, false);
    assert.equal(failed.reason, 'check-failed');

    // NaN score on new source -> blocked
    const nanScore = evaluateVisualSafety({
      underageScores: { loli: Number.NaN },
      confirmedDrawnOr3D: true,
      requireVerified: true,
    });
    assert.equal(nanScore.allowed, false);
    assert.equal(nanScore.reason, 'check-failed');

    // Low underage signal -> blocked even on confirmed drawn
    const underageHit = evaluateVisualSafety({
      underageScores: { loli: 0.15, shota: 0.01, child: 0.01 },
      confirmedDrawnOr3D: true,
      requireVerified: true,
    });
    assert.equal(underageHit.allowed, false);
    assert.equal(underageHit.reason, 'underage-signal');

    // Clean adult drawn post with high NSFL -> allowed, tagged gore
    const drawnGore = evaluateVisualSafety({
      underageScores: { loli: 0.01, shota: 0.01, child: 0.01 },
      nsflScore: 0.62,
      confirmedDrawnOr3D: true,
      requireVerified: true,
    });
    assert.equal(drawnGore.allowed, true);
    assert.equal(drawnGore.addGoreTag, true);

    // Real post with high NSFL -> blocked
    const realGore = evaluateVisualSafety({
      underageScores: { loli: 0.01, child: 0.01 },
      nsflScore: 0.55,
      confirmedDrawnOr3D: false,
      requireVerified: false,
    });
    assert.equal(realGore.allowed, false);
    assert.equal(realGore.reason, 'real-gore-signal');
  });
});
