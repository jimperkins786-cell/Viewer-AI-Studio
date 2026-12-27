import { isBlockedBySafetyGuard, isLeakedText, isUnderageText } from './contentSafety';
import { cosineSimilarity } from './nearDuplicate';
import type { RedditPost } from './types';

/**
 * Phase 7: Local on-device personal index.
 *
 * Saves compact post snapshots, safe tags, and 8-bit quantized picture embeddings
 * for posts the user has seen or fetched so "More like this" and "For You" can pull
 * instant local matches.
 *
 * Guarantees:
 * - Bounded by maxEntries (oldest-first LRU eviction).
 * - Tracks exact modelRevision so incompatible embeddings are never mixed.
 * - Re-checks safety rules on EVERY write AND EVERY read.
 * - Never synced; kept strictly on this device with a clear button.
 */

export const DEFAULT_PERSONAL_INDEX_LIMIT = 4000;

export interface CompactEmbedding {
  modelRevision: string;
  /** Quantized signed int8 values (-127..127), stored as number[] for JSON/IDB portability. */
  q: number[];
  /** Scale factor to reconstruct float32: val = q[i] * scale. */
  scale: number;
}

export interface PersonalIndexEntry {
  fullName: string;
  post: RedditPost;
  tags: string[];
  embedding?: CompactEmbedding;
  addedAt: number;
  lastSeenAt: number;
}

export interface PersonalIndexStats {
  count: number;
  withEmbeddings: number;
  maxEntries: number;
}

export function quantizeEmbedding(vec: ArrayLike<number>, modelRevision: string): CompactEmbedding {
  let maxAbs = 0;
  for (let i = 0; i < vec.length; i += 1) {
    const a = Math.abs(vec[i]);
    if (a > maxAbs) maxAbs = a;
  }
  const scale = maxAbs > 0 ? maxAbs / 127 : 1;
  const q = new Array<number>(vec.length);
  for (let i = 0; i < vec.length; i += 1) {
    q[i] = Math.max(-127, Math.min(127, Math.round(vec[i] / scale)));
  }
  return { modelRevision, q, scale };
}

export function dequantizeEmbedding(compact: CompactEmbedding): Float32Array {
  const out = new Float32Array(compact.q.length);
  for (let i = 0; i < compact.q.length; i += 1) {
    out[i] = compact.q[i] * compact.scale;
  }
  return out;
}

/** Strips heavy/unneeded fields and unsafe tags before saving a post into the personal index. */
function sanitizePostForIndex(post: RedditPost): RedditPost {
  return {
    ...post,
    selftext: '',
    rawSourceTags: post.rawSourceTags?.filter((t) => !isUnderageText(t) && !isLeakedText(t)),
    redgifsTags: post.redgifsTags?.filter((t) => !isUnderageText(t) && !isLeakedText(t)),
    pictureTags: post.pictureTags?.filter((t) => !isUnderageText(t) && !isLeakedText(t)),
    typedTags: post.typedTags?.filter((t) => !isUnderageText(t.name) && !isLeakedText(t.name)),
  };
}

export interface PersonalIndexPersistence {
  loadAll(): Promise<PersonalIndexEntry[]>;
  saveAll(entries: PersonalIndexEntry[]): Promise<void>;
  clear(): Promise<void>;
}

