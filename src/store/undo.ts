import type { StoreApi } from 'zustand';
import { pushStep, takeRedo, takeUndo, type UndoStacks, type UndoStep } from '../core/undoStack';
import type { FeedConfig, LayoutMode, RedditPost, SavedFolder } from '../core/types';
import type { FeedPosition, ViewerStoreState } from './viewerStore';

/** The parts of the state that make up "where I am and how it is sorted and filtered". */
const PLACE_KEYS = ['section', 'activeFeedId', 'activeSubreddit', 'activeUserPage', 'libraryTab', 'activeFolderId'] as const;
const ORDER_KEYS = ['sortMode', 'timeWindow', 'algorithm', 'reverseOrder'] as const;
const FILTER_KEYS = [
  'mediaFilter', 'minScore', 'hasSoundOnly', 'durationFilter', 'nsfwFilter', 'activeFlairFilters',
  'inlineQuery', 'excludeWords', 'subFilter',
] as const;
/** Carried along with a view, but a change in these alone is not a step. */
const EXTRA_KEYS = [
  'activeSubredditAbout', 'navStack', 'returnToSearch', 'windowAnchor', 'anchorClimbActive',
  'activeWorkspace', 'searchView', 'activeCommentsPost', 'sortBySubreddit', 'suggest',
] as const;

type Fields = Pick<
  ViewerStoreState,
  | (typeof PLACE_KEYS)[number]
  | (typeof ORDER_KEYS)[number]
  | (typeof FILTER_KEYS)[number]
  | (typeof EXTRA_KEYS)[number]
>;

interface View {
  fields: Fields;
  layoutMode: LayoutMode;
  seedKey: string;
  seed: number | undefined;
  position: FeedPosition;
}

/** A change this long after the last tap or key press was not made by the user. */
const USER_ACTION_MS = 6000;

interface UndoDeps {
  store: StoreApi<ViewerStoreState>;
  capturePosition: (st: ViewerStoreState) => FeedPosition;
  scrollTo: (top: number) => void;
  persist: () => void;
}

