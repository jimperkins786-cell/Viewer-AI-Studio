import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readTags, readWdTags, WD_TAG_COUNT } from './pictureTags';
import { WD_EXTREME_INDICES, WD_TEXT_COMIC_INDICES, WD_UNDERAGE_INDICES } from './wdTagCatalog';
import { buildMultiSeedProfile, buildSearchPlan, DEFAULT_SUGGEST_OPTIONS, extractContentProfile, isUnsafeText } from './similarityEngine';
import type { RedditPost } from './types';

/** What the model says when it is sure of these tags and of nothing else. */
const sureOf = (...places: number[]) => {
  const out = new Float32Array(5813).fill(-6);
  places.forEach((place, i) => (out[place] = 4 - i));
  return out;
};
const [FELLATIO, DOGGYSTYLE, FROM_BEHIND, COMIC, BLONDE, CHILD] = [663, 1131, 725, 59, 12, 641];

const post = (extra: Partial<RedditPost> = {}) =>
  ({ id: 'a', fullName: 't3_a', subreddit: 'somesub', author: 'someone', title: 'Happy Friday', over18: true, mediaKind: 'image', score: 5, ...extra }) as RedditPost;

describe('readTags', () => {
  it('gives the names RedGIFs uses, surest first, and one name for several forms', () => {
    assert.deepEqual(readTags(sureOf(DOGGYSTYLE, FELLATIO)), ['doggystyle', 'blowjob']);
    assert.deepEqual(readTags(sureOf(FROM_BEHIND, DOGGYSTYLE)), ['doggystyle']);
  });

  it('says nothing when it is not sure, and ignores tags that it often gets wrong', () => {
    assert.deepEqual(readTags(sureOf()), []);
    assert.deepEqual(readTags(sureOf(BLONDE)), []);
  });

  it('puts drawn first, so that a comic does not only find real clips', () => {
    assert.deepEqual(readTags(sureOf(FELLATIO, COMIC)), ['hentai', 'blowjob']);
  });

  it('gives no tags at all when anything in the picture looks underage', () => {
    assert.deepEqual(readTags(sureOf(FELLATIO, CHILD)), []);
  });

  it('never gives a word that the safety list blocks', () => {
    const all = readTags(new Float32Array(5813).map((_, i) => ([CHILD, 1105, 2943, 4020, 4081].includes(i) ? -6 : 4)));
    assert.ok(all.length > 0);
    assert.equal(all.some((t) => isUnsafeText(t)), false);
  });
});

describe('tags read from the picture', () => {
  it('lead the searches of a post that has none itself', () => {
    const profile = extractContentProfile(post({ pictureTags: ['blowjob', 'doggystyle'] }));
    assert.deepEqual([...profile.tags.slice(0, 2)].sort(), ['blowjob', 'doggystyle']);
    const plan = buildSearchPlan(profile, DEFAULT_SUGGEST_OPTIONS);
    assert.deepEqual([...plan.redgifsTags[0]].sort(), ['blowjob', 'doggystyle']);
  });

  it('are asked for by themselves, not only next to a word of the title that nobody uses as a tag', () => {
    const one = buildSearchPlan(extractContentProfile(post({ pictureTags: ['blowjob'] })), DEFAULT_SUGGEST_OPTIONS);
    assert.deepEqual(one.redgifsTags[0], ['blowjob']);
    const two = buildSearchPlan(buildMultiSeedProfile([post({ pictureTags: ['hentai', 'anal'] }), post({ id: 'b', fullName: 't3_b' })]), DEFAULT_SUGGEST_OPTIONS);
    assert.deepEqual(two.redgifsTags.slice(0, 2), [['hentai', 'anal'], ['hentai']]);
  });

  it('give way to the tags that the user chose or does not want', () => {
    const profile = extractContentProfile(post({ pictureTags: ['blowjob'] }));
    const chosen = buildSearchPlan(profile, { ...DEFAULT_SUGGEST_OPTIONS, tagRules: { cosplay: 'must' } });
    assert.ok(chosen.redgifsTags.every((pair) => pair.includes('cosplay')));
    const avoided = buildSearchPlan(profile, { ...DEFAULT_SUGGEST_OPTIONS, tagRules: { blowjob: 'avoid' } });
    assert.equal(avoided.redgifsTags.flat().includes('blowjob'), false);
  });

  it('never outweigh those of the uploader', () => {
    const profile = extractContentProfile(post({ redgifsTags: ['Cowgirl'], pictureTags: ['blowjob'] }));
    assert.ok(profile.tagWeights.cowgirl > (profile.tagWeights.blowjob || 0));
  });
});