/** IndexedDB persistence adapter for browser use (falls back cleanly if IDB is unavailable). */
function createIndexedDbPersistence(): PersonalIndexPersistence {
  const DB_NAME = 'viewer_personal_index_v1';
  const STORE_NAME = 'entries';

  const openDb = (): Promise<IDBDatabase | null> => {
    if (typeof indexedDB === 'undefined') return Promise.resolve(null);
    return new Promise((resolve) => {
      try {
        const req = indexedDB.open(DB_NAME, 1);
        req.onupgradeneeded = () => {
          const db = req.result;
          if (!db.objectStoreNames.contains(STORE_NAME)) {
            db.createObjectStore(STORE_NAME, { keyPath: 'fullName' });
          }
        };
        req.onsuccess = () => resolve(req.result);
        req.onerror = () => resolve(null);
      } catch {
        resolve(null);
      }
    });
  };

  return {
    async loadAll() {
      const db = await openDb();
      if (!db) return [];
      return new Promise((resolve) => {
        try {
          const tx = db.transaction(STORE_NAME, 'readonly');
          const req = tx.objectStore(STORE_NAME).getAll();
          req.onsuccess = () => {
            db.close();
            resolve(Array.isArray(req.result) ? (req.result as PersonalIndexEntry[]) : []);
          };
          req.onerror = () => {
            db.close();
            resolve([]);
          };
        } catch {
          db.close();
          resolve([]);
        }
      });
    },
    async saveAll(entries) {
      const db = await openDb();
      if (!db) return;
      await new Promise<void>((resolve) => {
        try {
          const tx = db.transaction(STORE_NAME, 'readwrite');
          const store = tx.objectStore(STORE_NAME);
          store.clear();
          for (const e of entries) store.put(e);
          tx.oncomplete = () => {
            db.close();
            resolve();
          };
          tx.onerror = () => {
            db.close();
            resolve();
          };
        } catch {
          db.close();
          resolve();
        }
      });
    },
    async clear() {
      const db = await openDb();
      if (!db) return;
      await new Promise<void>((resolve) => {
        try {
          const tx = db.transaction(STORE_NAME, 'readwrite');
          tx.objectStore(STORE_NAME).clear();
          tx.oncomplete = () => {
            db.close();
            resolve();
          };
          tx.onerror = () => {
            db.close();
            resolve();
          };
        } catch {
          db.close();
          resolve();
        }
      });
    },
  };
}

