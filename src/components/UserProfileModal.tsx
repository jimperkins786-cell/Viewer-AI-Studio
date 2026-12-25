import React, { useEffect, useState } from 'react';
import { Maximize2, Play, UserCheck, UserPlus, UserX, X } from 'lucide-react';
import { apiClient } from '../core/apiClient';
import type { RedditPost, SortMode, TimeWindow, UserProfile } from '../core/types';
import { useViewerStore } from '../store/viewerStore';
import { PostCard } from './PostCard';
import { AppLink } from './AppLink';
import { userPath } from '../core/appLinks';

const MODAL_SORT_OPTIONS: Array<{ id: SortMode; label: string }> = [
  { id: 'best', label: 'Best' },
  { id: 'top', label: 'Top' },
  { id: 'hot', label: 'Hot' },
  { id: 'new', label: 'New' },
  { id: 'rising', label: 'Rising' },
  { id: 'controversial', label: 'Controversial' },
];

const MODAL_TIME_OPTIONS: Array<{ id: TimeWindow; label: string }> = [
  { id: 'hour', label: 'Hour' },
  { id: 'day', label: 'Today' },
  { id: 'week', label: 'Week' },
  { id: 'month', label: 'Month' },
  { id: 'year', label: 'Year' },
  { id: 'all', label: 'All Time' },
];

interface UserProfileModalProps {
  username: string;
  onClose: () => void;
}

