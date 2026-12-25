import { getMediaAccelerator } from '../core/mediaAccelerator';
import { cleanRule } from '../core/smartFolders';
import { lacksVideoFacts, saveVideoFacts } from '../core/videoFacts';
import { createSuggestions, EMPTY_SUGGEST, type SuggestState, type SuggestTrailEntry } from './suggestions';
import type { SavedSuggestMix, SuggestOptions, SuggestPresetId, TagRuleState } from '../core/similarityEngine';
import { feedPath, parseAppPath, postPath, sectionPath, subPath, userPath, type AppPlace } from '../core/appLinks';
import { create } from 'zustand';
import {
  apiClient,
  isNativeCapacitor,
  type HomeApiResponse,
  type PersistedPrefsPayload,
  type PostsApiResponse,
} from '../core/apiClient';
import { depthCutoff, firstPageSize, sourcesToDeepen } from '../core/feedDepth';
import { emptySnapshot, mergeListings, type FeedSnapshot } from '../core/feedSnapshot';
import { flairKey, type FlairOption } from '../core/flairs';
import { clearSavedFeeds, loadSavedFeed, saveFeed } from '../core/savedFeeds';
import { filterCriteriaOf, filterScopeKey, memoOnInputs, rankFeed, rankedFeedPosts } from './rankedFeed';
import { createTrackedHook } from './trackedStore';
import { countNews, readNews, type CreatorNews } from '../core/creatorNews';
import { dropKept, keepPosts, keepSettingsChanged, originalOf, startKeeping } from './kept';
import { setErrorLog } from '../core/errorLog';
import { installUndo } from './undo';
import { createSearchEngine, SEARCH_PAGE } from './searchEngine';
import {
  feedSortScope,
  resolveDefaultKeepSaved,
  resolveDefaultSort,
} from '../core/defaultSorts';
import {
  removeSavedSearchById,
  toggleSavedSearchList,
  type SavedSearchEntry,
  type SavedSearchInput,
} from '../core/savedSearches';
import {
  CLOUD_PAIRING_REQUIRED_CODE,
  getActiveCloudSyncUser,
  signInCloudSync,
  signInCloudSyncWithPairingToken,
  signOutCloudSync,
  subscribeCloudAuth,
  subscribeCloudPrefs,
  subscribeCloudStats,
  syncCloudPrefs,
  syncCloudStats,
  type CloudSyncUser,
} from '../core/cloudSync';
import { cloudLacks } from '../core/cloudSyncSanitizer';
import {
  LOCAL_CAPS,
  MAX_VISITS,
  PrefsTracker,
  decodePrefs,
  mergePrefsPayloads,
  samePrefs,
  stripReservedSettings,
  type PrefsValues,
} from '../core/prefsSync';
import {
  IDLE_STATUS,
  SyncChannel,
  combineStatus,
  describeSyncError,
  type SyncStatus,
} from '../core/syncChannel';
import { noteUserInput } from '../core/activityClock';
import {
  consumeHashPairingToken,
  isUnauthorizedDomainError,
} from '../core/cloudSyncPairing';
import {
  INITIAL_VISIBLE_COUNT,
  PAGE_INCREMENT,
  buildSeededSubOrder,
  clampWeight,
  computeSubredditBalances,
  mergeFrozenPrefix,
  normalizeSubKey,
  rankEqualizedPosts,
} from '../core/ranking';
import {
  computeVoteTransition,
  reconcileLibraryList,
  reconcileMultireddits,
  reconcilePostEntity,
  reconcileSubscriptions,
} from '../core/syncReconciler';
import {
  addEntryToHistory,
  loadLocalSearchHistory,
  mergeSearchHistories,
  normalizeHistoryList,
  saveLocalSearchHistory,
  type SearchHistoryEntry,
} from '../core/searchHistory';
import {
  clampUiScale,
  computeRootFontSizePx,
  triggerHaptic,
} from '../core/uiScale';
import {
  popNavEntry,
  pushNavEntry,
  type NavEntry,
} from '../core/navHistory';
import {
  buildFilterSupplementQuery,
  hasActivePostFilter,
  mapFeedSortToSearchSort,
  matchesPostFilter,
} from '../core/postFilter';
import {
  applyHygieneFilters,
  applyReverseAndAnchorOrder,
  computeVisibleCountForAnchor,
  findWindowAnchorIndexInReversed,
  getPostMediaFingerprint,
  hashPinCode,
  isWiderTimeWindow,
  type WindowAnchor,
} from '../core/qolLogic';
import {
  createEmptyDeviceBucket,
  createEmptyStatsLedger,
  getPostPlays,
  ledgerHasNews,
  mergeActivityStats,
  recordActiveTimeInBucket,
  recordPostViewInBucket,
  recordScrollInBucket,
  recordVideoWatchInBucket,
  type ActivityStatsLedger,
  type DeviceStatsBucket,
} from '../core/activityStats';
import {
  DEFAULT_SETTINGS,
  EXPERIENCE_PRESETS,
  RANDOM_DISCOVERY_SUBS,
  STARTER_FEEDS,
  type AccountInfo,
  type AppSection,
  type FeedConfig,
  type FilterPreset,
  type LibraryTab,
  type MediaFilter,
  type NsfwFilter,
  type OutboxMutation,
  type RandomSubMode,
  type RankedPost,
  type RankingAlgorithm,
  type RedditPost,
  type SavedFolder,
  type SmartFolderRule,
  type SortMode,
  type SubredditAbout,
  type SubredditBalance,
  type SubredditSortPref,
  type TimeWindow,
  type UserSearchResult,
  type UserTagEntry,
  type VideoDurationFilter,
  type ViewerSettings,
  type WorkspaceId,
} from '../core/types';

// In-memory client feed cache for 0ms feed/sort switching (2.5 min TTL)
const ALGO_SEEDS_STORAGE_KEY = 'viewer.algoSeeds.v1';

function loadAlgoSeeds(): Record<string, number> {
  if (typeof window === 'undefined') return {};
  try {
    const raw = window.localStorage.getItem(ALGO_SEEDS_STORAGE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch {
    return {};
  }
}

function saveAlgoSeeds(seeds: Record<string, number>): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(ALGO_SEEDS_STORAGE_KEY, JSON.stringify(seeds));
  } catch {
    // ignore
  }
}

function makeSeedKey(feedId: string, activeSub: string | null, algo: RankingAlgorithm): string {
  return `${activeSub ? `r/${activeSub}` : feedId}:${algo}`;
}

function generateFreshSeed(): number {
  return ((Date.now() ^ Math.floor(Math.random() * 0xffffffff)) >>> 0) || 1;
}
const feedMemoryCache = new Map<string, FeedSnapshot>();
const subAboutCache = new Map<string, SubredditAbout>();
let feedRequestSeq = 0;

function pushBrowserHistoryEntry() {
  if (typeof window === 'undefined') return;
  try {
    window.history.pushState({ viewerSpaNav: true, t: Date.now() }, '');
  } catch {
    // Ignore history API restrictions in sandboxed contexts
  }
}

function getMainScrollTop(): number {
  if (typeof document === 'undefined') return 0;
  return document.getElementById('viewer-main-scroll')?.scrollTop || 0;
}

function restoreMainScrollTop(top?: number) {
  if (typeof document === 'undefined' || typeof top !== 'number') return;
  window.requestAnimationFrame(() => {
    const el = document.getElementById('viewer-main-scroll');
    if (el) el.scrollTop = top;
  });
}

function captureCurrentNavEntry(
  st: ViewerStoreState,
  restoreCommentsPost?: RedditPost | null,
): NavEntry {
  const scrollTop = getMainScrollTop();
  if (st.section === 'user' && st.activeUserPage) {
    return {
      kind: 'user',
      username: st.activeUserPage,
      scrollTop,
      label: `u/${st.activeUserPage}`,
      restoreCommentsPost: restoreCommentsPost ?? null,
    };
  }
  if (st.section === 'search' && st.searchView.query) {
    return {
      kind: 'search',
      query: st.searchView.query,
      scope: st.searchView.scope,
      targetSub: st.searchView.targetSub,
      tab: st.searchView.activeTab,
      scrollTop,
      label: `Search "${st.searchView.query}"`,
      restoreCommentsPost: restoreCommentsPost ?? null,
    };
  }
  if (st.section === 'feed') {
    const label = st.activeSubreddit
      ? `r/${st.activeSubreddit}`
      : st.activeFeedId === 'reddit-home'
        ? 'Home'
        : st.activeFeedId === 'global-popular'
          ? 'r/popular'
          : st.activeFeedId === 'global-all'
            ? 'r/all'
            : st.feeds.find((f) => f.id === st.activeFeedId)?.name || 'Feed';
    return {
      kind: 'feed',
      feedId: st.activeFeedId,
      subreddit: st.activeSubreddit,
      scrollTop,
      position: captureFeedPosition(st),
      label,
      restoreCommentsPost: restoreCommentsPost ?? null,
    };
  }
  const sectionLabels: Record<Exclude<AppSection, 'feed' | 'search' | 'user'>, string> = {
    library: 'Library',
    inbox: 'Inbox',
    creators: 'Creators',
    foryou: 'For You',
    stats: 'Stats',
    account: 'Account',
    settings: 'Settings',
  };
  const fallbackSection: Exclude<AppSection, 'feed' | 'search' | 'user'> =
    st.section === 'library' ||
    st.section === 'inbox' ||
    st.section === 'creators' ||
    st.section === 'foryou' ||
    st.section === 'stats' ||
    st.section === 'account' ||
    st.section === 'settings'
      ? st.section
      : 'settings';
  return {
    kind: 'section',
    section: fallbackSection,
    scrollTop,
    label: st.section === 'foryou' && st.suggest.seed ? 'More like this' : sectionLabels[fallbackSection],
    ...(st.section === 'foryou' ? { suggest: st.suggest } : {}),
    restoreCommentsPost: restoreCommentsPost ?? null,
  };
}

const PREFS_STORAGE_KEY = 'viewer_prefs_v2';
const ACCOUNT_SNAPSHOT_STORAGE_KEY = 'viewer_account_snapshot_v1';
const STATS_STORAGE_KEY = 'viewer_stats_v1';
const STATS_BACKUP_STORAGE_KEY = 'viewer_stats_backup_v1';
const DEVICE_ID_STORAGE_KEY = 'viewer_device_id_v1';
const STATS_IDB_NAME = 'viewer_durable_stats_db';
const STATS_IDB_STORE = 'ledgers';
let fastForwardAbortFlag = false;

function loadLocalAccountSnapshot(): AccountInfo | null {
  if (typeof window === 'undefined') return null;
  try {
    const raw = window.localStorage.getItem(ACCOUNT_SNAPSHOT_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as AccountInfo;
    if (!parsed || typeof parsed !== 'object' || !parsed.connected) return null;
    return parsed;
  } catch {
    return null;
  }
}

function saveLocalAccountSnapshot(info: AccountInfo | null): void {
  if (typeof window === 'undefined') return;
  try {
    if (!info || !info.connected) {
      window.localStorage.removeItem(ACCOUNT_SNAPSHOT_STORAGE_KEY);
    } else {
      window.localStorage.setItem(ACCOUNT_SNAPSHOT_STORAGE_KEY, JSON.stringify(info));
    }
  } catch {
    // ignore storage errors
  }
}

function isValidLedgerShape(val: unknown): val is ActivityStatsLedger {
  return Boolean(
    val &&
      typeof val === 'object' &&
      'devices' in (val as Record<string, unknown>) &&
      typeof (val as ActivityStatsLedger).devices === 'object',
  );
}

function writeStatsToIndexedDb(ledger: ActivityStatsLedger): void {
  if (typeof window === 'undefined' || !('indexedDB' in window)) return;
  try {
    const req = window.indexedDB.open(STATS_IDB_NAME, 1);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STATS_IDB_STORE)) {
        db.createObjectStore(STATS_IDB_STORE);
      }
    };
    req.onsuccess = () => {
      try {
        const db = req.result;
        const tx = db.transaction(STATS_IDB_STORE, 'readwrite');
        tx.objectStore(STATS_IDB_STORE).put(ledger, 'primary');
        tx.oncomplete = () => db.close();
      } catch {
        // ignore IDB write errors
      }
    };
  } catch {
    // ignore IDB unavailable (private browsing)
  }
}

function readStatsFromIndexedDb(): Promise<ActivityStatsLedger | null> {
  if (typeof window === 'undefined' || !('indexedDB' in window)) return Promise.resolve(null);
  return new Promise((resolve) => {
    try {
      const req = window.indexedDB.open(STATS_IDB_NAME, 1);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(STATS_IDB_STORE)) {
          db.createObjectStore(STATS_IDB_STORE);
        }
      };
      req.onerror = () => resolve(null);
      req.onsuccess = () => {
        try {
          const db = req.result;
          const tx = db.transaction(STATS_IDB_STORE, 'readonly');
          const getReq = tx.objectStore(STATS_IDB_STORE).get('primary');
          getReq.onsuccess = () => {
            const val = getReq.result;
            db.close();
            resolve(isValidLedgerShape(val) ? val : null);
          };
          getReq.onerror = () => {
            db.close();
            resolve(null);
          };
        } catch {
          resolve(null);
        }
      };
    } catch {
      resolve(null);
    }
  });
}

function getOrCreateDeviceId(): string {
  if (typeof window === 'undefined') return 'device-ssr';
  try {
    const existing = window.localStorage.getItem(DEVICE_ID_STORAGE_KEY);
    if (existing) return existing;
    const isMobile = /Mobi|Android|iPhone|iPad/i.test(navigator.userAgent || '');
    const id = `${isMobile ? 'mobile' : 'desktop'}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`;
    window.localStorage.setItem(DEVICE_ID_STORAGE_KEY, id);
    return id;
  } catch {
    return 'device-local';
  }
}

export const CURRENT_DEVICE_ID = getOrCreateDeviceId();

function loadLocalStats(): ActivityStatsLedger {
  if (typeof window === 'undefined') return createEmptyStatsLedger();
  let primary: ActivityStatsLedger | null = null;
  let backup: ActivityStatsLedger | null = null;
  try {
    const raw = window.localStorage.getItem(STATS_STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (isValidLedgerShape(parsed)) primary = parsed;
    }
  } catch {
    // ignore malformed primary
  }
  try {
    const rawBak = window.localStorage.getItem(STATS_BACKUP_STORAGE_KEY);
    if (rawBak) {
      const parsedBak = JSON.parse(rawBak);
      if (isValidLedgerShape(parsedBak)) backup = parsedBak;
    }
  } catch {
    // ignore malformed backup
  }
  if (primary && backup) return mergeActivityStats(primary, backup);
  return primary || backup || createEmptyStatsLedger();
}

/**
 * The ledger as of the last recorded event. It changes every few seconds while browsing, so the store
 * state (which redraws the screen) and the disk copy follow it in intervals instead of every time.
 */
let liveLedger: ActivityStatsLedger = loadLocalStats();
let publishedLedger: ActivityStatsLedger = liveLedger;
let statsWriteTimer: number | null = null;
let lastStatsBackupAt = 0;
let lastStatsMirrorAt = 0;
let otherTabWroteStats = false;
const STATS_WRITE_INTERVAL_MS = 10_000;
const STATS_MIRROR_INTERVAL_MS = 60_000;
const STATS_BACKUP_INTERVAL_MS = 30 * 60_000;

function currentLedger(): ActivityStatsLedger {
  const shown = useViewerStore.getState().activityStats;
  if (shown !== publishedLedger) {
    liveLedger = mergeActivityStats(liveLedger, shown);
    publishedLedger = shown;
  }
  return liveLedger;
}

/** Only the stats page shows the ledger, and every change of the store redraws the whole app. */
function publishLedger(): void {
  if (publishedLedger === liveLedger) return;
  if (typeof window !== 'undefined' && useViewerStore.getState().section !== 'stats') return;
  publishedLedger = liveLedger;
  useViewerStore.setState({ activityStats: liveLedger });
}

/** Writes the ledger to this device. `final` = the app is being hidden, so every copy is brought up to date. */
function writeStatsEverywhereLocal(final = false): void {
  if (typeof window === 'undefined') return;
  if (statsWriteTimer !== null) {
    window.clearTimeout(statsWriteTimer);
    statsWriteTimer = null;
  }
  if (otherTabWroteStats) {
    otherTabWroteStats = false;
    liveLedger = mergeActivityStats(currentLedger(), loadLocalStats());
  }
  const now = Date.now();
  const raw = JSON.stringify(liveLedger);
  try {
    window.localStorage.setItem(STATS_STORAGE_KEY, raw);
    if (now - lastStatsBackupAt > STATS_BACKUP_INTERVAL_MS) {
      lastStatsBackupAt = now;
      window.localStorage.setItem(STATS_BACKUP_STORAGE_KEY, raw);
    }
  } catch {
    // Storage is full: the copy in IndexedDB below still has everything.
    lastStatsMirrorAt = 0;
  }
  if (final || now - lastStatsMirrorAt > STATS_MIRROR_INTERVAL_MS) {
    lastStatsMirrorAt = now;
    writeStatsToIndexedDb(liveLedger);
  }
}

function persistStatsLedger(ledger: ActivityStatsLedger, syncToServer = true): void {
  liveLedger = ledger;
  if (typeof window === 'undefined') {
    publishLedger();
    return;
  }
  publishLedger();
  if (statsWriteTimer === null) {
    statsWriteTimer = window.setTimeout(() => {
      statsWriteTimer = null;
      writeStatsEverywhereLocal();
    }, STATS_WRITE_INTERVAL_MS);
  }
  if (syncToServer) {
    serverStatsChannel.request('background');
    if (cloudReady()) cloudStatsChannel.request('background');
  }
}

/** Takes in a ledger from another device, the local server or an older copy on this device. */
function absorbLedger(
  incoming: ActivityStatsLedger | null | undefined,
  opts?: { pushToCloud?: boolean; pushToServer?: boolean },
): boolean {
  if (!isValidLedgerShape(incoming)) return false;
  const local = currentLedger();
  if (!ledgerHasNews(local, incoming)) return false;
  persistStatsLedger(mergeActivityStats(local, incoming), false);
  if (opts?.pushToServer) serverStatsChannel.request('background');
  if (opts?.pushToCloud && cloudReady()) cloudStatsChannel.request('background');
  return true;
}

function captureVisiblePostAnchor(opts?: { preferUnread?: boolean; readPostIds?: Set<string> }): {
  postId: string | null;
  topOffset: number;
} {
  if (typeof document === 'undefined') return { postId: null, topOffset: 0 };
  const scrollEl = document.getElementById('viewer-main-scroll');
  if (!scrollEl) return { postId: null, topOffset: 0 };
  const cRect = scrollEl.getBoundingClientRect();
  const cTop = cRect.top;
  const cBottom = cRect.bottom;
  const articles = Array.from(scrollEl.querySelectorAll<HTMLElement>('[data-post-id]'));

  let bestAny: { postId: string | null; topOffset: number; overlap: number } = {
    postId: null,
    topOffset: 0,
    overlap: -1,
  };
  let bestUnread: { postId: string | null; topOffset: number; overlap: number } = {
    postId: null,
    topOffset: 0,
    overlap: -1,
  };

  for (const art of articles) {
    const pid = art.getAttribute('data-post-id');
    if (!pid) continue;
    const rect = art.getBoundingClientRect();
    const visibleTop = Math.max(rect.top, cTop);
    const visibleBottom = Math.min(rect.bottom, cBottom);
    const overlap = Math.max(0, visibleBottom - visibleTop);
    if (overlap <= 0) continue;

    if (overlap > bestAny.overlap) {
      bestAny = { postId: pid, topOffset: rect.top - cTop, overlap };
    }
    if (opts?.preferUnread && !opts.readPostIds?.has(pid) && overlap > bestUnread.overlap) {
      bestUnread = { postId: pid, topOffset: rect.top - cTop, overlap };
    }
  }

  if (opts?.preferUnread && bestUnread.postId) {
    return { postId: bestUnread.postId, topOffset: bestUnread.topOffset };
  }
  return { postId: bestAny.postId, topOffset: bestAny.topOffset };
}

function updateCurrentDeviceBucket(
  ledger: ActivityStatsLedger,
  updater: (bucket: DeviceStatsBucket) => DeviceStatsBucket,
): ActivityStatsLedger {
  const existing = ledger.devices[CURRENT_DEVICE_ID] || createEmptyDeviceBucket(CURRENT_DEVICE_ID);
  const nextBucket = updater(existing);
  return {
    version: 1,
    devices: {
      ...ledger.devices,
      [CURRENT_DEVICE_ID]: nextBucket,
    },
    updatedAt: Date.now(),
  };
}

export interface ToastNotice {
  id: string;
  message: string;
  tone: 'info' | 'success' | 'error';
  undoAction?: () => void;
  undoLabel?: string;
}

export interface ReelContext {
  posts: RedditPost[];
  initialIndex: number;
  initialSlideIndex?: number;
  initialViewMode?: 'slide' | 'comic' | 'grid' | 'spread';
  title?: string;
  /** Opened from the main feed, so it can go on with the feed's next posts. */
  fromFeed?: boolean;
  openedAt: number;
  /** Set when the user queued "More like this" right inside Reels. */
  similarSeedTitle?: string;
  similarPreset?: SuggestPresetId;
  similarReasons?: Record<string, string>;
  similarLoading?: boolean;
}

export interface CommandSearchPreset {
  mode?: 'reddit' | 'subreddit' | 'feed' | 'communities';
  subreddit?: string;
  initialQuery?: string;
  autoRun?: boolean;
}

interface StoredLocalPrefs {
  weightsBySub: Record<string, number>;
  customFeeds: FeedConfig[];
  activeFeedId: string;
  readPostIds: string[];
  settings: Partial<ViewerSettings>;
  searchHistory?: Array<SearchHistoryEntry | string>;
  historicalMedians: Record<string, number>;
  savedFolders?: SavedFolder[];
  followedUsers?: string[];
  mutedUsers?: string[];
  userTags?: Record<string, UserTagEntry>;
  filterPresets?: FilterPreset[];
  sortBySubreddit?: Record<string, SubredditSortPref>;
  viewedMediaUrls?: string[];
  savedAtByPost?: Record<string, number>;
  workspaceFeedIds?: Record<WorkspaceId, string>;
  creatorVisits?: Record<string, number>;
  syncMeta?: string;
}

function loadLocalPrefs(): Partial<StoredLocalPrefs> {
  if (typeof window === 'undefined') return {};
  try {
    const raw = window.localStorage.getItem(PREFS_STORAGE_KEY);
    if (!raw) return {};
    return JSON.parse(raw) as Partial<StoredLocalPrefs>;
  } catch {
    return {};
  }
}

let prefsWriteTimer: number | null = null;
let savedSearchHistory: SearchHistoryEntry[] | null = null;
let cloudPrefsUnsub: (() => void) | null = null;
let cloudStatsUnsub: (() => void) | null = null;
let cloudAuthUnsub: (() => void) | null = null;
let cloudResubscribeTimer: number | null = null;
let cloudResubscribeWaitMs = 15_000;
let lastPullAt = 0;
let syncLifecycleInstalled = false;

function prefsValuesOf(state: ViewerStoreState): PrefsValues {
  return {
    settings: state.settings as unknown as Record<string, unknown>,
    weightsBySub: state.weightsBySub,
    feeds: state.feeds,
    readPostIds: state.readPostIds,
    searchHistory: state.searchHistory,
    savedFolders: state.savedFolders,
    followedUsers: state.followedUsers,
    mutedUsers: state.mutedUsers,
    userTags: state.userTags,
    filterPresets: state.filterPresets,
    sortBySubreddit: state.sortBySubreddit,
    viewedMediaUrls: state.viewedMediaUrls,
    savedAtByPost: state.savedAtByPost,
    workspaceFeedIds: state.workspaceFeedIds,
    creatorVisits: state.creatorVisits,
  };
}

function buildPrefsPayloadFromState(state: ViewerStoreState): PersistedPrefsPayload {
  prefsTracker.capture(prefsValuesOf(state));
  return prefsTracker.toPayload(LOCAL_CAPS);
}

/** Combines another copy with this device's state, newest change per item. See core/prefsSync.ts. */
function mergeRemotePrefsIntoState(
  state: ViewerStoreState,
  remotePrefs: PersistedPrefsPayload,
): Partial<ViewerStoreState> {
  prefsTracker.capture(prefsValuesOf(state));
  const patch = prefsTracker.mergeRemote(remotePrefs);
  const next: Partial<ViewerStoreState> = {};
  if (patch.settings) {
    const settings = { ...state.settings, ...patch.settings } as ViewerSettings;
    next.settings = settings;
    applyThemeToDocument(settings);
    // A PIN set on another device locks this one at its next start, never in the middle of a session.
    if (state.pinLocked && !(settings.enablePinLock && settings.pinHash)) next.pinLocked = false;
  }
  if (patch.customFeeds) {
    next.feeds = [...state.feeds.filter((f) => f.kind !== 'custom'), ...patch.customFeeds];
  }
  if (patch.savedFolders) {
    next.savedFolders = patch.savedFolders;
    if (state.activeFolderId && !patch.savedFolders.some((f) => f.id === state.activeFolderId)) {
      next.activeFolderId = null;
    }
  }
  if (patch.weightsBySub) next.weightsBySub = patch.weightsBySub;
  if (patch.readPostIds) next.readPostIds = new Set(patch.readPostIds);
  if (patch.searchHistory) next.searchHistory = patch.searchHistory;
  if (patch.followedUsers) next.followedUsers = patch.followedUsers;
  if (patch.mutedUsers) next.mutedUsers = patch.mutedUsers;
  if (patch.userTags) next.userTags = patch.userTags;
  if (patch.filterPresets) next.filterPresets = patch.filterPresets;
  if (patch.sortBySubreddit) next.sortBySubreddit = patch.sortBySubreddit;
  if (patch.viewedMediaUrls) next.viewedMediaUrls = new Set(patch.viewedMediaUrls);
  if (patch.savedAtByPost) next.savedAtByPost = patch.savedAtByPost;
  if (patch.creatorVisits) next.creatorVisits = patch.creatorVisits;
  if (patch.workspaceFeedIds) {
    next.workspaceFeedIds = { ...state.workspaceFeedIds, ...patch.workspaceFeedIds };
  }
  return next;
}

