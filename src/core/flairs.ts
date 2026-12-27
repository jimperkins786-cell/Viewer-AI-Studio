/** Reddit flair names vary in emoji codes, spacing and case. These helpers treat them as one. */
export interface FlairOption {
  key: string;
  label: string;
  /** The name as Reddit has it, which its search needs. */
  raw: string;
  /** How many of the known posts carry it. */
  count: number;
  /** Subreddits where this flair appeared (for multi-sub feeds and search context). */
  subs?: string[];
}

/** Label without ":emoji:" codes. Falls back to the raw text when a flair is only emoji. */
export function flairLabel(raw: string): string {
  const text = raw.replace(/:[A-Za-z0-9_+-]+:/g, ' ').replace(/\s+/g, ' ').trim();
  return text || raw.trim();
}

export function flairKey(raw: string | undefined | null): string {
  return raw ? flairLabel(raw).toLowerCase() : '';
}

/** All known flairs, most used first. `known` are official names, preferred over other spellings. */
export function collectFlairs(
  posts: Iterable<{ flairText?: string; subreddit?: string }>,
  known: Array<Pick<FlairOption, 'raw' | 'count'> & { subs?: string[] }> = [],
): FlairOption[] {
  const groups = new Map<string, Map<string, number>>();
  const official = new Map<string, string>();
  const subsByKey = new Map<string, Set<string>>();

  const add = (raw: string | undefined, by: number, sub?: string) => {
    const key = flairKey(raw);
    if (!key || !raw) return;
    let names = groups.get(key);
    if (!names) groups.set(key, (names = new Map()));
    names.set(raw, (names.get(raw) || 0) + by);
    if (sub) {
      let set = subsByKey.get(key);
      if (!set) subsByKey.set(key, (set = new Set()));
      if (set.size < 8) set.add(sub);
    }
  };

  for (const p of posts) add(p.flairText, 1, p.subreddit);
  for (const f of known) {
    add(f.raw, f.count);
    const key = flairKey(f.raw);
    if (key) {
      official.set(key, f.raw);
      if (f.subs?.length) {
        let set = subsByKey.get(key);
        if (!set) subsByKey.set(key, (set = new Set()));
        for (const s of f.subs) if (set.size < 8) set.add(s);
      }
    }
  }

  return Array.from(groups, ([key, names]) => {
    const spellings = Array.from(names).sort((a, b) => b[1] - a[1]);
    const count = spellings.reduce((sum, [, n]) => sum + n, 0);
    const raw = official.get(key) || spellings[0][0];
    const subs = subsByKey.get(key);
    return {
      key,
      raw,
      label: flairLabel(raw),
      count,
      ...(subs && subs.size > 0 ? { subs: Array.from(subs) } : {}),
    };
  }).sort((a, b) => b.count - a.count || a.label.localeCompare(b.label));
}

export interface FlairPostGroup<T> {
  key: string;
  label: string;
  posts: T[];
}

/**
 * Groups posts by normalized flair for "Group / Sort by Flair" mode.
 * Largest flair groups appear first, preserving intra-group order; unflaired posts sit at the end.
 */
export function groupPostsByFlair<T extends { flairText?: string }>(posts: readonly T[]): FlairPostGroup<T>[] {
  const byKey = new Map<string, { label: string; posts: T[] }>();
  const unflaired: T[] = [];

  for (const post of posts) {
    const key = flairKey(post.flairText);
    if (!key) {
      unflaired.push(post);
      continue;
    }
    let group = byKey.get(key);
    if (!group) {
      group = { label: flairLabel(post.flairText || ''), posts: [] };
      byKey.set(key, group);
    }
    group.posts.push(post);
  }

  const sorted: FlairPostGroup<T>[] = Array.from(byKey, ([key, g]) => ({
    key,
    label: g.label,
    posts: g.posts,
  })).sort((a, b) => b.posts.length - a.posts.length || a.label.localeCompare(b.label));

  if (unflaired.length > 0) {
    sorted.push({ key: '__unflaired__', label: 'No flair', posts: unflaired });
  }
  return sorted;
}

const LISTINGS = ['hot', 'new', 'top?t=day', 'top?t=week', 'top?t=month', 'top?t=year', 'top?t=all'];

/**
 * Lists a sub's flairs. Reddit gives its own list only to people who may post there, so this
 * joins the flair box from the sub's sidebar with the flairs on its popular and recent posts.
 */
export async function fetchFlairsOfSub(
  sub: string,
  getJson: (path: string) => Promise<any>,
): Promise<FlairOption[]> {
  const base = `/r/${encodeURIComponent(sub)}`;
  const quiet = (path: string) => getJson(path).catch(() => null);
  const [widgets, ...pages] = await Promise.all([
    quiet(`${base}/api/widgets?raw_json=1`),
    ...LISTINGS.map((l) => quiet(`${base}/${l}${l.includes('?') ? '&' : '?'}limit=100&raw_json=1`)),
  ]);
  const seen = new Map<string, { flairText?: string; subreddit?: string }>();
  for (const page of pages) {
    for (const child of page?.data?.children || []) {
      const d = child?.data;
      if (d?.name) seen.set(d.name, { flairText: d.link_flair_text || undefined, subreddit: sub });
    }
  }
  const known: Array<{ raw: string; count: number; subs?: string[] }> = [];
  for (const item of Object.values<any>(widgets?.items || {})) {
    if (item?.kind !== 'post-flair') continue;
    for (const t of Object.values<any>(item.templates || {})) {
      if (typeof t?.text === 'string' && t.text) known.push({ raw: t.text, count: 0, subs: [sub] });
    }
  }
  return collectFlairs(seen.values(), known);
}
