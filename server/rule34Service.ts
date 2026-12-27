import fs from 'node:fs';
import path from 'node:path';
import {
  buildRule34TagQuery,
  parseRule34PostsBody,
  parseRule34TagsBody,
  type Rule34SearchResult,
  type Rule34TagEntry,
} from '../src/core/rule34Posts';
import { isLeakedText, isUnderageText } from '../src/core/contentSafety';

export const RULE34_KEY_FILENAME = 'rule34-key.json';
const RULE34_KEY_ALT_FILENAME = '.viewer-rule34-key.json';
const RULE34_API_BASE = 'https://api.rule34.xxx/index.php';
const MIN_REQUEST_INTERVAL_MS = 1100; // <= 1 request/second
const MAX_LIMIT_PER_REQUEST = 60; // responsible page size; no bulk copying
const POSTS_CACHE_TTL_MS = 5 * 60_000;
const TAGS_CACHE_TTL_MS = 30 * 60_000;
const MAX_CACHE_ENTRIES = 160;
const REQUEST_TIMEOUT_MS = 9_000;

interface Rule34Credentials {
  userId: string;
  apiKey: string;
}

interface CacheEntry<T> {
  value: T;
  expiresAt: number;
}

export interface Rule34ServiceDeps {
  dataDir?: string;
  env?: NodeJS.ProcessEnv;
  fetchImpl?: typeof fetch;
  now?: () => number;
  sleep?: (ms: number) => Promise<void>;
}

/** Strips any api_key / user_id values from text so credentials can never leak into logs or responses. */
export function scrubRule34Secrets(text: string, creds?: Rule34Credentials | null): string {
  let out = String(text || '');
  out = out.replace(/([?&](?:api_key|user_id)=)[^&\s]+/gi, '$1[redacted]');
  if (creds?.apiKey && creds.apiKey.length >= 4) {
    out = out.split(creds.apiKey).join('[redacted]');
  }
  if (creds?.userId && creds.userId.length >= 3) {
    out = out.split(creds.userId).join('[redacted]');
  }
  return out;
}

