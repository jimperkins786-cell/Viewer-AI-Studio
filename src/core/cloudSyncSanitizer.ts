import type { ActivityStatsLedger } from './activityStats';
import type { PersistedPrefsPayload } from './apiClient';
import {
  CLOUD_CAPS,
  canonicalJson,
  decodePrefs,
  encodePrefs,
  mergeReplicas,
  packForCloud,
  type PrefsCaps,
} from './prefsSync';
import { decodeCloudStats, encodeCloudDevices, measureDocument } from './statsWire';
import { bucketHasMoreData, mergeActivityStats } from './activityStats';

export function isValidFirestoreId(id: string): boolean {
  return typeof id === 'string' && id.length >= 1 && id.length <= 128 && /^[A-Za-z0-9_-]+$/.test(id);
}

export interface SanitizedCloudPrefs {
  ownerId: string;
  weightsBySub: Record<string, number>;
  customFeeds: PersistedPrefsPayload['customFeeds'];
  readPostIds: string[];
  settings: Record<string, unknown>;
  searchHistory: PersistedPrefsPayload['searchHistory'];
  savedFolders: NonNullable<PersistedPrefsPayload['savedFolders']>;
  followedUsers: string[];
  mutedUsers: string[];
  userTags: NonNullable<PersistedPrefsPayload['userTags']>;
  filterPresets: NonNullable<PersistedPrefsPayload['filterPresets']>;
  sortBySubreddit: NonNullable<PersistedPrefsPayload['sortBySubreddit']>;
  viewedMediaUrls: string[];
  savedAtByPost: Record<string, number>;
  workspaceFeedIds?: PersistedPrefsPayload['workspaceFeedIds'];
  clientUpdatedAt: number;
}

/** Firestore allows 1 MiB for a document. Stay clear of it. */
const MAX_PREFS_BYTES = 850_000;

/**
 * The preferences document exactly as firestore.rules accepts it. Lists the user made are kept in full
 * (what exceeds a limit travels in the metadata string); the automatic lists keep their newest entries.
 */
export function sanitizeCloudPrefs(
  prefs: PersistedPrefsPayload,
  ownerId: string,
  now = Date.now(),
): SanitizedCloudPrefs {
  const replica = decodePrefs(prefs);
  let caps: PrefsCaps = CLOUD_CAPS;
  let packed = packForCloud(encodePrefs(replica, caps, now));
  for (let i = 0; i < 6 && measureDocument(packed).bytes > MAX_PREFS_BYTES; i += 1) {
    caps = {
      ...caps,
      seen: Math.floor(caps.seen / 2),
      read: Math.floor(caps.read / 2),
      search: Math.floor(caps.search / 2),
      saved: Math.floor(caps.saved / 2),
    };
    packed = packForCloud(encodePrefs(replica, caps, now));
  }
  const { updatedAt, ...fields } = packed;
  return {
    ownerId,
    ...fields,
    savedFolders: fields.savedFolders || [],
    followedUsers: fields.followedUsers || [],
    mutedUsers: fields.mutedUsers || [],
    userTags: fields.userTags || {},
    filterPresets: fields.filterPresets || [],
    sortBySubreddit: fields.sortBySubreddit || {},
    viewedMediaUrls: fields.viewedMediaUrls || [],
    savedAtByPost: fields.savedAtByPost || {},
    clientUpdatedAt: Number.isFinite(prefs.updatedAt) && prefs.updatedAt > 0 ? prefs.updatedAt : updatedAt,
  };
}

/** A stored preferences document as the payload the app works with. */
export function cloudDocToPrefs(data: Record<string, unknown>): PersistedPrefsPayload {
  const { clientUpdatedAt, ownerId: _o, createdAt: _c, updatedAt: _u, ...rest } = data;
  return {
    ...(rest as unknown as PersistedPrefsPayload),
    updatedAt: typeof clientUpdatedAt === 'number' ? clientUpdatedAt : 0,
  };
}

export interface CloudMergeResult<T> {
  fields: T;
  /** False when the stored document already holds everything this device knows. */
  changed: boolean;
}

function sameFields(a: object, b: object): boolean {
  const plain = (x: object) => canonicalJson({ ...x, ownerId: 0, clientUpdatedAt: 0, createdAt: 0, updatedAt: 0 });
  return plain(a) === plain(b);
}

/** True when the stored copy misses something this device has (an older app version may have dropped it). */
export function cloudLacks(
  stored: PersistedPrefsPayload,
  local: PersistedPrefsPayload,
  ownerId: string,
  now = Date.now(),
): boolean {
  return !sameFields(sanitizeCloudPrefs(stored, ownerId, now), sanitizeCloudPrefs(local, ownerId, now));
}

/** The merge step of the cloud transaction: what is stored, combined with what this device has. */
export function mergeCloudPrefs(
  stored: Record<string, unknown> | null,
  local: PersistedPrefsPayload,
  ownerId: string,
  now = Date.now(),
): CloudMergeResult<SanitizedCloudPrefs> {
  if (!stored) return { fields: sanitizeCloudPrefs(local, ownerId, now), changed: true };
  const remote = cloudDocToPrefs(stored);
  const merged = encodePrefs(
    mergeReplicas(decodePrefs(remote), decodePrefs(local), now),
    { ...CLOUD_CAPS, read: 1e6, seen: 1e6, search: 1e6, saved: 1e6 },
    now,
  );
  const fields = sanitizeCloudPrefs(merged, ownerId, now);
  return { fields, changed: !sameFields(fields, sanitizeCloudPrefs(remote, ownerId, now)) };
}

export interface SanitizedCloudStats {
  ownerId: string;
  version: 1;
  devices: Record<string, Record<string, unknown>>;
  clientUpdatedAt: number;
}

export function sanitizeCloudStats(ledger: ActivityStatsLedger, ownerId: string): SanitizedCloudStats {
  return {
    ownerId,
    version: 1,
    devices: encodeCloudDevices(ledger),
    clientUpdatedAt: Number.isFinite(ledger.updatedAt) && ledger.updatedAt > 0 ? ledger.updatedAt : 0,
  };
}

export function mergeCloudStats(
  stored: Record<string, unknown> | null,
  local: ActivityStatsLedger,
  ownerId: string,
): CloudMergeResult<SanitizedCloudStats> {
  if (!stored) return { fields: sanitizeCloudStats(local, ownerId), changed: true };
  const decodedStored = decodeCloudStats(stored);
  const fields = sanitizeCloudStats(mergeActivityStats(decodedStored, local), ownerId);
  const decodedNext = decodeCloudStats(fields as unknown as Record<string, unknown>);
  const before = (stored.devices || {}) as Record<string, { updatedAt?: number; x?: unknown } | undefined>;
  const changed =
    (decodedNext.resetAt || 0) > (decodedStored.resetAt || 0) ||
    Object.keys(before).some((id) => !(id in fields.devices)) ||
    Object.entries(fields.devices).some(([id, b]) => {
      const old = before[id];
      if (!old || typeof old.x !== 'string') return true;
      if ((old.updatedAt || 0) < Number(b.updatedAt || 0)) return true;
      return bucketHasMoreData(decodedStored.devices[id], decodedNext.devices[id]);
    });
  return { fields, changed };
}