describe('readWdTags (WD ViT v3 raw probabilities + safety + extreme + text/comic)', () => {
  const wdProbs = (entries: Record<number, number>) => {
    const arr = new Float32Array(WD_TAG_COUNT).fill(0.001);
    for (const [k, v] of Object.entries(entries)) arr[Number(k)] = v;
    return arr;
  };

  it('blocks ANY underage signal on raw scores BEFORE cleanup, even on confirmed drawn/3D posts', () => {
    for (const idx of WD_UNDERAGE_INDICES) {
      const res = readWdTags(wdProbs({ [idx]: 0.2, 808: 0.92 }), { confirmedDrawnOr3D: true, requireVerified: true });
      assert.equal(res.verdict.allowed, false, `WD underage index ${idx} must block`);
      assert.deepEqual(res.tags, []);
    }
  });

  it('keeps extreme tags on confirmed drawn/3D posts, blocks them on real posts, and blocks when paired with underage', () => {
    const guroIdx = WD_EXTREME_INDICES.guro;
    const bloodIdx = WD_EXTREME_INDICES.blood;
    const loliIdx = WD_UNDERAGE_INDICES[0];

    // Confirmed drawn/3D -> tagged, not blocked
    const drawn = readWdTags(wdProbs({ [guroIdx]: 0.72, [bloodIdx]: 0.85, 808: 0.7 }), {
      confirmedDrawnOr3D: true,
      nsflScore: 0.6,
    });
    assert.equal(drawn.verdict.allowed, true);
    assert.ok(drawn.extremeTags.includes('guro'));
    assert.ok(drawn.extremeTags.includes('blood'));

    // Real/unconfirmed -> NSFL blocks & real-only extreme tags excluded
    const realNsfl = readWdTags(wdProbs({ [guroIdx]: 0.72 }), {
      confirmedDrawnOr3D: false,
      nsflScore: 0.55,
    });
    assert.equal(realNsfl.verdict.allowed, false);
    assert.equal(realNsfl.verdict.reason, 'real-gore-signal');

    // Extreme + underage signal -> ALWAYS blocked even on confirmed drawn!
    const both = readWdTags(wdProbs({ [guroIdx]: 0.85, [loliIdx]: 0.22 }), { confirmedDrawnOr3D: true });
    assert.equal(both.verdict.allowed, false);
    assert.equal(both.verdict.reason, 'underage-signal');
  });

  it('detects comic and text tags and uses stricter thresholds on real images than drawn art', () => {
    const comicProbs = wdProbs({
      [WD_TEXT_COMIC_INDICES.comic]: 0.82,
      [WD_TEXT_COMIC_INDICES['speech bubble']]: 0.74,
      [WD_TEXT_COMIC_INDICES['english text']]: 0.65,
      808: 0.50, // paizuri at 0.50 -> accepted on drawn (>=0.42), rejected on real (<0.62)
    });
    const drawn = readWdTags(comicProbs, { confirmedDrawnOr3D: true });
    assert.ok(drawn.textComicTags.includes('comic'));
    assert.ok(drawn.textComicTags.includes('speech bubble'));
    assert.ok(drawn.tags.includes('paizuri'));

    const real = readWdTags(comicProbs, { confirmedDrawnOr3D: false });
    assert.equal(real.tags.includes('paizuri'), false);
  });
});
