import React, { useDeferredValue, useEffect, useMemo, useState } from 'react';
import {
  ArrowUpDown,
  CheckSquare,
  ChevronsUpDown,
  Folder,
  HardDriveDownload,
  FolderPlus,
  RefreshCw,
  Search,
  Sparkles,
  Trash2,
  X,
} from 'lucide-react';
import type { LibraryTab, RedditPost } from '../core/types';
import { applyReverseAndAnchorOrder } from '../core/qolLogic';
import { matchesPostFilter } from '../core/postFilter';
import { usePostFilter, usePublishFilterSource, useVideoFacts } from '../hooks/usePostFilter';
import { ActiveFilterLine } from './FilterPanel';
import { useScrollAnchorRestore } from '../core/useScrollAnchorRestore';
import { describeRule, libraryTabsOf, matchesKnownPartOfRule, matchesSmartFolder, needsVideoFacts } from '../core/smartFolders';
import { lacksVideoFacts } from '../core/videoFacts';
import { useViewerStore } from '../store/viewerStore';
import { createLibrarySearch } from '../core/librarySearch';
import { useKeptState } from '../store/kept';
import { AppLink } from './AppLink';
import { sectionPath } from '../core/appLinks';
import { FolderForm } from './FolderForm';
import { pageWidth, PostList } from './PostList';

const TABS: Array<{ id: LibraryTab; label: string }> = [
  { id: 'saved', label: 'Saved' },
  { id: 'upvoted', label: 'Upvoted' },
  { id: 'downvoted', label: 'Downvoted' },
  { id: 'hidden', label: 'Hidden' },
  { id: 'read', label: 'Read History' },
];

