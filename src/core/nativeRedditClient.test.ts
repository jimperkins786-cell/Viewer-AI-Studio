import test from 'node:test';
import assert from 'node:assert/strict';
import {
  createNativeRedditClient,
  extractNativeAuthCode,
  NATIVE_INSTALLED_REDIRECT_URI,
} from './nativeRedditClient';

function makeStorage() {
  const map = new Map<string, string>();
  return {
    getItem: (k: string) => map.get(k) ?? null,
    setItem: (k: string, v: string) => {
      map.set(k, v);
    },
    removeItem: (k: string) => {
      map.delete(k);
    },
  };
}

function makeJsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

test('extractNativeAuthCode parses full redirect URLs, trailing #_, and bare codes', () => {
  assert.equal(
    extractNativeAuthCode('http://127.0.0.1/?state=abc&code=xyz123#_'),
    'xyz123',
  );
  assert.equal(extractNativeAuthCode('code=hello999#_'), 'hello999');
  assert.equal(extractNativeAuthCode('raw_code_42#_'), 'raw_code_42');
  assert.equal(extractNativeAuthCode('   '), null);
});

test('native client builds installed-app OAuth URL with permanent duration', async () => {
  const client = createNativeRedditClient({ storage: makeStorage(), clientId: 'testClient123' });
  const res = await client.getAuthUrl();
  assert.equal(res.mode, 'installed');
  assert.equal(res.redirectUri, NATIVE_INSTALLED_REDIRECT_URI);
  assert.ok(res.url.includes('client_id=testClient123'));
  assert.ok(res.url.includes('duration=permanent'));
  assert.ok(res.url.includes('redirect_uri=http%3A%2F%2F127.0.0.1'));
});

test('native client exchanges auth code, refreshes expired token on 401, and persists prefs', async () => {
  const calls: Array<{ url: string; auth?: string; method?: string }> = [];
  let voteAttempts = 0;

  const mockFetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    const headers = (init?.headers || {}) as Record<string, string>;
    calls.push({ url, auth: headers.Authorization, method: init?.method || 'GET' });

    if (url === 'https://www.reddit.com/api/v1/access_token') {
      const bodyStr = String(init?.body || '');
      if (bodyStr.includes('grant_type=authorization_code')) {
        return makeJsonResponse({
          access_token: 'tok_initial',
          refresh_token: 'ref_permanent',
          expires_in: 3600,
          scope: 'identity read vote',
        });
      }
      if (bodyStr.includes('grant_type=refresh_token')) {
        return makeJsonResponse({
          access_token: 'tok_refreshed',
          expires_in: 3600,
        });
      }
    }
    if (url.includes('/api/v1/me')) {
      return makeJsonResponse({ name: 'android_tester', inbox_count: 2 });
    }
    if (url.includes('/api/multi/mine')) {
      return makeJsonResponse([]);
    }
    if (url.includes('/subreddits/mine/subscriber')) {
      return makeJsonResponse({
        data: {
          after: null,
          children: [{ data: { display_name: 'analog' } }],
        },
      });
    }
    if (url.includes('/api/vote')) {
      voteAttempts += 1;
      if (voteAttempts === 1) {
        return makeJsonResponse({ error: 'expired' }, 401);
      }
      return makeJsonResponse({});
    }
    return makeJsonResponse({ data: { children: [], after: null } });
  }) as typeof fetch;

  const storage = makeStorage();
  const client = createNativeRedditClient({
    fetchFn: mockFetch,
    storage,
    clientId: 'testClient123',
  });

  const exchanged = await client.exchangeInstalledCode('http://127.0.0.1/?state=s&code=abc123#_');
  assert.equal(exchanged.ok, true);
  assert.equal(exchanged.username, 'android_tester');

  const voteResult = await client.vote('t3_demo1', 1);
  assert.deepEqual(voteResult, { ok: true, synced: true });
  assert.equal(voteAttempts, 2);
  assert.ok(calls.some((c) => c.url.includes('/api/vote') && c.auth === 'Bearer tok_refreshed'));

  await client.saveServerPrefs({
    weightsBySub: { analog: 2 },
    customFeeds: [],
    readPostIds: ['p1'],
    settings: { theme: 'amoled' },
    searchHistory: [],
    updatedAt: 12345,
  });
  const loaded = await client.loadServerPrefs();
  assert.equal(loaded?.weightsBySub.analog, 2);

  // A second save is merged with the first, not written over it.
  const second = await client.saveServerPrefs({
    weightsBySub: { comics: 1 },
    customFeeds: [],
    readPostIds: ['p2'],
    settings: {},
    searchHistory: [],
    updatedAt: 12346,
  });
  assert.deepEqual(second.prefs?.weightsBySub, { analog: 2, comics: 1 });
  assert.deepEqual([...second.prefs!.readPostIds].sort(), ['p1', 'p2']);
});

