import { useEffect, useMemo, useSyncExternalStore } from 'react';
import { isNativeCapacitor } from '../core/apiClient';
import { DROP_AFTER_MS, mediaToKeep, withKept, type KeptItem, type KeptView } from '../core/keptMedia';
import { phoneKept } from '../core/keptPhone';
import type { RedditPost, ViewerSettings } from '../core/types';

/** What the copies look like from the outside. A new object after every change. */
export interface KeptState {
  items: Record<string, KeptItem>;
  count: number;
  bytes: number;
  waiting: number;
  /** Why the last copies could not be made. */
  failed: Array<{ post: RedditPost; reason: string }>;
  full: boolean;
  /** Waiting for Wi-Fi. */
  paused: boolean;
}

const EMPTY: KeptState = { items: {}, count: 0, bytes: 0, waiting: 0, failed: [], full: false, paused: false };
const PENDING_KEY = 'viewer_keep_pending_v1';
/** On the phone a file is held in memory while it is copied, so there it is one at a time. */
const workers = () => (isNativeCapacitor() ? 1 : 2);

let state = EMPTY;
const listeners = new Set<() => void>();
let settingsOf: () => Pick<ViewerSettings, 'keepSaved' | 'keepLimitGb'> = () => ({ keepSaved: 'off', keepLimitGb: 5 });
const queue = new Map<string, RedditPost>();
const running = new Map<string, RedditPost>();
let loading: Promise<void> | null = null;

function publish(patch: Partial<KeptState>): void {
  const items = patch.items || state.items;
  const all = patch.items ? Object.values(items) : null;
  state = {
    ...state,
    ...patch,
    ...(all ? { count: all.length, bytes: all.reduce((n, i) => n + i.bytes, 0) } : {}),
    waiting: queue.size + running.size,
  };
  for (const fn of listeners) fn();
}

/** The page is closing: whatever is cut off now goes on next time. */
let leaving = false;
/** Nothing answers, so there is no point in asking again before this moment. */
let restUntil = 0;
const REST_MS = 30_000;

function rememberQueue(): void {
  if (leaving) return;
  try {
    // What is being copied right now is not done yet either
    const open = [...running.values(), ...queue.values()];
    if (open.length === 0) localStorage.removeItem(PENDING_KEY);
    else localStorage.setItem(PENDING_KEY, JSON.stringify(open.slice(0, 100)));
  } catch {
    // Only matters when the app is closed halfway
  }
}

const connection = () => (navigator as unknown as { connection?: EventTarget & { type?: string } }).connection;
const onMobileData = () => connection()?.type === 'cellular';

async function call<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(path, { ...init, headers: { 'Content-Type': 'application/json' } });
  const body = (await res.json().catch(() => ({}))) as T & { error?: string; code?: string };
  if (!res.ok) throw Object.assign(new Error(body.error || `Error ${res.status}`), { code: body.code || 'failed' });
  return body;
}

/** Reads the list once. Nothing is lost when it fails: the originals are shown as before. */
export function loadKept(): Promise<void> {
  loading ||= (async () => {
    try {
      const items = isNativeCapacitor() ? await phoneKept.list() : (await call<{ items: KeptItem[] }>('/api/kept')).items || [];
      publish({ items: { ...Object.fromEntries(items.map((i) => [i.id, i])), ...state.items } });
    } catch {
      loading = null;
    }
  })();
  return loading;
}

/** Forces a fresh read of the kept list (used after switching storage folder). */
export async function reloadKept(): Promise<void> {
  loading = null;
  try {
    const items = isNativeCapacitor() ? await phoneKept.list() : (await call<{ items: KeptItem[] }>('/api/kept')).items || [];
    for (const id of [...urls.keys()]) release(id);
    publish({ items: Object.fromEntries(items.map((i) => [i.id, i])), full: false });
  } catch {
    // ignore
  }
}

async function copyOne(post: RedditPost): Promise<void> {
  const limitBytes = settingsOf().keepLimitGb * 1024 ** 3;
  const item = isNativeCapacitor()
    ? await phoneKept.keep(post, limitBytes - state.bytes)
    : (await call<{ item: KeptItem }>('/api/kept', { method: 'POST', body: JSON.stringify({ post, limitBytes }) })).item;
  publish({ items: { ...state.items, [item.id]: item }, full: false });
}

function work(): void {
  const paused = queue.size > 0 && onMobileData();
  if (paused !== state.paused) publish({ paused });
  while (!paused && !leaving && Date.now() >= restUntil && !state.full && queue.size > 0 && running.size < workers()) {
    const [id, post] = queue.entries().next().value as [string, RedditPost];
    queue.delete(id);
    running.set(id, post);
    publish({});
    void copyOne(post)
      .catch((err: Error & { code?: string }) => {
        // Without a code no answer came at all: Viewer was closed, or there is no connection
        const cutOff = leaving || (isNativeCapacitor() ? !navigator.onLine : !err.code);
        if (cutOff) {
          queue.set(id, post);
          restUntil = Date.now() + REST_MS;
          window.setTimeout(work, REST_MS + 50);
        } else if (err.code === 'full') {
          // Never throws an older copy out: its original may be gone
          queue.set(id, post);
          publish({ full: true });
        } else if (err.code !== 'nothing') {
          publish({ failed: [{ post, reason: err.message }, ...state.failed.filter((f) => f.post.fullName !== id)].slice(0, 50) });
        }
      })
      .finally(() => {
        running.delete(id);
        rememberQueue();
        publish({});
        work();
      });
  }
}

