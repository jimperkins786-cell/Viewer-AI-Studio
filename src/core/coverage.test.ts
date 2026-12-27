import test from 'node:test';
import assert from 'node:assert/strict';
import { coverageOf, whyUnavailable } from './coverage';

test('every community is loaded, waiting, or listed with its reason', () => {
  const c = coverageOf(
    ['Cats', 'cats', 'dogs', 'quiet', 'gone', 'later', 'lost'],
    {
      postsBySub: { cats: ['t3_a'], dogs: ['t3_b'], quiet: [], gone: [] },
      pendingSubs: ['later'],
      errorsBySub: { gone: 'Reddit API error 404: {"reason": "banned"}' },
    },
    'top',
    'week',
  );
  assert.deepEqual([c.total, c.loaded, c.checked], [6, 2, 5]);
  assert.deepEqual(c.missing, [
    { sub: 'quiet', reason: 'no posts this week' },
    { sub: 'gone', reason: 'banned by Reddit' },
    { sub: 'lost', reason: 'no posts this week' },
  ]);
  assert.equal(c.loaded + c.missing.length + (c.total - c.checked), c.total);
});

test('reasons', () => {
  assert.equal(whyUnavailable('Reddit API error 403: {"reason": "private"}'), 'private');
  assert.equal(whyUnavailable('Reddit API error 404'), 'does not exist');
  assert.equal(whyUnavailable('The operation was aborted due to timeout'), 'did not answer');
});