test('native client falls back to public reddit json when anonymous oauth grant is unavailable', async () => {
  const mockFetch = (async (input: RequestInfo | URL) => {
    const url = String(input);
    if (url.includes('/api/v1/access_token')) {
      return makeJsonResponse({ error: 'blocked' }, 403);
    }
    if (url.startsWith('https://www.reddit.com/r/popular/hot.json')) {
      return makeJsonResponse({
        data: {
          after: 't3_next',
          children: [
            {
              kind: 't3',
              data: {
                id: 'abc1',
                name: 't3_abc1',
                subreddit: 'space',
                title: 'Deep field galaxy',
                author: 'astro',
                score: 4200,
                num_comments: 98,
                created_utc: 1700000000,
                permalink: '/r/space/comments/abc1/deep_field/',
                url: 'https://i.redd.it/sample.jpg',
              },
            },
          ],
        },
      });
    }
    return makeJsonResponse({}, 404);
  }) as typeof fetch;

  const client = createNativeRedditClient({ fetchFn: mockFetch, storage: makeStorage() });
  const home = await client.fetchHomeFeed({ sort: 'best', t: 'week' });
  assert.equal(home.after, 't3_next');
  assert.equal(home.postsBySub.space?.length, 1);
  assert.equal(home.postsBySub.space?.[0].title, 'Deep field galaxy');
});

test('native client exchangeInstalledCode returns fast first page immediately and streams remaining subscription pages in background', async () => {
  const storage = makeStorage();
  const mockFetch = (async (input: RequestInfo | URL) => {
    const url = String(input);
    if (url === 'https://www.reddit.com/api/v1/access_token') {
      return makeJsonResponse({
        access_token: 'tok_fast',
        refresh_token: 'ref_fast',
        expires_in: 3600,
        scope: 'identity read mysubreddits',
      });
    }
    if (url.includes('/api/v1/me')) {
      return makeJsonResponse({ name: 'speed_runner', inbox_count: 1 });
    }
    if (url.includes('/api/multi/mine')) {
      return makeJsonResponse([]);
    }
    if (url.includes('/subreddits/mine/subscriber') && !url.includes('after=t5_p2')) {
      return makeJsonResponse({
        data: {
          after: 't5_p2',
          children: [{ data: { display_name: 'photography' } }],
        },
      });
    }
    if (url.includes('after=t5_p2')) {
      await new Promise((r) => setTimeout(r, 25));
      return makeJsonResponse({
        data: {
          after: null,
          children: [{ data: { display_name: 'cinematography' } }],
        },
      });
    }
    return makeJsonResponse({});
  }) as typeof fetch;

  const client = createNativeRedditClient({ fetchFn: mockFetch, storage, clientId: 'testFast' });
  const updates: string[][] = [];
  client.onAccountUpdated((info) => {
    updates.push([...info.subscribedSubs]);
  });

  const exchanged = await client.exchangeInstalledCode('http://127.0.0.1/?state=abc&code=fast99#_');
  assert.equal(exchanged.ok, true);
  assert.equal(exchanged.username, 'speed_runner');
  assert.deepEqual(exchanged.account?.subscribedSubs, ['photography']);

  // Wait briefly for background page 2 to finish and notify listeners
  await new Promise((r) => setTimeout(r, 70));
  assert.ok(
    updates.some((subs) => subs.includes('photography') && subs.includes('cinematography')),
  );
  const snapshot = client.getCachedAccountSnapshot();
  assert.ok(snapshot?.subscribedSubs.includes('cinematography'));
});