export function createPersonalIndex(opts?: {
  maxEntries?: number;
  persistence?: PersonalIndexPersistence;
  now?: () => number;
}) {
  const maxEntries = Math.max(10, opts?.maxEntries ?? DEFAULT_PERSONAL_INDEX_LIMIT);
  const persistence = opts?.persistence ?? createIndexedDbPersistence();
  const now = opts?.now ?? (() => Date.now());

  const entries = new Map<string, PersonalIndexEntry>();
  const listeners = new Set<() => void>();
  let hydrated = false;
  let saveTimer: ReturnType<typeof setTimeout> | null = null;

  const notify = () => {
    for (const fn of listeners) fn();
  };

  const scheduleSave = () => {
    if (saveTimer) clearTimeout(saveTimer);
    saveTimer = setTimeout(() => {
      saveTimer = null;
      void persistence.saveAll([...entries.values()]).catch(() => {});
    }, 800);
  };

  function enforceLimit(): void {
    if (entries.size <= maxEntries) return;
    // Evict oldest-first by lastSeenAt / addedAt
    const sorted = [...entries.values()].sort((a, b) => a.lastSeenAt - b.lastSeenAt || a.addedAt - b.addedAt);
    const excess = entries.size - maxEntries;
    for (let i = 0; i < excess; i += 1) {
      entries.delete(sorted[i].fullName);
    }
  }

  async function hydrate(): Promise<void> {
    if (hydrated) return;
    hydrated = true;
    const loaded = await persistence.loadAll().catch(() => []);
    for (const item of loaded) {
      if (!item?.fullName || !item.post) continue;
      // Re-check safety rules on read!
      if (isBlockedBySafetyGuard(item.post)) continue;
      const safeTags = (item.tags || []).filter((t) => !isUnderageText(t) && !isLeakedText(t));
      entries.set(item.fullName, { ...item, tags: safeTags });
    }
    enforceLimit();
    notify();
  }

  function record(
    post: RedditPost,
    extra?: { tags?: readonly string[]; embedding?: ArrayLike<number>; modelRevision?: string },
  ): boolean {
    if (!post?.fullName || isBlockedBySafetyGuard(post)) return false;
    const existing = entries.get(post.fullName);
    const ts = now();
    const safeTags = Array.from(
      new Set(
        [
          ...(existing?.tags || []),
          ...(extra?.tags || []),
          ...(post.redgifsTags || []),
          ...(post.pictureTags || []),
          ...(post.typedTags?.map((t) => t.name) || []),
        ]
          .map((t) => t.toLowerCase().trim())
          .filter((t) => t && !isUnderageText(t) && !isLeakedText(t)),
      ),
    ).slice(0, 32);

    const embedding =
      extra?.embedding && extra.modelRevision
        ? quantizeEmbedding(extra.embedding, extra.modelRevision)
        : existing?.embedding;

    entries.set(post.fullName, {
      fullName: post.fullName,
      post: sanitizePostForIndex(post),
      tags: safeTags,
      embedding,
      addedAt: existing?.addedAt ?? ts,
      lastSeenAt: ts,
    });
    enforceLimit();
    scheduleSave();
    notify();
    return true;
  }

  /**
   * Queries local entries matching tags and/or an embedding vector (same modelRevision only).
   * Re-checks the safety guard on EVERY candidate read.
   */
  function query(params: {
    tags?: readonly string[];
    embedding?: ArrayLike<number>;
    modelRevision?: string;
    excludeIds?: ReadonlySet<string>;
    hideNsfw?: boolean;
    limit?: number;
  }): Array<{ post: RedditPost; score: number; embedding?: Float32Array }> {
    const tagSet = new Set((params.tags || []).map((t) => t.toLowerCase().trim()).filter(Boolean));
    const limit = params.limit ?? 60;
    const scored: Array<{ post: RedditPost; score: number; embedding?: Float32Array }> = [];

    for (const entry of entries.values()) {
      if (params.excludeIds?.has(entry.fullName)) continue;
      if (params.hideNsfw && entry.post.over18) continue;
      // Re-check safety rules on every read!
      if (isBlockedBySafetyGuard(entry.post)) continue;

      let score = 0;
      if (tagSet.size > 0) {
        let hits = 0;
        for (const t of entry.tags) if (tagSet.has(t)) hits += 1;
        score += hits * 1.5;
      }

      let vec: Float32Array | undefined;
      if (
        params.embedding &&
        params.modelRevision &&
        entry.embedding &&
        entry.embedding.modelRevision === params.modelRevision
      ) {
        vec = dequantizeEmbedding(entry.embedding);
        const cos = cosineSimilarity(params.embedding, vec);
        if (cos > 0.15) score += cos * 6.0;
      }

      if (score > 0) {
        scored.push({ post: entry.post, score, embedding: vec });
      }
    }

    scored.sort((a, b) => b.score - a.score);
    return scored.slice(0, limit);
  }

  function getEmbedding(fullName: string, modelRevision: string): Float32Array | null {
    const entry = entries.get(fullName);
    if (!entry || isBlockedBySafetyGuard(entry.post)) return null;
    if (!entry.embedding || entry.embedding.modelRevision !== modelRevision) return null;
    return dequantizeEmbedding(entry.embedding);
  }

  function stats(): PersonalIndexStats {
    let withEmbeddings = 0;
    for (const e of entries.values()) {
      if (e.embedding) withEmbeddings += 1;
    }
    return { count: entries.size, withEmbeddings, maxEntries };
  }

  async function clear(): Promise<void> {
    if (saveTimer) {
      clearTimeout(saveTimer);
      saveTimer = null;
    }
    entries.clear();
    await persistence.clear().catch(() => {});
    notify();
  }

  function subscribe(listener: () => void): () => void {
    listeners.add(listener);
    return () => listeners.delete(listener);
  }

  return {
    hydrate,
    record,
    query,
    getEmbedding,
    stats,
    clear,
    subscribe,
  };
}

export const personalIndex = createPersonalIndex();