/** Merges a remote copy into the store. Leaves the state alone when it brings nothing new. */
function absorbPrefs(remotePrefs: PersistedPrefsPayload): void {
  const patch = mergeRemotePrefsIntoState(useViewerStore.getState(), remotePrefs);
  if (Object.keys(patch).length > 0) useViewerStore.setState(patch);
  scheduleLocalPrefsWrite();
}

function writeLocalPrefs(state: ViewerStoreState): void {
  if (prefsWriteTimer !== null) {
    window.clearTimeout(prefsWriteTimer);
    prefsWriteTimer = null;
  }
  // Persist full high-capacity search history in its own dedicated quota-resilient key
  if (savedSearchHistory !== state.searchHistory) {
    saveLocalSearchHistory(state.searchHistory);
    savedSearchHistory = state.searchHistory;
  }
  const { searchHistory: _search, updatedAt: _at, ...prefs } = buildPrefsPayloadFromState(state);
  const payload: StoredLocalPrefs = {
    ...prefs,
    activeFeedId: state.activeFeedId,
    settings: state.settings,
    historicalMedians: state.historicalMedians,
  };
  try {
    window.localStorage.setItem(PREFS_STORAGE_KEY, JSON.stringify(payload));
  } catch {
    // Ignore storage quota errors
  }
}

function scheduleLocalPrefsWrite(): void {
  if (typeof window === 'undefined' || prefsWriteTimer !== null) return;
  prefsWriteTimer = window.setTimeout(() => {
    prefsWriteTimer = null;
    writeLocalPrefs(useViewerStore.getState());
  }, 1000);
}

function persistLightweightPrefs(state: ViewerStoreState, syncToServer = true): void {
  if (typeof window === 'undefined') return;
  const { changed, urgent } = prefsTracker.capture(prefsValuesOf(state));
  if (urgent) writeLocalPrefs(state);
  else scheduleLocalPrefsWrite();
  if (!syncToServer || !changed) return;
  const kind = urgent ? 'urgent' : 'background';
  serverPrefsChannel.request(kind);
  if (cloudReady()) cloudPrefsChannel.request(kind);
}

// ---------------------------------------------------------------------------------------------
// Delivery to the local server and the cloud
// ---------------------------------------------------------------------------------------------

function verifiedCloudUser(): CloudSyncUser | null {
  const user = useViewerStore.getState().cloudUser || getActiveCloudSyncUser();
  return user?.emailVerified ? user : null;
}

const cloudReady = () => verifiedCloudUser() !== null;
const isOnline = () => typeof navigator === 'undefined' || navigator.onLine !== false;

function publishSyncStatus(): void {
  const cloud = combineStatus([cloudPrefsChannel.current, cloudStatsChannel.current]);
  const local = combineStatus([serverPrefsChannel.current, serverStatsChannel.current]);
  const prev = useViewerStore.getState();
  // Away from the account page only trouble, and its end, is worth a redraw.
  const trouble = (s: SyncStatus) => s.phase === 'failed' || s.phase === 'offline';
  if (
    prev.section !== 'account' &&
    trouble(cloud) === trouble(prev.syncStatus.cloud) &&
    trouble(local) === trouble(prev.syncStatus.local)
  ) {
    return;
  }
  const same = (a: SyncStatus, b: SyncStatus) =>
    a.phase === b.phase && a.lastSyncedAt === b.lastSyncedAt && a.reason === b.reason;
  if (same(prev.syncStatus.cloud, cloud) && same(prev.syncStatus.local, local)) return;
  useViewerStore.setState({
    syncStatus: { cloud, local },
    cloudLastSyncedAt: cloud.lastSyncedAt ?? prev.cloudLastSyncedAt,
    cloudSyncError: cloud.phase === 'failed' || cloud.phase === 'offline' ? cloud.reason : null,
  });
}

const serverPrefsChannel = new SyncChannel({
  urgentMs: 650,
  backgroundMs: 5_000,
  onStatus: publishSyncStatus,
  run: async () => {
    const res = await apiClient.saveServerPrefs(buildPrefsPayloadFromState(useViewerStore.getState()));
    if (res.prefs) absorbPrefs(res.prefs);
  },
});

const serverStatsChannel = new SyncChannel({
  urgentMs: 1_000,
  backgroundMs: 10_000,
  onStatus: publishSyncStatus,
  run: async () => {
    const res = await apiClient.saveServerStats(currentLedger(), false);
    absorbLedger(res?.ledger, { pushToCloud: true });
  },
});

// Firestore's free tier allows 20,000 writes a day, so what piles up while browsing goes in batches.
const cloudPrefsChannel = new SyncChannel({
  urgentMs: 2_500,
  backgroundMs: 45_000,
  isOnline,
  onStatus: publishSyncStatus,
  run: async () => {
    const user = verifiedCloudUser();
    if (!user) return;
    const remote = await syncCloudPrefs(user, () => buildPrefsPayloadFromState(useViewerStore.getState()));
    if (remote) absorbPrefs(remote);
  },
});

const cloudStatsChannel = new SyncChannel({
  urgentMs: 3_000,
  backgroundMs: 20_000,
  isOnline,
  onStatus: publishSyncStatus,
  run: async () => {
    const user = verifiedCloudUser();
    if (!user) return;
    absorbLedger(await syncCloudStats(user, currentLedger), { pushToServer: !isNativeCapacitor() });
  },
});

function unsubscribeCloud(): void {
  cloudPrefsUnsub?.();
  cloudStatsUnsub?.();
  cloudPrefsUnsub = null;
  cloudStatsUnsub = null;
  if (cloudResubscribeTimer !== null) window.clearTimeout(cloudResubscribeTimer);
  cloudResubscribeTimer = null;
}

/** Live updates from the other devices, for preferences and stats alike. */
function subscribeCloud(user: CloudSyncUser): void {
  unsubscribeCloud();
  const lost = (err: unknown) => {
    unsubscribeCloud();
    const problem = describeSyncError(err);
    const wait = problem.kind === 'quota' ? 1_800_000 : cloudResubscribeWaitMs;
    cloudResubscribeWaitMs = Math.min(cloudResubscribeWaitMs * 2, 600_000);
    cloudResubscribeTimer = window.setTimeout(() => {
      const current = verifiedCloudUser();
      if (current) subscribeCloud(current);
    }, wait);
  };
  cloudPrefsUnsub = subscribeCloudPrefs(
    user,
    (remotePrefs) => {
      cloudResubscribeWaitMs = 15_000;
      absorbPrefs(remotePrefs);
      if (cloudLacks(remotePrefs, buildPrefsPayloadFromState(useViewerStore.getState()), user.uid)) {
        cloudPrefsChannel.request('background');
      }
    },
    lost,
  );
  cloudStatsUnsub = subscribeCloudStats(
    user,
    (remote) => {
      absorbLedger(remote, { pushToServer: !isNativeCapacitor() });
      if (ledgerHasNews(remote, currentLedger())) {
        cloudStatsChannel.request('background');
      }
    },
    lost,
  );
}

let lastServerPrefs = '';

/** Asks the local server for what other windows and browsers saved. */
async function pullFromServer(): Promise<void> {
  const [prefs, stats] = await Promise.allSettled([apiClient.loadServerPrefs(), apiClient.loadServerStats()]);
  if (prefs.status === 'fulfilled') {
    const stored = prefs.value;
    const raw = JSON.stringify(stored);
    if (stored && raw !== lastServerPrefs) absorbPrefs(stored);
    if (!stored || raw !== lastServerPrefs) {
      const mine = buildPrefsPayloadFromState(useViewerStore.getState());
      if (!stored || !samePrefs(stored, mergePrefsPayloads(stored, mine))) serverPrefsChannel.request('background');
    }
    lastServerPrefs = raw;
  }
  if (stats.status === 'fulfilled') {
    const serverLedger = isValidLedgerShape(stats.value) ? stats.value : null;
    if (serverLedger) absorbLedger(serverLedger, { pushToCloud: true });
    if (!serverLedger || ledgerHasNews(serverLedger, currentLedger())) {
      serverStatsChannel.request('background');
    }
  }
}

/** The app is being hidden or closed: save here first, then hand over whatever is still waiting. */
function flushEverything(): void {
  writeLocalPrefs(useViewerStore.getState());
  if (statsWriteTimer !== null) writeStatsEverywhereLocal(true);
  for (const ch of [serverPrefsChannel, serverStatsChannel, cloudPrefsChannel, cloudStatsChannel]) void ch.flush();
}

/** The app is in front again or back online, or (`idle`) has simply been open for a while. */
function resumeSync(idle = false): void {
  const now = Date.now();
  if (now - lastPullAt < 20_000) return;
  lastPullAt = now;
  // On Android the "server" is this device's own storage: nobody else writes there.
  if (!isNativeCapacitor()) void pullFromServer().catch(() => {});
  const user = verifiedCloudUser();
  if (!user) return;
  if (idle) return;
  if (!cloudPrefsUnsub || !cloudStatsUnsub) subscribeCloud(user);
  for (const ch of [cloudPrefsChannel, cloudStatsChannel]) {
    // The live listener brings news by itself; this covers a phone that was asleep for long.
    if (now - (ch.current.lastSyncedAt || 0) > 10 * 60_000) ch.request('background');
    void ch.flush();
  }
}

function installSyncLifecycle(): void {
  if (syncLifecycleInstalled || typeof window === 'undefined' || typeof document === 'undefined') return;
  syncLifecycleInstalled = true;
  useViewerStore.subscribe((st, prev) => {
    if (st.section === prev.section) return;
    if (st.section === 'stats') publishLedger();
    if (st.section === 'account') publishSyncStatus();
  });
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden') {
      flushEverything();
    } else {
      takeStatsOfOtherTabs();
      resumeSync();
    }
  });
  window.addEventListener('pagehide', flushEverything);
  window.addEventListener('focus', () => resumeSync());
  window.addEventListener('online', () => {
    lastPullAt = 0;
    resumeSync();
  });
  // Another window of the same browser saved something.
  window.addEventListener('storage', (e) => {
    if (e.key === STATS_STORAGE_KEY) {
      otherTabWroteStats = true;
      takeStatsOfOtherTabs();
    }
    if (e.key === PREFS_STORAGE_KEY && e.newValue) {
      try {
        absorbPrefs(JSON.parse(e.newValue) as PersistedPrefsPayload);
      } catch {
        // ignore a half-written copy
      }
    }
  });
  for (const type of ['pointerdown', 'pointermove', 'keydown', 'wheel', 'touchmove']) {
    window.addEventListener(type, () => noteUserInput(), { passive: true, capture: true });
  }
  window.setInterval(() => {
    if (document.visibilityState === 'visible') resumeSync(true);
  }, 60_000);
}

/** Tabs of the app hand each other posts they already have, so a post opened in a new tab is there at once. */
const tabChannel =
  typeof window !== 'undefined' && typeof BroadcastChannel !== 'undefined' && !isNativeCapacitor()
    ? new BroadcastChannel('viewer-tabs')
    : null;

function answerOtherTabs(): void {
  tabChannel?.addEventListener('message', (e: MessageEvent<{ want?: string }>) => {
    const post = e.data.want ? useViewerStore.getState().entities[`t3_${e.data.want}`] : undefined;
    if (post) tabChannel.postMessage({ post });
  });
}

function askOtherTabs(id: string): Promise<RedditPost> {
  return new Promise((resolve, reject) => {
    if (!tabChannel) {
      reject(new Error('alone'));
      return;
    }
    tabChannel.addEventListener('message', (e: MessageEvent<{ post?: RedditPost }>) => {
      if (e.data.post?.id === id) resolve(e.data.post);
    });
    tabChannel.postMessage({ want: id });
    window.setTimeout(() => reject(new Error('nobody has it')), 10_000);
  });
}

/** Shows what the address of this tab asks for, and keeps the address and title of the tab right from then on. */
async function openAppPlace(place: AppPlace): Promise<void> {
  const { getState, setState, subscribe } = useViewerStore;
  if (new URLSearchParams(window.location.search).get('private') === '1') setState({ incognitoMode: true });

  const label = () => {
    const st = getState();
    const hidden = st.incognitoMode || st.panicActive || st.pinLocked;
    const post = st.activeCommentsPost;
    let path = '/';
    let title = '';
    if (post) {
      path = postPath(post);
      title = post.title;
    } else if (st.section === 'user' && st.activeUserPage) {
      path = userPath(st.activeUserPage) || '/';
      title = `u/${st.activeUserPage}`;
    } else if (st.section === 'feed' && st.activeSubreddit) {
      path = subPath(st.activeSubreddit);
      title = `r/${st.activeSubreddit}`;
    } else if (st.section === 'feed') {
      path = feedPath(st.activeFeedId);
      title = feedDisplayName(st, st.activeFeedId);
    } else if (
      st.section === 'foryou' ||
      st.section === 'library' ||
      st.section === 'inbox' ||
      st.section === 'creators' ||
      st.section === 'stats' ||
      st.section === 'account' ||
      st.section === 'settings'
    ) {
      path = sectionPath(st.section);
      const titles: Record<string, string> = {
        foryou: 'For You',
        library: 'Library',
        inbox: 'Inbox',
        creators: 'Creators',
        stats: 'Stats & Wrapped',
        account: 'Account & Sync',
        settings: 'Settings',
      };
      title = titles[st.section] || st.section;
    }
    const wanted = !title || hidden ? 'Viewer' : `${title} · Viewer`;
    if (document.title !== wanted) document.title = wanted;
    const address = st.incognitoMode ? `${path}?private=1` : path;
    if (window.location.pathname + window.location.search !== address) {
      try {
        window.history.replaceState(window.history.state, '', address);
      } catch {
        // The browser limits how often this may be done
      }
    }
  };

  let opened: Promise<unknown>;
  if (place.kind === 'sub') {
    opened = getState().openSubreddit(place.sub);
  } else if (place.kind === 'user') {
    getState().expandUserProfileToPage(place.user);
    opened = new Promise((resolve) => window.setTimeout(resolve, 1500)).then(() => getState().loadActiveFeed(false));
  } else if (place.kind === 'feed') {
    setState({ activeFeedId: place.feedId });
    opened = getState().loadActiveFeed(false);
  } else if (place.kind === 'section') {
    getState().setSection(place.section);
    opened = Promise.resolve();
  } else {
    // The post opens over its subreddit, so closing it leads somewhere
    const post = Promise.any([
      askOtherTabs(place.path.split('/').pop() || ''),
      apiClient.fetchPostByPermalink(place.path).then((res) => res.post || Promise.reject(new Error('not found'))),
    ]).then((found) => {
      getState().openComments(found);
      setState({ activeCommentsFullscreen: true });
    });
    opened = Promise.allSettled([
      getState().openSubreddit(place.sub),
      post.catch(() => getState().pushToast({ message: 'Could not open this post.', tone: 'error' })),
    ]);
  }
  // Nothing was open before this in the new tab
  setState({ navStack: [] });
  if (place.kind !== 'post') label();
  subscribe((st, prev) => {
    if (
      st.activeCommentsPost !== prev.activeCommentsPost ||
      st.section !== prev.section ||
      st.activeSubreddit !== prev.activeSubreddit ||
      st.activeUserPage !== prev.activeUserPage ||
      st.activeFeedId !== prev.activeFeedId ||
      st.incognitoMode !== prev.incognitoMode ||
      st.panicActive !== prev.panicActive ||
      st.pinLocked !== prev.pinLocked
    ) {
      label();
    }
  });
  await opened;
}

/** With several tabs open, each starts from what the others have counted. */
function takeStatsOfOtherTabs(): void {
  if (!otherTabWroteStats || document.visibilityState !== 'visible') return;
  otherTabWroteStats = false;
  absorbLedger(loadLocalStats());
}

const THEME_COLORS: Record<ViewerSettings['theme'], string> = {
  carbon: '#0F1115',
  amoled: '#000000',
  graphite: '#181B22',
  midnight: '#080A12',
  paper: '#F7F7F5',
  sepia: '#F4EFE4',
};

export function applyThemeToDocument(settings: ViewerSettings): void {
  if (typeof document === 'undefined') return;
  const html = document.documentElement;
  const scale = clampUiScale(settings.uiScale);
  html.setAttribute('data-theme', settings.theme);
  html.setAttribute('data-accent', settings.accent);
  html.setAttribute('data-radius', settings.cardRadius);
  html.setAttribute('data-layout', settings.layoutMode);
  html.setAttribute('data-ui-scale', String(scale));
  html.style.fontSize = `${computeRootFontSizePx(scale)}px`;
  if (settings.theme === 'paper' || settings.theme === 'sepia') {
    html.classList.remove('dark');
  } else {
    html.classList.add('dark');
  }
  const themeColorMeta = document.querySelector<HTMLMetaElement>('meta[name="theme-color"]');
  if (themeColorMeta) {
    themeColorMeta.content = THEME_COLORS[settings.theme] || '#0F1115';
  }
}

const initialLocal = loadLocalPrefs();
const initialAccountSnapshot = loadLocalAccountSnapshot();
const initialActiveFeedId = initialLocal.activeFeedId || STARTER_FEEDS[0].id;
const initialSettings: ViewerSettings = {
  ...DEFAULT_SETTINGS,
  ...stripReservedSettings(initialLocal.settings || {}),
  keepSaved: resolveDefaultKeepSaved(isNativeCapacitor(), initialLocal.settings?.keepSaved),
  uiScale: clampUiScale(initialLocal.settings?.uiScale ?? DEFAULT_SETTINGS.uiScale),
};
const initialResolvedSort = resolveDefaultSort(feedSortScope(initialActiveFeedId), initialSettings);

const initialKnownFeeds = decodePrefs(initialLocal as Record<string, unknown>).regs.feed;
const initialFeeds: FeedConfig[] =
  initialLocal.customFeeds && initialLocal.customFeeds.length > 0
    ? initialLocal.customFeeds
    : STARTER_FEEDS.filter((f) => !initialKnownFeeds.has(f.id));
const initialSearchHistory = loadLocalSearchHistory(initialLocal.searchHistory);
const prefsTracker = new PrefsTracker(
  Object.keys(initialLocal).length > 0 ? (initialLocal as Record<string, unknown>) : null,
  {
    settings: initialSettings as unknown as Record<string, unknown>,
    weightsBySub: initialLocal.weightsBySub || {},
    feeds: initialFeeds,
    readPostIds: initialLocal.readPostIds || [],
    searchHistory: initialSearchHistory,
    savedFolders: initialLocal.savedFolders || [],
    followedUsers: initialLocal.followedUsers || [],
    mutedUsers: initialLocal.mutedUsers || [],
    userTags: initialLocal.userTags || {},
    filterPresets: initialLocal.filterPresets || [],
    sortBySubreddit: initialLocal.sortBySubreddit || {},
    viewedMediaUrls: initialLocal.viewedMediaUrls || [],
    savedAtByPost: initialLocal.savedAtByPost || {},
    workspaceFeedIds: initialLocal.workspaceFeedIds,
    creatorVisits: initialLocal.creatorVisits || {},
  },
  CURRENT_DEVICE_ID,
);

export type SearchScope = 'reddit' | 'subreddit' | 'feed';
export type SearchSortOption = 'relevance' | 'top' | 'new' | 'hot' | 'comments';
export type SearchResultTab = 'posts' | 'communities' | 'users';

export interface SearchViewState {
  query: string;
  scope: SearchScope;
  targetSub: string;
  sort: SearchSortOption;
  timeWindow: TimeWindow;
  mediaFilter: MediaFilter;
  activeTab: SearchResultTab;
  posts: RedditPost[];
  subreddits: SubredditAbout[];
  users: UserSearchResult[];
  after: string | null;
  subredditsAfter: string | null;
  usersAfter: string | null;
  loading: boolean;
  loadingMore: boolean;
  /** How many of the posts are on the page. */
  visible: number;
  /** Reddit did not answer. */
  failed: boolean;
  /** NSFW results for this search although they are hidden in the settings. */
  showNsfw: boolean;
  /** Posts that a quoted search leaves out only because of capitals. */
  otherCapitals: number;
  previousSection: AppSection;
  hasSearched: boolean;
}

export interface ViewerStoreState {
  // Navigation & shell
  section: AppSection;
  leftRailOpen: boolean;
  balancesDrawerOpen: boolean;
  rightMenuOpen: boolean;
  chromeHidden: boolean;
  commandOpen: boolean;
  commandSearchPreset: CommandSearchPreset | null;
  shortcutsOpen: boolean;
  mobileSheetOpen: 'none' | 'feeds' | 'sort' | 'weights';
  searchView: SearchViewState;
  returnToSearch: boolean;

  // Account & sync
  account: AccountInfo;
  syncingAccount: boolean;
  dataSource: 'reddit-oauth' | 'reddit-app' | 'seed' | null;
  rateLimitRemaining: number | null;
  outbox: OutboxMutation[];

  // Feeds & browsing context
  feeds: FeedConfig[];
  activeFeedId: string;
  activeSubreddit: string | null; // When browsing a single r/subreddit directly
  activeSubredditAbout: SubredditAbout | null;
  activeFlairFilters: string[];
  /** Every flair of the subs whose list has been loaded. */
  subFlairs: Record<string, FlairOption[]>;
  /** The list on screen, before and after filtering, for the filter panel. */
  filterSource: { posts: RedditPost[]; matching: number } | null;
  nsfwFilter: NsfwFilter;

  // Query & equalization controls
  sortMode: SortMode;
  timeWindow: TimeWindow;
  algorithm: RankingAlgorithm;
  mediaFilter: MediaFilter;
  hasSoundOnly: boolean;
  durationFilter: VideoDurationFilter;
  inlineQuery: string;
  excludeWords: string;
  minScore: number;
  filterBarOpen: boolean;
  filterScanning: boolean;
  filterSupplementIds: string[];
  filterSupplementAfter: string | null;
  filterSupplementKey: string;
  subFilter: string | null;

  // Global Reverse Scroll & Time-Window Continuity
  reverseOrder: boolean;
  windowAnchor: WindowAnchor | null;
  anchorClimbActive: boolean;

  // One-Tap Hide-All-Read In-Place Sweep
  sweptReadIds: Set<string>;
  readSweepSnapshot: { ids: string[]; anchorPostId: string | null; anchorTopOffset: number } | null;
  pendingScrollAnchor: { postId: string; topOffset: number } | null;

  // Privacy, Discreet & Workspaces
  panicActive: boolean;
  incognitoMode: boolean;
  privacyBlurred: boolean;
  pinLocked: boolean;
  activeWorkspace: WorkspaceId;
  workspaceFeedIds: Record<WorkspaceId, string>;
  globalVideoMuted: boolean;

  // Normalized entities (single source of truth keyed by t3_<id>)
  entities: Record<string, RedditPost>;
  postsBySub: Record<string, string[]>; // subKey -> array of fullNames
  cursorsBySub: Record<string, string | null>;
  exhaustedSubs: Set<string>;
  errorsBySub: Record<string, string>;
  homeAfterCursor: string | null;
  /** Subs of the open feed that have not been loaded yet. */
  pendingSubs: string[];
  /** Position in Reddit's own mixed listing, by post name. */
  nativeOrder: Record<string, number>;
  feedLoadedAt: number;
  loadedFeedKey: string;
  /** Fresh posts are on the way for a feed that is already showing. */
  feedRefreshing: boolean;
  algorithmSeeds: Record<string, number>;
  loadingFeed: boolean;
  loadingMore: boolean;
  visibleCount: number;
  lockedOrderIds: string[]; // Frozen-prefix pagination lock

  // Library lists (reconciled authoritatively from Reddit)
  libraryTab: LibraryTab;
  libraryItems: Record<'saved' | 'upvoted' | 'downvoted' | 'hidden', string[]>;
  libraryAfter: Record<'saved' | 'upvoted' | 'downvoted' | 'hidden', string | null>;
  loadingLibrary: boolean;
  libraryIndexing: {
    active: boolean;
    tab: LibraryTab | null;
    loadedCount: number;
    oldestCreatedUtc: number | null;
    targetLabel: string;
  };

  // Organization, Folders, Creators, Tags, Hygiene & Stats
  savedFolders: SavedFolder[];
  activeFolderId: string | null;
  followedUsers: string[];
  mutedUsers: string[];
  userTags: Record<string, UserTagEntry>;
  filterPresets: FilterPreset[];
  sortBySubreddit: Record<string, SubredditSortPref>;
  viewedMediaUrls: Set<string>;
  savedAtByPost: Record<string, number>;
  /** Lowercase username -> when their profile or feed was last opened (ms). */
  creatorVisits: Record<string, number>;
  activityStats: ActivityStatsLedger;

  // Lightweight persisted prefs
  weightsBySub: Record<string, number>;
  historicalMedians: Record<string, number>;
  readPostIds: Set<string>;
  searchHistory: SearchHistoryEntry[];
  settings: ViewerSettings;

  // Navigation History Stack & Full-Page User Feed
  navStack: NavEntry[];
  activeUserPage: string | null;

  // Overlays & Split Reader
  quickScrollOpen: boolean;
  feedPickerSub: string | null;
  pendingUserSearch: { username: string; query: string } | null;
  activeCommentsPost: RedditPost | null;
  activeCommentsFullscreen: boolean;
  activeProfileUser: string | null;
  reelContext: ReelContext | null;
  reelActivePostId: string | null;
  lazyActive: boolean;
  lazyPaused: boolean;
  toasts: ToastNotice[];

