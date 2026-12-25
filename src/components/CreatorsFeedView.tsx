import React, { useEffect, useMemo, useState } from 'react';
import {
  ArrowUpDown,
  Grid,
  LayoutList,
  Play,
  RefreshCw,
  UserPlus,
  Users,
  X,
} from 'lucide-react';
import {
  creatorPosts, hasMoreOf, isNewSince, loadMoreCreators, mergeCreators, openCreatorFeed, visitBefore, type CreatorFeed,
} from '../core/creatorFeed';
import { applyReverseAndAnchorOrder } from '../core/qolLogic';
import { matchesPostFilter } from '../core/postFilter';
import { usePostFilter, usePublishFilterSource, useVideoFacts } from '../hooks/usePostFilter';
import { ActiveFilterLine } from './FilterPanel';
import { useScrollAnchorRestore } from '../core/useScrollAnchorRestore';
import { useViewerStore } from '../store/viewerStore';
import { ListPlaceholder, pageWidth, PostList } from './PostList';
import { AppLink } from './AppLink';
import { userPath } from '../core/appLinks';

export function CreatorsFeedView() {
  const {
    followedUsers,
    toggleFollowUser,
    settings,
    reverseOrder,
    toggleReverseOrder,
    openUserProfile,
    expandUserProfileToPage,
    openReel,
    sweptReadIds,
    entities,
    incognitoMode,
    markCreatorVisited,
  } = useViewerStore();

  const [newCreatorInput, setNewCreatorInput] = useState('');
  const [version, setVersion] = useState(0);
  const [loadingMore, setLoadingMore] = useState(false);
  const [reloadNonce, setReloadNonce] = useState(0);
  const [mediaOnly, setMediaOnly] = useState<boolean>(settings.defaultCreatorMediaGrid);
  const [gridView, setGridView] = useState<boolean>(settings.defaultCreatorMediaGrid);
  const [selectedCreator, setSelectedCreator] = useState<string | null>(null);

  const followedKey = followedUsers.join(',');
  const targets = useMemo(
    () => (selectedCreator ? [selectedCreator] : followedKey ? followedKey.split(',') : []),
    [selectedCreator, followedKey],
  );
  const [feeds, setFeeds] = useState<CreatorFeed[]>([]);
  useEffect(() => {
    let active = true;
    const opened: CreatorFeed[] = [];
    const bump = () => {
      if (active) setVersion((v) => v + 1);
    };
    setFeeds([]);
    let next = 0;
    // A few at a time, so a long list of creators does not hold up everything else
    const work = async () => {
      while (active && next < targets.length) {
        const user = targets[next];
        next += 1;
        const { feed, promise } = openCreatorFeed(user, 'new', {
          limit: 100, fresh: reloadNonce > 0, remember: !incognitoMode, onChange: bump,
        });
        opened.push(feed);
        setFeeds([...opened]);
        await promise;
        if (active && !feed.failed) {
          visitBefore(user, useViewerStore.getState().creatorVisits);
          markCreatorVisited(user);
        }
      }
    };
    void Promise.all([work(), work(), work(), work(), work(), work()]).then(bump);
    return () => {
      active = false;
    };
    // Going private does not load the page again
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [targets, reloadNonce, markCreatorVisited]);

  const ready = feeds.filter((f) => f.loaded);
  const loading = targets.length > 0 && (feeds.length < targets.length || ready.length < feeds.length);
  const posts = useMemo(
    () => mergeCreators(feeds).map((p) => entities[p.fullName] || p),
    // The feeds change in place; version says when
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [feeds, version, entities],
  );
  const hasMore = !loading && feeds.some((f) => hasMoreOf(f, 'all'));
  const newBy = useMemo(() => {
    const out: Record<string, number> = {};
    for (const f of feeds) {
      const before = visitBefore(f.user, useViewerStore.getState().creatorVisits);
      out[f.user] = before === null ? 0 : creatorPosts(f, 'all').filter((p) => isNewSince(p, before)).length;
    }
    return out;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [feeds, version]);
  const newTotal = Object.values(newBy).reduce((a, b) => a + b, 0);

  const handleLoadMore = async () => {
    if (loadingMore) return;
    setLoadingMore(true);
    await loadMoreCreators(feeds);
    setVersion((v) => v + 1);
    setLoadingMore(false);
  };

  useEffect(() => {
    const onRefresh = () => setReloadNonce((n) => n + 1);
    window.addEventListener('viewer:refresh-section', onRefresh);
    return () => window.removeEventListener('viewer:refresh-section', onRefresh);
  }, []);

  const { criteria: filterCriteria, active: filterActive } = usePostFilter();

  const unfiltered = useMemo(() => {
    let list = posts;
    if (mediaOnly) {
      list = list.filter((p) =>
        ['image', 'gallery', 'video', 'gif', 'embed'].includes(p.mediaKind),
      );
    }
    if (settings.nsfwMode === 'hide') {
      list = list.filter((p) => !p.over18);
    }
    if (sweptReadIds.size > 0) {
      list = list.filter((p) => !sweptReadIds.has(p.id));
    }
    return applyReverseAndAnchorOrder(list, { reverseOrder });
  }, [posts, mediaOnly, settings.nsfwMode, reverseOrder, sweptReadIds]);
  const filtered = useMemo(
    () => (filterActive ? unfiltered.filter((p) => matchesPostFilter(p, filterCriteria)) : unfiltered),
    [unfiltered, filterActive, filterCriteria],
  );
  usePublishFilterSource(unfiltered, filtered.length);
  useVideoFacts(unfiltered);

  useScrollAnchorRestore([filtered.length, reverseOrder]);

  const handleAddCreator = (e: React.FormEvent) => {
    e.preventDefault();
    const clean = newCreatorInput.trim().replace(/^u\//i, '').replace(/^\/u\//i, '');
    if (!clean) return;
    if (!followedUsers.some((u) => u.toLowerCase() === clean.toLowerCase())) {
      toggleFollowUser(clean);
    }
    setNewCreatorInput('');
  };

  return (
    <div
      className={`${pageWidth(settings.layoutMode, gridView)} mx-auto px-3 md:px-6 py-4 md:py-6 space-y-5 pb-24`}
      data-testid="creators-feed-view"
    >
      {/* Header */}
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className="font-display text-xl font-bold flex items-center gap-2" style={{ color: 'var(--text-primary)' }}>
            <Users className="w-5 h-5" style={{ color: 'var(--accent)' }} />
            <span>Followed Creators</span>
          </h2>
          <p className="text-xs mt-0.5" style={{ color: 'var(--text-muted)' }}>
            {loading && targets.length > 1
              ? `Reading ${ready.length} of ${targets.length} creators…`
              : newTotal > 0
                ? `${newTotal} new since your last visit, from Reddit and RedGIFs`
                : 'Their posts from Reddit and RedGIFs, newest first'}
          </p>
        </div>

        <div className="flex items-center flex-wrap gap-1.5">
          {settings.enableReverseScroll && (
            <button
              type="button"
              onClick={toggleReverseOrder}
              className="px-2.5 py-1.5 rounded-lg border text-xs font-medium flex items-center gap-1"
              style={{
                borderColor: reverseOrder ? 'var(--accent)' : 'var(--border-subtle)',
                backgroundColor: reverseOrder ? 'var(--accent-soft)' : 'transparent',
                color: reverseOrder ? 'var(--accent)' : 'var(--text-secondary)',
              }}
            >
              <ArrowUpDown className="w-3.5 h-3.5" />
              <span>{reverseOrder ? 'Reversed' : 'Reverse'}</span>
            </button>
          )}
          <button
            type="button"
            onClick={() => setGridView((v) => !v)}
            className="px-2.5 py-1.5 rounded-lg border text-xs font-medium flex items-center gap-1"
            style={{
              borderColor: gridView ? 'var(--accent)' : 'var(--border-subtle)',
              backgroundColor: gridView ? 'var(--accent-soft)' : 'transparent',
              color: gridView ? 'var(--accent)' : 'var(--text-secondary)',
            }}
          >
            {gridView ? <Grid className="w-3.5 h-3.5" /> : <LayoutList className="w-3.5 h-3.5" />}
            <span>{gridView ? 'Grid' : 'Stream'}</span>
          </button>
          <button
            type="button"
            onClick={() => setMediaOnly((v) => !v)}
            className="px-2.5 py-1.5 rounded-lg border text-xs font-medium"
            style={{
              borderColor: mediaOnly ? 'var(--accent)' : 'var(--border-subtle)',
              backgroundColor: mediaOnly ? 'var(--accent-soft)' : 'transparent',
              color: mediaOnly ? 'var(--accent)' : 'var(--text-secondary)',
            }}
          >
            {mediaOnly ? 'Media only: On' : 'Media only'}
          </button>
          <button
            type="button"
            onClick={() => setReloadNonce((n) => n + 1)}
            aria-label="Refresh creators feed"
            className="p-2 rounded-lg border hover:bg-[var(--bg-hover)]"
            style={{ borderColor: 'var(--border-subtle)', color: 'var(--text-secondary)' }}
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
          </button>
          {filtered.length > 0 && (
            <button
              type="button"
              onClick={() => openReel(filtered, 0, 'Followed Creators')}
              className="px-3 py-1.5 rounded-lg text-xs font-semibold flex items-center gap-1.5"
              style={{ backgroundColor: 'var(--accent)', color: 'var(--accent-fg)' }}
            >
              <Play className="w-3.5 h-3.5 fill-current" />
              <span>Reel</span>
            </button>
          )}
        </div>
      </div>

      {/* Add Creator + Filter Chips */}
      <div
        className="p-3.5 rounded-2xl border space-y-3"
        style={{ backgroundColor: 'var(--bg-surface)', borderColor: 'var(--border-subtle)' }}
      >
        <form onSubmit={handleAddCreator} className="flex items-center gap-2">
          <input
            type="text"
            value={newCreatorInput}
            onChange={(e) => setNewCreatorInput(e.target.value)}
            placeholder="Follow a Reddit username (e.g. u/SrGrafo)..."
            data-testid="follow-creator-input"
            className="flex-1 px-3 py-2 rounded-xl border bg-transparent text-xs outline-none focus:border-[var(--accent)]"
            style={{ borderColor: 'var(--border-subtle)', color: 'var(--text-primary)' }}
          />
          <button
            type="submit"
            data-testid="follow-creator-submit"
            className="px-3.5 py-2 rounded-xl text-xs font-semibold flex items-center gap-1.5 shrink-0"
            style={{ backgroundColor: 'var(--accent)', color: 'var(--accent-fg)' }}
          >
            <UserPlus className="w-3.5 h-3.5" />
            <span>Follow</span>
          </button>
        </form>

        {followedUsers.length > 0 && (
          <div className="flex items-center gap-1.5 flex-wrap">
            <button
              type="button"
              onClick={() => setSelectedCreator(null)}
              className="px-2.5 py-1 rounded-lg border text-xs font-medium"
              style={{
                borderColor: !selectedCreator ? 'var(--accent)' : 'var(--border-subtle)',
                backgroundColor: !selectedCreator ? 'var(--accent-soft)' : 'var(--bg-elevated)',
                color: !selectedCreator ? 'var(--accent)' : 'var(--text-secondary)',
              }}
            >
              All ({followedUsers.length})
            </button>
            {followedUsers.map((user) => {
              const active = selectedCreator === user;
              return (
                <div
                  key={user}
                  className="inline-flex items-center rounded-lg border overflow-hidden text-xs"
                  style={{
                    borderColor: active ? 'var(--accent)' : 'var(--border-subtle)',
                    backgroundColor: active ? 'var(--accent-soft)' : 'var(--bg-elevated)',
                  }}
                >
                  <AppLink
                    to={userPath(user)}
                    onClick={() => setSelectedCreator(active ? null : user)}
                    onDoubleClick={() => expandUserProfileToPage(user)}
                    title="Click to filter, right-click or Ctrl+click to open in new tab, double-click for full profile"
                    className="px-2.5 py-1 font-medium"
                    style={{ color: active ? 'var(--accent)' : 'var(--text-primary)' }}
                  >
                    u/{user}
                    {newBy[user] > 0 && (
                      <span className="ml-1.5 font-mono-tabular font-semibold" style={{ color: 'var(--accent)' }}>
                        {newBy[user]} new
                      </span>
                    )}
                  </AppLink>
                  <AppLink
                    to={userPath(user)}
                    onClick={() => openUserProfile(user)}
                    aria-label={`Open u/${user} profile`}
                    className="px-1 py-1 text-[10px] hover:bg-[var(--bg-hover)]"
                    style={{ color: 'var(--text-muted)' }}
                  >
                    ↗
                  </AppLink>
                  <button
                    type="button"
                    onClick={() => {
                      if (selectedCreator === user) setSelectedCreator(null);
                      toggleFollowUser(user);
                    }}
                    aria-label={`Unfollow u/${user}`}
                    className="px-1.5 py-1 hover:bg-red-500/20 text-red-400"
                  >
                    <X className="w-3 h-3" />
                  </button>
                </div>
              );
            })}
          </div>
        )}
      </div>

      <ActiveFilterLine />

      {/* Feed Content */}
      {followedUsers.length === 0 ? (
        <div
          className="p-10 rounded-2xl border text-center space-y-2"
          style={{ backgroundColor: 'var(--bg-surface)', borderColor: 'var(--border-subtle)' }}
        >
          <p className="font-display text-sm font-semibold" style={{ color: 'var(--text-primary)' }}>
            No followed creators yet
          </p>
          <p className="text-xs max-w-[44ch] mx-auto" style={{ color: 'var(--text-muted)' }}>
            Add a username above or tap Follow on any user profile or post menu. Followed creators sync automatically across desktop and mobile.
          </p>
        </div>
      ) : loading && filtered.length === 0 ? (
        <ListPlaceholder grid={gridView} />
      ) : filtered.length === 0 ? (
        <div
          className="p-10 rounded-2xl border text-center text-xs"
          style={{
            backgroundColor: 'var(--bg-surface)',
            borderColor: 'var(--border-subtle)',
            color: 'var(--text-muted)',
          }}
        >
          No recent {mediaOnly ? 'media ' : ''}posts found from your followed creators.
        </div>
      ) : (
        <PostList
          posts={filtered}
          title="Followed Creators"
          listKey={`creators:${selectedCreator || ''}`}
          grid={gridView}
          isNew={(p) => isNewSince(p, visitBefore(p.author, useViewerStore.getState().creatorVisits))}
          hasMore={hasMore}
          loadingMore={loadingMore}
          onLoadMore={handleLoadMore}
        />
      )}
    </div>
  );
}
