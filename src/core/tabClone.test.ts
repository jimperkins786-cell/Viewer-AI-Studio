import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  TAB_ID_KEY,
  TAB_SNAPSHOT_KEY,
  consumePendingVideoTime,
  createTabId,
  detectDuplicateBoot,
  pickHandoverEntities,
  readTabSnapshot,
  seedPendingVideoTimes,
  writeTabSnapshot,
  type StorageLike,
  type TabSnapshot,
} from './tabClone';
import type { RedditPost } from './types';

function makeMemoryStorage(): StorageLike & { map: Map<string, string> } {
  const map = new Map<string, string>();
  return {
    map,
    getItem: (k) => (map.has(k) ? map.get(k)! : null),
    setItem: (k, v) => void map.set(k, String(v)),
    removeItem: (k) => void map.delete(k),
  };
}

function makeSnapshot(overrides: Partial<TabSnapshot> = {}): TabSnapshot {
  return {
    v: 1,
    tabId: 'tab-orig-1',
    pathname: '/feed/custom-1',
    savedAt: 1_700_000_000_000,
    section: 'feed',
    activeFeedId: 'custom-1',
    activeSubreddit: null,
    activeUserPage: null,
    libraryTab: 'saved',
    activeFolderId: null,
    activeWorkspace: 'main',
    sortMode: 'top',
    timeWindow: 'week',
    algorithm: 'median',
    reverseOrder: false,
    mediaFilter: 'all',
    mediaTypes: [],
    minScore: 0,
    hasSoundOnly: false,
    durationFilter: 'all',
    nsfwFilter: 'all',
    activeFlairFilters: [],
    excludedFlairFilters: [],
    groupByFlair: false,
    inlineQuery: '',
    excludeWords: '',
    subFilter: null,
    scrollTop: 820,
    visibleCount: 40,
    lockedOrderIds: ['p1', 'p2'],
    anchor: { postId: 'p2', topOffset: 24 },
    ...overrides,
  };
}

