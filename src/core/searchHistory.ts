import { normalizeSubKey } from './ranking';

export interface SearchHistoryEntry {
  id: string;
  query: string;
  kind: 'posts' | 'sub';
  scopeSub?: string;
  timestamp: number;
}

export const SEARCH_HISTORY_STORAGE_KEY = 'viewer_search_history_v3';
// Save up to 10,000 entries (~1MB JSON), dynamically backing off only if browser storage quota is physically hit.
export const MAX_SEARCH_HISTORY = 10_000;

export function buildSearchHistoryId(kind: 'posts' | 'sub', query: string, scopeSub?: string): string {
  const qNorm = query.trim().toLowerCase();
  const subNorm = scopeSub ? normalizeSubKey(scopeSub) : '';
  if (kind === 'sub') {
    const cleanSub = normalizeSubKey(qNorm);
    return `sub:${cleanSub}`;
  }
  return subNorm ? `posts:sub:${subNorm}:${qNorm}` : `posts:all:${qNorm}`;
}

export function normalizeHistoryInput(
  raw: unknown,
  fallbackTimestamp = Date.now(),
): SearchHistoryEntry | null {
  if (!raw) return null;

  if (typeof raw === 'string') {
    const clean = raw.trim();
    if (!clean) return null;
    if (/^\/?r\/[a-z0-9_]+$/i.test(clean)) {
      const sub = normalizeSubKey(clean);
      if (!sub) return null;
      return {
        id: buildSearchHistoryId('sub', `r/${sub}`, sub),
        query: `r/${sub}`,
        kind: 'sub',
        scopeSub: sub,
        timestamp: fallbackTimestamp,
      };
    }
    return {
      id: buildSearchHistoryId('posts', clean),
      query: clean,
      kind: 'posts',
      timestamp: fallbackTimestamp,
    };
  }

  if (typeof raw === 'object') {
    const obj = raw as Record<string, unknown>;
    const query = typeof obj.query === 'string' ? obj.query.trim() : '';
    if (!query) return null;
    const kind: 'posts' | 'sub' = obj.kind === 'sub' ? 'sub' : 'posts';
    const scopeSub =
      typeof obj.scopeSub === 'string' && obj.scopeSub.trim()
        ? normalizeSubKey(obj.scopeSub)
        : kind === 'sub'
          ? normalizeSubKey(query)
          : undefined;
    const timestamp =
      typeof obj.timestamp === 'number' && Number.isFinite(obj.timestamp)
        ? obj.timestamp
        : fallbackTimestamp;

    return {
      id: buildSearchHistoryId(kind, query, scopeSub),
      query: kind === 'sub' && scopeSub ? `r/${scopeSub}` : query,
      kind,
      ...(scopeSub ? { scopeSub } : {}),
      timestamp,
    };
  }

  return null;
}

export function normalizeHistoryList(rawList: unknown): SearchHistoryEntry[] {
  if (!Array.isArray(rawList)) return [];
  const now = Date.now();
  const seen = new Map<string, SearchHistoryEntry>();
  rawList.forEach((item, idx) => {
    // Preserve relative recency order when normalizing legacy string[] lists
    const entry = normalizeHistoryInput(item, now - idx);
    if (!entry) return;
    const prev = seen.get(entry.id);
    if (!prev || entry.timestamp > prev.timestamp) {
      seen.set(entry.id, entry);
    }
  });
  return Array.from(seen.values())
    .sort((a, b) => b.timestamp - a.timestamp)
    .slice(0, MAX_SEARCH_HISTORY);
}

export function addEntryToHistory(
  existing: SearchHistoryEntry[],
  input: { query: string; kind: 'posts' | 'sub'; scopeSub?: string; timestamp?: number },
): SearchHistoryEntry[] {
  const entry = normalizeHistoryInput(
    {
      query: input.query,
      kind: input.kind,
      scopeSub: input.scopeSub,
      timestamp: input.timestamp ?? Date.now(),
    },
    input.timestamp ?? Date.now(),
  );
  if (!entry) return existing;
  const filtered = existing.filter((e) => e.id !== entry.id);
  return [entry, ...filtered].slice(0, MAX_SEARCH_HISTORY);
}

/**
 * Union-merges two search history arrays (e.g. local device + server synced) so entries from
 * neither device are lost, keeping the newest timestamp for duplicate entries.
 */
export function mergeSearchHistories(
  local: SearchHistoryEntry[],
  remote: unknown,
): SearchHistoryEntry[] {
  const normalizedRemote = normalizeHistoryList(remote);
  const byId = new Map<string, SearchHistoryEntry>();
  for (const item of [...local, ...normalizedRemote]) {
    const prev = byId.get(item.id);
    if (!prev || item.timestamp > prev.timestamp) {
      byId.set(item.id, item);
    }
  }
  return Array.from(byId.values())
    .sort((a, b) => b.timestamp - a.timestamp)
    .slice(0, MAX_SEARCH_HISTORY);
}

/**
 * Parses inline subreddit prefixes like "r/comics spiderman" or "subreddit:pics sunset"
 * so users can search inside any subreddit directly from the query input.
 */
export function parseScopedSearchInput(raw: string): { query: string; scopeSub?: string } {
  const trimmed = raw.trim();
  const match = trimmed.match(/^(?:\/?r\/|subreddit:)([a-zA-Z0-9_]{2,24})\s+(.+)$/i);
  if (match) {
    const scopeSub = normalizeSubKey(match[1]);
    const rest = match[2].trim();
    if (scopeSub && rest) {
      return { query: rest, scopeSub };
    }
  }
  return { query: trimmed };
}

export function loadLocalSearchHistory(legacyFallback?: unknown): SearchHistoryEntry[] {
  if (typeof window === 'undefined') return normalizeHistoryList(legacyFallback);
  try {
    const raw = window.localStorage.getItem(SEARCH_HISTORY_STORAGE_KEY);
    const stored = raw ? normalizeHistoryList(JSON.parse(raw)) : [];
    const legacy = normalizeHistoryList(legacyFallback);
    return mergeSearchHistories(stored, legacy);
  } catch {
    return normalizeHistoryList(legacyFallback);
  }
}

/**
 * Saves as much search history as localStorage allows. If QuotaExceededError is hit on a full browser,
 * trims the oldest 10% iteratively until the write succeeds rather than failing silently.
 */
export function saveLocalSearchHistory(entries: SearchHistoryEntry[]): void {
  if (typeof window === 'undefined') return;
  let candidate = entries.slice(0, MAX_SEARCH_HISTORY);
  while (candidate.length >= 0) {
    try {
      window.localStorage.setItem(SEARCH_HISTORY_STORAGE_KEY, JSON.stringify(candidate));
      return;
    } catch {
      if (candidate.length <= 50) return;
      candidate = candidate.slice(0, Math.floor(candidate.length * 0.9));
    }
  }
}
