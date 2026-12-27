import type { FeedSession } from './feedSession';

/**
 * Durable IndexedDB ledger for high-value user state that must NEVER be silently
 * forgotten by localStorage quota errors, Firestore array caps, or feed switches:
 *
 * - readPostIds (up to 25,000 locally — additive union with cloud's 1,500 cap)
 * - viewedMediaUrls (up to 25,000 locally — additive union with cloud's 1,000 cap)
 * - sweptReadIds (persisted across feed switches & reloads until user restores)
 * - algoSeeds (deterministic Random/Take-Turns seeds per feed scope)
 * - feedSessions (append-only committed order per scope|sort|t|mode|seed)
 * - historicalMediansV2 (clean solo-fetch-only medians; wipes polluted grouped medians)
 * - outbox (pending vote/save/hide mutations replayed after offline/crash)
 */

export interface DurableOutboxItem {
  id: string;
  kind: 'vote' | 'save' | 'hide';
  fullName: string;
  value: number | boolean;
  createdAt: number;
}

export interface DurableLedgerState {
  readPostIds: string[];
  viewedMediaUrls: string[];
  sweptReadIds: string[];
  algoSeeds: Record<string, number>;
  feedSessions: Record<string, FeedSession>;
  historicalMediansV2: Record<string, number>;
  outbox: DurableOutboxItem[];
  updatedAt: number;
}

const DB_NAME = 'viewer-durable-ledger-v1';
const DB_VERSION = 1;
const STORE_NAME = 'kv';
const LEDGER_KEY = 'ledger';
const MIRROR_STORAGE_KEY = 'viewer.durableMirror.v1';

export const MAX_LOCAL_READ_IDS = 25_000;
export const MAX_LOCAL_VIEWED_MEDIA = 25_000;
export const MAX_SWEPT_READ_IDS = 5_000;
export const MAX_FEED_SESSIONS = 80;

export function emptyDurableLedger(): DurableLedgerState {
  return {
    readPostIds: [],
    viewedMediaUrls: [],
    sweptReadIds: [],
    algoSeeds: {},
    feedSessions: {},
    historicalMediansV2: {},
    outbox: [],
    updatedAt: 0,
  };
}

function trimRecent<T>(items: T[], cap: number): T[] {
  return items.length > cap ? items.slice(items.length - cap) : items;
}

function pruneSessions(sessions: Record<string, FeedSession>): Record<string, FeedSession> {
  const entries = Object.entries(sessions);
  if (entries.length <= MAX_FEED_SESSIONS) return sessions;
  entries.sort((a, b) => (b[1]?.updatedAt || 0) - (a[1]?.updatedAt || 0));
  return Object.fromEntries(entries.slice(0, MAX_FEED_SESSIONS));
}

function sanitizeLedger(raw: Partial<DurableLedgerState> | null | undefined): DurableLedgerState {
  if (!raw || typeof raw !== 'object') return emptyDurableLedger();
  const readPostIds = Array.isArray(raw.readPostIds)
    ? trimRecent(Array.from(new Set(raw.readPostIds.filter((x): x is string => typeof x === 'string'))), MAX_LOCAL_READ_IDS)
    : [];
  const viewedMediaUrls = Array.isArray(raw.viewedMediaUrls)
    ? trimRecent(Array.from(new Set(raw.viewedMediaUrls.filter((x): x is string => typeof x === 'string'))), MAX_LOCAL_VIEWED_MEDIA)
    : [];
  const sweptReadIds = Array.isArray(raw.sweptReadIds)
    ? trimRecent(Array.from(new Set(raw.sweptReadIds.filter((x): x is string => typeof x === 'string'))), MAX_SWEPT_READ_IDS)
    : [];
  const algoSeeds: Record<string, number> = {};
  if (raw.algoSeeds && typeof raw.algoSeeds === 'object') {
    for (const [k, v] of Object.entries(raw.algoSeeds)) {
      if (typeof v === 'number' && Number.isFinite(v)) algoSeeds[k] = v;
    }
  }
  const historicalMediansV2: Record<string, number> = {};
  if (raw.historicalMediansV2 && typeof raw.historicalMediansV2 === 'object') {
    for (const [k, v] of Object.entries(raw.historicalMediansV2)) {
      if (typeof v === 'number' && Number.isFinite(v) && v > 0) historicalMediansV2[k] = v;
    }
  }
  const feedSessions: Record<string, FeedSession> = {};
  if (raw.feedSessions && typeof raw.feedSessions === 'object') {
    for (const [k, s] of Object.entries(raw.feedSessions)) {
      if (s && typeof s === 'object' && Array.isArray(s.committed)) {
        feedSessions[k] = {
          key: typeof s.key === 'string' ? s.key : k,
          committed: s.committed.filter((x): x is string => typeof x === 'string').slice(0, 1500),
          recentBySub: s.recentBySub && typeof s.recentBySub === 'object' ? s.recentBySub : {},
          lastPosBySub: s.lastPosBySub && typeof s.lastPosBySub === 'object' ? s.lastPosBySub : {},
          deckPos: typeof s.deckPos === 'number' && Number.isFinite(s.deckPos) ? s.deckPos : 0,
          createdAt: typeof s.createdAt === 'number' ? s.createdAt : Date.now(),
          updatedAt: typeof s.updatedAt === 'number' ? s.updatedAt : Date.now(),
        };
      }
    }
  }
  const outbox = Array.isArray(raw.outbox)
    ? raw.outbox
        .filter(
          (o): o is DurableOutboxItem =>
            Boolean(o && typeof o.id === 'string' && typeof o.fullName === 'string'),
        )
        .slice(-200)
    : [];

  return {
    readPostIds,
    viewedMediaUrls,
    sweptReadIds,
    algoSeeds,
    feedSessions: pruneSessions(feedSessions),
    historicalMediansV2,
    outbox,
    updatedAt: typeof raw.updatedAt === 'number' ? raw.updatedAt : 0,
  };
}

