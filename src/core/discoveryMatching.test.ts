import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  clearRuntimeTagCounts,
  computeTagRarityWeight,
  lookupRealTagCount,
  recordRuntimeTagCounts,
} from './tagRarity';
import {
  canonicalizeTag,
  expandTagSynonyms,
  toRedgifsTag,
  toRule34Tag,
} from './tagSynonyms';
import { parseArtworkTitle } from './titleParser';
import {
  areDifferentComicPages,
  cosineSimilarity,
  dedupeNearDuplicates,
} from './nearDuplicate';
import { allSafeWdTags, WD_UNDERAGE_INDICES } from './wdTagCatalog';
import { isUnderageText, isLeakedText } from './contentSafety';
import {
  buildDeepSearchPlan,
  buildSearchPlan,
  DEFAULT_SUGGEST_OPTIONS,
  emptyFeedback,
  extractContentProfile,
  rankCandidates,
} from './similarityEngine';
import type { RedditPost } from './types';

function makePost(id: string, over: Partial<RedditPost> = {}): RedditPost {
  return {
    id,
    fullName: id.startsWith('r34_') ? id : `t3_${id}`,
    subreddit: 'hentai',
    subredditPrefixed: 'r/hentai',
    author: 'artist_a',
    title: 'Sample art',
    selftext: '',
    url: `https://example.com/${id}.jpg`,
    permalink: '',
    domain: 'example.com',
    createdUtc: 1700000000,
    score: 200,
    upvoteRatio: 0.96,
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

describe('Phase 2: real tag rarity and WD catalog safety', () => {
  it('stores zero underage or leaked tag names in the WD catalog', () => {
    const tags = allSafeWdTags();
    assert.ok(tags.length > 10000);
    assert.ok(WD_UNDERAGE_INDICES.length >= 6);
    for (const t of tags) {
      assert.equal(isUnderageText(t.name), false, `catalog must not store underage tag ${t.name}`);
      assert.equal(isLeakedText(t.name), false, `catalog must not store leaked tag ${t.name}`);
    }
  });

  it('uses real tag counts rather than word length (rare short tags beat common long tags)', () => {
    // "looking at viewer" (17 chars, 3.4M posts) must weigh LESS than "paizuri" (7 chars, 42k posts) or "guro" (4 chars, 4.8k posts)
    const commonLong = computeTagRarityWeight('looking at viewer');
    const mediumAct = computeTagRarityWeight('paizuri');
    const rareShort = computeTagRarityWeight('guro');
    assert.ok(lookupRealTagCount('looking at viewer')! > 1_000_000);
    assert.ok(lookupRealTagCount('paizuri')! > 10_000);
    assert.ok(rareShort > mediumAct, `expected guro (${rareShort}) > paizuri (${mediumAct})`);
    assert.ok(mediumAct > commonLong, `expected paizuri (${mediumAct}) > looking at viewer (${commonLong})`);
  });

  it('weights artist, character, and series above general tags and accepts runtime Rule34 counts', () => {
    const artistW = computeTagRarityWeight('sakimichan', 'artist');
    const charW = computeTagRarityWeight('tifa lockhart', 'character');
    const seriesW = computeTagRarityWeight('final fantasy', 'series');
    const genericW = computeTagRarityWeight('1girl', 'general');
    assert.ok(artistW > seriesW);
    assert.ok(charW > seriesW);
    assert.ok(seriesW > genericW);

    clearRuntimeTagCounts();
    recordRuntimeTagCounts([
      { name: 'custom rare theme', count: 500 },
      { name: 'custom common theme', count: 1_500_000 },
      { name: 'loli', count: 100000 }, // must be ignored!
    ]);
    assert.ok(computeTagRarityWeight('custom rare theme') > computeTagRarityWeight('custom common theme'));
    assert.equal(lookupRealTagCount('loli'), undefined);
    clearRuntimeTagCounts();
  });
});

describe('Phase 2: cross-platform tag synonyms', () => {
  it('maps synonyms across Reddit, RedGIFs, Rule34, and models cleanly', () => {
    assert.equal(canonicalizeTag('titty fuck'), 'paizuri');
    assert.equal(canonicalizeTag('titjob'), 'paizuri');
    assert.equal(toRule34Tag('titty fuck'), 'paizuri');
    assert.equal(toRedgifsTag('paizuri'), 'titty fuck');

    assert.equal(canonicalizeTag('fellatio'), 'blowjob');
    assert.equal(toRule34Tag('blowjob'), 'fellatio');
    assert.equal(toRedgifsTag('fellatio'), 'blowjob');

    assert.equal(canonicalizeTag('cunnilingus'), 'pussy eating');
    assert.equal(toRule34Tag('pussy eating'), 'cunnilingus');
    assert.equal(toRedgifsTag('cunnilingus'), 'pussy eating');

    assert.ok(expandTagSynonyms('paizuri').includes('titty fuck'));
    assert.ok(expandTagSynonyms('mind control').includes('hypnosis'));
  });
});

describe('Phase 2: artwork title parsing', () => {
  it('extracts artist, series, character, and format hints while ignoring noise brackets', () => {
    const p1 = parseArtworkTitle('Tifa Lockhart (Final Fantasy VII) [Sakimichan] [4K] (NSFW)');
    assert.deepEqual(p1.artists, ['sakimichan']);
    assert.deepEqual(p1.series, ['final fantasy vii']);
    assert.ok(p1.characters.includes('tifa lockhart'));
    assert.ok(p1.verified.includes('tifa lockhart'));

    const p2 = parseArtworkTitle('[Redmoa] [SFM] Overwatch D.Va animation (Overwatch)');
    assert.deepEqual(p2.artists, ['redmoa']);
    assert.deepEqual(p2.series, ['overwatch']);
    assert.ok(p2.formatHints.includes('sfm'));

    const p3 = parseArtworkTitle('Samus Aran from Metroid by ArtistBob [OC]');
    assert.deepEqual(p3.artists, ['artistbob']);
    assert.ok(p3.characters.includes('samus aran'));
    assert.ok(p3.series.includes('metroid'));
  });

  it('never extracts unsafe underage terms from titles', () => {
    const p = parseArtworkTitle('[loli] Character (aged_up)');
    assert.equal(p.artists.length, 0);
    assert.equal(p.series.length, 0);
  });
});

describe('Phase 2: near-duplicate removal with comic page protection', () => {
  it('removes posts sharing the same parent family or cosine >= 0.93 while keeping comic pages', () => {
    const p1 = makePost('r34_100', { title: 'Main version' });
    const p2 = makePost('r34_101', { title: 'Alternate cum version', sourceParentId: 'r34_100' });
    const p3 = makePost('r34_200', { title: 'Visually identical reupload' });
    const p4 = makePost('r34_300', { title: 'Different artwork' });

    const vecs = new Map<string, Float32Array>([
      ['r34_100', new Float32Array([1, 0, 0])],
      ['r34_200', new Float32Array([0.99, 0.14, 0])], // cos ~ 0.99 > 0.93
      ['r34_300', new Float32Array([0, 1, 0])], // cos = 0
    ]);
    assert.ok(cosineSimilarity(vecs.get('r34_100')!, vecs.get('r34_200')!) > 0.93);

    const deduped = dedupeNearDuplicates(
      [{ post: p1 }, { post: p2 }, { post: p3 }, { post: p4 }],
      vecs,
      0.93,
    );
    assert.deepEqual(deduped.map((d) => d.post.id), ['r34_100', 'r34_300']);

    // Different pages of a comic must NOT be removed even with same parent or high similarity!
    const comic1 = makePost('r34_401', { title: 'My Comic Page 1', isComic: true, sourceParentId: 'r34_400' });
    const comic2 = makePost('r34_402', { title: 'My Comic Page 2', isComic: true, sourceParentId: 'r34_400' });
    assert.equal(areDifferentComicPages(comic1, comic2), true);
    const comicVecs = new Map<string, Float32Array>([
      ['r34_401', new Float32Array([1, 0, 0])],
      ['r34_402', new Float32Array([0.98, 0.1, 0])],
    ]);
    const keptComics = dedupeNearDuplicates([{ post: comic1 }, { post: comic2 }], comicVecs, 0.93);
    assert.deepEqual(keptComics.map((d) => d.post.id), ['r34_401', 'r34_402']);
  });
});

describe('Phase 2: distinctive-first search plans, cross-platform synonyms, and variety balance', () => {
  it('builds distinctive-first Rule34 and RedGIFs search queries with looser fallbacks', () => {
    const seed = makePost('r34_1', {
      origin: 'rule34',
      subreddit: 'Rule34',
      author: 'sakimichan',
      title: 'Tifa Lockhart (Final Fantasy) [Sakimichan]',
      typedTags: [
        { name: 'sakimichan', category: 'artist', count: 500 },
        { name: 'tifa lockhart', category: 'character', count: 14000 },
        { name: 'final fantasy', category: 'series', count: 38000 },
        { name: 'paizuri', category: 'general', count: 42000 },
        { name: '1girl', category: 'general', count: 6000000 },
      ],
    });
    const profile = extractContentProfile(seed);
    assert.equal(profile.confirmedDrawnOr3D, true);
    assert.deepEqual(profile.artists, ['sakimichan']);
    assert.ok(profile.characters?.includes('tifa lockhart'));

    const plan = buildSearchPlan(profile, DEFAULT_SUGGEST_OPTIONS);
    // Strictest combination first: artist + character
    assert.deepEqual(plan.rule34Queries[0], ['sakimichan', 'tifa_lockhart']);
    // Looser fallbacks exist later in the plan
    assert.ok(plan.rule34Queries.some((q) => q.length === 1 && q[0] === 'tifa_lockhart'));
    assert.ok(plan.rule34Queries.some((q) => q.includes('paizuri')));
  });

  it('matches cross-platform synonyms (Rule34 paizuri <-> RedGIFs titty fuck) and keeps top matches first before variety spacing', () => {
    const seed = makePost('rg_seed', {
      origin: 'redgifs',
      subreddit: 'RedGIFs',
      redgifsTags: ['3d hentai', 'titty fuck', 'lingerie'],
    });
    const r34SynMatch = makePost('r34_match', {
      origin: 'rule34',
      subreddit: 'Rule34',
      author: 'artist_1',
      typedTags: [
        { name: '3d', category: 'general' },
        { name: 'paizuri', category: 'general' },
        { name: 'lingerie', category: 'general' },
      ],
    });
    const unrelated = makePost('r34_other', {
      origin: 'rule34',
      subreddit: 'Rule34',
      author: 'artist_2',
      typedTags: [{ name: 'footjob', category: 'general' }],
    });

    const ranked = rankCandidates(
      [unrelated, r34SynMatch],
      extractContentProfile(seed),
      DEFAULT_SUGGEST_OPTIONS,
      emptyFeedback(),
      new Set(),
    );
    assert.equal(ranked[0].post.id, 'r34_match');
    assert.ok(ranked[0].sharedTags.length >= 2);
  });

  it('supports relaxMustTags partial matching while ranking full matches first and enforcing avoid rules on niches', () => {
    const seed = makePost('seed_1', {
      subreddit: 'sex_comics',
      title: 'Superhero comic',
      redgifsTags: ['comic', 'superhero', 'blood'],
      redgifsNiches: ['rough-sex', 'tiny-tits'],
    });
    const fullMatch = makePost('p_full', {
      subreddit: 'sex_comics',
      title: 'Superhero blood comic',
      redgifsTags: ['comic', 'superhero', 'blood'],
    });
    const partialMatch = makePost('p_partial', {
      subreddit: 'sex_comics',
      title: 'Superhero comic page',
      redgifsTags: ['comic', 'superhero'],
    });
    const avoidedNiche = makePost('p_avoided', {
      subreddit: 'sex_comics',
      title: 'Superhero blood comic',
      redgifsTags: ['comic', 'superhero', 'blood'],
      redgifsNiches: ['rough-sex'],
    });

    const profile = extractContentProfile(seed);
    const strictOpts = {
      ...DEFAULT_SUGGEST_OPTIONS,
      tagRules: {
        comic: 'must' as const,
        superhero: 'must' as const,
        blood: 'must' as const,
        'rough-sex': 'avoid' as const,
      },
    };
    const strictRanked = rankCandidates([partialMatch, avoidedNiche, fullMatch], profile, strictOpts, emptyFeedback(), new Set());
    assert.deepEqual(strictRanked.map((r) => r.post.id), ['p_full']);

    const relaxedRanked = rankCandidates(
      [partialMatch, avoidedNiche, fullMatch],
      profile,
      { ...strictOpts, relaxMustTags: true },
      emptyFeedback(),
      new Set(),
    );
    // Full match ranks first, partial match is included, avoided niche stays strictly excluded!
    assert.deepEqual(relaxedRanked.map((r) => r.post.id), ['p_full', 'p_partial']);

    const deepPlan = buildDeepSearchPlan(profile, strictOpts);
    assert.ok(deepPlan.redditQueries.length > buildSearchPlan(profile, strictOpts).redditQueries.length);
    assert.ok(!deepPlan.redgifsNiches.includes('rough-sex'));
  });
});
