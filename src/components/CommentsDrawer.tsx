import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowBigDown,
  ArrowBigUp,
  Bookmark,
  ChevronDown,
  ChevronUp,
  ExternalLink,
  Eye,
  EyeOff,
  FolderPlus,
  Image as ImageIcon,
  Maximize2,
  MessageSquare,
  Minimize2,
  MoreHorizontal,
  Pencil,
  Reply,
  Search,
  Send,
  Share2,
  Sparkles,
  Tag,
  Trash2,
  UserCheck,
  UserPlus,
  UserX,
  VolumeX,
  X,
} from 'lucide-react';
import type { CommentNode, CommentSort, RedditPost } from '../core/types';
import { apiClient } from '../core/apiClient';
import { postMediaAspect, reservedVideo } from '../core/autoFit';
import { formatRelativeAge } from '../core/ranking';
import { filterSourceComments } from '../core/qolLogic';
import { sharePostLink } from '../core/uiScale';
import { useViewerStore } from '../store/viewerStore';
import { MarkdownRenderer } from './MarkdownRenderer';
import { useKept } from '../store/kept';
import { UniversalMediaPlayer } from './UniversalMediaPlayer';
import { UniversalEmbedPlayer } from './UniversalEmbedPlayer';
import { ProgressiveImage, preloadImageUrl } from './ProgressiveImage';
import { FloatingMenu } from './FloatingMenu';
import { AppLink } from './AppLink';
import { subPath, userPath } from '../core/appLinks';

interface CommentsDrawerProps {
  post: RedditPost;
  onClose: () => void;
  embedded?: boolean;
}

const COMMENT_SORTS: Array<{ id: CommentSort; label: string }> = [
  { id: 'top', label: 'Top' },
  { id: 'confidence', label: 'Best' },
  { id: 'new', label: 'New' },
  { id: 'controversial', label: 'Controversial' },
  { id: 'old', label: 'Old' },
  { id: 'qa', label: 'Q&A' },
];

