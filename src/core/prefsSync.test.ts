import { after, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import type { PersistedPrefsPayload } from './apiClient';
import { cloudDocToPrefs, mergeCloudPrefs, sanitizeCloudPrefs } from './cloudSyncSanitizer';
import {
  CLOUD_CAPS,
  DEVICE_SETTING_KEYS,
  LOCAL_CAPS,
  PrefsTracker,
  SYNC_META_SETTING_KEY,
  canonicalJson,
  decodePrefs,
  encodePrefs,
  mergePrefsPayloads,
  mergeReplicas,
  samePrefs,
  stripReservedSettings,
  type PrefsValues,
} from './prefsSync';
import { FakeDoc, assertAccepted } from './testing/cloudFake';
import { oldMerge, oldSanitize } from './testing/oldClient';
import { DEFAULT_SETTINGS, STARTER_FEEDS, type FeedConfig, type SavedFolder } from './types';

// The Firestore SDK used for its validation keeps the process alive.
after(() => setTimeout(() => process.exit(process.exitCode ?? 0), 50).unref());

const T0 = 1_760_000_000_000;

function blank(): PrefsValues {
  return {
    settings: { ...DEFAULT_SETTINGS } as unknown as Record<string, unknown>,
    weightsBySub: {},
    feeds: STARTER_FEEDS,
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
    workspaceFeedIds: {},
    creatorVisits: {},
  };
}

class Device {
  state = blank();
  tracker: PrefsTracker;
  constructor(readonly id: string) {
    this.tracker = new PrefsTracker(null, this.state, id);
  }
  change(now: number, patch: Partial<PrefsValues>) {
    this.state = { ...this.state, ...patch };
    return this.tracker.capture(this.state, now);
  }
  set(now: number, settings: Record<string, unknown>) {
    return this.change(now, { settings: { ...this.state.settings, ...settings } });
  }
  payload(now: number) {
    return this.tracker.toPayload(LOCAL_CAPS, now);
  }
  absorb(remote: PersistedPrefsPayload, now: number) {
    const { customFeeds, settings, ...rest } = this.tracker.mergeRemote(remote, now);
    this.state = {
      ...this.state,
      ...rest,
      ...(settings ? { settings: { ...this.state.settings, ...settings } } : {}),
      ...(customFeeds ? { feeds: customFeeds } : {}),
    };
    // What a merge brings in must not look like a change made here.
    assert.equal(this.tracker.capture(this.state, now).changed, false);
  }
  restart(now: number) {
    const saved = JSON.parse(JSON.stringify({ ...this.payload(now), settings: this.state.settings }));
    this.state = JSON.parse(JSON.stringify({ ...this.state, readPostIds: [...this.state.readPostIds], viewedMediaUrls: [...this.state.viewedMediaUrls] }));
    this.tracker = new PrefsTracker(saved, this.state, this.id);
  }
  /** The cloud transaction. Returns whether it wrote. */
  sync(cloud: FakeDoc, now: number): boolean {
    const stored = cloud.read();
    const { fields, changed } = mergeCloudPrefs(stored, this.payload(now), 'u', now);
    if (changed) cloud.write(fields);
    if (stored) this.absorb(cloudDocToPrefs(stored), now);
    return changed;
  }
}

const legacy = (over: Partial<PersistedPrefsPayload> = {}): PersistedPrefsPayload => ({
  weightsBySub: {},
  customFeeds: [],
  readPostIds: [],
  settings: {},
  searchHistory: [],
  updatedAt: T0,
  ...over,
});

const folder = (id: string, name: string, postIds: string[] = [], extra: object = {}): SavedFolder =>
  ({ id, name, postIds, savedAtByPost: {}, createdAt: T0, ...extra }) as SavedFolder;

describe('prefs merge', () => {
  it('keeps the later change of each setting whichever way round the copies are merged', () => {
    const a = new Device('desktop-a');
    const b = new Device('mobile-b');
    a.set(T0 + 1000, { theme: 'midnight' });
    b.set(T0 + 2000, { theme: 'sepia' });
    b.set(T0 + 3000, { accent: 'sage' });
    a.set(T0 + 4000, { accent: 'amber' });
    const now = T0 + 5000;
    const ab = mergePrefsPayloads(a.payload(now), b.payload(now), LOCAL_CAPS, now);
    const ba = mergePrefsPayloads(b.payload(now), a.payload(now), LOCAL_CAPS, now);
    assert.equal(canonicalJson(ab), canonicalJson(ba));
    assert.equal(ab.settings.theme, 'sepia');
    assert.equal(ab.settings.accent, 'amber');
    assert.ok(samePrefs(ab, mergePrefsPayloads(ab, ab, LOCAL_CAPS, now)));
  });

  it('updatedAt says when something changed, not when it was uploaded', () => {
    const a = new Device('desktop-a');
    a.set(T0 + 1000, { theme: 'midnight' });
    assert.equal(a.payload(T0 + 9_999_999).updatedAt, T0 + 1000);
  });

  it('an edit beats a value already seen even if this clock runs behind', () => {
    const a = new Device('desktop-a');
    const b = new Device('mobile-b');
    a.set(T0 + 3_600_000, { theme: 'midnight' });
    b.absorb(a.payload(T0), T0);
    b.set(T0 + 10, { theme: 'paper' });
    a.absorb(b.payload(T0 + 20), T0 + 20);
    assert.equal(a.state.settings.theme, 'paper');
  });

  it('new boolean settings sync without being listed anywhere, device settings do not', () => {
    const a = new Device('desktop-a');
    const b = new Device('mobile-b');
    a.set(T0 + 1000, { someFutureToggle: true, uiScale: 1.3, layoutMode: 'split' });
    b.absorb(a.payload(T0 + 2000), T0 + 2000);
    assert.equal(b.state.settings.someFutureToggle, true);
    assert.equal(b.state.settings.uiScale, DEFAULT_SETTINGS.uiScale);
    assert.equal(b.state.settings.layoutMode, DEFAULT_SETTINGS.layoutMode);
    for (const k of DEVICE_SETTING_KEYS) assert.equal(k in a.payload(T0 + 2000).settings, false, k);
  });

  it('a fresh install takes over the settings last used on the same kind of device', () => {
    const a = new Device('mobile-old');
    a.set(T0 + 1000, { uiScale: 1.1 });
    a.set(T0 + 2000, { uiScale: 1.2 });
    const same = new Device('mobile-new');
    const other = new Device('desktop-new');
    same.absorb(a.payload(T0 + 3000), T0 + 3000);
    other.absorb(a.payload(T0 + 3000), T0 + 3000);
    assert.equal(same.state.settings.uiScale, 1.2);
    assert.equal(other.state.settings.uiScale, DEFAULT_SETTINGS.uiScale);
  });

  it('a PIN and its switch change together', () => {
    const a = new Device('desktop-a');
    const b = new Device('mobile-b');
    a.set(T0 + 1000, { enablePinLock: true, pinHash: 'h1' });
    b.absorb(a.payload(T0 + 1100), T0 + 1100);
    a.set(T0 + 2000, { enablePinLock: false, pinHash: '' });
    b.set(T0 + 3000, { pinHash: 'h2' });
    a.absorb(b.payload(T0 + 4000), T0 + 4000);
    assert.equal(a.state.settings.enablePinLock, true);
    assert.equal(a.state.settings.pinHash, 'h2');
  });

  it('mutes made on two devices are both kept', () => {
    const a = new Device('desktop-a');
    const b = new Device('mobile-b');
    a.set(T0 + 1000, { mutedKeywords: ['one'] });
    b.set(T0 + 2000, { mutedKeywords: ['two'] });
    a.absorb(b.payload(T0 + 3000), T0 + 3000);
    assert.deepEqual(a.state.settings.mutedKeywords, ['one', 'two']);
  });

  it('a smart folder passes through untouched and its name and rule go together', () => {
    const rule = { kind: 'smart', subs: ['a', 'b'], minScore: 10, over18: false };
    const a = new Device('desktop-a');
    const b = new Device('mobile-b');
    a.change(T0 + 1000, { savedFolders: [folder('folder-1', 'Old', ['t3_1'], { rule })] });
    b.absorb(a.payload(T0 + 1500), T0 + 1500);
    a.change(T0 + 2000, { savedFolders: [folder('folder-1', 'New', ['t3_1'], { rule: { ...rule, minScore: 50 } })] });
    b.change(T0 + 3000, { savedFolders: [{ ...b.state.savedFolders[0], postIds: ['t3_2', 't3_1'] }] });
    const cloud = new FakeDoc('prefs');
    a.sync(cloud, T0 + 4000);
    b.sync(cloud, T0 + 4100);
    a.sync(cloud, T0 + 4200);
    for (const d of [a, b]) {
      const f = d.state.savedFolders[0] as SavedFolder & { rule: typeof rule; updatedAt: number };
      assert.equal(f.name, 'New');
      assert.deepEqual(f.rule, { ...rule, minScore: 50 });
      assert.deepEqual(f.postIds, ['t3_2', 't3_1']);
      assert.equal(typeof f.updatedAt, 'number');
    }
  });

  it('an emptied list empties the other device too', () => {
    const a = new Device('desktop-a');
    const b = new Device('mobile-b');
    a.change(T0 + 1000, { feeds: [...STARTER_FEEDS, { id: 'custom-1', name: 'X', subreddits: ['x'], kind: 'custom' }] });
    b.absorb(a.payload(T0 + 1500), T0 + 1500);
    assert.equal(b.state.feeds.length, 4);
    a.change(T0 + 2000, { feeds: [] });
    b.absorb(a.payload(T0 + 2500), T0 + 2500);
    assert.equal(b.state.feeds.length, 0);
  });

  it('clearing the search history also covers searches made earlier on other devices', () => {
    const entry = (q: string, timestamp: number) => ({ id: `posts:all:${q}`, query: q, kind: 'posts' as const, timestamp });
    const a = new Device('desktop-a');
    const b = new Device('mobile-b');
    a.change(T0 + 1000, { searchHistory: [entry('a1', T0 + 900), entry('a2', T0 + 950)] });
    b.change(T0 + 1200, { searchHistory: [entry('b1', T0 + 1200)] });
    a.change(T0 + 2000, { searchHistory: [] });
    b.change(T0 + 3000, { searchHistory: [entry('b2', T0 + 3000), entry('b1', T0 + 1200)] });
    b.absorb(a.payload(T0 + 4000), T0 + 4000);
    assert.deepEqual((b.state.searchHistory as Array<{ query: string }>).map((e) => e.query), ['b2']);
  });

  it('untouched starter feeds do not reappear beside real ones', () => {
    const remote = legacy({ customFeeds: [{ id: 'custom-9', name: 'Mine', subreddits: ['x'], kind: 'custom' }] });
    const fresh = new Device('mobile-new');
    fresh.absorb(remote, T0);
    assert.deepEqual(fresh.state.feeds.map((f) => f.id), ['custom-9']);
  });

  it('a reordered list keeps its order on the other device', () => {
    const feeds = (ids: string[]): FeedConfig[] => ids.map((id) => ({ id, name: id, subreddits: [id], kind: 'custom' }));
    const a = new Device('desktop-a');
    const b = new Device('mobile-b');
    a.change(T0 + 1000, { feeds: feeds(['custom-1000000000001', 'custom-1000000000002', 'custom-1000000000003']) });
    b.absorb(a.payload(T0 + 1500), T0 + 1500);
    a.change(T0 + 2000, { feeds: feeds(['custom-1000000000003', 'custom-1000000000001', 'custom-1000000000002']) });
    b.absorb(a.payload(T0 + 2500), T0 + 2500);
    assert.deepEqual(b.state.feeds.map((f) => f.id.slice(-1)), ['3', '1', '2']);
  });

  it('deletions are forgotten after half a year', () => {
    const a = new Device('desktop-a');
    a.change(T0 + 1000, { followedUsers: ['x'] });
    a.change(T0 + 2000, { followedUsers: [] });
    assert.match(a.payload(T0 + 3000).syncMeta!, /"follow":\{"d"/);
    assert.doesNotMatch(a.payload(T0 + 200 * 86_400_000).syncMeta!, /"follow"/);
  });

  it('separates changes made on purpose from what piles up while browsing', () => {
    const a = new Device('desktop-a');
    assert.deepEqual(a.change(T0 + 1, { readPostIds: new Set(['p']) }), { changed: true, urgent: false });
    assert.deepEqual(a.change(T0 + 2, { creatorVisits: { x: T0 } }), { changed: true, urgent: false });
    assert.deepEqual(a.change(T0 + 3, { followedUsers: ['x'] }), { changed: true, urgent: true });
    assert.deepEqual(a.change(T0 + 4, {}), { changed: false, urgent: false });
  });

  it('merges creator visits by the latest visit and keeps the 500 newest', () => {
    const a = new Device('desktop-a');
    const b = new Device('mobile-b');
    a.change(T0, { creatorVisits: Object.fromEntries(Array.from({ length: 500 }, (_, i) => [`a${i}`, T0 + i])) });
    b.change(T0, { creatorVisits: { a3: T0 + 9000, zed: T0 + 9001 } });
    const cloud = new FakeDoc('prefs');
    a.sync(cloud, T0 + 9500);
    b.sync(cloud, T0 + 9600);
    a.sync(cloud, T0 + 9700);
    assert.equal(a.state.creatorVisits.a3, T0 + 9000);
    assert.equal(Object.keys(a.state.creatorVisits).length, 500);
    assert.equal('a0' in a.state.creatorVisits, false);
    assert.deepEqual(a.state.creatorVisits, b.state.creatorVisits);
  });
});

describe('cloud document limits', () => {
  it('meets every limit in firestore.rules, keeps the newest entries and loses nothing the user made', () => {
    const n = 1700;
    const rec = <T>(make: (i: number) => T, len = n) =>
      Object.fromEntries(Array.from({ length: len }, (_, i) => [`k${i}`, make(i)]));
    const d = new Device('desktop-a');
    d.change(T0, { followedUsers: ['old_timer'], weightsBySub: { old_timer: 1 } });
    d.change(T0 + 5000, {
      settings: { ...d.state.settings, ...rec(() => true, 150) },
      weightsBySub: { old_timer: 1, ...rec((i) => i / 1000) },
      feeds: Array.from({ length: 140 }, (_, i) => ({ id: `custom-${T0 + i}`, name: `F${i}`, subreddits: ['a'], kind: 'custom' as const, visibility: 'private' as const })),
      savedFolders: Array.from({ length: 130 }, (_, i) => folder(`folder-${i}`, `D${i}`, [`t3_${i}`])),
      followedUsers: [...Array.from({ length: 700 }, (_, i) => `User${i}`), 'old_timer'],
      mutedUsers: Array.from({ length: 700 }, (_, i) => `m${i}`),
      userTags: { ...rec((i) => ({ label: 'x', color: 'ember' as const, updatedAt: T0 + i }), 600), __neo__: { label: 'odd', color: 'ember', updatedAt: T0 } },
      filterPresets: Array.from({ length: 70 }, (_, i) => ({ id: `preset-${T0 + i}`, name: 'p', includeWords: '', excludeWords: '', mediaFilter: 'all' as const, minScore: i })),
      sortBySubreddit: rec(() => ({ sort: 'top' as const, timeWindow: 'all' as const })),
      savedAtByPost: rec((i) => T0 + i),
      searchHistory: Array.from({ length: 900 }, (_, i) => ({ id: `posts:all:q${i}`, query: `q${i}`, kind: 'posts' as const, timestamp: T0 + i })),
    });
    let read: string[] = [];
    for (let i = 0; i < 40; i += 1) {
      read = [...read, ...Array.from({ length: 50 }, (_, j) => `p${i * 50 + j}`)];
      d.change(T0 + 6000 + i, { readPostIds: read, viewedMediaUrls: read.map((x) => `https://i.redd.it/${x}.jpg`) });
    }
    const fields = sanitizeCloudPrefs(d.payload(T0 + 7000), 'u', T0 + 7000);
    assertAccepted('prefs', fields as unknown as Record<string, unknown>);
    assert.equal(fields.readPostIds.length, CLOUD_CAPS.read);
    assert.ok(fields.readPostIds.includes('p1999') && !fields.readPostIds.includes('p0'));
    assert.ok(fields.viewedMediaUrls.includes('https://i.redd.it/p1999.jpg'));
    assert.ok('k1699' in fields.savedAtByPost && !('k0' in fields.savedAtByPost));

    const other = new Device('mobile-b');
    other.absorb(cloudDocToPrefs(JSON.parse(JSON.stringify(fields))), T0 + 7000);
    assert.equal(other.state.followedUsers.length, 701);
    assert.ok(other.state.followedUsers.includes('User5'));
    assert.equal(other.state.mutedUsers.length, 700);
    assert.equal(Object.keys(other.state.weightsBySub).length, n + 1);
    assert.equal(Object.keys(other.state.userTags).length, 601);
    assert.equal(other.state.feeds.length, 140);
    assert.equal(other.state.feeds[0].visibility, 'private');
    assert.equal(other.state.savedFolders.length, 130);
    assert.deepEqual(other.state.savedFolders[129].postIds, ['t3_129']);
    assert.equal(other.state.filterPresets.length, 70);
    assert.equal(other.state.settings.k149, true);
  });

  it('shrinks the automatic lists when the document would get too large', () => {
    const d = new Device('desktop-a');
    const long = 'x'.repeat(900);
    d.change(T0, {
      followedUsers: ['keep'],
      viewedMediaUrls: Array.from({ length: 1000 }, (_, i) => `${long}${i}`),
      searchHistory: Array.from({ length: 500 }, (_, i) => ({ id: `posts:all:${long}${i}`, query: `${long}${i}`, kind: 'posts' as const, timestamp: T0 + i })),
    });
    const fields = sanitizeCloudPrefs(d.payload(T0), 'u', T0);
    assertAccepted('prefs', fields as unknown as Record<string, unknown>);
    assert.ok(fields.viewedMediaUrls.length > 0 && fields.viewedMediaUrls.length < 1000);
    assert.deepEqual(fields.followedUsers, ['keep']);
  });

  it('the reserved key never reaches the settings of the app', () => {
    const d = new Device('desktop-a');
    d.set(T0 + 1, { theme: 'paper' });
    const cloud = new FakeDoc('prefs');
    d.sync(cloud, T0 + 2);
    assert.ok(SYNC_META_SETTING_KEY in (cloud.data!.settings as object));
    const b = new Device('mobile-b');
    b.sync(cloud, T0 + 3);
    assert.equal(SYNC_META_SETTING_KEY in b.state.settings, false);
    assert.equal(SYNC_META_SETTING_KEY in stripReservedSettings({ [SYNC_META_SETTING_KEY]: 'x', theme: 'a' }), false);
  });

  it('unreadable metadata is treated as no metadata', () => {
    const d = new Device('desktop-a');
    d.change(T0, { followedUsers: ['a'] });
    d.absorb(legacy({ settings: { [SYNC_META_SETTING_KEY]: '{broken' }, followedUsers: ['b'] }), T0 + 1);
    assert.deepEqual([...d.state.followedUsers].sort(), ['a', 'b']);
  });
});

// ---------------------------------------------------------------------------------------------
// Random use of several devices
// ---------------------------------------------------------------------------------------------

function rng(seed: number) {
  let s = seed >>> 0 || 1;
  return () => {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

type Oracle = Map<string, { on: boolean; value?: unknown }>;

/** One random user action. Records in `oracle` what the last action on that item was. */
function act(d: Device, now: number, rand: () => number, oracle: Oracle) {
  const pick = <T,>(xs: T[]) => xs[Math.floor(rand() * xs.length)];
  const item = pick(['a', 'b', 'c', 'd', 'e']);
  const s = d.state;
  const note = (k: string, on: boolean, value?: unknown) => oracle.set(k, { on, value });
  const toggle = (list: string[], x: string) => (list.includes(x) ? list.filter((y) => y !== x) : [x, ...list]);
  const append = (list: string[], x: string) => (list.includes(x) ? list.filter((y) => y !== x) : [...list, x]);
  switch (Math.floor(rand() * 13)) {
    case 0: {
      const theme = pick(['carbon', 'paper', 'sepia', 'midnight']);
      if (theme === s.settings.theme) return; // picking the active one again is not a change
      d.set(now, { theme });
      return note('theme', true, theme);
    }
    case 1:
      if (s.weightsBySub[item] === now % 97) return;
      d.change(now, { weightsBySub: { ...s.weightsBySub, [item]: now % 97 } });
      return note(`weight:${item}`, true, now % 97);
    case 2:
      d.change(now, { followedUsers: toggle(s.followedUsers, item) });
      return note(`follow:${item}`, d.state.followedUsers.includes(item));
    case 3:
      d.change(now, { mutedUsers: append(s.mutedUsers, item) });
      return note(`mute:${item}`, d.state.mutedUsers.includes(item));
    case 4: {
      const userTags = { ...s.userTags };
      if (userTags[item]) delete userTags[item];
      else userTags[item] = { label: `L${now}`, color: 'ember', updatedAt: now };
      d.change(now, { userTags });
      return note(`tag:${item}`, Boolean(userTags[item]), userTags[item]?.label);
    }
    case 5: {
      const read = new Set(s.readPostIds);
      if (read.has(item)) read.delete(item);
      else read.add(item);
      d.change(now, { readPostIds: read });
      return note(`read:${item}`, read.has(item));
    }
    case 6: {
      const id = `custom-${T0 + item.charCodeAt(0)}`;
      const has = s.feeds.some((f) => f.id === id);
      d.change(now, {
        feeds: has
          ? s.feeds.filter((f) => f.id !== id)
          : [...s.feeds, { id, name: `N${now}`, subreddits: [item], kind: 'custom' }],
      });
      return note(`feed:${id}`, !has, `N${now}`);
    }
    case 7: {
      const f = pick(s.feeds.filter((x) => x.kind === 'custom'));
      if (!f) return;
      d.change(now, { feeds: s.feeds.map((x) => (x.id === f.id ? { ...x, name: `N${now}` } : x)) });
      return note(`feed:${f.id}`, true, `N${now}`);
    }
    case 8: {
      const f = folder(`folder-${now}`, `D${now}`);
      d.change(now, { savedFolders: [...s.savedFolders, f] });
      return note(`folder:${f.id}`, true, f.name);
    }
    case 9: {
      const f = pick(s.savedFolders);
      if (!f) return;
      d.change(now, { savedFolders: s.savedFolders.map((x) => (x.id === f.id ? { ...x, postIds: toggle(x.postIds, item) } : x)) });
      return note(`member:${f.id}:${item}`, d.state.savedFolders.find((x) => x.id === f.id)!.postIds.includes(item));
    }
    case 10: {
      const f = pick(s.savedFolders);
      if (!f || rand() < 0.5) return;
      d.change(now, { savedFolders: s.savedFolders.filter((x) => x.id !== f.id) });
      return note(`folder:${f.id}`, false);
    }
    case 11: {
      const fresh = !s.searchHistory.some((e) => (e as { query: string }).query === item);
      d.change(now, {
        searchHistory: fresh
          ? [{ id: `posts:all:${item}`, query: item, kind: 'posts', timestamp: now }, ...s.searchHistory]
          : s.searchHistory.filter((e) => (e as { query: string }).query !== item),
      });
      // Removing the only entries counts as clearing the history, so only additions are compared here.
      return;
    }
    default: {
      const muted = append(s.settings.mutedSubreddits as string[], item);
      d.set(now, { mutedSubreddits: muted });
      return note(`msub:${item}`, muted.includes(item));
    }
  }
}

function read(d: Device, key: string): { on: boolean; value?: unknown } {
  const [kind, id, sub] = key.split(':');
  const s = d.state;
  const f = s.savedFolders.find((x) => x.id === id);
  switch (kind) {
    case 'theme': return { on: true, value: s.settings.theme };
    case 'weight': return { on: id in s.weightsBySub, value: s.weightsBySub[id] };
    case 'follow': return { on: s.followedUsers.includes(id) };
    case 'mute': return { on: s.mutedUsers.includes(id) };
    case 'tag': return { on: id in s.userTags, value: s.userTags[id]?.label };
    case 'read': return { on: new Set(s.readPostIds).has(id) };
    case 'feed': return { on: s.feeds.some((x) => x.id === id), value: s.feeds.find((x) => x.id === id)?.name };
    case 'folder': return { on: Boolean(f), value: f?.name };
    case 'member': return { on: Boolean(f?.postIds.includes(sub)) };
    default: return { on: (s.settings.mutedSubreddits as string[]).includes(id) };
  }
}

const shared = (d: Device) => {
  const { settings, ...rest } = d.state;
  const synced = Object.fromEntries(Object.entries(settings).filter(([k]) => !DEVICE_SETTING_KEYS.has(k)));
  // A folder's `updatedAt` is filled in by a merge; the device that made the change does not show it yet.
  const savedFolders = rest.savedFolders.map((f) => ({ ...f, updatedAt: undefined }));
  return canonicalJson({ ...rest, savedFolders, settings: synced, readPostIds: [...rest.readPostIds].sort(), viewedMediaUrls: [...rest.viewedMediaUrls].sort() });
};

/** Compares field by field, so a failure names the field. */
function assertSame(a: Device, b: Device, why: string) {
  const [x, y] = [a, b].map((d) => JSON.parse(shared(d)) as Record<string, unknown>);
  for (const k of Object.keys(x)) assert.equal(canonicalJson(x[k]), canonicalJson(y[k]), `${why}: ${k}`);
}

describe('several devices in random use', () => {
  it('two devices with delays and offline periods end up identical, with every last action in force', () => {
    for (let seed = 1; seed <= 50; seed += 1) {
      const rand = rng(seed * 7919);
      const cloud = new FakeDoc('prefs');
      const devices = [new Device('desktop-a'), new Device('mobile-b')];
      const online = [true, true];
      const oracle: Oracle = new Map();
      let now = T0;
      for (let step = 0; step < 90; step += 1) {
        now += 1 + Math.floor(rand() * 60_000);
        const i = rand() < 0.5 ? 0 : 1;
        const r = rand();
        if (r < 0.12) online[i] = !online[i];
        else if (r < 0.4) {
          if (online[i]) devices[i].sync(cloud, now);
        } else if (r < 0.44) devices[i].restart(now);
        else act(devices[i], now, rand, oracle);
      }
      for (const d of [...devices, ...devices]) d.sync(cloud, (now += 10));
      assertSame(devices[0], devices[1], `seed ${seed}: devices differ`);
      for (const [key, want] of oracle) {
        const parent = key.startsWith('member:') ? oracle.get(`folder:${key.split(':')[1]}`) : undefined;
        if (parent && !parent.on) continue;
        const got = read(devices[0], key);
        assert.equal(got.on, want.on, `seed ${seed}: ${key}`);
        if (want.on && want.value !== undefined) assert.equal(got.value, want.value, `seed ${seed}: ${key}`);
      }
      const writes = cloud.writes;
      for (const d of [...devices, ...devices]) assert.equal(d.sync(cloud, (now += 10)), false, `seed ${seed}: write loop`);
      assert.equal(cloud.writes, writes);
    }
  });

  it('merging is commutative, associative and idempotent on the states that really occur', () => {
    for (let seed = 1; seed <= 30; seed += 1) {
      const rand = rng(seed * 104729);
      const cloud = new FakeDoc('prefs');
      const ds = [new Device('desktop-a'), new Device('mobile-b'), new Device('mobile-c')];
      let now = T0;
      for (let step = 0; step < 60; step += 1) {
        now += 1000;
        const d = ds[Math.floor(rand() * 3)];
        if (rand() < 0.2) d.sync(cloud, now);
        else act(d, now, rand, new Map());
      }
      const [a, b, c] = ds.map((d) => decodePrefs(d.payload(now)));
      const show = (r: ReturnType<typeof decodePrefs>) => canonicalJson(encodePrefs(r, LOCAL_CAPS, now));
      const m = (x: typeof a, y: typeof a) => mergeReplicas(x, y, now);
      assert.equal(show(m(a, b)), show(m(b, a)), `seed ${seed}: order matters`);
      assert.equal(show(m(m(a, b), c)), show(m(a, m(b, c))), `seed ${seed}: grouping matters`);
      assert.equal(show(m(m(a, b), b)), show(m(a, b)), `seed ${seed}: repeating matters`);
      assert.equal(show(decodePrefs(encodePrefs(a, LOCAL_CAPS, now))), show(a), `seed ${seed}: storing matters`);
    }
  });
});

describe('an old app version in the mix', () => {
  type Rec = Record<string, unknown>;
  class OldPhone {
    state: Rec;
    constructor() {
      this.state = JSON.parse(JSON.stringify({ ...legacy(), savedFolders: [], followedUsers: [], mutedUsers: [], userTags: {}, filterPresets: [], sortBySubreddit: {}, viewedMediaUrls: [], savedAtByPost: {}, settings: { ...DEFAULT_SETTINGS } }));
      this.state.customFeeds = JSON.parse(JSON.stringify(STARTER_FEEDS));
    }
    pull(cloud: FakeDoc) {
      if (cloud.data) this.state = oldMerge(this.state, cloud.read()!);
    }
    push(cloud: FakeDoc, now: number) {
      cloud.write(oldSanitize(this.state, now));
    }
  }

  it('hands the metadata back untouched and its edits and deletions reach the new version', () => {
    const cloud = new FakeDoc('prefs');
    const desk = new Device('desktop-a');
    const phone = new OldPhone();
    desk.change(T0 + 1, { followedUsers: ['bob', 'ann'], feeds: [...STARTER_FEEDS, { id: 'custom-1', name: 'F', subreddits: ['x'], kind: 'custom' }] });
    desk.set(T0 + 2, { theme: 'paper' });
    desk.sync(cloud, T0 + 3);
    phone.pull(cloud);
    const meta = (cloud.data!.settings as Rec)[SYNC_META_SETTING_KEY];
    (phone.state.settings as Rec).theme = 'sepia';
    (phone.state.settings as Rec).uiScale = 0.8;
    (phone.state.followedUsers as string[]).push('cat');
    phone.state.followedUsers = (phone.state.followedUsers as string[]).filter((x) => x !== 'bob');
    phone.push(cloud, T0 + 1000);
    assert.equal((cloud.data!.settings as Rec)[SYNC_META_SETTING_KEY], meta);
    desk.sync(cloud, T0 + 2000);
    assert.equal(desk.state.settings.theme, 'sepia');
    assert.equal(desk.state.settings.uiScale, DEFAULT_SETTINGS.uiScale);
    assert.deepEqual([...desk.state.followedUsers].sort(), ['ann', 'cat']);
    // A second edit before the desktop answered.
    (phone.state.settings as Rec).theme = 'midnight';
    phone.push(cloud, T0 + 2500);
    desk.sync(cloud, T0 + 3000);
    assert.equal(desk.state.settings.theme, 'midnight');
  });

  it('a newer change on the new version beats what the old one uploads from before it', () => {
    const cloud = new FakeDoc('prefs');
    const desk = new Device('desktop-a');
    const phone = new OldPhone();
    desk.set(T0 + 1, { theme: 'paper' });
    desk.sync(cloud, T0 + 2);
    phone.pull(cloud);
    desk.set(T0 + 100, { theme: 'carbon' });
    phone.push(cloud, T0 + 200);
    desk.sync(cloud, T0 + 300);
    assert.equal(desk.state.settings.theme, 'carbon');
    phone.pull(cloud);
    assert.equal((phone.state.settings as Rec).theme, 'carbon');
  });

  it('random use: new devices agree, nothing added is lost, what they deleted stays deleted', () => {
    for (let seed = 1; seed <= 40; seed += 1) {
      const rand = rng(seed * 15485863);
      const cloud = new FakeDoc('prefs');
      const news = [new Device('desktop-a'), new Device('mobile-b')];
      const phone = new OldPhone();
      const oracle: Oracle = new Map();
      const phoneAdds = new Set<string>();
      let now = T0;
      for (let step = 0; step < 110; step += 1) {
        now += 1 + Math.floor(rand() * 60_000);
        const r = rand();
        if (r < 0.25) news[rand() < 0.5 ? 0 : 1].sync(cloud, now);
        else if (r < 0.33) phone.pull(cloud);
        else if (r < 0.43) {
          // The old version merges before its first upload, then uploads on every change.
          if (!cloud.data || (phone.state.settings as Rec)[SYNC_META_SETTING_KEY]) {
            const name = `phone${step}`;
            (phone.state.followedUsers as string[]).push(name);
            (phone.state.readPostIds as string[]).push(name);
            (phone.state.userTags as Rec)[name] = { label: name, color: 'ember', updatedAt: now };
            phoneAdds.add(name);
            phone.push(cloud, now);
          }
        } else act(news[rand() < 0.5 ? 0 : 1], now, rand, oracle);
      }
      phone.pull(cloud);
      phone.push(cloud, (now += 10));
      for (const d of [...news, ...news]) d.sync(cloud, (now += 10));
      phone.pull(cloud);
      for (const d of [...news, ...news]) assert.equal(d.sync(cloud, (now += 10)), false, `seed ${seed}: write loop`);
      assertSame(news[0], news[1], `seed ${seed}: new devices differ`);
      for (const [key, want] of oracle) {
        if (key.startsWith('member:') || key.startsWith('feed:')) continue; // the old version replaces these whole
        const got = read(news[0], key);
        assert.equal(got.on, want.on, `seed ${seed}: ${key}`);
      }
      for (const name of phoneAdds) {
        assert.ok(news[0].state.followedUsers.includes(name), `seed ${seed}: ${name} lost`);
        assert.ok(name in news[0].state.userTags, `seed ${seed}: tag ${name} lost`);
        assert.ok(new Set(news[0].state.readPostIds).has(name), `seed ${seed}: read ${name} lost`);
      }
    }
  });
});
