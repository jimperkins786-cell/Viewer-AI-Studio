import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildSourceListingPath,
  createLimiter,
  createListingFetcher,
  FIRST_PAGE_CURSOR,
  joinListings,
  planListingGroups,
  type CachedListing,
} from './listingFetcher';
import type { RedditPost } from './types';

function setup(
  listings: Record<string, string[]>,
  opts: { delay?: (path: string) => number; fail?: (path: string) => boolean | string; budget?: number } = {},
) {
  const calls: string[] = [];
  const store = new Map<string, CachedListing>();
  const fetchListings = createListingFetcher({
    requestJson: async (path) => {
      calls.push(path);
      await new Promise((r) => setTimeout(r, opts.delay?.(path) ?? 0));
      const f = opts.fail?.(path);
      if (f) throw new Error(typeof f === 'string' ? f : 'boom');
      const url = new URL(path, 'https://x');
      const segs = url.pathname.split('/').filter(Boolean);
      const isUser = segs[0] === 'user';
      const subs = isUser ? [`u_${decodeURIComponent(segs[1])}`] : decodeURIComponent(segs[1]).split('+');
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
  assert.deepEqual(a.soloSubs, ['cats']);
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

test('minArrivals resolves early as soon as enough fast sources arrive while deferring slow ones', async () => {
  const { fetchListings } = setup(
    { f1: ids('f1', 4), f2: ids('f2', 4), slow: ids('slow', 4) },
    { delay: (p) => (p.includes('slow') ? 140 : 2) },
  );
  const res = await fetchListings({
    subs: ['f1', 'f2', 'slow'],
    sort: 'top',
    t: 'all',
    minArrivals: 2,
    softDeadlineMs: 1000,
  });
  assert.equal(res.postsBySub.f1.length, 4);
  assert.equal(res.postsBySub.f2.length, 4);
  assert.deepEqual(res.deferredSubs, ['slow']);
});

test('explicit median-matched grouping leaves starved subs ready for solo page-1 follow-up without inventing cursors', async () => {
  const shared = ['a_0', 'b_0', 'a_1', ...Array.from({ length: 97 }, (_, i) => `a_${i + 2}`), 'a_200'];
  const { fetchListings } = setup({ 'a+b+c': shared });
  const res = await fetchListings({
    subs: ['a', 'b', 'c'],
    sort: 'top',
    t: 'all',
    groupSize: 3,
    medians: { a: 100, b: 100, c: 100 },
  });
  // Never synthesizes fake cursors; subs without solo fetch keep FIRST_PAGE_CURSOR so solo follow-up works
  assert.equal(res.cursorsBySub.c, FIRST_PAGE_CURSOR);
  assert.equal(res.postsBySub.a.length, 99);
});

test('followed users (u_name) route to /user/{name}/submitted and never mix into /r/ multi-paths', async () => {
  const path = buildSourceListingPath('u_SrGrafo', 'top', 'all', null, 100);
  assert.ok(path.startsWith('/user/SrGrafo/submitted?'));
  assert.ok(path.includes('sort=top'));
  assert.ok(path.includes('t=all'));

  const { fetchListings, calls } = setup({ u_artist: ids('art', 4), pics: ids('pics', 4) });
  const res = await fetchListings({ subs: ['u_artist', 'pics'], sort: 'top', t: 'all' });
  assert.ok(calls.some((c) => c.startsWith('/user/artist/submitted')));
  assert.equal(res.postsBySub.u_artist.length, 4);
  assert.equal(res.postsBySub.pics.length, 4);
});

test('solo 403/404 dead-end sources are cached so repeated calls do not burn budget', async () => {
  const { fetchListings, calls } = setup(
    { banned: [] },
    { fail: () => '404 Not Found' },
  );
  const first = await fetchListings({ subs: ['banned'], sort: 'top', t: 'all' });
  assert.ok(first.exhaustedSubs.includes('banned'));
  assert.equal(calls.length, 1);

  const second = await fetchListings({ subs: ['banned'], sort: 'top', t: 'all' });
  assert.ok(second.exhaustedSubs.includes('banned'));
  assert.equal(calls.length, 1, 'cached dead end should not trigger another upstream request');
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

test('planListingGroups runs solo by default and only groups similar-median subs when explicitly requested', () => {
  const many = Array.from({ length: 10 }, (_, i) => `s${i}`);
  // Default groupSize = 1 -> strictly solo so mega-subs never starve small subs
  assert.equal(planListingGroups(many, 1, 75).length, 10);

  // Explicit groupSize = 2 with known similar medians groups only comparable subs (within 3x)
  const groups = planListingGroups(['mega', 'tiny', 'mid1', 'mid2', 'u_creator'], 2, 300, {
    mega: 50000,
    mid1: 120,
    mid2: 100,
    tiny: 10,
  });
  assert.ok(groups.some((g) => g.length === 2 && g.includes('mid1') && g.includes('mid2')));
  assert.ok(groups.some((g) => g.length === 1 && g[0] === 'mega'));
  assert.ok(groups.some((g) => g.length === 1 && g[0] === 'tiny'));
  assert.ok(groups.some((g) => g.length === 1 && g[0] === 'u_creator'));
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

test('a small page already loaded does not answer for a large one, and urgent requests go first', async () => {
  const { fetchListings, calls } = setup({ cats: ids('cats', 200) });
  const base = { subs: ['cats'], sort: 'top' as const, t: 'week' as const };
  assert.equal((await fetchListings({ ...base, limit: 30 })).postsBySub.cats.length, 30);
  assert.equal((await fetchListings({ ...base, limit: 100 })).postsBySub.cats.length, 100);
  assert.equal(calls.length, 2);
  const run = createLimiter(1);
  const order: string[] = [];
  const add = (name: string, urgent?: boolean) => run(async () => void order.push(name), urgent);
  await Promise.all([add('a'), add('b'), add('c'), add('d', true)]);
  assert.deepEqual(order, ['a', 'd', 'b', 'c']);
});

test('answers that came in together are joined', async () => {
  const { fetchListings } = setup({ a: ids('a', 3), b: ids('b', 40) });
  const get = (sub: string) => fetchListings({ subs: [sub], sort: 'top', t: 'week', limit: 30 });
  const joined = joinListings([await get('a'), await get('b')]);
  assert.deepEqual([joined.postsBySub.a.length, joined.postsBySub.b.length], [3, 30]);
  assert.deepEqual(joined.exhaustedSubs, ['a']);
  assert.deepEqual(joined.soloSubs, ['a', 'b']);
  assert.equal(joined.cursorsBySub.b, 't3_b_29');
});

test('a community Reddit refused for asking too much is still to be asked, not unavailable', async () => {
  let refuse = true;
  const { fetchListings } = setup(
    { cats: ids('cats', 3), dogs: ids('dogs', 3) },
    { fail: (p) => refuse && p.includes('dogs') && 'Reddit API error 429' },
  );
  const base = { subs: ['cats', 'dogs'], sort: 'hot' as const, t: 'week' as const };
  const first = await fetchListings(base);
  assert.deepEqual(first.deferredSubs, ['dogs']);
  assert.deepEqual(first.errorsBySub, {});
  refuse = false;
  const second = await fetchListings({ ...base, subs: first.deferredSubs! });
  assert.equal(second.postsBySub.dogs.length, 3);
});