  // Actions
  boot: () => Promise<void>;
  setSection: (section: AppSection) => void;
  setLeftRailOpen: (open: boolean) => void;
  setBalancesDrawerOpen: (open: boolean) => void;
  setRightMenuOpen: (open: boolean) => void;
  setChromeHidden: (hidden: boolean) => void;
  setCommandOpen: (open: boolean) => void;
  setQuickScrollOpen: (open: boolean) => void;
  openAddToFeedPicker: (sub: string) => void;
  closeAddToFeedPicker: () => void;
  clearPendingUserSearch: () => void;
  toggleSavedSearch: (entry: SavedSearchInput) => boolean;
  removeSavedSearch: (id: string) => void;
  runSavedSearch: (entry: SavedSearchEntry) => Promise<void>;
  refreshActiveSection: () => Promise<void>;
  openSearch: (preset?: CommandSearchPreset) => void;
  clearCommandSearchPreset: () => void;
  setShortcutsOpen: (open: boolean) => void;
  setMobileSheetOpen: (sheet: 'none' | 'feeds' | 'sort' | 'weights') => void;
  executeFullSearch: (opts: {
    query: string;
    scope?: SearchScope;
    targetSub?: string;
    sort?: SearchSortOption;
    timeWindow?: TimeWindow;
    tab?: SearchResultTab;
    exact?: boolean;
  }) => Promise<void>;
  loadMoreSearchResults: () => Promise<void>;
  /** Starts a search that will probably be made, without showing anything. */
  warmSearch: (query: string, scope: SearchScope, targetSub?: string) => void;
  loadMoreSearchCommunities: () => Promise<void>;
  loadMoreSearchUsers: () => Promise<void>;
  setSearchTab: (tab: SearchResultTab) => void;
  setSearchMediaFilter: (filter: MediaFilter) => void;
  closeSearchView: () => void;

  // Cross-device Firebase Cloud Sync (Laptop <-> Android)
  cloudUser: CloudSyncUser | null;
  cloudSyncing: boolean;
  cloudLastSyncedAt: number | null;
  cloudSyncError: string | null;
  cloudPairingNeeded: boolean;
  /** Whether everything is delivered, to the cloud and to the app server on this computer. */
  syncStatus: { cloud: SyncStatus; local: SyncStatus };

  hydrateAccount: (info: AccountInfo) => void;
  syncAccount: (forceRefresh?: boolean) => Promise<void>;
  logoutAccount: () => Promise<void>;
  connectCloudSync: () => Promise<void>;
  connectCloudSyncWithToken: (rawToken: string) => Promise<boolean>;
  disconnectCloudSync: () => Promise<void>;
  syncCloudNow: () => Promise<void>;

  selectFeed: (feedId: string) => Promise<void>;
  openSubreddit: (sub: string, opts?: { fromSearch?: boolean }) => Promise<void>;
  openRandomSubreddit: (mode?: RandomSubMode) => Promise<void>;
  setFlairFilters: (flairs: string[]) => void;
  toggleFlairFilter: (flair: string) => void;
  loadSubFlairs: (sub: string) => Promise<void>;
  setNsfwFilter: (filter: NsfwFilter) => void;

  setSortMode: (sort: SortMode) => Promise<void>;
  setTimeWindow: (t: TimeWindow) => Promise<void>;
  setAlgorithm: (algo: RankingAlgorithm) => void;
  resetAlgorithmOrder: () => Promise<void>;
  applyTopAllTimeStandard: () => Promise<void>;
  setMediaFilter: (filter: MediaFilter) => void;
  setHasSoundOnly: (on: boolean) => void;
  setDurationFilter: (dur: VideoDurationFilter) => void;
  setInlineQuery: (q: string) => void;
  setExcludeWords: (words: string) => void;
  setMinScore: (score: number) => void;
  setFilterBarOpen: (open: boolean) => void;
  clearAllFilters: () => void;
  pumpFilteredPosts: (opts?: { forceMore?: boolean }) => Promise<void>;
  setSubFilter: (sub: string | null) => void;

  // Global Reverse Scroll & Window Anchor
  toggleReverseOrder: () => void;
  activateWindowAnchorClimb: () => void;
  sweepReadPostsInPlace: () => number;
  dismissWindowAnchor: () => void;

  // Hide-All-Read In-Place Sweep
  sweepReadPosts: (anchorPostId?: string | null, anchorTopOffset?: number) => number;
  undoReadSweep: (currentAnchorPostId?: string | null, currentAnchorTopOffset?: number) => void;
  clearPendingScrollAnchor: () => void;

  // Privacy, PIN, Audio & Workspaces
  togglePanic: (explicit?: boolean) => void;
  setIncognitoMode: (on: boolean) => void;
  setPrivacyBlurred: (blurred: boolean) => void;
  lockWithPin: () => void;
  unlockWithPin: (pin: string) => Promise<boolean>;
  setPinCode: (pin: string) => Promise<void>;
  clearPinCode: () => void;
  setWorkspace: (ws: WorkspaceId) => Promise<void>;
  setGlobalVideoMuted: (muted: boolean) => void;

  loadActiveFeed: (refresh?: boolean, position?: FeedPosition) => Promise<void>;
  /** Take back or repeat the last thing done. The labels say what that is. */
  undo: () => Promise<void>;
  redo: () => Promise<void>;
  undoLabel: string | null;
  redoLabel: string | null;
  /** For changes that are themselves an undo, so they do not become a step of their own. */
  runWithoutUndo: (action: () => void | Promise<void>) => void;

  /** The posts picked for one action together, or null when not picking. */
  selection: Record<string, RedditPost> | null;
  setSelecting: (on: boolean, first?: RedditPost) => void;
  toggleSelected: (post: RedditPost, range?: boolean) => void;
  selectAll: () => void;
  /** Saves or hides many posts at once, as one step. */
  setPostsFlag: (kind: 'save' | 'hide', posts: RedditPost[], on: boolean) => Promise<void>;
  setPostsInFolder: (folderId: string, fullNames: string[], on: boolean) => void;

  /** Several clips side by side. */
  wall: { posts: RedditPost[]; start: number } | null;
  openWall: () => void;
  closeWall: () => void;
  extendWall: () => Promise<void>;

  creatorNews: CreatorNews;
  checkCreatorNews: () => Promise<void>;
  /** Makes copies of everything that is saved. */
  keepAllSaved: () => Promise<number>;
  loadedFeedHasPosts: () => boolean;
  /** Starts loading a feed the user is about to open. */
  prefetchFeed: (target: FeedTarget) => Promise<void>;
  /** Adds the feed's next posts to a reel opened from it. */
  extendReel: () => Promise<void>;
  loadMorePosts: () => Promise<void>;
  loadLibraryTab: (tab: LibraryTab, append?: boolean) => Promise<void>;
  fastForwardLibrary: (
    tab: 'saved' | 'upvoted' | 'downvoted' | 'hidden',
    opts: { targetCount?: number; targetUnixSec?: number; toEnd?: boolean; targetLabel?: string },
  ) => Promise<void>;
  abortFastForwardLibrary: () => void;

  // Organization, Folders, Creators, Tags & Filter Presets
  createSavedFolder: (name: string, rule?: SmartFolderRule) => SavedFolder;
  updateSavedFolder: (folderId: string, patch: { name?: string; rule?: SmartFolderRule }) => void;
  /** Loads a whole saved or upvoted list in the background, at most once every few minutes. */
  loadWholeLibrary: (tab: Exclude<LibraryTab, 'read'>, posts?: number) => Promise<void>;
  libraryFilling: boolean;
  /** Fetches posts that are only known by name, such as those in a folder after a restart. */
  loadPostsById: (fullNames: string[]) => Promise<void>;
  /** Looks up length and sound of RedGIFs videos that are not known yet. */
  learnVideoFacts: (posts: RedditPost[]) => Promise<void>;
  /** Goes up whenever more lengths are known, so filters by length look again. */
  videoFactsVersion: number;
  suggest: SuggestState;
  /** Opens "For You", or posts like the given one. */
  openSuggestions: (seed?: RedditPost | null) => void;
  /** Opens "More like these" starting from several selected posts. */
  openSuggestionsForPosts: (seeds: RedditPost[]) => void;
  /** Pivots to a result as the new starting point, keeping a clickable trail back. */
  goDeeperSuggestion: (post: RedditPost) => void;
  /** Jumps back to any point in the "Go deeper" trail. */
  jumpSuggestionTrail: (index: number) => void;
  /** Opens a saved mix as a refreshing feed. */
  openSavedMix: (mixId: string) => void;
  /** Saves the current "More like this" setup as a refreshing feed. */
  saveCurrentMix: (name?: string) => SavedSuggestMix | null;
  deleteSavedMix: (mixId: string) => void;
  updateSuggestOptions: (patch: Partial<SuggestOptions>) => void;
  applySuggestPreset: (preset: SuggestPresetId) => void;
  toggleSuggestTag: (tag: string) => void;
  setSuggestTagRule: (tag: string, state: TagRuleState | 'neutral') => void;
  resetSuggestOptions: () => void;
  steerSuggestion: (post: RedditPost, direction: 'more' | 'less') => void;
  /** Queues similar clips directly after the current clip inside Reels. */
  queueSimilarInReel: (seed: RedditPost, currentIndex: number, preset?: SuggestPresetId) => Promise<number>;
  /** Starts looking before the page is opened, so it is there at once. */
  prepareSuggestions: (seed?: RedditPost | null) => void;
  refreshSuggestions: () => Promise<void>;
  loadMoreSuggestions: () => Promise<void>;
  deleteSavedFolder: (folderId: string) => void;
  togglePostInFolder: (folderId: string, fullName: string) => void;
  setActiveFolderId: (folderId: string | null) => void;
  toggleFollowUser: (username: string) => void;
  toggleMuteUser: (username: string) => void;
  setUserTag: (username: string, tag: string, note?: string, color?: UserTagEntry['color']) => void;
  removeUserTag: (username: string) => void;
  saveFilterPreset: (name: string) => void;
  applyFilterPreset: (presetId: string) => void;
  deleteFilterPreset: (presetId: string) => void;
  recordViewedMedia: (post: RedditPost) => void;

  // Cross-Device Activity Stats
  recordPostView: (post: RedditPost, opts?: { trackRevisit?: boolean }) => void;
  recordSubVisit: (sub: string, over18?: boolean) => void;
  recordFeedVisit: (feedId: string, name: string) => void;
  recordUserVisit: (username: string) => void;
  recordScrollDelta: (pixels: number) => void;
  recordActiveTick: (seconds: number) => void;
  recordVideoWatchSec: (seconds: number, post?: RedditPost) => void;
  markCreatorVisited: (username: string) => void;
  syncStatsWithServer: (force?: boolean) => Promise<void>;
  resetActivityStats: () => Promise<void>;

  // Feeds & Weights management
  setSubWeight: (sub: string, weight: number) => void;
  createCustomFeed: (name: string, subreddits: string[], description?: string) => FeedConfig;
  updateFeed: (feedId: string, patch: Partial<Pick<FeedConfig, 'name' | 'subreddits' | 'description' | 'visibility'>>) => void;
  deleteCustomFeed: (feedId: string) => void;
  addSubToFeed: (feedId: string, sub: string) => void;
  removeSubFromFeed: (feedId: string, sub: string) => void;
  syncFeedToRedditMulti: (feedId: string) => Promise<void>;

  // Authoritative bidirectional Reddit actions (optimistic + outbox + rollback)
  votePost: (post: RedditPost, dir: 1 | -1) => Promise<void>;
  toggleSavePost: (post: RedditPost) => Promise<void>;
  toggleHidePost: (post: RedditPost, hide?: boolean) => Promise<void>;
  toggleSubscribe: (subreddit: string) => Promise<void>;
  markPostRead: (postId: string, read?: boolean) => void;
  markVisibleRead: (postIds: string[]) => void;

  // Settings & Utilities
  updateSettings: (patch: Partial<ViewerSettings>) => void;
  applyExperiencePreset: (presetId: string) => void;
  addSearchHistory: (
    termOrEntry: string | { query: string; kind: 'posts' | 'sub'; scopeSub?: string },
  ) => void;
  removeSearchHistory: (idOrTerm: string) => void;
  clearSearchHistory: () => void;
  muteSubreddit: (sub: string) => void;
  unmuteSubreddit: (sub: string) => void;
  exportBackupJson: () => string;
  importBackupJson: (jsonText: string) => boolean;

  // Overlays & History Navigation
  openComments: (post: RedditPost) => void;
  closeComments: () => void;
  setActiveCommentsFullscreen: (full: boolean) => void;
  openUserProfile: (username: string) => void;
  closeUserProfile: () => void;
  expandUserProfileToPage: (username: string) => void;
  navigateBack: (opts?: { fromPopState?: boolean }) => boolean;
  openReel: (
    posts: RedditPost[],
    initialIndex?: number,
    title?: string,
    initialSlideIndex?: number,
    initialViewMode?: 'slide' | 'comic' | 'grid' | 'spread',
  ) => void;
  setReelActivePostId: (postId: string | null) => void;
  closeReel: (opts?: { syncScroll?: boolean; postId?: string }) => void;
  toggleLazyMode: () => void;
  setLazyPaused: (paused: boolean) => void;
  pushToast: (toast: Omit<ToastNotice, 'id'>) => void;
  dismissToast: (id: string) => void;

  // Computed selectors
  getActiveSubreddits: () => string[];
  getRankedFeedPosts: () => RankedPost[];
  getBalances: () => SubredditBalance[];
}

/** Goes with every filter change: a new filter starts with its own order and search results. */
const FRESH_FILTER = {
  visibleCount: INITIAL_VISIBLE_COUNT,
  lockedOrderIds: [] as string[],
  filterSupplementIds: [] as string[],
  filterSupplementAfter: null,
  filterSupplementKey: '',
};

/** One way of asking Reddit for a feed, worked out from what is open and how it is sorted. */
interface FeedPlan {
  key: string;
  /** home: Reddit's own home listing. combined: one listing over all subs. subs: one per sub. */
  mode: 'home' | 'combined' | 'subs';
  subs: string[];
  firstWave: string[];
  limit: number;
  sort: SortMode;
  t: TimeWindow;
}

/** How far down a feed the user was. */
export interface FeedPosition {
  scrollTop: number;
  visibleCount: number;
  lockedOrderIds: string[];
  anchor: { postId: string; topOffset: number } | null;
}

function captureFeedPosition(st: ViewerStoreState): FeedPosition {
  const anchor = captureVisiblePostAnchor();
  return {
    scrollTop: getMainScrollTop(),
    visibleCount: st.visibleCount,
    lockedOrderIds: st.section === 'feed' ? seenPostIds(st) : [],
    anchor: anchor.postId ? scrollAnchorOf(anchor) : null,
  };
}

export interface FeedTarget {
  feedId?: string;
  subreddit?: string | null;
}

/** Posts beyond the visible ones that are kept ready and in final order. */
const DEPTH_MARGIN = 60;
const FIRST_WAVE_LARGE = 30;
const SOFT_DEADLINE_MS = 1800;
/** Background loading stops here so votes, comments and other feeds never run out of requests. */
const MIN_BACKGROUND_BUDGET = 60;
const prefetching = new Set<string>();

function feedMaxAgeMs(sort: SortMode): number {
  if (sort === 'new' || sort === 'rising') return 2 * 60_000;
  return sort === 'top' ? 15 * 60_000 : 6 * 60_000;
}

function feedDisplayName(st: ViewerStoreState, feedId: string): string {
  if (feedId === 'reddit-home') return 'Home';
  if (feedId === 'global-popular') return 'r/popular';
  if (feedId === 'global-all') return 'r/all';
  return st.feeds.find((f) => f.id === feedId)?.name || feedId;
}

function subsOfFeed(st: ViewerStoreState, feedId: string, subreddit: string | null): string[] {
  if (subreddit) return [subreddit];
  if (feedId === 'global-popular') return ['popular'];
  if (feedId === 'global-all') return ['all'];
  if (feedId === 'reddit-home') {
    const own = [...st.account.subscribedSubs, ...st.followedUsers.map((u) => `u_${u}`)]
      .map(normalizeSubKey)
      .filter(Boolean);
    return own.length > 0 ? Array.from(new Set(own)) : STARTER_FEEDS[0].subreddits;
  }
  const found = st.feeds.find((f) => f.id === feedId);
  return found && found.subreddits.length > 0 ? found.subreddits : STARTER_FEEDS[0].subreddits;
}

function planFeed(st: ViewerStoreState, target: FeedTarget = {}): FeedPlan | null {
  const subreddit = target.subreddit !== undefined ? target.subreddit : target.feedId ? null : st.activeSubreddit;
  const feedId = target.feedId || st.activeFeedId;
  const remembered =
    target.subreddit && st.settings.rememberSortPerSub ? st.sortBySubreddit[target.subreddit] : undefined;
  const sort = remembered?.sort || st.sortMode;
  const t = remembered?.timeWindow || st.timeWindow;
  const subs = Array.from(new Set(subsOfFeed(st, feedId, subreddit).map(normalizeSubKey).filter(Boolean)));
  const isHome = !subreddit && feedId === 'reddit-home';
  const balances =
    st.algorithm !== 'raw' &&
    (sort === 'best' || sort === 'top' || sort === 'hot' || sort === 'controversial');
  const mode =
    isHome && !(balances && st.account.connected && subs.length > 1)
      ? 'home'
      : !subreddit && st.algorithm === 'raw' && subs.length > 1 && subs.length <= 160
        ? 'combined'
        : 'subs';
  if (mode !== 'home' && subs.length === 0) return null;
  const seed = st.algorithmSeeds[makeSeedKey(feedId, subreddit, st.algorithm)] || 1;
  const ordered = mode === 'subs' && subs.length > 1 ? buildSeededSubOrder(subs, seed) : subs;
  return {
    key: `${subreddit ? `r/${subreddit}` : feedId}|${sort}|${sort === 'top' || sort === 'controversial' ? t : ''}|${mode}`,
    mode,
    subs: ordered,
    firstWave: mode === 'subs' ? ordered.slice(0, FIRST_WAVE_LARGE) : ordered,
    limit: firstPageSize(ordered.length),
    sort,
    t,
  };
}

function requestFeed(
  plan: FeedPlan,
  subs: string[],
  opts: { refresh?: boolean; cursors?: Record<string, string | null>; after?: string | null; limit?: number },
): Promise<PostsApiResponse | HomeApiResponse> {
  if (plan.mode === 'home') {
    return apiClient.fetchHomeFeed({
      sort: plan.sort,
      t: plan.t,
      limit: 100,
      refresh: opts.refresh,
      after: opts.after,
    });
  }
  const isLargeRest = plan.subs.length > 60 && !opts.cursors && subs !== plan.firstWave;
  return apiClient.fetchPosts({
    subs,
    sort: plan.sort,
    t: plan.t,
    limit: opts.limit ?? plan.limit,
    refresh: opts.refresh,
    cursors: opts.cursors,
    combined: plan.mode === 'combined',
    ...(plan.mode === 'subs' ? { softDeadlineMs: SOFT_DEADLINE_MS } : {}),
    ...(isLargeRest
      ? { groupSize: 4, medians: pickKeys(useViewerStore.getState().historicalMedians, subs) }
      : {}),
  });
}

function pickKeys<T>(record: Record<string, T>, keys: string[]): Record<string, T> {
  const out: Record<string, T> = {};
  for (const k of keys) if (k in record) out[k] = record[k];
  return out;
}

function currentSnapshot(st: ViewerStoreState): FeedSnapshot {
  return {
    postsBySub: st.postsBySub,
    cursorsBySub: st.cursorsBySub,
    exhaustedSubs: Array.from(st.exhaustedSubs),
    errorsBySub: st.errorsBySub,
    homeAfterCursor: st.homeAfterCursor,
    nativeOrder: st.nativeOrder,
    pendingSubs: st.pendingSubs,
    dataSource: st.dataSource,
    loadedAt: st.feedLoadedAt,
  };
}

function snapshotState(snapshot: FeedSnapshot) {
  return {
    postsBySub: snapshot.postsBySub,
    cursorsBySub: snapshot.cursorsBySub,
    exhaustedSubs: new Set(snapshot.exhaustedSubs),
    errorsBySub: snapshot.errorsBySub,
    homeAfterCursor: snapshot.homeAfterCursor,
    nativeOrder: snapshot.nativeOrder,
    pendingSubs: snapshot.pendingSubs,
    dataSource: snapshot.dataSource,
    feedLoadedAt: snapshot.loadedAt,
  };
}

function scrollAnchorOf(anchor: { postId: string | null; topOffset: number }) {
  return { postId: anchor.postId as string, topOffset: anchor.topOffset };
}

/** Posts the user has already scrolled to. Only these keep their place when better ones arrive. */
function seenPostIds(st: ViewerStoreState): string[] {
  if (st.reverseOrder) return [];
  let seen = 0;
  const scrollEl = typeof document === 'undefined' ? null : document.getElementById('viewer-main-scroll');
  if (scrollEl && st.section === 'feed') {
    const bottom = scrollEl.getBoundingClientRect().bottom;
    const rows = scrollEl.querySelectorAll<HTMLElement>('[data-feed-post-index]');
    for (let i = rows.length - 1; i >= 0; i -= 1) {
      if (rows[i].getBoundingClientRect().top < bottom) {
        seen = Number(rows[i].dataset['feedPostIndex']) + 1;
        break;
      }
    }
  }
  const ranked = st.getRankedFeedPosts();
  const ids = ranked.slice(0, seen).map((p) => p.id);
  if (st.lockedOrderIds.length <= ids.length) return ids;
  return st.lockedOrderIds;
}

function canSaveFeeds(st: ViewerStoreState): boolean {
  return st.settings.enableSavedFeeds && !st.incognitoMode;
}

let saveFeedTimer: number | null = null;
function scheduleFeedSave(key: string) {
  if (saveFeedTimer !== null) window.clearTimeout(saveFeedTimer);
  saveFeedTimer = window.setTimeout(() => {
    saveFeedTimer = null;
    const st = useViewerStore.getState();
    const snapshot = feedMemoryCache.get(key);
    if (snapshot && snapshot.dataSource !== 'seed' && canSaveFeeds(st)) {
      void saveFeed(key, snapshot, st.entities);
    }
  }, 1500);
}

function rememberFeed(key: string, snapshot: FeedSnapshot) {
  feedMemoryCache.delete(key);
  feedMemoryCache.set(key, snapshot);
  while (feedMemoryCache.size > 40) {
    const oldest = feedMemoryCache.keys().next().value;
    if (!oldest) break;
    feedMemoryCache.delete(oldest);
  }
  scheduleFeedSave(key);
}

function applyListing(
  plan: FeedPlan,
  resp: PostsApiResponse | HomeApiResponse,
  opts: {
    asked: string[];
    /** Subs whose shown posts are from an older visit and get replaced by their first new answer. */
    stale?: Set<string>;
    fresh?: boolean;
    pendingSubs?: string[];
    resetView?: boolean;
  },
) {
  const { getState, setState } = useViewerStore;
  const st = getState();
  const locked = opts.resetView ? [] : seenPostIds(st);
  const anchor = st.reverseOrder && !opts.resetView ? captureVisiblePostAnchor() : null;
  const prev = currentSnapshot(st);

  if (opts.fresh) {
    prev.loadedAt = Date.now();
    prev.pendingSubs = plan.mode === 'subs' ? opts.pendingSubs || [] : [];
    if (plan.mode !== 'subs') {
      prev.nativeOrder = {};
      prev.cursorsBySub = {};
      prev.exhaustedSubs = [];
    }
  }
  if (opts.stale && opts.stale.size > 0) {
    const keep = new Set(locked);
    const answered =
      plan.mode === 'subs'
        ? Object.keys(resp.postsBySub).map(normalizeSubKey)
        : Array.from(opts.stale);
    const postsBySub = { ...prev.postsBySub };
    const kept: Record<string, string[]> = {};
    for (const key of answered) {
      if (!opts.stale.has(key)) continue;
      opts.stale.delete(key);
      kept[key] = (postsBySub[key] || []).filter((id) => keep.has(id.slice(3)));
      delete postsBySub[key];
      prev.exhaustedSubs = prev.exhaustedSubs.filter((s) => s !== key);
    }
    prev.postsBySub = postsBySub;
    mergeAndSet(kept);
    return;
  }
  mergeAndSet({});

  function mergeAndSet(kept: Record<string, string[]>) {
    const merged = mergeListings(
      prev,
      resp,
      st.entities,
      (post, existing) => reconcilePostEntity(post, existing, st.outbox),
      { asked: opts.asked, home: plan.mode === 'home' },
    );
    // Posts on screen stay in the feed even if Reddit no longer lists them
    for (const [key, ids] of Object.entries(kept)) {
      const list = merged.snapshot.postsBySub[key] || [];
      const have = new Set(list);
      const missing = ids.filter((id) => !have.has(id));
      if (missing.length > 0) merged.snapshot.postsBySub[key] = [...list, ...missing];
    }
    rememberFeed(plan.key, merged.snapshot);
    setState((cur) => ({
      ...snapshotState(merged.snapshot),
      entities: merged.entities,
      historicalMedians: { ...cur.historicalMedians, ...merged.medians },
      rateLimitRemaining:
        typeof resp.rateLimitRemaining === 'number' ? resp.rateLimitRemaining : cur.rateLimitRemaining,
      loadedFeedKey: plan.key,
      loadingFeed: false,
      lockedOrderIds: locked,
      ...(opts.resetView ? { visibleCount: INITIAL_VISIBLE_COUNT } : {}),
      ...(anchor?.postId ? { pendingScrollAnchor: scrollAnchorOf(anchor) } : {}),
    }));
  }
}

function hasBackgroundBudget(): boolean {
  const left = useViewerStore.getState().rateLimitRemaining;
  return left === null || left >= MIN_BACKGROUND_BUDGET;
}

