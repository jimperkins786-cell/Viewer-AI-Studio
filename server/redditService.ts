import { askTwice, giveUpAfter } from '../src/core/askTwice';
import { readRedgifsPage, redgifsSearchUrl, redgifsUserUrl, type RedgifsPage, type RedgifsSearchParams } from '../src/core/redgifsPosts';
import { isBlockedBySafetyGuard, isConfirmedDrawnOr3D, isUnsafeText } from '../src/core/contentSafety';
import { fetchFlairsOfSub, type FlairOption } from '../src/core/flairs';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type {
  AccountInfo,
  CommentNode,
  CommentSort,
  GalleryItem,
  InboxBox,
  InboxMessage,
  Multireddit,
  RedditPost,
  SortMode,
  SubredditAbout,
  TimeWindow,
  UserProfile,
} from '../src/core/types';
import {
  decodeHtmlEntities,
  detectIsComic,
  extractImgurAlbumId,
  normalizeRedditPost,
  parseCommentTree,
} from '../src/core/mediaResolver';
import { normalizeSubKey } from '../src/core/ranking';
import { readCommentList, type CommentListAnswer, type CommentListAsk } from '../src/core/commentSearch';
import { createListingFetcher, type CachedListing } from '../src/core/listingFetcher';
import {
  mergeActivityStats,
  type ActivityStatsLedger,
} from '../src/core/activityStats';
import { mergePrefsPayloads, samePrefs } from '../src/core/prefsSync';
import type { PersistedPrefsPayload } from '../src/core/apiClient';
import {
  SEED_INBOX,
  SEED_POSTS_BY_SUB,
  getSeedCommentsForPost,
  getSeedSubredditAbout,
} from '../src/core/seedData';
import { getWebCallbackRedirectUri } from './oauthHelpers';
import {
  extractAuthCodeRobust,
  raceRedditAudioUrl,
  type BatchResolveRequest,
  type BatchResolveResponse,
  type ResolvedRedgifsMedia,
  type ResolvedStreamableMedia,
} from '../src/core/mediaAccelerator';

export const DEFAULT_REDDIT_CLIENT_ID = '3cxkUpNMppgZuTedAFjOSQ';
export const INSTALLED_REDIRECT_URI = 'http://127.0.0.1';
export const REDDIT_USER_AGENT = 'viewer-reddit/1.0 (personal equalized reader)';
export const REDDIT_SCOPES = [
  'identity',
  'mysubreddits',
  'read',
  'vote',
  'save',
  'history',
  'subscribe',
  'submit',
  'report',
  'privatemessages',
];

const DATA_DIR = path.resolve(process.env['VIEWER_DATA_DIR'] || process.cwd());
const SESSION_FILE = path.join(DATA_DIR, '.reddit-user-session.json');
const APP_TOKEN_FILE = path.join(DATA_DIR, '.reddit-app-token.json');
const PREFS_FILE = path.join(DATA_DIR, '.viewer-prefs.json');
const STATS_FILE = path.join(DATA_DIR, '.viewer-stats.json');

export interface RedditUserSession {
  accessToken: string;
  tokenType: string;
  scope: string;
  obtainedAt: number;
  expiresAt: number;
  refreshToken: string;
  redirectUri: string;
}

interface CacheEntry<T> {
  value: T;
  expiresAt: number;
}

class BoundedTtlCache<T> {
  private map = new Map<string, CacheEntry<T>>();
  constructor(private maxEntries = 300) {}

  get(key: string): T | null {
    const entry = this.map.get(key);
    if (!entry) return null;
    if (entry.expiresAt <= Date.now()) {
      this.map.delete(key);
      return null;
    }
    // True LRU: promote accessed entry to most-recently-used position
    this.map.delete(key);
    this.map.set(key, entry);
    return entry.value;
  }

  set(key: string, value: T, ttlMs: number): void {
    if (this.map.has(key)) {
      this.map.delete(key);
    }
    while (this.map.size >= this.maxEntries) {
      const oldest = this.map.keys().next().value;
      if (!oldest) break;
      this.map.delete(oldest);
    }
    this.map.set(key, { value, expiresAt: Date.now() + ttlMs });
  }

  clear(): void {
    this.map.clear();
  }

  values(): IterableIterator<CacheEntry<T>> {
    return this.map.values();
  }

  deleteMatching(predicate: (key: string) => boolean): void {
    for (const key of Array.from(this.map.keys())) {
      if (predicate(key)) this.map.delete(key);
    }
  }
}

export function getRedditClientId(): string {
  return (process.env['REDDIT_CLIENT_ID'] || '').trim() || DEFAULT_REDDIT_CLIENT_ID;
}

function getBasicAuthHeader(): string {
  const clientId = getRedditClientId();
  return `Basic ${Buffer.from(`${clientId}:`).toString('base64')}`;
}

function atomicWriteJson(targetPath: string, data: unknown): void {
  const dir = path.dirname(targetPath);
  if (!fs.existsSync(dir)) {
    fs.mkdirSync(dir, { recursive: true });
  }
  // Same-directory temp file prevents cross-volume renameSync failures
  const tmpPath = `${targetPath}.${process.pid}.${Date.now()}.tmp`;
  fs.writeFileSync(tmpPath, JSON.stringify(data, null, 2), 'utf8');
  fs.renameSync(tmpPath, targetPath);
}

// Persistent session state
let cachedUserSession: RedditUserSession | null | undefined;
let refreshInflight: Promise<RedditUserSession | null> | null = null;

// App-only anonymous token state
let appToken: { accessToken: string; expiresAt: number } | null = null;
let appTokenInflight: Promise<string | null> | null = null;
const DEVICE_ID = crypto.randomBytes(12).toString('hex');

// Dynamic rate limit tracking (Reddit OAuth gives ~1000 requests per 10-min window)
const MAX_REQUESTS_PER_MINUTE = 900;
const DEFAULT_WINDOW_BUDGET = 600;
let rateLimitRemaining = DEFAULT_WINDOW_BUDGET;
let rateLimitResetAt = Date.now() + 60_000;
const requestTimestamps: number[] = [];

// Bounded TTL caches (patched in place on mutations so stale state never snaps back!)
const postsCache = new BoundedTtlCache<CachedListing>(2500);
const commentsCache = new BoundedTtlCache<{
  post?: RedditPost;
  comments: CommentNode[];
  moreIds: string[];
  moreCount: number;
}>(120);
const aboutCache = new BoundedTtlCache<SubredditAbout>(200);
const flairCache = new BoundedTtlCache<FlairOption[]>(200);
const meSyncCache = new BoundedTtlCache<AccountInfo>(4);
const audioProbeCache = new BoundedTtlCache<string | null>(200);
const galleryImageProbeCache = new BoundedTtlCache<string | null>(300);
const imgurAlbumCache = new BoundedTtlCache<GalleryItem[] | null>(200);
const redgifsTokenCache = new BoundedTtlCache<string>(2);
const redgifsUrlCache = new BoundedTtlCache<string>(200);
const streamableUrlCache = new BoundedTtlCache<string>(200);

function recordRateLimit(headers?: Headers): void {
  const now = Date.now();
  requestTimestamps.push(now);
  while (requestTimestamps.length > 0 && now - requestTimestamps[0] > 60_000) {
    requestTimestamps.shift();
  }
  if (!headers) return;
  const rawRem = headers.get('x-ratelimit-remaining');
  const rawReset = headers.get('x-ratelimit-reset');
  if (rawRem !== null && rawRem !== '') {
    const rem = Number(rawRem);
    if (!Number.isNaN(rem)) {
      rateLimitRemaining = Math.max(0, Math.floor(rem));
    }
  }
  if (rawReset !== null && rawReset !== '') {
    const reset = Number(rawReset);
    if (!Number.isNaN(reset) && reset > 0) {
      rateLimitResetAt = now + reset * 1000;
    }
  }
}

/**
 * Reddit allows ~1000 requests per 10-minute window and reports the real remainder in headers.
 * Keep a generous runaway-loop cap (900/min) without artificially choking normal multi-sub sweeps.
 */
export function getRemainingRateBudget(): number {
  const now = Date.now();
  while (requestTimestamps.length > 0 && now - requestTimestamps[0] > 60_000) {
    requestTimestamps.shift();
  }
  if (now >= rateLimitResetAt) {
    rateLimitRemaining = DEFAULT_WINDOW_BUDGET;
    rateLimitResetAt = now + 60_000;
  }
  const localCap = Math.max(0, MAX_REQUESTS_PER_MINUTE - requestTimestamps.length);
  return Math.min(rateLimitRemaining, localCap);
}

export function getRateLimitResetAt(): number {
  return rateLimitResetAt;
}

