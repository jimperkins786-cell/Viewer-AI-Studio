import type { FeedSnapshot } from './feedSnapshot';
import type { RedditPost } from './types';

/**
 * Keeps the last version of each feed on this device, so opening the app or going back to a feed
 * shows posts at once while fresh ones load.
 */
const DB_NAME = 'viewer-feeds';
const STORE = 'feeds';
const MAX_FEEDS = 40;
const MAX_POSTS = 900;
const MAX_AGE_MS = 24 * 60 * 60_000;

export interface SavedFeed {
  key: string;
  savedAt: number;
  snapshot: FeedSnapshot;
  posts: RedditPost[];
}

let dbPromise: Promise<IDBDatabase | null> | null = null;

function openDb(): Promise<IDBDatabase | null> {
  if (typeof indexedDB === 'undefined') return Promise.resolve(null);
  dbPromise ||= new Promise((resolve) => {
    try {
      const req = indexedDB.open(DB_NAME, 1);
      req.onupgradeneeded = () => {
        req.result.createObjectStore(STORE, { keyPath: 'key' }).createIndex('savedAt', 'savedAt');
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => resolve(null);
      req.onblocked = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
  return dbPromise;
}

/** Keeps the start of every sub, which is what the ranking and the first screens need. */
export function trimForSaving(
  snapshot: FeedSnapshot,
  entities: Record<string, RedditPost>,
): { snapshot: FeedSnapshot; posts: RedditPost[] } {
  const subs = Object.keys(snapshot.postsBySub);
  const perSub = Math.max(3, Math.floor(MAX_POSTS / Math.max(1, subs.length)));
  const postsBySub: Record<string, string[]> = {};
  const cursorsBySub = { ...snapshot.cursorsBySub };
  const trimmed = new Set<string>();
  const posts: RedditPost[] = [];
  for (const sub of subs) {
    const ids = snapshot.postsBySub[sub].filter((id) => entities[id]);
    postsBySub[sub] = ids.slice(0, perSub);
    if (ids.length > perSub) {
      trimmed.add(sub);
      // The next page has to start after the last post that was kept
      if (sub in cursorsBySub) cursorsBySub[sub] = postsBySub[sub][perSub - 1];
    }
    for (const id of postsBySub[sub]) posts.push(entities[id]);
  }
  return {
    posts,
    snapshot: {
      ...snapshot,
      postsBySub,
      cursorsBySub,
      exhaustedSubs: snapshot.exhaustedSubs.filter((s) => !trimmed.has(s)),
    },
  };
}

export async function saveFeed(
  key: string,
  snapshot: FeedSnapshot,
  entities: Record<string, RedditPost>,
): Promise<void> {
  const db = await openDb();
  if (!db) return;
  await new Promise<void>((resolve) => {
    try {
      const tx = db.transaction(STORE, 'readwrite');
      const store = tx.objectStore(STORE);
      store.put({ key, savedAt: Date.now(), ...trimForSaving(snapshot, entities) } satisfies SavedFeed);
      const count = store.count();
      count.onsuccess = () => {
        let extra = count.result - MAX_FEEDS;
        if (extra <= 0) return;
        const oldest = store.index('savedAt').openKeyCursor();
        oldest.onsuccess = () => {
          const cursor = oldest.result;
          if (!cursor || extra <= 0) return;
          store.delete(cursor.primaryKey);
          extra -= 1;
          cursor.continue();
        };
      };
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
      tx.onabort = () => resolve();
    } catch {
      resolve();
    }
  });
}

export async function loadSavedFeed(key: string): Promise<SavedFeed | null> {
  const db = await openDb();
  if (!db) return null;
  return new Promise((resolve) => {
    try {
      const req = db.transaction(STORE, 'readonly').objectStore(STORE).get(key);
      req.onsuccess = () => {
        const saved = req.result as SavedFeed | undefined;
        resolve(saved && Date.now() - saved.savedAt < MAX_AGE_MS ? saved : null);
      };
      req.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

export async function clearSavedFeeds(): Promise<void> {
  const db = await openDb();
  if (!db) return;
  await new Promise<void>((resolve) => {
    const tx = db.transaction(STORE, 'readwrite');
    tx.objectStore(STORE).clear();
    tx.oncomplete = () => resolve();
    tx.onerror = () => resolve();
    tx.onabort = () => resolve();
  });
}
