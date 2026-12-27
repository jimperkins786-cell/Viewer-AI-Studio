import { askTwice, giveUpAfter } from './askTwice';
import { fetchFlairsOfSub, type FlairOption } from './flairs';
import {
  decodeHtmlEntities,
  normalizeRedditPost,
  parseCommentTree,
} from './mediaResolver';
import { extractAuthCodeRobust } from './mediaAccelerator';
import { normalizeSubKey } from './ranking';
import { readCommentList, type CommentListAnswer, type CommentListAsk } from './commentSearch';
import { createListingFetcher, type CachedListing } from './listingFetcher';
import { mergePrefsPayloads } from './prefsSync';
import {
  SEED_INBOX,
  SEED_POSTS_BY_SUB,
  getSeedCommentsForPost,
  getSeedSubredditAbout,
} from './seedData';
import type {
  AccountInfo,
  CommentNode,
  CommentSort,
  InboxBox,
  InboxMessage,
  Multireddit,
  RedditPost,
  SortMode,
  SubredditAbout,
  TimeWindow,
  UserProfile,
  UserSearchResult,
} from './types';
import type {
  CommentsApiResponse,
  HomeApiResponse,
  PersistedPrefsPayload,
  PostsApiResponse,
} from './apiClient';

export const NATIVE_REDDIT_CLIENT_ID =
  (typeof import.meta !== 'undefined' &&
    (import.meta as unknown as { env?: Record<string, string | undefined> }).env?.VITE_REDDIT_CLIENT_ID) ||
  '3cxkUpNMppgZuTedAFjOSQ';