export function LibraryView() {
  const {
    account,
    settings,
    libraryTab,
    libraryItems,
    libraryAfter,
    loadingLibrary,
    libraryIndexing,
    loadLibraryTab,
    fastForwardLibrary,
    abortFastForwardLibrary,
    entities,
    readPostIds,
    savedFolders,
    activeFolderId,
    setActiveFolderId,
    deleteSavedFolder,
    savedAtByPost,
    reverseOrder,
    toggleReverseOrder,
    setQuickScrollOpen,
    loadWholeLibrary,
    libraryFilling,
    loadPostsById,
    videoFactsVersion,
    toggleHidePost,
    setSection,
    sweptReadIds,
    userTags,
    selection,
    setSelecting,
  } = useViewerStore();

  const [creatingFolder, setCreatingFolder] = useState(false);
  const [editingFolder, setEditingFolder] = useState(false);
  const [typed, setTyped] = useState('');
  const query = useDeferredValue(settings.enableLibrarySearch ? typed : '');
  const [copiesOnly, setCopiesOnly] = useState(false);
  const kept = useKeptState();
  const showCopies = copiesOnly && libraryTab === 'saved' && !activeFolderId;

  useScrollAnchorRestore([reverseOrder, libraryTab]);

  useEffect(() => {
    const onRefresh = () => {
      if (libraryTab !== 'read' && account.connected) {
        void loadLibraryTab(libraryTab, false);
      }
    };
    window.addEventListener('viewer:refresh-section', onRefresh);
    return () => window.removeEventListener('viewer:refresh-section', onRefresh);
  }, [libraryTab, account.connected, loadLibraryTab]);

  const { criteria: filterCriteria, active: filterActive } = usePostFilter();

  const activeFolder =
    libraryTab === 'saved' && settings.enableSavedFolders ? savedFolders.find((f) => f.id === activeFolderId) || null : null;
  const rule = activeFolder?.rule;
  const ruleKey = rule ? JSON.stringify(rule) : '';

  useEffect(() => {
    if (!activeFolder) return;
    if (rule) for (const tab of libraryTabsOf(rule)) void loadWholeLibrary(tab).catch(() => {});
    else void loadPostsById(activeFolder.postIds);
  }, [activeFolder, ruleKey, account.connected, loadWholeLibrary, loadPostsById]);

  // The search has to see everything, also what was not scrolled to yet
  const searching = query.trim().length > 0;
  useEffect(() => {
    if (searching && libraryTab !== 'read') void loadWholeLibrary(libraryTab).catch(() => {});
  }, [searching, libraryTab, loadWholeLibrary]);

  const { base: listed, unknown } = useMemo(() => {
    let base: RedditPost[];
    let unknown: RedditPost[] = [];
    if (showCopies) {
      base = Object.values(kept.items).sort((a, b) => b.at - a.at).map((k) => entities[k.id] || k.post);
    } else if (libraryTab === 'read') {
      base = Object.values(entities).filter((p) => readPostIds.has(p.id));
    } else if (account.connected && libraryItems[libraryTab].length > 0) {
      base = libraryItems[libraryTab]
        .map((id) => entities[id])
        .filter((p): p is RedditPost => Boolean(p));
    } else {
      base = Object.values(entities).filter((p) => {
        if (libraryTab === 'saved') return p.saved;
        if (libraryTab === 'upvoted') return p.likes === 1;
        if (libraryTab === 'downvoted') return p.likes === -1;
        if (libraryTab === 'hidden') return p.hidden;
        return false;
      });
    }

    if (activeFolder?.rule) {
      const rule = activeFolder.rule;
      const ids = new Set(libraryTabsOf(rule).flatMap((tab) => libraryItems[tab]));
      const from = Object.values(entities).filter(
        (p) => ids.has(p.fullName) || (rule.from !== 'upvoted' && p.saved) || (rule.from !== 'saved' && p.likes === 1),
      );
      const place = new Map(Array.from(ids, (id, i) => [id, i]));
      from.sort((a, b) => (place.get(a.fullName) ?? -1) - (place.get(b.fullName) ?? -1));
      const possible = from.filter((p) => matchesKnownPartOfRule(p, rule));
      if (needsVideoFacts(rule)) unknown = possible.filter(lacksVideoFacts);
      base = possible.filter((p) => matchesSmartFolder(p, rule));
    } else if (activeFolder) {
      const folder = activeFolder;
      {
        const setIds = new Set(folder.postIds);
        const byFullName = folder.postIds
          .map((fn) => entities[fn])
          .filter((p): p is RedditPost => Boolean(p));
        const extra = base.filter((p) => setIds.has(p.fullName) && !byFullName.some((x) => x.fullName === p.fullName));
        base = [...byFullName, ...extra];
      }
    }

    if (libraryTab !== 'read' && sweptReadIds.size > 0) {
      base = base.filter((p) => !sweptReadIds.has(p.id));
    }
    return { base: applyReverseAndAnchorOrder(base, { reverseOrder }), unknown };
  }, [
    libraryTab,
    entities,
    readPostIds,
    account.connected,
    libraryItems,
    activeFolder,
    reverseOrder,
    sweptReadIds,
    videoFactsVersion,
    showCopies,
    showCopies ? kept.items : null,
  ]);
  const unfiltered = useMemo(() => {
    const fits = createLibrarySearch(query, savedFolders, userTags);
    return fits ? listed.filter(fits) : listed;
  }, [listed, query, savedFolders, userTags]);
  const posts = useMemo(
    () => (filterActive ? unfiltered.filter((p) => matchesPostFilter(p, filterCriteria)) : unfiltered),
    [unfiltered, filterActive, filterCriteria],
  );
  usePublishFilterSource(unfiltered, posts.length);
  useVideoFacts(rule ? unknown : unfiltered, unknown.length > 0);

  const effectiveSavedAt = activeFolder ? activeFolder.savedAtByPost : savedAtByPost;
  const isRemoteLibraryTab = libraryTab !== 'read';
  const hasMoreRemote = isRemoteLibraryTab && !showCopies && Boolean(libraryAfter[libraryTab]);

  return (
    <div className={`${pageWidth(settings.layoutMode)} mx-auto px-3 md:px-6 py-4 md:py-6 space-y-5 pb-24`} data-testid="library-view">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="font-display text-xl font-bold" style={{ color: 'var(--text-primary)' }}>
            Library
          </h2>
          <p className="text-xs mt-0.5" style={{ color: 'var(--text-muted)' }}>
            {account.connected
              ? `Authoritatively synced with u/${account.username} on Reddit.`
              : 'Local session items. Connect Reddit to sync across every device.'}
          </p>
        </div>

        <div className="flex items-center gap-2 flex-wrap">
          {settings.enableMultiSelect && posts.length > 0 && (
            <button
              type="button"
              onClick={() => setSelecting(!selection)}
              aria-pressed={Boolean(selection)}
              data-testid="library-select-btn"
              className="px-3 py-2 rounded-[var(--radius-control)] border text-xs font-medium flex items-center gap-1.5 hover:bg-[var(--bg-hover)]"
              style={{
                borderColor: selection ? 'var(--accent)' : 'var(--border-subtle)',
                color: selection ? 'var(--accent)' : 'var(--text-primary)',
              }}
            >
              <CheckSquare className="w-3.5 h-3.5" />
              <span>Select</span>
            </button>
          )}
          {settings.enableQuickScroll && posts.length > 0 && (
            <button
              type="button"
              onClick={() => setQuickScrollOpen(true)}
              data-testid="library-jump-btn"
              className="px-3 py-2 rounded-[var(--radius-control)] border text-xs font-medium flex items-center gap-1.5 hover:bg-[var(--bg-hover)]"
              style={{ borderColor: 'var(--border-subtle)', color: 'var(--text-primary)' }}
            >
              <ChevronsUpDown className="w-3.5 h-3.5" style={{ color: 'var(--accent)' }} />
              <span>Jump</span>
            </button>
          )}
          {settings.enableReverseScroll && (
            <button
              type="button"
              onClick={toggleReverseOrder}
              aria-pressed={reverseOrder}
              className="px-3 py-2 rounded-[var(--radius-control)] border text-xs font-medium flex items-center gap-1.5 hover:bg-[var(--bg-hover)]"
              style={{
                borderColor: reverseOrder ? 'var(--accent)' : 'var(--border-subtle)',
                backgroundColor: reverseOrder ? 'var(--accent-soft)' : 'transparent',
                color: reverseOrder ? 'var(--accent)' : 'var(--text-primary)',
              }}
            >
              <ArrowUpDown className="w-3.5 h-3.5" />
              <span>{reverseOrder ? 'Reversed' : 'Reverse'}</span>
            </button>
          )}
          {account.connected && isRemoteLibraryTab && (
            <button
              type="button"
              onClick={() => loadLibraryTab(libraryTab, false)}
              className="px-3 py-2 rounded-[var(--radius-control)] border text-xs font-medium flex items-center gap-1.5 hover:bg-[var(--bg-hover)]"
              style={{ borderColor: 'var(--border-subtle)', color: 'var(--text-primary)' }}
            >
              <RefreshCw className={`w-3.5 h-3.5 ${loadingLibrary ? 'animate-spin' : ''}`} />
              <span>Sync from Reddit</span>
            </button>
          )}
        </div>
      </div>

      {settings.enableLibrarySearch && (
        <div className="relative" data-testid="library-search">
          <Search className="w-4 h-4 absolute left-3 top-1/2 -translate-y-1/2" style={{ color: 'var(--text-muted)' }} />
          <input
            type="search"
            value={typed}
            onChange={(e) => setTyped(e.target.value)}
            placeholder={`Search ${showCopies ? 'your copies' : TABS.find((t) => t.id === libraryTab)?.label.toLowerCase()} by title, creator or subreddit`}
            aria-label="Search your library"
            className="w-full h-10 pl-9 pr-32 rounded-xl border text-sm outline-none focus:border-[var(--accent)] [&::-webkit-search-cancel-button]:hidden"
            style={{ borderColor: 'var(--border-strong)', backgroundColor: 'var(--bg-surface)', color: 'var(--text-primary)' }}
          />
          {typed && (
            <div className="absolute right-1 top-1 h-8 flex items-center gap-1">
              <span className="text-[11px] font-mono-tabular" aria-live="polite" style={{ color: 'var(--text-muted)' }}>
                {libraryFilling && libraryTab !== 'read' ? 'reading all…' : `${posts.length} found`}
              </span>
              <button
                type="button"
                onClick={() => setTyped('')}
                aria-label="Clear search"
                className="w-8 h-8 rounded-lg flex items-center justify-center hover:bg-[var(--bg-hover)]"
                style={{ color: 'var(--text-muted)' }}
              >
                <X className="w-4 h-4" />
              </button>
            </div>
          )}
        </div>
      )}

      {/* Tabs */}
      <div
        className="flex items-center gap-1 overflow-x-auto border-b pb-2"
        style={{ borderColor: 'var(--border-subtle)' }}
      >
        {TABS.map((t) => (
          <button
            key={t.id}
            type="button"
            onClick={() => {
              setActiveFolderId(null);
              setCopiesOnly(false);
              loadLibraryTab(t.id, false);
            }}
            className="px-3 py-1.5 rounded-md text-xs font-medium whitespace-nowrap transition-colors"
            style={{
              backgroundColor: libraryTab === t.id ? 'var(--accent-soft)' : 'transparent',
              color: libraryTab === t.id ? 'var(--accent)' : 'var(--text-secondary)',
            }}
          >
            {t.label}
          </button>
        ))}
      </div>

      {/* Local Cross-Device Saved Folders Strip */}
      {libraryTab === 'saved' && (settings.enableSavedFolders || kept.count > 0) && (
        <div className="space-y-2" data-testid="saved-folders-strip">
          <div className="flex items-center gap-1.5 flex-wrap">
            <button
              type="button"
              onClick={() => {
                setActiveFolderId(null);
                setCopiesOnly(false);
              }}
              className="px-2.5 py-1.5 rounded-lg border text-xs font-medium flex items-center gap-1.5"
              style={{
                borderColor: !activeFolderId && !showCopies ? 'var(--accent)' : 'var(--border-subtle)',
                backgroundColor: !activeFolderId && !showCopies ? 'var(--accent-soft)' : 'var(--bg-surface)',
                color: !activeFolderId && !showCopies ? 'var(--accent)' : 'var(--text-secondary)',
              }}
            >
              <Folder className="w-3.5 h-3.5" />
              <span>All Saved</span>
            </button>

            {kept.count > 0 && (
              <button
                type="button"
                data-testid="copies-chip"
                title="Saved posts with a copy on this device"
                onClick={() => {
                  setActiveFolderId(null);
                  setCopiesOnly(!showCopies);
                }}
                className="px-2.5 py-1.5 rounded-lg border text-xs font-medium flex items-center gap-1.5"
                style={{
                  borderColor: showCopies ? 'var(--accent)' : 'var(--border-subtle)',
                  backgroundColor: showCopies ? 'var(--accent-soft)' : 'var(--bg-surface)',
                  color: showCopies ? 'var(--accent)' : 'var(--text-primary)',
                }}
              >
                <HardDriveDownload className="w-3.5 h-3.5" />
                <span>Copies</span>
                <span className="font-mono-tabular text-[10.5px]" style={{ color: 'var(--text-muted)' }}>{kept.count}</span>
              </button>
            )}

            {settings.enableSavedFolders && savedFolders.map((folder) => {
              const active = activeFolderId === folder.id;
              return (
                <div
                  key={folder.id}
                  className="inline-flex items-center rounded-lg border overflow-hidden"
                  style={{
                    borderColor: active ? 'var(--accent)' : 'var(--border-subtle)',
                    backgroundColor: active ? 'var(--accent-soft)' : 'var(--bg-surface)',
                  }}
                >
                  <button
                    type="button"
                    onClick={() => {
                      setEditingFolder(false);
                      setActiveFolderId(active ? null : folder.id);
                    }}
                    className="px-2.5 py-1.5 text-xs font-medium flex items-center gap-1.5"
                    style={{ color: active ? 'var(--accent)' : 'var(--text-primary)' }}
                  >
                    {folder.rule && <Sparkles className="w-3 h-3" style={{ color: 'var(--accent)' }} aria-label="Fills itself" />}
                    <span className="truncate max-w-[220px]">{folder.name}</span>
                    {(!folder.rule || active) && (
                      <span className="font-mono-tabular text-[10.5px]" style={{ color: 'var(--text-muted)' }}>
                        {folder.rule ? unfiltered.length : folder.postIds.length}
                      </span>
                    )}
                  </button>
                  <button
                    type="button"
                    onClick={() => deleteSavedFolder(folder.id)}
                    aria-label={`Delete folder ${folder.name}`}
                    className="px-1.5 py-1.5 hover:bg-red-500/20 text-red-400"
                  >
                    <Trash2 className="w-3 h-3" />
                  </button>
                </div>
              );
            })}

            {settings.enableSavedFolders && (
            <button
              type="button"
              onClick={() => setCreatingFolder((v) => !v)}
              data-testid="new-folder-btn"
              className="px-2.5 py-1.5 rounded-lg border border-dashed text-xs font-medium flex items-center gap-1 hover:bg-[var(--bg-hover)]"
              style={{ borderColor: 'var(--border-strong)', color: 'var(--text-secondary)' }}
            >
              <FolderPlus className="w-3.5 h-3.5" />
              <span>New Folder</span>
            </button>
            )}
          </div>

          {creatingFolder && (
            <FolderForm
              onDone={(id) => {
                setCreatingFolder(false);
                if (id) setActiveFolderId(id);
              }}
            />
          )}

          {activeFolder && !creatingFolder && (
            editingFolder ? (
              <FolderForm key={activeFolder.id} folder={activeFolder} onDone={() => setEditingFolder(false)} />
            ) : (
              <p className="text-xs flex items-center flex-wrap gap-x-2" style={{ color: 'var(--text-muted)' }}>
                <span data-testid="folder-rule">
                  {rule ? describeRule(rule) : `${activeFolder.postIds.length} posts you picked`}
                  {rule && libraryFilling && ' · reading your whole list…'}
                  {rule && !libraryFilling && unknown.length > 0 && ` · checking ${unknown.length} videos…`}
                </span>
                <button
                  type="button"
                  onClick={() => setEditingFolder(true)}
                  className="font-semibold hover:underline"
                  style={{ color: 'var(--accent)' }}
                >
                  {rule ? 'Change' : 'Rename'}
                </button>
              </p>
            )
          )}
        </div>
      )}

      <ActiveFilterLine />

      {/* Items */}
      {loadingLibrary && posts.length === 0 ? (
        <div className="space-y-3">
          {[1, 2, 3].map((k) => (
            <div
              key={k}
              className="h-32 rounded-xl animate-pulse"
              style={{ backgroundColor: 'var(--bg-surface)' }}
            />
          ))}
        </div>
      ) : posts.length === 0 ? (
        <div
          className="p-10 rounded-xl border text-center space-y-2"
          style={{ backgroundColor: 'var(--bg-surface)', borderColor: 'var(--border-subtle)' }}
        >
          <p className="text-sm font-medium" style={{ color: 'var(--text-primary)' }}>
            {searching
              ? libraryFilling ? 'Still reading your list…' : `Nothing here matches “${query.trim()}”`
              : activeFolder
              ? `Folder "${activeFolder.name}" is empty`
              : `No posts in ${TABS.find((t) => t.id === libraryTab)?.label}`}
          </p>
          <p className="text-xs" style={{ color: 'var(--text-muted)' }}>
            {activeFolder
              ? rule
                ? libraryFilling || unknown.length > 0
                  ? 'Still looking through your posts…'
                  : 'Posts show up here by themselves as soon as they fit.'
                : 'Open the ⋯ menu on any post card to add it to this folder.'
              : account.connected
                ? 'Items you save, vote on, or hide here or in the official Reddit app appear here automatically.'
                : 'Save or upvote posts in your feed, or connect your Reddit account for full cloud history.'}
          </p>
          {!account.connected && !activeFolder && (
            <AppLink
              to={sectionPath('account')}
              onClick={() => setSection('account')}
              className="inline-block mt-2 px-4 py-2 rounded-lg text-xs font-semibold"
              style={{ backgroundColor: 'var(--accent)', color: 'var(--accent-fg)' }}
            >
              Connect Reddit Account
            </AppLink>
          )}
        </div>
      ) : (
        <PostList
          posts={posts}
          title={activeFolder ? activeFolder.name : `Library · ${TABS.find((t) => t.id === libraryTab)?.label}`}
          listKey={`library:${libraryTab}:${activeFolder?.id || ''}:${showCopies ? 'copies' : ''}:${query}`}
          hasMore={hasMoreRemote && !activeFolder}
          loadingMore={loadingLibrary}
          onLoadMore={() => loadLibraryTab(libraryTab, true)}
          note={
            libraryTab === 'hidden'
              ? (post) => (
                  <div className="flex justify-end pb-1.5">
                    <button
                      type="button"
                      onClick={() => toggleHidePost(post, false)}
                      className="text-xs font-medium hover:underline"
                      style={{ color: 'var(--accent)' }}
                    >
                      Unhide on Reddit
                    </button>
                  </div>
                )
              : undefined
          }
          scrubber={{
            isLibrary: true,
            savedAtByPost: effectiveSavedAt,
            indexing: libraryIndexing,
            onFastForward:
              isRemoteLibraryTab && account.connected && !activeFolder
                ? (opts) => fastForwardLibrary(libraryTab, opts)
                : undefined,
            onAbortFastForward: abortFastForwardLibrary,
            onLoadMore: hasMoreRemote && !activeFolder ? () => loadLibraryTab(libraryTab, true) : undefined,
          }}
        />
      )}
    </div>
  );
}
