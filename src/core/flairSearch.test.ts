import test from 'node:test';
import assert from 'node:assert/strict';
import { searchFlairs } from './flairSearch';
import type { FlairOption } from './flairs';

const SAMPLE_FLAIRS: FlairOption[] = [
  { key: 'original content', label: 'Original Content', raw: ':oc: Original Content', count: 140, subs: ['art', 'pics'] },
  { key: 'work in progress', label: 'Work In Progress', raw: 'Work In Progress', count: 48, subs: ['3dmodeling', 'blender'] },
  { key: 'discussion', label: 'Discussion', raw: 'Discussion', count: 210, subs: ['movies', 'gaming'] },
  { key: 'photography', label: 'Photography', raw: 'Photography', count: 95, subs: ['pics', 'earthporn'] },
  { key: 'video highlight', label: 'Video Highlight', raw: 'Video Highlight', count: 62, subs: ['nba', 'soccer'] },
  { key: 'fan art', label: 'Fan Art', raw: 'Fan Art', count: 112, subs: ['anime', 'zelda'] },
  { key: 'webcomic', label: 'Webcomic', raw: 'Webcomic', count: 77, subs: ['comics'] },
  { key: 'meme / shitpost', label: 'Meme / Shitpost', raw: 'Meme / Shitpost', count: 185, subs: ['memes', 'dankmemes'] },
  { key: 'question / help', label: 'Question / Help', raw: 'Question / Help', count: 55, subs: ['buildapc', 'askscience'] },
  { key: 'news & announcement', label: 'News & Announcement', raw: 'News & Announcement', count: 41, subs: ['technology'] },
];

test('empty query returns flairs ordered by usage count', () => {
  const results = searchFlairs(SAMPLE_FLAIRS, '');
  assert.equal(results.length, SAMPLE_FLAIRS.length);
  assert.equal(results[0].option.label, 'Discussion');
});

test('handles case-insensitivity, punctuation, and emoji-stripped labels', () => {
  const results = searchFlairs(SAMPLE_FLAIRS, 'ORIGINAL content');
  assert.equal(results[0].option.label, 'Original Content');
  assert.ok(results[0].matchedRanges.length > 0);
});

test('understands acronyms like OC and WIP', () => {
  const oc = searchFlairs(SAMPLE_FLAIRS, 'oc');
  assert.equal(oc[0].option.label, 'Original Content');

  const wip = searchFlairs(SAMPLE_FLAIRS, 'wip');
  assert.equal(wip[0].option.label, 'Work In Progress');
  assert.equal(wip[0].reason, 'acronym');
});

test('tolerates common typos (SolidWorks-style fuzzy matching)', () => {
  const disc = searchFlairs(SAMPLE_FLAIRS, 'discusion');
  assert.equal(disc[0].option.label, 'Discussion');
  assert.equal(disc[0].reason, 'typo');

  const photo = searchFlairs(SAMPLE_FLAIRS, 'photograhpy');
  assert.equal(photo[0].option.label, 'Photography');
});

test('understands intent synonyms (vid -> Video, pic -> Photography, joke -> Meme, comic -> Webcomic)', () => {
  const vid = searchFlairs(SAMPLE_FLAIRS, 'vid');
  assert.equal(vid[0].option.label, 'Video Highlight');

  const pic = searchFlairs(SAMPLE_FLAIRS, 'pic');
  assert.ok(pic.some((r) => r.option.label === 'Photography'));

  const help = searchFlairs(SAMPLE_FLAIRS, 'troubleshoot');
  assert.ok(help.some((r) => r.option.label === 'Question / Help'));
});

test('matches out-of-order multi-word queries and compound words', () => {
  const outOfOrder = searchFlairs(SAMPLE_FLAIRS, 'content original');
  assert.equal(outOfOrder[0].option.label, 'Original Content');

  const compound = searchFlairs(SAMPLE_FLAIRS, 'fanart');
  assert.equal(compound[0].option.label, 'Fan Art');
});

test('matches subreddit origins when searching across multireddits', () => {
  const bySub = searchFlairs(SAMPLE_FLAIRS, 'r/blender');
  assert.equal(bySub[0].option.label, 'Work In Progress');
  assert.equal(bySub[0].reason, 'sub');
});
