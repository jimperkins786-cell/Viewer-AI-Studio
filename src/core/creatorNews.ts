import { apiClient } from './apiClient';
import type { RedditPost } from './types';

/** When someone's latest posts were made (ms), newest first. */
export type CreatorNews = Record<string, number[]>;

const BASE_KEY = 'viewer_creator_since_v1';
const PAGE = 25;
const MAX_CREATORS = 80;

function readBase(): Record<string, number> {
  try {
    return JSON.parse(localStorage.getItem(BASE_KEY) || '{}') as Record<string, number>;
  } catch {
    return {};
  }
}

/**
 * From when posts count as new: the last visit, or for someone never visited, the moment they were
 * first looked at here. Otherwise a new follow would start with a page full of "new" posts.
 */
export function sinceOf(user: string, visits: Record<string, number>, base: Record<string, number>): number | null {
  const key = user.toLowerCase();
  return visits[key] ?? base[key] ?? null;
}

export function countNews(news: CreatorNews, users: string[], visits: Record<string, number>, base = readBase()): { total: number; more: boolean; creators: number } {
  let total = 0;
  let creators = 0;
  let more = false;
  for (const user of users) {
    const times = news[user.toLowerCase()];
    const since = sinceOf(user, visits, base);
    if (!times || since === null) continue;
    const n = times.filter((t) => t > since).length;
    total += n;
    if (n > 0) creators += 1;
    if (n >= PAGE) more = true;
  }
  return { total, more, creators };
}

/** Looks at the newest posts of everyone followed, two at a time. Someone who cannot be read keeps the old answer. */
export async function readNews(users: string[], old: CreatorNews, stop: () => boolean): Promise<CreatorNews> {
  const out: CreatorNews = {};
  const base = readBase();
  const now = Date.now();
  let next = 0;
  const work = async () => {
    while (next < Math.min(users.length, MAX_CREATORS) && !stop()) {
      const user = users[next];
      next += 1;
      const key = user.toLowerCase();
      base[key] ??= now;
      try {
        const res = await apiClient.fetchUserPosts(user, 'submitted', 'new', 'all', null, PAGE);
        out[key] = (res.posts || []).map((p: RedditPost) => p.createdUtc * 1000).sort((a, b) => b - a).slice(0, PAGE);
      } catch {
        if (old[key]) out[key] = old[key];
      }
    }
  };
  await Promise.all([work(), work()]);
  const followed = new Set(users.map((u) => u.toLowerCase()));
  try {
    localStorage.setItem(BASE_KEY, JSON.stringify(Object.fromEntries(Object.entries(base).filter(([u]) => followed.has(u)))));
  } catch {
    // Starts counting again next time
  }
  return out;
}
