import test from 'node:test';
import assert from 'node:assert/strict';
import {
  createLimiter,
  createListingFetcher,
  FIRST_PAGE_CURSOR,
  planListingGroups,
  type CachedListing,
} from './listingFetcher';
import type { RedditPost } from './types';

function setup(
  listings: Record<string, string[]>,
  opts: { delay?: (path: string) => number; fail?: (path: string) => boolean; budget?: number } = {},
) {
  const calls: string[] = [];
  const store = new Map<string, CachedListing>();
  const fetchListings = createListingFetcher({
    requestJson: async (path) => {
      calls.push(path);
      await new Promise((r) => setTimeout(r, opts.delay?.(path) ?? 0));
      if (opts.fail?.(path)) throw new Error('boom');
      const url = new URL(path, 'https://x');
      const subs = decodeURIComponent(url.pathname.split('/')[2]).split('+');
      const limit = Number(url.searchParams.get('limit'));
      const all = subs.length > 1 ? listings[subs.join('+')] : listings[subs[0]];
      const after = url.searchParams.get('after');
      const start = after ? all.findIndex((id) => `t3_${id}` === after) + 1 : 0;
      const page = all.slice(start, start + limit);
      const more = start + limit < all.length;
      return {
        authMode: 'oauth' as const,
        data: {
          data: {
            after: more ? `t3_${page.at(-1)}` : null,
            children: page.map((id) => ({ kind: 't3', data: { id, sub: id.split('_')[0] } })),
          },
        },
      };
    },
    parsePost: (raw, intraSubIndex) =>
      ({ id: raw.id, fullName: `t3_${raw.id}`, subreddit: raw.sub, intraSubIndex }) as RedditPost,
    cache: { get: (k) => store.get(k) || null, set: (k, v) => void store.set(k, v) },
    ttlMs: () => 1000,
    budget: () => opts.budget ?? 300,
    seedPosts: { demo: [{ id: 'seed', fullName: 't3_seed' } as RedditPost] },
  });
  return { fetchListings, calls };
}

const ids = (sub: string, n: number) => Array.from({ length: n }, (_, i) => `${sub}_${i}`);

test('a larger page already loaded answers a smaller request, and asking twice sends one request', async () => {
  const { fetchListings, calls } = setup({ cats: ids('cats', 200) }, { delay: () => 10 });
  const base = { subs: ['Cats'], sort: 'top' as const, t: 'week' as const };
  const [a, b] = await Promise.all([
    fetchListings({ ...base, limit: 100 }),
    fetchListings({ ...base, limit: 100 }),
  ]);
  await fetchListings({ ...base, limit: 25 });
  assert.equal(calls.length, 1);
  assert.equal(a.postsBySub.cats.length, 100);
  assert.equal(b.cursorsBySub.cats, 't3_cats_99');
  const next = await fetchListings({ ...base, limit: 100, cursors: { cats: 't3_cats_99' } });
  assert.equal(next.postsBySub.cats[0].id, 'cats_100');
  assert.deepEqual(next.exhaustedSubs, ['cats']);
});

test('a slow sub is handed back as deferred and picked up without a second request', async () => {
  const { fetchListings, calls } = setup(
    { fast: ids('fast', 5), slow: ids('slow', 5) },
    { delay: (p) => (p.includes('slow') ? 120 : 1) },
  );
  const base = { subs: ['fast', 'slow'], sort: 'hot' as const, t: 'week' as const };
  const first = await fetchListings({ ...base, softDeadlineMs: 30 });
  assert.deepEqual(first.deferredSubs, ['slow']);
  assert.equal(first.postsBySub.fast.length, 5);
  assert.equal(first.postsBySub.slow, undefined);
  const second = await fetchListings({ ...base, subs: first.deferredSubs! });
  assert.equal(second.postsBySub.slow.length, 5);
  assert.equal(calls.length, 2);
});

test('the deadline waits for something to show', async () => {
  const { fetchListings } = setup({ slow: ids('slow', 3) }, { delay: () => 80 });
  const res = await fetchListings({ subs: ['slow'], sort: 'hot', t: 'week', softDeadlineMs: 5 });
  assert.equal(res.postsBySub.slow.length, 3);
});

test('a shared request leaves each sub able to continue alone from its last post', async () => {
  const shared = ['a_0', 'b_0', 'a_1', ...Array.from({ length: 97 }, (_, i) => `a_${i + 2}`), 'a_200'];
  const { fetchListings } = setup({ 'a+b+c': shared });
  const res = await fetchListings({ subs: ['a', 'b', 'c'], sort: 'top', t: 'all', groupSize: 3 });
  assert.equal(res.cursorsBySub.b, 't3_b_0');
  assert.equal(res.cursorsBySub.c, FIRST_PAGE_CURSOR);
  assert.equal(res.postsBySub.a.length, 99);
});

test('combined feeds report the order Reddit listed them in', async () => {
  const { fetchListings } = setup({ 'a+b': ['b_0', 'a_0', 'b_1'] });
  const res = await fetchListings({ subs: ['a', 'b'], sort: 'hot', t: 'week', combined: true });
  assert.deepEqual(res.listingOrder, ['t3_b_0', 't3_a_0', 't3_b_1']);
});

test('one failing sub is reported without losing the others; sample posts only when nothing loads', async () => {
  const { fetchListings } = setup(
    { ok: ids('ok', 2), bad: [] },
    { fail: (p) => p.includes('bad') },
  );
  const res = await fetchListings({ subs: ['ok', 'bad'], sort: 'hot', t: 'week' });
  assert.equal(res.errorsBySub.bad, 'boom');
  assert.equal(res.postsBySub.ok.length, 2);
  const none = await fetchListings({ subs: ['bad'], sort: 'hot', t: 'week' });
  assert.equal(none.source, 'seed');
  const paging = await fetchListings({ subs: ['bad'], sort: 'hot', t: 'week', cursors: { bad: 't3_x' } });
  assert.notEqual(paging.source, 'seed', 'never mix sample posts into a real feed');
});

test('subs share requests by size only when there are too many for the budget', () => {
  assert.equal(planListingGroups(['a', 'b'], 1, 300).length, 2);
  const many = Array.from({ length: 100 }, (_, i) => `s${i}`);
  const medians = Object.fromEntries(many.map((s, i) => [s, i]));
  const groups = planListingGroups(many, 1, 75, medians);
  assert.equal(groups.length, 50);
  assert.deepEqual(groups[0], ['s99', 's98']);
});

test('limiter never runs more than its size at once', async () => {
  const run = createLimiter(3);
  let now = 0;
  let peak = 0;
  await Promise.all(
    Array.from({ length: 12 }, () =>
      run(async () => {
        now += 1;
        peak = Math.max(peak, now);
        await new Promise((r) => setTimeout(r, 3));
        now -= 1;
      }),
    ),
  );
  assert.equal(peak, 3);
});
