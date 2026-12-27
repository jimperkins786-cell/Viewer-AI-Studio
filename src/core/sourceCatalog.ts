import { normalizeSubKey } from './ranking';
import type { RedditPost, SortMode, TimeWindow } from './types';

/**
 * Persistent per-source post catalog backed by IndexedDB.
 *
 * Keyed strictly by `source|sort|t` (never by ranking algorithm or seed), so:
 * - Switching sort modes (Fair Balance -> Hidden Gems -> Random -> Take Turns) is instant
 *   and makes ZERO Reddit API requests.
 * - Warm starts on a 500-sub Home feed render immediately from catalog without hitting Reddit.
 * - Even `Top · All Time` expires after 48 hours per Reddit's storage guidance.
 */

export interface SourceCatalogEntry {
  key: string;
  source: string;
  sort: SortMode;
  t: TimeWindow;
  posts: RedditPost[];
  after: string | null;
  fetchedAt: number;
  expiresAt: number;
  /** True solo-fetch median (only recorded when >= 10 posts came from a solo fetch). */
  median?: number;
}

export interface CatalogReadResult {
  postsBySub: Record<string, RedditPost[]>;
  cursorsBySub: Record<string, string | null>;
  mediansBySub: Record<string, number>;
  hitSources: string[];
  missingSources: string[];
}

const DB_NAME = 'viewer-source-catalog-v1';
const DB_VERSION = 1;
const STORE_NAME = 'entries';
const MAX_CATALOG_ENTRIES = 1800;

/** 48h ceiling for Top All/Year; 10–30m for live sorts. */
export function catalogTtlMs(sort: SortMode, t: TimeWindow): number {
  if (sort === 'new' || sort === 'rising') return 10 * 60_000;
  if (sort === 'hot' || sort === 'best') return 25 * 60_000;
  if (sort === 'top' && (t === 'all' || t === 'year')) return 48 * 60 * 60_000;
  return 60 * 60_000;
}

export function makeCatalogKey(source: string, sort: SortMode, t: TimeWindow): string {
  const norm = normalizeSubKey(source);
  const tw = sort === 'top' || sort === 'controversial' ? t : '';
  return `${norm}|${sort}|${tw}`;
}

let dbPromise: Promise<IDBDatabase | null> | null = null;
// In-memory hot cache mirrors recent IDB reads/writes for sub-millisecond mode switches
const memoryCatalog = new Map<string, SourceCatalogEntry>();