/** Makes copies of these posts in the background. Returns how many were added. */
export function keepPosts(posts: RedditPost[]): number {
  if (settingsOf().keepSaved === 'off') return 0;
  let added = 0;
  for (const post of posts) {
    const known = state.items[post.fullName];
    if (known) {
      if (known.dropAt) {
        const { dropAt: _gone, ...rest } = known;
        publish({ items: { ...state.items, [known.id]: rest } });
        if (isNativeCapacitor()) void phoneKept.stay(known).catch(() => {});
        else void copyOne(known.post).catch(() => {});
      }
      continue;
    }
    if (queue.has(post.fullName) || running.has(post.fullName) || mediaToKeep(post).length === 0) continue;
    queue.set(post.fullName, post);
    added += 1;
  }
  if (added > 0) {
    rememberQueue();
    publish({ failed: state.failed.filter((f) => !queue.has(f.post.fullName)) });
  }
  work();
  return added;
}

/** Lets a copy go, a day from now unless `now` is set. */
export async function dropKept(id: string, now = false): Promise<void> {
  queue.delete(id);
  rememberQueue();
  const item = state.items[id];
  if (item) {
    const items = { ...state.items };
    if (now) delete items[id];
    else items[id] = { ...item, dropAt: Date.now() + DROP_AFTER_MS };
    publish({ items, ...(now ? { full: false } : {}) });
    release(id);
    if (isNativeCapacitor()) await phoneKept.drop(item, now).catch(() => {});
    else await call(`/api/kept/${id}${now ? '?now=1' : ''}`, { method: 'DELETE' }).catch(() => {});
  } else publish({});
  if (now) work();
}

export async function clearKept(): Promise<void> {
  queue.clear();
  rememberQueue();
  if (isNativeCapacitor()) await phoneKept.clear();
  else await call('/api/kept', { method: 'DELETE' });
  for (const id of [...urls.keys()]) release(id);
  publish({ items: {}, full: false, failed: [] });
}

/** Goes on after the limit or the choice of what to keep changed. */
export function keepSettingsChanged(): void {
  if (settingsOf().keepSaved === 'off') {
    queue.clear();
    rememberQueue();
  }
  publish({ full: false });
  work();
}

export function startKeeping(settings: typeof settingsOf): Promise<void> {
  settingsOf = settings;
  connection()?.addEventListener?.('change', work);
  window.addEventListener('pagehide', () => {
    leaving = true;
  });
  window.addEventListener('pageshow', () => {
    if (!leaving) return;
    leaving = false;
    restUntil = 0;
    work();
  });
  return loadKept().then(() => {
    try {
      const pending = JSON.parse(localStorage.getItem(PENDING_KEY) || '[]') as RedditPost[];
      if (pending.length > 0) keepPosts(pending);
    } catch {
      localStorage.removeItem(PENDING_KEY);
    }
  });
}

export const keptState = () => state;
const subscribe = (fn: () => void) => {
  listeners.add(fn);
  return () => {
    listeners.delete(fn);
  };
};
export const useKeptState = () => useSyncExternalStore(subscribe, keptState);

/** On the phone the files are read from the database first. The last few stay ready. */
const urls = new Map<string, Record<string, string> | 'reading'>();
const inUse = new Map<string, number>();
function release(id: string): void {
  const known = urls.get(id);
  urls.delete(id);
  if (known && known !== 'reading') Object.values(known).forEach((u) => URL.revokeObjectURL(u));
}
function readUrls(item: KeptItem): void {
  if (urls.has(item.id)) return;
  urls.set(item.id, 'reading');
  void phoneKept.urls(item).then(
    (found) => {
      urls.set(item.id, found);
      for (const id of [...urls.keys()]) {
        if (urls.size <= 24) break;
        if (!inUse.get(id)) release(id);
      }
      publish({});
    },
    () => urls.delete(item.id),
  );
}

const originals = new WeakMap<RedditPost, RedditPost>();
/** The post as it came from Reddit. What is stored must not point at the files of the copy. */
export const originalOf = (post: RedditPost): RedditPost => originals.get(post) || post;

const views = new WeakMap<RedditPost, { item: KeptItem; urls: unknown; view: KeptView }>();
function viewOf(post: RedditPost, item: KeptItem): KeptView {
  const own = isNativeCapacitor() ? urls.get(item.id) : 'server';
  const known = views.get(post);
  if (known && known.item === item && known.urls === own) return known.view;
  const names = new Set(item.files.map((f) => f.name));
  const view = withKept(post, item, (name) => {
    if (!names.has(name)) return undefined;
    if (own === 'server') return `/api/kept/${item.id}/${name}`;
    return own && own !== 'reading' ? own[name] : undefined;
  });
  if (view.post !== post) originals.set(view.post, post);
  views.set(post, { item, urls: own, view });
  return view;
}

/** The post to draw: with its own copy when there is one, as it came from Reddit otherwise. */
export function useKept<T extends RedditPost | undefined>(post: T): { post: T; gone: boolean } {
  const item = useSyncExternalStore(subscribe, () => (post ? state.items[post.fullName] : undefined));
  const own = useSyncExternalStore(subscribe, () => (post ? urls.get(post.fullName) : undefined));
  const id = item?.id;
  useEffect(() => {
    if (!item || !id || !isNativeCapacitor()) return;
    inUse.set(id, (inUse.get(id) || 0) + 1);
    readUrls(item);
    return () => {
      const n = (inUse.get(id) || 1) - 1;
      if (n > 0) inUse.set(id, n);
      else inUse.delete(id);
    };
  }, [id, item]);
  return useMemo(() => {
    if (!post || !item) return { post, gone: false };
    return viewOf(post, item) as { post: T; gone: boolean };
    // `own` says when the files on the phone are ready
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [post, item, own]);
}
