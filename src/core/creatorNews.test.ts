import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { countNews } from './creatorNews';

describe('new posts from creators', () => {
  const news = { ann: [500, 400, 100], bob: [450], eve: Array.from({ length: 25 }, (_, i) => 900 - i) };
  it('counts what came after the last visit', () => {
    assert.deepEqual(countNews(news, ['Ann', 'Bob'], { ann: 300, bob: 460 }, {}), { total: 2, more: false, creators: 1 });
  });
  it('counts from the follow for someone never visited, and nothing when that is unknown', () => {
    assert.equal(countNews(news, ['Ann', 'Bob'], {}, { ann: 450 }).total, 1);
  });
  it('says there may be more when a whole page is new, and forgets who is not followed', () => {
    assert.deepEqual(countNews(news, ['eve'], { eve: 1 }, {}), { total: 25, more: true, creators: 1 });
    assert.equal(countNews(news, [], { eve: 1 }, {}).total, 0);
  });
});