export function createRule34Service(deps: Rule34ServiceDeps = {}) {
  const getDataDir = () => path.resolve(deps.dataDir || process.env['VIEWER_DATA_DIR'] || process.cwd());
  const getEnv = () => deps.env || process.env;
  const doFetch = deps.fetchImpl || fetch;
  const now = deps.now || (() => Date.now());
  const sleep = deps.sleep || ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)));

  const postsCache = new Map<string, CacheEntry<Rule34SearchResult>>();
  const tagsCache = new Map<string, CacheEntry<Rule34TagEntry[]>>();

  let lastRequestAt = 0;
  let queue: Promise<void> = Promise.resolve();
  let consecutiveErrors = 0;
  let backoffUntil = 0;

  function cacheGet<T>(map: Map<string, CacheEntry<T>>, key: string): T | null {
    const entry = map.get(key);
    if (!entry) return null;
    if (entry.expiresAt <= now()) {
      map.delete(key);
      return null;
    }
    return entry.value;
  }

  function cacheSet<T>(map: Map<string, CacheEntry<T>>, key: string, value: T, ttlMs: number): void {
    if (map.size >= MAX_CACHE_ENTRIES) {
      const oldest = map.keys().next().value;
      if (oldest !== undefined) map.delete(oldest);
    }
    map.set(key, { value, expiresAt: now() + ttlMs });
  }

  function keyFilePath(): string {
    return path.join(getDataDir(), RULE34_KEY_FILENAME);
  }

  function readCredentials(): Rule34Credentials | null {
    const env = getEnv();
    const envUser = String(env['RULE34_USER_ID'] || '').trim();
    const envKey = String(env['RULE34_API_KEY'] || '').trim();
    if (envUser && envKey) {
      return { userId: envUser, apiKey: envKey };
    }

    const candidates = [keyFilePath(), path.join(getDataDir(), RULE34_KEY_ALT_FILENAME)];
    for (const fp of candidates) {
      try {
        if (!fs.existsSync(fp)) continue;
        const raw = fs.readFileSync(fp, 'utf8');
        const parsed = JSON.parse(raw) as { user_id?: unknown; userId?: unknown; api_key?: unknown; apiKey?: unknown };
        const userId = String(parsed.user_id ?? parsed.userId ?? '').trim();
        const apiKey = String(parsed.api_key ?? parsed.apiKey ?? '').trim();
        if (userId && apiKey) {
          return { userId, apiKey };
        }
      } catch {
        // Invalid or unreadable key file -> treat as unconfigured
      }
    }
    return null;
  }

  function getStatus(): { configured: boolean; keyFilePath: string; backoffSec: number } {
    const creds = readCredentials();
    const remainingMs = Math.max(0, backoffUntil - now());
    return {
      configured: Boolean(creds),
      keyFilePath: keyFilePath(),
      backoffSec: Math.ceil(remainingMs / 1000),
    };
  }

  function recordError(retryAfterSec?: number): void {
    consecutiveErrors = Math.min(6, consecutiveErrors + 1);
    const delayMs = retryAfterSec
      ? Math.min(10 * 60_000, Math.max(2000, retryAfterSec * 1000))
      : Math.min(5 * 60_000, 2000 * Math.pow(2, consecutiveErrors - 1));
    backoffUntil = now() + delayMs;
  }

  function recordSuccess(): void {
    consecutiveErrors = 0;
    backoffUntil = 0;
  }

  /** Serializes outgoing requests with >= 1.1s spacing and respects error backoff. */
  async function scheduleFetch(url: string, creds: Rule34Credentials): Promise<{ ok: boolean; status: number; body: string; error?: string }> {
    let release!: () => void;
    const prev = queue;
    queue = new Promise<void>((r) => {
      release = r;
    });
    await prev;

    try {
      const tNow = now();
      if (backoffUntil > tNow) {
        const waitSec = Math.ceil((backoffUntil - tNow) / 1000);
        return { ok: false, status: 429, body: '', error: `Rule34 is backing off for ${waitSec}s after a recent error.` };
      }

      const elapsed = tNow - lastRequestAt;
      if (lastRequestAt > 0 && elapsed < MIN_REQUEST_INTERVAL_MS) {
        await sleep(MIN_REQUEST_INTERVAL_MS - elapsed);
      }
      lastRequestAt = now();

      const res = await doFetch(url, {
        headers: {
          Accept: 'application/json, text/plain;q=0.9',
          'User-Agent': 'ViewerPersonalDesktop/1.6',
        },
        signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
      });

      if (res.status === 429 || res.status >= 500) {
        const retryAfter = Number(res.headers.get('retry-after')) || undefined;
        recordError(retryAfter);
        return {
          ok: false,
          status: res.status,
          body: '',
          error: res.status === 429 ? 'Rule34 asked to slow down (429).' : `Rule34 returned HTTP ${res.status}.`,
        };
      }
      if (!res.ok) {
        recordError();
        return {
          ok: false,
          status: res.status,
          body: '',
          error: `Rule34 returned HTTP ${res.status}.`,
        };
      }

      const body = await res.text();
      return { ok: true, status: res.status, body };
    } catch (err) {
      recordError();
      const rawMsg = err instanceof Error ? err.message : String(err);
      return {
        ok: false,
        status: 0,
        body: '',
        error: scrubRule34Secrets(rawMsg, creds),
      };
    } finally {
      release();
    }
  }

  async function searchPosts(params: {
    tags: string[];
    pid?: number;
    limit?: number;
    hideAiMade?: boolean;
  }): Promise<Rule34SearchResult> {
    const pid = Math.max(0, Math.min(20, Math.floor(params.pid || 0)));
    const limit = Math.max(1, Math.min(MAX_LIMIT_PER_REQUEST, Math.floor(params.limit || 40)));
    const hideAiMade = params.hideAiMade !== false;

    const creds = readCredentials();
    if (!creds) {
      return {
        items: [],
        pid,
        filteredCount: 0,
        error: `Rule34 API key not configured. Place user_id and api_key in ${RULE34_KEY_FILENAME}.`,
      };
    }

    const tagQuery = buildRule34TagQuery(params.tags, hideAiMade);
    if (!tagQuery) {
      return { items: [], pid, filteredCount: 0 };
    }

    const cacheKey = `posts:${tagQuery}|p=${pid}|l=${limit}|ai=${hideAiMade ? 1 : 0}`;
    const cached = cacheGet(postsCache, cacheKey);
    if (cached) return cached;

    const qs = new URLSearchParams({
      page: 'dapi',
      s: 'post',
      q: 'index',
      json: '1',
      fields: 'tag_info',
      limit: String(limit),
      pid: String(pid),
      tags: tagQuery,
      user_id: creds.userId,
      api_key: creds.apiKey,
    });

    const resp = await scheduleFetch(`${RULE34_API_BASE}?${qs.toString()}`, creds);
    if (!resp.ok) {
      return {
        items: [],
        pid,
        filteredCount: 0,
        error: scrubRule34Secrets(resp.error || 'Rule34 request failed.', creds),
      };
    }

    const parsed = parseRule34PostsBody(resp.body, pid, {
      nowSec: Math.floor(now() / 1000),
      hideAiMade,
    });
    if (parsed.error) {
      recordError();
      return {
        ...parsed,
        error: scrubRule34Secrets(parsed.error, creds),
      };
    }

    recordSuccess();
    cacheSet(postsCache, cacheKey, parsed, POSTS_CACHE_TTL_MS);
    return parsed;
  }

  async function fetchTagCounts(names: string[]): Promise<{ tags: Rule34TagEntry[]; error?: string }> {
    const creds = readCredentials();
    if (!creds) {
      return {
        tags: [],
        error: `Rule34 API key not configured. Place user_id and api_key in ${RULE34_KEY_FILENAME}.`,
      };
    }

    const cleanNames = Array.from(
      new Set(
        names
          .map((n) => n.trim().toLowerCase().replace(/\s+/g, '_').replace(/[^a-z0-9_()\-]/g, ''))
          .filter((n) => n.length >= 2 && !isUnderageText(n) && !isLeakedText(n)),
      ),
    ).slice(0, 10);

    if (cleanNames.length === 0) return { tags: [] };

    const results: Rule34TagEntry[] = [];
    const missing: string[] = [];
    for (const name of cleanNames) {
      const hit = cacheGet(tagsCache, `tag:${name}`);
      if (hit) results.push(...hit);
      else missing.push(name);
    }

    let lastError: string | undefined;
    // Rule34's s=tag&q=index endpoint filters by `name` (single tag), not `names`.
    for (const name of missing.slice(0, 5)) {
      const qs = new URLSearchParams({
        page: 'dapi',
        s: 'tag',
        q: 'index',
        json: '1',
        limit: '10',
        name,
        user_id: creds.userId,
        api_key: creds.apiKey,
      });

      const resp = await scheduleFetch(`${RULE34_API_BASE}?${qs.toString()}`, creds);
      if (!resp.ok) {
        lastError = scrubRule34Secrets(resp.error || 'Tag lookup failed.', creds);
        break;
      }

      const parsed = parseRule34TagsBody(resp.body);
      if (parsed.error) {
        recordError();
        lastError = scrubRule34Secrets(parsed.error, creds);
        break;
      }

      recordSuccess();
      const matched = parsed.tags.filter((t) => t.name === name);
      const toCache = matched.length > 0 ? matched : parsed.tags.slice(0, 1);
      cacheSet(tagsCache, `tag:${name}`, toCache, TAGS_CACHE_TTL_MS);
      results.push(...toCache);
    }

    return results.length > 0 || !lastError ? { tags: results } : { tags: [], error: lastError };
  }

  return {
    getStatus,
    searchPosts,
    fetchTagCounts,
  };
}

export const defaultRule34Service = createRule34Service();
