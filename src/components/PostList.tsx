import React, { useEffect, useState } from 'react';
import { useInfiniteAutoload } from '../hooks/useInfiniteAutoload';
import { useReelContinues } from '../hooks/useReelContinues';
import type { RankedPost, RedditPost } from '../core/types';
import { useViewerStore } from '../store/viewerStore';
import { PostCard } from './PostCard';
import { QuickScrollScrubber } from './QuickScrollScrubber';
import { FlairGroupedSections } from './FlairGroupedSections';

const STEP = 24;
/** How far each list was opened up, so coming back (or undo) finds the same height. */
const opened = new Map<string, number>();

interface PostListProps {
  posts: Array<RedditPost | RankedPost>;
  /** Title shown in the reel. */
  title: string;
  /** Names the list. Another list starts at the top again. */
  listKey: string;
  grid?: boolean;
  /** Shown above a post, such as why it is suggested. */
  note?: (post: RedditPost, index: number) => React.ReactNode;
  isNew?: (post: RedditPost) => boolean;
  hasMore?: boolean;
  loadingMore?: boolean;
  onLoadMore?: () => Promise<void>;
  scrubber?: Partial<React.ComponentProps<typeof QuickScrollScrubber>>;
}

/** The one list all pages with posts use: any layout, and only as many cards as have been scrolled to. */
export function PostList({ posts, title, listKey, grid, note, isNew, hasMore = false, loadingMore = false, onLoadMore, scrubber }: PostListProps) {
  const { settings, openReel, reverseOrder, pendingScrollAnchor, groupByFlair } = useViewerStore();
  const [visible, setVisible] = useState(() => opened.get(listKey) || STEP);

  useEffect(() => {
    setVisible(opened.get(listKey) || STEP);
  }, [listKey]);
  useEffect(() => {
    opened.set(listKey, visible);
    if (opened.size > 40) opened.delete(opened.keys().next().value as string);
  }, [listKey, visible]);

  useReelContinues(posts, hasMore, onLoadMore);

  // Leaving the reel far down the list: open the list up to there
  const anchorIndex = pendingScrollAnchor ? posts.findIndex((p) => p.id === pendingScrollAnchor.postId) : -1;
  const fromEnd = reverseOrder ? posts.length - 1 - anchorIndex : anchorIndex;
  const count = anchorIndex >= 0 ? Math.max(visible, fromEnd + 8) : visible;
  useEffect(() => {
    if (count > visible) setVisible(count);
  }, [count, visible]);

  const shown = reverseOrder ? posts.slice(-count) : posts.slice(0, count);
  const offset = reverseOrder ? posts.length - shown.length : 0;
  const more = shown.length < posts.length;

  const loadMore = async () => {
    if (more) setVisible((v) => Math.max(v, count) + STEP);
    // Asked for before the end is reached, so scrolling does not stop there
    if (hasMore && posts.length - shown.length < STEP * 2) await onLoadMore?.();
  };
  const sentinel = useInfiniteAutoload({
    enabled: more || (hasMore && posts.length > 0),
    loading: !more && loadingMore,
    thresholdPx: 2200,
    itemCount: shown.length,
    direction: reverseOrder ? 'top' : 'bottom',
    onLoadMore: loadMore,
  });

  const layout = grid ? 'gallery' : settings.layoutMode === 'split' ? 'card' : settings.layoutMode;
  const box =
    layout === 'gallery'
      ? 'grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-3.5'
      : layout === 'broadsheet'
        ? 'grid grid-cols-1 md:grid-cols-2 gap-x-8 gap-y-6'
        : layout === 'compact'
          ? 'rounded-xl border overflow-hidden border-[var(--border-subtle)]'
          : 'space-y-4';

  const indexByFullName = new Map<string, number>();
  posts.forEach((p, idx) => indexByFullName.set(p.fullName, idx));

  const renderCards = (items: Array<RedditPost | RankedPost>, allowLead: boolean) => (
    <div className={box}>
      {items.map((post, idx) => {
        const postIdx = indexByFullName.get(post.fullName) ?? offset + idx;
        const above = note?.(post, postIdx);
        const lead = allowLead && layout === 'broadsheet' && idx === 0 && !reverseOrder;
        return (
          <div key={post.fullName} data-feed-post-index={postIdx} className={`viewer-feed-item relative min-w-0 ${lead ? 'md:col-span-2' : ''}`}>
            {above}
            {isNew?.(post) && (
              <span
                data-testid="new-mark"
                className="absolute -top-2 left-3 z-10 px-1.5 py-0.5 rounded-md text-[10.5px] font-semibold pointer-events-none"
                style={{ backgroundColor: 'var(--accent)', color: 'var(--accent-fg)' }}
              >
                New
              </span>
            )}
            <PostCard
              post={post}
              layoutMode={layout}
              isLead={lead}
              onOpenReel={(slideIdx, vm) => openReel(posts, postIdx, title, slideIdx, vm)}
            />
          </div>
        );
      })}
    </div>
  );

  return (
    <>
      {groupByFlair && shown.length > 0 ? (
        <FlairGroupedSections
          posts={shown}
          renderGroupPosts={(groupPosts) => renderCards(groupPosts, false)}
        />
      ) : (
        renderCards(shown, true)
      )}

      {(more || hasMore) && (
        <div className="pt-1 pb-6">
          <div ref={sentinel} className="w-full h-1" aria-hidden="true" />
          <button
            type="button"
            onClick={() => void loadMore()}
            disabled={!more && loadingMore}
            className="mx-auto block px-5 py-2.5 rounded-xl border text-xs font-medium hover:bg-[var(--bg-hover)] disabled:opacity-50"
            style={{ borderColor: 'var(--border-strong)', color: 'var(--text-primary)' }}
          >
            {!more && loadingMore ? 'Loading more posts…' : 'Load more posts'}
          </button>
        </div>
      )}

      {posts.length > 0 && (
        <QuickScrollScrubber
          posts={posts as RankedPost[]}
          hasMore={hasMore}
          onLoadMore={onLoadMore}
          onEnsureVisibleIndex={(idx) => setVisible((v) => Math.max(v, (reverseOrder ? posts.length - 1 - idx : idx) + 8))}
          {...scrubber}
        />
      )}
    </>
  );
}

/** Width of a page with a list of posts, for each layout. */
export function pageWidth(layout: string, grid = false): string {
  if (grid || layout === 'gallery') return 'max-w-[1380px]';
  if (layout === 'broadsheet') return 'max-w-[1100px]';
  if (layout === 'autofit') return 'w-full';
  if (layout === 'showcase') return 'max-w-[700px]';
  return 'max-w-[820px]';
}

export function ListPlaceholder({ grid = false }: { grid?: boolean }) {
  return (
    <div className={grid ? 'grid grid-cols-2 lg:grid-cols-4 gap-3.5' : 'space-y-4'} aria-label="Loading posts">
      {[1, 2, 3, 4].map((k) => (
        <div
          key={k}
          className="h-56 rounded-2xl border animate-pulse"
          style={{ backgroundColor: 'var(--bg-surface)', borderColor: 'var(--border-subtle)' }}
        />
      ))}
    </div>
  );
}