export function loadUserSession(): RedditUserSession | null {
  if (cachedUserSession !== undefined) return cachedUserSession;
  try {
    if (!fs.existsSync(SESSION_FILE)) {
      cachedUserSession = null;
      return null;
    }
    const raw = JSON.parse(fs.readFileSync(SESSION_FILE, 'utf8')) as RedditUserSession;
    if (raw && raw.accessToken && raw.refreshToken) {
      cachedUserSession = raw;
      return raw;
    }
  } catch {
    // Ignore malformed session file
  }
  cachedUserSession = null;
  return null;
}

export function saveUserSession(session: RedditUserSession): void {
  cachedUserSession = session;
  atomicWriteJson(SESSION_FILE, session);
}

export function clearUserSession(): void {
  cachedUserSession = null;
  meSyncCache.clear();
  postsCache.clear();
  aboutCache.clear();
  try {
    if (fs.existsSync(SESSION_FILE)) {
      fs.unlinkSync(SESSION_FILE);
    }
  } catch {
    // Ignore cleanup errors
  }
}

export function loadServerPrefs(): Record<string, unknown> | null {
  try {
    if (!fs.existsSync(PREFS_FILE)) return null;
    return JSON.parse(fs.readFileSync(PREFS_FILE, 'utf8')) as Record<string, unknown>;
  } catch {
    return null;
  }
}

/** Merges with the stored copy, so two windows or browsers cannot overwrite each other. */
export function saveServerPrefs(prefs: Record<string, unknown>): PersistedPrefsPayload {
  const stored = loadServerPrefs();
  const next = mergePrefsPayloads(stored, prefs);
  if (!stored || !samePrefs(stored as unknown as PersistedPrefsPayload, next)) atomicWriteJson(PREFS_FILE, next);
  return next;
}

const STATS_BACKUP_FILE = `${STATS_FILE}.bak`;

function isValidStatsLedger(val: unknown): val is ActivityStatsLedger {
  return Boolean(
    val &&
      typeof val === 'object' &&
      'devices' in (val as Record<string, unknown>) &&
      typeof (val as ActivityStatsLedger).devices === 'object',
  );
}

export function loadServerStats(): ActivityStatsLedger | null {
  for (const candidate of [STATS_FILE, STATS_BACKUP_FILE]) {
    try {
      if (!fs.existsSync(candidate)) continue;
      const parsed = JSON.parse(fs.readFileSync(candidate, 'utf8'));
      if (isValidStatsLedger(parsed)) return parsed;
    } catch {
      // Try backup if primary file is corrupted
    }
  }
  return null;
}

export function saveServerStats(
  incoming: ActivityStatsLedger,
  replace = false,
): ActivityStatsLedger {
  const existing = replace ? null : loadServerStats();
  const next = replace ? incoming : mergeActivityStats(existing, incoming);
  if (existing || replace) {
    try {
      // After a reset the backup must not keep the old numbers either.
      atomicWriteJson(STATS_BACKUP_FILE, existing || next);
    } catch {
      // ignore backup write error
    }
  }
  atomicWriteJson(STATS_FILE, next);
  return next;
}

const FALLBACK_SFW_RANDOM_SUBS = [
  'earthporn',
  'architecture',
  'analog',
  'comics',
  'interestingasfuck',
  'cityporn',
  'itookapicture',
  'cozyplaces',
  'art',
  'woodworking',
  'designporn',
  'spaceporn',
  'mechanicalkeyboards',
  'damnthatsinteresting',
  'imaginarylandscapes',
  'miniworlds',
  'oddlysatisfying',
  'streetphotography',
  'cyberpunk',
  'minimalism',
];

const FALLBACK_NSFW_RANDOM_SUBS = [
  'nsfw_gif',
  'gonewild',
  'realgirls',
  'holdthemoan',
  'nsfw',
  'nsfw_gifs',
  '60fpsporn',
  'nsfw_html5',
  'gonewildstories',
  'lingerie',
  'fitnakedgirls',
  'artgw',
  'boudoir',
  'gonewildcurvy',
  'hentai',
  'ecchi',
  'nsfwart',
  'rule34',
];

export async function resolveRandomSubreddit(
  nsfw: boolean,
  exclude?: string,
): Promise<{ subreddit: string; over18: boolean; source: 'reddit' | 'fallback' }> {
  const excludeNorm = exclude ? normalizeSubKey(exclude) : '';
  const targetUrl = nsfw
    ? 'https://www.reddit.com/r/randnsfw/'
    : 'https://www.reddit.com/r/random/';
  try {
    const resp = await fetch(targetUrl, {
      method: 'GET',
      redirect: 'manual',
      headers: {
        'User-Agent': REDDIT_USER_AGENT,
      },
      signal: AbortSignal.timeout(4500),
    });
    const loc = resp.headers.get('location') || '';
    const match = loc.match(/\/r\/([a-zA-Z0-9_]{2,32})/i);
    if (match?.[1]) {
      const resolved = normalizeSubKey(match[1]);
      if (resolved && resolved !== 'random' && resolved !== 'randnsfw' && resolved !== excludeNorm) {
        return { subreddit: resolved, over18: nsfw, source: 'reddit' };
      }
    }
  } catch {
    // Fall back to curated discovery pool when Reddit redirects are throttled
  }

  // Secondary live search fallback for NSFW or SFW communities
  try {
    const seeds = nsfw
      ? ['nsfw', 'gif', 'art', 'wild', 'clips', 'cosplay']
      : ['photo', 'art', 'design', 'space', 'comics', 'nature', 'tech'];
    const q = seeds[Math.floor(Math.random() * seeds.length)];
    const found = await searchSubreddits(q, nsfw);
    const filtered = (found.subreddits || []).filter((s) => {
      const key = normalizeSubKey(s.name);
      return key !== excludeNorm && (nsfw ? s.over18 : !s.over18);
    });
    if (filtered.length > 0) {
      const pick = filtered[Math.floor(Math.random() * filtered.length)];
      return { subreddit: normalizeSubKey(pick.name), over18: pick.over18, source: 'reddit' };
    }
  } catch {
    // Use deterministic curated pool
  }

  const pool = (nsfw ? FALLBACK_NSFW_RANDOM_SUBS : FALLBACK_SFW_RANDOM_SUBS).filter(
    (s) => s !== excludeNorm,
  );
  const pick = pool[Math.floor(Math.random() * pool.length)] || (nsfw ? 'nsfw_gif' : 'earthporn');
  return { subreddit: pick, over18: nsfw, source: 'fallback' };
}

export function extractAuthCode(codeOrUrl: string): string | null {
  return extractAuthCodeRobust(codeOrUrl);
}

export async function exchangeAuthorizationCode(
  code: string,
  redirectUri: string,
): Promise<RedditUserSession> {
  const resp = await fetch('https://www.reddit.com/api/v1/access_token', {
    method: 'POST',
    headers: {
      Authorization: getBasicAuthHeader(),
      'Content-Type': 'application/x-www-form-urlencoded',
      'User-Agent': REDDIT_USER_AGENT,
    },
    body: new URLSearchParams({
      grant_type: 'authorization_code',
      code,
      redirect_uri: redirectUri,
    }),
  });

  const data = (await resp.json().catch(() => ({}))) as {
    access_token?: string;
    refresh_token?: string;
    token_type?: string;
    scope?: string;
    expires_in?: number;
    error?: string;
    message?: string;
  };

  if (!resp.ok || !data.access_token) {
    throw new Error(data.error || data.message || `Reddit token exchange failed (${resp.status})`);
  }

  const now = Date.now();
  const session: RedditUserSession = {
    accessToken: data.access_token,
    refreshToken: data.refresh_token || '',
    tokenType: data.token_type || 'bearer',
    scope: data.scope || REDDIT_SCOPES.join(' '),
    obtainedAt: now,
    expiresAt: now + Number(data.expires_in || 3600) * 1000,
    redirectUri,
  };
  saveUserSession(session);
  meSyncCache.clear();
  postsCache.clear();
  aboutCache.clear();
  return session;
}

