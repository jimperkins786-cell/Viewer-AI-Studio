import 'dotenv/config';
import { execFile } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Readable } from 'node:stream';
import type { ReadableStream as NodeWebReadableStream } from 'node:stream/web';
import express from 'express';
import cookieParser from 'cookie-parser';
import {
  STATE_COOKIE_NAME,
  consumeOAuthState,
  createOAuthState,
  getWebCallbackRedirectUri,
  isAllowedRequestOrigin,
  renderOAuthCallbackHtml,
} from './server/oauthHelpers';
import {
  INSTALLED_REDIRECT_URI,
  REDDIT_SCOPES,
  batchResolveMedia,
  clearAccountCaches,
  clearCommentsCaches,
  clearUserSession,
  exchangeAuthorizationCode,
  extractAuthCode,
  fetchInboxMessages,
  fetchMoreChildren,
  fetchMultiSubPosts,
  fetchNativeHomeFeed,
  fetchPostComments,
  fetchPostsById,
  fetchRedgifsSearch,
  fetchRedgifsUser,
  fetchSubFlairs,
  fetchSubredditAbout,
  fetchUserAbout,
  fetchUserListing,
  getAccountSync,
  getRedditClientId,
  loadServerPrefs,
  loadServerStats,
  loadUserSession,
  patchCachedComment,
  patchCachedPost,
  redditFetchJson,
  resolveRandomSubreddit,
  resolveImgurAlbum,
  resolveRedditAudioUrl,
  resolveRedditGalleryImageUrl,
  resolveRedgifsMedia,
  resolveRedgifsVideoUrl,
  resolveStreamableVideoUrl,
  saveServerPrefs,
  saveServerStats,
  fetchCommentList,
  searchPosts,
  searchSubreddits,
  searchUsers,
  warmReddit,
} from './server/redditService';
import { catchServerErrors, clearServerErrors, readServerErrors, setServerErrorLog } from './server/errorLogFile';
import { defaultRule34Service } from './server/rule34Service';
import {
  DEFAULT_WINDOWS_KEPT_DIR,
  KeptError,
  createKeptManager,
  resolveDefaultKeptDir,
} from './server/keptStore';
import type { ActivityStatsLedger } from './src/core/activityStats';
import { KEPT_ID } from './src/core/keptMedia';
import { isSafeDownloadUrl, normalizeRedditPost } from './src/core/mediaResolver';
import type { CommentListAsk } from './src/core/commentSearch';
import { normalizeSubKey } from './src/core/ranking';
import type { CommentSort, InboxBox, RedditPost, SortMode, TimeWindow } from './src/core/types';

catchServerErrors();

export const app = express();
app.set('trust proxy', 1);
app.use(express.json({ limit: '12mb' }));
app.use(cookieParser());

function getStateCookieOpts(req: express.Request) {
  const isHttps =
    req.secure ||
    String(req.headers['x-forwarded-proto'] || '').toLowerCase().includes('https');
  return {
    httpOnly: true,
    secure: isHttps,
    sameSite: (isHttps ? 'none' : 'lax') as 'none' | 'lax',
    path: '/auth/callback',
  };
}

function requireSafeOrigin(
  req: express.Request,
  res: express.Response,
  next: express.NextFunction,
): void {
  if (!isAllowedRequestOrigin(req.headers.origin, req.headers.host)) {
    res.status(403).json({ error: 'Forbidden request origin.' });
    return;
  }
  next();
}

function isLoopbackRemote(req: express.Request): boolean {
  const remote = req.socket?.remoteAddress || '';
  return remote === '127.0.0.1' || remote === '::1' || remote === '::ffff:127.0.0.1';
}

// In standalone Windows EXE mode (bound to 0.0.0.0 for home Wi-Fi phone sync),
// restrict all routes except PIN-authenticated /api/lan-sync and /api/health to loopback only.
app.use((req, res, next) => {
  if (!process.env['VIEWER_STANDALONE']) {
    next();
    return;
  }
  if (isLoopbackRemote(req)) {
    next();
    return;
  }
  if (req.path === '/api/lan-sync' || req.path === '/api/health') {
    next();
    return;
  }
  res.status(403).json({ error: 'Only local loopback access is allowed on this route.' });
});

app.get('/api/health', (_req, res) => {
  res.json({ ok: true, app: 'viewer', version: '1.6.5' });
});

// ============================================================
// 1. OAuth2 Authentication (Web Popup + Installed-App Flow)
// ============================================================

app.get('/api/auth/url', (req, res) => {
  const mode = req.query['mode'] === 'installed' ? 'installed' : 'web';
  const redirectUri =
    mode === 'installed' ? INSTALLED_REDIRECT_URI : getWebCallbackRedirectUri();
  const { state, nonce } = createOAuthState(redirectUri);

  if (mode === 'web') {
    res.cookie(STATE_COOKIE_NAME, nonce, {
      ...getStateCookieOpts(req),
      maxAge: 10 * 60 * 1000,
    });
  }

  const params = new URLSearchParams({
    client_id: getRedditClientId(),
    response_type: 'code',
    state,
    redirect_uri: redirectUri,
    duration: 'permanent',
    scope: REDDIT_SCOPES.join(' '),
  });

  res.json({
    url: `https://www.reddit.com/api/v1/authorize.compact?${params.toString()}`,
    redirectUri,
    mode,
  });
});

// Register BOTH /auth/callback and /auth/callback/ per OAuth guidelines
app.get(['/auth/callback', '/auth/callback/'], async (req, res) => {
  const error = typeof req.query['error'] === 'string' ? req.query['error'] : undefined;
  const code = typeof req.query['code'] === 'string' ? req.query['code'] : undefined;
  const state = typeof req.query['state'] === 'string' ? req.query['state'] : undefined;
  const stateNonce = req.cookies?.[STATE_COOKIE_NAME] as string | undefined;

  res.clearCookie(STATE_COOKIE_NAME, getStateCookieOpts(req));

  const stateCheck = consumeOAuthState(state, stateNonce);
  if (error || !code || !stateCheck.valid) {
    res
      .status(400)
      .type('html')
      .send(renderOAuthCallbackHtml(false, error || 'Invalid or expired OAuth state'));
    return;
  }

  try {
    await exchangeAuthorizationCode(code, stateCheck.redirectUri || getWebCallbackRedirectUri());
    res.type('html').send(renderOAuthCallbackHtml(true));
  } catch (err) {
    console.error('Reddit OAuth callback error:', err);
    res
      .status(500)
      .type('html')
      .send(renderOAuthCallbackHtml(false, err instanceof Error ? err.message : 'Token exchange failed'));
  }
});

// Supports Installed-App redirect URL paste (http://127.0.0.1/?code=...), Electron interceptor, & Android
app.post('/api/auth/exchange-code', requireSafeOrigin, async (req, res) => {
  const codeOrUrl = typeof req.body?.codeOrUrl === 'string' ? req.body.codeOrUrl : '';
  const redirectUri =
    typeof req.body?.redirectUri === 'string' && req.body.redirectUri.trim()
      ? req.body.redirectUri.trim()
      : INSTALLED_REDIRECT_URI;

  const code = extractAuthCode(codeOrUrl);
  if (!code) {
    res.status(400).json({ error: 'Could not find an authorization code in the pasted text.' });
    return;
  }

  try {
    await exchangeAuthorizationCode(code, redirectUri);
    const info = await getAccountSync(true, { fastFirstPage: true });
    res.json({ ok: true, username: info.username, account: info });
  } catch (err) {
    res.status(400).json({
      error: err instanceof Error ? err.message : 'Code exchange failed.',
    });
  }
});

app.get('/api/auth/status', (_req, res) => {
  const session = loadUserSession();
  res.json({ connected: Boolean(session?.accessToken) });
});

app.post('/api/auth/logout', requireSafeOrigin, (_req, res) => {
  clearUserSession();
  res.json({ ok: true });
});

app.get('/api/me/sync', async (req, res) => {
  const refresh = req.query['refresh'] === '1';
  const info = await getAccountSync(refresh);
  res.json(info);
});

