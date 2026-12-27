import React, { useMemo, useState } from 'react';
import {
  BarChart3,
  Bookmark,
  ChevronDown,
  ChevronRight,
  Compass,
  Flame,
  FolderPlus,
  Hash,
  History,
  Home,
  Inbox,
  Layers,
  Lock,
  Moon,
  Plus,
  RefreshCw,
  Search,
  Settings,
  Shuffle,
  Smartphone,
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
import { formatSavedSearchScopeBadge } from '../core/savedSearches';

interface LeftNavRailProps {
  isMobileSheet?: boolean;
  onCloseMobile?: () => void;
}

type SidebarSectionKey =
  | 'redditFeeds'
  | 'multireddits'
  | 'equalizedFeeds'
  | 'savedMixes'
  | 'savedSearches'
  | 'subscribedSubs'
  | 'followedUsers';

const SIDEBAR_COLLAPSE_KEY = 'viewer_sidebar_collapsed_v1';

function loadCollapsedSections(): Record<SidebarSectionKey, boolean> {
  const defaults: Record<SidebarSectionKey, boolean> = {
    redditFeeds: false,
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
    deleteCustomFeed,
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

  const multiFeeds = feeds.filter((f) => f.kind === 'multi');
  const customFeeds = feeds.filter((f) => f.kind === 'custom');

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

        {/* Synced Multireddits (Collapsible) */}
        {multiFeeds.length > 0 && (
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
                {multiFeeds.length}
              </span>
            </div>
            {!collapsed.multireddits && (
              <div className="space-y-0.5">
                {multiFeeds.map((feed) => {
                  const isActive =
                    section === 'feed' && !activeSubreddit && activeFeedId === feed.id;
                  return (
                    <AppLink
                      key={feed.id}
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
                {customFeeds.length}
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
                {customFeeds.map((feed) => {
                  const isActive = section === 'feed' && !activeSubreddit && activeFeedId === feed.id;
                  return (
                    <div key={feed.id} className="group flex items-center gap-1">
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
                      {customFeeds.length > 1 && (
                        <button
                          type="button"
                          onClick={() => deleteCustomFeed(feed.id)}
                          aria-label={`Delete feed ${feed.name}`}
                          className="opacity-0 group-hover:opacity-100 focus:opacity-100 p-1.5 rounded hover:bg-[var(--bg-hover)] transition-opacity"
                          style={{ color: 'var(--text-muted)' }}
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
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