/** Loads the subs that were not in the first answer, then makes sure the order is final. */
async function continueFeed(plan: FeedPlan, isCurrent: () => boolean, stale?: Set<string>) {
  if (plan.mode === 'subs') {
    const claimed = new Set<string>();
    const batchSize = plan.subs.length > 60 ? 40 : 15;
    const work = async () => {
      while (isCurrent() && hasBackgroundBudget()) {
        const batch = useViewerStore
          .getState()
          .pendingSubs.filter((s) => !claimed.has(s))
          .slice(0, batchSize);
        if (batch.length === 0) return;
        batch.forEach((s) => claimed.add(s));
        try {
          const resp = await requestFeed(plan, batch, {});
          if (!isCurrent()) return;
          if (resp.source !== 'seed') applyListing(plan, resp, { asked: batch, stale });
          else return;
        } catch {
          return;
        } finally {
          batch.forEach((s) => claimed.delete(s));
        }
      }
    };
    await Promise.all([work(), work(), work()]);
  }
  if (isCurrent()) {
    await deepenFeed(plan, isCurrent, useViewerStore.getState().visibleCount + DEPTH_MARGIN);
  }
}

/** Sources that must be read further before the first `want` posts are in their final order. */
function subsBelowDepth(st: ViewerStoreState, want: number): string[] {
  const { ranked, order } = rankFeed(st);
  const filtered = st.getRankedFeedPosts();
  if (st.homeAfterCursor || Object.keys(st.cursorsBySub).some((k) => k.startsWith('__chunk:'))) {
    // One mixed listing: everything loaded comes before everything that is not, except that each
    // group of a very large feed has its own
    const enough = filtered.length >= want;
    if (st.homeAfterCursor) return enough ? [] : ['__home'];
    const open = Object.entries(st.cursorsBySub).filter(([k, v]) => k.startsWith('__chunk:') && v);
    const cutoff = depthCutoff(filtered.map((p) => p.fullName), order, want);
    return open
      .filter(([, cursor]) => !enough || (order.get(cursor as string) ?? ranked.length) < cutoff)
      .map(([k]) => k);
  }
  const open = Object.keys(st.cursorsBySub)
    .filter((s) => st.cursorsBySub[s] && !st.exhaustedSubs.has(s) && !st.errorsBySub[s])
    .map((s) => ({ key: s, ids: st.postsBySub[s] || [] }));
  const cutoff = depthCutoff(
    filtered.map((p) => p.fullName),
    order,
    want,
  );
  return sourcesToDeepen(open, order, cutoff);
}

let deepening: { key: string; want: number; promise: Promise<void> } | null = null;

/** A filter Reddit can search for finds its matches that way, much faster than page by page. */
function searchFindsMatches(st: ViewerStoreState): boolean {
  return buildFilterSupplementQuery(filterCriteriaOf(st)) !== null;
}

function deepenFeed(
  plan: FeedPlan,
  isCurrent: () => boolean,
  want: number,
  evenIfSearching = false,
): Promise<void> {
  if (!evenIfSearching && searchFindsMatches(useViewerStore.getState())) return Promise.resolve();
  if (deepening && deepening.key === plan.key && deepening.want >= want) return deepening.promise;
  const previous = deepening?.key === plan.key ? deepening.promise : Promise.resolve();
  const promise = previous.then(async () => {
    for (let round = 0; round < 4 && isCurrent() && hasBackgroundBudget(); round += 1) {
      const st = useViewerStore.getState();
      const keys = subsBelowDepth(st, want).slice(0, 24);
      if (keys.length === 0) return;
      try {
        const cursors = pickKeys(st.cursorsBySub, keys);
        const resp =
          plan.mode === 'home'
            ? await requestFeed(plan, [], { after: st.homeAfterCursor })
            : await requestFeed(plan, plan.mode === 'combined' ? plan.subs : keys, { cursors, limit: 100 });
        if (!isCurrent() || resp.source === 'seed') return;
        applyListing(plan, resp, { asked: keys });
      } catch {
        return;
      }
    }
  });
  const entry = { key: plan.key, want, promise };
  deepening = entry;
  void promise.finally(() => {
    if (deepening === entry) deepening = null;
  });
  return promise;
}

const memoActiveSubs = memoOnInputs<string[]>();
const memoBalances = memoOnInputs<SubredditBalance[]>();