export const NATIVE_INSTALLED_REDIRECT_URI = 'http://127.0.0.1';
export const NATIVE_REDDIT_SCOPES = [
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

const SESSION_STORAGE_KEY = 'viewer.native.redditSession.v1';
const APP_TOKEN_KEY = 'viewer_reddit_app_token_v1';
const DEVICE_ID_STORAGE_KEY = 'viewer.native.deviceId.v1';
const PREFS_STORAGE_KEY = 'viewer.native.prefs.v1';
const ACCOUNT_SNAPSHOT_KEY = 'viewer.native.accountSnapshot.v1';

export interface NativeRedditSession {
  accessToken: string;
  refreshToken: string;
  tokenType: string;
  scope: string;
  obtainedAt: number;
  expiresAt: number;
  redirectUri: string;
}

export interface KeyValueStorage {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

export interface NativeRedditClientDeps {
  fetchFn?: typeof fetch;
  storage?: KeyValueStorage;
  clientId?: string;
}

export function extractNativeAuthCode(codeOrUrl: string): string | null {
  return extractAuthCodeRobust(codeOrUrl);
}

function encodeBase64(input: string): string {
  if (typeof btoa === 'function') {
    return btoa(input);
  }
  return Buffer.from(input, 'utf8').toString('base64');
}

function createMemoryStorage(): KeyValueStorage {
  const map = new Map<string, string>();
  return {
    getItem: (k) => map.get(k) ?? null,
    setItem: (k, v) => {
      map.set(k, v);
    },
    removeItem: (k) => {
      map.delete(k);
    },
  };
}

function generateRandomId(len = 24): string {
  const chars = 'abcdefghijklmnopqrstuvwxyz0123456789';
  let out = '';
  for (let i = 0; i < len; i += 1) {
    out += chars[Math.floor(Math.random() * chars.length)];
  }
  return out;
}

export function createNativeRedditClient(deps: NativeRedditClientDeps = {}) {
  const fetchFn: typeof fetch = deps.fetchFn || ((...args) => globalThis.fetch(...args));
  const storage: KeyValueStorage =
    deps.storage ||
    (typeof window !== 'undefined' && window.localStorage
      ? window.localStorage
      : createMemoryStorage());
  const clientId = (deps.clientId || NATIVE_REDDIT_CLIENT_ID).trim();

  let appToken: { accessToken: string; expiresAt: number } | null = null;
  let appTokenInflight: Promise<string | null> | null = null;
  let refreshInflight: Promise<NativeRedditSession | null> | null = null;
  let cachedAccount: { value: AccountInfo; expiresAt: number } | null = null;
  const accountListeners = new Set<(info: AccountInfo) => void>();

  const makeTtlMap = <T>(maxSize: number) => {
    const map = new Map<string, { value: T; expiresAt: number }>();
    return {
      get: (k: string): T | null => {
        const e = map.get(k);
        if (!e) return null;
        if (e.expiresAt <= Date.now()) {
          map.delete(k);
          return null;
        }
        map.delete(k);
        map.set(k, e);
        return e.value;
      },
      set: (k: string, value: T, ttlMs: number) => {
        if (map.has(k)) map.delete(k);
        while (map.size >= maxSize) {
          const oldest = map.keys().next().value;
          if (!oldest) break;
          map.delete(oldest);
        }
        map.set(k, { value, expiresAt: Date.now() + ttlMs });
      },
      clear: () => map.clear(),
    };
  };

  const homeCache = makeTtlMap<HomeApiResponse>(40);
  const postsCache = makeTtlMap<CachedListing>(1500);
  const commentsCache = makeTtlMap<CommentsApiResponse>(60);
  const aboutCache = makeTtlMap<SubredditAbout>(120);

  const getListingTtlMs = (sort: SortMode, t?: TimeWindow): number => {
    if (sort === 'new' || sort === 'rising') return 3 * 60_000;
    if (sort === 'hot' || sort === 'best') return 15 * 60_000;
    if (sort === 'top' && (t === 'all' || t === 'year')) return 6 * 60 * 60_000;
    return 30 * 60_000;
  };

  const getCachedAccountSnapshot = (): AccountInfo | null => {
    if (cachedAccount) return cachedAccount.value;
    try {
      const raw = storage.getItem(ACCOUNT_SNAPSHOT_KEY);
      if (!raw) return null;
      const parsed = JSON.parse(raw) as AccountInfo;
      return parsed && parsed.connected ? parsed : null;
    } catch {
      return null;
    }
  };

  const persistAccountSnapshot = (info: AccountInfo | null): void => {
    try {
      if (!info || !info.connected) {
        storage.removeItem(ACCOUNT_SNAPSHOT_KEY);
      } else {
        storage.setItem(ACCOUNT_SNAPSHOT_KEY, JSON.stringify(info));
      }
    } catch {
      // ignore
    }
  };

  const notifyAccountUpdated = (info: AccountInfo): void => {
    for (const cb of accountListeners) {
      try {
        cb(info);
      } catch {
        // ignore listener errors
      }
    }
  };

  const getBasicAuth = () => `Basic ${encodeBase64(`${clientId}:`)}`;

  const getDeviceId = (): string => {
    const existing = storage.getItem(DEVICE_ID_STORAGE_KEY);
    if (existing) return existing;
    const created = generateRandomId(24);
    storage.setItem(DEVICE_ID_STORAGE_KEY, created);
    return created;
  };

  const loadSession = (): NativeRedditSession | null => {
    try {
      const raw = storage.getItem(SESSION_STORAGE_KEY);
      if (!raw) return null;
      const parsed = JSON.parse(raw) as NativeRedditSession;
      if (parsed && parsed.accessToken) return parsed;
    } catch {
      // Ignore malformed session
    }
    return null;
  };

  const saveSession = (session: NativeRedditSession): void => {
    storage.setItem(SESSION_STORAGE_KEY, JSON.stringify(session));
    cachedAccount = null;
    homeCache.clear();
  };

  const clearSession = (): void => {
    storage.removeItem(SESSION_STORAGE_KEY);
    cachedAccount = null;
    persistAccountSnapshot(null);
    homeCache.clear();
  };

  const refreshSession = async (force = false): Promise<NativeRedditSession | null> => {
    const current = loadSession();
    if (!current) return null;
    if (!force && Date.now() < current.expiresAt - 60_000) return current;
    if (!current.refreshToken) return current;
    if (refreshInflight) return refreshInflight;

    refreshInflight = (async () => {
      try {
        const resp = await askTwice(() => fetchFn('https://www.reddit.com/api/v1/access_token', {
          method: 'POST',
          headers: {
            Authorization: getBasicAuth(),
            'Content-Type': 'application/x-www-form-urlencoded',
          },
          body: new URLSearchParams({
            grant_type: 'refresh_token',
            refresh_token: current.refreshToken,
          }).toString(),
          signal: giveUpAfter(10_000),
        }), 2500);

        if (resp.status === 400 || resp.status === 401) {
          clearSession();
          return null;
        }
        if (!resp.ok) return current;

        const data = (await resp.json()) as {
          access_token?: string;
          refresh_token?: string;
          expires_in?: number;
          scope?: string;
          token_type?: string;
        };
        if (!data.access_token) return current;

        const now = Date.now();
        const updated: NativeRedditSession = {
          ...current,
          accessToken: data.access_token,
          refreshToken: data.refresh_token || current.refreshToken,
          scope: data.scope || current.scope,
          tokenType: data.token_type || current.tokenType,
          obtainedAt: now,
          expiresAt: now + Number(data.expires_in || 3600) * 1000,
        };
        saveSession(updated);
        return updated;
      } catch {
        return current;
      } finally {
        refreshInflight = null;
      }
    })();

    return refreshInflight;
  };

  // Good for a day, so it is kept: opening the app again does not have to ask for one
  const readAppToken = (): typeof appToken => {
    try {
      const saved = JSON.parse(storage.getItem(APP_TOKEN_KEY) || 'null') as { accessToken: string; expiresAt: number; client: string } | null;
      return saved?.accessToken && saved.client === clientId ? saved : null;
    } catch {
      return null;
    }
  };

  const getAppOnlyToken = async (): Promise<string | null> => {
    appToken ||= readAppToken();
    if (appToken && Date.now() < appToken.expiresAt - 60_000) {
      return appToken.accessToken;
    }
    if (appTokenInflight) return appTokenInflight;

    let p: Promise<string | null> | null = null;
    p = (async () => {
      try {
        const resp = await askTwice(() => fetchFn('https://www.reddit.com/api/v1/access_token', {
          method: 'POST',
          headers: {
            Authorization: getBasicAuth(),
            'Content-Type': 'application/x-www-form-urlencoded',
          },
          body: new URLSearchParams({
            grant_type: 'https://oauth.reddit.com/grants/installed_client',
            device_id: getDeviceId(),
          }).toString(),
          signal: giveUpAfter(10_000),
        }), 2000);
        if (!resp.ok) return null;
        const data = (await resp.json()) as { access_token?: string; expires_in?: number };
        if (!data.access_token) return null;
        appToken = {
          accessToken: data.access_token,
          expiresAt: Date.now() + Number(data.expires_in || 3600) * 1000,
        };
        storage.setItem(APP_TOKEN_KEY, JSON.stringify({ ...appToken, client: clientId }));
        return appToken.accessToken;
      } catch {
        return null;
      } finally {
        if (appTokenInflight === p) appTokenInflight = null;
      }
    })();

    appTokenInflight = p;
    return p;
  };

  const MAX_REQUESTS_PER_MINUTE = 600;
  const DEFAULT_WINDOW_BUDGET = 600;
  let rateLeft = DEFAULT_WINDOW_BUDGET;
  let rateResetAt = 0;
  const recentRequests: number[] = [];
  const noteRateLimit = (headers?: Headers) => {
    const now = Date.now();
    recentRequests.push(now);
    const left = headers?.get?.('x-ratelimit-remaining');
    const reset = Number(headers?.get?.('x-ratelimit-reset'));
    if (left !== null && left !== undefined && left !== '' && !Number.isNaN(Number(left))) {
      rateLeft = Math.max(0, Math.floor(Number(left)));
    }
    if (!Number.isNaN(reset) && reset > 0) rateResetAt = now + reset * 1000;
  };
  const getRateBudget = (): number => {
    const now = Date.now();
    while (recentRequests.length > 0 && now - recentRequests[0] > 60_000) recentRequests.shift();
    if (now >= rateResetAt) rateLeft = DEFAULT_WINDOW_BUDGET;
    return Math.min(rateLeft, Math.max(0, MAX_REQUESTS_PER_MINUTE - recentRequests.length));
  };

  const redditRequest = async <T = any>(
    endpointPath: string,
    options: {
      method?: 'GET' | 'POST' | 'PUT' | 'DELETE';
      body?: URLSearchParams | string;
      requireUser?: boolean;
      forceAppToken?: boolean;
    } = {},
  ): Promise<{ data: T; authMode: 'oauth' | 'anonymous' }> => {
    const { method = 'GET', body, requireUser = false, forceAppToken = false } = options;
    const cleanEndpoint = endpointPath.startsWith('/') ? endpointPath : `/${endpointPath}`;

    const resolveToken = async (
      forceRefresh: boolean,
    ): Promise<{ token: string | null; mode: 'oauth' | 'anonymous' }> => {
      if (!forceAppToken) {
        const userSess = await refreshSession(forceRefresh);
        if (userSess?.accessToken) {
          return { token: userSess.accessToken, mode: 'oauth' };
        }
      }
      if (requireUser) {
        const err = new Error('Sign in with Reddit to perform this action.') as Error & {
          status?: number;
        };
        err.status = 401;
        throw err;
      }
      const anon = await getAppOnlyToken();
      return { token: anon, mode: 'anonymous' };
    };

    for (let attempt = 0; attempt < 2; attempt += 1) {
      const { token, mode } = await resolveToken(attempt === 1);
      if (token) {
        const url = endpointPath.startsWith('http')
          ? endpointPath
          : `https://oauth.reddit.com${cleanEndpoint}`;
        const headers: Record<string, string> = {
          Authorization: `Bearer ${token}`,
          Accept: 'application/json',
        };
        if (body && method !== 'GET') {
          headers['Content-Type'] = 'application/x-www-form-urlencoded';
        }
        const resp = await fetchFn(url, {
          method,
          headers,
          body: body instanceof URLSearchParams ? body.toString() : body,
          // A stalled mobile connection would otherwise leave the feed loading for minutes
          ...(method === 'GET' && typeof AbortSignal.timeout === 'function'
            ? { signal: AbortSignal.timeout(12_000) }
            : {}),
        });
        noteRateLimit(resp.headers);
        if (resp.status === 401 && attempt === 0 && mode === 'oauth') {
          continue;
        }
        if (resp.status === 401 && attempt === 0 && mode === 'anonymous') {
          appToken = { accessToken: '', expiresAt: 0 };
          continue;
        }
        if (resp.status === 403 && !requireUser && !forceAppToken && mode === 'oauth') {
          return redditRequest<T>(endpointPath, { ...options, forceAppToken: true });
        }
        if (!resp.ok) {
          const text = await resp.text().catch(() => '');
          const err = new Error(
            `Reddit API error ${resp.status}${text ? `: ${text.slice(0, 120)}` : ''}`,
          ) as Error & { status?: number };
          err.status = resp.status;
          throw err;
        }
        const text = await resp.text();
        return { data: text ? (JSON.parse(text) as T) : ({} as T), authMode: mode };
      }

      if (method === 'GET' && !requireUser) {
        const [rawPath, rawQuery] = cleanEndpoint.split('?');
        const jsonPath = rawPath.endsWith('.json') ? rawPath : `${rawPath}.json`;
        const publicUrl = `https://www.reddit.com${jsonPath}${rawQuery ? `?${rawQuery}` : '?raw_json=1'}`;
        const resp = await fetchFn(publicUrl, { headers: { Accept: 'application/json' } });
        if (!resp.ok) {
          const err = new Error(`Reddit public endpoint error (${resp.status})`) as Error & {
            status?: number;
          };
          err.status = resp.status;
          throw err;
        }
        const data = (await resp.json()) as T;
        return { data, authMode: 'anonymous' };
      }

      throw new Error('Unable to reach Reddit OAuth endpoint.');
    }

    throw new Error('Reddit request failed after token refresh retry.');
  };

  /** For what the user is waiting for: a request that hangs is sent again. Not when few requests are left. */
  const impatientRequest = <T = any>(endpointPath: string) =>
    getRateBudget() < 60 ? redditRequest<T>(endpointPath) : askTwice(() => redditRequest<T>(endpointPath), 3500);

  const getAccountSync = async (
    forceRefresh = false,
    opts?: { fastFirstPage?: boolean },
  ): Promise<AccountInfo> => {
    const session = loadSession();
    const baseInfo: AccountInfo = {
      connected: false,
      username: null,
      scope: [],
      inboxCount: 0,
      subscribedSubs: [],
      multireddits: [],
      lastSyncedAt: null,
      authMode: 'anonymous',
      clientId,
      callbackUrl: NATIVE_INSTALLED_REDIRECT_URI,
    };

    if (!session) return baseInfo;
    if (!forceRefresh && cachedAccount && Date.now() < cachedAccount.expiresAt) {
      return cachedAccount.value;
    }

    const collectSubs = (children: any[], subs: string[], followedUsers: string[]) => {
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
      const [meRes, multiRes, firstSubPage] = await Promise.all([
        redditRequest<any>('/api/v1/me?raw_json=1', { requireUser: true }),
        redditRequest<any[]>('/api/multi/mine?raw_json=1', { requireUser: true }).catch(() => ({
          data: [],
        })),
        redditRequest<any>('/subreddits/mine/subscriber?limit=100&raw_json=1', {
          requireUser: true,
        }).catch(() => ({ data: { data: { children: [], after: null } } })),
      ]);

      const subs: string[] = [];
      const followedUsers: string[] = [];
      const firstChildren = firstSubPage.data?.data?.children || [];
      collectSubs(firstChildren, subs, followedUsers);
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

      const buildInfo = (): AccountInfo => ({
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
        clientId,
        callbackUrl: NATIVE_INSTALLED_REDIRECT_URI,
      });

      const fetchRemaining = async (notify: boolean): Promise<AccountInfo> => {
        for (let page = 1; page < 8 && after; page += 1) {
          const qs = new URLSearchParams({ limit: '100', raw_json: '1', after });
          const subPage = await redditRequest<any>(`/subreddits/mine/subscriber?${qs.toString()}`, {
            requireUser: true,
          });
          const children = subPage.data?.data?.children || [];
          collectSubs(children, subs, followedUsers);
          after = subPage.data?.data?.after || null;
          if (children.length === 0) break;
        }
        const fullInfo = buildInfo();
        cachedAccount = { value: fullInfo, expiresAt: Date.now() + 3 * 60_000 };
        persistAccountSnapshot(fullInfo);
        if (notify) notifyAccountUpdated(fullInfo);
        return fullInfo;
      };

      if (opts?.fastFirstPage) {
        const fastInfo = buildInfo();
        cachedAccount = { value: fastInfo, expiresAt: Date.now() + 3 * 60_000 };
        persistAccountSnapshot(fastInfo);
        if (after && firstChildren.length > 0) {
          void fetchRemaining(true).catch(() => {});
        }
        return fastInfo;
      }

      if (after && firstChildren.length > 0) {
        return await fetchRemaining(false);
      }

      const info = buildInfo();
      cachedAccount = { value: info, expiresAt: Date.now() + 3 * 60_000 };
      persistAccountSnapshot(info);
      return info;
    } catch {
      if (!loadSession()) return baseInfo;
      const snap = getCachedAccountSnapshot();
      if (snap) return snap;
      return {
        ...baseInfo,
        connected: true,
        scope: session.scope.split(/\s+/).filter(Boolean),
        authMode: 'oauth',
      };
    }
  };

  const getAuthUrl = async (): Promise<{ url: string; redirectUri: string; mode: string }> => {
    const state = generateRandomId(16);
    const params = new URLSearchParams({
      client_id: clientId,
      response_type: 'code',
      state,
      redirect_uri: NATIVE_INSTALLED_REDIRECT_URI,
      duration: 'permanent',
      scope: NATIVE_REDDIT_SCOPES.join(' '),
    });
    return {
      url: `https://www.reddit.com/api/v1/authorize.compact?${params.toString()}`,
      redirectUri: NATIVE_INSTALLED_REDIRECT_URI,
      mode: 'installed',
    };
  };

  const exchangeInstalledCode = async (
    codeOrUrl: string,
    redirectUri = NATIVE_INSTALLED_REDIRECT_URI,
  ): Promise<{ ok: boolean; username?: string; account?: AccountInfo }> => {
    const code = extractNativeAuthCode(codeOrUrl);
    if (!code) {
      throw new Error('Could not find an authorization code in the pasted URL.');
    }

    const resp = await fetchFn('https://www.reddit.com/api/v1/access_token', {
      method: 'POST',
      headers: {
        Authorization: getBasicAuth(),
        'Content-Type': 'application/x-www-form-urlencoded',
      },
      body: new URLSearchParams({
        grant_type: 'authorization_code',
        code,
        redirect_uri: redirectUri,
      }).toString(),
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
    saveSession({
      accessToken: data.access_token,
      refreshToken: data.refresh_token || '',
      tokenType: data.token_type || 'bearer',
      scope: data.scope || NATIVE_REDDIT_SCOPES.join(' '),
      obtainedAt: now,
      expiresAt: now + Number(data.expires_in || 3600) * 1000,
      redirectUri,
    });

    const account = await getAccountSync(true, { fastFirstPage: true });
    return { ok: true, username: account.username || undefined, account };
  };

  const fetchHomeFeed = async (params: {
    sort: SortMode;
    t: TimeWindow;
    after?: string | null;
    limit?: number;
    refresh?: boolean;
  }): Promise<HomeApiResponse> => {
    const hasUser = Boolean(loadSession());
    const limit = Math.min(100, Math.max(20, params.limit ?? 80));
    const cacheKey = `${hasUser ? 'u' : 'a'}|${params.sort}|${params.t}|${params.after || 'p1'}|${limit}`;
    if (!params.refresh) {
      const cached = homeCache.get(cacheKey);
      if (cached) return cached;
    }

    const qs = new URLSearchParams({ limit: String(limit), raw_json: '1' });
    if (params.sort === 'top' || params.sort === 'controversial') qs.set('t', params.t);
    if (params.after) qs.set('after', params.after);

    try {
      const endpoint = hasUser
        ? `/${params.sort}?${qs.toString()}`
        : `/r/popular/${params.sort === 'best' ? 'hot' : params.sort}?${qs.toString()}`;
      const { data, authMode } = await impatientRequest<any>(endpoint);
      const children = data?.data?.children || [];
      const posts: RedditPost[] = children
        .filter((c: any) => c?.kind === 't3' && c?.data)
        .map((c: any, idx: number) => normalizeRedditPost(c.data, { intraSubIndex: idx }))
        .filter((p: RedditPost) => !p.stickied);
      const postsBySub: Record<string, RedditPost[]> = {};
      for (const p of posts) {
        const key = normalizeSubKey(p.subreddit);
        if (!postsBySub[key]) postsBySub[key] = [];
        postsBySub[key].push(p);
      }
      const result: HomeApiResponse = {
        postsBySub,
        after: data?.data?.after || null,
        source: authMode === 'oauth' ? 'reddit-oauth' : 'reddit-app',
        rateLimitRemaining: getRateBudget(),
        rateLimitResetAt: rateResetAt || Date.now() + 60_000,
      };
      homeCache.set(cacheKey, result, getListingTtlMs(params.sort, params.t));
      return result;
    } catch {
      return {
        postsBySub: { ...SEED_POSTS_BY_SUB },
        after: null,
        source: 'seed',
      };
    }
  };

  const flairCache = new Map<string, FlairOption[]>();

  const fetchPosts = createListingFetcher({
    requestJson: (path) => impatientRequest<any>(path),
    parsePost: (raw, intraSubIndex) => normalizeRedditPost(raw, { intraSubIndex }),
    cache: postsCache,
    ttlMs: getListingTtlMs,
    budget: getRateBudget,
    resetAt: () => rateResetAt || Date.now() + 60_000,
    seedPosts: SEED_POSTS_BY_SUB,
    concurrency: 16,
  });

  const fetchComments = async (
    permalink: string,
    sort: CommentSort,
    refresh = false,
  ): Promise<CommentsApiResponse> => {
    const cleanPath = permalink.startsWith('/') ? permalink : `/${permalink}`;
    const cacheKey = `${cleanPath}|${sort}`;
    if (!refresh) {
      const cached = commentsCache.get(cacheKey);
      if (cached) return cached;
    }
    try {
      const qs = new URLSearchParams({ sort, limit: '500', depth: '10', raw_json: '1' });
      const normalizedPath = cleanPath.replace(/\?.*$/, '').replace(/\.json$/i, '').replace(/\/+$/, '');
      const { data } = await redditRequest<any[]>(`${normalizedPath}/.json?${qs.toString()}`);
      const rawPost = data?.[0]?.data?.children?.[0]?.data;
      const rawComments = data?.[1]?.data?.children || [];
      const post = rawPost ? normalizeRedditPost(rawPost) : undefined;
      const parsed = parseCommentTree(rawComments, 0, 10);
      const res: CommentsApiResponse = { post, ...parsed, source: 'reddit' };
      commentsCache.set(cacheKey, res, 90_000);
      return res;
    } catch (err) {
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
  };

  const fetchCommentList = (ask: CommentListAsk): Promise<CommentListAnswer> =>
    readCommentList(ask, async (path) => (await redditRequest<any>(path)).data);

  const fetchMoreComments = async (
    linkFullName: string,
    childrenIds: string[],
    sort: CommentSort,
  ): Promise<{ comments: CommentNode[] }> => {
    if (childrenIds.length === 0) return { comments: [] };
    const { data } = await redditRequest<any>('/api/morechildren', {
      method: 'POST',
      body: new URLSearchParams({
        api_type: 'json',
        link_id: linkFullName,
        children: childrenIds.slice(0, 60).join(','),
        sort,
        raw_json: '1',
      }),
    });
    const things = data?.json?.data?.things || [];
    return { comments: parseCommentTree(things, 0, 4).comments };
  };

  const fetchSubFlairs = async (sub: string): Promise<FlairOption[]> => {
    const key = normalizeSubKey(sub);
    if (!key) return [];
    const cached = flairCache.get(key);
    if (cached) return cached;
    const flairs = await fetchFlairsOfSub(key, async (path) => (await redditRequest<any>(path)).data);
    if (flairs.length > 0) flairCache.set(key, flairs);
    return flairs;
  };

  const fetchSubredditAbout = async (sub: string): Promise<SubredditAbout> => {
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
      const { data } = await redditRequest<any>(`/r/${encodeURIComponent(key)}/about?raw_json=1`);
      const d = data?.data || {};
      const about: SubredditAbout = {
        name: String(d.display_name || key),
        displayNamePrefixed: `r/${d.display_name || key}`,
        title: decodeHtmlEntities(String(d.title || `r/${key}`)),
        publicDescription: decodeHtmlEntities(String(d.public_description || '')),
        subscribers: Number(d.subscribers || 0),
        activeUsers: Number(d.accounts_active || d.active_user_count || 0),
        iconUrl: decodeHtmlEntities(String(d.community_icon || d.icon_img || '')) || undefined,
        bannerUrl:
          decodeHtmlEntities(String(d.banner_background_image || d.banner_img || '')) || undefined,
        over18: Boolean(d.over18),
        userIsSubscriber: Boolean(d.user_is_subscriber),
        primaryColor: d.primary_color || undefined,
      };
      aboutCache.set(key, about, 10 * 60_000);
      return about;
    } catch {
      return getSeedSubredditAbout(sub);
    }
  };

  const searchSubreddits = async (
    q: string,
    includeNsfw = false,
    after?: string | null,
    limit = 100,
  ): Promise<{ subreddits: SubredditAbout[]; after: string | null }> => {
    if (!q.trim()) return { subreddits: [], after: null };
    try {
      const qs = new URLSearchParams({
        q: q.trim(),
        limit: String(Math.max(10, Math.min(100, limit))),
        include_over_18: includeNsfw ? 'on' : 'off',
        raw_json: '1',
      });
      if (after) qs.set('after', after);
      const { data } = await redditRequest<any>(`/subreddits/search?${qs.toString()}`);
      const children = data?.data?.children || [];
      return {
        subreddits: children
          .map((c: any) => c?.data)
          .filter((d: any) => d?.display_name && !String(d.display_name).startsWith('u_'))
          .map((d: any) => ({
            name: String(d.display_name),
            displayNamePrefixed: `r/${d.display_name}`,
            title: decodeHtmlEntities(String(d.title || d.display_name)),
            publicDescription: decodeHtmlEntities(String(d.public_description || '')),
            subscribers: Number(d.subscribers || 0),
            activeUsers: Number(d.accounts_active || 0),
            iconUrl: decodeHtmlEntities(String(d.community_icon || d.icon_img || '')) || undefined,
            over18: Boolean(d.over18),
            userIsSubscriber: Boolean(d.user_is_subscriber),
          })),
        after: data?.data?.after || null,
      };
    } catch {
      const ql = q.toLowerCase();
      return {
        subreddits: Object.keys(SEED_POSTS_BY_SUB)
          .filter((s) => s.includes(ql))
          .map(getSeedSubredditAbout),
        after: null,
      };
    }
  };

  const searchUsers = async (
    q: string,
    includeNsfw = false,
    after?: string | null,
    limit = 100,
  ): Promise<{ users: UserSearchResult[]; after: string | null }> => {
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
      const { data } = await redditRequest<any>(`/users/search?${qs.toString()}`);
      const children = data?.data?.children || [];
      const users: UserSearchResult[] = children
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
  };

  const searchPosts = async (params: {
    q: string;
    subs?: string[];
    sort?: string;
    t?: TimeWindow;
    after?: string | null;
    nsfw?: boolean;
    limit?: number;
  }): Promise<{ posts: RedditPost[]; after: string | null; source?: 'seed' }> => {
    const qs = new URLSearchParams({
      q: params.q.trim(),
      sort: params.sort || 'top',
      t: params.t || 'all',
      limit: String(params.limit ?? 100),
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
      const { data } = await redditRequest<any>(pathUrl);
      const children = data?.data?.children || [];
      return {
        posts: children
          .filter((c: any) => c?.kind === 't3' && c?.data)
          .map((c: any, idx: number) => normalizeRedditPost(c.data, { intraSubIndex: idx })),
        after: data?.data?.after || null,
      };
    } catch {
      const ql = params.q.toLowerCase();
      const allowed = subList.length > 0 ? new Set(subList) : null;
      return {
        posts: Object.values(SEED_POSTS_BY_SUB)
          .flat()
          .filter(
            (p) =>
              (!allowed || allowed.has(normalizeSubKey(p.subreddit))) &&
              (p.title.toLowerCase().includes(ql) || p.subreddit.toLowerCase().includes(ql)),
          ),
        after: null,
        source: 'seed',
      };
    }
  };

  const fetchUserProfile = async (username: string): Promise<UserProfile> => {
    try {
      const { data } = await redditRequest<any>(
        `/user/${encodeURIComponent(username)}/about?raw_json=1`,
      );
      const d = data?.data || {};
      return {
        name: String(d.name || username),
        iconUrl: decodeHtmlEntities(String(d.snoovatar_img || d.icon_img || '')) || undefined,
        totalKarma: Number(d.total_karma ?? Number(d.link_karma || 0) + Number(d.comment_karma || 0)),
        linkKarma: Number(d.link_karma || 0),
        commentKarma: Number(d.comment_karma || 0),
        createdUtc: Number(d.created_utc || Math.floor(Date.now() / 1000) - 86400 * 365),
      };
    } catch {
      return {
        name: username,
        totalKarma: 0,
        linkKarma: 0,
        commentKarma: 0,
        createdUtc: Math.floor(Date.now() / 1000) - 86400 * 365,
      };
    }
  };

  const fetchUserPosts = async (
    username: string,
    type: 'submitted' | 'saved' | 'upvoted' | 'downvoted' | 'hidden',
    sort: SortMode = 'new',
    t: TimeWindow = 'all',
    after?: string | null,
  ): Promise<{ posts: RedditPost[]; after: string | null; source: string }> => {
    const isPrivate = ['saved', 'upvoted', 'downvoted', 'hidden'].includes(type);
    const qs = new URLSearchParams({ sort, t, limit: '60', raw_json: '1' });
    if (after) qs.set('after', after);
    const { data } = await redditRequest<any>(
      `/user/${encodeURIComponent(username)}/${type}?${qs.toString()}`,
      { requireUser: isPrivate },
    );
    const children = data?.data?.children || [];
    return {
      posts: children
        .filter((c: any) => c?.kind === 't3' && c?.data)
        .map((c: any, idx: number) => normalizeRedditPost(c.data, { intraSubIndex: idx })),
      after: data?.data?.after || null,
      source: 'reddit',
    };
  };

  const fetchPostsById = async (ids: string[]): Promise<RedditPost[]> => {
    const clean = Array.from(new Set(ids.filter((id) => /^t3_[a-z0-9]{3,12}$/i.test(id)))).slice(0, 300);
    const chunks = Array.from({ length: Math.ceil(clean.length / 100) }, (_, i) => clean.slice(i * 100, i * 100 + 100));
    const answers = await Promise.all(
      chunks.map((chunk) =>
        redditRequest<any>(`/api/info?id=${chunk.join(',')}&raw_json=1`)
          .then(({ data }) => (data?.data?.children || []) as any[])
          .catch(() => [] as any[]),
      ),
    );
    return answers
      .flat()
      .filter((c) => c?.kind === 't3' && c?.data)
      .map((c, idx) => normalizeRedditPost(c.data, { intraSubIndex: idx }));
  };

  const fetchPostByPermalink = async (permalink: string): Promise<{ post: RedditPost | null }> => {
    const res = await fetchComments(permalink, 'top');
    return { post: res.post || null };
  };

  const vote = async (fullName: string, dir: 1 | 0 | -1): Promise<{ ok: boolean; synced: boolean }> => {
    if (!loadSession()) return { ok: true, synced: false };
    await redditRequest('/api/vote', {
      method: 'POST',
      requireUser: true,
      body: new URLSearchParams({ id: fullName, dir: String(dir) }),
    });
    return { ok: true, synced: true };
  };

  const save = async (fullName: string, shouldSave: boolean): Promise<{ ok: boolean; synced: boolean }> => {
    if (!loadSession()) return { ok: true, synced: false };
    await redditRequest(shouldSave ? '/api/save' : '/api/unsave', {
      method: 'POST',
      requireUser: true,
      body: new URLSearchParams({ id: fullName }),
    });
    return { ok: true, synced: true };
  };

  const hide = async (fullName: string, shouldHide: boolean): Promise<{ ok: boolean; synced: boolean }> => {
    if (!loadSession()) return { ok: true, synced: false };
    await redditRequest(shouldHide ? '/api/hide' : '/api/unhide', {
      method: 'POST',
      requireUser: true,
      body: new URLSearchParams({ id: fullName }),
    });
    return { ok: true, synced: true };
  };

  const subscribe = async (
    subreddit: string,
    action: 'sub' | 'unsub',
  ): Promise<{ ok: boolean; synced: boolean }> => {
    if (!loadSession()) return { ok: true, synced: false };
    await redditRequest('/api/subscribe', {
      method: 'POST',
      requireUser: true,
      body: new URLSearchParams({ action, sr_name: normalizeSubKey(subreddit) }),
    });
    cachedAccount = null;
    return { ok: true, synced: true };
  };

  const submitComment = async (
    parentFullName: string,
    text: string,
  ): Promise<{ ok: boolean; comment: CommentNode }> => {
    const { data } = await redditRequest<any>('/api/comment', {
      method: 'POST',
      requireUser: true,
      body: new URLSearchParams({ api_type: 'json', thing_id: parentFullName, text }),
    });
    const raw = data?.json?.data?.things?.[0]?.data;
    return {
      ok: true,
      comment: {
        id: String(raw?.id || `local_${Date.now()}`),
        fullName: String(raw?.name || `t1_local_${Date.now()}`),
        author: String(raw?.author || 'you'),
        body: text,
        score: 1,
        likes: 1,
        createdUtc: Math.floor(Date.now() / 1000),
        depth: 0,
        isSubmitter: false,
        inlineMedia: [],
        replies: [],
      },
    };
  };

  const editComment = async (thingFullName: string, text: string): Promise<{ ok: boolean }> => {
    await redditRequest('/api/editusertext', {
      method: 'POST',
      requireUser: true,
      body: new URLSearchParams({ api_type: 'json', thing_id: thingFullName, text }),
    });
    return { ok: true };
  };

  const deleteThing = async (thingFullName: string): Promise<{ ok: boolean }> => {
    await redditRequest('/api/del', {
      method: 'POST',
      requireUser: true,
      body: new URLSearchParams({ id: thingFullName }),
    });
    return { ok: true };
  };

  const syncMultireddit = async (payload: {
    displayName: string;
    subreddits: string[];
    visibility?: 'private' | 'public' | 'hidden';
    sourcePath?: string;
    description?: string;
  }): Promise<{ ok: boolean; multireddit: Multireddit }> => {
    const account = await getAccountSync(false);
    if (!account.connected || !account.username) {
      throw new Error('Connect your Reddit account to sync multireddits.');
    }
    const slug =
      payload.displayName
        .toLowerCase()
        .replace(/[^a-z0-9_]+/g, '_')
        .replace(/^_+|_+$/g, '')
        .slice(0, 48) || 'custom_feed';
    const multiPath = payload.sourcePath
      ? `/${payload.sourcePath.replace(/^\/+/, '')}`
      : `/user/${account.username}/m/${slug}`;
    const subs = Array.from(new Set(payload.subreddits.map(normalizeSubKey).filter(Boolean)));
    const model = {
      display_name: payload.displayName,
      description_md: payload.description || '',
      visibility: payload.visibility || 'private',
      subreddits: subs.map((name) => ({ name })),
    };
    const { data } = await redditRequest<any>(`/api/multi${multiPath}`, {
      method: 'PUT',
      requireUser: true,
      body: new URLSearchParams({ model: JSON.stringify(model) }),
    });
    cachedAccount = null;
    const d = data?.data || {};
    return {
      ok: true,
      multireddit: {
        name: String(d.name || slug),
        displayName: String(d.display_name || payload.displayName),
        path: String(d.path || multiPath),
        subreddits: subs,
        visibility: payload.visibility || 'private',
        description: payload.description || '',
      },
    };
  };

  const deleteMultireddit = async (sourcePath: string): Promise<{ ok: boolean }> => {
    const cleanPath = `/${sourcePath.replace(/^\/+/, '')}`;
    await redditRequest(`/api/multi${cleanPath}`, { method: 'DELETE', requireUser: true });
    cachedAccount = null;
    return { ok: true };
  };

  const importPublicProfile = async (
    username: string,
  ): Promise<{ username: string; inferredSubs: string[]; multireddits: Multireddit[] }> => {
    const [overview, submitted, multis] = await Promise.all([
      redditRequest<any>(`/user/${encodeURIComponent(username)}/overview?limit=100&raw_json=1`, {
        forceAppToken: true,
      }).catch(() => ({ data: { data: { children: [] } } })),
      redditRequest<any>(`/user/${encodeURIComponent(username)}/submitted?limit=100&raw_json=1`, {
        forceAppToken: true,
      }).catch(() => ({ data: { data: { children: [] } } })),
      redditRequest<any[]>(`/api/multi/user/${encodeURIComponent(username)}?raw_json=1`, {
        forceAppToken: true,
      }).catch(() => ({ data: [] })),
    ]);

    const subCounts = new Map<string, number>();
    const allItems = [
      ...(overview.data?.data?.children || []),
      ...(submitted.data?.data?.children || []),
    ];
    for (const item of allItems) {
      const sub = normalizeSubKey(String(item?.data?.subreddit || ''));
      if (sub && !sub.startsWith('u_')) {
        subCounts.set(sub, (subCounts.get(sub) || 0) + 1);
      }
    }
    const inferredSubs = Array.from(subCounts.entries())
      .sort((a, b) => b[1] - a[1])
      .map(([s]) => s);

    const multireddits: Multireddit[] = (Array.isArray(multis.data) ? multis.data : [])
      .map((m: any): Multireddit | null => {
        const d = m?.data || m;
        if (!d?.path) return null;
        return {
          name: String(d.name || ''),
          displayName: String(d.display_name || d.name || ''),
          path: String(d.path),
          subreddits: (d.subreddits || [])
            .map((s: any) => normalizeSubKey(String(s?.name || '')))
            .filter(Boolean),
          visibility: d.visibility || 'public',
        };
      })
      .filter((m): m is Multireddit => m !== null);

    return { username, inferredSubs, multireddits };
  };

  const fetchMessages = async (
    box: InboxBox,
    after?: string | null,
  ): Promise<{ messages: InboxMessage[]; after: string | null; source: string }> => {
    if (!loadSession()) return { messages: SEED_INBOX, after: null, source: 'seed' };
    const qs = new URLSearchParams({ limit: '50', raw_json: '1' });
    if (after) qs.set('after', after);
    const { data } = await redditRequest<any>(`/message/${box}?${qs.toString()}`, {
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
  };

  const markMessagesRead = async (payload: {
    all?: boolean;
    id?: string;
  }): Promise<{ ok: boolean }> => {
    if (!loadSession()) return { ok: true };
    if (payload.all) {
      await redditRequest('/api/read_all_messages', {
        method: 'POST',
        requireUser: true,
        body: new URLSearchParams(),
      });
    } else if (payload.id) {
      await redditRequest('/api/read_message', {
        method: 'POST',
        requireUser: true,
        body: new URLSearchParams({ id: payload.id }),
      });
    }
    cachedAccount = null;
    return { ok: true };
  };

  const composeMessage = async (
    to: string,
    subject: string,
    text: string,
  ): Promise<{ ok: boolean }> => {
    await redditRequest('/api/compose', {
      method: 'POST',
      requireUser: true,
      body: new URLSearchParams({ api_type: 'json', to, subject, text }),
    });
    return { ok: true };
  };

  const loadServerPrefs = async (): Promise<PersistedPrefsPayload | null> => {
    try {
      const raw = storage.getItem(PREFS_STORAGE_KEY);
      return raw ? (JSON.parse(raw) as PersistedPrefsPayload) : null;
    } catch {
      return null;
    }
  };

  const saveServerPrefs = async (
    prefs: PersistedPrefsPayload,
  ): Promise<{ ok: boolean; prefs?: PersistedPrefsPayload }> => {
    const merged = mergePrefsPayloads(await loadServerPrefs(), prefs);
    storage.setItem(PREFS_STORAGE_KEY, JSON.stringify(merged));
    return { ok: true, prefs: merged };
  };

  return {
    getAuthStatus: () => getAccountSync(false),
    refreshAccountSync: () => getAccountSync(true),
    getCachedAccountSnapshot,
    onAccountUpdated: (cb: (info: AccountInfo) => void) => {
      accountListeners.add(cb);
      return () => {
        accountListeners.delete(cb);
      };
    },
    getAuthUrl,
    exchangeInstalledCode,
    logout: async () => {
      clearSession();
      return { ok: true };
    },
    fetchHomeFeed,
    fetchPosts,
    fetchComments,
    fetchMoreComments,
    fetchSubFlairs,
    fetchSubredditAbout,
    searchSubreddits,
    searchUsers,
    searchPosts,
    fetchUserProfile,
    fetchUserPosts,
    fetchCommentList,
    fetchPostByPermalink,
    fetchPostsById,
    vote,
    save,
    hide,
    subscribe,
    submitComment,
    editComment,
    deleteThing,
    syncMultireddit,
    deleteMultireddit,
    importPublicProfile,
    fetchMessages,
    markMessagesRead,
    composeMessage,
    loadServerPrefs,
    saveServerPrefs,
  };
}

let singletonClient: ReturnType<typeof createNativeRedditClient> | null = null;

export function getNativeRedditClient() {
  if (!singletonClient) {
    singletonClient = createNativeRedditClient();
  }
  return singletonClient;
}