async function refreshUserSession(force = false): Promise<RedditUserSession | null> {
  const current = loadUserSession();
  if (!current) return null;
  if (!force && Date.now() < current.expiresAt - 60_000) {
    return current;
  }
  if (!current.refreshToken) return current;

  if (refreshInflight) return refreshInflight;

  refreshInflight = (async () => {
    try {
      const resp = await askTwice(() => fetch('https://www.reddit.com/api/v1/access_token', {
        method: 'POST',
        headers: {
          Authorization: getBasicAuthHeader(),
          'Content-Type': 'application/x-www-form-urlencoded',
          'User-Agent': REDDIT_USER_AGENT,
        },
        body: new URLSearchParams({
          grant_type: 'refresh_token',
          refresh_token: current.refreshToken,
        }),
        signal: giveUpAfter(10_000),
      }), 2500);

      if (resp.status === 400 || resp.status === 401) {
        // Token revoked by Reddit — clear session
        clearUserSession();
        return null;
      }
      if (!resp.ok) {
        // Transient error — keep existing session on disk
        return current;
      }

      const data = (await resp.json()) as {
        access_token?: string;
        refresh_token?: string;
        expires_in?: number;
        scope?: string;
        token_type?: string;
      };

      if (!data.access_token) return current;

      const now = Date.now();
      const updated: RedditUserSession = {
        ...current,
        accessToken: data.access_token,
        refreshToken: data.refresh_token || current.refreshToken, // Preserve existing refresh_token if omitted
        scope: data.scope || current.scope,
        tokenType: data.token_type || current.tokenType,
        obtainedAt: now,
        expiresAt: now + Number(data.expires_in || 3600) * 1000,
      };
      saveUserSession(updated);
      return updated;
    } catch {
      // Transient network error — keep session intact
      return current;
    } finally {
      refreshInflight = null;
    }
  })();

  return refreshInflight;
}

function readAppToken(): typeof appToken {
  try {
    const saved = JSON.parse(fs.readFileSync(APP_TOKEN_FILE, 'utf8')) as { accessToken: string; expiresAt: number; client: string };
    return saved.client === getRedditClientId() && saved.accessToken ? saved : null;
  } catch {
    return null;
  }
}

async function getAppOnlyToken(): Promise<string | null> {
  // Good for a day, so it is kept: starting the app again does not have to ask for one
  appToken ||= readAppToken();
  if (appToken && Date.now() < appToken.expiresAt - 60_000) {
    return appToken.accessToken;
  }
  if (appTokenInflight) return appTokenInflight;

  appTokenInflight = (async () => {
    try {
      const resp = await askTwice(
        () =>
          fetch('https://www.reddit.com/api/v1/access_token', {
            method: 'POST',
            headers: {
              Authorization: getBasicAuthHeader(),
              'Content-Type': 'application/x-www-form-urlencoded',
              'User-Agent': REDDIT_USER_AGENT,
            },
            body: new URLSearchParams({
              grant_type: 'https://oauth.reddit.com/grants/installed_client',
              device_id: DEVICE_ID,
            }),
            signal: giveUpAfter(10_000),
          }),
        2000,
      );
      if (!resp.ok) return null;
      const data = (await resp.json()) as { access_token?: string; expires_in?: number };
      if (!data.access_token) return null;
      appToken = {
        accessToken: data.access_token,
        expiresAt: Date.now() + Number(data.expires_in || 3600) * 1000,
      };
      try {
        atomicWriteJson(APP_TOKEN_FILE, { ...appToken, client: getRedditClientId() });
      } catch {
        // Asked for again next time
      }
      return appToken.accessToken;
    } catch {
      return null;
    } finally {
      appTokenInflight = null;
    }
  })();

  return appTokenInflight;
}

/** Gets the sign-in ready while the window is still opening, so the first posts do not wait for it. */
export function warmReddit(): void {
  void refreshUserSession()
    .then((session) => (session ? undefined : getAppOnlyToken()))
    .catch(() => {});
}

interface RedditRequestOptions {
  method?: 'GET' | 'POST' | 'PUT' | 'DELETE';
  body?: URLSearchParams | string;
  contentType?: string;
  requireUser?: boolean;
  forceAppToken?: boolean;
}

/**
 * Unified Reddit OAuth request helper with automatic 401 token refresh AND retry!
 * Eliminates the legacy bug where expired tokens dropped writes without retrying.
 */
export async function redditFetchJson<T = any>(
  endpointPath: string,
  options: RedditRequestOptions = {},
): Promise<{ data: T; authMode: 'oauth' | 'anonymous' }> {
  const {
    method = 'GET',
    body,
    contentType = 'application/x-www-form-urlencoded',
    requireUser = false,
    forceAppToken = false,
  } = options;

  const url = endpointPath.startsWith('http')
    ? endpointPath
    : `https://oauth.reddit.com${endpointPath.startsWith('/') ? endpointPath : `/${endpointPath}`}`;

  const resolveToken = async (forceRefresh: boolean): Promise<{ token: string; mode: 'oauth' | 'anonymous' }> => {
    if (!forceAppToken) {
      const userSess = await refreshUserSession(forceRefresh);
      if (userSess?.accessToken) {
        return { token: userSess.accessToken, mode: 'oauth' };
      }
    }
    if (requireUser) {
      const err = new Error('Sign in with Reddit to perform this action.') as Error & { status?: number };
      err.status = 401;
      throw err;
    }
    const anon = await getAppOnlyToken();
    if (!anon) {
      const err = new Error('Unable to reach Reddit OAuth endpoint.') as Error & { status?: number };
      err.status = 503;
      throw err;
    }
    return { token: anon, mode: 'anonymous' };
  };

  let attempt = 0;
  while (attempt < 2) {
    const { token, mode } = await resolveToken(attempt === 1);
    const headers: Record<string, string> = {
      Authorization: `Bearer ${token}`,
      'User-Agent': REDDIT_USER_AGENT,
      Accept: 'application/json',
    };
    if (body && method !== 'GET') {
      headers['Content-Type'] = contentType;
    }

    const resp = await fetch(url, {
      method,
      headers,
      body: body instanceof URLSearchParams ? body.toString() : body,
      signal: AbortSignal.timeout(method === 'GET' ? 12_000 : 7500),
    });
    recordRateLimit(resp.headers);

    if (resp.status === 401 && attempt === 0 && mode === 'oauth') {
      attempt += 1;
      continue; // Refresh token and retry exact request once!
    }

    if (resp.status === 401 && attempt === 0 && mode === 'anonymous') {
      // A kept token can be withdrawn early
      appToken = { accessToken: '', expiresAt: 0 };
      attempt += 1;
      continue;
    }

    if (resp.status === 403 && !requireUser && !forceAppToken && mode === 'oauth') {
      // Public fallback if token lacks scope for a public profile
      return redditFetchJson<T>(endpointPath, { ...options, forceAppToken: true });
    }

    if (!resp.ok) {
      const text = await resp.text().catch(() => '');
      const err = new Error(
        `Reddit API error ${resp.status}${text ? `: ${text.slice(0, 140)}` : ''}`,
      ) as Error & { status?: number };
      err.status = resp.status;
      throw err;
    }

    const text = await resp.text();
    const parsed = text ? (JSON.parse(text) as T) : ({} as T);
    return { data: parsed, authMode: mode };
  }

  throw new Error('Reddit request failed after token refresh retry.');
}

// In-place cache patching so mutations NEVER snap back when switching views!
export function patchCachedPost(
  fullName: string,
  updater: (post: RedditPost) => void,
): void {
  for (const entry of postsCache.values()) {
    for (const post of entry.value.posts) {
      if (post.fullName === fullName) {
        updater(post);
      }
    }
  }
  for (const entry of commentsCache.values()) {
    if (entry.value.post && entry.value.post.fullName === fullName) {
      updater(entry.value.post);
    }
  }
}

export function patchCachedComment(
  fullName: string,
  updater: (node: CommentNode) => void,
): void {
  const walk = (nodes: CommentNode[]) => {
    for (const node of nodes) {
      if (node.fullName === fullName) updater(node);
      if (node.replies.length > 0) walk(node.replies);
    }
  };
  for (const entry of commentsCache.values()) {
    walk(entry.value.comments);
  }
}