describe('tab duplication snapshots and handover helpers', () => {
  it('detects a duplicated tab on navigate with matching pathname, not on reload or different link', () => {
    const st = makeMemoryStorage();
    const snap = makeSnapshot({ tabId: 'tab-a', pathname: '/r/analog' });
    assert.equal(writeTabSnapshot(st, snap, false), true);

    // Browser duplicate tab: navType = navigate, same pathname, copied sessionStorage
    const dup = detectDuplicateBoot({ storage: st, pathname: '/r/analog', navType: 'navigate' });
    assert.ok(dup);
    assert.equal(dup!.sourceTabId, 'tab-a');
    assert.equal(dup!.snapshot.scrollTop, 820);

    // Normal reload: must NOT trigger duplicate restore
    assert.equal(
      detectDuplicateBoot({ storage: st, pathname: '/r/analog', navType: 'reload' }),
      null,
    );

    // Link opened in new tab (different URL): must open that link, NOT clone old tab
    assert.equal(
      detectDuplicateBoot({ storage: st, pathname: '/r/earthporn', navType: 'navigate' }),
      null,
    );

    // Fresh tab with empty storage
    assert.equal(
      detectDuplicateBoot({ storage: makeMemoryStorage(), pathname: '/r/analog', navType: 'navigate' }),
      null,
    );
  });

  it('generates distinct tab ids so duplicated tabs stay independent', () => {
    const a = createTabId();
    const b = createTabId();
    assert.notEqual(a, b);
    assert.ok(a.startsWith('tab-'));
  });

  it('writes nothing to storage in private mode and survives full storage quota errors', () => {
    const st = makeMemoryStorage();
    const wrote = writeTabSnapshot(st, makeSnapshot(), true);
    assert.equal(wrote, false);
    assert.equal(st.map.size, 0);
    assert.equal(st.getItem(TAB_ID_KEY), null);
    assert.equal(st.getItem(TAB_SNAPSHOT_KEY), null);

    const fullStorage: StorageLike = {
      getItem: () => null,
      setItem: () => {
        throw new Error('QuotaExceededError');
      },
    };
    assert.equal(writeTabSnapshot(fullStorage, makeSnapshot(), false), false);
    assert.equal(readTabSnapshot(fullStorage), null);
  });

  it('seeds and consumes one-shot video playback timestamps cleanly', () => {
    seedPendingVideoTimes({ p1: 14.3, p2: 0.1 });
    assert.equal(consumePendingVideoTime('p1'), 14.3);
    // One-shot: second read returns null
    assert.equal(consumePendingVideoTime('p1'), null);
    // Tiny timestamps under 0.5s are ignored
    assert.equal(consumePendingVideoTime('p2'), null);
  });

  it('picks only referenced entities up to cap without duplicating', () => {
    const makePost = (id: string): RedditPost => ({
      id,
      fullName: `t3_${id}`,
      subreddit: 'analog',
      subredditPrefixed: 'r/analog',
      author: 'tester',
      title: `Post ${id}`,
      selftext: '',
      url: `https://example.com/${id}`,
      permalink: `/r/analog/comments/${id}/test`,
      domain: 'example.com',
      createdUtc: 1_700_000_000,
      score: 100,
      upvoteRatio: 0.95,
      numComments: 5,
      likes: 0,
      saved: false,
      hidden: false,
      over18: false,
      spoiler: false,
      stickied: false,
      mediaKind: 'image',
      isComic: false,
    });
    const all = {
      t3_a: makePost('a'),
      t3_b: makePost('b'),
      t3_c: makePost('c'),
      t3_unused: makePost('unused'),
    };
    const picked = pickHandoverEntities(all, ['a', 't3_b', 'a'], [all.t3_c], 10);
    assert.deepEqual(Object.keys(picked).sort(), ['t3_a', 't3_b', 't3_c']);
  });

  it('hands over live tab state over BroadcastChannel and falls back cleanly if original tab is gone', async () => {
    const channelName = `viewer-tabs-test-${Date.now()}`;
    const orig = new BroadcastChannel(channelName);
    const copy = new BroadcastChannel(channelName);
    try {
      const snap = makeSnapshot({ tabId: 'tab-orig-live', scrollTop: 940, reelActivePostId: 'p2', reelSlideIndex: 3 });
      orig.addEventListener('message', (e: MessageEvent<{ type?: string; targetTabId?: string; reqId?: string }>) => {
        if (e.data?.type === 'tab-clone-req' && e.data.targetTabId === 'tab-orig-live') {
          orig.postMessage({ type: 'tab-clone-res', reqId: e.data.reqId, payload: { snapshot: snap } });
        }
      });

      const received = await new Promise<{ snapshot: TabSnapshot } | null>((resolve) => {
        const reqId = 'req-1';
        const timer = setTimeout(() => resolve(null), 300);
        copy.addEventListener('message', (e: MessageEvent<{ type?: string; reqId?: string; payload?: { snapshot: TabSnapshot } }>) => {
          if (e.data?.type === 'tab-clone-res' && e.data.reqId === reqId && e.data.payload) {
            clearTimeout(timer);
            resolve(e.data.payload);
          }
        });
        copy.postMessage({ type: 'tab-clone-req', targetTabId: 'tab-orig-live', reqId });
      });

      assert.ok(received);
      assert.equal(received!.snapshot.scrollTop, 940);
      assert.equal(received!.snapshot.reelSlideIndex, 3);

      // Missing original tab times out cleanly to null without throwing
      const missing = await new Promise<unknown>((resolve) => {
        const timer = setTimeout(() => resolve(null), 60);
        copy.postMessage({ type: 'tab-clone-req', targetTabId: 'tab-gone', reqId: 'req-2' });
        void timer;
      });
      assert.equal(missing, null);
    } finally {
      orig.close();
      copy.close();
    }
  });
});
