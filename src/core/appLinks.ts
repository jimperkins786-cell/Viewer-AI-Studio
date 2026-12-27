import type { AppSection, RedditPost } from './types';

export type LinkableSection = Exclude<AppSection, 'feed' | 'user' | 'search'>;

const LINKABLE_SECTIONS: ReadonlySet<string> = new Set<LinkableSection>([
  'foryou',
  'library',
  'history',
  'inbox',
  'creators',
  'stats',
  'account',
  'settings',
]);

/** Addresses inside the app. They look like Reddit's own, so a Reddit address works after swapping the host. */
export type AppPlace =
  | { kind: 'post'; path: string; sub: string }
  | { kind: 'sub'; sub: string }
  | { kind: 'user'; user: string }
  | { kind: 'feed'; feedId: string }
  | { kind: 'section'; section: LinkableSection };

export function sectionPath(section: LinkableSection | 'feed'): string {
  return section === 'feed' ? '/' : `/${section}`;
}

export function subPath(sub: string): string {
  return `/r/${encodeURIComponent(sub.trim().replace(/^\/?r\//i, ''))}`;
}

export function userPath(name: string): string | undefined {
  const clean = name.trim().replace(/^\/?u(ser)?\//i, '');
  return clean && clean !== '[deleted]' ? `/user/${encodeURIComponent(clean)}` : undefined;
}

export function feedPath(feedId: string): string {
  return `/feed/${encodeURIComponent(feedId)}`;
}

export function postPath(post: Pick<RedditPost, 'id' | 'subreddit'> & Partial<Pick<RedditPost, 'origin' | 'url'>>): string {
  if (post.origin && post.url) return post.url;
  return `${subPath(post.subreddit)}/comments/${post.id.replace(/^t3_/, '')}`;
}

export function parseAppPath(pathname: string): AppPlace | null {
  let parts: string[];
  try {
    parts = pathname.split('/').filter(Boolean).map(decodeURIComponent);
  } catch {
    return null;
  }
  const [kind, name, next, id] = parts;
  if (!kind) return null;
  if (parts.length === 1 && LINKABLE_SECTIONS.has(kind.toLowerCase())) {
    return { kind: 'section', section: kind.toLowerCase() as LinkableSection };
  }
  if (!name) return null;
  switch (kind.toLowerCase()) {
    case 'r':
      if (!/^\w{2,30}$/.test(name)) return null;
      return next === 'comments' && /^\w{3,14}$/.test(id || '')
        ? { kind: 'post', path: `/r/${name}/comments/${id}`, sub: name }
        : { kind: 'sub', sub: name };
    case 'u':
    case 'user':
      return /^[\w-]{2,30}$/.test(name) ? { kind: 'user', user: name } : null;
    case 'feed':
      return { kind: 'feed', feedId: name };
    default:
      return null;
  }
}
