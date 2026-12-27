import type { PersistedPrefsPayload } from './apiClient';
import { normalizeHistoryInput, type SearchHistoryEntry } from './searchHistory';
import {
  DEFAULT_SETTINGS,
  STARTER_FEEDS,
  type FeedConfig,
  type FeedGroup,
  type FilterPreset,
  type SavedFolder,
  type SubredditSortPref,
  type UserTagEntry,
  type ViewerSettings,
  type WeightSet,
  type WorkspaceId,
} from './types';

/**
 * Merging of preferences between devices.
 *
 * Every setting, feed, folder, follow, read post and so on is one "register": a value (or a deletion)
 * plus the time it was last changed. Merging two copies keeps the later change of each register, so the
 * result does not depend on which device syncs first, or how often.
 *
 * The change times travel in one compact string, `syncMeta`. In Firestore it is stored as
 * `settings._sync`, because the security rules allow no new top-level field. App versions before this one
 * carry that string along untouched, which is what makes mixed use of old and new versions work.
 *
 * Times: 0 means "age unknown" (data written before change times existed). Unknown age loses against a
 * known change, but two copies of unknown age are combined so nothing is dropped.
 */

export const SYNC_META_SETTING_KEY = '_sync';

/** Settings that describe a device rather than a taste. They stay on the device they were set on. */
export const DEVICE_SETTING_KEYS: ReadonlySet<string> = new Set<keyof ViewerSettings>([
  'uiScale',
  'layoutMode',
  'desktopCols',
  'feedDensity',
  'handedness',
  'hapticFeedback',
  'nsfwMode',
  'mediaQuality',
  'preferOriginalImages',
  'autoplayVideos',
  'alwaysPlayWithSound',
  'defaultMuted',
  'defaultVolume',
  'enableWakeLock',
  'autoFitDirection',
  'autoFitMarginPx',
  'reelSideButtons',
  'reelWheelZoom',
  'enableSavedFeeds',
  'keepSaved',
  'keepLimitGb',
  'enableErrorLog',
]);

/** Settings that only make sense together: when one changes, the whole group takes the new time. */
const LINKED_SETTINGS: string[][] = [
  ['enablePinLock', 'pinHash'],
  ['statsNsfwDisplay', 'blurNsfwInWrapped'],
];

const TOMBSTONE_TTL_MS = 180 * 86_400_000;
const MAX_TOMBSTONES = 600;
export const MAX_VISITS = 500;

const NAMESPACES = [
  'set',
  'msub',
  'mkw',
  'mdom',
  'weight',
  'wset',
  'feed',
  'group',
  'folder',
  'member',
  'preset',
  'follow',
  'mute',
  'tag',
  'sort',
  'ws',
  'read',
  'seen',
  'saved',
  'search',
  'visit',
  'device',
  'order',
] as const;
export type SyncNamespace = (typeof NAMESPACES)[number];

/** Changes that pile up while browsing. They are sent in batches instead of straight away. */
const BACKGROUND_NAMESPACES: ReadonlySet<SyncNamespace> = new Set<SyncNamespace>([
  'read',
  'seen',
  'saved',
  'search',
  'visit',
  'ws',
  'sort',
  'device',
]);

/** A new time alone changes what these look like. */
const TIME_SORTED: ReadonlySet<SyncNamespace> = new Set<SyncNamespace>([
  'msub',
  'mkw',
  'mdom',
  'follow',
  'mute',
  'folder',
  'member',
]);

/** Settings that are lists are merged entry by entry, so a mute on each device keeps both. */
const LIST_SETTINGS: Record<string, SyncNamespace> = {
  mutedSubreddits: 'msub',
  mutedKeywords: 'mkw',
  mutedDomains: 'mdom',
};

/** Registers whose value is checked against a fingerprint, to notice edits made by old app versions. */
const FINGERPRINTED: ReadonlySet<SyncNamespace> = new Set<SyncNamespace>([
  'set',
  'weight',
  'wset',
  'feed',
  'group',
  'folder',
  'preset',
  'sort',
  'ws',
]);

/** Values that carry their own time, so the time does not have to be stored twice. */
const SELF_TIMED: ReadonlySet<SyncNamespace> = new Set<SyncNamespace>(['saved', 'search', 'visit']);

export interface SyncReg {
  /** When it last changed. 0 = unknown. */
  t: number;
  /**
   * For lists: a position hint, only for data of unknown age. For values: when an old app version uploaded
   * it, which settles two edits that carry the same change time. Never outweighs `t`.
   */
  o?: number;
  /** Absent for a deletion. */
  v?: unknown;
}

export interface PrefsReplica {
  regs: Record<SyncNamespace, Map<string, SyncReg>>;
  /** Everything in the namespace up to this time was cleared. */
  clearedAt: Partial<Record<SyncNamespace, number>>;
}

export interface PrefsCaps {
  weights: number;
  feeds: number;
  read: number;
  settings: number;
  search: number;
  folders: number;
  follows: number;
  mutes: number;
  tags: number;
  presets: number;
  sorts: number;
  seen: number;
  saved: number;
  visits: number;
}

/** Exactly the limits in firestore.rules. `settings` leaves room for the reserved key. */
export const CLOUD_CAPS: PrefsCaps = {
  weights: 500,
  feeds: 100,
  read: 1500,
  settings: 119,
  search: 500,
  folders: 100,
  follows: 500,
  mutes: 500,
  tags: 500,
  presets: 50,
  sorts: 500,
  seen: 1000,
  saved: 1000,
  visits: 500,
};

export const LOCAL_CAPS: PrefsCaps = {
  weights: 5000,
  feeds: 1000,
  read: 3000,
  settings: 500,
  search: 10_000,
  folders: 1000,
  follows: 5000,
  mutes: 5000,
  tags: 5000,
  presets: 500,
  sorts: 5000,
  seen: 3000,
  saved: 5000,
  visits: 500,
};

// ---------------------------------------------------------------------------------------------
// Small helpers
// ---------------------------------------------------------------------------------------------

