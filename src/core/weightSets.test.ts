import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { PrefsTracker, decodePrefs, mergePrefsPayloads, LOCAL_CAPS } from './prefsSync';
import { cloudDocToPrefs, mergeCloudPrefs, sanitizeCloudPrefs } from './cloudSyncSanitizer';
import type { PersistedPrefsPayload } from './apiClient';

type AnyRec = Record<string, unknown>;

const storage = new Map<string, string>();
const session = new Map<string, string>();
const realFetch = globalThis.fetch;
let useViewerStore: typeof import('../store/viewerStore').useViewerStore;

const json = (v: unknown, status = 200) =>
  new Response(JSON.stringify(v), { status, headers: { 'content-type': 'application/json' } });

before(async () => {
  globalThis.fetch = (async () => json({ ok: true })) as unknown as typeof fetch;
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

describe('weight sets and reset all', () => {
  it('persists ordinary weight changes immediately to localStorage', () => {
    const get = useViewerStore.getState;
    get().setSubWeight('EarthPorn', 2.4);
    assert.equal(get().weightsBySub.earthporn, 2.4);

    const raw = storage.get('viewer_prefs_v2');
    assert.ok(raw, 'prefs should be written synchronously on weight change');
    const saved = JSON.parse(raw!) as { weightsBySub: Record<string, number> };
    assert.equal(saved.weightsBySub.earthporn, 2.4);
  });

  it('saves, loads, renames, overwrites, deletes sets and resets all weights with undo', async () => {
    const get = useViewerStore.getState;
    get().resetAllWeights();
    get().setSubWeight('analog', 2.6);
    get().setSubWeight('space', 0.4);
    get().setSubWeight('hidden_other_feed_sub', 3.2);

    const saved = get().saveWeightSet('Night Mode');
    assert.ok(saved);
    assert.deepEqual(saved!.weights, { analog: 2.6, space: 0.4, hidden_other_feed_sub: 3.2 });

    // Rename set
    get().renameWeightSet(saved!.id, 'Evening Mix');
    assert.equal(get().weightSets.find((s) => s.id === saved!.id)?.name, 'Evening Mix');

    // Change weights and save a second set
    get().setSubWeight('analog', 1.0);
    get().setSubWeight('comics', 4.0);
    const second = get().saveWeightSet('Comics Focus');
    assert.ok(second);
    assert.equal('analog' in second!.weights, false, '1.0 weights are omitted');
    assert.equal(second!.weights.comics, 4.0);

    // Loading first set replaces all weights; comics must go back to 1.0 (absent)
    get().loadWeightSet(saved!.id);
    assert.equal(get().weightsBySub.analog, 2.6);
    assert.equal(get().weightsBySub.comics, undefined);

    // Undo load restores previous weights
    await get().undo();
    assert.equal(get().weightsBySub.comics, 4.0);
    assert.equal(get().weightsBySub.analog, 1.0);

    // Redo load brings back Evening Mix
    await get().redo();
    assert.equal(get().weightsBySub.analog, 2.6);
    assert.equal(get().weightsBySub.comics, undefined);

    // Reset all clears every subreddit (including hidden_other_feed_sub) while keeping saved sets
    get().resetAllWeights();
    assert.deepEqual(get().weightsBySub, {});
    assert.equal(get().weightSets.length, 2);

    // Undo reset restores all weights
    await get().undo();
    assert.equal(get().weightsBySub.hidden_other_feed_sub, 3.2);
    assert.equal(get().weightsBySub.analog, 2.6);

    // Overwrite set with current weights after changing a sub
    get().setSubWeight('space', 1.8);
    get().overwriteWeightSet(saved!.id);
    assert.equal(get().weightSets.find((s) => s.id === saved!.id)?.weights.space, 1.8);

    // Delete set
    get().deleteWeightSet(second!.id);
    assert.equal(get().weightSets.some((s) => s.id === second!.id), false);
    assert.equal(get().weightSets.some((s) => s.id === saved!.id), true);
  });

  it('syncs weight sets through cloud sanitizer without adding unknown Firestore fields and merges two devices', () => {
    const rules = fs.readFileSync(path.resolve('firestore.rules'), 'utf8');
    const allowListMatch = rules.match(/function hasValidPrefsFields[\s\S]*?hasOnly\(\[([\s\S]*?)\]\)/);
    assert.ok(allowListMatch);
    const allowedTopLevel = new Set(
      Array.from(allowListMatch![1].matchAll(/'([^']+)'/g)).map((m) => m[1]),
    );

    const baseValues = {
      settings: { theme: 'amoled' },
      weightsBySub: {},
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

    const devA = new PrefsTracker(null, { ...baseValues, weightSets: [] }, 'web-a');
    const devB = new PrefsTracker(null, { ...baseValues, weightSets: [] }, 'web-b');

    devA.capture({
      ...baseValues,
      weightsBySub: { analog: 2.2 },
      weightSets: [{ id: 'wset-1000', name: 'From A', weights: { analog: 2.2 }, updatedAt: 1000 }],
    }, 1000);

    devB.capture({
      ...baseValues,
      weightsBySub: { comics: 3.0 },
      weightSets: [{ id: 'wset-2000', name: 'From B', weights: { comics: 3.0 }, updatedAt: 2000 }],
    }, 2000);

    const payloadA = devA.toPayload(LOCAL_CAPS, 1000);
    const cloudA = sanitizeCloudPrefs(payloadA, 'uid_1', 1000);
    // Every key emitted by sanitizeCloudPrefs must be in firestore.rules hasOnly
    for (const key of Object.keys(cloudA)) {
      assert.ok(allowedTopLevel.has(key), `Unexpected cloud top-level key: ${key}`);
    }

    // Merge Device B onto Cloud A
    const mergedCloud = mergeCloudPrefs(
      cloudA as unknown as Record<string, unknown>,
      devB.toPayload(LOCAL_CAPS, 2000),
      'uid_1',
      2000,
    );
    const decoded = decodePrefs(cloudDocToPrefs(mergedCloud.fields as unknown as Record<string, unknown>));
    assert.equal(decoded.regs.wset.get('wset-1000')?.v !== undefined, true);
    assert.equal(decoded.regs.wset.get('wset-2000')?.v !== undefined, true);

    // Both devices sync the merged state first so Device B has both sets
    const patchBInitial = devB.mergeRemote(cloudDocToPrefs(mergedCloud.fields as unknown as Record<string, unknown>), 2400);
    assert.deepEqual(
      patchBInitial.weightSets?.map((s) => s.id),
      ['wset-1000', 'wset-2000'],
    );

    // Deleting a set on Device A propagates on merge
    devA.mergeRemote(cloudDocToPrefs(mergedCloud.fields as unknown as Record<string, unknown>), 2500);
    devA.capture({
      ...baseValues,
      weightsBySub: { analog: 2.2, comics: 3.0 },
      weightSets: [{ id: 'wset-2000', name: 'From B', weights: { comics: 3.0 }, updatedAt: 2000 }],
    }, 3000);

    const afterDelete = mergeCloudPrefs(
      mergedCloud.fields as unknown as Record<string, unknown>,
      devA.toPayload(LOCAL_CAPS, 3000),
      'uid_1',
      3000,
    );
    const patchB = devB.mergeRemote(cloudDocToPrefs(afterDelete.fields as unknown as Record<string, unknown>), 3500);
    assert.deepEqual(
      patchB.weightSets?.map((s) => s.id),
      ['wset-2000'],
    );

    // Old saved data with no weightSets still decodes cleanly
    const legacy: PersistedPrefsPayload = {
      weightsBySub: { space: 1.5 },
      customFeeds: [],
      readPostIds: [],
      settings: { theme: 'amoled' },
      searchHistory: [],
      updatedAt: 500,
    };
    const mergedLegacy = mergePrefsPayloads(legacy, payloadA, LOCAL_CAPS, 4000);
    assert.equal(mergedLegacy.weightsBySub.space, 1.5);
    assert.equal(mergedLegacy.weightSets?.length, 1);
  });
});
