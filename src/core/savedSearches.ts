import type { SearchDifference, SearchPlace } from './searchOptions';
import type { TimeWindow } from './types';

export type SavedSearchScope = 'reddit' | 'subreddit' | 'feed' | 'user';
export type SavedSearchTab = 'posts' | 'comments' | 'communities' | 'users';
export type SavedSearchSort = 'relevance' | 'top' | 'new' | 'hot' | 'comments';

export interface SavedSearchEntry {
  id: string;
  query: string;
  scope: SavedSearchScope;
  targetSub?: string;
  targetUser?: string;
  tab?: SavedSearchTab;
  sort?: SavedSearchSort;
  timeWindow?: TimeWindow;
  exact?: boolean;
  strict?: SearchDifference[];
  places?: SearchPlace[];
  savedAt: number;
}

export type SavedSearchInput = Omit<SavedSearchEntry, 'id' | 'savedAt'>;

const MAX_SAVED_SEARCHES = 60;

function cleanSub(raw?: string): string {
  return (raw || '').trim().replace(/^\/?r\//i, '').toLowerCase();
}

function cleanUser(raw?: string): string {
  return (raw || '').trim().replace(/^\/?u\//i, '').toLowerCase();
}

export function normalizeSavedSearchInput(input: SavedSearchInput): SavedSearchInput | null {
  const query = (input.query || '').trim();
  if (!query) return null;
  const scope: SavedSearchScope =
    input.scope === 'subreddit' || input.scope === 'feed' || input.scope === 'user'
      ? input.scope
      : 'reddit';
  const targetSub = scope === 'subreddit' ? cleanSub(input.targetSub) : undefined;
  const targetUser = scope === 'user' ? cleanUser(input.targetUser) : undefined;
  const options = {
    ...(input.strict?.length ? { strict: [...input.strict] } : {}),
    ...(input.places?.length ? { places: [...input.places] } : {}),
  };
  if (scope === 'subreddit' && !targetSub) {
    return {
      query,
      scope: 'reddit',
      tab: input.tab || 'posts',
      sort: input.sort,
      timeWindow: input.timeWindow,
      exact: input.exact,
      ...options,
    };
  }
  if (scope === 'user' && !targetUser) {
    return {
      query,
      scope: 'reddit',
      tab: input.tab || 'posts',
      sort: input.sort,
      timeWindow: input.timeWindow,
      exact: input.exact,
      ...options,
    };
  }
  return {
    query,
    scope,
    ...(targetSub ? { targetSub } : {}),
    ...(targetUser ? { targetUser } : {}),
    ...(input.tab ? { tab: input.tab } : {}),
    ...(input.sort ? { sort: input.sort } : {}),
    ...(input.timeWindow ? { timeWindow: input.timeWindow } : {}),
    ...(input.exact !== undefined ? { exact: input.exact } : {}),
    ...options,
  };
}

export function savedSearchKey(entry: Pick<SavedSearchInput, 'query' | 'scope' | 'targetSub' | 'targetUser' | 'tab'>): string {
  const q = (entry.query || '').trim().toLowerCase();
  const scope = entry.scope || 'reddit';
  const target =
    scope === 'subreddit'
      ? cleanSub(entry.targetSub)
      : scope === 'user'
        ? cleanUser(entry.targetUser)
        : '';
  const tab = entry.tab || 'posts';
  return `${scope}|${target}|${tab}|${q}`;
}

export function isSearchSaved(
  list: ReadonlyArray<SavedSearchEntry> | undefined,
  candidate: SavedSearchInput,
): boolean {
  if (!list || list.length === 0) return false;
  const norm = normalizeSavedSearchInput(candidate);
  if (!norm) return false;
  const key = savedSearchKey(norm);
  return list.some((item) => savedSearchKey(item) === key);
}

export function toggleSavedSearchList(
  list: ReadonlyArray<SavedSearchEntry> | undefined,
  candidate: SavedSearchInput,
  now = Date.now(),
): { items: SavedSearchEntry[]; saved: boolean } {
  const current = Array.isArray(list) ? list : [];
  const norm = normalizeSavedSearchInput(candidate);
  if (!norm) return { items: [...current], saved: false };
  const key = savedSearchKey(norm);
  const exists = current.some((item) => savedSearchKey(item) === key);
  if (exists) {
    return {
      items: current.filter((item) => savedSearchKey(item) !== key),
      saved: false,
    };
  }
  const entry: SavedSearchEntry = {
    ...norm,
    id: `ss_${now.toString(36)}_${Math.random().toString(36).slice(2, 6)}`,
    savedAt: now,
  };
  return {
    items: [entry, ...current].slice(0, MAX_SAVED_SEARCHES),
    saved: true,
  };
}

export function removeSavedSearchById(
  list: ReadonlyArray<SavedSearchEntry> | undefined,
  id: string,
): SavedSearchEntry[] {
  return (list || []).filter((item) => item.id !== id);
}

export function formatSavedSearchScopeBadge(entry: SavedSearchEntry): string {
  if (entry.scope === 'subreddit' && entry.targetSub) return `r/${entry.targetSub}`;
  if (entry.scope === 'user' && entry.targetUser) return `u/${entry.targetUser}`;
  if (entry.scope === 'feed') return 'Feed';
  if (entry.tab === 'comments') return 'Comments';
  if (entry.tab === 'communities') return 'Subs';
  if (entry.tab === 'users') return 'Users';
  return 'Reddit';
}