// ============================================================
// 2. Feed, Comments, Subreddits, Search & User Profiles
// ============================================================

app.get('/api/home', async (req, res) => {
  const allowedSorts: SortMode[] = ['best', 'top', 'hot', 'new', 'rising', 'controversial'];
  const sort = allowedSorts.includes(req.query['sort'] as SortMode)
    ? (req.query['sort'] as SortMode)
    : 'best';

  const allowedTimes: TimeWindow[] = ['hour', 'day', 'week', 'month', 'year', 'all'];
  const t = allowedTimes.includes(req.query['t'] as TimeWindow)
    ? (req.query['t'] as TimeWindow)
    : 'week';

  const limit = Math.min(100, Math.max(20, Number(req.query['limit'] || 100)));
  const refresh = req.query['refresh'] === '1';
  const after = typeof req.query['after'] === 'string' && req.query['after'] ? req.query['after'] : null;

  const result = await fetchNativeHomeFeed({ sort, t, after, limit, refresh });
  res.json(result);
});

app.get('/api/posts', async (req, res) => {
  const subsParam = String(req.query['subs'] || '');
  const subs = subsParam
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
  if (subs.length === 0) {
    res.status(400).json({ error: 'At least one subreddit is required.' });
    return;
  }

  const allowedSorts: SortMode[] = ['best', 'top', 'hot', 'new', 'rising', 'controversial'];
  const sort = allowedSorts.includes(req.query['sort'] as SortMode)
    ? (req.query['sort'] as SortMode)
    : 'best';

  const allowedTimes: TimeWindow[] = ['hour', 'day', 'week', 'month', 'year', 'all'];
  const t = allowedTimes.includes(req.query['t'] as TimeWindow)
    ? (req.query['t'] as TimeWindow)
    : 'week';

  const limit = Math.min(100, Math.max(5, Number(req.query['limit'] || 100)));
  const refresh = req.query['refresh'] === '1';

  let cursors: Record<string, string | null> = {};
  if (typeof req.query['cursors'] === 'string') {
    try {
      cursors = JSON.parse(req.query['cursors']);
    } catch {
      cursors = {};
    }
  }

  let historicalMedians: Record<string, number> = {};
  if (typeof req.query['medians'] === 'string') {
    try {
      historicalMedians = JSON.parse(req.query['medians']);
    } catch {
      historicalMedians = {};
    }
  }

  const combined = req.query['combined'] === '1';
  const groupSize = Math.min(10, Math.max(1, Number(req.query['group']) || 1));
  const softDeadlineMs = Math.min(8000, Math.max(0, Number(req.query['deadline']) || 0));
  const minArrivals = Math.min(40, Math.max(0, Number(req.query['minArrivals']) || 0));

  const result = await fetchMultiSubPosts({
    subs,
    sort,
    t,
    cursors,
    limit,
    refresh,
    medians: historicalMedians,
    combined,
    groupSize,
    softDeadlineMs,
    minArrivals,
  });
  res.json(result);
});

app.get('/api/comments', async (req, res) => {
  const permalink = String(req.query['permalink'] || '').trim();
  if (!permalink) {
    res.status(400).json({ error: 'Missing permalink.' });
    return;
  }
  const allowedSorts: CommentSort[] = ['top', 'confidence', 'new', 'controversial', 'old', 'qa'];
  const sort = allowedSorts.includes(req.query['sort'] as CommentSort)
    ? (req.query['sort'] as CommentSort)
    : 'top';
  const refresh = req.query['refresh'] === '1';
  try {
    const result = await fetchPostComments(permalink, sort, refresh);
    res.json(result);
  } catch (err) {
    const status = (err as { status?: number }).status || 502;
    res.status(status >= 400 && status < 600 ? status : 502).json({
      error: err instanceof Error ? err.message : 'Failed to load comments from Reddit.',
    });
  }
});

app.get('/api/comment-list', async (req, res) => {
  const text = (name: string) => (typeof req.query[name] === 'string' ? (req.query[name] as string) : '');
  try {
    res.json(
      await fetchCommentList({
        subs: text('subs').split(',').filter(Boolean),
        author: text('author'),
        sort: (text('sort') || 'new') as CommentListAsk['sort'],
        t: (text('t') || 'all') as TimeWindow,
        after: text('after') || null,
      }),
    );
  } catch (err) {
    const status = (err as { status?: number }).status || 502;
    res.status(status >= 400 && status < 600 ? status : 502).json({
      error: err instanceof Error ? err.message : 'Failed to load comments from Reddit.',
    });
  }
});

app.post('/api/morechildren', requireSafeOrigin, async (req, res) => {
  const linkFullName = typeof req.body?.linkFullName === 'string' ? req.body.linkFullName : '';
  const children = Array.isArray(req.body?.children)
    ? req.body.children.filter((x: unknown): x is string => typeof x === 'string')
    : [];
  const sort = (req.body?.sort as CommentSort) || 'top';
  if (!linkFullName || children.length === 0) {
    res.status(400).json({ error: 'Missing linkFullName or children.' });
    return;
  }
  try {
    const comments = await fetchMoreChildren(linkFullName, children, sort);
    res.json({ comments });
  } catch (err) {
    res.status(500).json({ error: err instanceof Error ? err.message : 'Failed to load more comments' });
  }
});

app.get('/api/posts-by-id', async (req, res) => {
  res.json({ posts: await fetchPostsById(String(req.query['ids'] || '').split(',')) });
});

app.get('/api/redgifs-user/:name', async (req, res) => {
  const page = Math.max(1, Math.min(200, Number(req.query['page']) || 1));
  res.json(await fetchRedgifsUser(String(req.params.name || ''), page, req.query['order'] === 'top' ? 'top' : 'new'));
});

app.get('/api/post-by-permalink', async (req, res) => {
  const permalink = String(req.query['permalink'] || '').trim();
  if (!permalink) {
    res.status(400).json({ error: 'Missing permalink.' });
    return;
  }
  try {
    const result = await fetchPostComments(permalink, 'top', false);
    res.json({ post: result.post || null });
  } catch {
    res.json({ post: null });
  }
});

app.get('/api/subreddit/:sub/about', async (req, res) => {
  const sub = String(req.params.sub || '').trim();
  if (!sub) {
    res.status(400).json({ error: 'Invalid subreddit.' });
    return;
  }
  const about = await fetchSubredditAbout(sub);
  res.json(about);
});

app.get('/api/subreddit/:sub/flairs', async (req, res) => {
  res.json(await fetchSubFlairs(String(req.params.sub || '').trim()));
});

app.get('/api/subreddits/search', async (req, res) => {
  const q = String(req.query['q'] || '').trim();
  const nsfw = req.query['nsfw'] === '1';
  const after = typeof req.query['after'] === 'string' ? req.query['after'] : undefined;
  const limit = req.query['limit'] ? Number(req.query['limit']) : 100;
  const result = await searchSubreddits(q, nsfw, after, limit);
  res.json(result);
});

app.get('/api/users/search', async (req, res) => {
  const q = String(req.query['q'] || '').trim();
  const nsfw = req.query['nsfw'] === '1';
  const after = typeof req.query['after'] === 'string' ? req.query['after'] : undefined;
  const limit = req.query['limit'] ? Number(req.query['limit']) : 100;
  const result = await searchUsers(q, nsfw, after, limit);
  res.json(result);
});

app.get('/api/search', async (req, res) => {
  const q = String(req.query['q'] || '').trim();
  if (!q) {
    res.json({ posts: [], after: null });
    return;
  }
  const subs = String(req.query['subs'] || '')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
  const result = await searchPosts({
    q,
    subs,
    sort: String(req.query['sort'] || 'top'),
    t: (req.query['t'] as TimeWindow) || 'all',
    after: typeof req.query['after'] === 'string' ? req.query['after'] : undefined,
    nsfw: req.query['nsfw'] === '1',
  });
  res.json(result);
});