export function CommentsDrawer({ post: propPost, onClose, embedded = false }: CommentsDrawerProps) {
  const {
    entities,
    account,
    settings,
    userTags,
    readPostIds,
    savedFolders,
    followedUsers,
    votePost,
    toggleSavePost,
    toggleHidePost,
    markPostRead,
    openAddToFeedPicker,
    togglePostInFolder,
    toggleFollowUser,
    toggleMuteUser,
    muteSubreddit,
    setUserTag,
    openSuggestions,
    prepareSuggestions,
    openSubreddit,
    openUserProfile,
    openReel,
    activeCommentsFullscreen,
    setActiveCommentsFullscreen,
    activeCommentFocus,
    pushToast,
  } = useViewerStore();

  const { post } = useKept(entities[propPost.fullName] || propPost);
  const isRead = readPostIds.has(post.id);
  const isFollowingAuthor = Boolean(
    post.author && followedUsers.some((u) => u.toLowerCase() === post.author.toLowerCase()),
  );
  const authorTag = post.author ? userTags[post.author.toLowerCase()] : undefined;
  const [menuOpen, setMenuOpen] = useState(false);
  const menuRef = useRef<HTMLDivElement>(null);
  const [loadedVideoAspect, setLoadedVideoAspect] = useState<number | null>(null);
  const videoAspect = postMediaAspect(post) || loadedVideoAspect;
  const drawerVideoBox = reservedVideo(videoAspect, '60dvh');

  useEffect(() => {
    setLoadedVideoAspect(null);
    setMenuOpen(false);
  }, [post.id]);

  const [sort, setSort] = useState<CommentSort>('top');
  const [comments, setComments] = useState<CommentNode[]>([]);
  const [moreIds, setMoreIds] = useState<string[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [reloadNonce, setReloadNonce] = useState(0);
  const [loadingMore, setLoadingMore] = useState(false);
  const [loadingMoreReplyId, setLoadingMoreReplyId] = useState<string | null>(null);
  const [searchQuery, setSearchQuery] = useState('');
  const [opOnly, setOpOnly] = useState(false);
  const [sourceOnly, setSourceOnly] = useState(false);
  const [newCommentText, setNewCommentText] = useState('');
  const [submitting, setSubmitting] = useState(false);

  const [replyingTo, setReplyingTo] = useState<string | null>(null);
  const [replyText, setReplyText] = useState('');
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editText, setEditText] = useState('');
  const [collapsed, setCollapsed] = useState<Set<string>>(new Set());
  const swipeStartRef = useRef<{ x: number; y: number; time: number } | null>(null);
  const scrollContainerRef = useRef<HTMLDivElement>(null);

  const sourceMatches = useMemo(() => filterSourceComments(comments), [comments]);
  const sourceMatchIds = useMemo(
    () => new Set(sourceMatches.map((c) => c.fullName)),
    [sourceMatches],
  );

  useEffect(() => {
    let active = true;
    setLoading(true);
    setLoadError(null);
    apiClient
      .fetchComments(post.permalink, sort, reloadNonce > 0)
      .then((res) => {
        if (!active) return;
        setComments(res.comments);
        setMoreIds(res.moreIds || []);
        setLoading(false);
      })
      .catch((err) => {
        if (!active) return;
        setLoadError(err instanceof Error ? err.message : 'Could not load comments from Reddit.');
        setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [post.permalink, sort, reloadNonce]);

  // Opened from a found comment: go to it, and fetch it when it is too deep to have come along
  const focusedRef = useRef<string | null>(null);
  useEffect(() => {
    if (!activeCommentFocus || loading || focusedRef.current === activeCommentFocus) return;
    const id = activeCommentFocus;
    let active = true;
    let letGo = () => {};
    const go = () => {
      const el = scrollContainerRef.current?.querySelector<HTMLElement>(`[data-comment-id="${CSS.escape(id)}"]`);
      if (!el) return false;
      focusedRef.current = id;
      // With its replies a comment can be taller than the screen, so its own top is what counts
      el.style.scrollMarginTop = '120px';
      el.scrollIntoView({ block: 'start' });
      // Pictures that load above push it away: hold on to it until the reader moves
      const box = scrollContainerRef.current;
      if (box) {
        const sizes = new ResizeObserver(() => el.scrollIntoView({ block: 'start' }));
        for (const child of Array.from(box.children)) sizes.observe(child);
        const moves = ['wheel', 'touchstart', 'pointerdown', 'keydown'] as const;
        const timer = window.setTimeout(() => letGo(), 5000);
        letGo = () => {
          sizes.disconnect();
          window.clearTimeout(timer);
          moves.forEach((m) => box.removeEventListener(m, letGo));
        };
        moves.forEach((m) => box.addEventListener(m, letGo, { passive: true }));
      }
      // Its name and text, without the replies
      for (const part of Array.from(el.children).slice(0, 2)) {
        part.animate?.([{ backgroundColor: 'var(--accent-soft)' }, { backgroundColor: 'transparent' }], { duration: 3500, easing: 'ease-in' });
      }
      return true;
    };
    const frame = window.requestAnimationFrame(() => {
      if (go()) return;
      focusedRef.current = id;
      apiClient
        .fetchComments(`${post.permalink.replace(/\/+$/, '')}/${id}/`, sort)
        .then((res) => {
          if (!active || res.comments.length === 0) return;
          setComments((prev) => [...res.comments, ...prev.filter((c) => c.id !== res.comments[0].id)]);
          window.requestAnimationFrame(go);
        })
        .catch(() => {});
    });
    return () => {
      active = false;
      letGo();
      window.cancelAnimationFrame(frame);
    };
  }, [activeCommentFocus, loading, post.permalink, sort]);

  const handleVoteComment = async (node: CommentNode, dir: 1 | -1) => {
    const nextLikes: 1 | 0 | -1 = node.likes === dir ? 0 : dir;
    const delta = nextLikes - node.likes;

    const patchTree = (list: CommentNode[]): CommentNode[] =>
      list.map((c) => ({
        ...c,
        likes: c.fullName === node.fullName ? nextLikes : c.likes,
        score: c.fullName === node.fullName ? c.score + delta : c.score,
        replies: patchTree(c.replies),
      }));

    setComments((prev) => patchTree(prev));
    try {
      await apiClient.vote(node.fullName, nextLikes);
    } catch (err) {
      pushToast({
        message: err instanceof Error ? err.message : 'Comment vote failed.',
        tone: 'error',
      });
    }
  };

  const handleSubmitTopLevel = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newCommentText.trim() || submitting) return;
    setSubmitting(true);
    try {
      const res = await apiClient.submitComment(post.fullName, newCommentText.trim());
      setComments((prev) => [res.comment, ...prev]);
      setNewCommentText('');
      pushToast({ message: 'Comment posted to Reddit.', tone: 'success' });
    } catch (err) {
      pushToast({
        message: err instanceof Error ? err.message : 'Sign in with Reddit to post comments.',
        tone: 'error',
      });
    } finally {
      setSubmitting(false);
    }
  };

  const handleSubmitReply = async (parentFullName: string) => {
    if (!replyText.trim()) return;
    try {
      const res = await apiClient.submitComment(parentFullName, replyText.trim());
      const insertReply = (list: CommentNode[]): CommentNode[] =>
        list.map((c) =>
          c.fullName === parentFullName
            ? { ...c, replies: [{ ...res.comment, depth: c.depth + 1 }, ...c.replies] }
            : { ...c, replies: insertReply(c.replies) },
        );
      setComments((prev) => insertReply(prev));
      setReplyingTo(null);
      setReplyText('');
      pushToast({ message: 'Reply posted.', tone: 'success' });
    } catch (err) {
      pushToast({
        message: err instanceof Error ? err.message : 'Sign in with Reddit to reply.',
        tone: 'error',
      });
    }
  };

  const handleSaveEdit = async (fullName: string) => {
    if (!editText.trim()) return;
    try {
      await apiClient.editComment(fullName, editText.trim());
      const updateText = (list: CommentNode[]): CommentNode[] =>
        list.map((c) => ({
          ...c,
          body: c.fullName === fullName ? editText.trim() : c.body,
          replies: updateText(c.replies),
        }));
      setComments((prev) => updateText(prev));
      setEditingId(null);
      pushToast({ message: 'Comment updated on Reddit.', tone: 'success' });
    } catch (err) {
      pushToast({
        message: err instanceof Error ? err.message : 'Could not edit comment.',
        tone: 'error',
      });
    }
  };

  const handleDeleteComment = async (fullName: string) => {
    try {
      await apiClient.deleteThing(fullName);
      const removeNode = (list: CommentNode[]): CommentNode[] =>
        list
          .filter((c) => c.fullName !== fullName)
          .map((c) => ({ ...c, replies: removeNode(c.replies) }));
      setComments((prev) => removeNode(prev));
      pushToast({ message: 'Comment deleted.', tone: 'info' });
    } catch (err) {
      pushToast({
        message: err instanceof Error ? err.message : 'Could not delete comment.',
        tone: 'error',
      });
    }
  };

  const handleLoadMoreComments = async () => {
    if (moreIds.length === 0 || loadingMore) return;
    setLoadingMore(true);
    try {
      const batch = moreIds.slice(0, 100);
      const res = await apiClient.fetchMoreComments(post.fullName, batch, sort);
      setComments((prev) => [...prev, ...res.comments]);
      setMoreIds((prev) => prev.slice(100));
    } catch {
      pushToast({ message: 'Could not load additional comments.', tone: 'error' });
    } finally {
      setLoadingMore(false);
    }
  };

  const handleLoadMoreReplies = async (node: CommentNode) => {
    const ids = node.moreChildrenIds || [];
    if (ids.length === 0 || loadingMoreReplyId) return;
    setLoadingMoreReplyId(node.fullName);
    try {
      const batch = ids.slice(0, 100);
      const res = await apiClient.fetchMoreComments(post.fullName, batch, sort);
      const remaining = ids.slice(100);
      const withDepth = (items: CommentNode[], baseDepth: number): CommentNode[] =>
        items.map((item) => ({
          ...item,
          depth: baseDepth,
          replies: withDepth(item.replies, baseDepth + 1),
        }));
      const fetched = withDepth(res.comments, node.depth + 1);
      const mergeReplies = (list: CommentNode[]): CommentNode[] =>
        list.map((c) => {
          if (c.fullName === node.fullName) {
            const seen = new Set(c.replies.map((r) => r.fullName));
            return {
              ...c,
              replies: [...c.replies, ...fetched.filter((r) => !seen.has(r.fullName))],
              moreChildrenIds: remaining.length > 0 ? remaining : undefined,
              moreCount: remaining.length > 0 ? remaining.length : undefined,
            };
          }
          return c.replies.length > 0 ? { ...c, replies: mergeReplies(c.replies) } : c;
        });
      setComments((prev) => mergeReplies(prev));
    } catch {
      pushToast({ message: 'Could not load more replies.', tone: 'error' });
    } finally {
      setLoadingMoreReplyId(null);
    }
  };

  const toggleCollapse = (id: string) => {
    setCollapsed((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const matchesFilter = (node: CommentNode): boolean => {
    if (sourceOnly && !sourceMatchIds.has(node.fullName)) {
      return node.replies.some(matchesFilter);
    }
    if (opOnly && !node.isSubmitter) {
      return node.replies.some(matchesFilter);
    }
    if (!searchQuery.trim()) return true;
    const q = searchQuery.toLowerCase();
    return (
      node.body.toLowerCase().includes(q) ||
      node.author.toLowerCase().includes(q) ||
      node.replies.some(matchesFilter)
    );
  };

  const jumpToComment = (mode: 'next' | 'prev' | 'op') => {
    const container = scrollContainerRef.current;
    if (!container) return;
    const selector = mode === 'op' ? '[data-op-comment="true"]' : '[data-top-comment="true"]';
    const els = Array.from(container.querySelectorAll<HTMLElement>(selector));
    if (els.length === 0) return;

    const cRect = container.getBoundingClientRect();
    const threshold = cRect.top + 18;
    let target: HTMLElement | undefined;

    if (mode === 'prev') {
      const above = els.filter((el) => el.getBoundingClientRect().top < threshold - 24);
      target = above[above.length - 1] || els[0];
    } else {
      target = els.find((el) => el.getBoundingClientRect().top > threshold) || els[0];
    }

    if (target) {
      target.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }
  };

  const renderComment = (node: CommentNode) => {
    if (!matchesFilter(node)) return null;
    const isCollapsed = collapsed.has(node.id);
    const isOwn =
      account.connected &&
      account.username &&
      account.username.toLowerCase() === node.author.toLowerCase();
    const authorTag = settings.enableUserTags ? userTags[node.author.toLowerCase()] : undefined;

    return (
      <div
        key={node.fullName}
        data-comment-id={node.id}
        data-top-comment={node.depth === 0 ? 'true' : undefined}
        data-op-comment={node.isSubmitter ? 'true' : undefined}
        className={node.depth > 0 ? 'mt-3 pl-3.5 border-l' : 'py-3.5 border-b'}
        style={{
          borderColor: 'var(--border-subtle)',
        }}
      >
        <div className="flex items-center justify-between gap-2 text-xs">
          <div className="flex items-center gap-1.5 flex-wrap">
            <AppLink
              to={userPath(node.author)}
              onClick={() => openUserProfile(node.author)}
              className="font-semibold hover:underline"
              style={{ color: node.isSubmitter ? 'var(--accent)' : 'var(--text-primary)' }}
            >
              u/{node.author}
            </AppLink>
            {authorTag && (
              <span
                className="font-mono-tabular text-[11px] font-semibold"
                style={{ color: 'var(--accent)' }}
              >
                [{authorTag.label}]
              </span>
            )}
            {node.isSubmitter && (
              <span className="font-mono-tabular text-[11px] font-semibold" style={{ color: 'var(--accent)' }}>
                OP
              </span>
            )}
            <span aria-hidden="true" style={{ color: 'var(--text-muted)' }}>·</span>
            <span style={{ color: 'var(--text-muted)' }}>{formatRelativeAge(node.createdUtc)}</span>
            <span aria-hidden="true" style={{ color: 'var(--text-muted)' }}>·</span>
            <span className="font-mono-tabular" style={{ color: 'var(--text-secondary)' }}>
              {node.score} pts
            </span>
          </div>

          <button
            type="button"
            onClick={() => toggleCollapse(node.id)}
            className="text-[11px] px-1.5 py-0.5 rounded hover:bg-[var(--bg-hover)]"
            style={{ color: 'var(--text-muted)' }}
          >
            {isCollapsed ? `Expand (+${node.replies.length})` : 'Collapse'}
          </button>
        </div>

        {!isCollapsed && (
          <>
            {editingId === node.fullName ? (
              <div className="mt-2 space-y-2">
                <textarea
                  value={editText}
                  onChange={(e) => setEditText(e.target.value)}
                  rows={3}
                  className="w-full p-2.5 text-sm rounded-lg border bg-transparent"
                  style={{ borderColor: 'var(--border-strong)', color: 'var(--text-primary)' }}
                />
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => handleSaveEdit(node.fullName)}
                    className="px-3 py-1.5 text-xs font-medium rounded-md"
                    style={{ backgroundColor: 'var(--accent)', color: 'var(--accent-fg)' }}
                  >
                    Save edit
                  </button>
                  <button
                    type="button"
                    onClick={() => setEditingId(null)}
                    className="px-3 py-1.5 text-xs rounded-md hover:bg-[var(--bg-hover)]"
                    style={{ color: 'var(--text-secondary)' }}
                  >
                    Cancel
                  </button>
                </div>
              </div>
            ) : (
              <div className="mt-1.5" style={{ color: 'var(--text-primary)' }}>
                <MarkdownRenderer
                  text={node.body}
                  onSubredditClick={(s) => {
                    if (!embedded) onClose();
                    openSubreddit(s);
                  }}
                  onUserClick={openUserProfile}
                />
              </div>
            )}

            {/* Inline Comment Images / GIFs */}
            {Array.isArray(node.inlineMedia) && node.inlineMedia.length > 0 && (
              <div className="mt-2 flex flex-wrap gap-2">
                {node.inlineMedia.map((m, idx) =>
                  m.type === 'video' ? (
                    <video
                      key={idx}
                      src={m.url}
                      controls
                      muted
                      loop
                      className="max-h-48 rounded-lg"
                    />
                  ) : (
                    <img
                      key={idx}
                      src={m.url}
                      alt="Comment attachment"
                      referrerPolicy="no-referrer"
                      loading="lazy"
                      className="max-h-48 rounded-lg object-contain"
                    />
                  ),
                )}
              </div>
            )}

            {/* Comment Actions */}
            <div className="mt-2 flex items-center gap-2 text-xs" style={{ color: 'var(--text-muted)' }}>
              <button
                type="button"
                onClick={() => handleVoteComment(node, 1)}
                aria-label={`Upvote comment by ${node.author}`}
                className="p-1 rounded hover:bg-[var(--bg-hover)]"
                style={{ color: node.likes === 1 ? 'var(--upvote)' : 'var(--text-muted)' }}
              >
                <ArrowBigUp className={`w-4 h-4 ${node.likes === 1 ? 'fill-current' : ''}`} />
              </button>
              <button
                type="button"
                onClick={() => handleVoteComment(node, -1)}
                aria-label={`Downvote comment by ${node.author}`}
                className="p-1 rounded hover:bg-[var(--bg-hover)]"
                style={{ color: node.likes === -1 ? 'var(--downvote)' : 'var(--text-muted)' }}
              >
                <ArrowBigDown className={`w-4 h-4 ${node.likes === -1 ? 'fill-current' : ''}`} />
              </button>
              <button
                type="button"
                onClick={() => {
                  setReplyingTo(replyingTo === node.fullName ? null : node.fullName);
                  setReplyText('');
                }}
                className="flex items-center gap-1 px-1.5 py-0.5 rounded hover:bg-[var(--bg-hover)]"
              >
                <Reply className="w-3.5 h-3.5" />
                <span>Reply</span>
              </button>
              {isOwn && (
                <>
                  <button
                    type="button"
                    onClick={() => {
                      setEditingId(node.fullName);
                      setEditText(node.body);
                    }}
                    className="flex items-center gap-1 px-1.5 py-0.5 rounded hover:bg-[var(--bg-hover)]"
                  >
                    <Pencil className="w-3 h-3" />
                    <span>Edit</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => handleDeleteComment(node.fullName)}
                    className="flex items-center gap-1 px-1.5 py-0.5 rounded hover:bg-[var(--bg-hover)] text-red-400"
                  >
                    <Trash2 className="w-3 h-3" />
                    <span>Delete</span>
                  </button>
                </>
              )}
            </div>

            {/* Inline Reply Composer */}
            {replyingTo === node.fullName && (
              <div className="mt-2.5 space-y-2">
                <textarea
                  value={replyText}
                  onChange={(e) => setReplyText(e.target.value)}
                  placeholder={`Reply to u/${node.author}...`}
                  rows={2}
                  className="w-full p-2.5 text-sm rounded-lg border bg-transparent"
                  style={{ borderColor: 'var(--border-strong)', color: 'var(--text-primary)' }}
                />
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => handleSubmitReply(node.fullName)}
                    className="px-3 py-1.5 text-xs font-medium rounded-md"
                    style={{ backgroundColor: 'var(--accent)', color: 'var(--accent-fg)' }}
                  >
                    Post reply
                  </button>
                  <button
                    type="button"
                    onClick={() => setReplyingTo(null)}
                    className="px-3 py-1.5 text-xs rounded-md hover:bg-[var(--bg-hover)]"
                    style={{ color: 'var(--text-secondary)' }}
                  >
                    Cancel
                  </button>
                </div>
              </div>
            )}

            {Array.isArray(node.replies) && node.replies.length > 0 && (
              <div className="mt-1">{node.replies.map(renderComment)}</div>
            )}

            {Array.isArray(node.moreChildrenIds) && node.moreChildrenIds.length > 0 && (
              <button
                type="button"
                onClick={() => handleLoadMoreReplies(node)}
                disabled={loadingMoreReplyId === node.fullName}
                className="mt-2 ml-3.5 text-xs font-medium hover:underline disabled:opacity-50"
                style={{ color: 'var(--accent)' }}
              >
                {loadingMoreReplyId === node.fullName
                  ? 'Loading replies...'
                  : `Load ${node.moreCount || node.moreChildrenIds.length} more ${(node.moreCount || node.moreChildrenIds.length) === 1 ? 'reply' : 'replies'}`}
              </button>
            )}
          </>
        )}
      </div>
    );
  };

  const drawerContent = (
    <div
      className={`flex flex-col h-full transition-[max-width] duration-200 ${
        embedded
          ? 'w-full'
          : activeCommentsFullscreen
            ? 'w-full max-w-full ml-auto shadow-2xl'
            : 'w-full max-w-[780px] ml-auto border-l shadow-2xl'
      }`}
      style={{
        backgroundColor: 'var(--bg-surface)',
        borderColor: 'var(--border-subtle)',
      }}
    >
      {/* Header */}
      <div
        className={`${embedded ? '' : 'pt-safe'} border-b shrink-0`}
        style={{ borderColor: 'var(--border-subtle)' }}
      >
        <div className="h-[52px] px-4 flex items-center justify-between gap-2">
          <div className="min-w-0 flex items-center gap-1.5 text-xs">
            <AppLink
              to={subPath(post.subreddit)}
              onClick={() => {
                if (!embedded) onClose();
                openSubreddit(post.subreddit);
              }}
              className="font-semibold hover:underline shrink-0 py-1"
              style={{ color: 'var(--accent)' }}
            >
              r/{post.subreddit}
            </AppLink>
            <span aria-hidden="true" style={{ color: 'var(--text-muted)' }}>·</span>
            {post.author && post.author !== '[deleted]' ? (
              <AppLink
                to={userPath(post.author)}
                onClick={() => openUserProfile(post.author)}
                aria-label={`View profile for u/${post.author}`}
                className="font-medium truncate py-1 hover:underline"
                style={{ color: 'var(--text-primary)' }}
              >
                u/{post.author}
              </AppLink>
            ) : (
              <span className="truncate" style={{ color: 'var(--text-muted)' }}>
                u/{post.author}
              </span>
            )}
            <span aria-hidden="true" style={{ color: 'var(--text-muted)' }}>·</span>
            <span className="shrink-0" style={{ color: 'var(--text-muted)' }}>
              {formatRelativeAge(post.createdUtc)}
            </span>
          </div>

          <div className="flex items-center gap-1 shrink-0">
            <div className="relative" ref={menuRef}>
              <button
                type="button"
                onClick={() => {
                  if (!menuOpen && !post.origin) prepareSuggestions(post);
                  setMenuOpen((v) => !v);
                }}
                aria-label={`More actions for ${post.title}`}
                aria-expanded={menuOpen}
                data-testid="comments-post-menu-btn"
                className="min-h-[40px] min-w-[40px] flex items-center justify-center rounded-lg hover:bg-[var(--bg-hover)]"
                style={{ color: 'var(--text-secondary)' }}
              >
                <MoreHorizontal className="w-4 h-4" />
              </button>
              {menuOpen && (
                <FloatingMenu
                  anchor={menuRef}
                  width={224}
                  onClose={() => setMenuOpen(false)}
                  label={`Actions for ${post.title}`}
                  origin={post.origin}
                >
                  {settings.enableMoreLikeThis !== false && (
                    <button
                      type="button"
                      onClick={() => {
                        setMenuOpen(false);
                        if (!embedded) onClose();
                        openSuggestions(post);
                      }}
                      className="w-full px-3.5 py-2 flex items-center gap-2.5 hover:bg-[var(--bg-hover)] text-left"
                    >
                      <Sparkles className="w-3.5 h-3.5" />
                      <span>More like this</span>
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => {
                      markPostRead(post.id, !isRead);
                      setMenuOpen(false);
                    }}
                    className="w-full px-3.5 py-2 flex items-center gap-2.5 hover:bg-[var(--bg-hover)] text-left"
                  >
                    <Eye className="w-3.5 h-3.5" />
                    <span>{isRead ? 'Mark as unread' : 'Mark as read'}</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      toggleHidePost(post, true);
                      setMenuOpen(false);
                      if (!embedded) onClose();
                    }}
                    className="w-full px-3.5 py-2 flex items-center gap-2.5 hover:bg-[var(--bg-hover)] text-left"
                  >
                    <EyeOff className="w-3.5 h-3.5" />
                    <span>Hide post on Reddit</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      const direct =
                        post.originalImageUrl ||
                        post.video?.mp4Url ||
                        post.gallery?.[0]?.originalUrl ||
                        post.imageUrl ||
                        post.url;
                      if (direct && navigator.clipboard) {
                        navigator.clipboard.writeText(direct).catch(() => {});
                        pushToast({ message: 'Copied media URL to clipboard.', tone: 'info' });
                      }
                      setMenuOpen(false);
                    }}
                    className="w-full px-3.5 py-2 flex items-center gap-2.5 hover:bg-[var(--bg-hover)] text-left"
                  >
                    <ImageIcon className="w-3.5 h-3.5" />
                    <span>Copy direct URL</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      openAddToFeedPicker(post.subreddit);
                      setMenuOpen(false);
                    }}
                    className="w-full px-3.5 py-2 flex items-center gap-2.5 hover:bg-[var(--bg-hover)] text-left"
                  >
                    <FolderPlus className="w-3.5 h-3.5" />
                    <span className="truncate">Add r/{post.subreddit} to a feed…</span>
                  </button>
                  {!post.origin && settings.enableSavedFolders && savedFolders.some((f) => !f.rule) && (
                    <div className="border-y my-1 py-1" style={{ borderColor: 'var(--border-subtle)' }}>
                      <div
                        className="px-3.5 py-1 text-[10px] font-semibold uppercase tracking-wider"
                        style={{ color: 'var(--text-muted)' }}
                      >
                        Save to Folder
                      </div>
                      {savedFolders.filter((f) => !f.rule).slice(0, 12).map((folder) => {
                        const inFolder = folder.postIds.includes(post.fullName);
                        return (
                          <button
                            key={folder.id}
                            type="button"
                            onClick={() => {
                              togglePostInFolder(folder.id, post.fullName);
                              setMenuOpen(false);
                            }}
                            className="w-full px-3.5 py-1.5 flex items-center justify-between gap-2 hover:bg-[var(--bg-hover)] text-left"
                          >
                            <span className="truncate">{folder.name}</span>
                            {inFolder && (
                              <span className="font-mono-tabular text-[10px]" style={{ color: 'var(--accent)' }}>
                                Saved
                              </span>
                            )}
                          </button>
                        );
                      })}
                    </div>
                  )}
                  {post.author && post.author !== '[deleted]' && (
                    <>
                      {settings.enableFollowedCreators && (
                        <button
                          type="button"
                          onClick={() => {
                            toggleFollowUser(post.author);
                            setMenuOpen(false);
                          }}
                          className="w-full px-3.5 py-2 flex items-center gap-2.5 hover:bg-[var(--bg-hover)] text-left"
                        >
                          {isFollowingAuthor ? (
                            <UserCheck className="w-3.5 h-3.5" style={{ color: 'var(--accent)' }} />
                          ) : (
                            <UserPlus className="w-3.5 h-3.5" />
                          )}
                          <span className="truncate">
                            {isFollowingAuthor ? `Unfollow u/${post.author}` : `Follow u/${post.author}`}
                          </span>
                        </button>
                      )}
                      {settings.enableUserTags && (
                        <button
                          type="button"
                          onClick={() => {
                            const label = window.prompt(`Tag u/${post.author}:`, authorTag?.label || '');
                            if (label !== null && label.trim()) {
                              setUserTag(post.author, label.trim(), authorTag?.color || 'ember');
                            }
                            setMenuOpen(false);
                          }}
                          className="w-full px-3.5 py-2 flex items-center gap-2.5 hover:bg-[var(--bg-hover)] text-left"
                        >
                          <Tag className="w-3.5 h-3.5" />
                          <span className="truncate">
                            {authorTag ? `Edit tag (${authorTag.label})` : `Tag u/${post.author}`}
                          </span>
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => {
                          toggleMuteUser(post.author);
                          setMenuOpen(false);
                        }}
                        className="w-full px-3.5 py-2 flex items-center gap-2.5 hover:bg-[var(--bg-hover)] text-left"
                      >
                        <UserX className="w-3.5 h-3.5" />
                        <span className="truncate">Mute u/${post.author}</span>
                      </button>
                    </>
                  )}
                  <button
                    type="button"
                    onClick={() => {
                      muteSubreddit(post.subreddit);
                      setMenuOpen(false);
                    }}
                    className="w-full px-3.5 py-2 flex items-center gap-2.5 hover:bg-[var(--bg-hover)] text-left"
                  >
                    <VolumeX className="w-3.5 h-3.5" />
                    <span>Mute r/{post.subreddit}</span>
                  </button>
                  <a
                    href={`https://www.reddit.com${post.permalink}`}
                    target="_blank"
                    rel="noopener noreferrer"
                    onClick={() => setMenuOpen(false)}
                    className="w-full px-3.5 py-2 flex items-center gap-2.5 hover:bg-[var(--bg-hover)] text-left"
                  >
                    <ExternalLink className="w-3.5 h-3.5" />
                    <span>Open on Reddit</span>
                  </a>
                </FloatingMenu>
              )}
            </div>
            <a
              href={`https://www.reddit.com${post.permalink}`}
              target="_blank"
              rel="noopener noreferrer"
              aria-label="Open thread on Reddit"
              className="min-h-[40px] min-w-[40px] flex items-center justify-center rounded-lg hover:bg-[var(--bg-hover)]"
              style={{ color: 'var(--text-secondary)' }}
            >
              <ExternalLink className="w-4 h-4" />
            </a>
            {!embedded && (
              <>
                <button
                  type="button"
                  onClick={() => setActiveCommentsFullscreen(!activeCommentsFullscreen)}
                  aria-label={activeCommentsFullscreen ? 'Restore side panel width' : 'Expand post to full screen'}
                  title={activeCommentsFullscreen ? 'Side panel view' : 'Expand full screen'}
                  className="hidden md:flex min-h-[40px] min-w-[40px] items-center justify-center rounded-lg hover:bg-[var(--bg-hover)]"
                  style={{ color: 'var(--text-secondary)' }}
                >
                  {activeCommentsFullscreen ? (
                    <Minimize2 className="w-4 h-4" />
                  ) : (
                    <Maximize2 className="w-4 h-4" />
                  )}
                </button>
                <button
                  type="button"
                  onClick={onClose}
                  aria-label="Close comments drawer"
                  className="min-h-[40px] min-w-[40px] flex items-center justify-center rounded-lg hover:bg-[var(--bg-hover)]"
                  style={{ color: 'var(--text-primary)' }}
                >
                  <X className="w-5 h-5" />
                </button>
              </>
            )}
          </div>
        </div>
      </div>

      {/* Scrollable Post + Comments Body */}
      <div className="relative flex-1 min-h-0 flex flex-col">
      <div ref={scrollContainerRef} className="flex-1 overflow-y-auto px-4 md:px-6 py-4 space-y-4 pb-20">
        <h2 className="font-display text-lg md:text-xl font-bold leading-snug" style={{ color: 'var(--text-primary)' }}>
          {post.title}
        </h2>

        {/* Inline Post Media Preview */}
        {post.video && (post.mediaKind === 'video' || post.mediaKind === 'gif') ? (
          <div
            className="rounded-xl overflow-hidden flex justify-center"
            style={{ backgroundColor: 'var(--bg-stage)' }}
          >
            <UniversalMediaPlayer
              video={post.video}
              post={post}
              title={post.title}
              sourceUrl={post.url}
              priority
              boxStyle={drawerVideoBox}
              onAspect={(aspect) => {
                if (!postMediaAspect(post)) setLoadedVideoAspect(aspect);
              }}
              onOpenFullscreen={() => openReel([post], 0, post.title)}
            />
          </div>
        ) : post.mediaKind === 'embed' && post.embed ? (
          <div className="rounded-xl overflow-hidden" style={{ backgroundColor: 'var(--bg-stage)' }}>
            <UniversalEmbedPlayer
              embed={post.embed}
              title={post.title}
              sourceUrl={post.url}
              onOpenFullscreen={() => openReel([post], 0, post.title)}
            />
          </div>
        ) : post.imageUrl || post.gallery?.[0]?.url ? (
          <div
            className="relative rounded-xl overflow-hidden flex justify-center"
            style={{ backgroundColor: 'var(--bg-stage)' }}
            onPointerEnter={() =>
              preloadImageUrl(post.gallery?.[0]?.originalUrl || post.originalImageUrl)
            }
          >
            <ProgressiveImage
              src={post.gallery?.[0]?.url || post.imageUrl || ''}
              previewSrc={post.thumbnailUrl}
              alt={post.title}
              onClick={() => openReel([post], 0, post.title)}
              className="max-h-[55vh] w-auto object-contain cursor-zoom-in"
            />
            <button
              type="button"
              onClick={() => openReel([post], 0, post.title)}
              aria-label="Expand image fullscreen"
              className="absolute bottom-2.5 right-2.5 p-2 rounded-lg bg-black/65 text-white hover:bg-black/85"
            >
              <Maximize2 className="w-4 h-4" />
            </button>
          </div>
        ) : null}

        {post.selftext && (
          <div
            className="p-4 rounded-xl border"
            style={{
              backgroundColor: 'var(--bg-elevated)',
              borderColor: 'var(--border-subtle)',
              color: 'var(--text-primary)',
            }}
          >
            <MarkdownRenderer
              text={post.selftext}
              onSubredditClick={(s) => {
                if (!embedded) onClose();
                openSubreddit(s);
              }}
              onUserClick={openUserProfile}
            />
          </div>
        )}

        {/* Post Vote & Save Strip */}
        <div
          className="py-2.5 border-y flex items-center justify-between gap-3 flex-wrap"
          style={{ borderColor: 'var(--border-subtle)' }}
        >
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => votePost(post, 1)}
              aria-label="Upvote post"
              className="min-h-[36px] px-2.5 rounded-lg hover:bg-[var(--bg-hover)] flex items-center gap-1.5 text-xs font-mono-tabular font-semibold"
              style={{ color: post.likes === 1 ? 'var(--upvote)' : 'var(--text-primary)' }}
            >
              <ArrowBigUp className={`w-4 h-4 ${post.likes === 1 ? 'fill-current' : ''}`} />
              <span>{post.score.toLocaleString()}</span>
            </button>
            <button
              type="button"
              onClick={() => votePost(post, -1)}
              aria-label="Downvote post"
              className="min-h-[36px] px-2 rounded-lg hover:bg-[var(--bg-hover)]"
              style={{ color: post.likes === -1 ? 'var(--downvote)' : 'var(--text-secondary)' }}
            >
              <ArrowBigDown className={`w-4 h-4 ${post.likes === -1 ? 'fill-current' : ''}`} />
            </button>
            <button
              type="button"
              onClick={() => toggleSavePost(post)}
              className="min-h-[38px] px-2.5 rounded-lg hover:bg-[var(--bg-hover)] flex items-center gap-1.5 text-xs"
              style={{ color: post.saved ? 'var(--save)' : 'var(--text-secondary)' }}
            >
              <Bookmark className={`w-4 h-4 ${post.saved ? 'fill-current' : ''}`} />
              <span>{post.saved ? 'Saved' : 'Save'}</span>
            </button>
            <button
              type="button"
              onClick={async () => {
                const res = await sharePostLink({
                  title: post.title,
                  url: `https://www.reddit.com${post.permalink}`,
                });
                if (res === 'copied') {
                  pushToast({ message: 'Post link copied.', tone: 'info' });
                }
              }}
              aria-label="Share post"
              className="min-h-[38px] px-2.5 rounded-lg hover:bg-[var(--bg-hover)] flex items-center gap-1.5 text-xs"
              style={{ color: 'var(--text-secondary)' }}
            >
              <Share2 className="w-3.5 h-3.5" />
              <span>Share</span>
            </button>
          </div>

          <div className="flex items-center gap-2 text-xs font-mono-tabular" style={{ color: 'var(--text-muted)' }}>
            <MessageSquare className="w-3.5 h-3.5" />
            <span>{post.numComments} comments</span>
            <span>·</span>
            <span>{Math.round(post.upvoteRatio * 100)}% upvoted</span>
          </div>
        </div>

        {/* Top-Level Comment Composer */}
        <form onSubmit={handleSubmitTopLevel} className="space-y-2">
          <textarea
            value={newCommentText}
            onChange={(e) => setNewCommentText(e.target.value)}
            placeholder={
              account.connected
                ? `Comment as u/${account.username}...`
                : 'Connect your Reddit account to submit comments...'
            }
            aria-label="Write a comment"
            rows={2}
            className="w-full p-3 text-sm rounded-xl border bg-transparent resize-y"
            style={{
              borderColor: 'var(--border-subtle)',
              color: 'var(--text-primary)',
            }}
          />
          <div className="flex justify-end">
            <button
              type="submit"
              disabled={!newCommentText.trim() || submitting}
              className="px-4 py-2 rounded-lg text-xs font-semibold flex items-center gap-1.5 disabled:opacity-40"
              style={{
                backgroundColor: 'var(--accent)',
                color: 'var(--accent-fg)',
              }}
            >
              <Send className="w-3.5 h-3.5" />
              <span>{submitting ? 'Posting...' : 'Comment'}</span>
            </button>
          </div>
        </form>

        {/* Comment Sort & Search Bar */}
        {/* Comments Sort, Search & Subtle Sticky Jump Controls */}
        <div
          className="sticky top-0 z-10 -mx-4 md:-mx-6 px-4 md:px-6 py-2 border-y flex flex-wrap items-center justify-between gap-2 backdrop-blur-md"
          style={{
            backgroundColor: 'color-mix(in srgb, var(--bg-surface) 92%, transparent)',
            borderColor: 'var(--border-subtle)',
          }}
        >
          <div className="flex items-center gap-1 overflow-x-auto">
            {COMMENT_SORTS.map((cs) => (
              <button
                key={cs.id}
                type="button"
                onClick={() => setSort(cs.id)}
                className="px-2.5 py-1 text-xs font-medium rounded-md whitespace-nowrap transition-colors"
                style={{
                  backgroundColor: sort === cs.id ? 'var(--accent-soft)' : 'transparent',
                  color: sort === cs.id ? 'var(--accent)' : 'var(--text-secondary)',
                }}
              >
                {cs.label}
              </button>
            ))}
          </div>

          <div className="flex items-center gap-1.5 flex-wrap">
            {settings.enableCommentJumpFab && !loading && comments.length > 1 && (
              <div
                data-testid="comment-jump-dock"
                className="inline-flex items-center rounded-md border overflow-hidden"
                style={{ borderColor: 'var(--border-subtle)' }}
              >
                <button
                  type="button"
                  onClick={() => jumpToComment('prev')}
                  title="Previous top-level comment"
                  aria-label="Previous top-level comment"
                  className="px-1.5 py-1 flex items-center justify-center hover:bg-[var(--bg-hover)]"
                  style={{ color: 'var(--text-secondary)' }}
                >
                  <ChevronUp className="w-3.5 h-3.5" />
                </button>
                <button
                  type="button"
                  onClick={() => jumpToComment('next')}
                  title="Next top-level comment"
                  aria-label="Next top-level comment"
                  className="px-1.5 py-1 border-x flex items-center justify-center hover:bg-[var(--bg-hover)]"
                  style={{ borderColor: 'var(--border-subtle)', color: 'var(--text-primary)' }}
                >
                  <ChevronDown className="w-3.5 h-3.5" />
                </button>
                <button
                  type="button"
                  onClick={() => jumpToComment('op')}
                  title="Jump to next OP comment"
                  aria-label="Jump to next OP comment"
                  className="px-2 py-1 text-[10.5px] font-mono-tabular font-semibold hover:bg-[var(--bg-hover)]"
                  style={{ color: 'var(--accent)' }}
                >
                  OP
                </button>
              </div>
            )}
            {settings.enableSourceFinder && (
              <button
                type="button"
                onClick={() => setSourceOnly((v) => !v)}
                aria-pressed={sourceOnly}
                data-testid="comments-source-filter-btn"
                title="Find source, sauce, creator links, and OP replies"
                className="px-2.5 py-1 text-xs rounded-md border flex items-center gap-1 transition-colors"
                style={{
                  borderColor: sourceOnly ? 'var(--accent)' : 'var(--border-subtle)',
                  backgroundColor: sourceOnly ? 'var(--accent-soft)' : 'transparent',
                  color: sourceOnly ? 'var(--accent)' : 'var(--text-secondary)',
                }}
              >
                <Sparkles className="w-3 h-3" />
                <span>Source{sourceMatches.length > 0 ? ` (${sourceMatches.length})` : ''}</span>
              </button>
            )}
            <button
              type="button"
              onClick={() => setOpOnly((v) => !v)}
              className="px-2 py-1 text-xs rounded-md border"
              style={{
                borderColor: opOnly ? 'var(--accent)' : 'var(--border-subtle)',
                color: opOnly ? 'var(--accent)' : 'var(--text-secondary)',
              }}
            >
              OP only
            </button>
            <div className="relative">
              <Search
                className="w-3.5 h-3.5 absolute left-2.5 top-1/2 -translate-y-1/2"
                style={{ color: 'var(--text-muted)' }}
              />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Find in thread"
                aria-label="Search within comments"
                className="pl-8 pr-2.5 py-1 text-xs rounded-md border bg-transparent w-[150px]"
                style={{ borderColor: 'var(--border-subtle)', color: 'var(--text-primary)' }}
              />
            </div>
          </div>
        </div>

        {/* Comments Tree */}
        {loading ? (
          <div className="space-y-3 py-4">
            {[1, 2, 3].map((k) => (
              <div
                key={k}
                className="h-20 rounded-xl animate-pulse"
                style={{ backgroundColor: 'var(--bg-elevated)' }}
              />
            ))}
          </div>
        ) : loadError ? (
          <div className="py-10 text-center text-sm space-y-3" style={{ color: 'var(--text-muted)' }}>
            <p>{loadError}</p>
            <button
              type="button"
              onClick={() => setReloadNonce((n) => n + 1)}
              className="px-4 py-2 rounded-lg border text-xs font-semibold hover:bg-[var(--bg-hover)]"
              style={{ borderColor: 'var(--border-strong)', color: 'var(--text-primary)' }}
            >
              Retry loading comments
            </button>
          </div>
        ) : comments.length === 0 ? (
          <div className="py-12 text-center text-sm" style={{ color: 'var(--text-muted)' }}>
            No comments yet.
          </div>
        ) : sourceOnly && sourceMatches.length === 0 ? (
          <div className="py-10 text-center text-xs space-y-2" style={{ color: 'var(--text-muted)' }}>
            <p>No source links or sauce mentions found in loaded comments.</p>
            <button
              type="button"
              onClick={() => setSourceOnly(false)}
              className="underline font-medium"
              style={{ color: 'var(--accent)' }}
            >
              Show all comments
            </button>
          </div>
        ) : (
          <div>
            {comments.map(renderComment)}
            {moreIds.length > 0 && (
              <div className="pt-4">
                <button
                  type="button"
                  onClick={handleLoadMoreComments}
                  disabled={loadingMore}
                  className="w-full py-2.5 rounded-lg border text-xs font-medium hover:bg-[var(--bg-hover)]"
                  style={{ borderColor: 'var(--border-strong)', color: 'var(--text-primary)' }}
                >
                  {loadingMore
                    ? 'Loading more comments...'
                    : `Load more comments (${moreIds.length} remaining)`}
                </button>
              </div>
            )}
          </div>
        )}
      </div>
      </div>
    </div>
  );

  if (embedded) return drawerContent;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={`Comments for ${post.title}`}
      className="fixed inset-0 z-40 bg-black/55 backdrop-blur-[2px] flex justify-end"
      onClick={onClose}
    >
      <div
        className={`w-full h-full transition-[max-width] duration-200 ${
          activeCommentsFullscreen ? 'max-w-full' : 'max-w-[780px]'
        }`}
        onClick={(e) => e.stopPropagation()}
        onTouchStart={(e) => {
          if (e.touches.length === 1 && e.touches[0].clientX < 48) {
            swipeStartRef.current = {
              x: e.touches[0].clientX,
              y: e.touches[0].clientY,
              time: Date.now(),
            };
          } else {
            swipeStartRef.current = null;
          }
        }}
        onTouchEnd={(e) => {
          const start = swipeStartRef.current;
          swipeStartRef.current = null;
          if (!start || e.changedTouches.length !== 1) return;
          const dx = e.changedTouches[0].clientX - start.x;
          const dy = e.changedTouches[0].clientY - start.y;
          if (dx > 85 && Math.abs(dx) > Math.abs(dy) * 1.5 && Date.now() - start.time < 500) {
            onClose();
          }
        }}
      >
        {drawerContent}
      </div>
    </div>
  );
}
