import React, { useMemo, useState } from 'react';
import {
  ArrowDown,
  ArrowUp,
  BarChart3,
  Bookmark,
  Check,
  CheckSquare,
  ChevronDown,
  ChevronRight,
  Compass,
  Flame,
  Folder,
  FolderPlus,
  Hash,
  History,
  Home,
  Inbox,
  Layers,
  ListPlus,
  Lock,
  Moon,
  Pencil,
  Plus,
  RefreshCw,
  Search,
  Settings,
  Shuffle,
  Smartphone,
  Square,
  Sun,
  Trash2,
  User,
  UserCheck,
  Users,
  X,
  Sparkles,
} from 'lucide-react';
import { findNames } from '../core/fuzzy';
import { isNativeCapacitor } from '../core/apiClient';
import { newFromCreators, useViewerStore } from '../store/viewerStore';
import { PWAInstallButton } from './PWAInstallButton';
import { AppLink } from './AppLink';
import { feedPath, sectionPath, subPath, userPath } from '../core/appLinks';
import { resolveMemberFeeds } from '../core/feedGroups';
import { formatSavedSearchScopeBadge } from '../core/savedSearches';

interface LeftNavRailProps {
  isMobileSheet?: boolean;
  onCloseMobile?: () => void;
}

type SidebarSectionKey =
  | 'redditFeeds'
  | 'feedGroups'
  | 'multireddits'
  | 'equalizedFeeds'
  | 'savedMixes'
  | 'savedSearches'
  | 'subscribedSubs'
  | 'followedUsers';

const SIDEBAR_COLLAPSE_KEY = 'viewer_sidebar_collapsed_v1';
const GROUP_COLLAPSE_KEY = 'viewer_group_collapsed_v1';

function loadCollapsedGroups(): Record<string, boolean> {
  if (typeof window === 'undefined') return {};
  try {
    const raw = window.localStorage.getItem(GROUP_COLLAPSE_KEY);
    return raw ? (JSON.parse(raw) as Record<string, boolean>) : {};
  } catch {
    return {};
  }
}

function loadCollapsedSections(): Record<SidebarSectionKey, boolean> {
  const defaults: Record<SidebarSectionKey, boolean> = {
    redditFeeds: false,
    feedGroups: false,
    multireddits: false,
    equalizedFeeds: false,
    savedMixes: false,
    savedSearches: false,
    subscribedSubs: false,
    followedUsers: false,
  };
  if (typeof window === 'undefined') return defaults;
  try {
    const raw = window.localStorage.getItem(SIDEBAR_COLLAPSE_KEY);
    if (!raw) return defaults;
    return { ...defaults, ...(JSON.parse(raw) as Partial<Record<SidebarSectionKey, boolean>>) };
  } catch {
    return defaults;
  }
}