/** Several searches over one connection, each answer sent on its own line as soon as it is there. */
app.post('/api/search-many', requireSafeOrigin, async (req, res) => {
  const asks = (Array.isArray(req.body?.asks) ? req.body.asks : []).slice(0, 60) as Array<Record<string, unknown>>;
  res.setHeader('Content-Type', 'application/x-ndjson; charset=utf-8');
  res.setHeader('Cache-Control', 'no-store');
  res.flushHeaders();
  let next = 0;
  const work = async () => {
    while (next < asks.length && !res.destroyed) {
      const i = next;
      next += 1;
      const ask = asks[i];
      const q = String(ask.q || '').trim();
      const result = q
        ? await searchPosts({
            q,
            subs: Array.isArray(ask.subs) ? ask.subs.map(String) : [],
            sort: String(ask.sort || 'relevance'),
            t: (ask.t as TimeWindow) || 'all',
            after: typeof ask.after === 'string' && ask.after ? ask.after : undefined,
            nsfw: ask.nsfw === true,
            limit: Number(ask.limit) || 100,
          })
        : { posts: [], after: null };
      if (!res.destroyed) res.write(`${JSON.stringify({ i, ...result })}\n`);
    }
  };
  await Promise.all(Array.from({ length: 12 }, work));
  res.end();
});

app.get('/api/random-subreddit', async (req, res) => {
  const nsfw = req.query['nsfw'] === '1';
  const exclude = typeof req.query['exclude'] === 'string' ? req.query['exclude'] : undefined;
  const result = await resolveRandomSubreddit(nsfw, exclude);
  res.json(result);
});

app.get('/api/user/:username/about', async (req, res) => {
  const profile = await fetchUserAbout(String(req.params.username || ''));
  res.json(profile);
});

app.get('/api/user/:username/posts', async (req, res) => {
  const username = String(req.params.username || '');
  const type = (req.query['type'] as 'submitted' | 'saved' | 'upvoted' | 'downvoted' | 'hidden') || 'submitted';
  const sort = (req.query['sort'] as SortMode) || 'new';
  const t = (req.query['t'] as TimeWindow) || 'all';
  const after = typeof req.query['after'] === 'string' ? req.query['after'] : undefined;
  const limit = req.query['limit'] ? Number(req.query['limit']) : undefined;
  try {
    const result = await fetchUserListing({ username, type, sort, t, after, limit });
    res.json(result);
  } catch (err) {
    const status = (err as { status?: number }).status || 500;
    res.status(status).json({ error: err instanceof Error ? err.message : 'Failed to load user posts' });
  }
});