export function installUndo({ store, capturePosition, scrollTo, persist }: UndoDeps) {
  let stacks: UndoStacks = { past: [], future: [] };
  let quiet = 0;
  let busy = false;
  let lastInputAt = 0;

  if (typeof window !== 'undefined') {
    const mark = () => {
      lastInputAt = Date.now();
    };
    for (const type of ['pointerdown', 'keydown', 'popstate']) {
      window.addEventListener(type, mark, { capture: true, passive: true });
    }
  }

  const publish = () => {
    const undoLabel = stacks.past[stacks.past.length - 1]?.label ?? null;
    const redoLabel = stacks.future[stacks.future.length - 1]?.label ?? null;
    const st = store.getState();
    if (st.undoLabel !== undoLabel || st.redoLabel !== redoLabel) store.setState({ undoLabel, redoLabel });
  };
  const record = (step: Omit<UndoStep, 'at'>) => {
    if (quiet > 0) return;
    stacks = pushStep(stacks, { ...step, at: Date.now() });
    publish();
  };
  /** Changes are made before the first await, so only that part has to go unrecorded. */
  const quietly = <T,>(run: () => T): T => {
    quiet += 1;
    try {
      return run();
    } finally {
      quiet -= 1;
    }
  };

  const capture = (st: ViewerStoreState): View => {
    const fields = {} as Record<string, unknown>;
    for (const key of [...PLACE_KEYS, ...ORDER_KEYS, ...FILTER_KEYS, ...EXTRA_KEYS]) fields[key] = st[key];
    const seedKey = seedKeyOf(st);
    return {
      fields: fields as unknown as Fields,
      layoutMode: st.settings.layoutMode,
      seedKey,
      seed: st.algorithmSeeds[seedKey],
      position: capturePosition(st),
    };
  };

  const restore = async (view: View) => {
    const st = store.getState();
    store.setState({
      ...view.fields,
      ...(view.seed ? { algorithmSeeds: { ...st.algorithmSeeds, [view.seedKey]: view.seed } } : {}),
      reelContext: null,
      reelActivePostId: null,
      activeProfileUser: null,
      commandOpen: false,
      quickScrollOpen: false,
      rightMenuOpen: false,
      mobileSheetOpen: 'none',
      chromeHidden: false,
    });
    if (st.settings.layoutMode !== view.layoutMode) st.updateSettings({ layoutMode: view.layoutMode });
    if (view.fields.section === 'feed') await store.getState().loadActiveFeed(false, view.position);
    else scrollTo(view.position.scrollTop);
  };

  // Moving around, sorting and filtering happen in many places, so they are noticed here instead
  store.subscribe((next, prev) => {
    if (quiet > 0 || Date.now() - lastInputAt > USER_ACTION_MS) return;
    const label = describeChange(prev, next);
    if (!label) return;
    const before = capture(prev);
    let after: View | null = null;
    record({
      label: label.text,
      mergeKey: label.mergeKey,
      undo: () => {
        after = capture(store.getState());
        return restore(before);
      },
      redo: () => (after ? restore(after) : undefined),
    });
  });

  /** Runs one of the store's actions and records how to reverse what it changed. */
  const wrap = <K extends keyof ViewerStoreState>(
    name: K,
    describe: (before: ViewerStoreState, after: ViewerStoreState, args: unknown[]) => Omit<UndoStep, 'at'> | null,
  ) => {
    const original = store.getState()[name] as unknown as (...args: unknown[]) => unknown;
    const wrapped = (...args: unknown[]) => {
      const before = store.getState();
      // The change itself is made before the first await, so it is there when the call returns
      const result = original(...args);
      if (quiet === 0) {
        const step = describe(before, store.getState(), args);
        if (step) record(step);
      }
      return result;
    };
    store.setState({ [name]: wrapped } as unknown as Partial<ViewerStoreState>);
  };

  const both = (label: string, set: (on: boolean) => unknown, wasOn: boolean) => ({
    label,
    undo: () => void set(wasOn),
    redo: () => void set(!wasOn),
  });
  const get = store.getState;

  wrap('votePost', (before, after, [p]) => {
    const post = p as RedditPost;
    const from = (before.entities[post.fullName] || post).likes || 0;
    const to = after.entities[post.fullName]?.likes || 0;
    if (from === to) return null;
    const set = (target: 1 | -1 | 0) => {
      const now = get().entities[post.fullName]?.likes || 0;
      const dir = target || now;
      if (now !== target && dir) void get().votePost(post, dir);
    };
    return {
      label: to === 1 ? 'Upvote' : to === -1 ? 'Downvote' : 'Vote removed',
      undo: () => set(from),
      redo: () => set(to),
    };
  });
  wrap('toggleSavePost', (before, _after, [p]) => {
    const post = p as RedditPost;
    const was = Boolean((before.entities[post.fullName] || post).saved);
    const set = (on: boolean) =>
      Boolean((get().entities[post.fullName] || post).saved) !== on && get().toggleSavePost(post);
    return both(was ? 'Unsave' : 'Save', set, was);
  });
  wrap('toggleHidePost', (before, after, [p]) => {
    const post = p as RedditPost;
    const was = Boolean((before.entities[post.fullName] || post).hidden);
    if (was === Boolean(after.entities[post.fullName]?.hidden)) return null;
    return both(was ? 'Unhide' : 'Hide post', (on) => get().toggleHidePost(post, on), was);
  });
  wrap('setPostsFlag', (before, after, [kind, list, on]) => {
    const key = kind === 'save' ? 'saved' : 'hidden';
    const changed = (list as RedditPost[]).filter(
      (p) => Boolean((before.entities[p.fullName] || p)[key]) !== Boolean((after.entities[p.fullName] || p)[key]),
    );
    if (changed.length === 0) return null;
    const verb = kind === 'save' ? (on ? 'Save' : 'Unsave') : on ? 'Hide' : 'Unhide';
    return both(`${verb} ${changed.length} posts`, (want) => get().setPostsFlag(kind as 'save' | 'hide', changed, want), !on);
  });
  wrap('setPostsInFolder', (before, after, [id, names, on]) => {
    const was = before.savedFolders.find((f) => f.id === id);
    const now = after.savedFolders.find((f) => f.id === id);
    const changed = (names as string[]).filter((n) => was?.postIds.includes(n) !== now?.postIds.includes(n));
    if (!now || changed.length === 0) return null;
    return both(`${on ? 'Add' : 'Remove'} ${changed.length} in ${now.name}`, (want) => get().setPostsInFolder(now.id, changed, want), !on);
  });
  wrap('toggleSubscribe', (_before, after, [s]) => {
    const sub = String(s).trim().toLowerCase().replace(/^\/?r\//, '');
    const joined = after.account.subscribedSubs.includes(sub);
    const set = (on: boolean) => get().account.subscribedSubs.includes(sub) !== on && get().toggleSubscribe(sub);
    return both(`${joined ? 'Join' : 'Leave'} r/${sub}`, set, !joined);
  });
  for (const [name, list, on, off] of [
    ['toggleFollowUser', 'followedUsers', 'Follow', 'Unfollow'],
    ['toggleMuteUser', 'mutedUsers', 'Mute', 'Unmute'],
  ] as const) {
    wrap(name, (before, after, [u]) => {
      const user = String(u).trim().replace(/^\/?u\//i, '');
      const has = (st: ViewerStoreState) => st[list].some((x) => x.toLowerCase() === user.toLowerCase());
      if (has(before) === has(after)) return null;
      const set = (want: boolean) => has(get()) !== want && get()[name](user);
      return both(`${has(after) ? on : off} u/${user}`, set, has(before));
    });
  }
  for (const name of ['muteSubreddit', 'unmuteSubreddit'] as const) {
    wrap(name, (before, after, [s]) => {
      if (before.settings.mutedSubreddits.length === after.settings.mutedSubreddits.length) return null;
      const muted = name === 'muteSubreddit';
      const set = (want: boolean) => (want ? get().muteSubreddit(String(s)) : get().unmuteSubreddit(String(s)));
      return both(`${muted ? 'Mute' : 'Unmute'} r/${s}`, set, !muted);
    });
  }
  wrap('markVisibleRead', (before, after, [ids]) => {
    const fresh = (ids as string[]).filter((id) => !before.readPostIds.has(id) && after.readPostIds.has(id));
    if (fresh.length === 0) return null;
    return both(
      'Mark as read',
      (read) => {
        const next = new Set(get().readPostIds);
        for (const id of fresh) if (read) next.add(id); else next.delete(id);
        store.setState({ readPostIds: next });
        persist();
      },
      false,
    );
  });
  wrap('sweepReadPosts', (before, after) => {
    if (before.sweptReadIds === after.sweptReadIds) return null;
    return {
      label: 'Hide read posts',
      undo: () => store.setState({ sweptReadIds: before.sweptReadIds, readSweepSnapshot: null }),
      redo: () => store.setState({ sweptReadIds: after.sweptReadIds }),
    };
  });

  const putFeed = (feed: FeedConfig, index: number) => {
    const feeds = get().feeds.filter((f) => f.id !== feed.id);
    feeds.splice(index, 0, feed);
    store.setState({ feeds });
    persist();
    if (feed.kind === 'multi' && get().account.connected) void get().syncFeedToRedditMulti(feed.id);
  };
  for (const name of ['addSubToFeed', 'removeSubFromFeed'] as const) {
    wrap(name, (before, after, [id, sub]) => {
      const index = before.feeds.findIndex((f) => f.id === id);
      const was = before.feeds[index];
      const now = after.feeds.find((f) => f.id === id);
      if (!was || !now || was.subreddits.length === now.subreddits.length) return null;
      const put = (feed: FeedConfig) => {
        putFeed(feed, index);
        if (get().section === 'feed' && get().activeFeedId === id) void get().loadActiveFeed(false);
      };
      return {
        label: `${name === 'addSubToFeed' ? 'Add' : 'Remove'} r/${sub}`,
        undo: () => put(was),
        redo: () => put(now),
      };
    });
  }
  wrap('deleteCustomFeed', (before, after, [id]) => {
    const index = before.feeds.findIndex((f) => f.id === id);
    const feed = before.feeds[index];
    if (!feed || after.feeds.length === before.feeds.length) return null;
    return {
      label: `Delete ${feed.name}`,
      undo: () => putFeed(feed, index),
      redo: () => get().deleteCustomFeed(feed.id),
    };
  });

  const putFolder = (folder: SavedFolder, index: number) => {
    const folders = get().savedFolders.filter((f) => f.id !== folder.id);
    folders.splice(index, 0, { ...folder, updatedAt: Date.now() });
    store.setState({ savedFolders: folders });
    persist();
  };
  wrap('deleteSavedFolder', (before, _after, [id]) => {
    const index = before.savedFolders.findIndex((f) => f.id === id);
    const folder = before.savedFolders[index];
    return folder
      ? {
          label: `Delete ${folder.name}`,
          undo: () => putFolder(folder, index),
          redo: () => get().deleteSavedFolder(folder.id),
        }
      : null;
  });
  wrap('togglePostInFolder', (before, after, [id, fullName]) => {
    const was = before.savedFolders.find((f) => f.id === id);
    const now = after.savedFolders.find((f) => f.id === id);
    if (!was || !now) return null;
    const has = (f?: SavedFolder) => Boolean(f?.postIds.includes(String(fullName)));
    const set = (want: boolean) =>
      has(get().savedFolders.find((f) => f.id === id)) !== want &&
      get().togglePostInFolder(String(id), String(fullName));
    return both(`${has(now) ? 'Add to' : 'Remove from'} ${now.name}`, set, has(was));
  });

  const run = async (direction: 'undo' | 'redo') => {
    if (busy) return;
    const taken = direction === 'undo' ? takeUndo(stacks) : takeRedo(stacks);
    if (!taken.step) {
      get().pushToast({ message: `Nothing to ${direction}.`, tone: 'info' });
      return;
    }
    busy = true;
    stacks = taken.stacks;
    publish();
    const { step } = taken;
    try {
      const toasts = get().toasts;
      const done = quietly(() => step[direction]());
      // One message is enough, so the ones the reversed action shows by itself are dropped
      store.setState({ toasts });
      get().pushToast({ message: `${direction === 'undo' ? 'Undid' : 'Redid'}: ${step.label}`, tone: 'info' });
      // Feeds open from memory at once. A slow one must not keep the next undo waiting
      await Promise.race([done, new Promise((r) => setTimeout(r, 350))]);
    } finally {
      busy = false;
    }
  };

  store.setState({
    undo: () => run('undo'),
    redo: () => run('redo'),
    runWithoutUndo: (action) => void quietly(action),
  });
}

function seedKeyOf(st: ViewerStoreState): string {
  return `${st.activeSubreddit ? `r/${st.activeSubreddit}` : st.activeFeedId}:${st.algorithm}`;
}

const SECTION_NAMES: Partial<Record<ViewerStoreState['section'], string>> = {
  foryou: 'For You', library: 'Library', inbox: 'Inbox', creators: 'Creators', stats: 'Stats', account: 'Account', settings: 'Settings',
};

function placeName(st: ViewerStoreState): string {
  if (st.section === 'user') return `u/${st.activeUserPage}`;
  if (st.section === 'search') return `search "${st.searchView.query}"`;
  if (st.section === 'foryou' && st.suggest.seed) return 'more like this';
  if (st.section !== 'feed') return SECTION_NAMES[st.section] || st.section;
  if (st.activeSubreddit) return `r/${st.activeSubreddit}`;
  if (st.activeFeedId === 'reddit-home') return 'Home';
  if (st.activeFeedId === 'global-popular') return 'r/popular';
  if (st.activeFeedId === 'global-all') return 'r/all';
  return st.feeds.find((f) => f.id === st.activeFeedId)?.name || 'feed';
}

function describeChange(
  prev: ViewerStoreState,
  next: ViewerStoreState,
): { text: string; mergeKey?: string } | null {
  const changed = <K extends keyof ViewerStoreState>(keys: readonly K[]) =>
    keys.filter((k) => !Object.is(prev[k], next[k]));
  const place = changed(PLACE_KEYS);
  const newSearch =
    next.section === 'search' && prev.section === 'search' && prev.searchView.query !== next.searchView.query;
  // While another section is open, a different feed underneath it is not something the user sees
  const visible = next.section === 'feed' || prev.section === 'feed' ? place : place.filter((k) => !k.startsWith('activeS') && k !== 'activeFeedId');
  const newSuggestions =
    next.section === 'foryou' && prev.section === 'foryou' && prev.suggest.seed?.fullName !== next.suggest.seed?.fullName;
  if (visible.length > 0 || newSearch || newSuggestions) return { text: `Open ${placeName(next)}` };
  if (next.section === 'feed' || next.section === 'library') {
    const order = changed(ORDER_KEYS);
    if (order.length > 0) return { text: 'Change sorting' };
    if (!Object.is(prev.algorithmSeeds[seedKeyOf(prev)], next.algorithmSeeds[seedKeyOf(next)]) && prev.algorithmSeeds[seedKeyOf(prev)]) {
      return { text: 'Shuffle order' };
    }
  }
  const filters = changed(FILTER_KEYS);
  if (filters.length > 0) {
    const typing = filters.every((k) => k === 'inlineQuery' || k === 'excludeWords');
    return { text: 'Change filter', mergeKey: typing ? `filter-${filters.join()}` : undefined };
  }
  if (prev.settings.layoutMode !== next.settings.layoutMode) return { text: 'Change layout' };
  return null;
}
