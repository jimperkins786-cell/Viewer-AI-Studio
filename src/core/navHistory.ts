import type { AppSection, RedditPost } from './types';

export type NavSearchScope = 'reddit' | 'subreddit' | 'feed';
export type NavSearchResultTab = 'posts' | 'comments' | 'communities' | 'users';

export type NavEntry =
  | {
      kind: 'feed';
      feedId: string;
      subreddit: string | null;
      scrollTop?: number;
      position?: {
        scrollTop: number;
        visibleCount: number;
        lockedOrderIds: string[];
        anchor: { postId: string; topOffset: number } | null;
      };
      label: string;
      restoreCommentsPost?: RedditPost | null;
    }
  | {
      kind: 'search';
      query: string;
      scope: NavSearchScope;
      targetSub?: string;
      tab: NavSearchResultTab;
      scrollTop?: number;
      label: string;
      restoreCommentsPost?: RedditPost | null;
    }
  | {
      kind: 'user';
      username: string;
      scrollTop?: number;
      label: string;
      restoreCommentsPost?: RedditPost | null;
    }
  | {
      kind: 'section';
      section: Exclude<AppSection, 'feed' | 'search' | 'user'>;
      /** The suggestions that were on screen. */
      suggest?: { seed: RedditPost | null };
      scrollTop?: number;
      label: string;
      restoreCommentsPost?: RedditPost | null;
    };

export const MAX_NAV_STACK_DEPTH = 50;

export function areNavEntriesEqual(a: NavEntry, b: NavEntry): boolean {
  if (a.kind !== b.kind) return false;
  if (Boolean(a.restoreCommentsPost?.id) !== Boolean(b.restoreCommentsPost?.id)) return false;
  if (a.restoreCommentsPost?.id && a.restoreCommentsPost.id !== b.restoreCommentsPost?.id) {
    return false;
  }
  switch (a.kind) {
    case 'feed':
      return (
        b.kind === 'feed' &&
        a.feedId === b.feedId &&
        (a.subreddit || '').toLowerCase() === (b.subreddit || '').toLowerCase()
      );
    case 'search':
      return (
        b.kind === 'search' &&
        a.query.toLowerCase() === b.query.toLowerCase() &&
        a.scope === b.scope &&
        (a.targetSub || '').toLowerCase() === (b.targetSub || '').toLowerCase()
      );
    case 'user':
      return b.kind === 'user' && a.username.toLowerCase() === b.username.toLowerCase();
    case 'section':
      return b.kind === 'section' && a.section === b.section && a.suggest?.seed?.fullName === b.suggest?.seed?.fullName;
  }
}

export function pushNavEntry(
  stack: NavEntry[],
  entry: NavEntry,
  maxDepth = MAX_NAV_STACK_DEPTH,
): NavEntry[] {
  const top = stack[stack.length - 1];
  if (top && areNavEntriesEqual(top, entry)) {
    // Update scrollTop / restoreCommentsPost on the existing top entry instead of duplicating
    return [...stack.slice(0, -1), entry];
  }
  const next = [...stack, entry];
  if (next.length > maxDepth) {
    return next.slice(next.length - maxDepth);
  }
  return next;
}

export function popNavEntry(stack: NavEntry[]): {
  previous: NavEntry | null;
  nextStack: NavEntry[];
} {
  if (stack.length === 0) {
    return { previous: null, nextStack: [] };
  }
  return {
    previous: stack[stack.length - 1],
    nextStack: stack.slice(0, -1),
  };
}

export function formatNavEntryLabel(entry: NavEntry): string {
  if (entry.restoreCommentsPost) {
    return 'Post';
  }
  return entry.label;
}
