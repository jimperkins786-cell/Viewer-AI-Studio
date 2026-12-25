import type { KeepSavedMode, SortMode, TimeWindow } from './types';

export type DefaultSortScope = 'subreddit' | 'user' | 'home' | 'multi' | 'global';

export interface DefaultSortPref {
  sort: SortMode;
  timeWindow: TimeWindow;
}

export type DefaultSortsMap = Partial<Record<DefaultSortScope, DefaultSortPref>>;

export interface SortSettingsSlice {
  defaultSort: SortMode;
  defaultTimeWindow: TimeWindow;
  defaultSorts?: DefaultSortsMap;
}

export const DEFAULT_SORT_SCOPES: ReadonlyArray<{
  scope: DefaultSortScope;
  label: string;
  description: string;
}> = [
  { scope: 'subreddit', label: 'Subreddits', description: 'Opening any r/community' },
  { scope: 'user', label: 'User Profiles', description: 'Viewing a u/user’s posts' },
  { scope: 'home', label: 'Homepage', description: 'Your Reddit Home feed' },
  { scope: 'multi', label: 'Multireddits & Feeds', description: 'Custom feeds and multireddits' },
  { scope: 'global', label: 'Global (Popular / All)', description: 'r/popular and r/all' },
];

export function feedSortScope(feedId: string): DefaultSortScope {
  if (feedId === 'reddit-home') return 'home';
  if (feedId === 'global-popular' || feedId === 'global-all') return 'global';
  return 'multi';
}

/**
 * Resolves the effective default sort & time window for a given view scope.
 * If a per-subreddit remembered preference is provided, it takes precedence.
 */
export function resolveDefaultSort(
  scope: DefaultSortScope,
  settings: SortSettingsSlice,
  remembered?: DefaultSortPref,
): DefaultSortPref {
  if (remembered?.sort) {
    return {
      sort: remembered.sort,
      timeWindow: remembered.timeWindow || settings.defaultTimeWindow || 'day',
    };
  }
  const scoped = settings.defaultSorts?.[scope];
  if (scoped?.sort) {
    return {
      sort: scoped.sort,
      timeWindow: scoped.timeWindow || settings.defaultTimeWindow || 'all',
    };
  }
  // User profiles historically defaulted to 'new' when no override is configured
  if (scope === 'user') {
    return { sort: 'new', timeWindow: 'all' };
  }
  return {
    sort: settings.defaultSort || 'hot',
    timeWindow: settings.defaultTimeWindow || 'day',
  };
}

/**
 * Resolves the initial keepSaved mode: OFF by default on native Android,
 * 'new' by default on desktop/web, always respecting an explicit user choice.
 */
export function resolveDefaultKeepSaved(
  isNativeAndroid: boolean,
  explicitChoice?: KeepSavedMode,
): KeepSavedMode {
  if (explicitChoice === 'off' || explicitChoice === 'new' || explicitChoice === 'all') {
    return explicitChoice;
  }
  return isNativeAndroid ? 'off' : 'new';
}