export async function getAccountSync(
  forceRefresh = false,
  opts?: { fastFirstPage?: boolean },
): Promise<AccountInfo> {
  const session = loadUserSession();
  const baseInfo: AccountInfo = {
    connected: false,
    username: null,
    scope: [],
    inboxCount: 0,
    subscribedSubs: [],
    multireddits: [],
    lastSyncedAt: null,
    authMode: 'anonymous',
    clientId: getRedditClientId(),
    callbackUrl: getWebCallbackRedirectUri(),
  };

  if (!session) return baseInfo;

  if (!forceRefresh) {
    const cached = meSyncCache.get('me');
    if (cached) return cached;
  }

  const collectSubsFromChildren = (children: any[], subs: string[], followedUsers: string[]) => {
    for (const ch of children) {
      const name = ch?.data?.display_name;
      if (!name) continue;
      const rawName = String(name);
      if (rawName.toLowerCase().startsWith('u_')) {
        const uname = rawName.slice(2).trim();
        if (uname) followedUsers.push(uname);
      } else {
        subs.push(normalizeSubKey(rawName));
      }
    }
  };

  try {
    // Run /api/v1/me, /api/multi/mine, AND page 1 of subscriptions in parallel
    const [meRes, multiRes, firstSubPage] = await Promise.all([
      redditFetchJson<any>('/api/v1/me?raw_json=1', { requireUser: true }),
      redditFetchJson<any[]>('/api/multi/mine?raw_json=1', { requireUser: true }).catch(() => ({
        data: [],
      })),
      redditFetchJson<any>('/subreddits/mine/subscriber?limit=100&raw_json=1', {
        requireUser: true,
      }).catch(() => ({ data: { data: { children: [], after: null } } })),
    ]);

    const subs: string[] = [];
    const followedUsers: string[] = [];
    const firstChildren = firstSubPage.data?.data?.children || [];
    collectSubsFromChildren(firstChildren, subs, followedUsers);
    let after: string | null = firstSubPage.data?.data?.after || null;

    const multireddits: Multireddit[] = (Array.isArray(multiRes.data) ? multiRes.data : [])
      .map((item: any): Multireddit | null => {
        const d = item?.data || item;
        if (!d?.path) return null;
        return {
          name: String(d.name || ''),
          displayName: decodeHtmlEntities(String(d.display_name || d.name || '')),
          path: String(d.path),
          subreddits: (Array.isArray(d.subreddits) ? d.subreddits : [])
            .map((s: any) => normalizeSubKey(String(s?.name || s || '')))
            .filter(Boolean),
          visibility: (d.visibility || 'private') as 'private' | 'public' | 'hidden',
          description: decodeHtmlEntities(String(d.description_md || '')),
          iconUrl: d.icon_url ? String(d.icon_url) : undefined,
        };
      })
      .filter((m): m is Multireddit => m !== null);

    const buildAccountInfo = (): AccountInfo => ({
      connected: true,
      username: String(meRes.data?.name || ''),
      scope: session.scope.split(/\s+/).filter(Boolean),
      inboxCount: Number(meRes.data?.inbox_count || 0),
      subscribedSubs: Array.from(new Set(subs)).sort(),
      followedUsers: Array.from(new Set(followedUsers)).sort((a, b) =>
        a.toLowerCase().localeCompare(b.toLowerCase()),
      ),
      multireddits,
      lastSyncedAt: Date.now(),
      authMode: 'oauth',
      clientId: getRedditClientId(),
      callbackUrl: getWebCallbackRedirectUri(),
    });

    const fetchRemainingPages = async () => {
      for (let page = 1; page < 10 && after; page += 1) {
        const qs = new URLSearchParams({ limit: '100', raw_json: '1', after });
        const subPage = await redditFetchJson<any>(
          `/subreddits/mine/subscriber?${qs.toString()}`,
          { requireUser: true },
        );
        const children = subPage.data?.data?.children || [];
        collectSubsFromChildren(children, subs, followedUsers);
        after = subPage.data?.data?.after || null;
        if (children.length === 0) break;
      }
      const fullInfo = buildAccountInfo();
      meSyncCache.set('me', fullInfo, 3 * 60_000);
      return fullInfo;
    };

    if (opts?.fastFirstPage) {
      const fastInfo = buildAccountInfo();
      meSyncCache.set('me', fastInfo, 3 * 60_000);
      if (after && firstChildren.length > 0) {
        void fetchRemainingPages().catch(() => {});
      }
      return fastInfo;
    }

    if (after && firstChildren.length > 0) {
      return await fetchRemainingPages();
    }

    const info = buildAccountInfo();
    meSyncCache.set('me', info, 3 * 60_000);
    return info;
  } catch {
    if (!loadUserSession()) return baseInfo;
    return {
      ...baseInfo,
      connected: true,
      scope: session.scope.split(/\s+/).filter(Boolean),
      authMode: 'oauth',
    };
  }
}

function getListingTtlMs(sort: SortMode, t?: TimeWindow): number {
  if (sort === 'new' || sort === 'rising') return 3 * 60_000;
  if (sort === 'hot' || sort === 'best') return 15 * 60_000;
  if (sort === 'top' && (t === 'all' || t === 'year')) return 6 * 60 * 60_000;
  return 30 * 60_000;
}

/**
 * Ultra-fast native Reddit Home feed (~250ms in 1 single API call instead of 75+ subreddit calls).
 * Supports best, hot, new, rising, top, controversial with pagination via `after`.
 */
export async function fetchNativeHomeFeed(params: {
  sort: SortMode;
  t: TimeWindow;
  after?: string | null;
  limit: number;
  refresh: boolean;
}): Promise<{
  postsBySub: Record<string, RedditPost[]>;
  after: string | null;
  source: 'reddit-oauth' | 'reddit-app' | 'seed';
  rateLimitRemaining: number;
  rateLimitResetAt: number;
}> {
  const hasUser = Boolean(loadUserSession());
  const cacheKey = `home|${hasUser ? 'u' : 'a'}|${params.sort}|${params.t}|${params.after || 'p1'}|${params.limit}`;
  const ttlMs = getListingTtlMs(params.sort, params.t);

  if (!params.refresh) {
    const cached = postsCache.get(cacheKey);
    if (cached) {
      const grouped: Record<string, RedditPost[]> = {};
      for (const p of cached.posts) {
        const key = normalizeSubKey(p.subreddit);
        if (!grouped[key]) grouped[key] = [];
        grouped[key].push(p);
      }
      return {
        postsBySub: grouped,
        after: cached.after,
        source: hasUser ? 'reddit-oauth' : 'reddit-app',
        rateLimitRemaining: getRemainingRateBudget(),
        rateLimitResetAt: getRateLimitResetAt(),
      };
    }
  }

  const qs = new URLSearchParams({
    limit: String(Math.min(100, Math.max(20, params.limit))),
    raw_json: '1',
  });
  if (params.sort === 'top' || params.sort === 'controversial') {
    qs.set('t', params.t);
  }
  if (params.after) {
    qs.set('after', params.after);
  }

  try {
    // When signed in, `/` (`best`, `hot`, etc.) returns the user's personalized Home feed in 1 request.
    // When anonymous, `/r/popular/${sort}` (with `best` -> `hot`) gives a crisp frontpage.
    const endpoint = hasUser
      ? `/${params.sort}?${qs.toString()}`
      : `/r/popular/${params.sort === 'best' ? 'hot' : params.sort}?${qs.toString()}`;

    const { data, authMode } = await fetchImpatiently<any>(endpoint, 3500);
    const children = data?.data?.children || [];
    const posts: RedditPost[] = children
      .filter((c: any) => c?.kind === 't3' && c?.data)
      .map((c: any, idx: number) => normalizeRedditPost(c.data, { intraSubIndex: idx }))
      .filter((p: RedditPost) => !p.stickied);
    const after: string | null = data?.data?.after || null;

    postsCache.set(cacheKey, { posts, after, requested: params.limit }, ttlMs);

    const postsBySub: Record<string, RedditPost[]> = {};
    for (const p of posts) {
      const key = normalizeSubKey(p.subreddit);
      if (!postsBySub[key]) postsBySub[key] = [];
      postsBySub[key].push(p);
    }

    return {
      postsBySub,
      after,
      source: authMode === 'oauth' ? 'reddit-oauth' : 'reddit-app',
      rateLimitRemaining: getRemainingRateBudget(),
      rateLimitResetAt: getRateLimitResetAt(),
    };
  } catch {
    return {
      postsBySub: { ...SEED_POSTS_BY_SUB },
      after: null,
      source: 'seed',
      rateLimitRemaining: getRemainingRateBudget(),
      rateLimitResetAt: getRateLimitResetAt(),
    };
  }
}

export const fetchMultiSubPosts = createListingFetcher({
  requestJson: (path) => fetchImpatiently<any>(path, 3000),
  parsePost: (raw, intraSubIndex) => normalizeRedditPost(raw, { intraSubIndex }),
  cache: postsCache,
  ttlMs: getListingTtlMs,
  budget: getRemainingRateBudget,
  resetAt: getRateLimitResetAt,
  seedPosts: SEED_POSTS_BY_SUB,
  concurrency: 48,
});