app.get('/api/user/:username/profile-sync', async (req, res) => {
  const username = String(req.params.username || '').trim();
  if (!username) {
    res.status(400).json({ error: 'Username is required.' });
    return;
  }
  try {
    const [overview, submitted, multis] = await Promise.all([
      redditFetchJson<any>(`/user/${encodeURIComponent(username)}/overview?limit=100&raw_json=1`, {
        forceAppToken: true,
      }).catch(() => ({ data: { data: { children: [] } } })),
      redditFetchJson<any>(`/user/${encodeURIComponent(username)}/submitted?limit=100&raw_json=1`, {
        forceAppToken: true,
      }).catch(() => ({ data: { data: { children: [] } } })),
      redditFetchJson<any[]>(`/api/multi/user/${encodeURIComponent(username)}?raw_json=1`, {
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
      .map(([sub]) => sub);

    const multireddits = (Array.isArray(multis.data) ? multis.data : [])
      .map((m: any) => {
        const d = m?.data || m;
        if (!d?.path) return null;
        return {
          name: String(d.name || ''),
          displayName: String(d.display_name || d.name || ''),
          path: String(d.path),
          subreddits: (d.subreddits || []).map((s: any) => normalizeSubKey(String(s?.name || ''))).filter(Boolean),
          visibility: d.visibility || 'public',
        };
      })
      .filter(Boolean);

    res.json({ username, inferredSubs, multireddits });
  } catch (err) {
    res.status(400).json({ error: err instanceof Error ? err.message : 'Profile sync failed.' });
  }
});

// ============================================================
// 3. Bidirectional Reddit Account Mutations (With In-Place Cache Patching)
// ============================================================

app.post('/api/reddit/vote', requireSafeOrigin, async (req, res) => {
  const fullName = typeof req.body?.fullName === 'string' ? req.body.fullName.trim() : '';
  const dir = Number(req.body?.dir);
  if (!fullName || ![1, 0, -1].includes(dir)) {
    res.status(400).json({ error: 'Invalid vote parameters.' });
    return;
  }

  if (!loadUserSession()) {
    res.json({ ok: true, synced: false });
    return;
  }

  try {
    await redditFetchJson('/api/vote', {
      method: 'POST',
      requireUser: true,
      body: new URLSearchParams({ id: fullName, dir: String(dir) }),
    });
    const castDir = dir as 1 | 0 | -1;
    if (fullName.startsWith('t3_')) {
      patchCachedPost(fullName, (p) => {
        const delta = castDir - p.likes;
        p.likes = castDir;
        p.score = Math.max(0, p.score + delta);
      });
    } else if (fullName.startsWith('t1_')) {
      patchCachedComment(fullName, (c) => {
        const delta = castDir - c.likes;
        c.likes = castDir;
        c.score = Math.max(0, c.score + delta);
      });
    }
    res.json({ ok: true, synced: true });
  } catch (err) {
    const status = (err as { status?: number }).status || 500;
    res.status(status).json({ error: err instanceof Error ? err.message : 'Vote failed' });
  }
});

app.post('/api/reddit/save', requireSafeOrigin, async (req, res) => {
  const fullName = typeof req.body?.fullName === 'string' ? req.body.fullName.trim() : '';
  const save = Boolean(req.body?.save);
  if (!fullName) {
    res.status(400).json({ error: 'Missing fullName.' });
    return;
  }
  if (!loadUserSession()) {
    res.json({ ok: true, synced: false });
    return;
  }

  try {
    await redditFetchJson(save ? '/api/save' : '/api/unsave', {
      method: 'POST',
      requireUser: true,
      body: new URLSearchParams({ id: fullName }),
    });
    patchCachedPost(fullName, (p) => {
      p.saved = save;
    });
    res.json({ ok: true, synced: true });
  } catch (err) {
    const status = (err as { status?: number }).status || 500;
    res.status(status).json({ error: err instanceof Error ? err.message : 'Save failed' });
  }
});

app.post('/api/reddit/hide', requireSafeOrigin, async (req, res) => {
  const fullName = typeof req.body?.fullName === 'string' ? req.body.fullName.trim() : '';
  const hide = Boolean(req.body?.hide);
  if (!fullName) {
    res.status(400).json({ error: 'Missing fullName.' });
    return;
  }
  if (!loadUserSession()) {
    res.json({ ok: true, synced: false });
    return;
  }

  try {
    await redditFetchJson(hide ? '/api/hide' : '/api/unhide', {
      method: 'POST',
      requireUser: true,
      body: new URLSearchParams({ id: fullName }),
    });
    patchCachedPost(fullName, (p) => {
      p.hidden = hide;
    });
    res.json({ ok: true, synced: true });
  } catch (err) {
    const status = (err as { status?: number }).status || 500;
    res.status(status).json({ error: err instanceof Error ? err.message : 'Hide failed' });
  }
});

app.post('/api/reddit/subscribe', requireSafeOrigin, async (req, res) => {
  const subreddit = normalizeSubKey(String(req.body?.subreddit || ''));
  const action = req.body?.action === 'unsub' ? 'unsub' : 'sub';
  if (!subreddit) {
    res.status(400).json({ error: 'Missing subreddit.' });
    return;
  }
  if (!loadUserSession()) {
    res.json({ ok: true, synced: false });
    return;
  }

  try {
    await redditFetchJson('/api/subscribe', {
      method: 'POST',
      requireUser: true,
      body: new URLSearchParams({
        action,
        sr_name: subreddit,
      }),
    });
    clearAccountCaches();
    res.json({ ok: true, synced: true });
  } catch (err) {
    const status = (err as { status?: number }).status || 500;
    res.status(status).json({ error: err instanceof Error ? err.message : 'Subscribe action failed' });
  }
});

app.post('/api/reddit/comment', requireSafeOrigin, async (req, res) => {
  const parentFullName = typeof req.body?.parentFullName === 'string' ? req.body.parentFullName.trim() : '';
  const text = typeof req.body?.text === 'string' ? req.body.text.trim() : '';
  if (!parentFullName || !text) {
    res.status(400).json({ error: 'Comment text and parent ID are required.' });
    return;
  }
  try {
    const { data } = await redditFetchJson<any>('/api/comment', {
      method: 'POST',
      requireUser: true,
      body: new URLSearchParams({
        api_type: 'json',
        thing_id: parentFullName,
        text,
      }),
    });
    const raw = data?.json?.data?.things?.[0]?.data;
    clearCommentsCaches();
    res.json({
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
    });
  } catch (err) {
    const status = (err as { status?: number }).status || 500;
    res.status(status).json({ error: err instanceof Error ? err.message : 'Failed to post comment' });
  }
});

app.post('/api/reddit/edit', requireSafeOrigin, async (req, res) => {
  const thingFullName = typeof req.body?.thingFullName === 'string' ? req.body.thingFullName.trim() : '';
  const text = typeof req.body?.text === 'string' ? req.body.text.trim() : '';
  if (!thingFullName || !text) {
    res.status(400).json({ error: 'Thing ID and text are required.' });
    return;
  }
  try {
    await redditFetchJson('/api/editusertext', {
      method: 'POST',
      requireUser: true,
      body: new URLSearchParams({
        api_type: 'json',
        thing_id: thingFullName,
        text,
      }),
    });
    clearCommentsCaches();
    res.json({ ok: true });
  } catch (err) {
    const status = (err as { status?: number }).status || 500;
    res.status(status).json({ error: err instanceof Error ? err.message : 'Failed to edit text' });
  }
});

app.post('/api/reddit/delete', requireSafeOrigin, async (req, res) => {
  const thingFullName = typeof req.body?.thingFullName === 'string' ? req.body.thingFullName.trim() : '';
  if (!thingFullName) {
    res.status(400).json({ error: 'Thing ID is required.' });
    return;
  }
  try {
    await redditFetchJson('/api/del', {
      method: 'POST',
      requireUser: true,
      body: new URLSearchParams({ id: thingFullName }),
    });
    clearCommentsCaches();
    res.json({ ok: true });
  } catch (err) {
    const status = (err as { status?: number }).status || 500;
    res.status(status).json({ error: err instanceof Error ? err.message : 'Failed to delete item' });
  }
});

// True 2-way Multireddit Sync (preserves sourcePath & visibility!)
app.post('/api/multi/sync-to-reddit', requireSafeOrigin, async (req, res) => {
  const displayName = typeof req.body?.displayName === 'string' ? req.body.displayName.trim() : '';
  const subreddits: string[] = Array.isArray(req.body?.subreddits)
    ? Array.from(new Set(req.body.subreddits.map((s: unknown) => normalizeSubKey(String(s || ''))).filter(Boolean)))
    : [];
  const visibility = ['private', 'public', 'hidden'].includes(req.body?.visibility)
    ? req.body.visibility
    : 'private';
  const description = typeof req.body?.description === 'string' ? req.body.description : '';
  const existingPath = typeof req.body?.sourcePath === 'string' ? req.body.sourcePath.trim() : '';

  if (!displayName || (!existingPath && subreddits.length === 0)) {
    res.status(400).json({ error: existingPath ? 'Display name is required.' : 'Display name and at least one subreddit are required.' });
    return;
  }

  try {
    const account = await getAccountSync(false);
    if (!account.connected || !account.username) {
      res.status(401).json({ error: 'Connect your Reddit account to sync multireddits.' });
      return;
    }

    const slug = displayName
      .toLowerCase()
      .replace(/[^a-z0-9_]+/g, '_')
      .replace(/^_+|_+$/g, '')
      .slice(0, 48) || 'custom_feed';
    const multiPath = existingPath
      ? `/${existingPath.replace(/^\/+/, '')}`
      : `/user/${account.username}/m/${slug}`;

    const model = {
      display_name: displayName,
      description_md: description,
      visibility,
      subreddits: subreddits.map((name) => ({ name })),
    };

    const { data } = await redditFetchJson<any>(`/api/multi${multiPath}`, {
      method: 'PUT',
      requireUser: true,
      body: new URLSearchParams({ model: JSON.stringify(model) }),
    });

    clearAccountCaches();
    const d = data?.data || {};
    res.json({
      ok: true,
      multireddit: {
        name: String(d.name || slug),
        displayName: String(d.display_name || displayName),
        path: String(d.path || multiPath),
        subreddits,
        visibility,
        description,
      },
    });
  } catch (err) {
    const status = (err as { status?: number }).status || 500;
    res.status(status).json({ error: err instanceof Error ? err.message : 'Multireddit sync failed' });
  }
});

app.post('/api/multi/delete', requireSafeOrigin, async (req, res) => {
  const sourcePath = typeof req.body?.sourcePath === 'string' ? req.body.sourcePath.trim() : '';
  if (!sourcePath) {
    res.status(400).json({ error: 'Missing multireddit path.' });
    return;
  }
  try {
    const cleanPath = `/${sourcePath.replace(/^\/+/, '')}`;
    await redditFetchJson(`/api/multi${cleanPath}`, {
      method: 'DELETE',
      requireUser: true,
    });
    clearAccountCaches();
    res.json({ ok: true });
  } catch (err) {
    const status = (err as { status?: number }).status || 500;
    res.status(status).json({ error: err instanceof Error ? err.message : 'Failed to delete multireddit' });
  }
});

// ============================================================
// 4. Inbox & Direct Messages
// ============================================================

app.get('/api/me/messages', async (req, res) => {
  const allowed: InboxBox[] = ['inbox', 'unread', 'comments', 'messages', 'mentions', 'sent'];
  const box = allowed.includes(req.query['box'] as InboxBox)
    ? (req.query['box'] as InboxBox)
    : 'inbox';
  const after = typeof req.query['after'] === 'string' ? req.query['after'] : undefined;
  try {
    const result = await fetchInboxMessages(box, after);
    res.json(result);
  } catch (err) {
    const status = (err as { status?: number }).status || 500;
    res.status(status).json({ error: err instanceof Error ? err.message : 'Failed to load messages' });
  }
});

app.post('/api/me/messages/read', requireSafeOrigin, async (req, res) => {
  if (!loadUserSession()) {
    res.json({ ok: true });
    return;
  }
  try {
    if (req.body?.all) {
      await redditFetchJson('/api/read_all_messages', {
        method: 'POST',
        requireUser: true,
        body: new URLSearchParams(),
      });
    } else if (typeof req.body?.id === 'string') {
      await redditFetchJson('/api/read_message', {
        method: 'POST',
        requireUser: true,
        body: new URLSearchParams({ id: req.body.id }),
      });
    }
    clearAccountCaches();
    res.json({ ok: true });
  } catch (err) {
    const status = (err as { status?: number }).status || 500;
    res.status(status).json({ error: err instanceof Error ? err.message : 'Failed to mark read' });
  }
});

app.post('/api/me/messages/compose', requireSafeOrigin, async (req, res) => {
  const to = typeof req.body?.to === 'string' ? req.body.to.trim() : '';
  const subject = typeof req.body?.subject === 'string' ? req.body.subject.trim() : '';
  const text = typeof req.body?.text === 'string' ? req.body.text.trim() : '';
  if (!to || !subject || !text) {
    res.status(400).json({ error: 'Recipient, subject, and message are required.' });
    return;
  }
  try {
    await redditFetchJson('/api/compose', {
      method: 'POST',
      requireUser: true,
      body: new URLSearchParams({
        api_type: 'json',
        to,
        subject,
        text,
      }),
    });
    res.json({ ok: true });
  } catch (err) {
    const status = (err as { status?: number }).status || 500;
    res.status(status).json({ error: err instanceof Error ? err.message : 'Failed to send message' });
  }
});

// ============================================================
// 5. Media Resolvers, SSRF-Safe Download Proxy & Lightweight Pref Sync
// ============================================================

app.post('/api/media/batch-resolve', requireSafeOrigin, async (req, res) => {
  try {
    const redgifs = Array.isArray(req.body?.redgifs)
      ? req.body.redgifs.filter((x: unknown): x is string => typeof x === 'string')
      : [];
    const streamable = Array.isArray(req.body?.streamable)
      ? req.body.streamable.filter((x: unknown): x is string => typeof x === 'string')
      : [];
    const redditAudio = Array.isArray(req.body?.redditAudio)
      ? req.body.redditAudio.filter((x: unknown): x is string => typeof x === 'string')
      : [];
    const result = await batchResolveMedia({ redgifs, streamable, redditAudio });
    res.setHeader('Cache-Control', 'private, max-age=120');
    res.json(result);
  } catch (err) {
    res.status(500).json({
      error: err instanceof Error ? err.message : 'Batch media resolution failed.',
    });
  }
});

app.get('/api/reddit-audio/:videoId', async (req, res) => {
  const resolved = await resolveRedditAudioUrl(String(req.params.videoId || ''));
  if (!resolved) {
    res.setHeader('Cache-Control', 'public, max-age=300');
    res.status(404).end();
    return;
  }
  res.setHeader('Cache-Control', 'public, max-age=1800');
  res.setHeader('Referrer-Policy', 'no-referrer');
  res.redirect(302, resolved);
});

app.get('/api/reddit-gallery-image/:mediaId', async (req, res) => {
  const resolved = await resolveRedditGalleryImageUrl(String(req.params.mediaId || ''));
  if (!resolved) {
    res.setHeader('Cache-Control', 'public, max-age=120');
    res.status(404).end();
    return;
  }
  res.setHeader('Cache-Control', 'public, max-age=86400');
  res.setHeader('Referrer-Policy', 'no-referrer');
  res.redirect(302, resolved);
});

app.get('/api/imgur-album/:albumId', async (req, res) => {
  const items = await resolveImgurAlbum(String(req.params.albumId || ''));
  if (!items || items.length === 0) {
    res.setHeader('Cache-Control', 'public, max-age=300');
    res.status(404).json({ items: [] });
    return;
  }
  res.setHeader('Cache-Control', 'public, max-age=1800');
  res.json({ items });
});

async function streamSafeMediaProxy(
  resolved: string,
  req: express.Request,
  res: express.Response,
): Promise<void> {
  if (!isSafeDownloadUrl(resolved)) {
    res.status(403).end();
    return;
  }
  const abortController = new AbortController();
  const headerTimer = setTimeout(() => abortController.abort(), 20_000);
  req.on('close', () => abortController.abort());

  try {
    const headers: Record<string, string> = {};
    if (req.headers.range) headers['Range'] = req.headers.range;
    const upstream = await fetch(resolved, {
      headers,
      signal: abortController.signal,
    });
    clearTimeout(headerTimer);

    if (!upstream.ok && upstream.status !== 206) {
      res.status(upstream.status).end();
      return;
    }

    res.status(upstream.status);
    const ct = upstream.headers.get('content-type');
    const cl = upstream.headers.get('content-length');
    const cr = upstream.headers.get('content-range');
    if (ct) res.setHeader('Content-Type', ct);
    if (cl) res.setHeader('Content-Length', cl);
    if (cr) res.setHeader('Content-Range', cr);
    res.setHeader('Accept-Ranges', 'bytes');
    res.setHeader('Cache-Control', 'public, max-age=600');
    res.setHeader('Referrer-Policy', 'no-referrer');

    if (!upstream.body) {
      res.end();
      return;
    }
    const nodeStream = Readable.fromWeb(upstream.body as unknown as NodeWebReadableStream);
    nodeStream.on('error', () => {
      if (!res.headersSent) res.status(502).end();
      else res.end();
    });
    nodeStream.pipe(res);
  } catch {
    clearTimeout(headerTimer);
    if (!res.headersSent) {
      res.status(504).json({ error: 'Upstream video stream timed out.' });
    } else {
      res.end();
    }
  }
}

app.get('/api/redgifs-video/:id', async (req, res) => {
  const quality = req.query['quality'] === 'sd' ? 'sd' : 'hd';
  const resolved = await resolveRedgifsVideoUrl(String(req.params.id || ''), quality);
  if (!resolved) {
    res.setHeader('Cache-Control', 'public, max-age=60');
    res.status(404).json({ error: 'RedGIFs video was deleted or is unavailable.' });
    return;
  }
  if (req.query['proxy'] === '1') {
    await streamSafeMediaProxy(resolved, req, res);
    return;
  }
  res.setHeader('Cache-Control', 'public, max-age=900');
  res.setHeader('Referrer-Policy', 'no-referrer');
  res.redirect(302, resolved);
});

app.get('/api/redgifs/gif/:id', async (req, res) => {
  const id = String(req.params.id || '').trim();
  const media = await resolveRedgifsMedia(id);
  if (!media) {
    res.status(404).json({ error: 'RedGIFs clip not found.' });
    return;
  }
  res.setHeader('Cache-Control', 'public, max-age=600');
  res.json(media);
});

app.get('/api/redgifs/search', async (req, res) => {
  const tagsRaw = String(req.query['tags'] || '').trim();
  const tags = tagsRaw
    ? tagsRaw
        .split(',')
        .map((t) => t.trim())
        .filter(Boolean)
        .slice(0, 4)
    : undefined;
  const niche = typeof req.query['niche'] === 'string' && req.query['niche'].trim() ? req.query['niche'].trim() : undefined;
  const searchText = typeof req.query['q'] === 'string' && req.query['q'].trim() ? req.query['q'].trim() : undefined;
  const orderRaw = String(req.query['order'] || 'best');
  const order = (['trending', 'top', 'new', 'best'].includes(orderRaw) ? orderRaw : 'best') as
    | 'trending'
    | 'top'
    | 'new'
    | 'best';
  const count = Number(req.query['count']) || 40;
  const page = Number(req.query['page']) || 1;
  const typeRaw = String(req.query['type'] || '');
  const type = typeRaw === 'g' || typeRaw === 'i' ? typeRaw : undefined;
  const result = await fetchRedgifsSearch({ tags, niche, searchText, order, count, page, type });
  res.setHeader('Cache-Control', 'public, max-age=120');
  res.json(result);
});

app.get('/api/rule34/status', (_req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  res.json({ id: 'rule34', ...defaultRule34Service.getStatus() });
});

app.get('/api/rule34/search', async (req, res) => {
  const tagsRaw = String(req.query['tags'] || '').trim();
  const tags = tagsRaw
    ? tagsRaw
        .split(',')
        .map((t) => t.trim())
        .filter(Boolean)
        .slice(0, 8)
    : [];
  const pid = Number(req.query['pid']) || 0;
  const limit = Number(req.query['limit']) || 40;
  const hideAiMade = req.query['hideAi'] !== '0';
  const result = await defaultRule34Service.searchPosts({ tags, pid, limit, hideAiMade });
  res.setHeader('Cache-Control', 'public, max-age=120');
  res.json(result);
});

app.get('/api/rule34/tags', async (req, res) => {
  const namesRaw = String(req.query['names'] || req.query['name'] || '').trim();
  const names = namesRaw
    ? namesRaw
        .split(',')
        .map((t) => t.trim())
        .filter(Boolean)
        .slice(0, 20)
    : [];
  const result = await defaultRule34Service.fetchTagCounts(names);
  res.setHeader('Cache-Control', 'public, max-age=600');
  res.json(result);
});

app.get('/api/streamable-video/:id', async (req, res) => {
  const quality = req.query['quality'] === 'sd' ? 'sd' : 'hd';
  const resolved = await resolveStreamableVideoUrl(String(req.params.id || ''), quality);
  if (!resolved) {
    res.setHeader('Cache-Control', 'public, max-age=60');
    res.status(404).json({ error: 'Streamable video was deleted or is unavailable.' });
    return;
  }
  if (!isSafeDownloadUrl(resolved)) {
    res.status(403).end();
    return;
  }
  if (req.query['proxy'] === '1') {
    await streamSafeMediaProxy(resolved, req, res);
    return;
  }
  res.setHeader('Cache-Control', 'public, max-age=900');
  res.setHeader('Referrer-Policy', 'no-referrer');
  res.redirect(302, resolved);
});

/** Turns one of the app's own media addresses into the real one. */
async function resolveOwnMediaUrl(url: string): Promise<string | null> {
  const m = url.match(/^\/api\/(redgifs-video|streamable-video|reddit-audio)\/([a-zA-Z0-9_-]+)/);
  if (!m) return url;
  if (m[1] === 'redgifs-video') return resolveRedgifsVideoUrl(m[2]);
  return m[1] === 'streamable-video' ? resolveStreamableVideoUrl(m[2]) : resolveRedditAudioUrl(m[2]);
}

/** Fetches media, checking every redirect against the list of allowed hosts. */
async function fetchSafeMedia(url: string): Promise<globalThis.Response> {
  let current = url;
  for (let hop = 0; hop < 5; hop += 1) {
    if (!isSafeDownloadUrl(current)) throw Object.assign(new Error('That host is not on the allowed media list.'), { status: 403 });
    const upstream = await fetch(current, { redirect: 'manual' });
    const next = upstream.status >= 300 && upstream.status < 400 ? upstream.headers.get('location') : null;
    if (!next) return upstream;
    current = new URL(next, current).toString();
  }
  throw new Error('Too many redirects.');
}

app.get('/api/download-media', async (req, res) => {
  const filename = String(req.query['filename'] || 'viewer-media').replace(/[^a-zA-Z0-9._-]/g, '_');
  try {
    const target = await resolveOwnMediaUrl(String(req.query['url'] || '').trim());
    if (!target) {
      res.status(404).json({ error: 'The original is no longer there.' });
      return;
    }
    const upstream = await fetchSafeMedia(target);
    if (!upstream.ok) {
      res.status(400).json({ error: 'Unable to fetch media for download.' });
      return;
    }
    res.setHeader('Content-Type', upstream.headers.get('content-type') || 'application/octet-stream');
    res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
    res.send(Buffer.from(await upstream.arrayBuffer()));
  } catch (err) {
    const status = (err as { status?: number }).status;
    res.status(status || 500).json({ error: status ? (err as Error).message : 'Download failed.' });
  }
});

app.get('/api/error-log', (_req, res) => {
  res.json({ entries: readServerErrors() });
});

app.post('/api/error-log', requireSafeOrigin, (req, res) => {
  setServerErrorLog(req.body?.on !== false);
  res.json({ ok: true });
});

app.delete('/api/error-log', requireSafeOrigin, (_req, res) => {
  clearServerErrors();
  res.json({ ok: true });
});

// ============================================================
// Copies of saved posts, kept in the selected storage folder
// ============================================================
const viewerDataDir = path.resolve(process.env['VIEWER_DATA_DIR'] || process.cwd());
const defaultKeptDir = resolveDefaultKeptDir(viewerDataDir, process.platform, process.env['VIEWER_KEPT_DIR']);
const keptManager = createKeptManager({
  configDir: viewerDataDir,
  defaultDir: defaultKeptDir,
  resolve: resolveOwnMediaUrl,
  fetchMedia: fetchSafeMedia,
});

app.get('/api/kept', (_req, res) => {
  res.json({
    items: keptManager.getStore().list(),
    dir: keptManager.getDir(),
    defaultDir: keptManager.getDefaultDir(),
    defaultWindowsDir: DEFAULT_WINDOWS_KEPT_DIR,
    isCustom: keptManager.isCustom(),
  });
});

app.post('/api/kept/location', requireSafeOrigin, (req, res) => {
  const dir = typeof req.body?.dir === 'string' ? req.body.dir : null;
  const moveExisting = Boolean(req.body?.moveExisting);
  try {
    const result = keptManager.setDir(dir, moveExisting);
    res.json({
      ok: true,
      ...result,
      defaultDir: keptManager.getDefaultDir(),
      defaultWindowsDir: DEFAULT_WINDOWS_KEPT_DIR,
    });
  } catch (err) {
    res.status(400).json({ error: err instanceof Error ? err.message : 'Could not set storage folder.' });
  }
});

app.post('/api/kept/browse', requireSafeOrigin, (req, res) => {
  if (process.platform !== 'win32') {
    res.status(501).json({
      error: 'Native folder picker is available on the Windows desktop app. You can type or paste any folder path above.',
    });
    return;
  }
  const initial = typeof req.body?.currentDir === 'string' ? req.body.currentDir.replace(/['"`$]/g, '') : '';
  const script = [
    'Add-Type -AssemblyName System.Windows.Forms;',
    '$d = New-Object System.Windows.Forms.FolderBrowserDialog;',
    '$d.Description = "Choose storage folder for saved posts";',
    initial ? `$d.SelectedPath = '${initial}';` : '',
    'if ($d.ShowDialog() -eq [System.Windows.Forms.DialogResult]::OK) { Write-Output $d.SelectedPath }',
  ].join(' ');
  execFile('powershell.exe', ['-NoProfile', '-STA', '-Command', script], { timeout: 60_000 }, (err, stdout) => {
    if (err) {
      res.status(500).json({ error: 'Could not open Windows folder picker.' });
      return;
    }
    const chosen = String(stdout || '').trim();
    res.json({ dir: chosen || null });
  });
});

app.post('/api/kept', requireSafeOrigin, async (req, res) => {
  const post = req.body?.post as RedditPost | undefined;
  const limit = Number(req.body?.limitBytes);
  if (!post || typeof post.fullName !== 'string' || !KEPT_ID.test(post.fullName) || !(limit > 0)) {
    res.status(400).json({ error: 'Invalid post.' });
    return;
  }
  try {
    res.json({ item: await keptManager.getStore().keep(post, limit) });
  } catch (err) {
    const code = err instanceof KeptError ? err.code : 'failed';
    res.status(code === 'full' ? 507 : code === 'failed' ? 502 : 410).json({ error: (err as Error).message, code });
  }
});

app.delete('/api/kept', requireSafeOrigin, (_req, res) => {
  keptManager.getStore().clear();
  res.json({ ok: true });
});

app.delete('/api/kept/:id', requireSafeOrigin, (req, res) => {
  keptManager.getStore().drop(String(req.params.id), req.query['now'] === '1');
  res.json({ ok: true });
});

app.get('/api/kept/:id/:name', (req, res) => {
  const file = keptManager.getStore().file(String(req.params.id), String(req.params.name));
  if (!file) {
    res.status(404).end();
    return;
  }
  res.setHeader('X-Content-Type-Options', 'nosniff');
  // Handles seeking (Range) by itself
  res.sendFile(file.path, { headers: { 'Content-Type': file.type }, maxAge: '1h', dotfiles: 'allow' }, (err) => {
    if (err && !res.headersSent) res.status(404).end();
  });
});

// Lightweight cross-device preference sync (weights, custom feeds, theme/layout settings, read IDs — NEVER post caches!)
app.get('/api/sync/prefs', (_req, res) => {
  res.json(loadServerPrefs());
});

app.post('/api/sync/prefs', requireSafeOrigin, (req, res) => {
  if (!req.body || typeof req.body !== 'object') {
    res.status(400).json({ error: 'Invalid preferences payload.' });
    return;
  }
  res.json({ ok: true, prefs: saveServerPrefs({ ...req.body, updatedAt: Number(req.body.updatedAt) || Date.now() }) });
});

app.get('/api/sync/stats', (_req, res) => {
  res.json(loadServerStats());
});

app.post('/api/sync/stats', requireSafeOrigin, (req, res) => {
  if (!req.body || typeof req.body !== 'object' || !req.body.ledger) {
    res.status(400).json({ error: 'Invalid stats payload.' });
    return;
  }
  const merged = saveServerStats(
    req.body.ledger as ActivityStatsLedger,
    Boolean(req.body.replace),
  );
  res.json({ ok: true, ledger: merged });
});

// ============================================================
// 5a-2. Direct Home Wi-Fi Sync (Laptop <-> Android Phone, PIN-protected)
// ============================================================

const LAN_PIN_FILE = path.join(viewerDataDir, 'lan-sync-pin.txt');
let cachedLanPin: string | null = null;
let lastLanPhoneSyncAt: number | null = null;
const lanPinFailures = new Map<string, { count: number; resetAt: number }>();

function getOrCreateLanPin(): string {
  if (cachedLanPin && /^\d{6}$/.test(cachedLanPin)) return cachedLanPin;
  try {
    if (fs.existsSync(LAN_PIN_FILE)) {
      const existing = fs.readFileSync(LAN_PIN_FILE, 'utf8').trim();
      if (/^\d{6}$/.test(existing)) {
        cachedLanPin = existing;
        return existing;
      }
    }
  } catch {
    // regenerate below
  }
  return rotateLanPin();
}

function rotateLanPin(): string {
  const next = String(crypto.randomInt(100000, 1000000));
  cachedLanPin = next;
  try {
    fs.mkdirSync(viewerDataDir, { recursive: true });
    fs.writeFileSync(LAN_PIN_FILE, `${next}\n`, { encoding: 'utf8', mode: 0o600 });
  } catch {
    // keep in memory if disk write fails
  }
  return next;
}

function verifyLanPin(supplied: string, expected: string): boolean {
  const clean = String(supplied || '').replace(/[\s-]+/g, '').trim();
  if (!/^\d{6}$/.test(clean) || !/^\d{6}$/.test(expected)) return false;
  return crypto.timingSafeEqual(Buffer.from(clean, 'utf8'), Buffer.from(expected, 'utf8'));
}

function listLanAddresses(port: number): string[] {
  const ifaces = os.networkInterfaces();
  const preferred: string[] = [];
  const other: string[] = [];
  for (const entries of Object.values(ifaces)) {
    if (!entries) continue;
    for (const info of entries) {
      if (info.internal || info.family !== 'IPv4') continue;
      const ip = info.address;
      if (!ip || ip.startsWith('169.254.')) continue;
      const hostPort = `${ip}:${port}`;
      if (ip.startsWith('192.168.') || ip.startsWith('10.') || /^172\.(?:1[6-9]|2\d|3[01])\./.test(ip)) {
        preferred.push(hostPort);
      } else {
        other.push(hostPort);
      }
    }
  }
  return Array.from(new Set([...preferred, ...other]));
}

function resolveCurrentPort(req: express.Request): number {
  const hostHeader = String(req.headers.host || '');
  const m = hostHeader.match(/:(\d+)$/);
  if (m?.[1]) {
    const parsed = Number(m[1]);
    if (Number.isInteger(parsed) && parsed > 0 && parsed <= 65535) return parsed;
  }
  return Number(process.env['PORT'] || 3000);
}

function setLanSyncCors(req: express.Request, res: express.Response): void {
  const origin = String(req.headers.origin || '');
  if (
    origin === 'https://localhost' ||
    origin === 'capacitor://localhost' ||
    /^https?:\/\/(?:localhost|127\.0\.0\.1)(?::\d+)?$/i.test(origin)
  ) {
    res.setHeader('Access-Control-Allow-Origin', origin);
    res.setHeader('Vary', 'Origin');
  }
  res.setHeader('Access-Control-Allow-Methods', 'POST, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, X-Viewer-Lan-Pin');
}

app.get('/api/lan-sync/info', (req, res) => {
  if (process.env['VIEWER_STANDALONE'] && !isLoopbackRemote(req)) {
    res.status(403).json({ error: 'Forbidden' });
    return;
  }
  const port = resolveCurrentPort(req);
  res.json({
    available: true,
    addresses: listLanAddresses(port),
    pin: getOrCreateLanPin(),
    port,
    lastPhoneSyncAt: lastLanPhoneSyncAt,
  });
});

app.post('/api/lan-sync/rotate-pin', requireSafeOrigin, (req, res) => {
  if (process.env['VIEWER_STANDALONE'] && !isLoopbackRemote(req)) {
    res.status(403).json({ error: 'Forbidden' });
    return;
  }
  res.json({ ok: true, pin: rotateLanPin() });
});

app.options('/api/lan-sync', (req, res) => {
  setLanSyncCors(req, res);
  res.status(204).end();
});

app.post('/api/lan-sync', (req, res) => {
  setLanSyncCors(req, res);
  const ipKey = String(req.socket?.remoteAddress || 'unknown');
  const now = Date.now();
  const bucket = lanPinFailures.get(ipKey);
  if (bucket && bucket.resetAt > now && bucket.count >= 10) {
    res.status(429).json({ error: 'Too many invalid PIN attempts. Wait a few minutes and try again.' });
    return;
  }

  const headerPin = typeof req.headers['x-viewer-lan-pin'] === 'string' ? req.headers['x-viewer-lan-pin'] : '';
  const bodyPin = typeof req.body?.pin === 'string' ? req.body.pin : '';
  const expectedPin = getOrCreateLanPin();
  if (!verifyLanPin(headerPin || bodyPin, expectedPin)) {
    const nextCount = bucket && bucket.resetAt > now ? bucket.count + 1 : 1;
    lanPinFailures.set(ipKey, { count: nextCount, resetAt: now + 5 * 60 * 1000 });
    res.status(401).json({ error: 'Incorrect 6-digit Sync PIN. Check the PIN shown on your laptop.' });
    return;
  }
  lanPinFailures.delete(ipKey);

  const incomingPrefs =
    req.body && typeof req.body === 'object' && req.body.prefs && typeof req.body.prefs === 'object'
      ? (req.body.prefs as Record<string, unknown>)
      : null;
  const incomingStats =
    req.body &&
    typeof req.body === 'object' &&
    req.body.stats &&
    typeof req.body.stats === 'object' &&
    'devices' in (req.body.stats as Record<string, unknown>)
      ? (req.body.stats as ActivityStatsLedger)
      : null;

  const mergedPrefs = incomingPrefs
    ? saveServerPrefs({ ...incomingPrefs, updatedAt: Number(incomingPrefs.updatedAt) || now })
    : loadServerPrefs();
  const mergedStats = incomingStats ? saveServerStats(incomingStats, false) : loadServerStats();

  lastLanPhoneSyncAt = now;
  res.json({
    ok: true,
    prefs: mergedPrefs,
    stats: mergedStats,
    syncedAt: now,
  });
});

// ============================================================
// 5b. Native Android APK Download & Build Metadata
// ============================================================

const APK_FILENAME = 'Viewer-Android.apk';
const APK_CANDIDATES = [
  path.resolve('release', APK_FILENAME),
  path.join(process.env['VIEWER_EXE_OUT_DIR'] || '/tmp/viewer-release', APK_FILENAME),
];
let cachedApkMeta: {
  filePath: string;
  mtimeMs: number;
  sizeBytes: number;
  sha256: string;
  builtAt: string;
} | null = null;

function findApkPath(): string | null {
  for (const candidate of APK_CANDIDATES) {
    try {
      if (fs.existsSync(candidate)) {
        const stat = fs.statSync(candidate);
        if (stat.isFile() && stat.size >= 1024) return candidate;
      }
    } catch {
      // ignore
    }
  }
  return null;
}

function readApkMetadata() {
  try {
    const filePath = findApkPath();
    if (!filePath) return null;
    const stat = fs.statSync(filePath);
    if (
      cachedApkMeta &&
      cachedApkMeta.filePath === filePath &&
      cachedApkMeta.mtimeMs === stat.mtimeMs &&
      cachedApkMeta.sizeBytes === stat.size
    ) {
      return cachedApkMeta;
    }
    const sha256 = crypto.createHash('sha256').update(fs.readFileSync(filePath)).digest('hex');
    cachedApkMeta = {
      filePath,
      mtimeMs: stat.mtimeMs,
      sizeBytes: stat.size,
      sha256,
      builtAt: stat.mtime.toISOString(),
    };
    return cachedApkMeta;
  } catch {
    return null;
  }
}

app.get('/api/apk/info', (_req, res) => {
  const meta = readApkMetadata();
  res.json({
    available: Boolean(meta),
    filename: APK_FILENAME,
    version: '1.5.0',
    appId: 'com.viewer.reddit',
    sizeBytes: meta?.sizeBytes ?? 0,
    builtAt: meta?.builtAt ?? null,
    sha256: meta?.sha256 ?? null,
    downloadUrl: `/downloads/${APK_FILENAME}`,
  });
});

app.get([`/downloads/${APK_FILENAME}`, '/api/apk/download'], (_req, res) => {
  const meta = readApkMetadata();
  if (!meta) {
    res.status(404).json({ error: 'Android APK has not been built yet.' });
    return;
  }
  res.setHeader('Content-Type', 'application/vnd.android.package-archive');
  res.setHeader('Content-Disposition', `attachment; filename="${APK_FILENAME}"`);
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Cache-Control', 'no-store');
  res.sendFile(meta.filePath);
});

// ============================================================
// 5c. Standalone Windows One-Click Launcher (.exe) Download
// ============================================================

const DESKTOP_EXE_FILENAME = 'Viewer-Windows.exe';
const DESKTOP_EXE_CANDIDATES = [
  path.join(process.env['VIEWER_EXE_OUT_DIR'] || '/tmp/viewer-release', DESKTOP_EXE_FILENAME),
  path.resolve('release', DESKTOP_EXE_FILENAME),
];
let cachedDesktopMeta: {
  filePath: string;
  mtimeMs: number;
  sizeBytes: number;
  sha256: string;
  builtAt: string;
} | null = null;
let desktopBuildInFlight: Promise<boolean> | null = null;

function findDesktopExePath(): string | null {
  for (const candidate of DESKTOP_EXE_CANDIDATES) {
    try {
      if (fs.existsSync(candidate)) {
        const stat = fs.statSync(candidate);
        if (stat.isFile() && stat.size >= 1024 * 1024) return candidate;
      }
    } catch {
      // ignore
    }
  }
  return null;
}

function readDesktopMetadata() {
  try {
    const filePath = findDesktopExePath();
    if (!filePath) return null;
    const stat = fs.statSync(filePath);
    if (
      cachedDesktopMeta &&
      cachedDesktopMeta.filePath === filePath &&
      cachedDesktopMeta.mtimeMs === stat.mtimeMs &&
      cachedDesktopMeta.sizeBytes === stat.size
    ) {
      return cachedDesktopMeta;
    }
    const sha256 = crypto
      .createHash('sha256')
      .update(fs.readFileSync(filePath))
      .digest('hex');
    cachedDesktopMeta = {
      filePath,
      mtimeMs: stat.mtimeMs,
      sizeBytes: stat.size,
      sha256,
      builtAt: stat.mtime.toISOString(),
    };
    return cachedDesktopMeta;
  } catch {
    return null;
  }
}

async function ensureDesktopExeBuilt(): Promise<boolean> {
  if (readDesktopMetadata()) return true;
  if (process.env['VIEWER_STANDALONE']) return false;
  const builderScript = path.resolve('scripts', 'build-windows-exe.mjs');
  if (!fs.existsSync(builderScript)) return false;
  if (!desktopBuildInFlight) {
    desktopBuildInFlight = (async () => {
      const { execFile } = await import('node:child_process');
      return new Promise<boolean>((resolve) => {
        execFile('node', [builderScript], { cwd: process.cwd(), timeout: 120_000 }, (err) => {
          resolve(!err && Boolean(readDesktopMetadata()));
        });
      });
    })().finally(() => {
      desktopBuildInFlight = null;
    });
  }
  return desktopBuildInFlight;
}

app.get('/api/desktop/info', (_req, res) => {
  const meta = readDesktopMetadata();
  const canBuildOnDemand =
    !process.env['VIEWER_STANDALONE'] &&
    fs.existsSync(path.resolve('scripts', 'build-windows-exe.mjs'));
  res.json({
    available: Boolean(meta) || canBuildOnDemand,
    filename: DESKTOP_EXE_FILENAME,
    version: '1.6.5',
    sizeBytes: meta?.sizeBytes ?? 0,
    builtAt: meta?.builtAt ?? null,
    sha256: meta?.sha256 ?? null,
    downloadUrl: `/downloads/${DESKTOP_EXE_FILENAME}`,
  });
});

app.post('/api/desktop/prepare', requireSafeOrigin, async (_req, res) => {
  let meta = readDesktopMetadata();
  if (!meta) {
    const ok = await ensureDesktopExeBuilt();
    if (ok) meta = readDesktopMetadata();
  }
  if (!meta) {
    res.status(404).json({ error: 'Windows launcher could not be prepared.' });
    return;
  }
  res.json({
    available: true,
    filename: DESKTOP_EXE_FILENAME,
    version: '1.6.5',
    sizeBytes: meta.sizeBytes,
    builtAt: meta.builtAt,
    sha256: meta.sha256,
    downloadUrl: `/downloads/${DESKTOP_EXE_FILENAME}`,
  });
});

// Serves <= 8 MB binary slices via zero-copy file reads so downloads never hit Cloud Run's 32 MB single-response limit
app.get('/api/desktop/chunk', async (req, res) => {
  let meta = readDesktopMetadata();
  if (!meta) {
    const ok = await ensureDesktopExeBuilt();
    if (ok) meta = readDesktopMetadata();
  }
  if (!meta) {
    res.status(404).json({ error: 'Windows launcher is not available.' });
    return;
  }

  const offset = Math.max(0, Math.floor(Number(req.query['offset'] ?? 0)));
  const requestedLen = Math.floor(Number(req.query['length'] ?? 4 * 1024 * 1024));
  const maxChunk = 8 * 1024 * 1024;
  if (!Number.isFinite(offset) || !Number.isFinite(requestedLen) || offset >= meta.sizeBytes) {
    res.status(416).json({ error: 'Requested chunk offset out of range.' });
    return;
  }
  const length = Math.min(maxChunk, Math.max(1, requestedLen), meta.sizeBytes - offset);

  try {
    const fd = fs.openSync(meta.filePath, 'r');
    try {
      const buf = Buffer.allocUnsafe(length);
      let totalRead = 0;
      while (totalRead < length) {
        const n = fs.readSync(fd, buf, totalRead, length - totalRead, offset + totalRead);
        if (n <= 0) break;
        totalRead += n;
      }
      const slice = totalRead === length ? buf : buf.subarray(0, totalRead);
      res.setHeader('Content-Type', 'application/octet-stream');
      res.setHeader('Content-Length', String(slice.length));
      res.setHeader('X-Content-Type-Options', 'nosniff');
      res.setHeader('Cache-Control', 'no-store');
      res.send(slice);
    } finally {
      fs.closeSync(fd);
    }
  } catch {
    res.status(500).json({ error: 'Failed to read Windows launcher chunk.' });
  }
});

app.get([`/downloads/${DESKTOP_EXE_FILENAME}`, '/api/desktop/download'], async (_req, res) => {
  let meta = readDesktopMetadata();
  if (!meta) {
    const ok = await ensureDesktopExeBuilt();
    if (ok) meta = readDesktopMetadata();
  }
  if (!meta) {
    res.status(404).json({ error: 'Windows launcher could not be built.' });
    return;
  }
  res.setHeader('Content-Type', 'application/octet-stream');
  res.setHeader('Content-Disposition', `attachment; filename="${DESKTOP_EXE_FILENAME}"`);
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Cache-Control', 'no-store');
  res.sendFile(meta.filePath);
});

// ============================================================
// 6. Vite Dev Middleware / Production Static Serving
// ============================================================

async function startServer() {
  const port = Number(process.env['PORT'] || 3000);
  if (process.env['NODE_ENV'] !== 'production' && !process.env['VIEWER_STANDALONE']) {
    const vitePkg = 'vite';
    const { createServer: createViteServer } = await import(vitePkg);
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.resolve('dist');
    app.use(express.static(distPath));
    app.get(/.*/, (_req, res) => {
      res.sendFile(path.join(distPath, 'index.html'));
    });
  }

  app.listen(port, '0.0.0.0', () => {
    console.log(`Viewer server running on http://0.0.0.0:${port}`);
    warmReddit();
  });
}

if (!process.env['VIEWER_STANDALONE']) {
  startServer();
}
