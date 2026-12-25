import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  hasActiveDirectoryFilter,
  matchesCommunityFilter,
  matchesUserFilter,
  shouldRevealSearchNsfw,
} from './universalFilters';
import {
  feedSortScope,
  resolveDefaultKeepSaved,
  resolveDefaultSort,
} from './defaultSorts';
import {
  formatSavedSearchScopeBadge,
  isSearchSaved,
  removeSavedSearchById,
  toggleSavedSearchList,
  type SavedSearchEntry,
} from './savedSearches';
import type { SubredditAbout, UserSearchResult } from './types';

describe('universalFilters', () => {
  const sfwSub: SubredditAbout = {
    name: 'photography',
    displayNamePrefixed: 'r/photography',
    title: 'Photography',
    publicDescription: 'Cameras, lenses, and portraits',
    subscribers: 500_000,
    activeUsers: 1200,
    over18: false,
    userIsSubscriber: false,
  };
  const nsfwSub: SubredditAbout = {
    name: 'adultart',
    displayNamePrefixed: 'r/adultart',
    title: 'Adult Art 18+',
    publicDescription: 'NSFW figure illustration',
    subscribers: 90_000,
    activeUsers: 400,
    over18: true,
    userIsSubscriber: false,
  };

  it('filters communities by nsfwFilter=only, sfw, and word include/exclude', () => {
    assert.equal(
      matchesCommunityFilter(sfwSub, { includeWords: '', excludeWords: '', nsfwFilter: 'only' }, false),
      false,
    );
    assert.equal(
      matchesCommunityFilter(nsfwSub, { includeWords: '', excludeWords: '', nsfwFilter: 'only' }, true),
      true,
    );
    assert.equal(
      matchesCommunityFilter(nsfwSub, { includeWords: '', excludeWords: '', nsfwFilter: 'sfw' }, false),
      false,
    );
    assert.equal(
      matchesCommunityFilter(sfwSub, { includeWords: 'lenses', excludeWords: '', nsfwFilter: 'all' }, false),
      true,
    );
    assert.equal(
      matchesCommunityFilter(sfwSub, { includeWords: 'lenses', excludeWords: 'portraits', nsfwFilter: 'all' }, false),
      false,
    );
    assert.equal(
      matchesCommunityFilter(nsfwSub, { includeWords: '', excludeWords: '', nsfwFilter: 'all' }, true),
      false,
    );
  });

  it('filters users by nsfwFilter and word include/exclude', () => {
    const sfwUser: UserSearchResult = {
      name: 'pixelartist',
      totalKarma: 4200,
      createdUtc: 1700000000,
      description: 'Daily sprites',
      over18: false,
    };
    const nsfwUser: UserSearchResult = {
      name: 'cosplay18',
      totalKarma: 8100,
      createdUtc: 1700000000,
      description: 'NSFW cosplay adults only',
      over18: true,
    };
    assert.equal(
      matchesUserFilter(sfwUser, { includeWords: '', excludeWords: '', nsfwFilter: 'only' }, false),
      false,
    );
    assert.equal(
      matchesUserFilter(nsfwUser, { includeWords: 'cosplay', excludeWords: '', nsfwFilter: 'only' }, true),
      true,
    );
    assert.equal(
      matchesUserFilter(sfwUser, { includeWords: 'sprites', excludeWords: 'cosplay', nsfwFilter: 'sfw' }, true),
      true,
    );
  });

  it('reveals NSFW in search when nsfwFilter is only even if global nsfwMode is hide', () => {
    assert.equal(shouldRevealSearchNsfw('hide', false, { nsfwFilter: 'only' }), true);
    assert.equal(shouldRevealSearchNsfw('hide', false, { nsfwFilter: 'all' }), false);
    assert.equal(shouldRevealSearchNsfw('hide', true, { nsfwFilter: 'all' }), true);
    assert.equal(hasActiveDirectoryFilter({ includeWords: '', excludeWords: '', nsfwFilter: 'only' }), true);
    assert.equal(hasActiveDirectoryFilter({ includeWords: '', excludeWords: '', nsfwFilter: 'all' }), false);
  });
});

describe('defaultSorts & Android keepSaved default', () => {
  it('resolves per-scope defaults and honors remembered per-sub preference', () => {
    const settings = {
      defaultSort: 'hot' as const,
      defaultTimeWindow: 'day' as const,
      defaultSorts: {
        subreddit: { sort: 'top' as const, timeWindow: 'all' as const },
        user: { sort: 'top' as const, timeWindow: 'year' as const },
        home: { sort: 'best' as const, timeWindow: 'day' as const },
      },
    };
    assert.deepEqual(resolveDefaultSort('subreddit', settings), { sort: 'top', timeWindow: 'all' });
    assert.deepEqual(resolveDefaultSort('user', settings), { sort: 'top', timeWindow: 'year' });
    assert.deepEqual(resolveDefaultSort('home', settings), { sort: 'best', timeWindow: 'day' });
    assert.deepEqual(resolveDefaultSort('multi', settings), { sort: 'hot', timeWindow: 'day' });
    assert.deepEqual(
      resolveDefaultSort('subreddit', settings, { sort: 'new', timeWindow: 'week' }),
      { sort: 'new', timeWindow: 'week' },
    );
  });

  it('maps feed IDs to sort scopes', () => {
    assert.equal(feedSortScope('reddit-home'), 'home');
    assert.equal(feedSortScope('global-popular'), 'global');
    assert.equal(feedSortScope('global-all'), 'global');
    assert.equal(feedSortScope('multi_custom_1'), 'multi');
  });

  it('defaults keepSaved to off on native Android and new on desktop unless chosen', () => {
    assert.equal(resolveDefaultKeepSaved(true, undefined), 'off');
    assert.equal(resolveDefaultKeepSaved(false, undefined), 'new');
    assert.equal(resolveDefaultKeepSaved(true, 'all'), 'all');
    assert.equal(resolveDefaultKeepSaved(false, 'off'), 'off');
  });
});

describe('savedSearches', () => {
  it('toggles, deduplicates case-insensitively, and removes saved searches', () => {
    let list: SavedSearchEntry[] = [];
    const r1 = toggleSavedSearchList(list, { query: 'Cyberpunk', scope: 'reddit', tab: 'posts' }, 1000);
    assert.equal(r1.saved, true);
    assert.equal(r1.items.length, 1);
    list = r1.items;

    assert.equal(isSearchSaved(list, { query: 'cyberpunk', scope: 'reddit', tab: 'posts' }), true);
    assert.equal(isSearchSaved(list, { query: 'cyberpunk', scope: 'subreddit', targetSub: 'art' }), false);

    const r2 = toggleSavedSearchList(
      list,
      { query: 'neon', scope: 'subreddit', targetSub: 'r/Art', tab: 'posts' },
      2000,
    );
    assert.equal(r2.saved, true);
    assert.equal(r2.items.length, 2);
    assert.equal(formatSavedSearchScopeBadge(r2.items[0]), 'r/art');

    // Toggling existing removes it
    const r3 = toggleSavedSearchList(r2.items, { query: 'cyberpunk', scope: 'reddit', tab: 'posts' }, 3000);
    assert.equal(r3.saved, false);
    assert.equal(r3.items.length, 1);

    const r4 = removeSavedSearchById(r3.items, r3.items[0].id);
    assert.equal(r4.length, 0);
  });
});