function openCatalogDb(): Promise<IDBDatabase | null> {
  if (typeof indexedDB === 'undefined') return Promise.resolve(null);
  if (dbPromise) return dbPromise;
  dbPromise = new Promise((resolve) => {
    try {
      const req = indexedDB.open(DB_NAME, DB_VERSION);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(STORE_NAME)) {
          const store = db.createObjectStore(STORE_NAME, { keyPath: 'key' });
          store.createIndex('fetchedAt', 'fetchedAt', { unique: false });
          store.createIndex('expiresAt', 'expiresAt', { unique: false });
        }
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

/** Reads fresh catalog entries for the requested sources (`source|sort|t`). */
export async function readCatalogEntries(
  sources: string[],
  sort: SortMode,
  t: TimeWindow,
): Promise<CatalogReadResult> {
  const now = Date.now();
  const postsBySub: Record<string, RedditPost[]> = {};
  const cursorsBySub: Record<string, string | null> = {};
  const mediansBySub: Record<string, number> = {};
  const hitSources: string[] = [];
  const missingSources: string[] = [];
  const needDb: Array<{ norm: string; key: string }> = [];

  const uniqueNorms = Array.from(new Set(sources.map(normalizeSubKey).filter(Boolean)));

  for (const norm of uniqueNorms) {
    const key = makeCatalogKey(norm, sort, t);
    const mem = memoryCatalog.get(key);
    if (mem) {
      if (mem.expiresAt > now) {
        postsBySub[norm] = mem.posts;
        cursorsBySub[norm] = mem.after;
        if (typeof mem.median === 'number' && mem.median > 0) mediansBySub[norm] = mem.median;
        hitSources.push(norm);
        continue;
      }
      memoryCatalog.delete(key);
    }
    needDb.push({ norm, key });
  }

  if (needDb.length === 0) {
    return { postsBySub, cursorsBySub, mediansBySub, hitSources, missingSources };
  }

  const db = await openCatalogDb();
  if (!db) {
    for (const item of needDb) missingSources.push(item.norm);
    return { postsBySub, cursorsBySub, mediansBySub, hitSources, missingSources };
  }

  await new Promise<void>((resolve) => {
    try {
      const tx = db.transaction(STORE_NAME, 'readonly');
      const store = tx.objectStore(STORE_NAME);
      let remaining = needDb.length;
      const doneOne = () => {
        remaining -= 1;
        if (remaining <= 0) resolve();
      };
      for (const item of needDb) {
        const req = store.get(item.key);
        req.onsuccess = () => {
          const entry = req.result as SourceCatalogEntry | undefined;
          if (entry && entry.expiresAt > now && Array.isArray(entry.posts)) {
            memoryCatalog.set(item.key, entry);
            postsBySub[item.norm] = entry.posts;
            cursorsBySub[item.norm] = entry.after ?? null;
            if (typeof entry.median === 'number' && entry.median > 0) {
              mediansBySub[item.norm] = entry.median;
            }
            hitSources.push(item.norm);
          } else {
            missingSources.push(item.norm);
          }
          doneOne();
        };
        req.onerror = () => {
          missingSources.push(item.norm);
          doneOne();
        };
      }
      tx.onabort = () => resolve();
      tx.onerror = () => resolve();
    } catch {
      for (const item of needDb) missingSources.push(item.norm);
      resolve();
    }
  });

  return { postsBySub, cursorsBySub, mediansBySub, hitSources, missingSources };
}

/** Merges newly fetched solo source posts into the catalog (keeping existing posts when paging deeper). */
export async function writeCatalogEntries(
  entries: Array<{
    source: string;
    sort: SortMode;
    t: TimeWindow;
    posts: RedditPost[];
    after: string | null;
    median?: number;
    replace?: boolean;
  }>,
): Promise<void> {
  if (entries.length === 0) return;
  const now = Date.now();
  const toPersist: SourceCatalogEntry[] = [];

  for (const item of entries) {
    const norm = normalizeSubKey(item.source);
    if (!norm) continue;
    const key = makeCatalogKey(norm, item.sort, item.t);
    const existing = item.replace ? undefined : memoryCatalog.get(key);
    let mergedPosts = item.posts;
    if (existing && existing.expiresAt > now && existing.posts.length > 0) {
      const seen = new Set(existing.posts.map((p) => p.id));
      mergedPosts = [...existing.posts, ...item.posts.filter((p) => !seen.has(p.id))].slice(0, 250);
    }
    const entry: SourceCatalogEntry = {
      key,
      source: norm,
      sort: item.sort,
      t: item.t,
      posts: mergedPosts,
      after: item.after,
      fetchedAt: now,
      expiresAt: now + catalogTtlMs(item.sort, item.t),
      median: item.median ?? existing?.median,
    };
    memoryCatalog.set(key, entry);
    toPersist.push(entry);
  }

  // Keep memory mirror bounded
  if (memoryCatalog.size > MAX_CATALOG_ENTRIES) {
    const excess = memoryCatalog.size - MAX_CATALOG_ENTRIES;
    let i = 0;
    for (const k of memoryCatalog.keys()) {
      memoryCatalog.delete(k);
      i += 1;
      if (i >= excess) break;
    }
  }

  const db = await openCatalogDb();
  if (!db) return;

  await new Promise<void>((resolve) => {
    try {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      const store = tx.objectStore(STORE_NAME);
      for (const entry of toPersist) {
        store.put(entry);
      }
      tx.oncomplete = () => resolve();
      tx.onabort = () => resolve();
      tx.onerror = () => resolve();
    } catch {
      resolve();
    }
  });

  // Periodically prune expired or oversized catalog entries asynchronously
  void pruneCatalogIfNeeded(db);
}

let lastPruneAt = 0;
async function pruneCatalogIfNeeded(db: IDBDatabase): Promise<void> {
  const now = Date.now();
  if (now - lastPruneAt < 5 * 60_000) return;
  lastPruneAt = now;

  try {
    const tx = db.transaction(STORE_NAME, 'readwrite');
    const store = tx.objectStore(STORE_NAME);
    const countReq = store.count();
    countReq.onsuccess = () => {
      const total = countReq.result || 0;
      // Delete expired entries first
      const expIdx = store.index('expiresAt');
      const expRange = IDBKeyRange.upperBound(now);
      const cursorReq = expIdx.openCursor(expRange);
      let deleted = 0;
      cursorReq.onsuccess = () => {
        const cur = cursorReq.result;
        if (cur) {
          cur.delete();
          deleted += 1;
          cur.continue();
          return;
        }
        // If still over budget, evict oldest fetchedAt entries
        let stillOver = total - deleted - MAX_CATALOG_ENTRIES;
        if (stillOver > 0) {
          const oldIdx = store.index('fetchedAt');
          const oldCurReq = oldIdx.openCursor();
          oldCurReq.onsuccess = () => {
            const oldCur = oldCurReq.result;
            if (oldCur && stillOver > 0) {
              oldCur.delete();
              stillOver -= 1;
              oldCur.continue();
            }
          };
        }
      };
    };
  } catch {
    // Non-fatal maintenance
  }
}

export async function clearSourceCatalog(): Promise<void> {
  memoryCatalog.clear();
  const db = await openCatalogDb();
  if (!db) return;
  await new Promise<void>((resolve) => {
    try {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      tx.objectStore(STORE_NAME).clear();
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
      tx.onabort = () => resolve();
    } catch {
      resolve();
    }
  });
}
