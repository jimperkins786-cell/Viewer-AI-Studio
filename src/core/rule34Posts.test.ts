import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  buildRule34TagQuery,
  detectRule34BodyError,
  parseRule34PostsBody,
  parseRule34TagsBody,
  RULE34_MIN_AGE_SECONDS,
  rule34ToPost,
} from './rule34Posts';

const NOW_SEC = 1_750_000_000;
const OLD_ENOUGH = NOW_SEC - RULE34_MIN_AGE_SECONDS - 3600;
const TOO_NEW = NOW_SEC - 3600;

function makeRaw(over: Record<string, unknown> = {}) {
  return {
    id: 123456,
    hash: 'abc123',
    score: 55,
    change: OLD_ENOUGH,
    width: 1200,
    height: 1600,
    parent_id: 0,
    file_url: 'https://api-cdn.rule34.xxx/images/1/abc123.jpg',
    sample_url: 'https://api-cdn.rule34.xxx/samples/1/sample_abc123.jpg',
    preview_url: 'https://api-cdn.rule34.xxx/thumbnails/1/thumbnail_abc123.jpg',
    tags: '1girl adult_woman lingerie artist_jane final_fantasy tifa_lockhart',
    tag_info: [
      { tag: 'artist_jane', count: 420, type: 'artist' },
      { tag: 'final_fantasy', count: 38000, type: 'copyright' },
      { tag: 'tifa_lockhart', count: 14000, type: 'character' },
      { tag: 'lingerie', count: 95000, type: 'general' },
      { tag: '1girl', count: 3000000, type: 'general' },
    ],
    ...over,
  };
}

describe('rule34Posts parsing and entry rules', () => {
  it('detects errors returned with HTTP 200 (text, XML, HTML, error JSON)', () => {
    assert.ok(detectRule34BodyError('Missing authentication. Go to api.rule34.xxx for more information'));
    assert.ok(detectRule34BodyError('<response success="false" message="API limit reached"/>'));
    assert.ok(detectRule34BodyError('<!DOCTYPE html><html><body>Error</body></html>'));
    assert.ok(detectRule34BodyError(JSON.stringify({ success: false, message: 'Bad key' })));
    assert.equal(detectRule34BodyError(''), null);
    assert.equal(detectRule34BodyError(JSON.stringify([makeRaw()])), null);
  });

  it('parses valid posts, preserves tag categories (artist/character/series/general), and converts to RedditPost', () => {
    const res = parseRule34PostsBody(JSON.stringify([makeRaw()]), 0, { nowSec: NOW_SEC });
    assert.equal(res.error, undefined);
    assert.equal(res.items.length, 1);
    const post = rule34ToPost(res.items[0]);
    assert.equal(post.origin, 'rule34');
    assert.equal(post.id, 'r34_123456');
    assert.equal(post.author, 'artist jane');
    assert.ok(post.title.includes('tifa lockhart'));
    assert.ok(post.title.includes('(final fantasy)'));
    assert.ok(post.title.includes('[artist jane]'));
    assert.equal(post.typedTags?.find((t) => t.name === 'artist jane')?.category, 'artist');
    assert.equal(post.typedTags?.find((t) => t.name === 'tifa lockhart')?.category, 'character');
    assert.equal(post.typedTags?.find((t) => t.name === 'final fantasy')?.category, 'series');
    assert.equal(post.typedTags?.find((t) => t.name === 'lingerie')?.category, 'general');
  });

  it('enforces entry rules: score >= 20, older than 7 days, hide AI-made by default', () => {
    const lowScore = makeRaw({ id: 1, score: 19 });
    const tooRecent = makeRaw({ id: 2, change: TOO_NEW });
    const aiPost = makeRaw({ id: 3, tags: '1girl ai_generated lingerie' });
    const goodPost = makeRaw({ id: 4, score: 20, change: OLD_ENOUGH });

    const resHideAi = parseRule34PostsBody(JSON.stringify([lowScore, tooRecent, aiPost, goodPost]), 0, {
      nowSec: NOW_SEC,
      hideAiMade: true,
    });
    assert.deepEqual(resHideAi.items.map((i) => i.id), ['4']);
    assert.equal(resHideAi.filteredCount, 3);

    const resAllowAi = parseRule34PostsBody(JSON.stringify([aiPost, goodPost]), 0, {
      nowSec: NOW_SEC,
      hideAiMade: false,
    });
    assert.deepEqual(resAllowAi.items.map((i) => i.id), ['3', '4']);
  });

  it('applies blocklist to ORIGINAL raw tags before cleanup (underage, aged_up, leaked, real photos)', () => {
    const underage1 = makeRaw({ id: 10, tags: '1girl loli lingerie' });
    const underage2 = makeRaw({ id: 11, tags: '1girl oppai_loli guro' });
    const agedUp = makeRaw({ id: 12, tags: '1girl aged_up lingerie' });
    const leaked = makeRaw({ id: 13, tags: '1girl patreon_leak' });
    const realPhoto = makeRaw({ id: 14, tags: '1girl cosplay photo' });
    const extremeAdult = makeRaw({ id: 15, tags: '1girl guro blood adult' });

    const res = parseRule34PostsBody(
      JSON.stringify([underage1, underage2, agedUp, leaked, realPhoto, extremeAdult]),
      0,
      { nowSec: NOW_SEC },
    );
    // Only the confirmed drawn adult post without underage/leaked/real-photo tags survives
    assert.deepEqual(res.items.map((i) => i.id), ['15']);
  });

  it('handles missing fields, odd HTML-encoded tags, video URLs, and parent IDs gracefully', () => {
    const broken = { id: 'not-a-number', file_url: '' };
    const oddVideo = makeRaw({
      id: 777,
      parent_id: 770,
      file_url: 'https://api-cdn-mp4.rule34.xxx/images/7/clip.mp4',
      tags: 'sound 3d comic rock_&amp;_roll',
      tag_info: undefined,
    });
    const res = parseRule34PostsBody(JSON.stringify([broken, oddVideo]), 0, { nowSec: NOW_SEC });
    assert.equal(res.items.length, 1);
    const post = rule34ToPost(res.items[0]);
    assert.equal(post.mediaKind, 'video');
    assert.equal(post.video?.hasAudio, true);
    assert.equal(post.isComic, true);
    assert.equal(post.sourceParentId, 'r34_770');
  });

  it('parses XML and JSON tag count responses while dropping unsafe tags', () => {
    const xml = `<tags><tag type="4" count="14000" name="tifa_lockhart"/><tag type="0" count="900" name="loli"/></tags>`;
    const parsedXml = parseRule34TagsBody(xml);
    assert.deepEqual(parsedXml.tags, [{ name: 'tifa lockhart', count: 14000, category: 'character' }]);

    const json = JSON.stringify([
      { name: 'paizuri', count: 80000, type: 0 },
      { name: 'shota', count: 5000, type: 0 },
    ]);
    const parsedJson = parseRule34TagsBody(json);
    assert.deepEqual(parsedJson.tags, [{ name: 'paizuri', count: 80000, category: 'general' }]);
  });

  it('builds safe search queries and never includes underage tags', () => {
    const q = buildRule34TagQuery(['tifa lockhart', 'loli', 'paizuri'], true);
    assert.ok(q.includes('tifa_lockhart'));
    assert.ok(q.includes('paizuri'));
    assert.ok(q.includes('-loli'));
    assert.ok(q.includes('-ai_generated'));
    assert.equal(q.split(' ').includes('loli'), false);
  });
});