export function UserProfileModal({ username, onClose }: UserProfileModalProps) {
  const {
    settings,
    followedUsers,
    mutedUsers,
    userTags,
    toggleFollowUser,
    toggleMuteUser,
    openReel,
    expandUserProfileToPage,
  } = useViewerStore();
  const [profile, setProfile] = useState<UserProfile | null>(null);
  const [posts, setPosts] = useState<RedditPost[]>([]);
  const [sort, setSort] = useState<SortMode>('top');
  const [timeWindow, setTimeWindow] = useState<TimeWindow>('all');
  const [mediaOnly, setMediaOnly] = useState(settings.defaultCreatorMediaGrid);
  const [loading, setLoading] = useState(true);
  const userKey = username.toLowerCase();
  const isFollowing = followedUsers.some((u) => u.toLowerCase() === userKey);
  const isMuted = mutedUsers.some((u) => u.toLowerCase() === userKey);
  const userTag = settings.enableUserTags ? userTags[userKey] : undefined;

  useEffect(() => {
    let active = true;
    apiClient
      .fetchUserProfile(username)
      .then((prof) => {
        if (active) setProfile(prof);
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [username]);

  useEffect(() => {
    let active = true;
    setLoading(true);
    const effectiveTime: TimeWindow = sort === 'top' || sort === 'controversial' ? timeWindow : 'all';
    apiClient
      .fetchUserPosts(username, 'submitted', sort, effectiveTime)
      .then((listing) => {
        if (!active) return;
        setPosts(listing.posts || []);
        setLoading(false);
      })
      .catch(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [username, sort, timeWindow]);

  const filtered = mediaOnly
    ? posts.filter((p) => ['image', 'gallery', 'video', 'gif', 'embed'].includes(p.mediaKind))
    : posts;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={`Profile for u/${username}`}
      className="fixed inset-0 z-[60] bg-black/60 backdrop-blur-[2px] flex justify-end"
      onClick={onClose}
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-[680px] h-full border-l flex flex-col shadow-2xl"
        style={{ backgroundColor: 'var(--bg-surface)', borderColor: 'var(--border-subtle)' }}
      >
        <div
          className="pt-safe border-b shrink-0"
          style={{ borderColor: 'var(--border-subtle)' }}
        >
          <div className="h-[52px] px-4 flex items-center justify-between gap-2">
            <h2 className="font-display text-base font-bold truncate" style={{ color: 'var(--text-primary)' }}>
              u/{username}
            </h2>
            <div className="flex items-center gap-1.5 shrink-0">
              <AppLink
                to={userPath(username)}
                onClick={() => expandUserProfileToPage(username)}
                aria-label="Open profile as full feed"
                title="Expand to full-screen feed (Back returns here)"
                data-testid="expand-user-feed-btn"
                className="min-h-[34px] px-2.5 rounded-lg border text-xs font-medium flex items-center gap-1.5 hover:bg-[var(--bg-hover)]"
                style={{
                  borderColor: 'var(--border-strong)',
                  backgroundColor: 'var(--bg-elevated)',
                  color: 'var(--text-primary)',
                }}
              >
                <Maximize2 className="w-3.5 h-3.5" />
                <span>Full Feed</span>
              </AppLink>
              <button
                type="button"
                onClick={onClose}
                aria-label="Close user profile"
                className="min-h-[40px] min-w-[40px] flex items-center justify-center rounded-lg hover:bg-[var(--bg-hover)]"
                style={{ color: 'var(--text-primary)' }}
              >
                <X className="w-5 h-5" />
              </button>
            </div>
          </div>
        </div>

        <div className="flex-1 overflow-y-auto p-4 md:p-5 space-y-4">
          {profile && (
            <div
              className="p-4 rounded-xl border flex flex-wrap items-center justify-between gap-4"
              style={{ backgroundColor: 'var(--bg-elevated)', borderColor: 'var(--border-subtle)' }}
            >
              <div>
                <div className="flex items-center gap-2 text-sm font-semibold" style={{ color: 'var(--text-primary)' }}>
                  <span>u/{profile.name}</span>
                  {userTag && (
                    <span className="font-mono-tabular text-xs" style={{ color: 'var(--accent)' }}>
                      [{userTag.label}]
                    </span>
                  )}
                </div>
                <div className="text-xs font-mono-tabular mt-1" style={{ color: 'var(--text-muted)' }}>
                  {profile.totalKarma.toLocaleString()} total karma ·{' '}
                  {profile.linkKarma.toLocaleString()} post ·{' '}
                  {profile.commentKarma.toLocaleString()} comment
                </div>
              </div>
              <div className="flex items-center flex-wrap gap-2">
                {settings.enableFollowedCreators && (
                  <button
                    type="button"
                    onClick={() => toggleFollowUser(username)}
                    className="px-2.5 py-1.5 rounded-lg border text-xs font-semibold flex items-center gap-1"
                    style={{
                      borderColor: isFollowing ? 'var(--accent)' : 'var(--border-strong)',
                      backgroundColor: isFollowing ? 'var(--accent-soft)' : 'transparent',
                      color: isFollowing ? 'var(--accent)' : 'var(--text-primary)',
                    }}
                  >
                    {isFollowing ? <UserCheck className="w-3.5 h-3.5" /> : <UserPlus className="w-3.5 h-3.5" />}
                    <span>{isFollowing ? 'Following' : 'Follow'}</span>
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => toggleMuteUser(username)}
                  className="px-2.5 py-1.5 rounded-lg border text-xs font-medium flex items-center gap-1"
                  style={{
                    borderColor: isMuted ? '#ef4444' : 'var(--border-strong)',
                    color: isMuted ? '#f87171' : 'var(--text-secondary)',
                  }}
                >
                  <UserX className="w-3.5 h-3.5" />
                  <span>{isMuted ? 'Muted' : 'Mute'}</span>
                </button>
                <button
                  type="button"
                  onClick={() => setMediaOnly((v) => !v)}
                  className="px-3 py-1.5 rounded-lg border text-xs font-medium"
                  style={{
                    borderColor: mediaOnly ? 'var(--accent)' : 'var(--border-strong)',
                    color: mediaOnly ? 'var(--accent)' : 'var(--text-primary)',
                  }}
                >
                  Media only
                </button>
                {filtered.length > 0 && (
                  <button
                    type="button"
                    onClick={() => {
                      onClose();
                      openReel(filtered, 0, `u/${username}`);
                    }}
                    className="px-3 py-1.5 rounded-lg text-xs font-semibold flex items-center gap-1"
                    style={{ backgroundColor: 'var(--accent)', color: 'var(--accent-fg)' }}
                  >
                    <Play className="w-3 h-3 fill-current" />
                    <span>Open Reel</span>
                  </button>
                )}
              </div>
            </div>
          )}

          <div className="flex items-center gap-1 flex-wrap">
            {MODAL_SORT_OPTIONS.map((opt) => {
              const active = sort === opt.id;
              return (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() => setSort(opt.id)}
                  className="px-2.5 py-1 rounded-lg text-xs font-medium border transition-colors"
                  style={{
                    borderColor: active ? 'var(--accent)' : 'var(--border-subtle)',
                    backgroundColor: active ? 'var(--accent-soft)' : 'transparent',
                    color: active ? 'var(--accent)' : 'var(--text-secondary)',
                  }}
                >
                  {opt.label}
                </button>
              );
            })}
            {(sort === 'top' || sort === 'controversial') && (
              <select
                value={timeWindow}
                onChange={(e) => setTimeWindow(e.target.value as TimeWindow)}
                aria-label="Time period"
                className="px-2 py-1 rounded-lg text-xs font-medium border bg-[var(--bg-elevated)] focus:outline-none"
                style={{
                  borderColor: 'var(--border-strong)',
                  color: 'var(--text-primary)',
                }}
              >
                {MODAL_TIME_OPTIONS.map((opt) => (
                  <option key={opt.id} value={opt.id}>
                    {opt.label}
                  </option>
                ))}
              </select>
            )}
          </div>

          {loading ? (
            <div className="space-y-3">
              {[1, 2].map((k) => (
                <div
                  key={k}
                  className="h-28 rounded-xl animate-pulse"
                  style={{ backgroundColor: 'var(--bg-elevated)' }}
                />
              ))}
            </div>
          ) : filtered.length === 0 ? (
            <div className="py-12 text-center text-xs" style={{ color: 'var(--text-muted)' }}>
              No public posts found for u/{username}.
            </div>
          ) : (
            <div className="space-y-3">
              {filtered.map((post, idx) => (
                <PostCard
                  key={post.fullName}
                  post={post}
                  layoutMode="compact"
                  onOpenReel={() => {
                    onClose();
                    openReel(filtered, idx, `u/${username}`);
                  }}
                />
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