const store = create<ViewerStoreState>((set, get) => ({
  section: 'feed',
  leftRailOpen: true,
  balancesDrawerOpen: false,
  rightMenuOpen: false,
  chromeHidden: false,
  commandOpen: false,
  commandSearchPreset: null,
  shortcutsOpen: false,
  mobileSheetOpen: 'none',
  searchView: {
    query: '',
    scope: 'reddit',
    targetSub: '',
    sort: 'relevance',
    timeWindow: 'all',
    mediaFilter: 'all',
    activeTab: 'posts',
    posts: [],
    subreddits: [],
    users: [],
    after: null,
    subredditsAfter: null,
    usersAfter: null,
    loading: false,
    loadingMore: false,
    visible: SEARCH_PAGE,
    failed: false,
    showNsfw: false,
    otherCapitals: 0,
    previousSection: 'feed',
    hasSearched: false,
  },
  returnToSearch: false,

  account: initialAccountSnapshot || {
    connected: false,
    username: null,
    scope: [],
    inboxCount: 0,
    subscribedSubs: [],
    multireddits: [],
    lastSyncedAt: null,
    authMode: 'anonymous',
  },
  syncingAccount: false,
  dataSource: null,
  rateLimitRemaining: null,
  outbox: [],

  feeds: initialFeeds,
  activeFeedId: initialActiveFeedId,
  activeSubreddit: null,
  activeSubredditAbout: null,
  activeFlairFilters: [],
  subFlairs: {},
  filterSource: null,
  nsfwFilter: 'all',

  sortMode: initialResolvedSort.sort,
  timeWindow: initialResolvedSort.timeWindow,
  algorithm: initialSettings.defaultAlgorithm,
  mediaFilter: 'all',
  hasSoundOnly: false,
  durationFilter: 'all',
  inlineQuery: '',
  excludeWords: '',
  minScore: 0,
  filterBarOpen: false,
  filterScanning: false,
  filterSupplementIds: [],
  filterSupplementAfter: null,
  filterSupplementKey: '',
  subFilter: null,

  reverseOrder: false,
  windowAnchor: null,
  anchorClimbActive: false,

  sweptReadIds: new Set<string>(),
  readSweepSnapshot: null,
  pendingScrollAnchor: null,

  panicActive: false,
  incognitoMode: false,
  privacyBlurred: false,
  pinLocked: Boolean(initialSettings.enablePinLock && initialSettings.pinHash),
  activeWorkspace: 'main',
  workspaceFeedIds: initialLocal.workspaceFeedIds || {
    main: initialLocal.activeFeedId || STARTER_FEEDS[0].id,
    'after-hours': 'global-all',
  },
  globalVideoMuted: initialSettings.alwaysPlayWithSound ? false : initialSettings.defaultMuted,

  entities: {},
  postsBySub: {},
  cursorsBySub: {},
  exhaustedSubs: new Set<string>(),
  errorsBySub: {},
  homeAfterCursor: null,
  pendingSubs: [],
  nativeOrder: {},
  feedLoadedAt: 0,
  loadedFeedKey: '',
  feedRefreshing: false,
  algorithmSeeds: loadAlgoSeeds(),
  loadingFeed: false,
  loadingMore: false,
  visibleCount: INITIAL_VISIBLE_COUNT,
  lockedOrderIds: [],

  libraryTab: 'saved',
  libraryItems: { saved: [], upvoted: [], downvoted: [], hidden: [] },
  libraryAfter: { saved: null, upvoted: null, downvoted: null, hidden: null },
  loadingLibrary: false,
  libraryIndexing: {
    active: false,
    tab: null,
    loadedCount: 0,
    oldestCreatedUtc: null,
    targetLabel: '',
  },

  savedFolders: initialLocal.savedFolders || [],
  activeFolderId: null,
  followedUsers: initialLocal.followedUsers || [],
  mutedUsers: initialLocal.mutedUsers || [],
  userTags: initialLocal.userTags || {},
  filterPresets: initialLocal.filterPresets || [],
  sortBySubreddit: initialLocal.sortBySubreddit || {},
  viewedMediaUrls: new Set<string>(initialLocal.viewedMediaUrls || []),
  savedAtByPost: initialLocal.savedAtByPost || {},
  creatorVisits: initialLocal.creatorVisits || {},
  activityStats: liveLedger,

  weightsBySub: initialLocal.weightsBySub || {},
  historicalMedians: initialLocal.historicalMedians || {},
  readPostIds: new Set<string>(initialLocal.readPostIds || []),
  searchHistory: initialSearchHistory,
  settings: initialSettings,

  navStack: [],
  activeUserPage: null,

  quickScrollOpen: false,
  feedPickerSub: null,
  pendingUserSearch: null,
  activeCommentsPost: null,
  activeCommentsFullscreen: false,
  activeProfileUser: null,
  reelContext: null,
  reelActivePostId: null,
  lazyActive: false,
  lazyPaused: false,
  toasts: [],
  cloudUser: null,
  cloudSyncing: false,
  cloudLastSyncedAt: null,
  cloudSyncError: null,
  cloudPairingNeeded: false,
  syncStatus: { cloud: IDLE_STATUS, local: IDLE_STATUS },

  connectCloudSync: async () => {
    set({ cloudSyncing: true, cloudSyncError: null });
    try {
      const user = await signInCloudSync();
      if (user) {
        set({ cloudUser: user, cloudPairingNeeded: false });
        await get().syncCloudNow();
        get().pushToast({
          message: `Cloud Sync active for ${user.email || user.displayName}.`,
          tone: 'success',
        });
      }
    } catch (err) {
      const code = (err as { code?: string })?.code || '';
      if (isUnauthorizedDomainError(err) || code === CLOUD_PAIRING_REQUIRED_CODE) {
        set({ cloudPairingNeeded: true, cloudSyncError: null });
      } else {
        const msg = err instanceof Error ? err.message : 'Cloud sign-in failed.';
        set({ cloudSyncError: msg });
        get().pushToast({ message: msg, tone: 'error' });
      }
    } finally {
      set({ cloudSyncing: false });
    }
  },

  connectCloudSyncWithToken: async (rawToken: string) => {
    set({ cloudSyncing: true, cloudSyncError: null });
    try {
      const user = await signInCloudSyncWithPairingToken(rawToken);
      set({ cloudUser: user, cloudPairingNeeded: false, cloudSyncError: null });
      await get().syncCloudNow();
      get().pushToast({
        message: `Device linked! Cloud Sync active for ${user.email || user.displayName}.`,
        tone: 'success',
      });
      return true;
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Could not link device with pairing token.';
      set({ cloudSyncError: msg });
      get().pushToast({ message: msg, tone: 'error' });
      return false;
    } finally {
      set({ cloudSyncing: false });
    }
  },

  disconnectCloudSync: async () => {
    unsubscribeCloud();
    cloudPrefsChannel.stop();
    cloudStatsChannel.stop();
    try {
      await signOutCloudSync();
      set({ cloudUser: null, cloudLastSyncedAt: null, cloudSyncError: null });
      get().pushToast({ message: 'Signed out of Cross-Device Cloud Sync.', tone: 'info' });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Sign-out failed.';
      set({ cloudSyncError: msg });
    }
  },

  syncCloudNow: async () => {
    const user = get().cloudUser || getActiveCloudSyncUser();
    if (!user?.emailVerified) return;
    set({ cloudSyncing: true, cloudSyncError: null });
    await Promise.all([cloudPrefsChannel.runNow(), cloudStatsChannel.runNow()]);
    set({ cloudSyncing: false });
  },

  boot: async () => {
    applyThemeToDocument(get().settings);
    installSyncLifecycle();
    answerOtherTabs();

    // Subscribe to Firebase Cloud Sync auth & live preference updates across Laptop <-> Android
    if (!cloudAuthUnsub) {
      cloudAuthUnsub = subscribeCloudAuth((user) => {
        set({
          cloudUser: user,
          cloudSyncError: null,
          ...(user ? { cloudPairingNeeded: false } : {}),
        });
        unsubscribeCloud();
        if (user?.emailVerified) {
          void get().syncCloudNow();
          subscribeCloud(user);
        } else {
          cloudPrefsChannel.stop();
          cloudStatsChannel.stop();
          if (user) {
            set({ cloudSyncError: 'Google has not confirmed the email address of this account, so nothing is synced.' });
          }
        }
      });
    }

    // Auto-complete local Windows/Android device pairing if redirected back with #cloud_sync_pair=...
    const incomingPairToken = consumeHashPairingToken();
    if (incomingPairToken) {
      set({ section: 'account' });
      void get().connectCloudSyncWithToken(incomingPairToken);
    } else if (
      typeof window !== 'undefined' &&
      new URLSearchParams(window.location.search).get('cloudSyncPair') === '1'
    ) {
      set({ section: 'account' });
    }

    // Parallelize preference + stats sync with the Reddit account sync. The IndexedDB mirror goes first,
    // in case localStorage was cleared.
    lastPullAt = Date.now();
    const syncPromise = readStatsFromIndexedDb()
      .then((idb) => absorbLedger(idb, { pushToCloud: true, pushToServer: !isNativeCapacitor() }))
      .catch(() => {})
      .then(pullFromServer)
      .then(() => {
        if (cloudReady()) return cloudStatsChannel.flush();
      });

    // Subscribe to background account subscription expansion (pages 2..N arriving after instant page 1)
    apiClient.onAccountUpdated((updated) => {
      get().hydrateAccount(updated);
    });

    // Non-blocking boot: start loading the feed immediately while prefs, stats, and account sync run in parallel!
    const place = isNativeCapacitor() ? null : parseAppPath(window.location.pathname);
    const feedPromise = place ? openAppPlace(place) : get().loadActiveFeed(false);
    const accountPromise = get()
      .syncAccount(false)
      .then(() => {
        const st = get();
        if (
          st.account.connected &&
          st.account.subscribedSubs.length > 0 &&
          st.activeFeedId === STARTER_FEEDS[0].id &&
          !place
        ) {
          set({ activeFeedId: 'reddit-home' });
          void get().loadActiveFeed(false);
        }
      });

    const copies = startKeeping(() => get().settings);

    await Promise.allSettled([feedPromise, syncPromise, accountPromise, copies]);

    // Extras wait until what the user is looking at has arrived
    window.setTimeout(() => {
      if (get().settings.keepSaved === 'all' && get().account.connected) void get().keepAllSaved();
      void get().checkCreatorNews();
    }, 6000);
    window.setInterval(() => {
      if (document.visibilityState === 'visible') void get().checkCreatorNews();
    }, 20 * 60_000);
  },

  setSection: (section) => {
    set({
      section,
      mobileSheetOpen: 'none',
      quickScrollOpen: false,
      rightMenuOpen: false,
      chromeHidden: false,
    });
    if (section === 'library') {
      get().loadLibraryTab(get().libraryTab, false);
    }
  },

  setLeftRailOpen: (open) => set({ leftRailOpen: open }),
  setBalancesDrawerOpen: (open) => {
    if (open && !get().balancesDrawerOpen) pushBrowserHistoryEntry();
    set({ balancesDrawerOpen: open });
  },
  setRightMenuOpen: (open) => {
    if (open && !get().rightMenuOpen) pushBrowserHistoryEntry();
    set({ rightMenuOpen: open, ...(open ? { chromeHidden: false } : {}) });
  },
  setChromeHidden: (hidden) => {
    if (get().chromeHidden !== hidden) set({ chromeHidden: hidden });
  },
  setCommandOpen: (open) => {
    if (open && !get().commandOpen) pushBrowserHistoryEntry();
    set((state) => ({
      commandOpen: open,
      commandSearchPreset: open ? state.commandSearchPreset : null,
    }));
  },
  setQuickScrollOpen: (open) => set({ quickScrollOpen: open }),
  openSearch: (preset) => {
    if (!get().commandOpen) pushBrowserHistoryEntry();
    set({
      commandOpen: true,
      commandSearchPreset: preset || null,
    });
  },
  openAddToFeedPicker: (sub) => {
    const clean = normalizeSubKey(sub);
    if (!clean) return;
    set({ feedPickerSub: clean });
  },
  closeAddToFeedPicker: () => set({ feedPickerSub: null }),
  clearPendingUserSearch: () => set({ pendingUserSearch: null }),

  toggleSavedSearch: (entry) => {
    const current = get().settings.savedSearches || [];
    const { items, saved } = toggleSavedSearchList(current, entry);
    get().updateSettings({ savedSearches: items });
    get().pushToast({
      message: saved ? `Saved search “${entry.query.trim()}”.` : `Removed saved search “${entry.query.trim()}”.`,
      tone: saved ? 'success' : 'info',
    });
    return saved;
  },

  removeSavedSearch: (id) => {
    const current = get().settings.savedSearches || [];
    const target = current.find((s) => s.id === id);
    const items = removeSavedSearchById(current, id);
    get().updateSettings({ savedSearches: items });
    if (target) {
      get().pushToast({ message: `Removed saved search “${target.query}”.`, tone: 'info' });
    }
  },

  runSavedSearch: async (entry) => {
    set({ commandOpen: false, mobileSheetOpen: 'none' });
    if (entry.scope === 'user' && entry.targetUser) {
      set({ pendingUserSearch: { username: entry.targetUser, query: entry.query } });
      get().expandUserProfileToPage(entry.targetUser);
      return;
    }
    await get().executeFullSearch({
      query: entry.query,
      scope: entry.scope === 'subreddit' || entry.scope === 'feed' ? entry.scope : 'reddit',
      targetSub: entry.targetSub,
      tab: entry.tab || 'posts',
      sort: entry.sort,
      timeWindow: entry.timeWindow,
      exact: entry.exact,
    });
  },

  refreshActiveSection: async () => {
    const st = get();
    if (st.section === 'feed') {
      await st.loadActiveFeed(true);
    } else if (st.section === 'search') {
      if (st.searchView.query.trim()) {
        await st.executeFullSearch({
          query: st.searchView.query,
          scope: st.searchView.scope,
          targetSub: st.searchView.targetSub,
          sort: st.searchView.sort,
          timeWindow: st.searchView.timeWindow,
          tab: st.searchView.activeTab,
        });
      }
    } else if (st.section === 'library') {
      await st.loadLibraryTab(st.libraryTab, false);
    } else if (st.section === 'account') {
      await st.syncAccount(true);
    } else if (st.section === 'user' || st.section === 'creators' || st.section === 'inbox') {
      if (typeof window !== 'undefined') window.dispatchEvent(new CustomEvent('viewer:refresh-section'));
    } else if (st.section === 'foryou') {
      await st.refreshSuggestions();
    }
  },

  clearCommandSearchPreset: () => set({ commandSearchPreset: null }),
  setShortcutsOpen: (open) => set({ shortcutsOpen: open }),
  setMobileSheetOpen: (sheet) => {
    if (sheet !== 'none' && get().mobileSheetOpen === 'none') pushBrowserHistoryEntry();
    set({ mobileSheetOpen: sheet });
  },

  executeFullSearch: async (opts) => {
    const rawTerm = opts.query.trim();
    if (!rawTerm) return;

    const st = get();
    const scope: SearchScope = opts.scope ?? st.searchView.scope ?? 'reddit';
    const targetSub = normalizeSubKey(opts.targetSub ?? st.searchView.targetSub ?? '');
    const sort: SearchSortOption = opts.sort ?? st.searchView.sort ?? 'relevance';
    const timeWindow: TimeWindow = opts.timeWindow ?? st.searchView.timeWindow ?? 'all';
    const activeTab: SearchResultTab = opts.tab ?? st.searchView.activeTab ?? 'posts';
    const previousSection = st.section === 'search' ? st.searchView.previousSection : st.section;
    if (opts.exact !== undefined && opts.exact !== st.settings.searchExact) {
      st.updateSettings({ searchExact: opts.exact });
    }

    st.addSearchHistory({
      query: rawTerm,
      kind: 'posts',
      ...(scope === 'subreddit' && targetSub ? { scopeSub: targetSub } : {}),
    });

    const nextNavStack =
      st.section !== 'search'
        ? pushNavEntry(st.navStack, captureCurrentNavEntry(st))
        : st.navStack;
    if (st.section !== 'search') pushBrowserHistoryEntry();

    set((state) => ({
      section: 'search',
      navStack: nextNavStack,
      commandOpen: false,
      commandSearchPreset: null,
      mobileSheetOpen: 'none',
      returnToSearch: false,
      searchView: {
        ...state.searchView,
        query: rawTerm,
        scope,
        targetSub,
        sort,
        timeWindow,
        activeTab,
        loading: true,
        loadingMore: false,
        after: null,
        visible: SEARCH_PAGE,
        failed: false,
        ...(rawTerm === state.searchView.query ? {} : { subreddits: [], users: [], subredditsAfter: null, usersAfter: null }),
        previousSection,
        hasSearched: true,
      },
    }));

    const scrollEl = document.getElementById('viewer-main-scroll');
    if (scrollEl) scrollEl.scrollTop = 0;

    await searchEngine.start();
  },

  loadMoreSearchResults: () => searchEngine.more(),
  warmSearch: (query, scope, targetSub) => searchEngine.warm(query, scope, normalizeSubKey(targetSub || '')),

  loadMoreSearchCommunities: async () => {
    const st = get();
    const sv = st.searchView;
    if (!sv.subredditsAfter || sv.loading || sv.loadingMore || !sv.query.trim()) return;
    set((state) => ({ searchView: { ...state.searchView, loadingMore: true } }));
    try {
      const res = await apiClient.searchSubreddits(
        sv.query.replace(/^\/?r\//i, ''),
        true,
        sv.subredditsAfter,
        100,
      );
      set((state) => {
        const seen = new Set(state.searchView.subreddits.map((s) => s.name.toLowerCase()));
        return {
          searchView: {
            ...state.searchView,
            subreddits: [
              ...state.searchView.subreddits,
              ...(res.subreddits || []).filter((s) => !seen.has(s.name.toLowerCase())),
            ],
            subredditsAfter: res.after || null,
            loadingMore: false,
          },
        };
      });
    } catch {
      set((state) => ({ searchView: { ...state.searchView, loadingMore: false } }));
    }
  },

  loadMoreSearchUsers: async () => {
    const st = get();
    const sv = st.searchView;
    if (!sv.usersAfter || sv.loading || sv.loadingMore || !sv.query.trim()) return;
    set((state) => ({ searchView: { ...state.searchView, loadingMore: true } }));
    try {
      const res = await apiClient.searchUsers(
        sv.query.replace(/^\/?u\//i, ''),
        true,
        sv.usersAfter,
        100,
      );
      set((state) => {
        const seen = new Set(state.searchView.users.map((u) => u.name.toLowerCase()));
        return {
          searchView: {
            ...state.searchView,
            users: [
              ...state.searchView.users,
              ...(res.users || []).filter((u) => !seen.has(u.name.toLowerCase())),
            ],
            usersAfter: res.after || null,
            loadingMore: false,
          },
        };
      });
    } catch {
      set((state) => ({ searchView: { ...state.searchView, loadingMore: false } }));
    }
  },

  setSearchTab: (tab) =>
    set((state) => ({
      searchView: { ...state.searchView, activeTab: tab },
    })),

  setSearchMediaFilter: (filter) =>
    set((state) => ({
      searchView: { ...state.searchView, mediaFilter: filter },
    })),

  closeSearchView: () => {
    if (get().navStack.length > 0) {
      get().navigateBack();
      return;
    }
    set((state) => ({
      section: state.searchView.previousSection === 'search' ? 'feed' : state.searchView.previousSection,
      returnToSearch: false,
    }));
  },

  hydrateAccount: (info) => {
    set((state) => {
      const reconciledSubs = reconcileSubscriptions(info.subscribedSubs, state.outbox);
      const reconciledFeeds = info.connected
        ? reconcileMultireddits(state.feeds, info.multireddits)
        : state.feeds.filter((f) => f.kind !== 'multi');
      const redditFollowed = Array.isArray(info.followedUsers) ? info.followedUsers : [];
      // Reddit's list can lag behind an unfollow. Only a name that is new there undoes it.
      const knownOnReddit = new Set((state.account.followedUsers || []).map((u) => u.trim().toLowerCase()));
      const stillFollowed = redditFollowed.filter((u) => {
        const k = u.trim().toLowerCase();
        return !(prefsTracker.isDeleted('follow', k) && knownOnReddit.has(k));
      });
      const mergedFollowedMap = new Map<string, string>();
      for (const u of [...stillFollowed, ...state.followedUsers]) {
        const k = u.trim().toLowerCase();
        if (k && !mergedFollowedMap.has(k)) mergedFollowedMap.set(k, u.trim());
      }
      const nextAccount: AccountInfo = {
        ...info,
        subscribedSubs: reconciledSubs,
        followedUsers: redditFollowed,
      };
      saveLocalAccountSnapshot(nextAccount.connected ? nextAccount : null);
      return {
        account: nextAccount,
        feeds: reconciledFeeds,
        followedUsers: Array.from(mergedFollowedMap.values()),
        syncingAccount: false,
      };
    });
  },

  syncAccount: async (forceRefresh = false) => {
    set({ syncingAccount: true });
    try {
      const info = forceRefresh
        ? await apiClient.refreshAccountSync()
        : await apiClient.getAuthStatus();
      get().hydrateAccount(info);
    } catch {
      set({ syncingAccount: false });
    }
  },

  logoutAccount: async () => {
    try {
      await apiClient.logout();
    } catch {
      // ignore
    }
    saveLocalAccountSnapshot(null);
    feedMemoryCache.clear();
    void clearSavedFeeds();
    // IMPORTANT: Never touch or reset activityStats when disconnecting an account!
    set((state) => ({
      account: {
        ...state.account,
        connected: false,
        username: null,
        scope: [],
        inboxCount: 0,
        subscribedSubs: [],
        followedUsers: [],
        multireddits: [],
        authMode: 'anonymous',
      },
      feeds: state.feeds.filter((f) => f.kind !== 'multi'),
      activeFeedId:
        state.activeFeedId === 'reddit-home' || state.activeFeedId.startsWith('multi-')
          ? STARTER_FEEDS[0].id
          : state.activeFeedId,
      libraryItems: { saved: [], upvoted: [], downvoted: [], hidden: [] },
    }));
    get().pushToast({ message: 'Signed out of Reddit. Your local stats & preferences remain intact.', tone: 'info' });
    await get().loadActiveFeed(true);
  },

  selectFeed: async (feedId) => {
    const st = get();
    const feedName =
      feedId === 'reddit-home'
        ? 'Home'
        : feedId === 'global-popular'
          ? 'r/popular'
          : feedId === 'global-all'
            ? 'r/all'
            : st.feeds.find((f) => f.id === feedId)?.name || feedId;
    const resolvedSort = resolveDefaultSort(feedSortScope(feedId), st.settings);
    set((state) => ({
      section: 'feed',
      activeFeedId: feedId,
      activeSubreddit: null,
      activeSubredditAbout: null,
      activeFlairFilters: [],
      subFilter: null,
      sortMode: resolvedSort.sort,
      timeWindow: resolvedSort.timeWindow,
      visibleCount: INITIAL_VISIBLE_COUNT,
      lockedOrderIds: [],
      sweptReadIds: new Set<string>(),
      windowAnchor: null,
      anchorClimbActive: false,
      mobileSheetOpen: 'none',
      navStack: [],
      activeUserPage: null,
      workspaceFeedIds: {
        ...state.workspaceFeedIds,
        [state.activeWorkspace]: feedId,
      },
    }));
    get().recordFeedVisit(feedId, feedName);
    persistLightweightPrefs(get(), false);
    await get().loadActiveFeed(false);
  },

  openSubreddit: async (sub, opts) => {
    const clean = normalizeSubKey(sub);
    if (!clean) return;
    const st = get();
    const isSameSub = st.section === 'feed' && st.activeSubreddit === clean;
    const nextNavStack = isSameSub
      ? st.navStack
      : pushNavEntry(st.navStack, captureCurrentNavEntry(st, st.activeCommentsPost));
    if (!isSameSub) pushBrowserHistoryEntry();

    // Restore remembered per-subreddit sort if enabled, otherwise apply Subreddit default sort
    const remembered = st.settings.rememberSortPerSub ? st.sortBySubreddit[clean] : undefined;
    const resolvedSort = resolveDefaultSort('subreddit', st.settings, remembered);

    set({
      section: 'feed',
      activeSubreddit: clean,
      activeSubredditAbout: subAboutCache.get(clean) || null,
      activeFlairFilters: [],
      subFilter: null,
      sortMode: resolvedSort.sort,
      timeWindow: resolvedSort.timeWindow,
      visibleCount: INITIAL_VISIBLE_COUNT,
      lockedOrderIds: [],
      sweptReadIds: new Set<string>(),
      windowAnchor: null,
      anchorClimbActive: false,
      commandOpen: false,
      mobileSheetOpen: 'none',
      activeCommentsPost: null,
      activeProfileUser: null,
      reelContext: null,
      navStack: nextNavStack,
      returnToSearch: Boolean(opts?.fromSearch),
    });

    const scrollEl = typeof document !== 'undefined' ? document.getElementById('viewer-main-scroll') : null;
    if (scrollEl) scrollEl.scrollTop = 0;

    apiClient
      .fetchSubredditAbout(clean)
      .then((about) => {
        if (about) subAboutCache.set(clean, about);
        if (get().activeSubreddit === clean) {
          set({ activeSubredditAbout: about });
        }
        get().recordSubVisit(clean, Boolean(about?.over18));
      })
      .catch(() => {
        get().recordSubVisit(clean, false);
      });

    await get().loadActiveFeed(false);
  },

  openRandomSubreddit: async (mode: RandomSubMode = 'subscribed') => {
    const st = get();
    const currentSub = st.activeSubreddit ? normalizeSubKey(st.activeSubreddit) : undefined;

    if (mode === 'multireddit') {
      const activeFeed = st.feeds.find((f) => f.id === st.activeFeedId);
      const rawPool = Array.from(
        new Set((activeFeed?.subreddits || []).map(normalizeSubKey).filter(Boolean)),
      );
      const pool = currentSub && rawPool.length > 1 ? rawPool.filter((s) => s !== currentSub) : rawPool;
      if (pool.length === 0) {
        get().pushToast({ message: 'Select a multireddit or custom feed first.', tone: 'info' });
        return;
      }
      const pick = pool[Math.floor(Math.random() * pool.length)];
      if (pick.startsWith('u_')) {
        get().expandUserProfileToPage(pick.slice(2));
        get().pushToast({ message: `Random from ${activeFeed?.name || 'feed'} → u/${pick.slice(2)}`, tone: 'info' });
      } else {
        await get().openSubreddit(pick);
        get().pushToast({ message: `Random from ${activeFeed?.name || 'feed'} → r/${pick}`, tone: 'info' });
      }
      return;
    }

    if (mode === 'subscribed') {
      const rawPool = Array.from(
        new Set(
          [
            ...st.account.subscribedSubs,
            ...st.feeds.flatMap((f) => f.subreddits),
            ...RANDOM_DISCOVERY_SUBS,
          ]
            .map(normalizeSubKey)
            .filter(Boolean),
        ),
      );
      const pool = currentSub ? rawPool.filter((s) => s !== currentSub) : rawPool;
      if (pool.length === 0) return;
      const pick = pool[Math.floor(Math.random() * pool.length)];
      await get().openSubreddit(pick);
      get().pushToast({ message: `Random Subscribed → r/${pick}`, tone: 'info' });
      return;
    }

    const isNsfw = mode === 'nsfw';
    try {
      const res = await apiClient.fetchRandomSubreddit(isNsfw, currentSub);
      if (res?.subreddit) {
        if (isNsfw && get().settings.nsfwMode === 'hide') {
          get().updateSettings({ nsfwMode: 'blur' });
        }
        await get().openSubreddit(res.subreddit);
        get().pushToast({
          message: isNsfw ? `Random NSFW → r/${res.subreddit}` : `Random Sub → r/${res.subreddit}`,
          tone: 'info',
        });
      }
    } catch {
      get().pushToast({ message: 'Could not pick a random subreddit right now.', tone: 'error' });
    }
  },

  setFlairFilters: (flairs) => set({ activeFlairFilters: flairs, ...FRESH_FILTER }),
  toggleFlairFilter: (flair) => {
    const key = flairKey(flair);
    const current = get().activeFlairFilters;
    const without = current.filter((f) => flairKey(f) !== key);
    get().setFlairFilters(without.length < current.length ? without : [...current, flair]);
  },
  loadSubFlairs: async (sub) => {
    if (get().subFlairs[sub] || sub === 'popular' || sub === 'all' || sub.startsWith('u_')) return;
    const flairs = await apiClient.fetchSubFlairs(sub).catch(() => null);
    if (flairs) set((st) => ({ subFlairs: { ...st.subFlairs, [sub]: flairs } }));
  },
  setNsfwFilter: (filter) => set({ nsfwFilter: filter, ...FRESH_FILTER }),

  setSortMode: async (sort) => {
    const st = get();
    const nextSortBySub =
      st.settings.rememberSortPerSub && st.activeSubreddit
        ? {
            ...st.sortBySubreddit,
            [st.activeSubreddit]: { sort: sort, timeWindow: st.timeWindow },
          }
        : st.sortBySubreddit;
    set({
      sortMode: sort,
      visibleCount: INITIAL_VISIBLE_COUNT,
      lockedOrderIds: [],
      windowAnchor: null,
      anchorClimbActive: false,
      sortBySubreddit: nextSortBySub,
    });
    if (st.settings.rememberSortPerSub && st.activeSubreddit) {
      persistLightweightPrefs(get());
    }
    await get().loadActiveFeed(false);
  },

  setTimeWindow: async (t) => {
    const st = get();
    let capturedAnchor: WindowAnchor | null = null;
    if (
      st.settings.enableReverseScroll &&
      st.sortMode === 'top' &&
      isWiderTimeWindow(st.timeWindow, t)
    ) {
      const currentRanked = st.getRankedFeedPosts();
      // Always capture the canonical #1 (highest-ranked) post of the narrower window,
      // which is at the end when reverseOrder is already active and at index 0 otherwise.
      const topPost =
        st.reverseOrder && currentRanked.length > 0
          ? currentRanked[currentRanked.length - 1]
          : currentRanked[0];
      if (topPost) {
        capturedAnchor = {
          postId: topPost.id,
          fullName: topPost.fullName,
          score: topPost.score,
          createdUtc: topPost.createdUtc,
          fromWindow: st.timeWindow,
          toWindow: t,
        };
      }
    }

    const nextSortBySub =
      st.settings.rememberSortPerSub && st.activeSubreddit
        ? {
            ...st.sortBySubreddit,
            [st.activeSubreddit]: { sort: st.sortMode, timeWindow: t },
          }
        : st.sortBySubreddit;

    set({
      timeWindow: t,
      visibleCount: INITIAL_VISIBLE_COUNT,
      lockedOrderIds: [],
      windowAnchor: capturedAnchor,
      anchorClimbActive: Boolean(capturedAnchor && st.reverseOrder),
      sortBySubreddit: nextSortBySub,
    });
    if (st.settings.rememberSortPerSub && st.activeSubreddit) {
      persistLightweightPrefs(get());
    }
    await get().loadActiveFeed(false);

    // If Reverse Scroll is already active on a widened Top window, position viewport cleanly onto the anchor post
    const afterLoad = get();
    if (afterLoad.reverseOrder && afterLoad.anchorClimbActive && afterLoad.windowAnchor) {
      const rev = afterLoad.getRankedFeedPosts();
      const anchorIdx = findWindowAnchorIndexInReversed(rev, afterLoad.windowAnchor);
      if (anchorIdx >= 0 && rev[anchorIdx]) {
        const needed = Math.max(INITIAL_VISIBLE_COUNT, rev.length - anchorIdx + 20);
        set({
          visibleCount: Math.min(rev.length, needed),
          pendingScrollAnchor: { postId: rev[anchorIdx].id, topOffset: 16 },
        });
      }
    }
  },

  setAlgorithm: (algo) => {
    const prev = get();
    const seedKey = makeSeedKey(prev.activeFeedId, prev.activeSubreddit, algo);
    const nextSeeds = { ...prev.algorithmSeeds };
    if (!nextSeeds[seedKey]) {
      nextSeeds[seedKey] = generateFreshSeed();
      saveAlgoSeeds(nextSeeds);
    }
    const isMultiSubFeed = !prev.activeSubreddit && prev.getActiveSubreddits().length > 1;
    const rawToggled = (prev.algorithm === 'raw') !== (algo === 'raw');
    const needsReload = isMultiSubFeed && rawToggled;
    set({
      algorithm: algo,
      algorithmSeeds: nextSeeds,
      lockedOrderIds: [],
      visibleCount: INITIAL_VISIBLE_COUNT,
    });
    if (needsReload) {
      void get().loadActiveFeed(false);
    }
  },

  resetAlgorithmOrder: async () => {
    const st = get();
    const seedKey = makeSeedKey(st.activeFeedId, st.activeSubreddit, st.algorithm);
    const nextSeed = generateFreshSeed();
    const nextSeeds = { ...st.algorithmSeeds, [seedKey]: nextSeed };
    saveAlgoSeeds(nextSeeds);
    for (const k of Array.from(feedMemoryCache.keys())) {
      if (k.startsWith(`${st.activeSubreddit ? `r/${st.activeSubreddit}` : st.activeFeedId}|`)) {
        feedMemoryCache.delete(k);
      }
    }
    set({
      algorithmSeeds: nextSeeds,
      lockedOrderIds: [],
      visibleCount: INITIAL_VISIBLE_COUNT,
    });
    const scrollEl = typeof document !== 'undefined' ? document.getElementById('viewer-main-scroll') : null;
    if (scrollEl) scrollEl.scrollTop = 0;
    await get().loadActiveFeed(true);
    get().pushToast({ message: 'Shuffled a fresh random order.', tone: 'info' });
  },

  setMediaFilter: (filter) =>
    set({
      mediaFilter: filter,
      ...FRESH_FILTER,
    }),
  setHasSoundOnly: (on) => set({ hasSoundOnly: on, ...FRESH_FILTER }),
  setDurationFilter: (dur) => set({ durationFilter: dur, ...FRESH_FILTER }),
  setInlineQuery: (q) =>
    set({
      inlineQuery: q,
      ...FRESH_FILTER,
    }),
  setExcludeWords: (words) => set({ excludeWords: words, ...FRESH_FILTER }),
  setMinScore: (score) => set({ minScore: Math.max(0, score), ...FRESH_FILTER }),
  setFilterBarOpen: (open) => set({ filterBarOpen: open }),
  clearAllFilters: () =>
    set({
      inlineQuery: '',
      excludeWords: '',
      minScore: 0,
      mediaFilter: 'all',
      hasSoundOnly: false,
      durationFilter: 'all',
      activeFlairFilters: [],
      nsfwFilter: 'all',
      subFilter: null,
      ...FRESH_FILTER,
    }),

  applyTopAllTimeStandard: async () => {
    const st = get();
    const needsReload = st.sortMode !== 'top' || st.timeWindow !== 'all';
    set({
      sortMode: 'top',
      timeWindow: 'all',
      algorithm: 'raw',
      lockedOrderIds: [],
      windowAnchor: null,
      anchorClimbActive: false,
      visibleCount: INITIAL_VISIBLE_COUNT,
    });
    if (st.activeSubreddit && st.settings.rememberSortPerSub) {
      const key = normalizeSubKey(st.activeSubreddit);
      set((state) => ({
        sortBySubreddit: {
          ...state.sortBySubreddit,
          [key]: { sort: 'top', timeWindow: 'all', algorithm: 'raw' },
        },
      }));
      persistLightweightPrefs(get());
    }
    if (needsReload) {
      await get().loadActiveFeed(false);
    }
    get().pushToast({ message: 'Sorted by Top · All Time (No Balancing).', tone: 'info' });
  },

  toggleReverseOrder: () => {
    const anchor = captureVisiblePostAnchor();
    set((state) => {
      const nextReverse = !state.reverseOrder;
      return {
        reverseOrder: nextReverse,
        anchorClimbActive: nextReverse ? Boolean(state.windowAnchor) : false,
        lockedOrderIds: [],
      };
    });

    if (anchor.postId) {
      const st = get();
      if (st.section === 'feed') {
        const nextRankedIds = st.getRankedFeedPosts().map((p) => p.id);
        const nextVisible = computeVisibleCountForAnchor(
          nextRankedIds,
          anchor.postId,
          st.visibleCount,
          16,
          st.reverseOrder,
        );
        set({
          visibleCount: nextVisible,
          pendingScrollAnchor: { postId: anchor.postId, topOffset: anchor.topOffset },
        });
      } else {
        set({
          pendingScrollAnchor: { postId: anchor.postId, topOffset: anchor.topOffset },
        });
      }
    }

    const nowRev = get().reverseOrder;
    get().pushToast({
      message: nowRev
        ? 'Reverse scroll active — kept your current post in place.'
        : 'Restored normal scroll order — kept your current post in place.',
      tone: 'info',
    });
  },

  activateWindowAnchorClimb: () => {
    const anchor = get().windowAnchor;
    if (!anchor) return;
    set({
      reverseOrder: true,
      anchorClimbActive: true,
      lockedOrderIds: [],
    });
    const st = get();
    const rev = st.getRankedFeedPosts();
    const anchorIdx = findWindowAnchorIndexInReversed(rev, anchor);
    if (anchorIdx >= 0 && rev[anchorIdx]) {
      const needed = Math.max(st.visibleCount, rev.length - anchorIdx + 20);
      set({
        visibleCount: Math.min(rev.length, needed),
        pendingScrollAnchor: { postId: rev[anchorIdx].id, topOffset: 16 },
      });
    }
    get().pushToast({
      message: `Positioned at Top·${anchor.fromWindow} #1 — scroll down to climb to Top·${anchor.toWindow} #1, or up for more.`,
      tone: 'info',
    });
  },

  dismissWindowAnchor: () => set({ windowAnchor: null, anchorClimbActive: false }),

  sweepReadPostsInPlace: () => {
    const st = get();
    const anchor = captureVisiblePostAnchor({ preferUnread: true, readPostIds: st.readPostIds });
    return st.sweepReadPosts(anchor.postId, anchor.topOffset);
  },

  sweepReadPosts: (anchorPostId = null, anchorTopOffset = 0) => {
    const st = get();
    let candidateIds: string[] = [];
    if (st.section === 'feed') {
      candidateIds = st.getRankedFeedPosts().map((p) => p.id);
    } else if (st.section === 'library') {
      if (st.libraryTab === 'read') {
        get().pushToast({ message: 'Read History shows your read posts.', tone: 'info' });
        return 0;
      }
      candidateIds = (st.libraryItems[st.libraryTab] || [])
        .map((fn) => st.entities[fn]?.id)
        .filter((id): id is string => Boolean(id));
    } else if (st.section === 'search') {
      candidateIds = st.searchView.posts.map((p) => p.id);
    } else if (typeof document !== 'undefined') {
      const scrollEl = document.getElementById('viewer-main-scroll');
      if (scrollEl) {
        candidateIds = Array.from(scrollEl.querySelectorAll<HTMLElement>('[data-post-id]'))
          .map((el) => el.dataset.postId || '')
          .filter(Boolean);
      }
    }
    const toSweep = Array.from(
      new Set(candidateIds.filter((id) => st.readPostIds.has(id) && !st.sweptReadIds.has(id))),
    );
    if (toSweep.length === 0) {
      get().pushToast({ message: 'No read posts currently in view.', tone: 'info' });
      return 0;
    }
    const nextSwept = new Set(st.sweptReadIds);
    toSweep.forEach((id) => nextSwept.add(id));
    set({
      sweptReadIds: nextSwept,
      readSweepSnapshot: {
        ids: toSweep,
        anchorPostId,
        anchorTopOffset,
      },
      pendingScrollAnchor: anchorPostId ? { postId: anchorPostId, topOffset: anchorTopOffset } : null,
    });
    get().pushToast({
      message: `Hid ${toSweep.length} read post${toSweep.length === 1 ? '' : 's'}.`,
      tone: 'info',
      undoLabel: 'Undo in place',
      undoAction: () => {
        // Capture the user's CURRENT visible post right at the moment they press Undo!
        const scrollEl = document.getElementById('viewer-main-scroll');
        let curAnchorId: string | null = null;
        let curOffset = 0;
        if (scrollEl) {
          const containerTop = scrollEl.getBoundingClientRect().top;
          const cards = scrollEl.querySelectorAll<HTMLElement>('[data-post-id]');
          for (const card of Array.from(cards)) {
            const rect = card.getBoundingClientRect();
            if (rect.bottom > containerTop + 40) {
              curAnchorId = card.dataset.postId || null;
              curOffset = rect.top - containerTop;
              break;
            }
          }
        }
        get().undoReadSweep(curAnchorId, curOffset);
      },
    });
    return toSweep.length;
  },

  undoReadSweep: (currentAnchorPostId = null, currentAnchorTopOffset = 0) => {
    const snap = get().readSweepSnapshot;
    if (!snap) return;
    set((state) => {
      const nextSwept = new Set(state.sweptReadIds);
      snap.ids.forEach((id) => nextSwept.delete(id));
      const anchorId = currentAnchorPostId || snap.anchorPostId;
      const offset = currentAnchorPostId ? currentAnchorTopOffset : snap.anchorTopOffset;
      return {
        sweptReadIds: nextSwept,
        readSweepSnapshot: null,
        pendingScrollAnchor: anchorId ? { postId: anchorId, topOffset: offset } : null,
      };
    });
  },

  clearPendingScrollAnchor: () => set({ pendingScrollAnchor: null }),

  togglePanic: (explicit) => {
    const next = explicit ?? !get().panicActive;
    if (next && typeof document !== 'undefined') {
      document.querySelectorAll('video, audio').forEach((el) => {
        try {
          const media = el as HTMLMediaElement;
          media.pause();
          media.muted = true;
        } catch {
          // ignore
        }
      });
    }
    set({
      panicActive: next,
      lazyPaused: next ? true : get().lazyPaused,
    });
  },

  setIncognitoMode: (on) => {
    set({ incognitoMode: on });
    get().pushToast({
      message: on
        ? 'Incognito on — history & stats paused.'
        : 'Incognito off — normal tracking resumed.',
      tone: 'info',
    });
  },

  setPrivacyBlurred: (blurred) => set({ privacyBlurred: blurred }),

  lockWithPin: () => {
    if (!get().settings.pinHash) return;
    set({ pinLocked: true });
  },

  unlockWithPin: async (pin) => {
    const expected = get().settings.pinHash;
    if (!expected) {
      set({ pinLocked: false });
      return true;
    }
    const candidate = await hashPinCode(pin);
    if (candidate === expected) {
      set({ pinLocked: false });
      return true;
    }
    return false;
  },

  setPinCode: async (pin) => {
    const hashed = await hashPinCode(pin);
    get().updateSettings({ enablePinLock: true, pinHash: hashed });
    get().pushToast({ message: 'Local PIN lock enabled.', tone: 'success' });
  },

  clearPinCode: () => {
    get().updateSettings({ enablePinLock: false, pinHash: '' });
    set({ pinLocked: false });
    get().pushToast({ message: 'PIN lock removed.', tone: 'info' });
  },

  setWorkspace: async (ws) => {
    const st = get();
    if (st.activeWorkspace === ws) return;
    const savedFeedIds: Record<WorkspaceId, string> = {
      ...st.workspaceFeedIds,
      [st.activeWorkspace]: st.activeFeedId,
    };
    const nextFeedId = savedFeedIds[ws] || (ws === 'after-hours' ? 'global-all' : STARTER_FEEDS[0].id);
    const nextNsfwMode = ws === 'after-hours' ? 'show' : st.settings.nsfwMode === 'show' ? 'blur' : st.settings.nsfwMode;
    set({
      activeWorkspace: ws,
      workspaceFeedIds: savedFeedIds,
      activeFeedId: nextFeedId,
      activeSubreddit: null,
      activeSubredditAbout: null,
      section: 'feed',
      lockedOrderIds: [],
      visibleCount: INITIAL_VISIBLE_COUNT,
      settings: { ...st.settings, nsfwMode: nextNsfwMode },
    });
    persistLightweightPrefs(get());
    get().pushToast({
      message: ws === 'after-hours' ? 'Switched to After-Hours Workspace' : 'Switched to Main Workspace',
      tone: 'info',
    });
    await get().loadActiveFeed(false);
  },

  setGlobalVideoMuted: (muted) => set({ globalVideoMuted: muted }),

  pumpFilteredPosts: async (opts) => {
    const st = get();
    const criteria = filterCriteriaOf(st);
    const canSearch = buildFilterSupplementQuery(criteria) !== null;
    if (!hasActivePostFilter(criteria) || st.filterScanning || (st.loadingFeed && !canSearch)) return;

    const isNativeHome = !st.activeSubreddit && st.activeFeedId === 'reddit-home';
    const homeFullSubs = isNativeHome
      ? Array.from(
          new Set(
            [
              ...st.account.subscribedSubs,
              ...st.followedUsers.map((u) => `u_${u}`),
            ]
              .map(normalizeSubKey)
              .filter(Boolean),
          ),
        )
      : [];
    const activeSubs = isNativeHome && homeFullSubs.length > 0
      ? homeFullSubs
      : st.getActiveSubreddits().map(normalizeSubKey);
    const isTrulyGlobal =
      !st.activeSubreddit &&
      (st.activeFeedId === 'global-popular' || st.activeFeedId === 'global-all');
    const allowedSet = !isTrulyGlobal && activeSubs.length > 0 ? new Set(activeSubs) : null;

    const scopeKey = filterScopeKey(st);
    const targetCount = opts?.forceMore
      ? st.getRankedFeedPosts().length + 12
      : Math.max(12, st.visibleCount);

    set({ filterScanning: true });
    try {
      const supplementQuery = buildFilterSupplementQuery(criteria);

      // Without anything to search for, matches can only come from more pages of the feed
      let rounds = 0;
      const maxRounds = supplementQuery ? 0 : opts?.forceMore ? 2 : 3;
      while (rounds < maxRounds) {
        const cur = get();
        if (cur.getRankedFeedPosts().length >= targetCount) break;
        const hasMorePages =
          cur.pendingSubs.length > 0 ||
          (isNativeHome
            ? Boolean(cur.homeAfterCursor)
            : cur.getActiveSubreddits()
                .map(normalizeSubKey)
                .some((s) => !cur.exhaustedSubs.has(s) && Boolean(cur.cursorsBySub[s])));
        if (!hasMorePages) break;
        await get().loadMorePosts();
        rounds += 1;
      }

      // Phase 2: Fast strictly-scoped search supplementation (NEVER leaks unsubscribed subs on Home!)
      const afterPump = get();
      if (
        supplementQuery &&
        (afterPump.getRankedFeedPosts().length < targetCount || opts?.forceMore)
      ) {
        const sameKey = afterPump.filterSupplementKey === scopeKey;
        const afterCursor = sameKey ? afterPump.filterSupplementAfter : null;

        if (!sameKey || afterCursor !== null || afterPump.filterSupplementIds.length === 0) {
          let incoming: RedditPost[] = [];
          let nextAfter: string | null = null;

          if (afterPump.activeSubreddit) {
            const res = await apiClient.searchPosts({
              q: supplementQuery,
              subs: [normalizeSubKey(afterPump.activeSubreddit)],
              sort: mapFeedSortToSearchSort(afterPump.sortMode),
              t: afterPump.sortMode === 'top' ? afterPump.timeWindow : 'all',
              after: afterCursor,
              nsfw: afterPump.settings.nsfwMode !== 'hide',
            });
            incoming = res.posts || [];
            nextAfter = res.after || null;
          } else if (isTrulyGlobal) {
            const res = await apiClient.searchPosts({
              q: supplementQuery,
              subs: [],
              sort: mapFeedSortToSearchSort(afterPump.sortMode),
              t: afterPump.sortMode === 'top' ? afterPump.timeWindow : 'all',
              after: afterCursor,
              nsfw: afterPump.settings.nsfwMode !== 'hide',
            });
            incoming = res.posts || [];
            nextAfter = res.after || null;
          } else if (activeSubs.length > 0) {
            // Strictly scope to subscribed subs / active multireddit subs in fast parallel batches!
            const qLower = st.inlineQuery.trim().toLowerCase();
            const prioritized = qLower
              ? [
                  ...activeSubs.filter((s) => s.includes(qLower)),
                  ...activeSubs.filter((s) => !s.includes(qLower)),
                ]
              : activeSubs;
            const chunks: string[][] = [];
            for (let i = 0; i < prioritized.length; i += 40) {
              chunks.push(prioritized.slice(i, i + 40));
            }
            const startChunk = sameKey && afterCursor?.startsWith('chunk:')
              ? Number(afterCursor.slice(6)) || 0
              : 0;
            const batchSlice = chunks.slice(startChunk, startChunk + 4);
            const responses = await Promise.all(
              batchSlice.map((chunk) =>
                apiClient
                  .searchPosts({
                    q: supplementQuery,
                    subs: chunk,
                    sort: mapFeedSortToSearchSort(afterPump.sortMode),
                    t: afterPump.sortMode === 'top' ? afterPump.timeWindow : 'all',
                    nsfw: afterPump.settings.nsfwMode !== 'hide',
                  })
                  .catch(() => ({ posts: [] as RedditPost[], after: null })),
              ),
            );
            for (const r of responses) {
              for (const p of r.posts || []) {
                if (!allowedSet || allowedSet.has(normalizeSubKey(p.subreddit))) {
                  incoming.push(p);
                }
              }
            }
            const nextChunkIdx = startChunk + batchSlice.length;
            nextAfter = nextChunkIdx < chunks.length ? `chunk:${nextChunkIdx}` : null;
          }

          set((state) => {
            const nextEntities = { ...state.entities };
            const prevIds = state.filterSupplementKey === scopeKey ? state.filterSupplementIds : [];
            const seen = new Set(prevIds);
            const added: string[] = [];
            for (const p of incoming) {
              if (allowedSet && !allowedSet.has(normalizeSubKey(p.subreddit))) continue;
              nextEntities[p.fullName] = reconcilePostEntity(
                p,
                nextEntities[p.fullName],
                state.outbox,
              );
              if (!seen.has(p.fullName)) {
                seen.add(p.fullName);
                added.push(p.fullName);
              }
            }
            return {
              entities: nextEntities,
              filterSupplementIds: [...prevIds, ...added],
              filterSupplementAfter: nextAfter,
              filterSupplementKey: scopeKey,
            };
          });
        }
      }

      // Nothing left to search: read the feed itself further
      const searched = get();
      const plan = planFeed(searched);
      if (
        plan &&
        supplementQuery &&
        searched.filterSupplementAfter === null &&
        !searched.loadingFeed &&
        searched.getRankedFeedPosts().length < targetCount
      ) {
        const reqId = feedRequestSeq;
        await deepenFeed(plan, () => reqId === feedRequestSeq, targetCount, true);
      }
    } catch {
      // Keep already matched feed posts intact if background scan hits a network/rate error
    } finally {
      set({ filterScanning: false });
    }
    // The filter was changed while this ran, so look for the new one's matches
    if (filterScopeKey(get()) !== scopeKey) await get().pumpFilteredPosts();
  },

  setSubFilter: (sub) => set({ subFilter: sub }),

  getActiveSubreddits: () => {
    const st = get();
    return memoActiveSubs(
      [st.activeFeedId, st.activeSubreddit, st.feeds, st.account.subscribedSubs, st.followedUsers],
      () => subsOfFeed(st, st.activeFeedId, st.activeSubreddit),
    );
  },

  undo: async () => {},
  redo: async () => {},
  undoLabel: null,
  redoLabel: null,
  runWithoutUndo: (action) => void action(),

  selection: null,
  setSelecting: (on, first) => {
    if (on === Boolean(get().selection)) return;
    lastPicked = first?.fullName || null;
    if (on) pushBrowserHistoryEntry();
    set({ selection: on ? (first ? { [first.fullName]: first } : {}) : null, rightMenuOpen: false });
  },
  toggleSelected: (post, range = false) => {
    const { selection } = get();
    if (!selection) return;
    const next = { ...selection };
    const list = range && lastPicked ? postsOnScreen() : [];
    const from = list.findIndex((p) => p.fullName === lastPicked);
    const to = list.findIndex((p) => p.fullName === post.fullName);
    if (from >= 0 && to >= 0) {
      for (const p of list.slice(Math.min(from, to), Math.max(from, to) + 1)) next[p.fullName] = p;
    } else if (next[post.fullName]) delete next[post.fullName];
    else next[post.fullName] = post;
    lastPicked = post.fullName;
    set({ selection: next });
  },
  selectAll: () => {
    const st = get();
    if (!st.selection) return;
    // In a feed much more is loaded than shown. Nothing is picked that was not on the page
    const list = st.section === 'feed' ? postsOnScreen().slice(0, st.visibleCount) : postsOnScreen();
    set({ selection: Object.fromEntries(list.map((p) => [p.fullName, p])) });
  },

  setPostsFlag: async (kind, posts, on) => {
    const key = kind === 'save' ? 'saved' : 'hidden';
    const now = Date.now();
    const list = posts
      .filter((p) => !p.origin)
      .map((p) => get().entities[p.fullName] || originalOf(p))
      .filter((p) => Boolean(p[key]) !== on);
    if (list.length === 0) return;
    const jobs = list.map((post) => ({
      post,
      mutation: {
        id: `${kind}_${post.fullName}_${now}`, type: kind, targetFullName: post.fullName, payload: { [kind]: on }, createdAt: now, attempts: 0,
      } as OutboxMutation,
    }));
    const mark = (these: RedditPost[], value: boolean) => (st: ViewerStoreState) => {
      const entities = { ...st.entities };
      for (const p of these) entities[p.fullName] = { ...(entities[p.fullName] || originalOf(p)), [key]: value };
      return entities;
    };
    set((st) => ({
      entities: mark(list, on)(st),
      ...(kind === 'save' && on
        ? { savedAtByPost: { ...st.savedAtByPost, ...Object.fromEntries(list.map((p, i) => [p.fullName, now - i])) } }
        : {}),
      outbox: [...st.outbox, ...jobs.map((j) => j.mutation)],
    }));
    if (kind === 'save') persistLightweightPrefs(get());

    const failed: RedditPost[] = [];
    let reason = '';
    let next = 0;
    const work = async () => {
      while (next < jobs.length) {
        const { post, mutation } = jobs[next];
        next += 1;
        try {
          await (kind === 'save' ? apiClient.save(post.fullName, on) : apiClient.hide(post.fullName, on));
          if (kind === 'save') {
            if (on) keepPosts([post]);
            else void dropKept(post.fullName);
          }
        } catch (err) {
          failed.push(post);
          reason ||= err instanceof Error ? err.message : '';
        }
        set((st) => ({ outbox: st.outbox.filter((m) => m.id !== mutation.id) }));
      }
    };
    await Promise.all([work(), work(), work()]);
    if (failed.length > 0) set((st) => ({ entities: mark(failed, !on)(st) }));
    const done = list.length - failed.length;
    const verb = kind === 'save' ? (on ? 'Saved' : 'Removed from saved:') : on ? 'Hid' : 'Showing again:';
    get().pushToast(
      done === 0
        ? { message: reason || 'That did not work.', tone: 'error' }
        : {
            message: `${verb} ${done} ${done === 1 ? 'post' : 'posts'}.${failed.length > 0 ? ` ${failed.length} did not work: ${reason}` : ''}`,
            tone: failed.length > 0 ? 'error' : 'success',
          },
    );
  },
  setPostsInFolder: (folderId, fullNames, on) => {
    const ids = new Set(fullNames);
    set((st) => ({
      savedFolders: st.savedFolders.map((f) =>
        f.id !== folderId || f.rule
          ? f
          : {
              ...f,
              postIds: on
                ? [...fullNames.filter((id) => !f.postIds.includes(id)), ...f.postIds]
                : f.postIds.filter((id) => !ids.has(id)),
            },
      ),
    }));
    persistLightweightPrefs(get());
  },

  wall: null,
  openWall: () => {
    const show = (all: RedditPost[], posts: RedditPost[]) => {
      // Starts where the page is scrolled to
      const near = captureVisiblePostAnchor()?.postId;
      const at = all.findIndex((p) => p.id === near);
      const start = at < 0 ? 0 : Math.max(0, posts.findIndex((p) => all.indexOf(p) >= at));
      pushBrowserHistoryEntry();
      set({ wall: { posts, start }, rightMenuOpen: false, selection: null });
    };
    const all = postsOnScreen();
    const posts = all.filter((p) => fitsWall(p, get()));
    if (posts.length > 0) {
      show(all, posts);
      return;
    }
    if (wallExtending) return;
    const page = currentPageKey();
    get().pushToast({ message: 'Looking for videos in this list…', tone: 'info' });
    set({ rightMenuOpen: false });
    void findWallVideos(new Set(), 4, () => currentPageKey() === page && !get().wall).then((found) => {
      if (currentPageKey() !== page || get().wall) return;
      if (found.length > 0) show(found, found);
      else get().pushToast({ message: 'There are no videos in this list.', tone: 'info' });
    });
  },
  closeWall: () => set({ wall: null }),
  extendWall: async () => {
    const { wall } = get();
    if (!wall || wallExtending) return;
    // Each find is shown at once: with a page of pictures it can take a while to have enough
    await findWallVideos(new Set(wall.posts.map((p) => p.fullName)), 10, () => get().wall !== null, (extra) => {
      const now = get().wall;
      if (now) set({ wall: { ...now, posts: [...now.posts, ...extra] } });
    });
  },

  creatorNews: {},
  checkCreatorNews: async () => {
    const wanted = () => {
      const st = get();
      return st.settings.enableCreatorCounts && st.settings.enableFollowedCreators && !st.incognitoMode;
    };
    if (checkingNews || !wanted() || get().followedUsers.length === 0) return;
    checkingNews = true;
    try {
      const creatorNews = await readNews(get().followedUsers, get().creatorNews, () => !wanted());
      if (wanted()) set({ creatorNews });
    } finally {
      checkingNews = false;
    }
  },
  keepAllSaved: async () => {
    await get().loadWholeLibrary('saved').catch(() => {});
    const st = get();
    const ids = new Set(st.libraryItems.saved);
    return keepPosts(Object.values(st.entities).filter((p) => p.saved || ids.has(p.fullName)));
  },

  loadActiveFeed: async (refresh = false, position) => {
    const plan = planFeed(get());
    if (!plan) return;
    const reqId = ++feedRequestSeq;
    const isCurrent = () => reqId === feedRequestSeq;
    const st = get();

    // Ensure a persisted seed exists for this feed + algorithm
    const seedKey = makeSeedKey(st.activeFeedId, st.activeSubreddit, st.algorithm);
    if (!st.algorithmSeeds[seedKey]) {
      const nextSeeds = { ...st.algorithmSeeds, [seedKey]: generateFreshSeed() };
      saveAlgoSeeds(nextSeeds);
      set({ algorithmSeeds: nextSeeds });
    }

    if (!st.activeSubreddit) {
      const curBucket = currentLedger().devices[CURRENT_DEVICE_ID];
      if (!curBucket?.feedVisits?.[st.activeFeedId]) {
        const feedName =
          st.activeFeedId === 'reddit-home' ? 'Reddit Home' : feedDisplayName(st, st.activeFeedId);
        get().recordFeedVisit(st.activeFeedId, feedName);
      }
    }

    const show = (snapshot: FeedSnapshot, extra: Partial<ViewerStoreState> = {}) =>
      set({
        ...snapshotState(snapshot),
        loadedFeedKey: plan.key,
        loadingFeed: false,
        lockedOrderIds: position?.lockedOrderIds ?? [],
        visibleCount: position?.visibleCount ?? INITIAL_VISIBLE_COUNT,
        ...(position?.anchor && snapshot.loadedAt ? { pendingScrollAnchor: position.anchor } : {}),
        ...extra,
      });

    let shown = refresh && st.loadedFeedKey === plan.key && Object.keys(st.postsBySub).length > 0;
    if (!refresh) {
      const cached = feedMemoryCache.get(plan.key);
      if (cached) {
        show(cached);
        shown = true;
        if (Date.now() - cached.loadedAt < feedMaxAgeMs(st.sortMode)) {
          void continueFeed(plan, isCurrent);
          return;
        }
      }
    }
    if (!shown) show(emptySnapshot(), { loadingFeed: true, pendingScrollAnchor: null });
    else set(refresh ? { loadingFeed: true } : { feedRefreshing: true });

    // The network starts at once; a copy saved on this device usually wins the race
    const firstAnswer = requestFeed(plan, plan.firstWave, { refresh: refresh || shown }).then(
      (resp) => ({ resp, err: null }),
      (err: unknown) => ({ resp: null, err }),
    );
    if (!shown && canSaveFeeds(st)) {
      const saved = await loadSavedFeed(plan.key);
      if (!isCurrent()) return;
      if (saved && !get().loadedFeedHasPosts()) {
        const known = get().entities;
        const entities = { ...known };
        for (const post of saved.posts) entities[post.fullName] = known[post.fullName] || post;
        set({ entities });
        show(saved.snapshot, { feedRefreshing: true });
        shown = true;
      }
    }

    const { resp, err } = await firstAnswer;
    if (!isCurrent()) return;
    if (!resp || (resp.source === 'seed' && shown)) {
      set({ loadingFeed: false, feedRefreshing: false });
      if (refresh || !shown) {
        get().pushToast({
          message: shown
            ? 'Reddit did not answer. Showing the posts you already had.'
            : err instanceof Error
              ? err.message
              : 'Unable to load feed.',
          tone: 'error',
        });
      }
      return;
    }

    const stale = new Set(shown ? Object.keys(get().postsBySub) : []);
    const atTop = getMainScrollTop() < 160 && !get().reelContext;
    applyListing(plan, resp, {
      asked: plan.firstWave,
      stale,
      fresh: true,
      pendingSubs: plan.subs,
      resetView: refresh || (position ? false : !shown || atTop),
    });
    await continueFeed(plan, isCurrent, stale);
    if (isCurrent()) set({ feedRefreshing: false });
  },

  loadedFeedHasPosts: () => Object.values(get().postsBySub).some((ids) => ids.length > 0),

  prefetchFeed: async (target) => {
    const st = get();
    const plan = planFeed(st, target);
    if (!plan || feedMemoryCache.has(plan.key) || prefetching.has(plan.key)) return;
    if ((st.rateLimitRemaining ?? 100) < 80 || prefetching.size >= 2) return;
    prefetching.add(plan.key);
    try {
      const resp = await requestFeed(plan, plan.firstWave, {});
      if (resp.source === 'seed' || feedMemoryCache.has(plan.key)) return;
      const merged = mergeListings(
        emptySnapshot(plan.subs),
        resp,
        get().entities,
        (post, existing) => reconcilePostEntity(post, existing, get().outbox),
        { asked: plan.firstWave, home: plan.mode === 'home' },
      );
      feedMemoryCache.set(plan.key, merged.snapshot);
      set({ entities: merged.entities });
    } catch {
      // Only a head start: the feed loads normally when it is opened
    } finally {
      prefetching.delete(plan.key);
    }
  },

  loadMorePosts: async () => {
    const st = get();
    if (st.loadingMore || st.loadingFeed) return;
    const plan = planFeed(st);
    if (!plan) return;
    const reqId = feedRequestSeq;
    const isCurrent = () => reqId === feedRequestSeq;
    const want = st.visibleCount + PAGE_INCREMENT;
    const spare = st.getRankedFeedPosts().length - st.visibleCount;

    // Reveal already-fetched posts immediately and deepen in background instead of blocking 2.5s
    if (!searchFindsMatches(st) && subsBelowDepth(st, want).length > 0 && spare <= 0) {
      set({ loadingMore: true });
      await deepenFeed(plan, isCurrent, want);
      if (!isCurrent()) return;
    }
    const reverseAnchor = get().reverseOrder ? captureVisiblePostAnchor() : null;
    set((cur) => ({
      loadingMore: false,
      visibleCount: Math.min(cur.visibleCount, cur.getRankedFeedPosts().length) + PAGE_INCREMENT,
      lockedOrderIds: seenPostIds(cur),
      ...(reverseAnchor?.postId ? { pendingScrollAnchor: scrollAnchorOf(reverseAnchor) } : {}),
    }));
    void deepenFeed(plan, isCurrent, get().visibleCount + DEPTH_MARGIN);
  },

  extendReel: async () => {
    const st = get();
    const reel = st.reelContext;
    if (!reel || reelExtending) return;
    const have = new Set(reel.posts.map((p) => p.id));
    if (!reel.fromFeed) {
      const list = reelSource;
      // Only when the reel shows the list behind it, and not a gallery or a single post
      if (!list || st.reverseOrder || reel.posts.length < 2 || !list().posts.some((p) => p.id === reel.posts[reel.posts.length - 1].id)) return;
      const fresh = () => list().posts.filter((p) => !have.has(p.id));
      reelExtending = true;
      try {
        // The page itself may already be loading more. Then this comes back at once, and the wait is for that.
        const until = Date.now() + 20_000;
        while (fresh().length < 8 && list().hasMore && Date.now() < until && get().reelContext === reel) {
          const before = list().posts.length;
          await list().loadMore?.();
          for (let i = 0; i < 20 && list().posts.length === before && list().hasMore; i += 1) {
            await new Promise((r) => setTimeout(r, 100));
          }
        }
      } catch {
        // Asked again at the next post
      } finally {
        reelExtending = false;
      }
      const extra = fresh();
      if (extra.length > 0 && get().reelContext === reel) set({ reelContext: { ...reel, posts: [...reel.posts, ...extra] } });
      return;
    }
    if (st.section !== 'feed') return;
    // Feed order keeps changing below what has been seen; what the reel has not reached follows it
    const missing = () => get().getRankedFeedPosts().filter((p) => !have.has(p.id));
    if (missing().length < 12) {
      const plan = planFeed(st);
      const reqId = feedRequestSeq;
      if (plan) {
        await deepenFeed(plan, () => reqId === feedRequestSeq, st.getRankedFeedPosts().length + 40);
      }
    }
    const extra = missing();
    if (extra.length === 0 || get().reelContext !== reel) return;
    set({ reelContext: { ...reel, posts: [...reel.posts, ...extra] } });
  },

  loadLibraryTab: async (tab, append = false) => {
    set({ libraryTab: tab });
    if (tab === 'read') return;
    const st = get();
    if (!st.account.connected || !st.account.username) return;

    const after = append ? st.libraryAfter[tab] : null;
    if (append && !after) return;

    set({ loadingLibrary: true });
    try {
      const res = await apiClient.fetchUserPosts(
        st.account.username,
        tab,
        'new',
        'all',
        after,
        100,
      );

      set((curr) => {
        const nextEntities = { ...curr.entities };
        const reconciledList = reconcileLibraryList(res.posts, tab, curr.outbox, nextEntities);
        for (const p of reconciledList) {
          nextEntities[p.fullName] = p;
        }
        const incomingIds = reconciledList.map((p) => p.fullName);
        const mergedIds = append
          ? Array.from(new Set([...curr.libraryItems[tab], ...incomingIds]))
          : incomingIds;
        return {
          entities: nextEntities,
          libraryItems: { ...curr.libraryItems, [tab]: mergedIds },
          libraryAfter: { ...curr.libraryAfter, [tab]: res.after },
          loadingLibrary: false,
        };
      });
    } catch (err) {
      set({ loadingLibrary: false });
      get().pushToast({
        message: err instanceof Error ? err.message : 'Unable to sync library from Reddit.',
        tone: 'error',
      });
    }
  },

  fastForwardLibrary: async (tab, opts) => {
    const st = get();
    if (!st.account.connected || !st.account.username) return;
    if (st.libraryIndexing.active) return;

    fastForwardAbortFlag = false;
    const maxPages = 10; // Up to 1,000 items (Reddit's hard listing ceiling)
    const targetCount = opts.toEnd ? 1000 : opts.targetCount || 1000;

    set({
      libraryIndexing: {
        active: true,
        tab,
        loadedCount: st.libraryItems[tab].length,
        oldestCreatedUtc: null,
        targetLabel: opts.targetLabel || 'Indexing archive…',
      },
    });

    try {
      for (let page = 0; page < maxPages; page += 1) {
        if (fastForwardAbortFlag) break;
        const curr = get();
        const existingIds = curr.libraryItems[tab];
        const after = curr.libraryAfter[tab];

        // Check if we already satisfied targetCount or targetUnixSec
        const oldestPost =
          existingIds.length > 0 ? curr.entities[existingIds[existingIds.length - 1]] : null;
        if (existingIds.length >= targetCount && !opts.targetUnixSec) break;
        if (
          opts.targetUnixSec &&
          oldestPost &&
          oldestPost.createdUtc <= opts.targetUnixSec
        ) {
          break;
        }
        if (existingIds.length > 0 && !after) break;

        const res = await apiClient.fetchUserPosts(
          curr.account.username!,
          tab,
          'new',
          'all',
          after,
          100,
        );

        let nextCount = 0;
        let oldestUtc: number | null = oldestPost?.createdUtc ?? null;

        set((state) => {
          const nextEntities = { ...state.entities };
          const reconciledList = reconcileLibraryList(res.posts, tab, state.outbox, nextEntities);
          for (const p of reconciledList) {
            nextEntities[p.fullName] = p;
            if (oldestUtc === null || p.createdUtc < oldestUtc) {
              oldestUtc = p.createdUtc;
            }
          }
          const mergedIds = Array.from(
            new Set([...state.libraryItems[tab], ...reconciledList.map((p) => p.fullName)]),
          );
          nextCount = mergedIds.length;
          return {
            entities: nextEntities,
            libraryItems: { ...state.libraryItems, [tab]: mergedIds },
            libraryAfter: { ...state.libraryAfter, [tab]: res.after },
            libraryIndexing: {
              ...state.libraryIndexing,
              loadedCount: nextCount,
              oldestCreatedUtc: oldestUtc,
            },
          };
        });

        if (!res.after || res.posts.length === 0) break;
      }
    } finally {
      set((state) => ({
        libraryIndexing: {
          ...state.libraryIndexing,
          active: false,
        },
      }));
    }
  },

  abortFastForwardLibrary: () => {
    fastForwardAbortFlag = true;
    set((state) => ({
      libraryIndexing: { ...state.libraryIndexing, active: false },
    }));
  },

  createSavedFolder: (name, rule) => {
    const folder: SavedFolder = {
      id: `folder-${Date.now()}-${Math.random().toString(36).slice(2, 5)}`,
      name: name.trim() || 'Untitled Folder',
      postIds: [],
      savedAtByPost: {},
      createdAt: Date.now(),
      ...(rule ? { rule: cleanRule(rule) } : {}),
    };
    set((state) => ({ savedFolders: [...state.savedFolders, folder] }));
    persistLightweightPrefs(get());
    get().pushToast({ message: `Created folder "${folder.name}".`, tone: 'success' });
    return folder;
  },

  updateSavedFolder: (folderId, patch) => {
    set((state) => ({
      savedFolders: state.savedFolders.map((f) =>
        f.id === folderId
          ? { ...f, name: patch.name?.trim() || f.name, ...(patch.rule ? { rule: cleanRule(patch.rule) } : {}) }
          : f,
      ),
    }));
    persistLightweightPrefs(get());
  },

  libraryFilling: false,
  loadWholeLibrary: async (tab, posts = 1000) => {
    const { account } = get();
    if (!account.connected || !account.username) return;
    const known = libraryFills.get(tab);
    if (known && known.posts >= posts && Date.now() - known.at < 5 * 60_000) return known.promise;
    const promise = (async () => {
      set({ libraryFilling: true });
      let after: string | null = null;
      const ids: string[] = [];
      try {
        do {
          const res: { posts: RedditPost[]; after: string | null } = await apiClient.fetchUserPosts(
            account.username!, tab, 'new', 'all', after, 100,
          );
          after = res.after;
          set((curr) => {
            const entities = { ...curr.entities };
            const list = reconcileLibraryList(res.posts, tab, curr.outbox, entities);
            for (const p of list) {
              entities[p.fullName] = p;
              ids.push(p.fullName);
            }
            const merged = Array.from(new Set([...ids, ...curr.libraryItems[tab]]));
            return {
              entities,
              // Once everything is read, what is missing from it is no longer saved
              libraryItems: { ...curr.libraryItems, [tab]: after ? merged : Array.from(new Set(ids)) },
              libraryAfter: { ...curr.libraryAfter, [tab]: after },
            };
          });
        } while (after && ids.length < posts);
      } catch (err) {
        libraryFills.delete(tab);
        throw err;
      } finally {
        set({ libraryFilling: false });
      }
    })();
    libraryFills.set(tab, { at: Date.now(), posts, promise });
    return promise;
  },

  loadPostsById: async (fullNames) => {
    const st = get();
    const missing = fullNames.filter((id) => id.startsWith('t3_') && !st.entities[id] && !askedPosts.has(id));
    if (missing.length === 0) return;
    for (const id of missing) askedPosts.add(id);
    for (let i = 0; i < missing.length; i += 300) {
      const part = missing.slice(i, i + 300);
      try {
        const posts = await apiClient.fetchPostsById(part);
        set((curr) => {
          const entities = { ...curr.entities };
          for (const p of posts) entities[p.fullName] = reconcilePostEntity(p, entities[p.fullName], curr.outbox);
          return { entities };
        });
      } catch {
        for (const id of part) askedPosts.delete(id);
      }
    }
  },

  videoFactsVersion: 0,
  learnVideoFacts: async (posts) => {
    const ids = Array.from(new Set(posts.filter(lacksVideoFacts).map((p) => p.video!.redgifsId!.toLowerCase())))
      .filter((id) => !askedVideos.has(id))
      .slice(0, 600);
    if (ids.length === 0) return;
    for (const id of ids) askedVideos.add(id);
    let next = 0;
    const work = async () => {
      while (next < ids.length) {
        const part = ids.slice(next, next + 20);
        next += 20;
        await getMediaAccelerator().batchResolve({ redgifs: part }).catch(() => {});
        set((s) => ({ videoFactsVersion: s.videoFactsVersion + 1 }));
      }
    };
    await Promise.all([work(), work(), work()]);
  },

  suggest: EMPTY_SUGGEST,
  openSuggestions: (seed = null) => {
    const st = get();
    const same =
      st.section === 'foryou' &&
      !st.suggest.activeMixId &&
      st.suggest.seeds.length <= 1 &&
      st.suggest.seed?.fullName === seed?.fullName;
    if (!same) pushBrowserHistoryEntry();
    set({
      section: 'foryou',
      navStack: same ? st.navStack : pushNavEntry(st.navStack, captureCurrentNavEntry(st, st.activeCommentsPost)),
      ...(same ? {} : { suggest: { ...EMPTY_SUGGEST, seed, seeds: seed ? [seed] : [], loading: true } }),
      activeCommentsPost: null,
      activeCommentsFullscreen: false,
      activeProfileUser: null,
      reelContext: null,
      commandOpen: false,
      rightMenuOpen: false,
      mobileSheetOpen: 'none',
    });
    restoreMainScrollTop(0);
    void suggestions.start(seed);
  },
  openSuggestionsForPosts: (seeds) => {
    const clean = seeds.filter(Boolean).slice(0, 8);
    if (clean.length === 0) return;
    if (clean.length === 1) {
      get().openSuggestions(clean[0]);
      return;
    }
    const st = get();
    pushBrowserHistoryEntry();
    set({
      section: 'foryou',
      navStack: pushNavEntry(st.navStack, captureCurrentNavEntry(st, st.activeCommentsPost)),
      suggest: { ...EMPTY_SUGGEST, seed: clean[0], seeds: clean, loading: true },
      activeCommentsPost: null,
      activeCommentsFullscreen: false,
      activeProfileUser: null,
      reelContext: null,
      commandOpen: false,
      rightMenuOpen: false,
      mobileSheetOpen: 'none',
    });
    restoreMainScrollTop(0);
    void suggestions.startMany(clean, { fresh: true });
  },
  goDeeperSuggestion: (post) => {
    const st = get();
    const prev = st.suggest;
    const prevLabel = prev.activeMixName
      ? prev.activeMixName
      : prev.seeds.length > 1
        ? `${prev.seeds.length} posts`
        : prev.seed?.title?.slice(0, 32) || 'For You';
    const trailEntry: SuggestTrailEntry = {
      key: `${prev.seed?.fullName || 'foryou'}:${Date.now()}`,
      label: prevLabel,
      seeds: prev.seeds,
      options: prev.options,
      savedMixId: prev.activeMixId,
      savedMixName: prev.activeMixName,
    };
    const nextTrail = [...prev.trail.slice(-5), trailEntry];
    restoreMainScrollTop(0);
    void suggestions.startMany([post], { fresh: true, options: prev.options, trail: nextTrail });
  },
  jumpSuggestionTrail: (index) => {
    const st = get();
    const entry = st.suggest.trail[index];
    if (!entry) return;
    const remainingTrail = st.suggest.trail.slice(0, index);
    restoreMainScrollTop(0);
    void suggestions.startMany(entry.seeds, {
      fresh: true,
      options: entry.options,
      trail: remainingTrail,
      mixId: entry.savedMixId ?? null,
      mixName: entry.savedMixName ?? null,
    });
  },
  openSavedMix: (mixId) => {
    const st = get();
    const mix = (st.settings.savedMixes || []).find((m) => m.id === mixId);
    if (!mix) return;
    pushBrowserHistoryEntry();
    set({
      section: 'foryou',
      navStack: pushNavEntry(st.navStack, captureCurrentNavEntry(st, st.activeCommentsPost)),
      suggest: { ...EMPTY_SUGGEST, activeMixId: mix.id, activeMixName: mix.name, loading: true },
      activeCommentsPost: null,
      activeCommentsFullscreen: false,
      activeProfileUser: null,
      reelContext: null,
      commandOpen: false,
      rightMenuOpen: false,
      mobileSheetOpen: 'none',
    });
    restoreMainScrollTop(0);
    void suggestions.startSavedMix(mix);
  },
  saveCurrentMix: (customName) => {
    const st = get();
    const { seeds, seedTags, seedNiches, options } = st.suggest;
    if (seeds.length === 0 && seedTags.length === 0) return null;
    const defaultName =
      customName?.trim() ||
      (seedTags.length >= 2
        ? `${seedTags[0]} + ${seedTags[1]}`
        : seeds[0]?.title?.slice(0, 36) || 'Saved Mix');
    const mix: SavedSuggestMix = {
      id: `mix_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`,
      name: defaultName.slice(0, 60),
      createdAt: Date.now(),
      seedIds: seeds.map((s) => s.fullName),
      seedTitles: seeds.map((s) => s.title).slice(0, 4),
      seedSubreddits: Array.from(new Set(seeds.map((s) => s.subreddit).filter((s) => s && s !== 'RedGIFs'))),
      seedAuthors: Array.from(new Set(seeds.map((s) => s.author).filter((a) => a && a !== '[deleted]'))),
      seedTags: seedTags.slice(0, 10),
      seedNiches: seedNiches.slice(0, 6),
      options: { ...options, tagRules: { ...options.tagRules } },
    };
    const nextMixes = [mix, ...(st.settings.savedMixes || []).filter((m) => m.id !== mix.id)].slice(0, 30);
    st.updateSettings({ savedMixes: nextMixes });
    set((cur) => ({
      suggest: { ...cur.suggest, activeMixId: mix.id, activeMixName: mix.name },
    }));
    st.pushToast({ message: `Saved mix “${mix.name}” — refreshes whenever you open it.`, tone: 'success' });
    return mix;
  },
  deleteSavedMix: (mixId) => {
    const st = get();
    const nextMixes = (st.settings.savedMixes || []).filter((m) => m.id !== mixId);
    st.updateSettings({ savedMixes: nextMixes });
    if (st.suggest.activeMixId === mixId) {
      set((cur) => ({ suggest: { ...cur.suggest, activeMixId: null, activeMixName: null } }));
    }
    st.pushToast({ message: 'Removed saved mix.', tone: 'info' });
  },
  updateSuggestOptions: (patch) => suggestions.updateOptions(patch),
  applySuggestPreset: (preset) => suggestions.selectPreset(preset),
  toggleSuggestTag: (tag) => suggestions.toggleTagRule(tag),
  setSuggestTagRule: (tag, state) => suggestions.toggleTagRule(tag, state),
  resetSuggestOptions: () => suggestions.resetOptions(),
  steerSuggestion: (post, direction) => {
    suggestions.steer(post, direction);
    get().pushToast({
      message: direction === 'more' ? 'Steering closer to clips like this.' : 'Showing less like this.',
      tone: 'info',
    });
  },
  queueSimilarInReel: async (seed, currentIndex, preset = 'balanced') => {
    const st = get();
    if (!st.reelContext) return 0;
    set((cur) => ({
      reelContext: cur.reelContext
        ? { ...cur.reelContext, similarLoading: true, similarPreset: preset, similarSeedTitle: seed.title }
        : null,
    }));
    const { posts: similar, reasons } = await suggestions.fetchSimilarForReel(seed, preset);
    const latest = get();
    if (!latest.reelContext) return 0;
    const prefix = latest.reelContext.posts.slice(0, currentIndex + 1);
    const existingIds = new Set(prefix.map((p) => p.fullName));
    const uniqueSimilar = similar.filter((p) => !existingIds.has(p.fullName));
    const tail = latest.reelContext.posts.slice(currentIndex + 1).filter((p) => !uniqueSimilar.some((u) => u.fullName === p.fullName));

    set((cur) => {
      if (!cur.reelContext) return {};
      const entities = { ...cur.entities };
      for (const p of uniqueSimilar) entities[p.fullName] = reconcilePostEntity(p, cur.entities[p.fullName], cur.outbox);
      return {
        entities,
        reelContext: {
          ...cur.reelContext,
          posts: [...prefix, ...uniqueSimilar, ...tail],
          similarLoading: false,
          similarSeedTitle: seed.title,
          similarPreset: preset,
          similarReasons: { ...(cur.reelContext.similarReasons || {}), ...reasons },
        },
      };
    });
    if (uniqueSimilar.length > 0) {
      get().pushToast({
        message: `Queued ${uniqueSimilar.length} similar clips next in Reels.`,
        tone: 'success',
      });
    } else {
      get().pushToast({ message: 'No extra similar clips found right now.', tone: 'info' });
    }
    return uniqueSimilar.length;
  },
  prepareSuggestions: (seed = null) => suggestions.prepare(seed),
  refreshSuggestions: () => {
    const s = get().suggest;
    if (s.activeMixId) {
      const mix = (get().settings.savedMixes || []).find((m) => m.id === s.activeMixId);
      if (mix) return suggestions.startSavedMix(mix);
    }
    if (s.seeds.length > 0) {
      return suggestions.startMany(s.seeds, { fresh: true, options: s.options, trail: s.trail });
    }
    return suggestions.start(s.seed, true);
  },
  loadMoreSuggestions: () => suggestions.more(),

  deleteSavedFolder: (folderId) => {
    set((state) => ({
      savedFolders: state.savedFolders.filter((f) => f.id !== folderId),
      activeFolderId: state.activeFolderId === folderId ? null : state.activeFolderId,
    }));
    persistLightweightPrefs(get());
  },

  togglePostInFolder: (folderId, fullName) => {
    let added = false;
    let folderName = '';
    set((state) => ({
      savedFolders: state.savedFolders.map((f) => {
        if (f.id !== folderId) return f;
        folderName = f.name;
        const exists = f.postIds.includes(fullName);
        added = !exists;
        return {
          ...f,
          postIds: exists ? f.postIds.filter((id) => id !== fullName) : [fullName, ...f.postIds],
        };
      }),
    }));
    persistLightweightPrefs(get());
    if (folderName) {
      get().pushToast({
        message: added ? `Added to "${folderName}".` : `Removed from "${folderName}".`,
        tone: 'info',
      });
    }
  },

  setActiveFolderId: (folderId) => set({ activeFolderId: folderId }),

  toggleFollowUser: (username) => {
    const clean = username.trim().replace(/^u\//i, '');
    if (!clean || clean === '[deleted]') return;
    const exists = get().followedUsers.some((u) => u.toLowerCase() === clean.toLowerCase());
    set((state) => ({
      followedUsers: exists
        ? state.followedUsers.filter((u) => u.toLowerCase() !== clean.toLowerCase())
        : [clean, ...state.followedUsers],
    }));
    persistLightweightPrefs(get());
    // Seamless two-way sync to Reddit when signed in (Reddit stores followed profiles as u_<name>)
    if (get().account.connected) {
      apiClient.subscribe(`u_${clean}`, exists ? 'unsub' : 'sub').catch(() => {});
    }
    get().pushToast({
      message: exists ? `Unfollowed u/${clean}.` : `Following u/${clean}.`,
      tone: 'success',
    });
  },

  toggleMuteUser: (username) => {
    const clean = username.trim().replace(/^u\//i, '').toLowerCase();
    if (!clean || clean === '[deleted]') return;
    const exists = get().mutedUsers.includes(clean);
    set((state) => ({
      mutedUsers: exists
        ? state.mutedUsers.filter((u) => u !== clean)
        : [...state.mutedUsers, clean],
    }));
    persistLightweightPrefs(get());
    get().pushToast({
      message: exists ? `Unmuted u/${clean}.` : `Muted u/${clean} globally.`,
      tone: 'info',
    });
  },

  setUserTag: (username, tag, note, color) => {
    const key = username.trim().replace(/^u\//i, '').toLowerCase();
    if (!key) return;
    const trimmed = tag.trim();
    if (!trimmed && !note?.trim()) {
      get().removeUserTag(key);
      return;
    }
    set((state) => ({
      userTags: {
        ...state.userTags,
        [key]: {
          label: trimmed || 'Note',
          note: note?.trim() || undefined,
          color: color || 'ember',
          updatedAt: Date.now(),
        },
      },
    }));
    persistLightweightPrefs(get());
    get().pushToast({ message: `Saved tag for u/${key}.`, tone: 'success' });
  },

  removeUserTag: (username) => {
    const key = username.trim().replace(/^u\//i, '').toLowerCase();
    set((state) => {
      const next = { ...state.userTags };
      delete next[key];
      return { userTags: next };
    });
    persistLightweightPrefs(get());
  },

  saveFilterPreset: (name) => {
    const st = get();
    const preset: FilterPreset = {
      id: `preset-${Date.now()}`,
      name: name.trim() || 'Filter Preset',
      includeWords: st.inlineQuery,
      excludeWords: st.excludeWords,
      mediaFilter: st.mediaFilter,
      minScore: st.minScore,
      hasSoundOnly: st.hasSoundOnly,
      durationFilter: st.durationFilter,
      nsfwFilter: st.nsfwFilter,
      flairs: st.activeFlairFilters,
    };
    set((state) => ({ filterPresets: [...state.filterPresets, preset] }));
    persistLightweightPrefs(get());
    get().pushToast({ message: `Saved filter preset "${preset.name}".`, tone: 'success' });
  },

  applyFilterPreset: (presetId) => {
    const preset = get().filterPresets.find((p) => p.id === presetId);
    if (!preset) return;
    set({
      inlineQuery: preset.includeWords,
      excludeWords: preset.excludeWords,
      mediaFilter: preset.mediaFilter,
      minScore: preset.minScore,
      hasSoundOnly: Boolean(preset.hasSoundOnly),
      durationFilter: preset.durationFilter || 'all',
      nsfwFilter: preset.nsfwFilter || 'all',
      activeFlairFilters: preset.flairs || [],
      ...FRESH_FILTER,
    });
  },

  deleteFilterPreset: (presetId) => {
    set((state) => ({
      filterPresets: state.filterPresets.filter((p) => p.id !== presetId),
    }));
    persistLightweightPrefs(get());
  },

  recordViewedMedia: (post) => {
    const st = get();
    if (st.incognitoMode) return;
    const fp = getPostMediaFingerprint(post);
    if (!fp || st.viewedMediaUrls.has(fp)) return;
    set((state) => {
      const next = new Set(state.viewedMediaUrls);
      next.add(fp);
      return { viewedMediaUrls: next };
    });
    persistLightweightPrefs(get());
  },

  recordPostView: (post) => {
    if (post.origin) return;
    const st = get();
    if (st.incognitoMode || !st.settings.enableStatsTracking) return;
    persistStatsLedger(updateCurrentDeviceBucket(currentLedger(), (b) => recordPostViewInBucket(b, post)));
    get().recordViewedMedia(post);
  },

  recordSubVisit: (sub, over18 = false) => {
    const st = get();
    if (st.incognitoMode || !st.settings.enableStatsTracking) return;
    const key = normalizeSubKey(sub);
    if (!key) return;
    persistStatsLedger(
      updateCurrentDeviceBucket(currentLedger(), (b) => {
        const prev = b.subVisits[key] || { visits: 0, postsViewed: 0, over18 };
        return {
          ...b,
          updatedAt: Date.now(),
          subVisits: {
            ...b.subVisits,
            [key]: {
              visits: prev.visits + 1,
              postsViewed: prev.postsViewed,
              over18: Boolean(prev.over18 || over18),
            },
          },
        };
      }),
    );
  },

  recordFeedVisit: (feedId, name) => {
    const st = get();
    if (st.incognitoMode || !st.settings.enableStatsTracking) return;
    persistStatsLedger(
      updateCurrentDeviceBucket(currentLedger(), (b) => {
        const prev = b.feedVisits[feedId] || { name, visits: 0 };
        return {
          ...b,
          updatedAt: Date.now(),
          feedVisits: {
            ...b.feedVisits,
            [feedId]: { name: name || prev.name, visits: prev.visits + 1 },
          },
        };
      }),
    );
  },

  recordUserVisit: (username) => {
    const st = get();
    if (st.incognitoMode || !st.settings.enableStatsTracking) return;
    const key = username.trim().replace(/^u\//i, '').toLowerCase();
    if (!key || key === '[deleted]') return;
    persistStatsLedger(
      updateCurrentDeviceBucket(currentLedger(), (b) => {
        const prev = b.userVisits[key] || { visits: 0, postsViewed: 0 };
        return {
          ...b,
          updatedAt: Date.now(),
          userVisits: { ...b.userVisits, [key]: { ...prev, visits: prev.visits + 1 } },
        };
      }),
    );
  },

  recordScrollDelta: (pixels) => {
    const st = get();
    if (st.incognitoMode || !st.settings.enableStatsTracking || pixels <= 0) return;
    const clamped = Math.min(25000, Math.round(pixels));
    persistStatsLedger(updateCurrentDeviceBucket(currentLedger(), (b) => recordScrollInBucket(b, clamped)));
  },

  recordActiveTick: (seconds) => {
    const st = get();
    if (st.incognitoMode || !st.settings.enableStatsTracking || seconds <= 0) return;
    persistStatsLedger(updateCurrentDeviceBucket(currentLedger(), (b) => recordActiveTimeInBucket(b, seconds)));
  },

  recordVideoWatchSec: (seconds, post) => {
    const st = get();
    if (st.incognitoMode || !st.settings.enableStatsTracking || seconds <= 0) return;
    persistStatsLedger(
      updateCurrentDeviceBucket(currentLedger(), (b) => recordVideoWatchInBucket(b, seconds, post?.origin ? undefined : post)),
    );
  },

  markCreatorVisited: (username) => {
    if (get().incognitoMode) return;
    const key = username.trim().replace(/^u\//i, '').toLowerCase();
    if (!key || key === '[deleted]') return;
    set((state) => {
      const next = { ...state.creatorVisits, [key]: Date.now() };
      const names = Object.keys(next);
      if (names.length > MAX_VISITS) {
        names.sort((a, b) => next[b] - next[a]);
        for (const name of names.slice(MAX_VISITS)) delete next[name];
      }
      return { creatorVisits: next };
    });
    persistLightweightPrefs(get());
  },

  syncStatsWithServer: async (force = false) => {
    publishLedger();
    lastPullAt = Date.now();
    if (!isNativeCapacitor()) await pullFromServer();
    const jobs: Array<Promise<void>> = [
      force ? serverPrefsChannel.runNow() : serverPrefsChannel.flush(),
      force ? serverStatsChannel.runNow() : serverStatsChannel.flush(),
    ];
    if (cloudReady()) {
      const statsStale = Date.now() - (cloudStatsChannel.current.lastSyncedAt || 0) > 15_000;
      jobs.push(
        force ? cloudPrefsChannel.runNow() : cloudPrefsChannel.flush(),
        force || statsStale ? cloudStatsChannel.runNow() : cloudStatsChannel.flush(),
      );
    }
    await Promise.all(jobs);
    publishLedger();
  },

  resetActivityStats: async () => {
    const now = Date.now();
    // The reset time travels with the ledger, so older numbers cannot return from another device.
    const empty: ActivityStatsLedger = {
      version: 1,
      devices: { [CURRENT_DEVICE_ID]: { ...createEmptyDeviceBucket(CURRENT_DEVICE_ID), epoch: now } },
      updatedAt: now,
      resetAt: now,
    };
    liveLedger = empty;
    publishLedger();
    lastStatsBackupAt = 0;
    otherTabWroteStats = false;
    writeStatsEverywhereLocal(true);
    await apiClient.saveServerStats(empty, true).catch(() => serverStatsChannel.request('urgent'));
    if (cloudReady()) await cloudStatsChannel.runNow();
    get().pushToast({ message: 'Activity stats cleared. Other devices follow at their next sync.', tone: 'info' });
  },

  setSubWeight: (sub, weight) => {
    const key = normalizeSubKey(sub);
    const clamped = clampWeight(weight);
    set((state) => ({
      weightsBySub: { ...state.weightsBySub, [key]: clamped },
      lockedOrderIds: [],
    }));
    persistLightweightPrefs(get());
  },

  createCustomFeed: (name, subreddits, description) => {
    const cleanSubs = Array.from(new Set(subreddits.map(normalizeSubKey).filter(Boolean)));
    const feed: FeedConfig = {
      id: `custom-${Date.now()}`,
      name: name.trim() || 'Untitled Feed',
      kind: 'custom',
      subreddits: cleanSubs,
      description: description?.trim(),
    };
    set((state) => ({ feeds: [...state.feeds, feed] }));
    persistLightweightPrefs(get());
    return feed;
  },

  updateFeed: (feedId, patch) => {
    set((state) => ({
      feeds: state.feeds.map((f) =>
        f.id === feedId
          ? {
              ...f,
              ...patch,
              subreddits: patch.subreddits
                ? Array.from(new Set(patch.subreddits.map(normalizeSubKey).filter(Boolean)))
                : f.subreddits,
            }
          : f,
      ),
    }));
    persistLightweightPrefs(get());
  },

  deleteCustomFeed: (feedId) => {
    const target = get().feeds.find((f) => f.id === feedId);
    set((state) => ({
      feeds: state.feeds.filter((f) => f.id !== feedId),
      activeFeedId: state.activeFeedId === feedId ? STARTER_FEEDS[0].id : state.activeFeedId,
    }));
    persistLightweightPrefs(get());
    if (target?.kind === 'multi' && target.sourcePath && get().account.connected) {
      apiClient.deleteMultireddit(target.sourcePath).catch(() => {});
    }
  },

  addSubToFeed: (feedId, sub) => {
    const clean = normalizeSubKey(sub);
    if (!clean) return;
    const feed = get().feeds.find((f) => f.id === feedId);
    if (!feed) return;
    if (feed.subreddits.includes(clean)) {
      get().pushToast({ message: `r/${clean} is already in ${feed.name}.`, tone: 'info' });
      return;
    }
    const nextSubs = [...feed.subreddits, clean];
    get().updateFeed(feedId, { subreddits: nextSubs });
    if (feed.kind === 'multi' && get().account.connected) {
      get().syncFeedToRedditMulti(feedId);
    } else {
      get().pushToast({ message: `Added r/${clean} to ${feed.name}.`, tone: 'success' });
    }
  },

  removeSubFromFeed: (feedId, sub) => {
    const clean = normalizeSubKey(sub);
    const feed = get().feeds.find((f) => f.id === feedId);
    if (!feed) return;
    const nextSubs = feed.subreddits.filter((s) => normalizeSubKey(s) !== clean);
    get().updateFeed(feedId, { subreddits: nextSubs });
    if (feed.kind === 'multi' && nextSubs.length > 0 && get().account.connected) {
      get().syncFeedToRedditMulti(feedId);
    }
  },

  syncFeedToRedditMulti: async (feedId) => {
    const feed = get().feeds.find((f) => f.id === feedId);
    if (!feed) return;
    if (!get().account.connected) {
      get().pushToast({ message: 'Connect Reddit in Account & Sync to push multireddits.', tone: 'error' });
      return;
    }
    try {
      const res = await apiClient.syncMultireddit({
        displayName: feed.name,
        subreddits: feed.subreddits,
        visibility: feed.visibility || 'private',
        sourcePath: feed.sourcePath,
        description: feed.description,
      });
      set((state) => ({
        feeds: state.feeds.map((f) =>
          f.id === feedId
            ? {
                ...f,
                kind: 'multi',
                sourcePath: res.multireddit.path.replace(/^\/+/, '').toLowerCase(),
                visibility: res.multireddit.visibility,
              }
            : f,
        ),
      }));
      get().pushToast({ message: `Synced "${feed.name}" to your Reddit multireddits.`, tone: 'success' });
    } catch (err) {
      get().pushToast({
        message: err instanceof Error ? err.message : 'Could not sync multireddit.',
        tone: 'error',
      });
    }
  },

  votePost: async (post, dir) => {
    if (post.origin) return;
    const current = get().entities[post.fullName] || originalOf(post);
    const prevLikes = current.likes;
    const prevScore = current.score;
    const { nextLikes, nextScore } = computeVoteTransition(prevLikes, prevScore, dir);
    const mutId = `vote_${post.fullName}_${Date.now()}`;
    const mutation: OutboxMutation = {
      id: mutId,
      type: 'vote',
      targetFullName: post.fullName,
      payload: { dir: nextLikes },
      createdAt: Date.now(),
      attempts: 0,
    };

    triggerHaptic(10, get().settings.hapticFeedback);

    // Optimistic normalized entity update
    set((state) => ({
      entities: {
        ...state.entities,
        [post.fullName]: { ...current, likes: nextLikes, score: nextScore },
      },
      activeCommentsPost:
        state.activeCommentsPost?.fullName === post.fullName
          ? { ...state.activeCommentsPost, likes: nextLikes, score: nextScore }
          : state.activeCommentsPost,
      outbox: [...state.outbox, mutation],
    }));

    try {
      await apiClient.vote(post.fullName, nextLikes);
      set((state) => ({
        outbox: state.outbox.filter((m) => m.id !== mutId),
      }));
    } catch (err) {
      // Rollback optimistic update on failure
      set((state) => ({
        entities: {
          ...state.entities,
          [post.fullName]: { ...current, likes: prevLikes, score: prevScore },
        },
        activeCommentsPost:
          state.activeCommentsPost?.fullName === post.fullName
            ? { ...state.activeCommentsPost, likes: prevLikes, score: prevScore }
            : state.activeCommentsPost,
        outbox: state.outbox.filter((m) => m.id !== mutId),
      }));
      get().pushToast({
        message: err instanceof Error ? err.message : 'Vote could not be synced to Reddit.',
        tone: 'error',
      });
    }
  },

  toggleSavePost: async (post) => {
    if (post.origin) return;
    const current = get().entities[post.fullName] || originalOf(post);
    const prevSaved = current.saved;
    const nextSaved = !prevSaved;
    const mutId = `save_${post.fullName}_${Date.now()}`;
    const mutation: OutboxMutation = {
      id: mutId,
      type: 'save',
      targetFullName: post.fullName,
      payload: { save: nextSaved },
      createdAt: Date.now(),
      attempts: 0,
    };

    triggerHaptic(12, get().settings.hapticFeedback);

    set((state) => ({
      entities: {
        ...state.entities,
        [post.fullName]: { ...current, saved: nextSaved },
      },
      savedAtByPost: nextSaved
        ? { ...state.savedAtByPost, [post.fullName]: Date.now() }
        : state.savedAtByPost,
      activeCommentsPost:
        state.activeCommentsPost?.fullName === post.fullName
          ? { ...state.activeCommentsPost, saved: nextSaved }
          : state.activeCommentsPost,
      outbox: [...state.outbox, mutation],
    }));

    if (nextSaved) {
      persistLightweightPrefs(get());
    }

    try {
      await apiClient.save(post.fullName, nextSaved);
      set((state) => ({
        outbox: state.outbox.filter((m) => m.id !== mutId),
      }));
      if (nextSaved) keepPosts([current]);
      else void dropKept(post.fullName);
      get().pushToast({
        message: nextSaved ? 'Saved to your Reddit library.' : 'Removed from saved.',
        tone: 'info',
      });
    } catch (err) {
      set((state) => ({
        entities: {
          ...state.entities,
          [post.fullName]: { ...current, saved: prevSaved },
        },
        outbox: state.outbox.filter((m) => m.id !== mutId),
      }));
      get().pushToast({
        message: err instanceof Error ? err.message : 'Could not update saved state.',
        tone: 'error',
      });
    }
  },

  toggleHidePost: async (post, explicitHide) => {
    if (post.origin) return;
    const current = get().entities[post.fullName] || originalOf(post);
    const prevHidden = current.hidden;
    const nextHidden = explicitHide ?? !prevHidden;
    const mutId = `hide_${post.fullName}_${Date.now()}`;
    const mutation: OutboxMutation = {
      id: mutId,
      type: 'hide',
      targetFullName: post.fullName,
      payload: { hide: nextHidden },
      createdAt: Date.now(),
      attempts: 0,
    };

    set((state) => ({
      entities: {
        ...state.entities,
        [post.fullName]: { ...current, hidden: nextHidden },
      },
      outbox: [...state.outbox, mutation],
    }));

    if (nextHidden) {
      get().pushToast({
        message: 'Post hidden on Reddit.',
        tone: 'info',
        undoLabel: 'Undo',
        undoAction: () => {
          get().toggleHidePost(post, false);
        },
      });
    }

    try {
      await apiClient.hide(post.fullName, nextHidden);
      set((state) => ({
        outbox: state.outbox.filter((m) => m.id !== mutId),
      }));
    } catch (err) {
      set((state) => ({
        entities: {
          ...state.entities,
          [post.fullName]: { ...current, hidden: prevHidden },
        },
        outbox: state.outbox.filter((m) => m.id !== mutId),
      }));
      get().pushToast({
        message: err instanceof Error ? err.message : 'Could not hide post on Reddit.',
        tone: 'error',
      });
    }
  },

  toggleSubscribe: async (subreddit) => {
    const clean = normalizeSubKey(subreddit);
    const currentlySubbed = get().account.subscribedSubs.includes(clean);
    const action = currentlySubbed ? 'unsub' : 'sub';
    const mutId = `sub_${clean}_${Date.now()}`;
    const mutation: OutboxMutation = {
      id: mutId,
      type: 'subscribe',
      targetFullName: `r/${clean}`,
      payload: { subreddit: clean, action },
      createdAt: Date.now(),
      attempts: 0,
    };

    const prevSubs = get().account.subscribedSubs;
    const nextSubs = currentlySubbed
      ? prevSubs.filter((s) => s !== clean)
      : [...prevSubs, clean].sort();

    set((state) => ({
      account: { ...state.account, subscribedSubs: nextSubs },
      activeSubredditAbout:
        state.activeSubredditAbout && normalizeSubKey(state.activeSubredditAbout.name) === clean
          ? { ...state.activeSubredditAbout, userIsSubscriber: !currentlySubbed }
          : state.activeSubredditAbout,
      outbox: [...state.outbox, mutation],
    }));

    try {
      await apiClient.subscribe(clean, action);
      set((state) => ({
        outbox: state.outbox.filter((m) => m.id !== mutId),
      }));
      get().pushToast({
        message: currentlySubbed ? `Left r/${clean}.` : `Joined r/${clean}.`,
        tone: 'success',
      });
    } catch (err) {
      set((state) => ({
        account: { ...state.account, subscribedSubs: prevSubs },
        outbox: state.outbox.filter((m) => m.id !== mutId),
      }));
      get().pushToast({
        message: err instanceof Error ? err.message : 'Subscription change failed.',
        tone: 'error',
      });
    }
  },

  markPostRead: (postId, read = true) => {
    if (read && get().incognitoMode) return;
    set((state) => {
      const next = new Set(state.readPostIds);
      if (read) next.add(postId);
      else next.delete(postId);
      return { readPostIds: next };
    });
    persistLightweightPrefs(get());
  },

  markVisibleRead: (postIds) => {
    if (get().incognitoMode) return;
    set((state) => {
      const next = new Set(state.readPostIds);
      postIds.forEach((id) => next.add(id));
      return { readPostIds: next };
    });
    persistLightweightPrefs(get());
    get().pushToast({ message: `Marked ${postIds.length} posts as read.`, tone: 'info' });
  },

  updateSettings: (patch) => {
    let nextMutedSync: { muted: boolean; volume: number } | null = null;
    set((state) => {
      const normalizedPatch: Partial<ViewerSettings> = { ...patch };
      if (patch.statsNsfwDisplay) {
        normalizedPatch.blurNsfwInWrapped = patch.statsNsfwDisplay === 'blur';
      } else if (typeof patch.blurNsfwInWrapped === 'boolean') {
        normalizedPatch.statsNsfwDisplay = patch.blurNsfwInWrapped ? 'blur' : 'show';
      }
      if (patch.mediaQuality) {
        normalizedPatch.preferOriginalImages = patch.mediaQuality === 'max';
      }
      if (patch.alwaysPlayWithSound === true) {
        normalizedPatch.defaultMuted = false;
      }
      if (patch.enableSavedFeeds === false) void clearSavedFeeds();
      const next = { ...state.settings, ...normalizedPatch };
      applyThemeToDocument(next);

      let nextGlobalMuted = state.globalVideoMuted;
      if (patch.alwaysPlayWithSound === true) {
        nextGlobalMuted = false;
        nextMutedSync = { muted: false, volume: next.defaultVolume };
      } else if (patch.alwaysPlayWithSound === false && next.defaultMuted) {
        nextGlobalMuted = true;
        nextMutedSync = { muted: true, volume: next.defaultVolume };
      } else if (typeof patch.defaultMuted === 'boolean' && !next.alwaysPlayWithSound) {
        nextGlobalMuted = patch.defaultMuted;
        nextMutedSync = { muted: patch.defaultMuted, volume: next.defaultVolume };
      }

      return { settings: next, globalVideoMuted: nextGlobalMuted };
    });
    if (nextMutedSync && typeof window !== 'undefined') {
      window.dispatchEvent(new CustomEvent('viewer:audio-pref-sync', { detail: nextMutedSync }));
    }
    persistLightweightPrefs(get());
    if (patch.keepSaved || patch.keepLimitGb) keepSettingsChanged();
    if (patch.keepSaved === 'all') void get().keepAllSaved();
    if (patch.enableCreatorCounts) void get().checkCreatorNews();
    if (typeof patch.enableErrorLog === 'boolean') {
      setErrorLog(patch.enableErrorLog);
      if (!isNativeCapacitor()) {
        void fetch('/api/error-log', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ on: patch.enableErrorLog }),
        }).catch(() => {});
      }
    }
  },

  applyExperiencePreset: (presetId) => {
    const preset = EXPERIENCE_PRESETS.find((p) => p.id === presetId);
    if (!preset) return;
    get().updateSettings(preset.settings);
    get().pushToast({ message: `Switched theme to ${preset.name}`, tone: 'info' });
  },

  addSearchHistory: (termOrEntry) => {
    if (get().incognitoMode) return;
    const input =
      typeof termOrEntry === 'string'
        ? /^\/?r\/[a-z0-9_]+$/i.test(termOrEntry.trim())
          ? {
              query: termOrEntry.trim(),
              kind: 'sub' as const,
              scopeSub: normalizeSubKey(termOrEntry.trim()),
            }
          : { query: termOrEntry.trim(), kind: 'posts' as const }
        : termOrEntry;
    if (!input.query.trim()) return;
    set((state) => ({
      searchHistory: addEntryToHistory(state.searchHistory, input),
    }));
    persistLightweightPrefs(get());
  },

  removeSearchHistory: (idOrTerm) => {
    set((state) => ({
      searchHistory: state.searchHistory.filter(
        (entry) => entry.id !== idOrTerm && entry.query !== idOrTerm,
      ),
    }));
    persistLightweightPrefs(get());
  },

  clearSearchHistory: () => {
    set({ searchHistory: [] });
    persistLightweightPrefs(get());
  },

  muteSubreddit: (sub) => {
    const clean = normalizeSubKey(sub);
    if (!clean) return;
    const prev = get().settings.mutedSubreddits;
    if (prev.includes(clean)) return;
    get().updateSettings({ mutedSubreddits: [...prev, clean] });
    get().pushToast({ message: `Muted r/${clean} from feeds.`, tone: 'info' });
  },

  unmuteSubreddit: (sub) => {
    const clean = normalizeSubKey(sub);
    get().updateSettings({
      mutedSubreddits: get().settings.mutedSubreddits.filter((s) => s !== clean),
    });
  },

  exportBackupJson: () => {
    const st = get();
    return JSON.stringify(
      {
        version: 3,
        exportedAt: new Date().toISOString(),
        weightsBySub: st.weightsBySub,
        customFeeds: st.feeds.filter((f) => f.kind === 'custom'),
        settings: st.settings,
        searchHistory: st.searchHistory,
        activityStats: currentLedger(),
      },
      null,
      2,
    );
  },

  importBackupJson: (jsonText) => {
    try {
      const parsed = JSON.parse(jsonText) as Partial<StoredLocalPrefs> & {
        activityStats?: ActivityStatsLedger;
      };
      let mergedStats: ActivityStatsLedger | null = null;
      set((state) => {
        const nextSettings = { ...state.settings, ...stripReservedSettings(parsed.settings || {}) };
        applyThemeToDocument(nextSettings);
        const existingMultis = state.feeds.filter((f) => f.kind === 'multi');
        const importedCustom = Array.isArray(parsed.customFeeds)
          ? parsed.customFeeds.map((f) => ({ ...f, kind: 'custom' as const }))
          : state.feeds.filter((f) => f.kind === 'custom');
        if (parsed.activityStats && typeof parsed.activityStats === 'object') {
          mergedStats = mergeActivityStats(currentLedger(), parsed.activityStats);
        }
        return {
          weightsBySub: { ...state.weightsBySub, ...(parsed.weightsBySub || {}) },
          feeds: [...existingMultis, ...importedCustom],
          settings: nextSettings,
          searchHistory: Array.isArray(parsed.searchHistory)
            ? mergeSearchHistories(state.searchHistory, normalizeHistoryList(parsed.searchHistory))
            : state.searchHistory,
        };
      });
      persistLightweightPrefs(get());
      if (mergedStats) {
        persistStatsLedger(mergedStats, true);
      }
      get().pushToast({ message: 'Backup imported successfully (stats merged safely).', tone: 'success' });
      return true;
    } catch {
      get().pushToast({ message: 'Invalid backup JSON file.', tone: 'error' });
      return false;
    }
  },

  openComments: (post) => {
    if (post.origin) {
      get().openReel([post], 0, `u/${post.author}`);
      return;
    }
    get().markPostRead(post.id, true);
    get().recordPostView(post);
    if (!get().activeCommentsPost) pushBrowserHistoryEntry();
    set({ activeCommentsPost: post, activeProfileUser: null });
  },

  closeComments: () => set({ activeCommentsPost: null, activeCommentsFullscreen: false }),
  setActiveCommentsFullscreen: (full) => set({ activeCommentsFullscreen: full }),

  openUserProfile: (username) => {
    const clean = username.trim().replace(/^u\//i, '');
    if (!clean || clean === '[deleted]') return;
    get().recordUserVisit(clean);
    if (!get().activeProfileUser) pushBrowserHistoryEntry();
    set({ activeProfileUser: clean });
  },
  closeUserProfile: () => set({ activeProfileUser: null }),

  expandUserProfileToPage: (username) => {
    const clean = username.trim().replace(/^u\//i, '');
    if (!clean || clean === '[deleted]') return;
    // Opening the full page from the profile card is the same visit.
    if (get().activeProfileUser?.toLowerCase() !== clean.toLowerCase()) get().recordUserVisit(clean);
    const st = get();
    const isSameUser = st.section === 'user' && st.activeUserPage?.toLowerCase() === clean.toLowerCase();
    const nextNavStack = isSameUser
      ? st.navStack
      : pushNavEntry(st.navStack, captureCurrentNavEntry(st, st.activeCommentsPost));
    if (!isSameUser) pushBrowserHistoryEntry();
    set({
      section: 'user',
      activeUserPage: clean,
      activeProfileUser: null,
      activeCommentsPost: null,
      activeCommentsFullscreen: false,
      reelContext: null,
      commandOpen: false,
      mobileSheetOpen: 'none',
      navStack: nextNavStack,
    });
    const scrollEl = typeof document !== 'undefined' ? document.getElementById('viewer-main-scroll') : null;
    if (scrollEl) scrollEl.scrollTop = 0;
  },

  navigateBack: () => {
    const st = get();
    // 1. Close topmost transient overlay/popup first
    if (st.wall) {
      set({ wall: null });
      return true;
    }
    if (st.commandOpen) {
      set({ commandOpen: false, commandSearchPreset: null });
      return true;
    }
    if (st.rightMenuOpen) {
      set({ rightMenuOpen: false });
      return true;
    }
    if (st.mobileSheetOpen !== 'none') {
      set({ mobileSheetOpen: 'none' });
      return true;
    }
    if (st.reelContext) {
      get().closeReel();
      return true;
    }
    if (st.selection) {
      set({ selection: null });
      return true;
    }
    if (st.activeProfileUser) {
      set({ activeProfileUser: null });
      return true;
    }
    if (st.activeCommentsPost && st.settings.layoutMode !== 'split') {
      set({ activeCommentsPost: null, activeCommentsFullscreen: false });
      return true;
    }
    if (st.balancesDrawerOpen) {
      set({ balancesDrawerOpen: false });
      return true;
    }

    // 2. Pop navigation stack (chained subreddits, full-page user feeds, search, or previous post)
    const { previous, nextStack } = popNavEntry(st.navStack);
    if (!previous) return false;

    if (previous.kind === 'feed') {
      set({
        section: 'feed',
        activeFeedId: previous.feedId,
        activeSubreddit: previous.subreddit,
        activeSubredditAbout: previous.subreddit ? subAboutCache.get(previous.subreddit) || null : null,
        activeFlairFilters: [],
        subFilter: null,
        visibleCount: INITIAL_VISIBLE_COUNT,
        lockedOrderIds: [],
        navStack: nextStack,
        activeCommentsPost: previous.restoreCommentsPost ?? null,
        returnToSearch: false,
      });
      if (previous.position) {
        void get().loadActiveFeed(false, previous.position);
      } else {
        void get()
          .loadActiveFeed(false)
          .then(() => restoreMainScrollTop(previous.scrollTop));
      }
      return true;
    }

    if (previous.kind === 'search') {
      set({
        section: 'search',
        navStack: nextStack,
        activeCommentsPost: previous.restoreCommentsPost ?? null,
      });
      restoreMainScrollTop(previous.scrollTop);
      return true;
    }

    if (previous.kind === 'user') {
      set({
        section: 'user',
        activeUserPage: previous.username,
        navStack: nextStack,
        activeCommentsPost: previous.restoreCommentsPost ?? null,
      });
      restoreMainScrollTop(previous.scrollTop);
      return true;
    }

    set({
      section: previous.section,
      ...(previous.suggest ? { suggest: previous.suggest as SuggestState } : {}),
      navStack: nextStack,
      activeCommentsPost: previous.restoreCommentsPost ?? null,
    });
    restoreMainScrollTop(previous.scrollTop);
    return true;
  },

  openReel: (posts, initialIndex = 0, title, initialSlideIndex = 0, initialViewMode) => {
    if (!get().reelContext) pushBrowserHistoryEntry();
    const clampedIdx = Math.max(0, Math.min(initialIndex, Math.max(0, posts.length - 1)));
    const st = get();
    const inFeed = new Set(st.section === 'feed' ? st.getRankedFeedPosts().map((p) => p.id) : []);
    set({
      reelContext: {
        posts,
        initialIndex: clampedIdx,
        initialSlideIndex,
        initialViewMode,
        title,
        fromFeed: posts.length > 1 && posts.every((p) => inFeed.has(p.id)),
        openedAt: Date.now(),
      },
      reelActivePostId: posts[clampedIdx]?.id ?? null,
    });
  },

  setReelActivePostId: (postId) => {
    if (get().reelActivePostId !== postId) {
      set({ reelActivePostId: postId });
    }
  },

  closeReel: (opts) => {
    const st = get();
    const shouldSync = opts?.syncScroll !== false;
    const fallbackPost =
      st.reelContext?.posts[st.reelContext.initialIndex] ?? st.reelContext?.posts[0] ?? null;
    const targetPostId = shouldSync ? opts?.postId || st.reelActivePostId || fallbackPost?.id || null : null;

    let nextVisibleCount = st.visibleCount;
    if (targetPostId && st.section === 'feed') {
      const rankedIds = st.getRankedFeedPosts().map((p) => p.id);
      nextVisibleCount = computeVisibleCountForAnchor(rankedIds, targetPostId, st.visibleCount, 12);
    }

    set({
      reelContext: null,
      reelActivePostId: null,
      visibleCount: nextVisibleCount,
      ...(targetPostId
        ? {
            pendingScrollAnchor: {
              postId: targetPostId,
              topOffset: 16,
            },
          }
        : {}),
    });
  },

  toggleLazyMode: () => {
    set((state) => ({
      lazyActive: !state.lazyActive,
      lazyPaused: false,
    }));
  },

  setLazyPaused: (paused) => set({ lazyPaused: paused }),

  pushToast: (toast) => {
    const id = `toast_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
    set((state) => ({ toasts: [...state.toasts.slice(-2), { ...toast, id }] }));
    window.setTimeout(() => {
      get().dismissToast(id);
    }, toast.undoAction ? 5000 : 3200);
  },

  dismissToast: (id) =>
    set((state) => ({ toasts: state.toasts.filter((t) => t.id !== id) })),

  getRankedFeedPosts: () => rankedFeedPosts(get()),

  getBalances: () => {
    const st = get();
    const activeSubs = st.getActiveSubreddits();
    return memoBalances(
      [activeSubs, st.postsBySub, st.entities, st.weightsBySub, st.readPostIds, st.cursorsBySub, st.exhaustedSubs, st.errorsBySub],
      () => {
        const postsMap: Record<string, RedditPost[]> = {};
        for (const sub of activeSubs) {
          const key = normalizeSubKey(sub);
          postsMap[key] = (st.postsBySub[key] || [])
            .map((id) => st.entities[id])
            .filter((p): p is RedditPost => Boolean(p));
        }
        return computeSubredditBalances(
          activeSubs,
          postsMap,
          st.weightsBySub,
          st.readPostIds,
          st.cursorsBySub,
          st.exhaustedSubs,
          st.errorsBySub,
        );
      },
    );
  },
}));

type ReelSource = () => { posts: RedditPost[]; hasMore: boolean; loadMore?: () => Promise<void> };
/** The list on the page behind the reel. */
let reelSource: ReelSource | null = null;
let reelExtending = false;
export function setReelSource(source: ReelSource | null, only?: ReelSource): void {
  if (!only || reelSource === only) reelSource = source;
}

/** The posts of the page that is open, in the order they are shown. */
function postsOnScreen(): RedditPost[] {
  const st = store.getState();
  const posts = st.section === 'feed' ? st.getRankedFeedPosts() : reelSource?.().posts || [];
  return posts.map((p) => st.entities[p.fullName] || originalOf(p));
}
let lastPicked: string | null = null;
let checkingNews = false;
let wallExtending = false;
const fitsWall = (p: RedditPost, st: ViewerStoreState) =>
  (p.mediaKind === 'video' || p.mediaKind === 'gif') && Boolean(p.video?.mp4Url) && !(st.settings.nsfwMode === 'hide' && p.over18);
const currentPageKey = () => {
  const st = store.getState();
  return [st.section, st.activeFeedId, st.libraryTab, st.activeFolderId].join('|');
};
/** Loads more of the open page until enough new videos turned up, nothing more comes, or it takes too long. */
async function findWallVideos(have: Set<string>, want: number, goOn: () => boolean, onFound?: (posts: RedditPost[]) => void): Promise<RedditPost[]> {
  const found: RedditPost[] = [];
  const collect = () => {
    const extra = postsOnScreen().filter((p) => !have.has(p.fullName) && fitsWall(p, store.getState()));
    for (const p of extra) have.add(p.fullName);
    found.push(...extra);
    if (extra.length > 0) onFound?.(extra);
  };
  wallExtending = true;
  try {
    collect();
    const until = Date.now() + 25_000;
    let empty = 0;
    while (found.length < want && empty < 3 && Date.now() < until && goOn()) {
      const st = store.getState();
      const before = postsOnScreen().length;
      if (st.section === 'feed') {
        const plan = planFeed(st);
        const reqId = feedRequestSeq;
        if (!plan) break;
        await deepenFeed(plan, () => reqId === feedRequestSeq, before + 60);
      } else {
        if (!reelSource?.().hasMore) break;
        await reelSource().loadMore?.();
      }
      // The page has to draw before its list is up to date, and may already have been loading
      for (let i = 0; i < 15 && postsOnScreen().length === before; i += 1) await new Promise((r) => setTimeout(r, 100));
      empty = postsOnScreen().length > before ? 0 : empty + 1;
      if (goOn()) collect();
    }
  } catch {
    // Asked again at the next clip
  } finally {
    wallExtending = false;
  }
  return found;
}
/** How many posts of followed creators came since they were last looked at. */
export const newFromCreators = (st: Pick<ViewerStoreState, 'creatorNews' | 'followedUsers' | 'creatorVisits' | 'settings'>) =>
  st.settings.enableCreatorCounts ? countNews(st.creatorNews, st.followedUsers, st.creatorVisits) : { total: 0, more: false, creators: 0 };

const libraryFills = new Map<string, { at: number; posts: number; promise: Promise<void> }>();
/** Asked for in this session, so a deleted post or video is not asked for again and again. */
const askedPosts = new Set<string>();
const askedVideos = new Set<string>();

const suggestions = createSuggestions({
  store,
  reconcile: (post, existing) => reconcilePostEntity(post, existing, store.getState().outbox),
  plays: () => getPostPlays(currentLedger()),
  loadLibrary: (tab, posts) => store.getState().loadWholeLibrary(tab, posts),
});

// The feed's own videos are looked up while a length or sound filter is on
store.subscribe((st, prev) => {
  if (st.incognitoMode !== prev.incognitoMode) saveVideoFacts(!st.incognitoMode);
  if (st.section !== 'feed' || (st.durationFilter === 'all' && !st.hasSoundOnly)) return;
  if (st.postsBySub === prev.postsBySub && st.durationFilter === prev.durationFilter && st.hasSoundOnly === prev.hasSoundOnly) return;
  const posts: RedditPost[] = [];
  for (const sub of st.getActiveSubreddits()) {
    for (const id of (st.postsBySub[normalizeSubKey(sub)] || []).slice(0, 100)) if (st.entities[id]) posts.push(st.entities[id]);
  }
  void st.learnVideoFacts(posts);
});

const searchEngine = createSearchEngine({
  store,
  reconcile: (post, existing) => reconcilePostEntity(post, existing, store.getState().outbox),
  scrollTop: getMainScrollTop,
});

installUndo({
  store,
  capturePosition: captureFeedPosition,
  scrollTo: restoreMainScrollTop,
  persist: () => persistLightweightPrefs(store.getState()),
});

// Picked posts belong to the page they were picked on
store.subscribe((now, before) => {
  if (!now.selection) return;
  const moved = (['section', 'activeFeedId', 'activeSubreddit', 'activeUserPage', 'libraryTab', 'activeFolderId'] as const)
    .some((k) => now[k] !== before[k]);
  if (moved || !now.settings.enableMultiSelect) store.setState({ selection: null });
});

const useTrackedStore = createTrackedHook(store, ['getRankedFeedPosts', 'getActiveSubreddits', 'getBalances']);

function useStore(): ViewerStoreState;
function useStore<T>(selector: (state: ViewerStoreState) => T): T;
function useStore<T>(selector?: (state: ViewerStoreState) => T) {
  // A component always calls this the same way, so the order of hooks never changes
  return selector ? store(selector) : useTrackedStore();
}

export const useViewerStore = Object.assign(useStore, {
  getState: store.getState,
  setState: store.setState,
  subscribe: store.subscribe,
});