export async function fetchPostComments(
  permalink: string,
  sort: CommentSort,
  refresh = false,
): Promise<{
  post?: RedditPost;
  comments: CommentNode[];
  moreIds: string[];
  moreCount: number;
  source: 'reddit' | 'seed';
}> {
  const cleanPath = permalink.startsWith('/') ? permalink : `/${permalink}`;
  const cacheKey = `${cleanPath}|${sort}`;
  if (!refresh) {
    const cached = commentsCache.get(cacheKey);
    if (cached) return { ...cached, source: 'reddit' };
  }

  try {
    const qs = new URLSearchParams({
      sort,
      limit: '500',
      depth: '10',
      raw_json: '1',
    });
    const normalizedPath = cleanPath.replace(/\?.*$/, '').replace(/\.json$/i, '').replace(/\/+$/, '');
    const { data } = await fetchImpatiently<any[]>(`${normalizedPath}/.json?${qs.toString()}`, 5000);
    const rawPost = data?.[0]?.data?.children?.[0]?.data;
    const rawComments = data?.[1]?.data?.children || [];
    let post = rawPost ? normalizeRedditPost(rawPost) : undefined;
    if (post) {
      post = await enrichImgurAlbumPost(post);
    }
    const parsed = parseCommentTree(rawComments, 0, 10);
    const payload = { post, ...parsed };
    commentsCache.set(cacheKey, payload, 10 * 60_000);
    return { ...payload, source: 'reddit' };
  } catch (err) {
    // Only return seed comments when the post itself is one of the local seed posts.
    // Returning unrelated seed comments for real Reddit posts made threads look like they only had 2 comments.
    for (const list of Object.values(SEED_POSTS_BY_SUB)) {
      const match = list.find((p) => cleanPath.includes(p.id));
      if (match) {
        return {
          post: match,
          comments: getSeedCommentsForPost(match),
          moreIds: [],
          moreCount: 0,
          source: 'seed',
        };
      }
    }
    throw err;
  }
}

export async function fetchMoreChildren(
  linkFullName: string,
  childrenIds: string[],
  sort: CommentSort,
): Promise<CommentNode[]> {
  if (childrenIds.length === 0) return [];
  const batch = childrenIds.slice(0, 100);
  const { data } = await redditFetchJson<any>('/api/morechildren', {
    method: 'POST',
    body: new URLSearchParams({
      api_type: 'json',
      link_id: linkFullName,
      children: batch.join(','),
      sort,
      raw_json: '1',
    }),
  });
  const things = data?.json?.data?.things || [];
  return parseCommentTree(things, 0, 10).comments;
}

export async function fetchSubredditAbout(sub: string): Promise<SubredditAbout> {
  const key = normalizeSubKey(sub);
  if (key === 'popular' || key === 'all') {
    return {
      name: key,
      displayNamePrefixed: `r/${key}`,
      title: key === 'popular' ? 'Popular on Reddit' : 'All of Reddit',
      publicDescription:
        key === 'popular'
          ? 'The most active and rising posts across Reddit communities.'
          : 'Unfiltered global stream across every public subreddit.',
      subscribers: 0,
      activeUsers: 0,
      over18: false,
      userIsSubscriber: false,
    };
  }
  const cached = aboutCache.get(key);
  if (cached) return cached;
  try {
    const { data } = await redditFetchJson<any>(`/r/${encodeURIComponent(key)}/about?raw_json=1`);
    const d = data?.data || {};
    const about: SubredditAbout = {
      name: String(d.display_name || key),
      displayNamePrefixed: `r/${d.display_name || key}`,
      title: decodeHtmlEntities(String(d.title || `r/${key}`)),
      publicDescription: decodeHtmlEntities(String(d.public_description || '')),
      subscribers: Number(d.subscribers || 0),
      activeUsers: Number(d.accounts_active || d.active_user_count || 0),
      iconUrl: decodeHtmlEntities(String(d.community_icon || d.icon_img || '')) || undefined,
      bannerUrl: decodeHtmlEntities(String(d.banner_background_image || d.banner_img || '')) || undefined,
      over18: Boolean(d.over18),
      userIsSubscriber: Boolean(d.user_is_subscriber),
      primaryColor: d.primary_color || undefined,
    };
    aboutCache.set(key, about, 10 * 60_000);
    return about;
  } catch {
    return getSeedSubredditAbout(sub);
  }
}

export async function searchSubreddits(
  q: string,
  includeNsfw = false,
  after?: string,
  limit = 100,
): Promise<{ subreddits: SubredditAbout[]; after: string | null }> {
  const clean = q.trim();
  if (!clean) return { subreddits: [], after: null };
  const clampedLimit = Math.max(10, Math.min(100, limit));
  const mapSub = (d: any): SubredditAbout => ({
    name: String(d.display_name),
    displayNamePrefixed: `r/${d.display_name}`,
    title: decodeHtmlEntities(String(d.title || d.display_name)),
    publicDescription: decodeHtmlEntities(String(d.public_description || '')),
    subscribers: Number(d.subscribers || 0),
    activeUsers: Number(d.accounts_active || 0),
    iconUrl: decodeHtmlEntities(String(d.community_icon || d.icon_img || '')) || undefined,
    over18: Boolean(d.over18),
    userIsSubscriber: Boolean(d.user_is_subscriber),
  });

  try {
    const qs = new URLSearchParams({
      q: clean,
      limit: String(clampedLimit),
      include_over_18: includeNsfw ? 'on' : 'off',
      raw_json: '1',
    });
    if (after) qs.set('after', after);

    const reqs: Array<Promise<any>> = [
      redditFetchJson<any>(`/subreddits/search?${qs.toString()}`),
    ];
    if (!after) {
      const acQs = new URLSearchParams({
        query: clean,
        limit: '10',
        include_over_18: includeNsfw ? 'true' : 'false',
        include_profiles: 'false',
        raw_json: '1',
      });
      reqs.push(
        redditFetchJson<any>(`/api/subreddit_autocomplete_v2?${acQs.toString()}`).catch(() => ({
          data: { data: { children: [] } },
        })),
      );
    }

    const [searchRes, acRes] = await Promise.all(reqs);
    const merged = new Map<string, SubredditAbout>();
    const ingest = (children: any[]) => {
      for (const c of children || []) {
        const d = c?.data;
        if (!d?.display_name || String(d.display_name).startsWith('u_')) continue;
        const key = String(d.display_name).toLowerCase();
        if (!merged.has(key)) merged.set(key, mapSub(d));
      }
    };
    if (acRes?.data?.data?.children) ingest(acRes.data.data.children);
    ingest(searchRes?.data?.data?.children || []);
    return {
      subreddits: Array.from(merged.values()),
      after: searchRes?.data?.data?.after || null,
    };
  } catch {
    const queryLower = clean.toLowerCase();
    return {
      subreddits: Object.keys(SEED_POSTS_BY_SUB)
        .filter((s) => s.includes(queryLower))
        .map(getSeedSubredditAbout),
      after: null,
    };
  }
}

