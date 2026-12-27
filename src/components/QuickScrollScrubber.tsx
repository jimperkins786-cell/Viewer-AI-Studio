import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowDownToLine,
  ArrowUpToLine,
  CalendarClock,
  ChevronsUpDown,
  FastForward,
  Loader2,
  RotateCcw,
  Square,
  X,
} from 'lucide-react';
import type { RedditPost } from '../core/types';
import {
  findIndexByProgress,
  findIndexByTimestamp,
  formatShortDateAge,
} from '../core/qolLogic';
import { useViewerStore } from '../store/viewerStore';

interface QuickScrollScrubberProps {
  posts?: RedditPost[];
  itemCount?: number;
  itemLabel?: string;
  itemSelector?: string;
  showTimeJump?: boolean;
  hasMore?: boolean;
  isLibrary?: boolean;
  savedAtByPost?: Record<string, number>;
  indexing?: {
    active: boolean;
    loadedCount: number;
    oldestCreatedUtc: number | null;
    targetLabel: string;
  };
  onFastForward?: (opts: {
    targetCount?: number;
    targetUnixSec?: number;
    toEnd?: boolean;
    targetLabel?: string;
  }) => Promise<void>;
  onAbortFastForward?: () => void;
  onLoadMore?: () => Promise<void>;
  onEnsureVisibleIndex?: (idx: number) => void;
  open?: boolean;
  onClose?: () => void;
}

const TIME_PRESETS = [
  { label: '1w', weeks: 1 },
  { label: '2w', weeks: 2 },
  { label: '1mo', weeks: 4.35 },
  { label: '3mo', weeks: 13 },
  { label: '6mo', weeks: 26 },
  { label: '1y', weeks: 52 },
];