let dbPromise: Promise<IDBDatabase | null> | null = null;

function openLedgerDb(): Promise<IDBDatabase | null> {
  if (typeof indexedDB === 'undefined') return Promise.resolve(null);
  if (dbPromise) return dbPromise;
  dbPromise = new Promise((resolve) => {
    try {
      const req = indexedDB.open(DB_NAME, DB_VERSION);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(STORE_NAME)) {
          db.createObjectStore(STORE_NAME);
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

/** Synchronous fast mirror for instant cold-boot access before IndexedDB resolves. */
export function readDurableMirrorSync(): DurableLedgerState {
  if (typeof window === 'undefined') return emptyDurableLedger();
  try {
    const raw = window.localStorage.getItem(MIRROR_STORAGE_KEY);
    if (!raw) return emptyDurableLedger();
    return sanitizeLedger(JSON.parse(raw) as Partial<DurableLedgerState>);
  } catch {
    return emptyDurableLedger();
  }
}

function writeDurableMirrorSync(state: DurableLedgerState): void {
  if (typeof window === 'undefined') return;
  try {
    // Compact mirror keeps the critical seeds, swept IDs, outbox, and recent read/viewed IDs
    const compact: Partial<DurableLedgerState> = {
      readPostIds: trimRecent(state.readPostIds, 2000),
      viewedMediaUrls: trimRecent(state.viewedMediaUrls, 1200),
      sweptReadIds: trimRecent(state.sweptReadIds, 1500),
      algoSeeds: state.algoSeeds,
      historicalMediansV2: state.historicalMediansV2,
      // Keep top 12 most recent sessions in sync mirror so reload never forgets active Random order
      feedSessions: Object.fromEntries(
        Object.entries(state.feedSessions)
          .sort((a, b) => (b[1]?.updatedAt || 0) - (a[1]?.updatedAt || 0))
          .slice(0, 12)
          .map(([k, s]) => [k, { ...s, committed: s.committed.slice(0, 300) }]),
      ),
      outbox: state.outbox.slice(-60),
      updatedAt: state.updatedAt,
    };
    window.localStorage.setItem(MIRROR_STORAGE_KEY, JSON.stringify(compact));
  } catch {
    // Quota error on mirror is harmless because IndexedDB holds the full copy
  }
}

export async function loadDurableLedger(): Promise<DurableLedgerState> {
  const mirror = readDurableMirrorSync();
  const db = await openLedgerDb();
  if (!db) return mirror;

  const fromIdb = await new Promise<DurableLedgerState | null>((resolve) => {
    try {
      const tx = db.transaction(STORE_NAME, 'readonly');
      const req = tx.objectStore(STORE_NAME).get(LEDGER_KEY);
      req.onsuccess = () => {
        resolve(req.result ? sanitizeLedger(req.result as Partial<DurableLedgerState>) : null);
      };
      req.onerror = () => resolve(null);
      tx.onabort = () => resolve(null);
    } catch {
      resolve(null);
    }
  });

  if (!fromIdb) return mirror;

  // Additive union so whichever store has the freshest tail wins without losing older IDB history
  const readPostIds = trimRecent(
    Array.from(new Set([...fromIdb.readPostIds, ...mirror.readPostIds])),
    MAX_LOCAL_READ_IDS,
  );
  const viewedMediaUrls = trimRecent(
    Array.from(new Set([...fromIdb.viewedMediaUrls, ...mirror.viewedMediaUrls])),
    MAX_LOCAL_VIEWED_MEDIA,
  );
  const sweptReadIds =
    mirror.updatedAt > fromIdb.updatedAt
      ? mirror.sweptReadIds
      : fromIdb.sweptReadIds;
  const algoSeeds =
    mirror.updatedAt > fromIdb.updatedAt
      ? { ...fromIdb.algoSeeds, ...mirror.algoSeeds }
      : { ...mirror.algoSeeds, ...fromIdb.algoSeeds };
  const feedSessions: Record<string, FeedSession> = { ...fromIdb.feedSessions };
  for (const [k, s] of Object.entries(mirror.feedSessions)) {
    const prev = feedSessions[k];
    if (!prev || s.updatedAt > prev.updatedAt || s.committed.length > prev.committed.length) {
      feedSessions[k] = s;
    }
  }
  const historicalMediansV2 = { ...fromIdb.historicalMediansV2, ...mirror.historicalMediansV2 };
  const outboxMap = new Map<string, DurableOutboxItem>();
  for (const item of [...fromIdb.outbox, ...mirror.outbox]) {
    outboxMap.set(item.id, item);
  }

  return {
    readPostIds,
    viewedMediaUrls,
    sweptReadIds,
    algoSeeds,
    feedSessions: pruneSessions(feedSessions),
    historicalMediansV2,
    outbox: Array.from(outboxMap.values()),
    updatedAt: Math.max(fromIdb.updatedAt, mirror.updatedAt),
  };
}

export async function saveDurableLedger(state: DurableLedgerState): Promise<void> {
  const clean = sanitizeLedger({ ...state, updatedAt: Date.now() });
  writeDurableMirrorSync(clean);
  const db = await openLedgerDb();
  if (!db) return;

  await new Promise<void>((resolve) => {
    try {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      tx.objectStore(STORE_NAME).put(clean, LEDGER_KEY);
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
      tx.onabort = () => resolve();
    } catch {
      resolve();
    }
  });
}