export function LeftNavRail({ isMobileSheet = false, onCloseMobile }: LeftNavRailProps) {
  const {
    section,
    setSection,
    account,
    syncingAccount,
    syncAccount,
    feeds,
    feedGroups,
    activeFeedId,
    activeSubreddit,
    activeUserPage,
    selectFeed,
    openSuggestions,
    prepareSuggestions,
    openSubreddit,
    openRandomSubreddit,
    expandUserProfileToPage,
    createCustomFeed,
    renameFeed,
    deleteCustomFeed,
    createFeedGroup,
    renameFeedGroup,
    deleteFeedGroup,
    reorderFeedGroups,
    toggleFeedInGroup,
    browseMultipleFeeds,
    followedUsers,
    settings,
    activeWorkspace,
    setWorkspace,
    lockWithPin,
    creatorNews,
    creatorVisits,
    runSavedSearch,
    removeSavedSearch,
    openSavedMix,
    deleteSavedMix,
    suggest,
    historyArchive,
  } = useViewerStore();
  const historyTotalCount = useMemo(
    () =>
      Object.keys(historyArchive.posts).length +
      Object.keys(historyArchive.media).length +
      Object.keys(historyArchive.subreddits).length +
      Object.keys(historyArchive.users).length +
      Object.keys(historyArchive.searches).length +
      Object.keys(historyArchive.comments).length +
      Object.keys(historyArchive.feeds).length,
    [historyArchive],
  );
  const savedSearches = settings.savedSearches || [];
  const savedMixes = settings.savedMixes || [];
  const news = useMemo(
    () => newFromCreators({ creatorNews, creatorVisits, followedUsers, settings }),
    [creatorNews, creatorVisits, followedUsers, settings],
  );

  const [creating, setCreating] = useState(false);
  const [newName, setNewName] = useState('');
  const [newSubs, setNewSubs] = useState('');
  const [renamingFeedId, setRenamingFeedId] = useState<string | null>(null);
  const [renameFeedText, setRenameFeedText] = useState('');
  const [confirmDeleteFeedId, setConfirmDeleteFeedId] = useState<string | null>(null);
  const [creatingGroup, setCreatingGroup] = useState(false);
  const [newGroupName, setNewGroupName] = useState('');
  const [newGroupFeedIds, setNewGroupFeedIds] = useState<string[]>([]);
  const [renamingGroupId, setRenamingGroupId] = useState<string | null>(null);
  const [renameGroupText, setRenameGroupText] = useState('');
  const [editingGroupMembersId, setEditingGroupMembersId] = useState<string | null>(null);
  const [collapsedGroups, setCollapsedGroups] = useState<Record<string, boolean>>(loadCollapsedGroups);
  const [pickingMulti, setPickingMulti] = useState(false);
  const [pickedFeedIds, setPickedFeedIds] = useState<string[]>([]);
  const [collapsed, setCollapsed] = useState<Record<SidebarSectionKey, boolean>>(loadCollapsedSections);
  const [subFilterQuery, setSubFilterQuery] = useState('');
  const [userFilterQuery, setUserFilterQuery] = useState('');

  const toggleSection = (key: SidebarSectionKey) => {
    setCollapsed((prev) => {
      const next = { ...prev, [key]: !prev[key] };
      try {
        window.localStorage.setItem(SIDEBAR_COLLAPSE_KEY, JSON.stringify(next));
      } catch {
        // ignore storage errors
      }
      return next;
    });
  };

  const handleCreate = (e: React.FormEvent) => {
    e.preventDefault();
    const list = newSubs
      .split(/[\s,+]+/)
      .map((s) => s.replace(/^\/?r\//i, '').trim())
      .filter(Boolean);
    if (!newName.trim() || list.length === 0) return;
    const created = createCustomFeed(newName, list);
    setNewName('');
    setNewSubs('');
    setCreating(false);
    selectFeed(created.id);
    onCloseMobile?.();
  };

  const startRenameFeed = (feedId: string, currentName: string) => {
    setConfirmDeleteFeedId(null);
    setRenamingFeedId(feedId);
    setRenameFeedText(currentName);
  };

  const handleRenameFeed = async (e: React.FormEvent, feedId: string) => {
    e.preventDefault();
    const next = renameFeedText.trim();
    if (!next) return;
    setRenamingFeedId(null);
    await renameFeed(feedId, next);
  };

  const multiFeeds = feeds.filter((f) => f.kind === 'multi');
  const customFeeds = feeds.filter((f) => f.kind === 'custom');
  const allGroupableFeeds = useMemo(() => [...multiFeeds, ...customFeeds], [multiFeeds, customFeeds]);
  const groupedFeedIdSet = useMemo(
    () => new Set(feedGroups.flatMap((g) => g.feedIds)),
    [feedGroups],
  );
  const ungroupedMultiFeeds = useMemo(
    () => multiFeeds.filter((f) => !groupedFeedIdSet.has(f.id)),
    [multiFeeds, groupedFeedIdSet],
  );
  const ungroupedCustomFeeds = useMemo(
    () => customFeeds.filter((f) => !groupedFeedIdSet.has(f.id)),
    [customFeeds, groupedFeedIdSet],
  );

  const toggleGroupCollapsed = (groupId: string) => {
    setCollapsedGroups((prev) => {
      const next = { ...prev, [groupId]: !prev[groupId] };
      try {
        window.localStorage.setItem(GROUP_COLLAPSE_KEY, JSON.stringify(next));
      } catch {
        // ignore storage errors
      }
      return next;
    });
  };

  const handleCreateGroup = (e: React.FormEvent) => {
    e.preventDefault();
    const created = createFeedGroup(newGroupName, newGroupFeedIds);
    if (!created) return;
    setNewGroupName('');
    setNewGroupFeedIds([]);
    setCreatingGroup(false);
  };

  const togglePickedFeed = (feedId: string) => {
    setPickedFeedIds((prev) =>
      prev.includes(feedId) ? prev.filter((id) => id !== feedId) : [...prev, feedId],
    );
  };

  const filteredSubscribedSubs = useMemo(() => {
    const q = subFilterQuery.trim().toLowerCase().replace(/^\/?r\//i, '');
    if (!q) return account.subscribedSubs;
    return findNames(account.subscribedSubs, q, (s) => s);
  }, [account.subscribedSubs, subFilterQuery]);

  const filteredFollowedUsers = useMemo(() => {
    const q = userFilterQuery.trim().toLowerCase().replace(/^\/?u\//i, '');
    if (!q) return followedUsers;
    return findNames(followedUsers, q, (u) => u);
  }, [followedUsers, userFilterQuery]);

  const navItemClass = (active: boolean) =>
    `w-full flex items-center justify-between gap-2.5 px-3 min-h-[40px] rounded-[var(--radius-control)] text-[13.5px] font-medium transition-colors text-left ${
      active ? 'font-semibold' : 'hover:bg-[var(--bg-hover)]'
    }`;

  return (
    <aside
      aria-label="Primary navigation"
      className={`flex flex-col h-full select-none ${
        isMobileSheet ? 'w-full' : 'w-[248px] shrink-0 border-r'
      }`}
      style={{
        backgroundColor: 'var(--bg-surface)',
        borderColor: 'var(--border-subtle)',
      }}
    >
      {/* Brand Header */}
      <div
        className={`${isMobileSheet ? 'pt-safe' : ''} shrink-0 border-b`}
        style={{ borderColor: 'var(--border-subtle)' }}
      >
        <div className="h-[52px] px-4 flex items-center justify-between">
        <AppLink
          to={sectionPath('feed')}
          onClick={() => {
            setSection('feed');
            onCloseMobile?.();
          }}
          className="font-display text-[17px] font-bold tracking-tight whitespace-nowrap shrink-0"
          style={{ color: 'var(--text-primary)' }}
        >
          Viewer
        </AppLink>

        {isMobileSheet ? (
          <div className="flex items-center gap-1">
            <button
              type="button"
              onClick={() => {
                openRandomSubreddit();
                onCloseMobile?.();
              }}
              aria-label="Jump to random subreddit"
              title="Random subreddit"
              className="min-h-[34px] min-w-[34px] flex items-center justify-center rounded-lg hover:bg-[var(--bg-hover)]"
              style={{ color: 'var(--accent)' }}
            >
              <Shuffle className="w-4 h-4" />
            </button>
            <button
              type="button"
              onClick={onCloseMobile}
              aria-label="Close navigation menu"
              className="min-h-[34px] min-w-[34px] flex items-center justify-center rounded-lg hover:bg-[var(--bg-hover)]"
              style={{ color: 'var(--text-secondary)' }}
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        ) : (
          <button
            type="button"
            onClick={() => openRandomSubreddit()}
            title="Random subreddit (r)"
            aria-label="Jump to random subreddit"
            className="min-h-[34px] min-w-[34px] flex items-center justify-center rounded-lg hover:bg-[var(--bg-hover)] transition-colors"
            style={{ color: 'var(--text-secondary)' }}
          >
            <Shuffle className="w-4 h-4" />
          </button>
        )}
        </div>
      </div>

      {/* Scrollable Navigation Content */}
      <div className="flex-1 overflow-y-auto px-2.5 py-3 space-y-5">
        {/* Main vs After-Hours Workspace Switcher */}
        {settings.enableWorkspaces && (
          <div
            className="grid grid-cols-2 gap-1 p-1 rounded-xl border"
            style={{
              backgroundColor: 'var(--bg-elevated)',
              borderColor: 'var(--border-subtle)',
            }}
          >
            <button
              type="button"
              onClick={() => {
                void setWorkspace('main');
                onCloseMobile?.();
              }}
              aria-pressed={activeWorkspace === 'main'}
              className="min-h-[32px] rounded-lg text-xs font-semibold flex items-center justify-center gap-1.5 transition-colors"
              style={{
                backgroundColor: activeWorkspace === 'main' ? 'var(--bg-surface)' : 'transparent',
                color: activeWorkspace === 'main' ? 'var(--text-primary)' : 'var(--text-muted)',
              }}
            >
              <Sun className="w-3.5 h-3.5" />
              <span>Main</span>
            </button>
            <button
              type="button"
              onClick={() => {
                void setWorkspace('after-hours');
                onCloseMobile?.();
              }}
              aria-pressed={activeWorkspace === 'after-hours'}
              className="min-h-[32px] rounded-lg text-xs font-semibold flex items-center justify-center gap-1.5 transition-colors"
              style={{
                backgroundColor:
                  activeWorkspace === 'after-hours' ? 'var(--accent-soft)' : 'transparent',
                color: activeWorkspace === 'after-hours' ? 'var(--accent)' : 'var(--text-muted)',
              }}
            >
              <Moon className="w-3.5 h-3.5" />
              <span>After-Hours</span>
            </button>
          </div>
        )}

        {/* Primary Destinations */}
        <nav aria-label="Main views" className="space-y-0.5">
          <AppLink
            to={sectionPath('feed')}
            onClick={() => {
              setSection('feed');
              onCloseMobile?.();
            }}
            className={navItemClass(section === 'feed' && !activeSubreddit)}
            style={{
              backgroundColor:
                section === 'feed' && !activeSubreddit ? 'var(--accent-soft)' : 'transparent',
              color:
                section === 'feed' && !activeSubreddit ? 'var(--accent)' : 'var(--text-primary)',
            }}
          >
            <span className="flex items-center gap-2.5 truncate">
              <Home className="w-4 h-4 shrink-0" />
              <span className="truncate">Feed</span>
            </span>
          </AppLink>

          <AppLink
            to={sectionPath('foryou')}
            onClick={() => {
              openSuggestions(null);
              onCloseMobile?.();
            }}
            onPointerEnter={() => prepareSuggestions()}
            data-testid="nav-for-you"
            className={navItemClass(section === 'foryou')}
            style={{
              backgroundColor: section === 'foryou' ? 'var(--accent-soft)' : 'transparent',
              color: section === 'foryou' ? 'var(--accent)' : 'var(--text-primary)',
            }}
          >
            <span className="flex items-center gap-2.5 truncate">
              <Sparkles className="w-4 h-4 shrink-0" />
              <span className="truncate">For You</span>
            </span>
          </AppLink>

          <AppLink
            to={sectionPath('library')}
            onClick={() => {
              setSection('library');
              onCloseMobile?.();
            }}
            className={navItemClass(section === 'library')}
            style={{
              backgroundColor: section === 'library' ? 'var(--accent-soft)' : 'transparent',
              color: section === 'library' ? 'var(--accent)' : 'var(--text-primary)',
            }}
          >
            <span className="flex items-center gap-2.5 truncate">
              <Bookmark className="w-4 h-4 shrink-0" />
              <span className="truncate">Library</span>
            </span>
          </AppLink>

          <AppLink
            to={sectionPath('history')}
            onClick={() => {
              setSection('history');
              onCloseMobile?.();
            }}
            data-testid="nav-history"
            className={navItemClass(section === 'history')}
            style={{
              backgroundColor: section === 'history' ? 'var(--accent-soft)' : 'transparent',
              color: section === 'history' ? 'var(--accent)' : 'var(--text-primary)',
            }}
          >
            <span className="flex items-center gap-2.5 truncate">
              <History className="w-4 h-4 shrink-0" />
              <span className="truncate">History</span>
            </span>
            {historyTotalCount > 0 && (
              <span className="font-mono-tabular text-xs" style={{ color: 'var(--text-muted)' }}>
                {historyTotalCount > 999 ? `${(historyTotalCount / 1000).toFixed(1)}k` : historyTotalCount}
              </span>
            )}
          </AppLink>

          <AppLink
            to={sectionPath('inbox')}
            onClick={() => {
              setSection('inbox');
              onCloseMobile?.();
            }}
            className={navItemClass(section === 'inbox')}
            style={{
              backgroundColor: section === 'inbox' ? 'var(--accent-soft)' : 'transparent',
              color: section === 'inbox' ? 'var(--accent)' : 'var(--text-primary)',
            }}
          >
            <span className="flex items-center gap-2.5 truncate">
              <Inbox className="w-4 h-4 shrink-0" />
              <span className="truncate">Inbox</span>
            </span>
            {account.inboxCount > 0 && (
              <span
                className="font-mono-tabular text-xs font-semibold"
                style={{ color: 'var(--accent)' }}
              >
                {account.inboxCount}
              </span>
            )}
          </AppLink>

          {settings.enableFollowedCreators && (
            <AppLink
              to={sectionPath('creators')}
              onClick={() => {
                setSection('creators');
                onCloseMobile?.();
              }}
              className={navItemClass(section === 'creators')}
              style={{
                backgroundColor: section === 'creators' ? 'var(--accent-soft)' : 'transparent',
                color: section === 'creators' ? 'var(--accent)' : 'var(--text-primary)',
              }}
            >
              <span className="flex items-center gap-2.5 truncate">
                <Users className="w-4 h-4 shrink-0" />
                <span className="truncate">Creators</span>
              </span>
              {news.total > 0 ? (
                <span
                  data-testid="creators-new"
                  aria-label={`${news.total}${news.more ? ' or more' : ''} new posts`}
                  className="font-mono-tabular text-[11px] font-semibold px-1.5 py-0.5 rounded-md shrink-0"
                  style={{ backgroundColor: 'var(--accent)', color: 'var(--accent-fg)' }}
                >
                  {news.total}{news.more ? '+' : ''} new
                </span>
              ) : followedUsers.length > 0 && (
                <span className="font-mono-tabular text-xs" style={{ color: 'var(--text-muted)' }}>
                  {followedUsers.length}
                </span>
              )}
            </AppLink>
          )}

          {settings.enableStatsTracking && (
            <AppLink
              to={sectionPath('stats')}
              onClick={() => {
                setSection('stats');
                onCloseMobile?.();
              }}
              className={navItemClass(section === 'stats')}
              style={{
                backgroundColor: section === 'stats' ? 'var(--accent-soft)' : 'transparent',
                color: section === 'stats' ? 'var(--accent)' : 'var(--text-primary)',
              }}
            >
              <span className="flex items-center gap-2.5 truncate">
                <BarChart3 className="w-4 h-4 shrink-0" />
                <span className="truncate">Stats & Wrapped</span>
              </span>
            </AppLink>
          )}

          <AppLink
            to={sectionPath('account')}
            onClick={() => {
              setSection('account');
              onCloseMobile?.();
            }}
            className={navItemClass(section === 'account')}
            style={{
              backgroundColor: section === 'account' ? 'var(--accent-soft)' : 'transparent',
              color: section === 'account' ? 'var(--accent)' : 'var(--text-primary)',
            }}
          >
            <span className="flex items-center gap-2.5 truncate">
              <UserCheck className="w-4 h-4 shrink-0" />
              <span className="truncate">
                {account.connected && account.username ? `u/${account.username}` : 'Account & Sync'}
              </span>
            </span>
          </AppLink>

          <AppLink
            to={sectionPath('settings')}
            onClick={() => {
              setSection('settings');
              onCloseMobile?.();
            }}
            className={navItemClass(section === 'settings')}
            style={{
              backgroundColor: section === 'settings' ? 'var(--accent-soft)' : 'transparent',
              color: section === 'settings' ? 'var(--accent)' : 'var(--text-primary)',
            }}
          >
            <span className="flex items-center gap-2.5 truncate">
              <Settings className="w-4 h-4 shrink-0" />
              <span className="truncate">Settings</span>
            </span>
          </AppLink>

          {settings.enablePinLock && settings.pinHash && (
            <button
              type="button"
              onClick={() => {
                lockWithPin();
                onCloseMobile?.();
              }}
              className={navItemClass(false)}
              style={{ color: 'var(--text-secondary)' }}
            >
              <span className="flex items-center gap-2.5 truncate">
                <Lock className="w-4 h-4 shrink-0" />
                <span className="truncate">Lock App</span>
              </span>
            </button>
          )}
        </nav>

        {/* Core Reddit Feeds (Collapsible) */}
        <div>
          <div className="px-2 mb-1 flex items-center justify-between gap-1">
            <button
              type="button"
              onClick={() => toggleSection('redditFeeds')}
              aria-expanded={!collapsed.redditFeeds}
              data-testid="sidebar-toggle-redditFeeds"
              className="flex-1 flex items-center gap-1.5 px-1 py-1 rounded text-xs font-semibold hover:bg-[var(--bg-hover)] text-left"
              style={{ color: 'var(--text-muted)' }}
            >
              {collapsed.redditFeeds ? (
                <ChevronRight className="w-3.5 h-3.5 shrink-0" />
              ) : (
                <ChevronDown className="w-3.5 h-3.5 shrink-0" />
              )}
              <span>Reddit Feeds</span>
            </button>
            {account.connected && (
              <button
                type="button"
                onClick={() => syncAccount(true)}
                aria-label="Sync subscriptions from Reddit"
                title="Re-sync Reddit subscriptions"
                className="p-1 rounded hover:bg-[var(--bg-hover)]"
                style={{ color: 'var(--text-muted)' }}
              >
                <RefreshCw className={`w-3.5 h-3.5 ${syncingAccount ? 'animate-spin' : ''}`} />
              </button>
            )}
          </div>
          {!collapsed.redditFeeds && (
            <div className="space-y-0.5">
              {account.connected && (
                <AppLink
                  data-prefetch-feed="reddit-home"
                  to={feedPath('reddit-home')}
                  onClick={() => {
                    selectFeed('reddit-home');
                    onCloseMobile?.();
                  }}
                  className={navItemClass(
                    section === 'feed' && !activeSubreddit && activeFeedId === 'reddit-home',
                  )}
                  style={{
                    backgroundColor:
                      section === 'feed' && !activeSubreddit && activeFeedId === 'reddit-home'
                        ? 'var(--bg-elevated)'
                        : 'transparent',
                    color: 'var(--text-primary)',
                  }}
                >
                  <span className="flex items-center gap-2.5 truncate">
                    <Home className="w-3.5 h-3.5 shrink-0" style={{ color: 'var(--accent)' }} />
                    <span className="truncate">Reddit Home</span>
                  </span>
                  <span className="font-mono-tabular text-xs" style={{ color: 'var(--text-muted)' }}>
                    {account.subscribedSubs.length}
                  </span>
                </AppLink>
              )}

              <AppLink
                data-prefetch-feed="global-popular"
                to={feedPath('global-popular')}
                onClick={() => {
                  selectFeed('global-popular');
                  onCloseMobile?.();
                }}
                className={navItemClass(
                  section === 'feed' && !activeSubreddit && activeFeedId === 'global-popular',
                )}
                style={{
                  backgroundColor:
                    section === 'feed' && !activeSubreddit && activeFeedId === 'global-popular'
                      ? 'var(--bg-elevated)'
                      : 'transparent',
                  color: 'var(--text-primary)',
                }}
              >
                <span className="flex items-center gap-2.5 truncate">
                  <Flame className="w-3.5 h-3.5 shrink-0" style={{ color: 'var(--text-muted)' }} />
                  <span className="truncate">r/popular</span>
                </span>
              </AppLink>

              <AppLink
                data-prefetch-feed="global-all"
                to={feedPath('global-all')}
                onClick={() => {
                  selectFeed('global-all');
                  onCloseMobile?.();
                }}
                className={navItemClass(
                  section === 'feed' && !activeSubreddit && activeFeedId === 'global-all',
                )}
                style={{
                  backgroundColor:
                    section === 'feed' && !activeSubreddit && activeFeedId === 'global-all'
                      ? 'var(--bg-elevated)'
                      : 'transparent',
                  color: 'var(--text-primary)',
                }}
              >
                <span className="flex items-center gap-2.5 truncate">
                  <Compass className="w-3.5 h-3.5 shrink-0" style={{ color: 'var(--text-muted)' }} />
                  <span className="truncate">r/all</span>
                </span>
              </AppLink>
            </div>
          )}
        </div>

        {/* Feed Groups & Browse Several Feeds Together */}
        {allGroupableFeeds.length > 0 && (
          <div data-testid="sidebar-feed-groups-section">
            <div className="px-2 mb-1 flex items-center justify-between gap-1">
              <button
                type="button"
                onClick={() => toggleSection('feedGroups')}
                aria-expanded={!collapsed.feedGroups}
                data-testid="sidebar-toggle-feedGroups"
                className="flex-1 flex items-center gap-1.5 px-1 py-1 rounded text-xs font-semibold hover:bg-[var(--bg-hover)] text-left"
                style={{ color: 'var(--text-muted)' }}
              >
                {collapsed.feedGroups ? (
                  <ChevronRight className="w-3.5 h-3.5 shrink-0" />
                ) : (
                  <ChevronDown className="w-3.5 h-3.5 shrink-0" />
                )}
                <span>Groups</span>
                {feedGroups.length > 0 && (
                  <span className="font-mono-tabular text-[11px] ml-auto pr-1">
                    {feedGroups.length}
                  </span>
                )}
              </button>
              <button
                type="button"
                onClick={() => {
                  if (collapsed.feedGroups) toggleSection('feedGroups');
                  setCreatingGroup(false);
                  setPickingMulti((v) => !v);
                  setPickedFeedIds([]);
                }}
                aria-pressed={pickingMulti}
                aria-label="Browse multiple feeds together"
                title="Pick several feeds to browse together"
                data-testid="multi-browse-toggle-btn"
                className="p-1 rounded hover:bg-[var(--bg-hover)]"
                style={{ color: pickingMulti ? 'var(--accent)' : 'var(--text-secondary)' }}
              >
                <CheckSquare className="w-3.5 h-3.5" />
              </button>
              <button
                type="button"
                onClick={() => {
                  if (collapsed.feedGroups) toggleSection('feedGroups');
                  setPickingMulti(false);
                  setCreatingGroup((v) => !v);
                }}
                aria-label="Create feed group"
                title="Create feed group"
                data-testid="create-group-toggle-btn"
                className="p-1 rounded hover:bg-[var(--bg-hover)]"
                style={{ color: creatingGroup ? 'var(--accent)' : 'var(--text-secondary)' }}
              >
                <Plus className="w-3.5 h-3.5" />
              </button>
            </div>

            {!collapsed.feedGroups && (
              <div className="space-y-1">
                {/* Ad-hoc multi-browse picker */}
                {pickingMulti && (
                  <div
                    data-testid="multi-browse-picker"
                    className="mb-2 p-2.5 rounded-lg border space-y-2"
                    style={{
                      backgroundColor: 'var(--bg-elevated)',
                      borderColor: 'var(--border-strong)',
                    }}
                  >
                    <div className="text-[11px] font-semibold" style={{ color: 'var(--text-secondary)' }}>
                      Pick feeds to browse together
                    </div>
                    <div className="space-y-0.5 max-h-[160px] overflow-y-auto">
                      {allGroupableFeeds.map((f) => {
                        const checked = pickedFeedIds.includes(f.id);
                        return (
                          <button
                            key={f.id}
                            type="button"
                            onClick={() => togglePickedFeed(f.id)}
                            aria-pressed={checked}
                            data-testid={`multi-browse-option-${f.id}`}
                            className="w-full flex items-center gap-2 px-1.5 py-1 rounded text-xs text-left hover:bg-[var(--bg-hover)]"
                            style={{ color: checked ? 'var(--accent)' : 'var(--text-primary)' }}
                          >
                            {checked ? (
                              <CheckSquare className="w-3.5 h-3.5 shrink-0" />
                            ) : (
                              <Square className="w-3.5 h-3.5 shrink-0 opacity-60" />
                            )}
                            <span className="truncate flex-1">{f.name}</span>
                            <span className="font-mono-tabular text-[10.5px]" style={{ color: 'var(--text-muted)' }}>
                              {f.subreddits.length}
                            </span>
                          </button>
                        );
                      })}
                    </div>
                    <div className="flex items-center gap-1.5">
                      <button
                        type="button"
                        disabled={pickedFeedIds.length === 0}
                        onClick={() => {
                          browseMultipleFeeds(pickedFeedIds);
                          setPickingMulti(false);
                          setPickedFeedIds([]);
                          onCloseMobile?.();
                        }}
                        data-testid="multi-browse-go-btn"
                        className="flex-1 py-1.5 text-xs font-semibold rounded disabled:opacity-40"
                        style={{ backgroundColor: 'var(--accent)', color: 'var(--accent-fg)' }}
                      >
                        Browse ({pickedFeedIds.length})
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setPickingMulti(false);
                          setPickedFeedIds([]);
                        }}
                        className="px-2 py-1.5 text-xs rounded hover:bg-[var(--bg-hover)]"
                        style={{ color: 'var(--text-secondary)' }}
                      >
                        Cancel
                      </button>
                    </div>
                  </div>
                )}

                {/* Create new named group */}
                {creatingGroup && (
                  <form
                    onSubmit={handleCreateGroup}
                    data-testid="create-group-form"
                    className="mb-2 p-2.5 rounded-lg space-y-2 border"
                    style={{
                      backgroundColor: 'var(--bg-elevated)',
                      borderColor: 'var(--border-subtle)',
                    }}
                  >
                    <input
                      type="text"
                      value={newGroupName}
                      onChange={(e) => setNewGroupName(e.target.value)}
                      placeholder="Group name"
                      aria-label="New group name"
                      data-testid="new-group-name-input"
                      autoFocus
                      className="w-full px-2.5 py-1.5 text-xs rounded border bg-transparent"
                      style={{ borderColor: 'var(--border-strong)', color: 'var(--text-primary)' }}
                    />
                    <div className="space-y-0.5 max-h-[120px] overflow-y-auto">
                      {allGroupableFeeds.map((f) => {
                        const checked = newGroupFeedIds.includes(f.id);
                        return (
                          <button
                            key={f.id}
                            type="button"
                            onClick={() =>
                              setNewGroupFeedIds((prev) =>
                                prev.includes(f.id) ? prev.filter((id) => id !== f.id) : [...prev, f.id],
                              )
                            }
                            aria-pressed={checked}
                            className="w-full flex items-center gap-2 px-1.5 py-1 rounded text-xs text-left hover:bg-[var(--bg-hover)]"
                            style={{ color: checked ? 'var(--accent)' : 'var(--text-primary)' }}
                          >
                            {checked ? (
                              <CheckSquare className="w-3.5 h-3.5 shrink-0" />
                            ) : (
                              <Square className="w-3.5 h-3.5 shrink-0 opacity-60" />
                            )}
                            <span className="truncate flex-1">{f.name}</span>
                          </button>
                        );
                      })}
                    </div>
                    <div className="flex items-center gap-1.5">
                      <button
                        type="submit"
                        disabled={!newGroupName.trim()}
                        data-testid="create-group-submit-btn"
                        className="flex-1 py-1.5 text-xs font-semibold rounded disabled:opacity-40"
                        style={{ backgroundColor: 'var(--accent)', color: 'var(--accent-fg)' }}
                      >
                        Create group
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setCreatingGroup(false);
                          setNewGroupName('');
                          setNewGroupFeedIds([]);
                        }}
                        className="px-2.5 py-1.5 text-xs rounded hover:bg-[var(--bg-hover)]"
                        style={{ color: 'var(--text-secondary)' }}
                      >
                        Cancel
                      </button>
                    </div>
                  </form>
                )}

                {/* Existing Groups */}
                {feedGroups.map((group, idx) => {
                  const isActive = section === 'feed' && !activeSubreddit && activeFeedId === group.id;
                  const isGroupCollapsed = Boolean(collapsedGroups[group.id]);
                  const resolved = resolveMemberFeeds(group.feedIds, feeds);
                  const isRenaming = renamingGroupId === group.id;
                  const isEditingMembers = editingGroupMembersId === group.id;

                  return (
                    <div key={group.id} data-testid={`feed-group-${group.id}`} className="space-y-0.5">
                      {isRenaming ? (
                        <form
                          onSubmit={(e) => {
                            e.preventDefault();
                            if (!renameGroupText.trim()) return;
                            renameFeedGroup(group.id, renameGroupText);
                            setRenamingGroupId(null);
                          }}
                          className="flex items-center gap-1 px-2 py-1 rounded-lg border"
                          style={{ backgroundColor: 'var(--bg-elevated)', borderColor: 'var(--border-strong)' }}
                        >
                          <input
                            type="text"
                            value={renameGroupText}
                            onChange={(e) => setRenameGroupText(e.target.value)}
                            aria-label={`Rename group ${group.name}`}
                            autoFocus
                            className="flex-1 min-w-0 px-1.5 py-0.5 text-xs rounded bg-transparent focus:outline-none"
                            style={{ color: 'var(--text-primary)' }}
                          />
                          <button
                            type="submit"
                            aria-label="Save group name"
                            className="p-1 rounded hover:bg-[var(--bg-hover)]"
                            style={{ color: 'var(--accent)' }}
                          >
                            <Check className="w-3.5 h-3.5" />
                          </button>
                          <button
                            type="button"
                            onClick={() => setRenamingGroupId(null)}
                            aria-label="Cancel rename"
                            className="p-1 rounded hover:bg-[var(--bg-hover)]"
                            style={{ color: 'var(--text-muted)' }}
                          >
                            <X className="w-3.5 h-3.5" />
                          </button>
                        </form>
                      ) : (
                        <div className="flex items-center gap-0.5">
                          <button
                            type="button"
                            onClick={() => toggleGroupCollapsed(group.id)}
                            aria-expanded={!isGroupCollapsed}
                            aria-label={`${isGroupCollapsed ? 'Expand' : 'Collapse'} group ${group.name}`}
                            className="p-1 rounded hover:bg-[var(--bg-hover)] shrink-0"
                            style={{ color: 'var(--text-muted)' }}
                          >
                            {isGroupCollapsed ? (
                              <ChevronRight className="w-3.5 h-3.5" />
                            ) : (
                              <ChevronDown className="w-3.5 h-3.5" />
                            )}
                          </button>
                          <AppLink
                            data-prefetch-feed={group.id}
                            to={feedPath(group.id)}
                            onClick={() => {
                              selectFeed(group.id);
                              onCloseMobile?.();
                            }}
                            className={`flex-1 min-w-0 flex items-center justify-between gap-1.5 px-2 min-h-[36px] rounded-[var(--radius-control)] text-[13px] font-medium transition-colors text-left ${
                              isActive ? 'font-semibold' : 'hover:bg-[var(--bg-hover)]'
                            }`}
                            style={{
                              backgroundColor: isActive ? 'var(--bg-elevated)' : 'transparent',
                              color: isActive ? 'var(--accent)' : 'var(--text-primary)',
                            }}
                          >
                            <span className="flex items-center gap-2 truncate">
                              <Folder className="w-3.5 h-3.5 shrink-0" style={{ color: 'var(--accent)' }} />
                              <span className="truncate">{group.name}</span>
                            </span>
                            <span className="font-mono-tabular text-[11px] shrink-0" style={{ color: 'var(--text-muted)' }}>
                              {resolved.subreddits.length}
                            </span>
                          </AppLink>
                          <button
                            type="button"
                            onClick={() => setEditingGroupMembersId(isEditingMembers ? null : group.id)}
                            aria-label={`Manage feeds in ${group.name}`}
                            title="Add or remove feeds in group"
                            className="p-1 rounded hover:bg-[var(--bg-hover)] opacity-70 hover:opacity-100 focus:opacity-100 shrink-0"
                            style={{ color: isEditingMembers ? 'var(--accent)' : 'var(--text-muted)' }}
                          >
                            <ListPlus className="w-3.5 h-3.5" />
                          </button>
                          {feedGroups.length > 1 && (
                            <>
                              <button
                                type="button"
                                disabled={idx === 0}
                                onClick={() => reorderFeedGroups(idx, idx - 1)}
                                aria-label={`Move ${group.name} up`}
                                title="Move group up"
                                className="p-1 rounded hover:bg-[var(--bg-hover)] opacity-70 hover:opacity-100 disabled:opacity-25 shrink-0"
                                style={{ color: 'var(--text-muted)' }}
                              >
                                <ArrowUp className="w-3 h-3" />
                              </button>
                              <button
                                type="button"
                                disabled={idx === feedGroups.length - 1}
                                onClick={() => reorderFeedGroups(idx, idx + 1)}
                                aria-label={`Move ${group.name} down`}
                                title="Move group down"
                                className="p-1 rounded hover:bg-[var(--bg-hover)] opacity-70 hover:opacity-100 disabled:opacity-25 shrink-0"
                                style={{ color: 'var(--text-muted)' }}
                              >
                                <ArrowDown className="w-3 h-3" />
                              </button>
                            </>
                          )}
                          <button
                            type="button"
                            onClick={() => {
                              setRenamingGroupId(group.id);
                              setRenameGroupText(group.name);
                            }}
                            aria-label={`Rename group ${group.name}`}
                            title={`Rename ${group.name}`}
                            className="p-1 rounded hover:bg-[var(--bg-hover)] opacity-70 hover:opacity-100 focus:opacity-100 shrink-0"
                            style={{ color: 'var(--text-muted)' }}
                          >
                            <Pencil className="w-3 h-3" />
                          </button>
                          <button
                            type="button"
                            onClick={() => deleteFeedGroup(group.id)}
                            aria-label={`Delete group ${group.name}`}
                            title="Delete group (keeps its feeds)"
                            className="p-1 rounded hover:bg-[var(--bg-hover)] opacity-70 hover:opacity-100 focus:opacity-100 shrink-0"
                            style={{ color: 'var(--text-muted)' }}
                          >
                            <Trash2 className="w-3 h-3" />
                          </button>
                        </div>
                      )}

                      {/* Inline member picker for this group */}
                      {isEditingMembers && (
                        <div
                          className="ml-4 p-2 rounded-lg border space-y-1"
                          style={{ backgroundColor: 'var(--bg-elevated)', borderColor: 'var(--border-subtle)' }}
                        >
                          <div className="flex items-center justify-between text-[11px]" style={{ color: 'var(--text-muted)' }}>
                            <span>Feeds in {group.name}</span>
                            <button
                              type="button"
                              onClick={() => setEditingGroupMembersId(null)}
                              className="hover:underline"
                              style={{ color: 'var(--accent)' }}
                            >
                              Done
                            </button>
                          </div>
                          <div className="space-y-0.5 max-h-[150px] overflow-y-auto">
                            {allGroupableFeeds.map((f) => {
                              const inGroup = group.feedIds.includes(f.id);
                              return (
                                <button
                                  key={f.id}
                                  type="button"
                                  onClick={() => toggleFeedInGroup(group.id, f.id)}
                                  aria-pressed={inGroup}
                                  className="w-full flex items-center gap-2 px-1.5 py-1 rounded text-xs text-left hover:bg-[var(--bg-hover)]"
                                  style={{ color: inGroup ? 'var(--accent)' : 'var(--text-primary)' }}
                                >
                                  {inGroup ? (
                                    <CheckSquare className="w-3.5 h-3.5 shrink-0" />
                                  ) : (
                                    <Square className="w-3.5 h-3.5 shrink-0 opacity-60" />
                                  )}
                                  <span className="truncate flex-1">{f.name}</span>
                                </button>
                              );
                            })}
                          </div>
                        </div>
                      )}

                      {/* Expanded member feeds inside this group */}
                      {!isGroupCollapsed && resolved.resolvedFeeds.length > 0 && (
                        <div className="ml-4 pl-2 border-l space-y-0.5" style={{ borderColor: 'var(--border-subtle)' }}>
                          {resolved.resolvedFeeds.map((feed) => {
                            const memberActive =
                              section === 'feed' && !activeSubreddit && activeFeedId === feed.id;
                            return (
                              <div key={feed.id} className="flex items-center gap-0.5">
                                <AppLink
                                  data-prefetch-feed={feed.id}
                                  to={feedPath(feed.id)}
                                  onClick={() => {
                                    selectFeed(feed.id);
                                    onCloseMobile?.();
                                  }}
                                  className={`flex-1 min-w-0 flex items-center justify-between gap-2 px-2.5 min-h-[34px] rounded-[var(--radius-control)] text-[12.5px] font-medium transition-colors text-left ${
                                    memberActive ? 'font-semibold' : 'hover:bg-[var(--bg-hover)]'
                                  }`}
                                  style={{
                                    backgroundColor: memberActive ? 'var(--bg-elevated)' : 'transparent',
                                    color: 'var(--text-primary)',
                                  }}
                                >
                                  <span className="flex items-center gap-2 truncate">
                                    {feed.kind === 'multi' ? (
                                      <Layers className="w-3 h-3 shrink-0" style={{ color: 'var(--text-muted)' }} />
                                    ) : (
                                      <FolderPlus className="w-3 h-3 shrink-0" style={{ color: 'var(--text-muted)' }} />
                                    )}
                                    <span className="truncate">{feed.name}</span>
                                  </span>
                                  <span className="font-mono-tabular text-[11px] shrink-0" style={{ color: 'var(--text-muted)' }}>
                                    {feed.subreddits.length}
                                  </span>
                                </AppLink>
                                <button
                                  type="button"
                                  onClick={() => toggleFeedInGroup(group.id, feed.id)}
                                  aria-label={`Remove ${feed.name} from ${group.name}`}
                                  title={`Move ${feed.name} out of ${group.name}`}
                                  className="p-1 rounded hover:bg-[var(--bg-hover)] opacity-70 hover:opacity-100 focus:opacity-100 shrink-0"
                                  style={{ color: 'var(--text-muted)' }}
                                >
                                  <X className="w-3 h-3" />
                                </button>
                              </div>
                            );
                          })}
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        )}

        {/* Synced Multireddits (Collapsible, ungrouped) */}
        {ungroupedMultiFeeds.length > 0 && (
          <div>
            <div className="px-2 mb-1 flex items-center justify-between gap-1">
              <button
                type="button"
                onClick={() => toggleSection('multireddits')}
                aria-expanded={!collapsed.multireddits}
                data-testid="sidebar-toggle-multireddits"
                className="flex-1 flex items-center gap-1.5 px-1 py-1 rounded text-xs font-semibold hover:bg-[var(--bg-hover)] text-left"
                style={{ color: 'var(--text-muted)' }}
              >
                {collapsed.multireddits ? (
                  <ChevronRight className="w-3.5 h-3.5 shrink-0" />
                ) : (
                  <ChevronDown className="w-3.5 h-3.5 shrink-0" />
                )}
                <span>Multireddits</span>
              </button>
              <span className="font-mono-tabular text-xs pr-1" style={{ color: 'var(--text-muted)' }}>
                {ungroupedMultiFeeds.length}
              </span>
            </div>
            {!collapsed.multireddits && (
              <div className="space-y-0.5">
                {!account.connected && (
                  <p className="px-3 py-1 text-[11px] leading-snug" style={{ color: 'var(--text-muted)' }}>
                    Connect Reddit to rename or delete synced multireddits.
                  </p>
                )}
                {ungroupedMultiFeeds.map((feed) => {
                  const isActive =
                    section === 'feed' && !activeSubreddit && activeFeedId === feed.id;
                  const isRenaming = renamingFeedId === feed.id;
                  const isConfirmingDelete = confirmDeleteFeedId === feed.id;
                  const multiLocked = !account.connected;
                  return (
                    <div key={feed.id} className="space-y-1">
                      {isRenaming ? (
                        <form
                          onSubmit={(e) => void handleRenameFeed(e, feed.id)}
                          className="flex items-center gap-1 px-2 py-1 rounded-lg border"
                          style={{ backgroundColor: 'var(--bg-elevated)', borderColor: 'var(--border-strong)' }}
                        >
                          <input
                            type="text"
                            value={renameFeedText}
                            onChange={(e) => setRenameFeedText(e.target.value)}
                            aria-label={`Rename multireddit ${feed.name}`}
                            data-testid={`rename-feed-input-${feed.id}`}
                            autoFocus
                            className="flex-1 min-w-0 px-1.5 py-0.5 text-xs rounded bg-transparent focus:outline-none"
                            style={{ color: 'var(--text-primary)' }}
                          />
                          <button
                            type="submit"
                            aria-label="Save rename"
                            className="min-h-[28px] min-w-[28px] flex items-center justify-center rounded hover:bg-[var(--bg-hover)]"
                            style={{ color: 'var(--accent)' }}
                          >
                            <Check className="w-3.5 h-3.5" />
                          </button>
                          <button
                            type="button"
                            onClick={() => setRenamingFeedId(null)}
                            aria-label="Cancel rename"
                            className="min-h-[28px] min-w-[28px] flex items-center justify-center rounded hover:bg-[var(--bg-hover)]"
                            style={{ color: 'var(--text-muted)' }}
                          >
                            <X className="w-3.5 h-3.5" />
                          </button>
                        </form>
                      ) : (
                        <div className="flex items-center gap-0.5">
                          <AppLink
                            data-prefetch-feed={feed.id}
                            to={feedPath(feed.id)}
                            onClick={() => {
                              selectFeed(feed.id);
                              onCloseMobile?.();
                            }}
                            className={navItemClass(isActive)}
                            style={{
                              backgroundColor: isActive ? 'var(--bg-elevated)' : 'transparent',
                              color: 'var(--text-primary)',
                            }}
                          >
                            <span className="flex items-center gap-2.5 truncate">
                              <Layers className="w-3.5 h-3.5 shrink-0" style={{ color: 'var(--text-muted)' }} />
                              <span className="truncate">{feed.name}</span>
                            </span>
                            <span
                              className="font-mono-tabular text-xs shrink-0"
                              style={{ color: 'var(--text-muted)' }}
                            >
                              {feed.subreddits.length}
                            </span>
                          </AppLink>
                          <button
                            type="button"
                            disabled={multiLocked}
                            onClick={() => startRenameFeed(feed.id, feed.name)}
                            aria-label={`Rename multireddit ${feed.name}`}
                            title={
                              multiLocked
                                ? 'Connect Reddit to rename synced multireddits'
                                : `Rename ${feed.name}`
                            }
                            data-testid={`rename-feed-btn-${feed.id}`}
                            className="p-1.5 rounded hover:bg-[var(--bg-hover)] opacity-70 hover:opacity-100 focus:opacity-100 disabled:opacity-30 shrink-0"
                            style={{ color: 'var(--text-muted)' }}
                          >
                            <Pencil className="w-3.5 h-3.5" />
                          </button>
                          <button
                            type="button"
                            disabled={multiLocked}
                            onClick={() => {
                              setRenamingFeedId(null);
                              setConfirmDeleteFeedId(isConfirmingDelete ? null : feed.id);
                            }}
                            aria-label={`Delete multireddit ${feed.name}`}
                            title={
                              multiLocked
                                ? 'Connect Reddit to delete synced multireddits'
                                : `Delete ${feed.name}`
                            }
                            data-testid={`delete-feed-btn-${feed.id}`}
                            className="p-1.5 rounded hover:bg-[var(--bg-hover)] opacity-70 hover:opacity-100 focus:opacity-100 disabled:opacity-30 shrink-0"
                            style={{ color: 'var(--text-muted)' }}
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      )}
                      {isConfirmingDelete && (
                        <div
                          data-testid={`confirm-delete-multi-${feed.id}`}
                          className="mx-1 p-2 rounded-lg border text-[11.5px] space-y-2"
                          style={{
                            backgroundColor: 'var(--bg-elevated)',
                            borderColor: 'var(--border-strong)',
                            color: 'var(--text-secondary)',
                          }}
                        >
                          <p>
                            Delete <strong style={{ color: 'var(--text-primary)' }}>{feed.name}</strong>? This will also delete it from your Reddit account.
                          </p>
                          <div className="flex items-center gap-1.5">
                            <button
                              type="button"
                              onClick={() => {
                                setConfirmDeleteFeedId(null);
                                void deleteCustomFeed(feed.id);
                              }}
                              data-testid={`confirm-delete-multi-yes-${feed.id}`}
                              className="px-2.5 py-1 rounded text-xs font-semibold"
                              style={{ backgroundColor: '#DC2626', color: '#FFFFFF' }}
                            >
                              Delete from Reddit
                            </button>
                            <button
                              type="button"
                              onClick={() => setConfirmDeleteFeedId(null)}
                              className="px-2.5 py-1 rounded text-xs hover:bg-[var(--bg-hover)]"
                              style={{ color: 'var(--text-secondary)' }}
                            >
                              Cancel
                            </button>
                          </div>
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        )}

        {/* Custom Balanced Feeds (Collapsible) */}
        <div>
          <div className="px-2 mb-1 flex items-center justify-between gap-1">
            <button
              type="button"
              onClick={() => toggleSection('equalizedFeeds')}
              aria-expanded={!collapsed.equalizedFeeds}
              data-testid="sidebar-toggle-equalizedFeeds"
              className="flex-1 flex items-center gap-1.5 px-1 py-1 rounded text-xs font-semibold hover:bg-[var(--bg-hover)] text-left"
              style={{ color: 'var(--text-muted)' }}
            >
              {collapsed.equalizedFeeds ? (
                <ChevronRight className="w-3.5 h-3.5 shrink-0" />
              ) : (
                <ChevronDown className="w-3.5 h-3.5 shrink-0" />
              )}
              <span>Equalized Feeds</span>
              <span className="font-mono-tabular text-[11px] ml-auto pr-1">
                {ungroupedCustomFeeds.length}
              </span>
            </button>
            <button
              type="button"
              onClick={() => {
                if (collapsed.equalizedFeeds) toggleSection('equalizedFeeds');
                setCreating((v) => !v);
              }}
              aria-label="Create custom equalized feed"
              className="p-1 rounded hover:bg-[var(--bg-hover)]"
              style={{ color: 'var(--text-secondary)' }}
            >
              <Plus className="w-3.5 h-3.5" />
            </button>
          </div>

          {!collapsed.equalizedFeeds && (
            <>
              {creating && (
                <form
                  onSubmit={handleCreate}
                  className="mb-2 p-2.5 rounded-lg space-y-2 border"
                  style={{
                    backgroundColor: 'var(--bg-elevated)',
                    borderColor: 'var(--border-subtle)',
                  }}
                >
                  <input
                    type="text"
                    value={newName}
                    onChange={(e) => setNewName(e.target.value)}
                    placeholder="Feed name"
                    aria-label="New feed name"
                    className="w-full px-2.5 py-1.5 text-xs rounded border bg-transparent"
                    style={{
                      borderColor: 'var(--border-strong)',
                      color: 'var(--text-primary)',
                    }}
                  />
                  <input
                    type="text"
                    value={newSubs}
                    onChange={(e) => setNewSubs(e.target.value)}
                    placeholder="Subreddits: analog, space, comics"
                    aria-label="Subreddits comma separated"
                    className="w-full px-2.5 py-1.5 text-xs rounded border bg-transparent"
                    style={{
                      borderColor: 'var(--border-strong)',
                      color: 'var(--text-primary)',
                    }}
                  />
                  <div className="flex items-center gap-1.5">
                    <button
                      type="submit"
                      className="flex-1 py-1.5 text-xs font-medium rounded"
                      style={{
                        backgroundColor: 'var(--accent)',
                        color: 'var(--accent-fg)',
                      }}
                    >
                      Create
                    </button>
                    <button
                      type="button"
                      onClick={() => setCreating(false)}
                      className="px-2.5 py-1.5 text-xs rounded hover:bg-[var(--bg-hover)]"
                      style={{ color: 'var(--text-secondary)' }}
                    >
                      Cancel
                    </button>
                  </div>
                </form>
              )}

              <div className="space-y-0.5">
                {ungroupedCustomFeeds.map((feed) => {
                  const isActive = section === 'feed' && !activeSubreddit && activeFeedId === feed.id;
                  const isRenaming = renamingFeedId === feed.id;
                  return (
                    <div key={feed.id} className="flex items-center gap-0.5">
                      {isRenaming ? (
                        <form
                          onSubmit={(e) => void handleRenameFeed(e, feed.id)}
                          className="flex-1 flex items-center gap-1 px-2 py-1 rounded-lg border"
                          style={{ backgroundColor: 'var(--bg-elevated)', borderColor: 'var(--border-strong)' }}
                        >
                          <input
                            type="text"
                            value={renameFeedText}
                            onChange={(e) => setRenameFeedText(e.target.value)}
                            aria-label={`Rename feed ${feed.name}`}
                            data-testid={`rename-feed-input-${feed.id}`}
                            autoFocus
                            className="flex-1 min-w-0 px-1.5 py-0.5 text-xs rounded bg-transparent focus:outline-none"
                            style={{ color: 'var(--text-primary)' }}
                          />
                          <button
                            type="submit"
                            aria-label="Save rename"
                            className="min-h-[28px] min-w-[28px] flex items-center justify-center rounded hover:bg-[var(--bg-hover)]"
                            style={{ color: 'var(--accent)' }}
                          >
                            <Check className="w-3.5 h-3.5" />
                          </button>
                          <button
                            type="button"
                            onClick={() => setRenamingFeedId(null)}
                            aria-label="Cancel rename"
                            className="min-h-[28px] min-w-[28px] flex items-center justify-center rounded hover:bg-[var(--bg-hover)]"
                            style={{ color: 'var(--text-muted)' }}
                          >
                            <X className="w-3.5 h-3.5" />
                          </button>
                        </form>
                      ) : (
                        <>
                          <AppLink
                            data-prefetch-feed={feed.id}
                            to={feedPath(feed.id)}
                            onClick={() => {
                              selectFeed(feed.id);
                              onCloseMobile?.();
                            }}
                            className={navItemClass(isActive)}
                            style={{
                              backgroundColor: isActive ? 'var(--bg-elevated)' : 'transparent',
                              color: 'var(--text-primary)',
                            }}
                          >
                            <span className="flex items-center gap-2.5 truncate">
                              <FolderPlus
                                className="w-3.5 h-3.5 shrink-0"
                                style={{ color: isActive ? 'var(--accent)' : 'var(--text-muted)' }}
                              />
                              <span className="truncate">{feed.name}</span>
                            </span>
                            <span
                              className="font-mono-tabular text-xs shrink-0"
                              style={{ color: 'var(--text-muted)' }}
                            >
                              {feed.subreddits.length}
                            </span>
                          </AppLink>
                          <button
                            type="button"
                            onClick={() => startRenameFeed(feed.id, feed.name)}
                            aria-label={`Rename feed ${feed.name}`}
                            title={`Rename ${feed.name}`}
                            data-testid={`rename-feed-btn-${feed.id}`}
                            className="p-1.5 rounded hover:bg-[var(--bg-hover)] opacity-70 hover:opacity-100 focus:opacity-100 shrink-0"
                            style={{ color: 'var(--text-muted)' }}
                          >
                            <Pencil className="w-3.5 h-3.5" />
                          </button>
                          <button
                            type="button"
                            onClick={() => void deleteCustomFeed(feed.id)}
                            aria-label={`Delete feed ${feed.name}`}
                            title={`Delete ${feed.name}`}
                            data-testid={`delete-feed-btn-${feed.id}`}
                            className="p-1.5 rounded hover:bg-[var(--bg-hover)] opacity-70 hover:opacity-100 focus:opacity-100 shrink-0"
                            style={{ color: 'var(--text-muted)' }}
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </>
                      )}
                    </div>
                  );
                })}
              </div>
            </>
          )}
        </div>

        {/* Saved Mixes (refreshing similarity feeds) */}
        {savedMixes.length > 0 && (
          <div data-testid="sidebar-saved-mixes-section">
            <div className="px-2 mb-1 flex items-center justify-between gap-1">
              <button
                type="button"
                onClick={() => toggleSection('savedMixes')}
                aria-expanded={!collapsed.savedMixes}
                data-testid="sidebar-toggle-savedMixes"
                className="flex-1 flex items-center gap-1.5 px-1 py-1 rounded text-xs font-semibold hover:bg-[var(--bg-hover)] text-left"
                style={{ color: 'var(--text-muted)' }}
              >
                {collapsed.savedMixes ? (
                  <ChevronRight className="w-3.5 h-3.5 shrink-0" />
                ) : (
                  <ChevronDown className="w-3.5 h-3.5 shrink-0" />
                )}
                <span>Saved Mixes</span>
                <span className="font-mono-tabular text-[11px] ml-auto pr-1">
                  {savedMixes.length}
                </span>
              </button>
            </div>
            {!collapsed.savedMixes && (
              <div className="space-y-0.5 max-h-[200px] overflow-y-auto pr-0.5">
                {savedMixes.map((mix) => {
                  const active = section === 'foryou' && suggest.activeMixId === mix.id;
                  return (
                    <div
                      key={mix.id}
                      className="group flex items-center gap-1 rounded-lg hover:bg-[var(--bg-hover)]"
                      style={active ? { backgroundColor: 'var(--bg-hover)' } : undefined}
                    >
                      <button
                        type="button"
                        onClick={() => {
                          openSavedMix(mix.id);
                          onCloseMobile?.();
                        }}
                        className="flex-1 min-w-0 flex items-center gap-2 px-3 py-1.5 text-xs font-medium text-left truncate"
                        style={{ color: active ? 'var(--accent)' : 'var(--text-primary)' }}
                      >
                        <Sparkles className="w-3.5 h-3.5 shrink-0" style={{ color: 'var(--accent)' }} />
                        <span className="truncate">{mix.name}</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => deleteSavedMix(mix.id)}
                        aria-label={`Delete saved mix ${mix.name}`}
                        className="p-1.5 mr-1 rounded opacity-0 group-hover:opacity-100 focus:opacity-100 hover:bg-[var(--bg-elevated)]"
                        style={{ color: 'var(--text-muted)' }}
                      >
                        <Trash2 className="w-3 h-3" />
                      </button>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        )}

        {/* Saved Searches (Unintrusive, collapsible section) */}
        <div data-testid="sidebar-saved-searches-section">
          <div className="px-2 mb-1 flex items-center justify-between gap-1">
            <button
              type="button"
              onClick={() => toggleSection('savedSearches')}
              aria-expanded={!collapsed.savedSearches}
              data-testid="sidebar-toggle-savedSearches"
              className="flex-1 flex items-center gap-1.5 px-1 py-1 rounded text-xs font-semibold hover:bg-[var(--bg-hover)] text-left"
              style={{ color: 'var(--text-muted)' }}
            >
              {collapsed.savedSearches ? (
                <ChevronRight className="w-3.5 h-3.5 shrink-0" />
              ) : (
                <ChevronDown className="w-3.5 h-3.5 shrink-0" />
              )}
              <span>Saved Searches</span>
              <span className="font-mono-tabular text-[11px] ml-auto pr-1">
                {savedSearches.length}
              </span>
            </button>
          </div>

          {!collapsed.savedSearches && (
            <div className="space-y-0.5">
              {savedSearches.length === 0 ? (
                <div className="px-3 py-1.5 text-[11px]" style={{ color: 'var(--text-muted)' }}>
                  Save any search from search results, or right-click / hold a recent search.
                </div>
              ) : (
                <div className="space-y-0.5 max-h-[210px] overflow-y-auto pr-0.5">
                  {savedSearches.map((entry) => (
                    <div
                      key={entry.id}
                      onContextMenu={(e) => {
                        e.preventDefault();
                        removeSavedSearch(entry.id);
                      }}
                      className="group flex items-center gap-1 rounded-lg hover:bg-[var(--bg-hover)]"
                    >
                      <button
                        type="button"
                        onClick={() => {
                          void runSavedSearch(entry);
                          onCloseMobile?.();
                        }}
                        title={`Run "${entry.query}" (${formatSavedSearchScopeBadge(entry)}) · Right-click to remove`}
                        className="flex-1 min-w-0 flex items-center justify-between gap-2 px-3 py-1.5 text-left text-[12.5px]"
                        style={{ color: 'var(--text-primary)' }}
                      >
                        <span className="flex items-center gap-2 min-w-0">
                          <Search className="w-3 h-3 shrink-0" style={{ color: 'var(--accent)' }} />
                          <span className="truncate">{entry.query}</span>
                        </span>
                        <span
                          className="text-[10px] font-mono-tabular shrink-0 max-w-[82px] truncate"
                          style={{ color: 'var(--text-muted)' }}
                        >
                          {formatSavedSearchScopeBadge(entry)}
                        </span>
                      </button>
                      <button
                        type="button"
                        onClick={() => removeSavedSearch(entry.id)}
                        aria-label={`Remove saved search ${entry.query}`}
                        className="opacity-0 group-hover:opacity-100 focus:opacity-100 p-1.5 mr-0.5 rounded hover:bg-[var(--bg-elevated)] transition-opacity"
                        style={{ color: 'var(--text-muted)' }}
                      >
                        <X className="w-3 h-3" />
                      </button>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}
        </div>

        {/* Subscribed Subreddits (Collapsible, underneath Multireddits & Feeds) */}
        <div data-testid="sidebar-subscribed-section">
          <div className="px-2 mb-1 flex items-center justify-between gap-1">
            <button
              type="button"
              onClick={() => toggleSection('subscribedSubs')}
              aria-expanded={!collapsed.subscribedSubs}
              data-testid="sidebar-toggle-subscribedSubs"
              className="flex-1 flex items-center gap-1.5 px-1 py-1 rounded text-xs font-semibold hover:bg-[var(--bg-hover)] text-left"
              style={{ color: 'var(--text-muted)' }}
            >
              {collapsed.subscribedSubs ? (
                <ChevronRight className="w-3.5 h-3.5 shrink-0" />
              ) : (
                <ChevronDown className="w-3.5 h-3.5 shrink-0" />
              )}
              <span>Subscribed Subreddits</span>
              <span className="font-mono-tabular text-[11px] ml-auto pr-1">
                {account.subscribedSubs.length}
              </span>
            </button>
          </div>

          {!collapsed.subscribedSubs && (
            <div className="space-y-1">
              {account.subscribedSubs.length > 8 && (
                <div
                  className="mx-2 flex items-center gap-1.5 px-2 py-1 rounded-lg border"
                  style={{
                    backgroundColor: 'var(--bg-elevated)',
                    borderColor: 'var(--border-subtle)',
                  }}
                >
                  <Search className="w-3 h-3 shrink-0" style={{ color: 'var(--text-muted)' }} />
                  <input
                    type="text"
                    value={subFilterQuery}
                    onChange={(e) => setSubFilterQuery(e.target.value)}
                    placeholder="Filter subreddits..."
                    aria-label="Filter subscribed subreddits"
                    className="w-full min-w-0 bg-transparent text-[11.5px] focus:outline-none"
                    style={{ color: 'var(--text-primary)' }}
                  />
                </div>
              )}

              {account.subscribedSubs.length === 0 ? (
                <AppLink
                  to={sectionPath('account')}
                  onClick={() => {
                    setSection('account');
                    onCloseMobile?.();
                  }}
                  className="w-full block px-3 py-2 text-left text-[11.5px] rounded-lg hover:bg-[var(--bg-hover)]"
                  style={{ color: 'var(--text-muted)' }}
                >
                  {account.connected
                    ? 'No subscribed subreddits yet.'
                    : 'Sign in with Reddit to see your subscribed subreddits.'}
                </AppLink>
              ) : (
                <div className="space-y-0.5 max-h-[280px] overflow-y-auto pr-0.5">
                  {filteredSubscribedSubs.map((sub) => {
                    const isActive =
                      section === 'feed' &&
                      activeSubreddit?.toLowerCase() === sub.toLowerCase();
                    return (
                      <AppLink
                        key={sub}
                        data-prefetch-sub={sub}
                        to={subPath(sub)}
                        onClick={() => {
                          openSubreddit(sub);
                          onCloseMobile?.();
                        }}
                        className={navItemClass(isActive)}
                        style={{
                          backgroundColor: isActive ? 'var(--bg-elevated)' : 'transparent',
                          color: isActive ? 'var(--accent)' : 'var(--text-primary)',
                        }}
                      >
                        <span className="flex items-center gap-2 truncate">
                          <Hash className="w-3 h-3 shrink-0" style={{ color: 'var(--text-muted)' }} />
                          <span className="truncate text-[13px]">r/{sub}</span>
                        </span>
                      </AppLink>
                    );
                  })}
                  {filteredSubscribedSubs.length === 0 && (
                    <div className="px-3 py-1.5 text-[11.5px]" style={{ color: 'var(--text-muted)' }}>
                      No matching subreddits.
                    </div>
                  )}
                </div>
              )}
            </div>
          )}
        </div>

        {/* Users I'm Following (Collapsible, right underneath Subscribed Subreddits) */}
        <div data-testid="sidebar-followed-users-section">
          <div className="px-2 mb-1 flex items-center justify-between gap-1">
            <button
              type="button"
              onClick={() => toggleSection('followedUsers')}
              aria-expanded={!collapsed.followedUsers}
              data-testid="sidebar-toggle-followedUsers"
              className="flex-1 flex items-center gap-1.5 px-1 py-1 rounded text-xs font-semibold hover:bg-[var(--bg-hover)] text-left"
              style={{ color: 'var(--text-muted)' }}
            >
              {collapsed.followedUsers ? (
                <ChevronRight className="w-3.5 h-3.5 shrink-0" />
              ) : (
                <ChevronDown className="w-3.5 h-3.5 shrink-0" />
              )}
              <span>Users I’m Following</span>
              <span className="font-mono-tabular text-[11px] ml-auto pr-1">
                {followedUsers.length}
              </span>
            </button>
          </div>

          {!collapsed.followedUsers && (
            <div className="space-y-1">
              {followedUsers.length > 8 && (
                <div
                  className="mx-2 flex items-center gap-1.5 px-2 py-1 rounded-lg border"
                  style={{
                    backgroundColor: 'var(--bg-elevated)',
                    borderColor: 'var(--border-subtle)',
                  }}
                >
                  <Search className="w-3 h-3 shrink-0" style={{ color: 'var(--text-muted)' }} />
                  <input
                    type="text"
                    value={userFilterQuery}
                    onChange={(e) => setUserFilterQuery(e.target.value)}
                    placeholder="Filter followed users..."
                    aria-label="Filter followed users"
                    className="w-full min-w-0 bg-transparent text-[11.5px] focus:outline-none"
                    style={{ color: 'var(--text-primary)' }}
                  />
                </div>
              )}

              {followedUsers.length === 0 ? (
                <div className="px-3 py-2 text-[11.5px]" style={{ color: 'var(--text-muted)' }}>
                  Follow any creator from their profile or sign in to sync Reddit follows.
                </div>
              ) : (
                <div className="space-y-0.5 max-h-[240px] overflow-y-auto pr-0.5">
                  {filteredFollowedUsers.map((uname) => {
                    const isActive =
                      section === 'user' &&
                      activeUserPage?.toLowerCase() === uname.toLowerCase();
                    return (
                      <AppLink
                        key={uname}
                        to={userPath(uname)}
                        onClick={() => {
                          expandUserProfileToPage(uname);
                          onCloseMobile?.();
                        }}
                        className={navItemClass(isActive)}
                        style={{
                          backgroundColor: isActive ? 'var(--bg-elevated)' : 'transparent',
                          color: isActive ? 'var(--accent)' : 'var(--text-primary)',
                        }}
                      >
                        <span className="flex items-center gap-2 truncate">
                          <User className="w-3.5 h-3.5 shrink-0" style={{ color: 'var(--text-muted)' }} />
                          <span className="truncate text-[13px]">u/{uname}</span>
                        </span>
                      </AppLink>
                    );
                  })}
                  {filteredFollowedUsers.length === 0 && (
                    <div className="px-3 py-1.5 text-[11.5px]" style={{ color: 'var(--text-muted)' }}>
                      No matching users.
                    </div>
                  )}
                </div>
              )}
            </div>
          )}
        </div>
      </div>

      {/* Android APK & Account Footer */}
      <div
        className="px-3 py-2.5 border-t space-y-2 shrink-0"
        style={{
          borderColor: 'var(--border-subtle)',
          color: 'var(--text-secondary)',
        }}
      >
        {!isNativeCapacitor() && (
          <div className="flex items-center gap-1.5">
            <AppLink
              to={sectionPath('account')}
              onClick={() => {
                setSection('account');
                onCloseMobile?.();
              }}
              className="flex-1 px-2.5 py-2 rounded-lg text-xs font-semibold flex items-center justify-center gap-1.5 transition-opacity hover:opacity-90"
              style={{
                backgroundColor: 'var(--accent-soft)',
                color: 'var(--accent)',
              }}
            >
              <Smartphone className="w-3.5 h-3.5 shrink-0" />
              <span>Download Android APK</span>
            </AppLink>
          </div>
        )}
        {!isNativeCapacitor() && <PWAInstallButton compact />}
        <div className="text-xs flex items-center justify-between gap-2">
          <AppLink
            to={sectionPath('account')}
            onClick={() => {
              setSection('account');
              onCloseMobile?.();
            }}
            className="truncate hover:underline text-left"
          >
            {account.connected && account.username
              ? `Synced · u/${account.username}`
              : 'Connect Reddit Account'}
          </AppLink>
          <span className="font-mono-tabular text-[11px] shrink-0" style={{ color: 'var(--text-muted)' }}>
            {account.connected ? 'OAuth' : 'Guest'}
          </span>
        </div>
      </div>
    </aside>
  );
}
