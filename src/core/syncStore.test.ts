import { after, before, beforeEach, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { mergePrefsPayloads } from './prefsSync';
import type { RedditPost } from './types';

/**
 * Drives the real store (no React, no network) against a stubbed /api and a stubbed browser window,
 * so every rule about what a merge may do to this device is checked where it actually runs.
 */

type AnyRec = Record<string, unknown>;

const store = new Map<string, string>();
let serverPrefs: AnyRec | null = null;
let serverStats: AnyRec | null = null;
let failPosts = 0;
const posts: Array<{ url: string; body: AnyRec }> = [];
const realFetch = globalThis.fetch;
const listeners = new Map<string, Set<(e: unknown) => void>>();
const doc = {
  visibilityState: 'visible',
  addEventListener: (t: string, cb: (e: unknown) => void) => {
    if (!listeners.has(t)) listeners.set(t, new Set());
    listeners.get(t)!.add(cb);
  },
  removeEventListener: (t: string, cb: (e: unknown) => void) => listeners.get(t)?.delete(cb),
  getElementById: () => null,
  querySelector: () => null,
  querySelectorAll: () => [],
  documentElement: {
    setAttribute() {},
    style: {} as AnyRec,
    classList: { add() {}, remove() {} },
  },
};

const json = (v: unknown, status = 200) =>
  new Response(JSON.stringify(v), { status, headers: { 'content-type': 'application/json' } });

const fakeFetch = async (input: unknown, init?: { method?: string; body?: string }) => {
  const url = String(input);
  const isPost = init?.method === 'POST';
  if (isPost && url.startsWith('/api/sync/')) {
    const body = JSON.parse(init!.body || '{}') as AnyRec;
    posts.push({ url, body });
    if (failPosts > 0) {
      failPosts -= 1;
      return json({ error: 'disk full' }, 500);
    }
    if (url === '/api/sync/prefs') return json({ ok: true, prefs: mergeAsServer(body) });
    return json({ ok: true, ledger: body.ledger });
  }
  if (url === '/api/sync/prefs') return json(serverPrefs);
  if (url === '/api/sync/stats') return json(serverStats);
  return json({ error: 'offline test' }, 503);
};

/** What the real server does with an upload. */
const mergeAsServer = (body: AnyRec) => (serverPrefs = mergePrefsPayloads(serverPrefs, body) as unknown as AnyRec);

const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
let useViewerStore: typeof import('../store/viewerStore').useViewerStore;

before(async () => {
  globalThis.fetch = fakeFetch as unknown as typeof fetch;
  // firebase.ts probes the network at import time when a window exists, so load it first.
  await import('./firebase');
  const w = globalThis as unknown as AnyRec;
  w.window = globalThis;
  w.document = doc;
  w.localStorage = {
    getItem: (k: string) => (store.has(k) ? store.get(k)! : null),
    setItem: (k: string, v: string) => void store.set(k, String(v)),
    removeItem: (k: string) => void store.delete(k),
  };
  w.location = { hash: '', search: '', pathname: '/', hostname: 'localhost', origin: 'http://localhost', protocol: 'http:', href: 'http://localhost/' };
  w.addEventListener = doc.addEventListener;
  w.removeEventListener = doc.removeEventListener;
  w.dispatchEvent = () => true;
  w.requestAnimationFrame = (cb: () => void) => setTimeout(cb, 0);
  w.CustomEvent ??= class {};
  ({ useViewerStore } = await import('../store/viewerStore'));
});

after(() => {
  globalThis.fetch = realFetch;
  setTimeout(() => process.exit(process.exitCode ?? 0), 50).unref();
});

beforeEach(() => {
  posts.length = 0;
  failPosts = 0;
  serverPrefs = null;
  serverStats = null;
});

const get = () => useViewerStore.getState();
const oldDoc = (over: AnyRec = {}): AnyRec => ({
  weightsBySub: {},
  customFeeds: [],
  readPostIds: [],
  settings: {},
  searchHistory: [],
  savedFolders: [],
  followedUsers: [],
  mutedUsers: [],
  userTags: {},
  filterPresets: [],
  sortBySubreddit: {},
  viewedMediaUrls: [],
  savedAtByPost: {},
  updatedAt: 1,
  ...over,
});

describe('store merge rules (faults 1, 2, 3, 5)', () => {
  it('an older remote copy does not overwrite newer local settings, weights or sorts', async () => {
    get().updateSettings({ theme: 'midnight' });
    get().setSubWeight('pics', 1.5);
    serverPrefs = oldDoc({
      settings: { theme: 'sepia' },
      weightsBySub: { pics: 0.5 },
      updatedAt: Date.now() - 86_400_000,
    });
    await get().boot();
    assert.equal(get().settings.theme, 'midnight');
    assert.equal(get().weightsBySub.pics, 1.5);
  });

  it('a folder and preset made here survive a remote list that lacks them', async () => {
    const f = get().createSavedFolder('Local only');
    get().saveFilterPreset('Local preset');
    const feed = get().createCustomFeed('Local feed', ['pics']);
    serverPrefs = oldDoc({
      customFeeds: [{ id: 'custom-1700000000000', name: 'Other', subreddits: ['a'], kind: 'custom' }],
      savedFolders: [
        { id: 'folder-1700000000000-abc', name: 'Remote', postIds: ['t3_x'], savedAtByPost: {}, createdAt: 1700000000000 },
      ],
      filterPresets: [{ id: 'preset-1700000000000', name: 'R', includeWords: '', excludeWords: '', mediaFilter: 'all', minScore: 0 }],
    });
    await get().boot();
    assert.deepEqual(get().savedFolders.map((x) => x.name).sort(), ['Local only', 'Remote']);
    assert.ok(get().savedFolders.some((x) => x.id === f.id));
    assert.equal(get().filterPresets.length, 2);
    assert.ok(get().feeds.some((x) => x.id === feed.id));
    assert.ok(get().feeds.some((x) => x.name === 'Other'));
  });

  it('unfollow, unmute, untag, unread and removing a post from a folder do not come back', async () => {
    get().toggleFollowUser('alice');
    get().toggleMuteUser('bob');
    get().setUserTag('carol', 'friend');
    const f = get().createSavedFolder('F');
    get().togglePostInFolder(f.id, 't3_1');
    get().markPostRead('p1');
    const stale = oldDoc({
      followedUsers: ['alice'],
      mutedUsers: ['bob'],
      userTags: { carol: { ...get().userTags.carol } },
      savedFolders: [{ ...get().savedFolders.find((x) => x.id === f.id)! }],
      readPostIds: ['p1'],
    });
    await wait(3);
    get().toggleFollowUser('alice');
    get().toggleMuteUser('bob');
    get().removeUserTag('carol');
    get().togglePostInFolder(f.id, 't3_1');
    get().markPostRead('p1', false);
    serverPrefs = stale;
    await get().boot();
    assert.deepEqual(get().followedUsers, []);
    assert.deepEqual(get().mutedUsers, []);
    assert.equal(get().userTags.carol, undefined);
    assert.deepEqual(get().savedFolders.find((x) => x.id === f.id)!.postIds, []);
    assert.equal(get().readPostIds.has('p1'), false);
  });

  it('a merge leaves per-device settings alone and never locks an unlocked session', async () => {
    get().updateSettings({ uiScale: 1.25, enablePinLock: true, pinHash: 'abc' });
    assert.equal(get().pinLocked, false);
    serverPrefs = oldDoc({ settings: { uiScale: 0.8, layoutMode: 'split', enablePinLock: true, pinHash: 'abc' } });
    const layout = get().settings.layoutMode;
    await get().boot();
    assert.equal(get().settings.uiScale, 1.25);
    assert.equal(get().settings.layoutMode, layout);
    assert.equal(get().pinLocked, false);
  });
});

describe('delivery (fault 6)', () => {
  it('a failed save is tried again and is visible in the store', async () => {
    await wait(1200);
    posts.length = 0;
    failPosts = 1;
    get().updateSettings({ theme: 'graphite' });
    await wait(4500);
    const sent = posts.filter((p) => p.url === '/api/sync/prefs');
    assert.ok(sent.length >= 2, `expected a retry, saw ${sent.length} request(s)`);
  });

  it('says that a save failed, and that it went through later', async () => {
    get().setSection('account');
    failPosts = 1;
    get().updateSettings({ theme: 'paper' });
    await wait(900);
    assert.equal(get().syncStatus.local.phase, 'failed');
    assert.match(get().syncStatus.local.reason!, /500/);
    await wait(3400);
    assert.notEqual(get().syncStatus.local.phase, 'failed');
    get().setSection('feed');
  });

  it('sends what is waiting when the app is hidden, and writes it to this device at once', async () => {
    await get().syncStatsWithServer();
    posts.length = 0;
    get().markPostRead('hide-1');
    get().recordActiveTick(5);
    doc.visibilityState = 'hidden';
    listeners.get('visibilitychange')!.forEach((cb) => cb({}));
    const saved = JSON.parse(store.get('viewer_prefs_v2')!) as { readPostIds: string[] };
    assert.ok(saved.readPostIds.includes('hide-1'));
    await wait(50);
    assert.deepEqual(posts.map((p) => p.url).sort(), ['/api/sync/prefs', '/api/sync/stats']);
    doc.visibilityState = 'visible';
  });

  it('writes the ledger to this device now and then, not on every tick', async () => {
    let writes = 0;
    const ls = (globalThis as unknown as { localStorage: { setItem: (k: string, v: string) => void } }).localStorage;
    const set = ls.setItem;
    ls.setItem = (k, v) => {
      if (/stats/i.test(k)) writes += 1;
      set(k, v);
    };
    for (let i = 0; i < 200; i += 1) get().recordScrollDelta(500);
    ls.setItem = set;
    assert.equal(writes, 0);
  });
});

describe('statistics and visits in the store', () => {
  const post = { id: 's1', fullName: 't3_s1', title: 'T', subreddit: 'pics', author: 'Ann', permalink: '/x', mediaKind: 'image', over18: false } as RedditPost;

  it('incognito records nothing at all', async () => {
    get().setSection('stats');
    const before = JSON.stringify([get().activityStats.devices, get().creatorVisits, [...get().viewedMediaUrls]]);
    get().setIncognitoMode(true);
    assert.equal(get().incognitoMode, true);
    get().recordPostView(post);
    get().recordVideoWatchSec(30, post);
    get().recordActiveTick(5);
    get().recordScrollDelta(900);
    get().recordSubVisit('pics');
    get().recordUserVisit('ann');
    get().recordFeedVisit('f', 'F');
    get().markCreatorVisited('Ann');
    get().setSection('feed');
    get().setSection('stats');
    assert.equal(JSON.stringify([get().activityStats.devices, get().creatorVisits, [...get().viewedMediaUrls]]), before);
    get().setIncognitoMode(false);
    assert.equal(get().incognitoMode, false);
  });

  it('remembers when a creator was last opened, 500 at most', async () => {
    get().markCreatorVisited('u/Ann');
    assert.ok(Date.now() - get().creatorVisits.ann < 1000);
    get().markCreatorVisited('[deleted]');
    assert.equal('[deleted]' in get().creatorVisits, false);
    serverPrefs = oldDoc({ creatorVisits: { ann: 5, zoe: 7 } });
    await get().boot();
    assert.ok(get().creatorVisits.ann > 5);
    assert.equal(get().creatorVisits.zoe, 7);
    for (let i = 0; i < 520; i += 1) get().markCreatorVisited(`c${i}`);
    assert.equal(Object.keys(get().creatorVisits).length, 500);
    assert.equal('zoe' in get().creatorVisits, false);
  });

  it('cleared stats do not return from the server', async () => {
    get().setSection('stats');
    get().recordPostView(post);
    const own = structuredClone(get().activityStats);
    await wait(5);
    await get().resetActivityStats();
    const sent = posts.filter((p) => p.url === '/api/sync/stats').at(-1)!;
    assert.equal(sent.body.replace, true);
    serverStats = own as unknown as AnyRec;
    await get().syncStatsWithServer();
    assert.equal(Object.values(get().activityStats.devices).reduce((n, b) => n + b.postsViewedTotal, 0), 0);
    get().setSection('feed');
  });

  it('a backup of any age cannot bring the reserved key into the settings', () => {
    get().importBackupJson(JSON.stringify({ settings: { _sync: 'x', theme: 'sepia' } }));
    assert.equal('_sync' in get().settings, false);
  });
});