export async function searchUsers(
  q: string,
  includeNsfw = false,
  after?: string,
  limit = 100,
): Promise<{
  users: Array<{
    name: string;
    iconUrl?: string;
    totalKarma: number;
    createdUtc: number;
    over18: boolean;
    description?: string;
  }>;
  after: string | null;
}> {
  const clean = q.trim().replace(/^u\//i, '');
  if (!clean) return { users: [], after: null };
  try {
    const qs = new URLSearchParams({
      q: clean,
      limit: String(Math.max(10, Math.min(100, limit))),
      include_over_18: includeNsfw ? 'on' : 'off',
      raw_json: '1',
    });
    if (after) qs.set('after', after);
    const { data } = await redditFetchJson<any>(`/users/search?${qs.toString()}`);
    const children = data?.data?.children || [];
    const users = children
      .map((c: any) => c?.data)
      .filter((d: any) => d?.name && !d?.is_suspended)
      .map((d: any) => ({
        name: String(d.name),
        iconUrl: decodeHtmlEntities(String(d.snoovatar_img || d.icon_img || '')) || undefined,
        totalKarma: Number(d.total_karma ?? Number(d.link_karma || 0) + Number(d.comment_karma || 0)),
        createdUtc: Number(d.created_utc || 0),
        over18: Boolean(d.subreddit?.over_18),
        description: decodeHtmlEntities(String(d.subreddit?.public_description || '')) || undefined,
      }));
    return { users, after: data?.data?.after || null };
  } catch {
    return { users: [], after: null };
  }
}

export async function fetchSubFlairs(sub: string): Promise<FlairOption[]> {
  const key = normalizeSubKey(sub);
  if (!key) return [];
  const cached = flairCache.get(key);
  if (cached) return cached;
  const flairs = await fetchFlairsOfSub(key, async (path) => (await redditFetchJson<any>(path)).data);
  if (flairs.length > 0) flairCache.set(key, flairs, 6 * 60 * 60_000);
  return flairs;
}

/** For what the user is waiting for: a request that hangs is sent again. Not when few requests are left. */
function fetchImpatiently<T>(pathUrl: string, patienceMs = 4500, options?: RedditRequestOptions): Promise<{ data: T; authMode: 'oauth' | 'anonymous' }> {
  const ask = () => redditFetchJson<T>(pathUrl, options);
  return getRemainingRateBudget() < 60 ? ask() : askTwice(ask, patienceMs);
}

export function fetchCommentList(ask: CommentListAsk): Promise<CommentListAnswer> {
  return readCommentList(ask, async (path) => (await fetchImpatiently<any>(path)).data);
}

export async function searchPosts(params: {
  q: string;
  subs?: string[];
  sort?: string;
  t?: TimeWindow;
  after?: string;
  nsfw?: boolean;
  limit?: number;
}): Promise<{ posts: RedditPost[]; after: string | null; source?: 'seed' }> {
  const qs = new URLSearchParams({
    q: params.q.trim(),
    sort: params.sort || 'top',
    t: params.t || 'all',
    limit: String(Math.max(25, Math.min(100, params.limit ?? 100))),
    include_over_18: params.nsfw ? 'on' : 'off',
    raw_json: '1',
  });
  if (params.after) qs.set('after', params.after);

  const subList = (params.subs || []).map(normalizeSubKey).filter(Boolean).slice(0, 45);
  let pathUrl = `/search?${qs.toString()}`;
  if (subList.length > 0) {
    qs.set('restrict_sr', '1');
    pathUrl = `/r/${subList.map(encodeURIComponent).join('+')}/search?${qs.toString()}`;
  }

  try {
    const { data } = await fetchImpatiently<any>(pathUrl);
    const children = data?.data?.children || [];
    const posts = children
      .filter((c: any) => c?.kind === 't3' && c?.data)
      .map((c: any, idx: number) => normalizeRedditPost(c.data, { intraSubIndex: idx }));
    return { posts, after: data?.data?.after || null };
  } catch {
    const qLower = params.q.toLowerCase();
    const allowed = subList.length > 0 ? new Set(subList) : null;
    const matches = Object.values(SEED_POSTS_BY_SUB)
      .flat()
      .filter(
        (p) =>
          (!allowed || allowed.has(normalizeSubKey(p.subreddit))) &&
          (p.title.toLowerCase().includes(qLower) || p.subreddit.toLowerCase().includes(qLower)),
      );
    return { posts: matches, after: null, source: 'seed' };
  }
}

export async function fetchUserAbout(username: string): Promise<UserProfile> {
  try {
    const { data } = await redditFetchJson<any>(
      `/user/${encodeURIComponent(username)}/about?raw_json=1`,
    );
    const d = data?.data || {};
    return {
      name: String(d.name || username),
      iconUrl: decodeHtmlEntities(String(d.snoovatar_img || d.icon_img || '')) || undefined,
      totalKarma: Number(d.total_karma ?? (Number(d.link_karma || 0) + Number(d.comment_karma || 0))),
      linkKarma: Number(d.link_karma || 0),
      commentKarma: Number(d.comment_karma || 0),
      createdUtc: Number(d.created_utc || Math.floor(Date.now() / 1000) - 86400 * 365),
    };
  } catch {
    return {
      name: username,
      totalKarma: 14820,
      linkKarma: 9210,
      commentKarma: 5610,
      createdUtc: Math.floor(Date.now() / 1000) - 86400 * 730,
    };
  }
}

export async function fetchUserListing(params: {
  username: string;
  type: 'submitted' | 'saved' | 'upvoted' | 'downvoted' | 'hidden';
  sort: SortMode;
  t: TimeWindow;
  after?: string;
  limit?: number;
}): Promise<{ posts: RedditPost[]; after: string | null; source: 'reddit' | 'seed' }> {
  const isPrivate = ['saved', 'upvoted', 'downvoted', 'hidden'].includes(params.type);
  const clampedLimit = Math.min(100, Math.max(10, Number(params.limit || 60)));
  const qs = new URLSearchParams({
    sort: params.sort,
    t: params.t,
    limit: String(clampedLimit),
    raw_json: '1',
  });
  if (params.after) qs.set('after', params.after);

  try {
    const { data } = await fetchImpatiently<any>(
      `/user/${encodeURIComponent(params.username)}/${params.type}?${qs.toString()}`,
      3500,
      { requireUser: isPrivate },
    );
    const children = data?.data?.children || [];
    const posts = children
      .filter((c: any) => c?.kind === 't3' && c?.data)
      .map((c: any, idx: number) => normalizeRedditPost(c.data, { intraSubIndex: idx }));
    return { posts, after: data?.data?.after || null, source: 'reddit' };
  } catch (err) {
    if (isPrivate) throw err;
    const seedMatches = Object.values(SEED_POSTS_BY_SUB)
      .flat()
      .filter((p) => p.author.toLowerCase() === params.username.toLowerCase());
    return { posts: seedMatches, after: null, source: 'seed' };
  }
}

export async function fetchInboxMessages(
  box: InboxBox,
  after?: string,
): Promise<{ messages: InboxMessage[]; after: string | null; source: 'reddit' | 'seed' }> {
  if (!loadUserSession()) {
    return { messages: SEED_INBOX, after: null, source: 'seed' };
  }
  const qs = new URLSearchParams({ limit: '50', raw_json: '1' });
  if (after) qs.set('after', after);
  const { data } = await redditFetchJson<any>(`/message/${box}?${qs.toString()}`, {
    requireUser: true,
  });
  const children = data?.data?.children || [];
  const messages: InboxMessage[] = children
    .map((c: any) => {
      const d = c?.data;
      if (!d) return null;
      return {
        id: String(d.id || ''),
        fullName: String(d.name || `${c.kind}_${d.id}`),
        author: String(d.author || 'reddit'),
        subject: decodeHtmlEntities(String(d.subject || 'Message')),
        body: decodeHtmlEntities(String(d.body || '')),
        subreddit: d.subreddit || undefined,
        context: d.context || undefined,
        createdUtc: Number(d.created_utc || Math.floor(Date.now() / 1000)),
        isNew: Boolean(d.new),
        wasComment: Boolean(d.was_comment),
        linkTitle: d.link_title ? decodeHtmlEntities(String(d.link_title)) : undefined,
      };
    })
    .filter((m: InboxMessage | null): m is InboxMessage => Boolean(m));
  return { messages, after: data?.data?.after || null, source: 'reddit' };
}

const audioProbeInflight = new Map<string, Promise<string | null>>();

export async function resolveRedditAudioUrl(videoId: string): Promise<string | null> {
  if (!/^[a-zA-Z0-9_-]{4,32}$/.test(videoId)) return null;
  const cached = audioProbeCache.get(videoId);
  if (cached !== null) return cached;

  const existing = audioProbeInflight.get(videoId);
  if (existing) return existing;

  const p = raceRedditAudioUrl(videoId, fetch, 2600)
    .then((winner) => {
      audioProbeCache.set(videoId, winner, winner ? 60 * 60_000 : 5 * 60_000);
      return winner;
    })
    .finally(() => {
      audioProbeInflight.delete(videoId);
    });
  audioProbeInflight.set(videoId, p);
  return p;
}

const NEGATIVE_SENTINEL = '__NOT_FOUND__';
const redgifsMediaCache = new BoundedTtlCache<ResolvedRedgifsMedia | typeof NEGATIVE_SENTINEL>(600);
const redgifsMediaInflight = new Map<string, Promise<ResolvedRedgifsMedia | null>>();
const streamableMediaCache = new BoundedTtlCache<ResolvedStreamableMedia | typeof NEGATIVE_SENTINEL>(400);
const streamableMediaInflight = new Map<string, Promise<ResolvedStreamableMedia | null>>();
let redgifsTokenInflight: Promise<string | null> | null = null;

async function getRedgifsTempToken(forceRefresh = false): Promise<string | null> {
  if (!forceRefresh) {
    const cached = redgifsTokenCache.get('temp');
    if (cached) return cached;
    if (redgifsTokenInflight) return redgifsTokenInflight;
  } else {
    redgifsTokenCache.clear();
  }
  let p: Promise<string | null> | null = null;
  p = (async () => {
    try {
      const tokRes = await fetch('https://api.redgifs.com/v2/auth/temporary', {
        headers: { 'User-Agent': REDDIT_USER_AGENT },
        signal: AbortSignal.timeout(5500),
      });
      if (!tokRes.ok) return null;
      const tokJson = (await tokRes.json()) as { token?: string };
      if (!tokJson.token) return null;
      redgifsTokenCache.set('temp', tokJson.token, 35 * 60_000);
      return tokJson.token;
    } catch {
      return null;
    } finally {
      if (redgifsTokenInflight === p) redgifsTokenInflight = null;
    }
  })();
  redgifsTokenInflight = p;
  return p;
}

export async function resolveRedgifsMedia(gifId: string): Promise<ResolvedRedgifsMedia | null> {
  const cleanId = gifId.toLowerCase().replace(/[^a-z0-9_-]/g, '');
  if (!cleanId) return null;
  const cached = redgifsMediaCache.get(cleanId);
  if (cached === NEGATIVE_SENTINEL) return null;
  if (cached) return cached;

  const existing = redgifsMediaInflight.get(cleanId);
  if (existing) return existing;

  const p = (async (): Promise<ResolvedRedgifsMedia | null> => {
    try {
      let token = await getRedgifsTempToken(false);
      if (!token) return null;

      let gifRes = await fetch(`https://api.redgifs.com/v2/gifs/${cleanId}`, {
        headers: {
          Authorization: `Bearer ${token}`,
          'User-Agent': REDDIT_USER_AGENT,
        },
        signal: AbortSignal.timeout(6500),
      });

      if (gifRes.status === 401 || gifRes.status === 403) {
        token = await getRedgifsTempToken(true);
        if (token) {
          gifRes = await fetch(`https://api.redgifs.com/v2/gifs/${cleanId}`, {
            headers: {
              Authorization: `Bearer ${token}`,
              'User-Agent': REDDIT_USER_AGENT,
            },
            signal: AbortSignal.timeout(6500),
          });
        }
      }

      if (gifRes.status === 404 || gifRes.status === 410) {
        redgifsMediaCache.set(cleanId, NEGATIVE_SENTINEL, 5 * 60_000);
        return null;
      }
      if (gifRes.status === 403) {
        redgifsMediaCache.set(cleanId, NEGATIVE_SENTINEL, 45_000);
        return null;
      }
      if (!gifRes.ok) return null;
      const gifJson = (await gifRes.json()) as {
        gif?: {
          urls?: { hd?: string; sd?: string; hls?: string; poster?: string };
          duration?: number;
          hasAudio?: boolean;
          userName?: string;
          tags?: string[];
          niches?: string[];
          views?: number;
          width?: number;
          height?: number;
          type?: number;
          description?: string;
        };
      };
      const urls = gifJson.gif?.urls;
      const hd = urls?.hd || urls?.sd || undefined;
      const sd = urls?.sd || urls?.hd || undefined;
      if (!hd && !sd) {
        redgifsMediaCache.set(cleanId, NEGATIVE_SENTINEL, 60_000);
        return null;
      }
      const entry: ResolvedRedgifsMedia = {
        hd,
        sd,
        hls: urls?.hls,
        poster: urls?.poster,
        duration: gifJson.gif?.duration,
        hasAudio: gifJson.gif?.hasAudio,
        user: gifJson.gif?.userName,
        tags: Array.isArray(gifJson.gif?.tags) ? gifJson.gif.tags.slice(0, 16) : undefined,
        niches: Array.isArray(gifJson.gif?.niches) ? gifJson.gif.niches.slice(0, 8) : undefined,
        views: typeof gifJson.gif?.views === 'number' ? gifJson.gif.views : undefined,
        width: gifJson.gif?.width,
        height: gifJson.gif?.height,
        type: gifJson.gif?.type,
        description: gifJson.gif?.description,
      };
      redgifsMediaCache.set(cleanId, entry, 25 * 60_000);
      if (hd) redgifsUrlCache.set(`${cleanId}:hd`, hd, 25 * 60_000);
      if (sd) redgifsUrlCache.set(`${cleanId}:sd`, sd, 25 * 60_000);
      return entry;
    } catch {
      return null;
    } finally {
      redgifsMediaInflight.delete(cleanId);
    }
  })();

  redgifsMediaInflight.set(cleanId, p);
  return p;
}

const redgifsSearchCache = new BoundedTtlCache<RedgifsPage>(180);

/** Searches RedGIFs by tags, niche, or query with non-negotiable safety filtering. */
export async function fetchRedgifsSearch(params: RedgifsSearchParams): Promise<RedgifsPage> {
  const empty = readRedgifsPage(null);
  const confirmedDrawn = isConfirmedDrawnOr3D({
    origin: 'redgifs',
    redgifsTags: params.tags,
    redgifsNiches: params.niche ? [params.niche] : [],
  });
  const safeTags = (params.tags || []).filter((t) => t && !isUnsafeText(t, { confirmedDrawnOr3D: confirmedDrawn }));
  const safeNiche =
    params.niche && !isUnsafeText(params.niche, { confirmedDrawnOr3D: confirmedDrawn }) ? params.niche : undefined;
  const safeText =
    params.searchText && !isUnsafeText(params.searchText, { confirmedDrawnOr3D: confirmedDrawn })
      ? params.searchText
      : undefined;
  if (safeTags.length === 0 && !safeNiche && !safeText) return empty;

  const url = redgifsSearchUrl({
    ...params,
    tags: safeTags,
    niche: safeNiche,
    searchText: safeText,
  });
  const cached = redgifsSearchCache.get(url);
  if (cached) return cached;

  for (const refresh of [false, true]) {
    const token = await getRedgifsTempToken(refresh);
    if (!token) return empty;
    try {
      const res = await fetch(url, {
        headers: { Authorization: `Bearer ${token}`, 'User-Agent': REDDIT_USER_AGENT },
        signal: AbortSignal.timeout(7000),
      });
      if (res.ok) {
        const page = readRedgifsPage(await res.json());
        const filtered: RedgifsPage = {
          ...page,
          items: page.items.filter((item) => {
            const pseudo = {
              origin: 'redgifs' as const,
              title: item.description || '',
              redgifsTags: item.tags || [],
              redgifsNiches: item.niches || [],
            };
            return !isBlockedBySafetyGuard(pseudo);
          }),
        };
        redgifsSearchCache.set(url, filtered, 4 * 60_000);
        return filtered;
      }
      if (res.status !== 401) return empty;
    } catch {
      return empty;
    }
  }
  return empty;
}

/** Posts of a RedGIFs account; empty when there is no such account. */
export async function fetchRedgifsUser(username: string, page: number, order: 'new' | 'top'): Promise<RedgifsPage> {
  const empty = readRedgifsPage(null);
  if (!/^[\w.-]{2,40}$/.test(username)) return empty;
  for (const refresh of [false, true]) {
    const token = await getRedgifsTempToken(refresh);
    if (!token) return empty;
    try {
      const res = await fetch(redgifsUserUrl(username, page, order), {
        headers: { Authorization: `Bearer ${token}`, 'User-Agent': REDDIT_USER_AGENT },
        signal: AbortSignal.timeout(8000),
      });
      if (res.ok) return readRedgifsPage(await res.json());
      if (res.status !== 401) return empty;
    } catch {
      return empty;
    }
  }
  return empty;
}

/** Up to 300 posts by their full names. Posts that no longer exist are left out. */
export async function fetchPostsById(ids: string[]): Promise<RedditPost[]> {
  const clean = Array.from(new Set(ids.filter((id) => /^t3_[a-z0-9]{3,12}$/i.test(id)))).slice(0, 300);
  const chunks = Array.from({ length: Math.ceil(clean.length / 100) }, (_, i) => clean.slice(i * 100, i * 100 + 100));
  const answers = await Promise.all(
    chunks.map((chunk) =>
      redditFetchJson<any>(`/api/info?id=${chunk.join(',')}&raw_json=1`)
        .then(({ data }) => (data?.data?.children || []) as any[])
        .catch(() => [] as any[]),
    ),
  );
  return answers
    .flat()
    .filter((c) => c?.kind === 't3' && c?.data)
    .map((c, idx) => normalizeRedditPost(c.data, { intraSubIndex: idx }));
}

export async function resolveRedgifsVideoUrl(
  gifId: string,
  quality: 'hd' | 'sd' = 'hd',
): Promise<string | null> {
  const cleanId = gifId.toLowerCase().replace(/[^a-z0-9_-]/g, '');
  if (!cleanId) return null;
  const cached = redgifsUrlCache.get(`${cleanId}:${quality}`);
  if (cached === NEGATIVE_SENTINEL) return null;
  if (cached) return cached;
  const media = await resolveRedgifsMedia(cleanId);
  if (!media) return null;
  return (quality === 'sd' ? media.sd || media.hd : media.hd || media.sd) || null;
}

export async function resolveStreamableMedia(
  shortcode: string,
): Promise<ResolvedStreamableMedia | null> {
  const cleanId = shortcode.replace(/[^a-zA-Z0-9_-]/g, '');
  if (!cleanId) return null;
  const cached = streamableMediaCache.get(cleanId);
  if (cached === NEGATIVE_SENTINEL) return null;
  if (cached) return cached;

  const existing = streamableMediaInflight.get(cleanId);
  if (existing) return existing;

  const p = (async (): Promise<ResolvedStreamableMedia | null> => {
    try {
      const res = await fetch(`https://api.streamable.com/videos/${cleanId}`, {
        headers: { 'User-Agent': REDDIT_USER_AGENT },
        signal: AbortSignal.timeout(4000),
      });
      if (res.status === 404 || res.status === 410 || res.status === 403) {
        streamableMediaCache.set(cleanId, NEGATIVE_SENTINEL, 5 * 60_000);
        return null;
      }
      if (!res.ok) return null;
      const json = (await res.json()) as {
        files?: { mp4?: { url?: string }; 'mp4-mobile'?: { url?: string } };
      };
      const normalizeUrl = (u?: string | null): string | undefined =>
        u ? (u.startsWith('//') ? `https:${u}` : u) : undefined;
      const hd = normalizeUrl(json.files?.mp4?.url) || normalizeUrl(json.files?.['mp4-mobile']?.url);
      const sd = normalizeUrl(json.files?.['mp4-mobile']?.url) || normalizeUrl(json.files?.mp4?.url);
      if (!hd && !sd) {
        streamableMediaCache.set(cleanId, NEGATIVE_SENTINEL, 5 * 60_000);
        return null;
      }
      const entry: ResolvedStreamableMedia = { hd, sd };
      streamableMediaCache.set(cleanId, entry, 30 * 60_000);
      if (hd) streamableUrlCache.set(`${cleanId}:hd`, hd, 30 * 60_000);
      if (sd) streamableUrlCache.set(`${cleanId}:sd`, sd, 30 * 60_000);
      return entry;
    } catch {
      return null;
    } finally {
      streamableMediaInflight.delete(cleanId);
    }
  })();

  streamableMediaInflight.set(cleanId, p);
  return p;
}

export async function resolveStreamableVideoUrl(
  shortcode: string,
  quality: 'hd' | 'sd' = 'hd',
): Promise<string | null> {
  const cleanId = shortcode.replace(/[^a-zA-Z0-9_-]/g, '');
  if (!cleanId) return null;
  const cached = streamableUrlCache.get(`${cleanId}:${quality}`);
  if (cached === NEGATIVE_SENTINEL) return null;
  if (cached) return cached;
  const media = await resolveStreamableMedia(cleanId);
  if (!media) return null;
  return (quality === 'sd' ? media.sd || media.hd : media.hd || media.sd) || null;
}

export async function batchResolveMedia(req: BatchResolveRequest): Promise<BatchResolveResponse> {
  const rgIds = Array.from(
    new Set((req.redgifs || []).map((id) => String(id).toLowerCase().trim()).filter(Boolean)),
  ).slice(0, 24);
  const stIds = Array.from(
    new Set((req.streamable || []).map((id) => String(id).trim()).filter(Boolean)),
  ).slice(0, 16);
  const audioIds = Array.from(
    new Set((req.redditAudio || []).map((id) => String(id).trim()).filter(Boolean)),
  ).slice(0, 24);

  const out: BatchResolveResponse = {
    redgifs: {},
    streamable: {},
    redditAudio: {},
  };

  if (rgIds.length > 0) {
    await getRedgifsTempToken(false);
  }

  const tasks: Array<() => Promise<void>> = [
    ...rgIds.map((id) => async () => {
      out.redgifs[id] = await resolveRedgifsMedia(id);
    }),
    ...stIds.map((id) => async () => {
      out.streamable[id] = await resolveStreamableMedia(id);
    }),
    ...audioIds.map((id) => async () => {
      out.redditAudio[id] = await resolveRedditAudioUrl(id);
    }),
  ];

  const concurrency = 8;
  for (let i = 0; i < tasks.length; i += concurrency) {
    await Promise.allSettled(tasks.slice(i, i + concurrency).map((fn) => fn()));
  }

  return out;
}

export function clearAccountCaches(): void {
  meSyncCache.clear();
  aboutCache.clear();
}

export function clearCommentsCaches(): void {
  commentsCache.clear();
}

const REDDIT_GALLERY_EXTS = ['jpeg', 'jpg', 'png', 'webp', 'gif'] as const;
const IMGUR_PUBLIC_CLIENT_ID = '546c25a59c58ad7';

/**
 * Probes `https://i.redd.it/<id>.<ext>` when Reddit's API returns `status: "failed"`
 * in `media_metadata` for a live gallery item.
 */
export async function resolveRedditGalleryImageUrl(mediaId: string): Promise<string | null> {
  const cleanId = mediaId.trim().replace(/[^a-zA-Z0-9]/g, '');
  if (cleanId.length < 8 || cleanId.length > 20) return null;
  const cached = galleryImageProbeCache.get(cleanId);
  if (cached !== null) return cached || null;

  for (const ext of REDDIT_GALLERY_EXTS) {
    const candidate = `https://i.redd.it/${cleanId}.${ext}`;
    try {
      const res = await fetch(candidate, {
        method: 'HEAD',
        headers: { 'User-Agent': REDDIT_USER_AGENT },
        signal: AbortSignal.timeout(3500),
      });
      if (res.ok) {
        galleryImageProbeCache.set(cleanId, candidate, 24 * 60 * 60_000);
        return candidate;
      }
    } catch {
      // Try next extension
    }
  }
  galleryImageProbeCache.set(cleanId, '', 5 * 60_000);
  return null;
}

/**
 * Fetches live Imgur album/gallery items via Imgur's public web API.
 * Returns null if the album was deleted/purged or is unreachable.
 */
export async function resolveImgurAlbum(albumId: string): Promise<GalleryItem[] | null> {
  const cleanId = albumId.trim().replace(/[^a-zA-Z0-9]/g, '');
  if (cleanId.length < 5 || cleanId.length > 12) return null;
  const cached = imgurAlbumCache.get(cleanId);
  if (cached !== null) return cached.length > 0 ? cached : null;

  try {
    const res = await fetch(
      `https://api.imgur.com/post/v1/albums/${cleanId}?client_id=${IMGUR_PUBLIC_CLIENT_ID}&include=media`,
      {
        headers: { 'User-Agent': REDDIT_USER_AGENT, Accept: 'application/json' },
        signal: AbortSignal.timeout(4500),
      },
    );
    if (!res.ok) {
      imgurAlbumCache.set(cleanId, [], 10 * 60_000);
      return null;
    }
    const json = (await res.json()) as {
      media?: Array<{
        id?: string;
        type?: string;
        mime_type?: string;
        url?: string;
        width?: number;
        height?: number;
        metadata?: { description?: string; title?: string; is_animated?: boolean };
      }>;
    };
    const rawMedia = Array.isArray(json?.media) ? json.media : [];
    const items: GalleryItem[] = [];
    for (const m of rawMedia) {
      const url = typeof m?.url === 'string' ? m.url.trim() : '';
      if (!/^https?:\/\/i\.imgur\.com\//i.test(url)) continue;
      const isVideo =
        m.type === 'video' ||
        /video\//i.test(m.mime_type || '') ||
        /\.(mp4|webm|gifv)(\?.*)?$/i.test(url);
      const mp4Url = isVideo ? url.replace(/\.(gifv|webm)(\?.*)?$/i, '.mp4') : undefined;
      const posterUrl =
        isVideo && m.id ? `https://i.imgur.com/${m.id}h.jpg` : url;
      items.push({
        id: String(m.id || `imgur_${items.length}`),
        url: posterUrl,
        originalUrl: url,
        mp4Url,
        gifUrl: /\.gif(\?.*)?$/i.test(url) ? url : undefined,
        isAnimated: Boolean(isVideo || m.metadata?.is_animated || /\.gif(\?.*)?$/i.test(url)),
        width: Number(m.width || 1200),
        height: Number(m.height || 900),
        caption: m.metadata?.description || m.metadata?.title || undefined,
      });
    }
    if (items.length === 0) {
      imgurAlbumCache.set(cleanId, [], 10 * 60_000);
      return null;
    }
    imgurAlbumCache.set(cleanId, items, 30 * 60_000);
    return items;
  } catch {
    return null;
  }
}

export async function enrichImgurAlbumPost(post: RedditPost): Promise<RedditPost> {
  if (post.mediaKind === 'gallery' && post.gallery && post.gallery.length > 0) return post;
  const albumId = extractImgurAlbumId(post.url);
  if (!albumId) return post;
  const items = await resolveImgurAlbum(albumId);
  if (!items || items.length === 0) return post;
  if (items.length === 1 && items[0].mp4Url) {
    return {
      ...post,
      mediaKind: 'video',
      imageUrl: items[0].url,
      originalImageUrl: items[0].originalUrl,
      video: {
        mp4Url: items[0].mp4Url,
        posterUrl: items[0].url,
        sourceUrl: post.url,
        hasAudio: true,
        isGif: false,
        width: items[0].width,
        height: items[0].height,
      },
    };
  }
  if (items.length === 1) {
    return {
      ...post,
      mediaKind: 'image',
      imageUrl: items[0].url,
      originalImageUrl: items[0].originalUrl,
      imageWidth: items[0].width,
      imageHeight: items[0].height,
      isComic: detectIsComic(post.subreddit, items[0].width, items[0].height),
    };
  }
  return {
    ...post,
    mediaKind: 'gallery',
    gallery: items,
    imageUrl: items[0].url,
    originalImageUrl: items[0].originalUrl,
    imageWidth: items[0].width,
    imageHeight: items[0].height,
    isComic: detectIsComic(post.subreddit, items[0].width, items[0].height, items),
  };
}