export function QuickScrollScrubber({
  posts,
  itemCount,
  itemLabel = 'Post',
  itemSelector,
  showTimeJump,
  hasMore = false,
  isLibrary = false,
  savedAtByPost,
  indexing,
  onFastForward,
  onAbortFastForward,
  onLoadMore,
  onEnsureVisibleIndex,
  open: controlledOpen,
  onClose,
}: QuickScrollScrubberProps) {
  const {
    settings,
    pushToast,
    quickScrollOpen,
    setQuickScrollOpen,
    reverseOrder,
    anchorClimbActive,
    exitReverseScroll,
  } = useViewerStore();
  const isOpen = controlledOpen !== undefined ? controlledOpen : quickScrollOpen;
  const closePanel = useCallback(() => {
    if (onClose) onClose();
    else setQuickScrollOpen(false);
  }, [onClose, setQuickScrollOpen]);

  useEffect(() => {
    if (!isOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        closePanel();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [isOpen, closePanel]);

  const [sliderIdx, setSliderIdx] = useState(0);
  const [dateMode, setDateMode] = useState<'created' | 'saved'>('created');
  const [customAmount, setCustomAmount] = useState('4');
  const [customUnit, setCustomUnit] = useState<'weeks' | 'months'>('weeks');
  const [stepping, setStepping] = useState(false);

  const postList = posts ?? [];
  const totalCount = posts ? postList.length : (itemCount ?? 0);
  const effectiveShowTimeJump = showTimeJump ?? (Boolean(posts) && postList.length > 0);
  const postsRef = useRef(postList);
  postsRef.current = postList;

  const clampedSliderIdx = Math.min(Math.max(0, sliderIdx), Math.max(0, totalCount - 1));
  const previewPost = posts ? postList[clampedSliderIdx] : undefined;

  const oldestLoadedUtc = useMemo(() => {
    if (!effectiveShowTimeJump || postList.length === 0) return null;
    let min = Infinity;
    for (const p of postList) {
      const ts =
        dateMode === 'saved' && savedAtByPost?.[p.fullName]
          ? Math.floor(savedAtByPost[p.fullName] / 1000)
          : p.createdUtc;
      if (ts && ts < min) min = ts;
    }
    return Number.isFinite(min) ? min : null;
  }, [effectiveShowTimeJump, postList, dateMode, savedAtByPost]);

  const findTargetElement = (safeIdx: number, list: RedditPost[]): HTMLElement | null => {
    const post = list[safeIdx];
    if (post) {
      const byPost = document.querySelector<HTMLElement>(`[data-post-id="${post.id}"]`);
      if (byPost) return byPost;
    }
    if (itemSelector) {
      const attrMatch = itemSelector.match(/^\[([a-zA-Z0-9_-]+)\]$/);
      if (attrMatch) {
        const direct = document.querySelector<HTMLElement>(`[${attrMatch[1]}="${safeIdx}"]`);
        if (direct) return direct;
      }
      const all = document.querySelectorAll<HTMLElement>(itemSelector);
      if (all[safeIdx]) return all[safeIdx];
    }
    return null;
  };

  const scrollToIndex = (targetIdx: number, list: RedditPost[] = postList, explicitTotal?: number) => {
    const total = explicitTotal ?? (posts ? list.length : totalCount);
    if (total <= 0) return;
    const safeIdx = Math.max(0, Math.min(total - 1, targetIdx));
    const isFarOrEdge =
      safeIdx === 0 ||
      safeIdx >= total - 3 ||
      Math.abs(safeIdx - clampedSliderIdx) > 12;
    const behavior: ScrollBehavior = isFarOrEdge ? 'instant' : 'smooth';

    setSliderIdx(safeIdx);
    onEnsureVisibleIndex?.(safeIdx);

    // Proactively kick off the next page fetch on the same frame when jumping near/to the bottom
    if (hasMore && onLoadMore && safeIdx >= total - 4) {
      void onLoadMore();
    }

    const performScroll = () => {
      const el = findTargetElement(safeIdx, list);
      if (el) {
        el.scrollIntoView({ behavior, block: 'start' });
        return;
      }
      const scrollEl = document.getElementById('viewer-main-scroll');
      const ratio = safeIdx / Math.max(1, total - 1);
      if (scrollEl) {
        scrollEl.scrollTo({
          top: Math.round(ratio * Math.max(0, scrollEl.scrollHeight - scrollEl.clientHeight)),
          behavior,
        });
      } else {
        window.scrollTo({
          top: Math.round(ratio * Math.max(0, document.documentElement.scrollHeight - window.innerHeight)),
          behavior,
        });
      }
    };

    // If the target element is already in the DOM, jump immediately; otherwise wait one animation frame after expanding visibleCount
    if (findTargetElement(safeIdx, list)) {
      performScroll();
    } else {
      window.requestAnimationFrame(() => {
        window.requestAnimationFrame(performScroll);
      });
    }
  };

  const jumpPosition = async (progress: number, deepEnd = false) => {
    if (progress === 0) {
      setSliderIdx(0);
      onEnsureVisibleIndex?.(0);
      const scrollTopNow = () => {
        const scrollEl = document.getElementById('viewer-main-scroll');
        if (scrollEl) scrollEl.scrollTo({ top: 0, behavior: 'instant' });
        else window.scrollTo({ top: 0, behavior: 'instant' });
      };
      if (reverseOrder) {
        window.requestAnimationFrame(() => {
          window.requestAnimationFrame(scrollTopNow);
        });
      } else {
        scrollTopNow();
      }
      return;
    }

    if (deepEnd && onFastForward && hasMore) {
      await onFastForward({ toEnd: true, targetLabel: 'bottom of history' });
      window.requestAnimationFrame(() => {
        const scrollEl = document.getElementById('viewer-main-scroll');
        if (scrollEl) {
          scrollEl.scrollTo({ top: scrollEl.scrollHeight, behavior: 'instant' });
        }
      });
      return;
    }

    if (progress >= 1 && totalCount > 0) {
      const lastIdx = totalCount - 1;
      setSliderIdx(lastIdx);
      onEnsureVisibleIndex?.(lastIdx);
      if (hasMore && onLoadMore) {
        void onLoadMore();
      }
      window.requestAnimationFrame(() => {
        window.requestAnimationFrame(() => {
          const el = findTargetElement(lastIdx, postList);
          if (el) {
            el.scrollIntoView({ behavior: 'instant', block: 'end' });
          } else {
            const scrollEl = document.getElementById('viewer-main-scroll');
            if (scrollEl) {
              scrollEl.scrollTo({ top: scrollEl.scrollHeight, behavior: 'instant' });
            } else {
              window.scrollTo({ top: document.documentElement.scrollHeight, behavior: 'instant' });
            }
          }
        });
      });
      return;
    }

    const idx = findIndexByProgress(totalCount, progress);
    scrollToIndex(idx);
  };

  const jumpByWeeksAgo = async (weeks: number, label: string) => {
    if (!effectiveShowTimeJump) return;
    const targetUnixSec = Math.floor(Date.now() / 1000 - weeks * 7 * 86400);

    if (
      onFastForward &&
      hasMore &&
      (!oldestLoadedUtc || oldestLoadedUtc > targetUnixSec)
    ) {
      await onFastForward({
        targetUnixSec,
        targetLabel: `${label} ago`,
      });
    } else if (!onFastForward && onLoadMore && hasMore && (!oldestLoadedUtc || oldestLoadedUtc > targetUnixSec)) {
      setStepping(true);
      try {
        await onLoadMore();
      } finally {
        setStepping(false);
      }
    }

    window.setTimeout(() => {
      const latestPosts = postsRef.current;
      const idx = findIndexByTimestamp(latestPosts, targetUnixSec, savedAtByPost, dateMode);
      scrollToIndex(idx, latestPosts, latestPosts.length);
      const matched = latestPosts[idx];
      if (matched) {
        const matchedTs =
          dateMode === 'saved' && savedAtByPost?.[matched.fullName]
            ? Math.floor(savedAtByPost[matched.fullName] / 1000)
            : matched.createdUtc;
        pushToast({
          message: `Jumped to #${idx + 1} (${formatShortDateAge(matchedTs)}).`,
          tone: 'info',
        });
      }
    }, 60);
  };

  const handleCustomSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const num = Math.max(1, Math.min(260, Number(customAmount) || 1));
    const weeks = customUnit === 'months' ? num * 4.35 : num;
    const label = `${num} ${customUnit === 'months' ? (num === 1 ? 'month' : 'months') : num === 1 ? 'week' : 'weeks'}`;
    void jumpByWeeksAgo(weeks, label);
  };

  if (!settings.enableQuickScroll || !isOpen) return null;

  return (
    <div
      className="fixed inset-0 z-50 bg-black/45 backdrop-blur-[1px] flex items-start justify-center sm:justify-end pt-14 sm:pt-16 px-3 sm:pr-5"
      onClick={closePanel}
    >
      <div
        data-testid="quick-scroll-panel"
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-[340px] p-3.5 rounded-2xl border shadow-2xl space-y-3"
        style={{
          backgroundColor: 'var(--bg-surface)',
          borderColor: 'var(--border-strong)',
        }}
      >
        {/* Header */}
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-1.5">
            {effectiveShowTimeJump ? (
              <CalendarClock className="w-4 h-4" style={{ color: 'var(--accent)' }} />
            ) : (
              <ChevronsUpDown className="w-4 h-4" style={{ color: 'var(--accent)' }} />
            )}
            <span className="font-display text-xs font-bold" style={{ color: 'var(--text-primary)' }}>
              {effectiveShowTimeJump ? 'Quick Scroll & Time Jump' : 'Quick Scroll'}
            </span>
          </div>
          <div className="flex items-center gap-2">
            <span className="font-mono-tabular text-[11px]" style={{ color: 'var(--text-muted)' }}>
              {totalCount} loaded
            </span>
            <button
              type="button"
              onClick={closePanel}
              aria-label="Close quick scroll panel"
              className="p-1 rounded-md hover:bg-[var(--bg-hover)]"
              style={{ color: 'var(--text-muted)' }}
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>

        {/* Live Background Fast-Forward Progress */}
        {(indexing?.active || stepping) && (
          <div
            className="p-2.5 rounded-xl border flex items-center justify-between gap-2 text-xs"
            style={{
              backgroundColor: 'var(--accent-soft)',
              borderColor: 'var(--accent)',
              color: 'var(--text-primary)',
            }}
          >
            <div className="min-w-0 flex items-center gap-2">
              <Loader2 className="w-3.5 h-3.5 animate-spin shrink-0" style={{ color: 'var(--accent)' }} />
              <div className="truncate">
                <div className="font-semibold truncate">
                  Indexing {indexing?.loadedCount ?? totalCount} items
                </div>
                {indexing?.oldestCreatedUtc && (
                  <div className="text-[10.5px] font-mono-tabular" style={{ color: 'var(--text-secondary)' }}>
                    Back to {formatShortDateAge(indexing.oldestCreatedUtc)}
                  </div>
                )}
              </div>
            </div>
            {onAbortFastForward && (
              <button
                type="button"
                onClick={onAbortFastForward}
                className="px-2 py-1 rounded-lg bg-red-500/20 text-red-400 text-[11px] font-semibold flex items-center gap-1 shrink-0"
              >
                <Square className="w-2.5 h-2.5 fill-current" />
                <span>Stop</span>
              </button>
            )}
          </div>
        )}

        {/* Exit Backwards Scroll shortcut whenever Reverse Scroll or Anchor Climb is active */}
        {(reverseOrder || anchorClimbActive) && (
          <button
            type="button"
            data-testid="quick-scroll-exit-reverse"
            onClick={() => {
              exitReverseScroll();
              closePanel();
            }}
            className="w-full py-2 px-3 rounded-lg text-xs font-semibold flex items-center justify-center gap-1.5"
            style={{ backgroundColor: 'var(--accent)', color: 'var(--accent-fg)' }}
          >
            <RotateCcw className="w-3.5 h-3.5" />
            <span>Exit backwards scroll · Back to top (#1)</span>
          </button>
        )}

        {/* Top / Middle / Bottom / Deep End */}
        <div className="grid grid-cols-3 gap-1.5">
          <button
            type="button"
            onClick={() => void jumpPosition(0)}
            data-testid="quick-scroll-top"
            className="py-1.5 px-2 rounded-lg border text-xs font-medium flex items-center justify-center gap-1 hover:bg-[var(--bg-hover)]"
            style={{ borderColor: 'var(--border-subtle)', color: 'var(--text-primary)' }}
          >
            <ArrowUpToLine className="w-3.5 h-3.5" />
            <span>{reverseOrder ? 'Top (Earliest)' : 'Top'}</span>
          </button>
          <button
            type="button"
            onClick={() => void jumpPosition(0.5)}
            data-testid="quick-scroll-middle"
            className="py-1.5 px-2 rounded-lg border text-xs font-medium hover:bg-[var(--bg-hover)]"
            style={{ borderColor: 'var(--border-subtle)', color: 'var(--text-primary)' }}
          >
            Middle
          </button>
          <button
            type="button"
            onClick={() => void jumpPosition(1)}
            data-testid="quick-scroll-bottom"
            className="py-1.5 px-2 rounded-lg border text-xs font-medium flex items-center justify-center gap-1 hover:bg-[var(--bg-hover)]"
            style={{ borderColor: 'var(--border-subtle)', color: 'var(--text-primary)' }}
          >
            <ArrowDownToLine className="w-3.5 h-3.5" />
            <span>{reverseOrder ? 'Bottom (#1)' : 'Bottom'}</span>
          </button>
        </div>

        {onFastForward && hasMore && !indexing?.active && (
          <button
            type="button"
            onClick={() => void jumpPosition(1, true)}
            className="w-full py-1.5 px-2.5 rounded-lg border text-xs font-semibold flex items-center justify-center gap-1.5 hover:bg-[var(--bg-hover)]"
            style={{
              borderColor: 'var(--border-strong)',
              backgroundColor: 'var(--bg-elevated)',
              color: 'var(--accent)',
            }}
          >
            <FastForward className="w-3.5 h-3.5" />
            <span>Fast-Forward Index All the Way Down</span>
          </button>
        )}

        {/* Scrubber Slider */}
        {totalCount > 1 && (
          <div className="space-y-1">
            <div className="flex items-center justify-between text-[11px] font-mono-tabular">
              <span style={{ color: 'var(--text-secondary)' }}>
                {itemLabel} #{clampedSliderIdx + 1} / {totalCount}
              </span>
              {previewPost && effectiveShowTimeJump && (
                <span style={{ color: 'var(--text-muted)' }}>
                  {formatShortDateAge(
                    dateMode === 'saved' && savedAtByPost?.[previewPost.fullName]
                      ? Math.floor(savedAtByPost[previewPost.fullName] / 1000)
                      : previewPost.createdUtc,
                  )}
                </span>
              )}
            </div>
            <input
              type="range"
              min={0}
              max={Math.max(0, totalCount - 1)}
              value={clampedSliderIdx}
              onChange={(e) => {
                const next = Number(e.target.value);
                setSliderIdx(next);
              }}
              onMouseUp={() => scrollToIndex(clampedSliderIdx)}
              onTouchEnd={() => scrollToIndex(clampedSliderIdx)}
              onKeyUp={() => scrollToIndex(clampedSliderIdx)}
              aria-label="Scrub position"
              className="w-full accent-[var(--accent)] cursor-pointer"
            />
          </div>
        )}

        {/* Time Jump Section — only shown for timestamped post feeds */}
        {effectiveShowTimeJump && (
          <div
            data-testid="quick-scroll-time-section"
            className="pt-2 border-t space-y-2"
            style={{ borderColor: 'var(--border-subtle)' }}
          >
            <div className="flex items-center justify-between gap-2">
              <span className="text-[11px] font-semibold" style={{ color: 'var(--text-secondary)' }}>
                Jump back in time
              </span>
              {isLibrary && (
                <div
                  className="inline-flex rounded-md border p-0.5 text-[10px]"
                  style={{ borderColor: 'var(--border-subtle)' }}
                >
                  <button
                    type="button"
                    onClick={() => setDateMode('created')}
                    className="px-1.5 py-0.5 rounded font-medium"
                    style={{
                      backgroundColor: dateMode === 'created' ? 'var(--accent-soft)' : 'transparent',
                      color: dateMode === 'created' ? 'var(--accent)' : 'var(--text-muted)',
                    }}
                  >
                    Post date
                  </button>
                  <button
                    type="button"
                    onClick={() => setDateMode('saved')}
                    className="px-1.5 py-0.5 rounded font-medium"
                    style={{
                      backgroundColor: dateMode === 'saved' ? 'var(--accent-soft)' : 'transparent',
                      color: dateMode === 'saved' ? 'var(--accent)' : 'var(--text-muted)',
                    }}
                  >
                    Saved date
                  </button>
                </div>
              )}
            </div>

            <div className="grid grid-cols-6 gap-1">
              {TIME_PRESETS.map((p) => (
                <button
                  key={p.label}
                  type="button"
                  disabled={indexing?.active}
                  onClick={() => void jumpByWeeksAgo(p.weeks, p.label)}
                  className="py-1 rounded-md border text-[11px] font-mono-tabular font-medium hover:bg-[var(--bg-hover)] disabled:opacity-40"
                  style={{ borderColor: 'var(--border-subtle)', color: 'var(--text-primary)' }}
                >
                  {p.label}
                </button>
              ))}
            </div>

            <form onSubmit={handleCustomSubmit} className="flex items-center gap-1.5">
              <input
                type="number"
                min={1}
                max={260}
                value={customAmount}
                onChange={(e) => setCustomAmount(e.target.value)}
                aria-label="Number of weeks or months ago"
                className="w-16 px-2 py-1 rounded-lg border bg-transparent text-xs font-mono-tabular text-center"
                style={{ borderColor: 'var(--border-subtle)', color: 'var(--text-primary)' }}
              />
              <select
                value={customUnit}
                onChange={(e) => setCustomUnit(e.target.value as 'weeks' | 'months')}
                aria-label="Time jump unit"
                className="flex-1 px-2 py-1 rounded-lg border text-xs"
                style={{
                  backgroundColor: 'var(--bg-elevated)',
                  borderColor: 'var(--border-subtle)',
                  color: 'var(--text-primary)',
                }}
              >
                <option value="weeks">weeks ago</option>
                <option value="months">months ago</option>
              </select>
              <button
                type="submit"
                disabled={indexing?.active}
                className="px-3 py-1 rounded-lg text-xs font-semibold disabled:opacity-40"
                style={{ backgroundColor: 'var(--accent)', color: 'var(--accent-fg)' }}
              >
                Go
              </button>
            </form>
          </div>
        )}
      </div>
    </div>
  );
}