/** JSON with sorted keys: Firestore returns map keys in its own order. */
export function canonicalJson(value: unknown): string {
  if (value === undefined) return 'null';
  if (value === null || typeof value !== 'object') return JSON.stringify(value) ?? 'null';
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(',')}]`;
  const rec = value as Record<string, unknown>;
  const parts: string[] = [];
  for (const k of Object.keys(rec).sort()) {
    if (rec[k] !== undefined) parts.push(`${JSON.stringify(k)}:${canonicalJson(rec[k])}`);
  }
  return `{${parts.join(',')}}`;
}

export function shortHash(text: string): string {
  let h1 = 0x811c9dc5;
  let h2 = 0x1b873593;
  for (let i = 0; i < text.length; i += 1) {
    const c = text.charCodeAt(i);
    h1 = Math.imul(h1 ^ c, 0x01000193);
    h2 = Math.imul(h2 ^ c, 0x85ebca6b) ^ (h2 >>> 13);
  }
  return ((h1 ^ (h2 >>> 7)) >>> 0).toString(36);
}

/** Firestore refuses empty map keys and keys that both start and end with two underscores. */
export function isStorableKey(key: string): boolean {
  return key.length > 0 && key.length <= 1000 && !/^__.*__$/.test(key);
}

function dropUndefined<T>(value: T): T {
  if (Array.isArray(value)) return value.map((x) => dropUndefined(x)) as unknown as T;
  if (value && typeof value === 'object') {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      if (v !== undefined) out[k] = dropUndefined(v);
    }
    return out as T;
  }
  return value;
}

const isRecord = (v: unknown): v is Record<string, unknown> =>
  Boolean(v) && typeof v === 'object' && !Array.isArray(v);
const asArray = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);
const asTime = (v: unknown): number =>
  typeof v === 'number' && Number.isFinite(v) && v > 0 ? Math.floor(v) : 0;

export function emptyReplica(): PrefsReplica {
  const regs = {} as PrefsReplica['regs'];
  for (const ns of NAMESPACES) regs[ns] = new Map();
  return { regs, clearedAt: {} };
}

const MEMBER_SEP = '\n';
const memberKey = (folderId: string, postId: string) => `${folderId}${MEMBER_SEP}${postId}`;

/** Creation time that is part of the ids this app makes, e.g. `custom-1700000000000`. */
function createdFromId(id: string): number {
  const m = id.match(/(\d{13})/);
  return m ? Number(m[1]) : 0;
}

// ---------------------------------------------------------------------------------------------
// Current values of each namespace (shared by reading a document and by noticing local changes)
// ---------------------------------------------------------------------------------------------

type Entry = { v: unknown; t?: number; o?: number };
type Entries = Map<string, Entry>;

/** Everything the store keeps in preferences. Sets are accepted for the two big id lists. */
export interface PrefsValues {
  settings: Record<string, unknown>;
  weightsBySub: Record<string, number>;
  weightSets?: WeightSet[];
  feedGroups?: FeedGroup[];
  feeds: FeedConfig[];
  readPostIds: Iterable<string>;
  searchHistory: Array<SearchHistoryEntry | string>;
  savedFolders: SavedFolder[];
  followedUsers: string[];
  mutedUsers: string[];
  userTags: Record<string, UserTagEntry>;
  filterPresets: FilterPreset[];
  sortBySubreddit: Record<string, SubredditSortPref>;
  viewedMediaUrls: Iterable<string>;
  savedAtByPost: Record<string, number>;
  workspaceFeedIds?: Record<string, string>;
  creatorVisits: Record<string, number>;
}

/** `cap` is the longest list an old app version would upload; a list that long may be cut short. */
interface NamespaceValues {
  entries: Entries;
  full: boolean;
}

function mapEntries(rec: unknown, value: (v: unknown) => unknown = (v) => v): Entries {
  const out: Entries = new Map();
  if (!isRecord(rec)) return out;
  for (const [k, v] of Object.entries(rec)) {
    if (k === '' || k === '__proto__' || v === undefined || v === null) continue;
    out.set(k, { v: value(v) });
  }
  return out;
}

function listEntries(
  list: Iterable<unknown>,
  newestFirst: boolean,
  key: (s: string) => string = (s) => s,
): Entries {
  const items = Array.from(list).filter((x): x is string => typeof x === 'string' && x !== '');
  const out: Entries = new Map();
  items.forEach((item, i) => {
    const k = key(item);
    if (!k || out.has(k)) return;
    out.set(k, { v: item, o: newestFirst ? items.length - i : i + 1 });
  });
  return out;
}

function feedValue(f: FeedConfig | Record<string, unknown>): Record<string, unknown> {
  const raw = f as Record<string, unknown>;
  const { id: _id, kind: _kind, description, ...rest } = raw;
  return dropUndefined({
    ...rest,
    name: String(raw.name || 'Custom Feed').slice(0, 120),
    subreddits: asArray(raw.subreddits).slice(0, 500).map(String),
    ...(description ? { description: String(description).slice(0, 400) } : {}),
  });
}

function folderValue(f: SavedFolder | Record<string, unknown>): Record<string, unknown> {
  const { id: _id, postIds: _p, savedAtByPost: _s, updatedAt: _u, ...rest } = f as Record<string, unknown>;
  return dropUndefined(rest);
}

const EVIDENCE_CAPS: Partial<Record<SyncNamespace, number>> = {
  feed: 100,
  folder: 100,
  preset: 50,
  follow: 500,
  mute: 500,
  tag: 500,
};

function collectNamespace(ns: SyncNamespace, p: Partial<PrefsValues>): NamespaceValues | null {
  const done = (entries: Entries): NamespaceValues => ({
    entries,
    full: entries.size >= (EVIDENCE_CAPS[ns] ?? Infinity),
  });
  switch (ns) {
    case 'set': {
      const out: Entries = new Map();
      for (const [k, v] of Object.entries(p.settings || {})) {
        if (v === undefined || v === null || k === SYNC_META_SETTING_KEY) continue;
        if (DEVICE_SETTING_KEYS.has(k) || k in LIST_SETTINGS || !isStorableKey(k)) continue;
        out.set(k, { v });
      }
      return done(out);
    }
    case 'msub':
      return done(listEntries(asArray(p.settings?.mutedSubreddits), false));
    case 'mkw':
      return done(listEntries(asArray(p.settings?.mutedKeywords), false));
    case 'mdom':
      return done(listEntries(asArray(p.settings?.mutedDomains), false));
    case 'weight':
      return done(mapEntries(p.weightsBySub));
    case 'wset': {
      const out: Entries = new Map();
      for (const s of asArray(p.weightSets) as WeightSet[]) {
        if (!s?.id) continue;
        const { id: _id, ...rest } = s;
        out.set(String(s.id), { v: dropUndefined(rest) });
      }
      return done(out);
    }
    case 'feed': {
      const out: Entries = new Map();
      for (const f of asArray(p.feeds) as FeedConfig[]) {
        if (f?.kind === 'custom' && f.id) out.set(String(f.id), { v: feedValue(f) });
      }
      return done(out);
    }
    case 'group': {
      const out: Entries = new Map();
      for (const g of asArray(p.feedGroups) as FeedGroup[]) {
        if (!g?.id) continue;
        const { id: _id, ...rest } = g;
        out.set(String(g.id), {
          v: dropUndefined({
            ...rest,
            name: String(g.name || 'Feed Group').slice(0, 120),
            feedIds: Array.from(new Set(asArray(g.feedIds).map(String).filter(Boolean))),
          }),
        });
      }
      return done(out);
    }
    case 'folder': {
      const out: Entries = new Map();
      for (const f of asArray(p.savedFolders) as SavedFolder[]) {
        if (f?.id) out.set(String(f.id), { v: folderValue(f) });
      }
      return done(out);
    }
    case 'member': {
      const out: Entries = new Map();
      for (const f of asArray(p.savedFolders) as SavedFolder[]) {
        if (!f?.id) continue;
        const ids = asArray(f.postIds).filter((x): x is string => typeof x === 'string' && x !== '');
        ids.forEach((id, i) => {
          out.set(memberKey(f.id, id), { v: asTime(f.savedAtByPost?.[id]), o: ids.length - i });
        });
      }
      return done(out);
    }
    case 'preset': {
      const out: Entries = new Map();
      for (const f of asArray(p.filterPresets) as FilterPreset[]) {
        if (!f?.id) continue;
        const { id: _id, ...rest } = f;
        out.set(String(f.id), { v: dropUndefined(rest) });
      }
      return done(out);
    }
    case 'follow':
      return done(listEntries(asArray(p.followedUsers), true, (s) => s.toLowerCase()));
    case 'mute':
      return done(listEntries(asArray(p.mutedUsers), false, (s) => s.toLowerCase()));
    case 'tag': {
      const out = mapEntries(p.userTags, dropUndefined);
      for (const e of out.values()) e.t = asTime((e.v as UserTagEntry).updatedAt);
      return done(out);
    }
    case 'sort':
      return done(mapEntries(p.sortBySubreddit, dropUndefined));
    case 'ws':
      return done(mapEntries(p.workspaceFeedIds));
    case 'read':
      return done(listEntries(p.readPostIds || [], false));
    case 'seen':
      return done(listEntries(p.viewedMediaUrls || [], false));
    case 'saved':
    case 'visit': {
      const out = mapEntries(ns === 'saved' ? p.savedAtByPost : p.creatorVisits, asTime);
      for (const e of out.values()) e.t = e.v as number;
      return done(out);
    }
    case 'search': {
      const out: Entries = new Map();
      asArray(p.searchHistory).forEach((raw, i) => {
        const entry = normalizeHistoryInput(raw, Math.max(1, 20_000 - i));
        if (!entry) return;
        const prev = out.get(entry.id);
        if (!prev || (prev.t || 0) < entry.timestamp) out.set(entry.id, { v: entry, t: entry.timestamp });
      });
      return done(out);
    }
    default:
      return null;
  }
}

// ---------------------------------------------------------------------------------------------
// Merging
// ---------------------------------------------------------------------------------------------

function valueSize(v: unknown): number {
  return isRecord(v) ? Object.keys(v).length : 0;
}

/** Same change time, different values. Must give the same answer whichever side is asked. */
function breakTie(ns: SyncNamespace, key: string, a: SyncReg, b: SyncReg): unknown {
  const ca = canonicalJson(a.v);
  const cb = canonicalJson(b.v);
  if (ca === cb) return a.v;
  if (ns === 'member') return Math.max(asTime(a.v), asTime(b.v));
  if (a.t === 0) {
    if (ns === 'feed') {
      const fa = a.v as Record<string, unknown>;
      const fb = b.v as Record<string, unknown>;
      const base = (ca > cb ? fa : fb) as Record<string, unknown>;
      const subs = Array.from(
        new Set([...asArray(fa.subreddits), ...asArray(fb.subreddits)].map(String)),
      ).sort();
      return { ...base, subreddits: subs };
    }
  }
  if (FINGERPRINTED.has(ns) && (a.o || 0) !== (b.o || 0)) return (a.o || 0) > (b.o || 0) ? a.v : b.v;
  if (a.t === 0 && ns === 'set') {
    const def = canonicalJson((DEFAULT_SETTINGS as unknown as Record<string, unknown>)[key]);
    if (ca === def) return b.v;
    if (cb === def) return a.v;
  }
  // An old app version may have stripped fields it does not know: prefer the fuller value.
  const sa = valueSize(a.v);
  const sb = valueSize(b.v);
  if (sa !== sb) return sa > sb ? a.v : b.v;
  return ca > cb ? a.v : b.v;
}

function mergeReg(ns: SyncNamespace, key: string, a: SyncReg, b: SyncReg): SyncReg {
  if (a.t !== b.t) return a.t > b.t ? a : b;
  const aLive = a.v !== undefined;
  const bLive = b.v !== undefined;
  if (!aLive || !bLive) return aLive ? b : a;
  const v = breakTie(ns, key, a, b);
  const o = Math.max(a.o || 0, b.o || 0);
  if (v === a.v && o === (a.o || 0)) return a;
  return o ? { t: a.t, o, v } : { t: a.t, v };
}

const STARTER_VALUES = new Map(STARTER_FEEDS.map((f) => [f.id, canonicalJson(feedValue(f))]));
const STARTER_INDEX = new Map(STARTER_FEEDS.map((f, i) => [f.id, i]));

/** A starter feed nobody touched is a default, not something the user added. */
function isPristineStarter(key: string, reg: SyncReg | undefined): boolean {
  return Boolean(
    reg && reg.t === 0 && reg.v !== undefined && STARTER_VALUES.get(key) === canonicalJson(reg.v),
  );
}

export function mergeReplicas(a: PrefsReplica, b: PrefsReplica, now = Date.now()): PrefsReplica {
  const out = emptyReplica();
  for (const ns of NAMESPACES) {
    const cleared = Math.max(a.clearedAt[ns] || 0, b.clearedAt[ns] || 0);
    if (cleared && now - cleared <= TOMBSTONE_TTL_MS) out.clearedAt[ns] = cleared;
    const ma = a.regs[ns];
    const mb = b.regs[ns];
    const target = out.regs[ns];
    const bothHaveFeeds = ns === 'feed' && ma.size > 0 && mb.size > 0;
    const put = (key: string, reg: SyncReg) => {
      if (reg.v === undefined && now - reg.t > TOMBSTONE_TTL_MS) return;
      if (cleared && reg.v !== undefined && reg.t <= cleared) return;
      target.set(key, reg);
    };
    for (const [key, ra] of ma) {
      const rb = mb.get(key);
      if (!rb && bothHaveFeeds && isPristineStarter(key, ra)) continue;
      put(key, rb ? mergeReg(ns, key, ra, rb) : ra);
    }
    for (const [key, rb] of mb) {
      if (ma.has(key)) continue;
      if (bothHaveFeeds && isPristineStarter(key, rb)) continue;
      put(key, rb);
    }
  }
  dropOrphans(out);
  if (out.regs.visit.size > MAX_VISITS) {
    out.regs.visit = new Map(
      liveNewestFirst(out, 'visit')
        .slice(0, MAX_VISITS)
        .map((x) => [x.key, x.reg]),
    );
  }
  return out;
}

/** Posts filed in a folder that is gone. The folder deletion covers them. */
function dropOrphans(r: PrefsReplica): void {
  const alive = new Map<string, boolean>();
  for (const key of r.regs.member.keys()) {
    const folderId = key.slice(0, key.indexOf(MEMBER_SEP));
    let ok = alive.get(folderId);
    if (ok === undefined) {
      ok = r.regs.folder.get(folderId)?.v !== undefined;
      alive.set(folderId, ok);
    }
    if (!ok) r.regs.member.delete(key);
  }
}

// ---------------------------------------------------------------------------------------------
// The metadata string
// ---------------------------------------------------------------------------------------------

interface MetaNamespace {
  /** Live registers: "time~order.fingerprint" (base 36). */
  a?: Record<string, string>;
  /** Deletions: time. */
  d?: Record<string, string>;
  /** Cleared up to this time. */
  c?: string;
  /** Values that have no place in the normal fields: over the limit, or with a name Firestore refuses. */
  x?: Record<string, unknown>;
}

interface MetaWire {
  v: 1;
  n: Partial<Record<SyncNamespace, MetaNamespace>>;
}

const b36 = (n: number) => Math.max(0, Math.floor(n)).toString(36);
const unb36 = (s: unknown): number => {
  if (typeof s !== 'string') return 0;
  const n = parseInt(s, 36);
  return Number.isFinite(n) && n > 0 ? n : 0;
};

function parseMark(mark: unknown): { t: number; o: number; h: string } {
  const [timePart, h = ''] = String(mark ?? '').split('.');
  const [t, o] = timePart.split('~');
  return { t: unb36(t), o: unb36(o), h };
}

function parseMeta(raw: unknown): MetaWire | null {
  if (typeof raw !== 'string' || !raw) return null;
  try {
    const parsed = JSON.parse(raw) as MetaWire;
    return parsed && parsed.v === 1 && isRecord(parsed.n) ? parsed : null;
  } catch {
    return null;
  }
}

/** Seen media are long addresses, so the metadata refers to them by hash. */
const metaKey = (ns: SyncNamespace, key: string): string => (ns === 'seen' ? shortHash(key) : key);

/** Values on their way to a fingerprint: only what every app version stores for a feed. */
function fingerprint(ns: SyncNamespace, v: unknown): string {
  if (ns === 'feed') {
    const f = v as Record<string, unknown>;
    return shortHash(canonicalJson([f.name, f.subreddits, f.description || '']));
  }
  return shortHash(canonicalJson(v));
}

// ---------------------------------------------------------------------------------------------
// Document -> replica
// ---------------------------------------------------------------------------------------------

/**
 * Reads a stored document, written by this version or by an older one.
 *
 * An old version changes the lists but hands back the metadata it last saw. So where the two disagree, the
 * user changed something on that old version after seeing that metadata: a different value or a missing
 * entry counts as a change just after the recorded time. An entry the metadata lists as deleted stays
 * deleted, because old versions keep putting deleted entries back.
 */
export function decodePrefs(payload: PersistedPrefsPayload | Record<string, unknown>): PrefsReplica {
  const p = (payload || {}) as Partial<PersistedPrefsPayload> & Record<string, unknown>;
  const settings = isRecord(p.settings) ? p.settings : {};
  const meta = parseMeta(p.syncMeta) || parseMeta(settings[SYNC_META_SETTING_KEY]);
  const uploadedAt = asTime(p.updatedAt);
  const values: Partial<PrefsValues> = {
    settings,
    weightsBySub: p.weightsBySub,
    weightSets: asArray(p.weightSets) as WeightSet[],
    feedGroups: asArray(p.feedGroups) as FeedGroup[],
    feeds: asArray(p.customFeeds).map((f) => ({ ...(f as FeedConfig), kind: 'custom' as const })),
    readPostIds: asArray(p.readPostIds) as string[],
    searchHistory: asArray(p.searchHistory) as SearchHistoryEntry[],
    savedFolders: asArray(p.savedFolders) as SavedFolder[],
    followedUsers: asArray(p.followedUsers) as string[],
    mutedUsers: asArray(p.mutedUsers) as string[],
    userTags: p.userTags,
    filterPresets: asArray(p.filterPresets) as FilterPreset[],
    sortBySubreddit: p.sortBySubreddit,
    viewedMediaUrls: asArray(p.viewedMediaUrls) as string[],
    savedAtByPost: p.savedAtByPost,
    workspaceFeedIds: p.workspaceFeedIds,
    creatorVisits: p.creatorVisits,
  };

  const out = emptyReplica();
  for (const ns of NAMESPACES) {
    const m: MetaNamespace = (meta && isRecord(meta.n[ns]) ? meta.n[ns] : {}) as MetaNamespace;
    const marks = isRecord(m.a) ? m.a : {};
    const dead = isRecord(m.d) ? m.d : {};
    const extra = isRecord(m.x) ? m.x : {};
    const target = out.regs[ns];
    const cleared = unb36(m.c);
    if (cleared) out.clearedAt[ns] = cleared;

    const found = collectNamespace(ns, values);
    for (const [key, e] of found?.entries || []) {
      const known = metaKey(ns, key);
      const has = Object.prototype.hasOwnProperty.call(marks, known);
      if (!has) {
        // Not known to the metadata: added by an old version, or put back by one after a deletion.
        let t = e.t || 0;
        if (ns === 'folder') {
          const f = values.savedFolders!.find((x) => x.id === key);
          t = asTime((f as { updatedAt?: number } | undefined)?.updatedAt);
        }
        const o =
          (ns === 'read' || ns === 'seen') && meta && uploadedAt
            ? Math.max(1, uploadedAt - (found!.entries.size - (e.o || 0)) * 1000)
            : FINGERPRINTED.has(ns)
              ? uploadedAt
              : e.o;
        target.set(key, t || !o ? { t, v: e.v } : { t, o, v: e.v });
        continue;
      }
      const mark = parseMark(marks[known]);
      let t = Math.max(mark.t, e.t || 0);
      let o = mark.o;
      if (mark.h && FINGERPRINTED.has(ns) && fingerprint(ns, e.v) !== mark.h) {
        t += 1;
        o = uploadedAt;
      }
      target.set(key, o ? { t, o, v: e.v } : { t, v: e.v });
    }

    for (const [key, v] of Object.entries(extra)) {
      if (target.has(key) || key === '__proto__') continue;
      const mark = parseMark(marks[key]);
      if (SELF_TIMED.has(ns)) mark.t = asTime(v);
      target.set(key, mark.o ? { t: mark.t, o: mark.o, v } : { t: mark.t, v });
    }

    if (found && !found.full && hasListFor(ns, p, settings)) {
      for (const key of Object.keys(marks)) {
        if (target.has(key)) continue;
        if (ns === 'member' && !out.regs.folder.get(key.slice(0, key.indexOf(MEMBER_SEP)))?.v) continue;
        target.set(key, { t: parseMark(marks[key]).t + 1 });
      }
    }

    for (const [key, mark] of Object.entries(dead)) {
      const t = unb36(mark);
      const live = target.get(key);
      if (!live || live.t <= t) target.set(key, { t });
    }
    if (cleared) {
      for (const [key, reg] of target) {
        if (reg.v !== undefined && reg.t <= cleared) target.delete(key);
      }
    }
  }
  decodeOrder(out, meta, values);
  dropOrphans(out);
  return out;
}

/** A missing entry only means "deleted" when the list itself was written. */
function hasListFor(ns: SyncNamespace, p: Record<string, unknown>, settings: Record<string, unknown>): boolean {
  switch (ns) {
    case 'msub':
      return Array.isArray(settings.mutedSubreddits);
    case 'mkw':
      return Array.isArray(settings.mutedKeywords);
    case 'mdom':
      return Array.isArray(settings.mutedDomains);
    case 'feed':
      return Array.isArray(p.customFeeds);
    case 'folder':
    case 'member':
      return Array.isArray(p.savedFolders);
    case 'preset':
      return Array.isArray(p.filterPresets);
    case 'follow':
      return Array.isArray(p.followedUsers);
    case 'mute':
      return Array.isArray(p.mutedUsers);
    case 'tag':
      return isRecord(p.userTags);
    case 'wset':
      return Array.isArray(p.weightSets);
    case 'group':
      return Array.isArray(p.feedGroups);
    default:
      return false;
  }
}

const ORDERED: Array<{ ns: 'feed' | 'group' | 'folder' | 'preset' }> = [
  { ns: 'feed' },
  { ns: 'group' },
  { ns: 'folder' },
  { ns: 'preset' },
];

function decodeOrder(out: PrefsReplica, meta: MetaWire | null, values: Partial<PrefsValues>): void {
  const stored = meta?.n.order?.x;
  for (const { ns } of ORDERED) {
    const kept = isRecord(stored) ? stored[ns] : undefined;
    if (Array.isArray(kept)) {
      out.regs.order.set(ns, { t: parseMark(meta?.n.order?.a?.[ns]).t, v: kept.map(String) });
      continue;
    }
    if (meta) continue;
    const actual = orderedIdsOf(ns, values);
    if (actual.length > 1 && !sameOrder(actual, naturalOrder(out, ns))) {
      out.regs.order.set(ns, { t: 0, v: actual });
    }
  }
}

function orderedIdsOf(ns: 'feed' | 'group' | 'folder' | 'preset', p: Partial<PrefsValues>): string[] {
  if (ns === 'feed') {
    return (p.feeds || []).filter((f) => f?.kind === 'custom' && f.id).map((f) => f.id);
  }
  if (ns === 'group') {
    return (p.feedGroups || []).filter((g) => g?.id).map((g) => g.id);
  }
  return ((ns === 'folder' ? p.savedFolders : p.filterPresets) || [])
    .filter((f) => f?.id)
    .map((f) => f.id);
}

const sameOrder = (a: string[], b: string[]) => a.length === b.length && a.every((x, i) => x === b[i]);

/** Position when nobody moved anything: starter feeds, then by creation time. */
function naturalOrder(r: PrefsReplica, ns: 'feed' | 'group' | 'folder' | 'preset'): string[] {
  const rank = (key: string): number => {
    if (ns === 'feed') {
      const i = STARTER_INDEX.get(key);
      if (i !== undefined) return i;
    }
    if (ns === 'folder') {
      const created = asTime((r.regs.folder.get(key)?.v as SavedFolder | undefined)?.createdAt);
      if (created) return created;
    }
    return createdFromId(key) || 1000;
  };
  return Array.from(r.regs[ns])
    .filter(([, reg]) => reg.v !== undefined)
    .map(([key]) => ({ key, n: rank(key) }))
    .sort((a, b) => a.n - b.n || (a.key < b.key ? -1 : 1))
    .map((x) => x.key);
}

function resolvedOrder(r: PrefsReplica, ns: 'feed' | 'group' | 'folder' | 'preset'): string[] {
  const natural = naturalOrder(r, ns);
  const chosen = r.regs.order.get(ns)?.v;
  if (!Array.isArray(chosen)) return natural;
  const alive = new Set(natural);
  const first = (chosen as string[]).filter((id) => alive.has(id));
  const placed = new Set(first);
  return [...first, ...natural.filter((id) => !placed.has(id))];
}

// ---------------------------------------------------------------------------------------------
// Replica -> values and document
// ---------------------------------------------------------------------------------------------

type LiveReg = { key: string; reg: SyncReg };

const recency = (reg: SyncReg) => reg.t || reg.o || 0;

function liveNewestFirst(r: PrefsReplica, ns: SyncNamespace): LiveReg[] {
  const out: LiveReg[] = [];
  for (const [key, reg] of r.regs[ns]) if (reg.v !== undefined) out.push({ key, reg });
  return out.sort((a, b) => recency(b.reg) - recency(a.reg) || (a.key < b.key ? -1 : a.key > b.key ? 1 : 0));
}

function buildFolders(r: PrefsReplica, ids: string[]): SavedFolder[] {
  const members = new Map<string, LiveReg[]>();
  for (const item of liveNewestFirst(r, 'member')) {
    const i = item.key.indexOf(MEMBER_SEP);
    const folderId = item.key.slice(0, i);
    if (!members.has(folderId)) members.set(folderId, []);
    members.get(folderId)!.push({ key: item.key.slice(i + 1), reg: item.reg });
  }
  return ids.map((id) => {
    const reg = r.regs.folder.get(id)!;
    const list = members.get(id) || [];
    const savedAt: Record<string, number> = {};
    for (const m of list) {
      const at = asTime(m.reg.v);
      if (at && isStorableKey(m.key)) savedAt[m.key] = at;
    }
    return {
      ...(reg.v as SavedFolder),
      id,
      postIds: list.map((m) => m.key),
      savedAtByPost: savedAt,
      ...(reg.t ? { updatedAt: reg.t } : {}),
    } as SavedFolder;
  });
}

const buildFeeds = (r: PrefsReplica, ids: string[]): FeedConfig[] =>
  ids.map((id) => ({ ...(r.regs.feed.get(id)!.v as FeedConfig), id, kind: 'custom' as const }));

const buildGroups = (r: PrefsReplica, ids: string[]): FeedGroup[] =>
  ids.map((id) => ({ ...(r.regs.group.get(id)!.v as FeedGroup), id }));

const buildPresets = (r: PrefsReplica, ids: string[]): FilterPreset[] =>
  ids.map((id) => ({ ...(r.regs.preset.get(id)!.v as FilterPreset), id }));

function buildWeightSets(r: PrefsReplica): WeightSet[] {
  return Array.from(r.regs.wset)
    .filter(([, reg]) => reg.v !== undefined)
    .sort(([a], [b]) => (createdFromId(a) - createdFromId(b)) || (a < b ? -1 : a > b ? 1 : 0))
    .map(([id, reg]) => ({ ...(reg.v as WeightSet), id }));
}

/**
 * Writes the replica as a document that every app version can read. What does not fit the normal fields
 * goes into the metadata string: nothing the user made is dropped, only the oldest entries of the
 * automatic lists (read posts, seen media, searches, save dates).
 */
export function encodePrefs(replica: PrefsReplica, caps: PrefsCaps, now = Date.now()): PersistedPrefsPayload {
  const r = replica;
  const wire: MetaWire = { v: 1, n: {} };
  const metaFor = (ns: SyncNamespace): MetaNamespace => (wire.n[ns] ??= {});

  const mark = (ns: SyncNamespace, key: string, reg: SyncReg) => {
    if (SELF_TIMED.has(ns)) return;
    let s = reg.o ? `${b36(reg.t)}~${b36(reg.o)}` : b36(reg.t);
    if (FINGERPRINTED.has(ns)) s += `.${fingerprint(ns, reg.v)}`;
    const m = metaFor(ns);
    (m.a ??= {})[metaKey(ns, key)] = s;
  };
  const stash = (ns: SyncNamespace, key: string, reg: SyncReg) => {
    const m = metaFor(ns);
    (m.x ??= {})[key] = reg.v;
    mark(ns, key, reg);
  };
  const record = <T>(ns: SyncNamespace, cap: number, keepRest: boolean): Record<string, T> => {
    const out: Record<string, T> = {};
    let n = 0;
    for (const { key, reg } of liveNewestFirst(r, ns)) {
      if (n < cap && isStorableKey(key)) {
        out[key] = reg.v as T;
        mark(ns, key, reg);
        n += 1;
      } else if (keepRest) {
        stash(ns, key, reg);
      }
    }
    return out;
  };
  const list = (ns: SyncNamespace, cap: number, keepRest: boolean): string[] => {
    const out: string[] = [];
    for (const { key, reg } of liveNewestFirst(r, ns)) {
      if (out.length < cap) {
        out.push(reg.v as string);
        mark(ns, key, reg);
      } else if (keepRest) {
        stash(ns, key, reg);
      } else break;
    }
    return out;
  };
  const ordered = (ns: 'feed' | 'group' | 'folder' | 'preset', cap: number): string[] => {
    const ids = resolvedOrder(r, ns);
    const kept = ids.slice(0, cap);
    for (const id of kept) mark(ns, id, r.regs[ns].get(id)!);
    for (const id of ids.slice(cap)) stash(ns, id, r.regs[ns].get(id)!);
    return kept;
  };

  const settings: Record<string, unknown> = record('set', caps.settings - 3, true);
  settings.mutedSubreddits = list('msub', 5000, false).reverse();
  settings.mutedKeywords = list('mkw', 5000, false).reverse();
  settings.mutedDomains = list('mdom', 5000, false).reverse();

  const folderIds = ordered('folder', caps.folders);
  for (const { key, reg } of liveNewestFirst(r, 'member')) mark('member', key, reg);
  const overflowFolders = new Set(resolvedOrder(r, 'folder').slice(caps.folders));
  if (overflowFolders.size > 0) {
    for (const { key, reg } of liveNewestFirst(r, 'member')) {
      if (overflowFolders.has(key.slice(0, key.indexOf(MEMBER_SEP)))) stash('member', key, reg);
    }
  }

  const payload: PersistedPrefsPayload = {
    weightsBySub: record<number>('weight', caps.weights, true),
    customFeeds: buildFeeds(r, ordered('feed', caps.feeds)) as PersistedPrefsPayload['customFeeds'],
    readPostIds: list('read', caps.read, false).reverse(),
    settings,
    searchHistory: liveNewestFirst(r, 'search')
      .slice(0, caps.search)
      .map((x) => x.reg.v as SearchHistoryEntry),
    savedFolders: buildFolders(r, folderIds),
    followedUsers: list('follow', caps.follows, true),
    mutedUsers: list('mute', caps.mutes, true),
    userTags: record<UserTagEntry>('tag', caps.tags, true),
    filterPresets: buildPresets(r, ordered('preset', caps.presets)),
    sortBySubreddit: record<SubredditSortPref>('sort', caps.sorts, true),
    viewedMediaUrls: list('seen', caps.seen, false).reverse(),
    savedAtByPost: record<number>('saved', caps.saved, false),
    updatedAt: 0,
  };
  const ws = record<string>('ws', 10, true);
  if (Object.keys(ws).length > 0) payload.workspaceFeedIds = ws as Record<WorkspaceId, string>;

  const visits: Record<string, number> = {};
  for (const { key, reg } of liveNewestFirst(r, 'visit').slice(0, caps.visits)) visits[key] = reg.v as number;
  payload.creatorVisits = visits;

  const weightSets = buildWeightSets(r);
  for (const s of weightSets) mark('wset', s.id, r.regs.wset.get(s.id)!);
  if (weightSets.length > 0) payload.weightSets = weightSets;

  const groupIds = ordered('group', 200);
  if (groupIds.length > 0) payload.feedGroups = buildGroups(r, groupIds);

  for (const { key, reg } of liveNewestFirst(r, 'device').slice(0, 12)) stash('device', key, reg);
  for (const [key, reg] of r.regs.order) if (reg.v !== undefined) stash('order', key, reg);

  let latest = 0;
  for (const ns of NAMESPACES) {
    const gone: LiveReg[] = [];
    for (const [key, reg] of r.regs[ns]) {
      latest = Math.max(latest, reg.t);
      if (reg.v === undefined && now - reg.t <= TOMBSTONE_TTL_MS) gone.push({ key, reg });
    }
    if (gone.length > 0) {
      gone.sort((a, b) => b.reg.t - a.reg.t || (a.key < b.key ? -1 : 1));
      metaFor(ns).d = Object.fromEntries(gone.slice(0, MAX_TOMBSTONES).map((x) => [x.key, b36(x.reg.t)]));
    }
    const cleared = r.clearedAt[ns];
    if (cleared && now - cleared <= TOMBSTONE_TTL_MS) {
      latest = Math.max(latest, cleared);
      metaFor(ns).c = b36(cleared);
    }
  }
  // When something last changed, not when it happens to be uploaded.
  payload.updatedAt = latest;
  payload.syncMeta = canonicalJson(wire);
  return dropUndefined(payload);
}

/**
 * Moves what Firestore has no field for into the reserved settings key. The metadata is one string on
 * purpose: Firestore indexes every map entry separately and refuses documents with over 40,000 of them.
 */
export function packForCloud(payload: PersistedPrefsPayload): PersistedPrefsPayload {
  const { creatorVisits, weightSets, feedGroups, syncMeta, ...rest } = payload;
  const wire = parseMeta(syncMeta) || { v: 1 as const, n: {} };
  if (creatorVisits && Object.keys(creatorVisits).length > 0) {
    wire.n.visit = { ...(wire.n.visit || {}), x: creatorVisits };
  }
  if (weightSets && weightSets.length > 0) {
    const x: Record<string, unknown> = {};
    for (const s of weightSets) {
      const { id, ...val } = s;
      if (id) x[id] = val;
    }
    if (Object.keys(x).length > 0) wire.n.wset = { ...(wire.n.wset || {}), x };
  }
  if (feedGroups && feedGroups.length > 0) {
    const x: Record<string, unknown> = {};
    for (const g of feedGroups) {
      const { id, ...val } = g;
      if (id) x[id] = val;
    }
    if (Object.keys(x).length > 0) wire.n.group = { ...(wire.n.group || {}), x };
  }
  return { ...rest, settings: { ...rest.settings, [SYNC_META_SETTING_KEY]: canonicalJson(wire) } };
}

/** The merge used by the local server, the Android copy and the cloud. */
export function mergePrefsPayloads(
  a: PersistedPrefsPayload | Record<string, unknown> | null | undefined,
  b: PersistedPrefsPayload | Record<string, unknown> | null | undefined,
  caps: PrefsCaps = LOCAL_CAPS,
  now = Date.now(),
): PersistedPrefsPayload {
  const ra = a ? decodePrefs(a) : emptyReplica();
  const rb = b ? decodePrefs(b) : emptyReplica();
  return encodePrefs(mergeReplicas(ra, rb, now), caps, now);
}

export function samePrefs(a: PersistedPrefsPayload, b: PersistedPrefsPayload): boolean {
  return canonicalJson({ ...a, updatedAt: 0 }) === canonicalJson({ ...b, updatedAt: 0 });
}

// ---------------------------------------------------------------------------------------------
// The store's side: notice what changed here, take in what changed elsewhere
// ---------------------------------------------------------------------------------------------

export interface PrefsPatch {
  settings?: Record<string, unknown>;
  weightsBySub?: Record<string, number>;
  weightSets?: WeightSet[];
  feedGroups?: FeedGroup[];
  customFeeds?: FeedConfig[];
  readPostIds?: string[];
  searchHistory?: SearchHistoryEntry[];
  savedFolders?: SavedFolder[];
  followedUsers?: string[];
  mutedUsers?: string[];
  userTags?: Record<string, UserTagEntry>;
  filterPresets?: FilterPreset[];
  sortBySubreddit?: Record<string, SubredditSortPref>;
  viewedMediaUrls?: string[];
  savedAtByPost?: Record<string, number>;
  workspaceFeedIds?: Record<string, string>;
  creatorVisits?: Record<string, number>;
}

export interface CaptureResult {
  changed: boolean;
  /** True when the user changed something on purpose, as opposed to a post being marked as read. */
  urgent: boolean;
}

const SOURCE_FIELD: Record<Exclude<SyncNamespace, 'device' | 'order'>, keyof PrefsValues> = {
  set: 'settings',
  msub: 'settings',
  mkw: 'settings',
  mdom: 'settings',
  weight: 'weightsBySub',
  wset: 'weightSets',
  feed: 'feeds',
  group: 'feedGroups',
  folder: 'savedFolders',
  member: 'savedFolders',
  preset: 'filterPresets',
  follow: 'followedUsers',
  mute: 'mutedUsers',
  tag: 'userTags',
  sort: 'sortBySubreddit',
  ws: 'workspaceFeedIds',
  read: 'readPostIds',
  seen: 'viewedMediaUrls',
  saved: 'savedAtByPost',
  search: 'searchHistory',
  visit: 'creatorVisits',
};

export function pickDeviceSettings(settings: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const k of DEVICE_SETTING_KEYS) if (settings[k] !== undefined) out[k] = settings[k];
  return out;
}

/** Removes the reserved key, which an older version may have left among the settings. */
export function stripReservedSettings<T extends object>(settings: T): T {
  if (!settings || !(SYNC_META_SETTING_KEY in settings)) return settings;
  const { [SYNC_META_SETTING_KEY]: _drop, ...rest } = settings as Record<string, unknown>;
  return rest as T;
}

export class PrefsTracker {
  private replica: PrefsReplica;
  private seen: Partial<PrefsValues> = {};
  private clock = 0;
  private wantsDeviceSettings: boolean;

  constructor(
    stored: PersistedPrefsPayload | Record<string, unknown> | null,
    initial: PrefsValues,
    private readonly deviceId: string,
  ) {
    this.replica = stored ? decodePrefs(stored) : emptyReplica();
    this.wantsDeviceSettings = !stored;
    this.tick();
    // What the app starts with is not a change made now: defaults have no known age.
    this.diff(initial, 0);
    if (!this.replica.regs.device.has(deviceId)) {
      this.replica.regs.device.set(deviceId, { t: 0, v: pickDeviceSettings(initial.settings) });
    }
  }

  private tick(): void {
    for (const ns of NAMESPACES) {
      for (const reg of this.replica.regs[ns].values()) if (reg.t > this.clock) this.clock = reg.t;
    }
  }

  /** Never earlier than a change already seen, so a clock that runs behind cannot lose an edit. */
  private stamp(now: number): number {
    this.clock = Math.max(now, this.clock + 1);
    return this.clock;
  }

  isDeleted(ns: SyncNamespace, key: string): boolean {
    const reg = this.replica.regs[ns].get(key);
    return Boolean(reg && reg.v === undefined);
  }

  capture(values: PrefsValues, now = Date.now()): CaptureResult {
    return this.diff(values, now);
  }

  private diff(values: PrefsValues, now: number): CaptureResult {
    const touched = new Set<SyncNamespace>();
    let at = 0;
    const stampOnce = () => (now ? (at ||= this.stamp(now)) : 0);

    for (const ns of NAMESPACES) {
      if (ns === 'device' || ns === 'order') continue;
      const field = SOURCE_FIELD[ns];
      if (this.seen[field] === values[field] && values[field] !== undefined) continue;
      const found = collectNamespace(ns, values);
      if (!found) continue;
      const regs = this.replica.regs[ns];
      for (const [key, e] of found.entries) {
        const reg = regs.get(key);
        // What was stored wins over the start-up state; a default must not revive something deleted.
        if (!now && reg) continue;
        if (SELF_TIMED.has(ns) && reg?.v !== undefined && reg.t === e.t) continue;
        if (reg?.v !== undefined && (reg.v === e.v || canonicalJson(reg.v) === canonicalJson(e.v))) continue;
        if (ns === 'member' && reg?.v !== undefined) {
          regs.set(key, { ...reg, v: Math.max(asTime(reg.v), asTime(e.v)) });
          if (asTime(reg.v) < asTime(e.v)) touched.add(ns);
          continue;
        }
        const t = SELF_TIMED.has(ns) ? e.t || 0 : stampOnce();
        if (SELF_TIMED.has(ns) && reg && reg.t >= t) {
          // Same item with an older own time (a merge already brought a newer one).
          if (reg.v !== undefined) continue;
          regs.set(key, { t: stampOnce() || t, v: e.v });
        } else {
          regs.set(key, t || !e.o ? { t, v: e.v } : { t, o: e.o, v: e.v });
        }
        touched.add(ns);
      }
      if (now) this.noteRemovals(ns, found.entries, values, stampOnce, touched);
      if (ns === 'set' && touched.has('set')) this.linkSettings(at);
    }
    if (now) {
      for (const { ns } of ORDERED) {
        if (this.seen[SOURCE_FIELD[ns]] === values[SOURCE_FIELD[ns]]) continue;
        const actual = orderedIdsOf(ns, values);
        if (sameOrder(actual, resolvedOrder(this.replica, ns))) continue;
        this.replica.regs.order.set(ns, { t: stampOnce(), v: actual });
        touched.add('order');
      }
    } else {
      for (const { ns } of ORDERED) {
        const actual = orderedIdsOf(ns, values);
        if (!this.replica.regs.order.has(ns) && !sameOrder(actual, resolvedOrder(this.replica, ns))) {
          this.replica.regs.order.set(ns, { t: 0, v: actual });
        }
      }
    }
    if (this.seen.settings !== values.settings && now) {
      const mine = pickDeviceSettings(values.settings);
      const prev = this.replica.regs.device.get(this.deviceId);
      if (canonicalJson(prev?.v) !== canonicalJson(mine)) {
        this.replica.regs.device.set(this.deviceId, { t: stampOnce(), v: mine });
        this.wantsDeviceSettings = false;
        touched.add('device');
      }
    }
    if (touched.has('folder')) dropOrphans(this.replica);
    this.seen = { ...values };
    let urgent = false;
    for (const ns of touched) if (!BACKGROUND_NAMESPACES.has(ns)) urgent = true;
    return { changed: touched.size > 0, urgent };
  }

  private noteRemovals(
    ns: SyncNamespace,
    present: Entries,
    values: PrefsValues,
    stampOnce: () => number,
    touched: Set<SyncNamespace>,
  ): void {
    const regs = this.replica.regs[ns];
    const gone: string[] = [];
    let live = 0;
    for (const [key, reg] of regs) {
      if (reg.v === undefined) continue;
      live += 1;
      if (!present.has(key)) gone.push(key);
    }
    if (gone.length === 0) return;
    if (ns === 'visit' || ns === 'seen') {
      // Only ever trimmed, never deleted by the user.
      for (const key of gone) regs.delete(key);
      return;
    }
    if (ns === 'member') {
      const folders = new Set(values.savedFolders.map((f) => f.id));
      for (const key of gone) {
        if (folders.has(key.slice(0, key.indexOf(MEMBER_SEP)))) regs.set(key, { t: stampOnce() });
        else regs.delete(key);
      }
      touched.add(ns);
      return;
    }
    const t = stampOnce();
    if (
      gone.length === live &&
      ((ns === 'search' && live > 1) || (ns === 'read' && live > 20) || (ns === 'weight' && live > MAX_TOMBSTONES))
    ) {
      regs.clear();
      this.replica.clearedAt[ns] = t;
    } else {
      for (const key of gone) regs.set(key, { t });
    }
    touched.add(ns);
  }

  private linkSettings(at: number): void {
    if (!at) return;
    const regs = this.replica.regs.set;
    for (const group of LINKED_SETTINGS) {
      if (!group.some((k) => regs.get(k)?.t === at)) continue;
      for (const k of group) {
        const reg = regs.get(k);
        if (reg && reg.t !== at) regs.set(k, { ...reg, t: at });
      }
    }
  }

  /**
   * Takes in a document from another device. Returns only the fields that really changed, so an
   * unchanged list keeps its identity and the screen does not redraw.
   */
  mergeRemote(remote: PersistedPrefsPayload | Record<string, unknown>, now = Date.now()): PrefsPatch {
    const merged = mergeReplicas(this.replica, decodePrefs(remote), now);
    const before = this.replica;
    this.replica = merged;
    this.tick();
    const differs = (ns: SyncNamespace): boolean => {
      const a = before.regs[ns];
      const b = merged.regs[ns];
      const live = (m: Map<string, SyncReg>) => {
        let n = 0;
        for (const reg of m.values()) if (reg.v !== undefined) n += 1;
        return n;
      };
      if (live(a) !== live(b)) return true;
      for (const [key, reg] of b) {
        const prev = a.get(key);
        if (reg === prev) continue;
        if ((reg.v === undefined) !== (prev?.v === undefined)) return true;
        if (reg.v !== undefined && reg.v !== prev!.v && canonicalJson(reg.v) !== canonicalJson(prev!.v)) return true;
        // The time decides the position in these lists (and is shown on a folder).
        if (TIME_SORTED.has(ns) && (reg.t !== prev?.t || reg.o !== prev?.o)) return true;
      }
      return false;
    };
    const orderDiffers = (ns: string): boolean =>
      canonicalJson(before.regs.order.get(ns)?.v) !== canonicalJson(merged.regs.order.get(ns)?.v);
    const patch: PrefsPatch = {};
    const rec = <T>(ns: SyncNamespace): Record<string, T> => {
      const out: Record<string, T> = {};
      for (const [key, reg] of merged.regs[ns]) if (reg.v !== undefined) out[key] = reg.v as T;
      return out;
    };
    const newestFirst = (ns: SyncNamespace) => liveNewestFirst(merged, ns).map((x) => x.reg.v as string);

    if (differs('set')) patch.settings = rec('set');
    for (const [name, ns] of Object.entries(LIST_SETTINGS)) {
      if (differs(ns)) (patch.settings ??= {})[name] = newestFirst(ns).reverse();
    }
    const adopted = this.adoptDeviceSettings();
    if (adopted) patch.settings = { ...(patch.settings || {}), ...adopted };
    if (differs('weight')) patch.weightsBySub = rec('weight');
    if (differs('wset')) patch.weightSets = buildWeightSets(merged);
    if (differs('feed') || orderDiffers('feed')) patch.customFeeds = buildFeeds(merged, resolvedOrder(merged, 'feed'));
    if (differs('group') || orderDiffers('group')) patch.feedGroups = buildGroups(merged, resolvedOrder(merged, 'group'));
    if (differs('folder') || differs('member') || orderDiffers('folder')) {
      patch.savedFolders = buildFolders(merged, resolvedOrder(merged, 'folder'));
    }
    if (differs('preset') || orderDiffers('preset')) {
      patch.filterPresets = buildPresets(merged, resolvedOrder(merged, 'preset'));
    }
    if (differs('follow')) patch.followedUsers = newestFirst('follow');
    if (differs('mute')) patch.mutedUsers = newestFirst('mute').reverse();
    if (differs('tag')) patch.userTags = rec('tag');
    if (differs('sort')) patch.sortBySubreddit = rec('sort');
    if (differs('ws')) patch.workspaceFeedIds = rec('ws');
    if (differs('read')) patch.readPostIds = newestFirst('read').reverse();
    if (differs('seen')) patch.viewedMediaUrls = newestFirst('seen').reverse();
    if (differs('saved')) patch.savedAtByPost = rec('saved');
    if (differs('search')) {
      patch.searchHistory = liveNewestFirst(merged, 'search').map((x) => x.reg.v as SearchHistoryEntry);
    }
    if (differs('visit')) patch.creatorVisits = rec('visit');
    return patch;
  }

  /** A fresh install takes over the device settings last used on the same kind of device. */
  private adoptDeviceSettings(): Record<string, unknown> | null {
    if (!this.wantsDeviceSettings) return null;
    const kind = this.deviceId.split('-')[0];
    let best: SyncReg | null = null;
    for (const [id, reg] of this.replica.regs.device) {
      if (id === this.deviceId || id.split('-')[0] !== kind || !isRecord(reg.v)) continue;
      if (reg.t === 0) continue; // untouched defaults
      if (!best || reg.t > best.t) best = reg;
    }
    if (!best) return null;
    this.wantsDeviceSettings = false;
    const adopted = pickDeviceSettings(best.v as Record<string, unknown>);
    const own = this.replica.regs.device.get(this.deviceId)?.v;
    this.replica.regs.device.set(this.deviceId, { t: best.t, v: { ...(isRecord(own) ? own : {}), ...adopted } });
    return adopted;
  }

  toPayload(caps: PrefsCaps, now = Date.now()): PersistedPrefsPayload {
    return encodePrefs(this.replica, caps, now);
  }
}
