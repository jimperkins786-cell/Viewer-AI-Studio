import { after, before, beforeEach, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { feedPath, parseAppPath } from './appLinks';
import {
  makeComboFeedId,
  parseComboFeedId,
  reorderGroupsList,
  resolveGroupOrComboName,
  resolveGroupOrComboSubs,
} from './feedGroups';
import { LOCAL_CAPS, PrefsTracker } from './prefsSync';
import { cloudDocToPrefs, mergeCloudPrefs, sanitizeCloudPrefs } from './cloudSyncSanitizer';
import { reconcileMultireddits } from './syncReconciler';
import type { FeedConfig, FeedGroup } from './types';

type AnyRec = Record<string, unknown>;

const storage = new Map<string, string>();
const session = new Map<string, string>();
const realFetch = globalThis.fetch;
let useViewerStore: typeof import('../store/viewerStore').useViewerStore;
const fetchedBatches: string[][] = [];

const json = (v: unknown, status = 200) =>
  new Response(JSON.stringify(v), { status, headers: { 'content-type': 'application/json' } });

before(async () => {
  globalThis.fetch = (async (input: unknown) => {
    const url = String(input);
    if (url.startsWith('/api/posts?')) {
      const qs = new URLSearchParams(url.split('?')[1] || '');
      const subs = (qs.get('subs') || '').split(',').filter(Boolean);
      fetchedBatches.push(subs);
      return json({
        postsBySub: {},
        cursorsBySub: {},
        exhaustedSubs: subs,
        errorsBySub: {},
        source: 'seed',
      });
    }
    return json({ ok: true });
  }) as unknown as typeof fetch;

  await import('./firebase');
  const w = globalThis as unknown as AnyRec;
  w.window = globalThis;
  w.document = {
    visibilityState: 'visible',
    addEventListener() {},
    removeEventListener() {},
    getElementById: () => null,
    querySelector: () => null,
    querySelectorAll: () => [],
    documentElement: {
      setAttribute() {},
      style: {} as AnyRec,
      classList: { add() {}, remove() {} },
    },
  };
  w.localStorage = {
    getItem: (k: string) => (storage.has(k) ? storage.get(k)! : null),
    setItem: (k: string, v: string) => void storage.set(k, String(v)),
    removeItem: (k: string) => void storage.delete(k),
  };
  w.sessionStorage = {
    getItem: (k: string) => (session.has(k) ? session.get(k)! : null),
    setItem: (k: string, v: string) => void session.set(k, String(v)),
    removeItem: (k: string) => void session.delete(k),
  };
  w.location = { hash: '', search: '', pathname: '/', hostname: 'localhost', origin: 'http://localhost', protocol: 'http:', href: 'http://localhost/' };
  w.addEventListener = () => {};
  w.removeEventListener = () => {};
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
  fetchedBatches.length = 0;
});

describe('feed groups and ad-hoc multi-browse', () => {
  const sampleFeeds: FeedConfig[] = [
    { id: 'multi-art', name: 'Art Multi', kind: 'multi', sourcePath: 'user/a/m/art', subreddits: ['art', 'Analog', 'designporn'] },
    { id: 'custom-photo', name: 'Photo', kind: 'custom', subreddits: ['analog', 'earthporn', 'space'] },
    { id: 'custom-code', name: 'Code', kind: 'custom', subreddits: ['programming', 'unixporn'] },
  ];

  it('deduplicates subreddits across mixed Reddit multireddits and custom feeds and ignores missing members', () => {
    const groups: FeedGroup[] = [
      { id: 'group-1', name: 'Visuals', feedIds: ['multi-art', 'custom-photo', 'deleted-feed-id'] },
    ];
    const resolved = resolveGroupOrComboSubs('group-1', sampleFeeds, groups);
    assert.ok(resolved);
    assert.deepEqual(resolved!.subreddits, ['art', 'analog', 'designporn', 'earthporn', 'space']);
    assert.deepEqual(resolved!.missingFeedIds, ['deleted-feed-id']);
    assert.equal(resolved!.resolvedFeeds.length, 2);

    // Unknown group ID (e.g. link opened before prefs sync) returns empty cleanly instead of crashing
    const unloaded = resolveGroupOrComboSubs('group-not-synced-yet', sampleFeeds, groups);
    assert.ok(unloaded);
    assert.deepEqual(unloaded!.subreddits, []);
  });

  it('round-trips group and combo multi-browse links cleanly through appLinks', () => {
    const groupLink = feedPath('group-1700000000000-ab12');
    const parsedGroup = parseAppPath(groupLink);
    assert.deepEqual(parsedGroup, { kind: 'feed', feedId: 'group-1700000000000-ab12' });

    const comboId = makeComboFeedId(['multi-art', 'custom-photo', 'multi-art']);
    assert.deepEqual(parseComboFeedId(comboId), ['multi-art', 'custom-photo']);
    const comboLink = feedPath(comboId);
    const parsedCombo = parseAppPath(comboLink);
    assert.deepEqual(parsedCombo, { kind: 'feed', feedId: comboId });
    assert.equal(resolveGroupOrComboName(comboId, sampleFeeds, []), 'Art Multi + Photo');
  });

  it('keeps feeds intact when deleting a group, survives reconcileMultireddits, and caps initial wave on 120+ subs', async () => {
    const get = useViewerStore.getState;
    const bigFeeds: FeedConfig[] = Array.from({ length: 6 }, (_, i) => ({
      id: i === 0 ? 'multi-user-a-m-big' : `custom-big-${i}`,
      name: `Big ${i}`,
      kind: i === 0 ? 'multi' : 'custom',
      ...(i === 0 ? { sourcePath: 'user/a/m/big' } : {}),
      subreddits: Array.from({ length: 25 }, (_, j) => `sub_${i * 20 + j}`), // overlaps 5 subs between neighbors -> 125 unique
    }));

    get().runWithoutUndo(() => {
      useViewerStore.setState({
        section: 'feed',
        activeSubreddit: null,
        feeds: bigFeeds,
        feedGroups: [],
        activeFeedId: bigFeeds[0].id,
      });
    });

    const grp = get().createFeedGroup('Mega Bundle', bigFeeds.map((f) => f.id));
    assert.ok(grp);
    await get().selectFeed(grp!.id);
    const activeSubs = get().getActiveSubreddits();
    assert.equal(activeSubs.length, 125, '125 unique subreddits resolved through subsOfFeed');

    // Initial wave respects FIRST_WAVE_SOLO (32) rather than firing 125 requests at once
    assert.ok(fetchedBatches.length > 0);
    assert.ok(fetchedBatches[0].length <= 32, `Expected first wave <= 32, got ${fetchedBatches[0].length}`);

    // Reconciling multireddits from Reddit must not drop the group's membership
    const reconciled = reconcileMultireddits(get().feeds, [
      {
        name: 'big',
        displayName: 'Big 0 Renamed',
        path: '/user/a/m/big',
        subreddits: bigFeeds[0].subreddits,
        visibility: 'private',
      },
    ]);
    assert.equal(reconciled[0].id, 'multi-user-a-m-big');
    assert.equal(get().feedGroups[0].feedIds.includes('multi-user-a-m-big'), true);

    // Deleting the group never deletes any of its member feeds
    const countBefore = get().feeds.length;
    get().deleteFeedGroup(grp!.id);
    assert.equal(get().feeds.length, countBefore);
    assert.notEqual(get().activeFeedId, grp!.id);
  });

  it('reorders groups and merges two devices via cloud sync without adding unknown Firestore fields', () => {
    const rules = fs.readFileSync(path.resolve('firestore.rules'), 'utf8');
    const allowListMatch = rules.match(/function hasValidPrefsFields[\s\S]*?hasOnly\(\[([\s\S]*?)\]\)/);
    assert.ok(allowListMatch);
    const allowedTopLevel = new Set(
      Array.from(allowListMatch![1].matchAll(/'([^']+)'/g)).map((m) => m[1]),
    );

    const g1: FeedGroup = { id: 'group-1000', name: 'Alpha', feedIds: ['f1'], updatedAt: 1000 };
    const g2: FeedGroup = { id: 'group-2000', name: 'Beta', feedIds: ['f2'], updatedAt: 2000 };
    assert.deepEqual(
      reorderGroupsList([g1, g2], 0, 1).map((g) => g.id),
      ['group-2000', 'group-1000'],
    );

    const baseValues = {
      settings: { theme: 'amoled' },
      weightsBySub: {},
      weightSets: [],
      feeds: [],
      readPostIds: [],
      searchHistory: [],
      savedFolders: [],
      followedUsers: [],
      mutedUsers: [],
      userTags: {},
      filterPresets: [],
      sortBySubreddit: {},
      viewedMediaUrls: [],
      savedAtByPost: {},
      creatorVisits: {},
    };

    const devA = new PrefsTracker(null, { ...baseValues, feedGroups: [] }, 'web-a');
    const devB = new PrefsTracker(null, { ...baseValues, feedGroups: [] }, 'web-b');

    devA.capture({ ...baseValues, feedGroups: [g1] }, 1000);
    devB.capture({ ...baseValues, feedGroups: [g2] }, 2000);

    const cloudA = sanitizeCloudPrefs(devA.toPayload(LOCAL_CAPS, 1000), 'uid_1', 1000);
    for (const key of Object.keys(cloudA)) {
      assert.ok(allowedTopLevel.has(key), `Unexpected cloud top-level key: ${key}`);
    }

    const mergedCloud = mergeCloudPrefs(
      cloudA as unknown as Record<string, unknown>,
      devB.toPayload(LOCAL_CAPS, 2000),
      'uid_1',
      2000,
    );
    const patchA = devA.mergeRemote(cloudDocToPrefs(mergedCloud.fields as unknown as Record<string, unknown>), 2500);
    assert.deepEqual(
      patchA.feedGroups?.map((g) => g.id).sort(),
      ['group-1000', 'group-2000'],
    );
  });
});
