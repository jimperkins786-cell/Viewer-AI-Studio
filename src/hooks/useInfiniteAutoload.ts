import { useEffect, useRef } from 'react';

interface UseInfiniteAutoloadOptions {
  enabled: boolean;
  loading: boolean;
  onLoadMore: () => void | Promise<void>;
  thresholdPx?: number;
  itemCount?: number;
  direction?: 'bottom' | 'top';
}

export function useInfiniteAutoload({
  enabled,
  loading,
  onLoadMore,
  thresholdPx = 2200,
  itemCount = 0,
  direction = 'bottom',
}: UseInfiniteAutoloadOptions) {
  const sentinelRef = useRef<HTMLDivElement>(null);
  const inFlightRef = useRef(false);
  const loadMoreRef = useRef(onLoadMore);
  loadMoreRef.current = onLoadMore;

  const trigger = () => {
    if (!enabled || loading || inFlightRef.current) return;
    inFlightRef.current = true;
    Promise.resolve(loadMoreRef.current()).finally(() => {
      window.setTimeout(() => {
        inFlightRef.current = false;
      }, 80);
    });
  };

  useEffect(() => {
    if (!enabled || loading) return;
    const scrollEl = document.getElementById('viewer-main-scroll');
    const sentinel = sentinelRef.current;

    const getScrollTop = () => (scrollEl ? scrollEl.scrollTop : window.scrollY);
    const getRemainingBottom = () =>
      scrollEl
        ? scrollEl.scrollHeight - (scrollEl.scrollTop + scrollEl.clientHeight)
        : document.documentElement.scrollHeight - (window.scrollY + window.innerHeight);

    let lastScrollTop = getScrollTop();

    const checkDistance = (fromScrollEvent: boolean) => {
      if (!enabled || loading || inFlightRef.current) return;
      if (direction === 'top') {
        const top = getScrollTop();
        const movingUp = top < lastScrollTop;
        lastScrollTop = top;
        // Fire on upward scroll entering top threshold, or immediately if slightly below top
        if (fromScrollEvent && top <= thresholdPx && (movingUp || top <= 220)) {
          trigger();
        }
      } else {
        if (getRemainingBottom() <= thresholdPx) trigger();
      }
    };

    let rafId: number | null = null;
    const onScroll = () => {
      if (rafId !== null) return;
      rafId = window.requestAnimationFrame(() => {
        rafId = null;
        checkDistance(true);
      });
    };

    scrollEl?.addEventListener('scroll', onScroll, { passive: true });
    window.addEventListener('scroll', onScroll, { passive: true });

    let observer: IntersectionObserver | null = null;
    if (sentinel && typeof IntersectionObserver !== 'undefined' && direction === 'bottom') {
      observer = new IntersectionObserver(
        (entries) => {
          if (entries.some((e) => e.isIntersecting)) trigger();
        },
        {
          root: scrollEl || null,
          rootMargin: `0px 0px ${thresholdPx}px 0px`,
        },
      );
      observer.observe(sentinel);
    }

    const immediateTimer =
      direction === 'bottom' ? window.setTimeout(() => checkDistance(false), 120) : null;

    return () => {
      if (immediateTimer !== null) window.clearTimeout(immediateTimer);
      if (rafId !== null) window.cancelAnimationFrame(rafId);
      scrollEl?.removeEventListener('scroll', onScroll);
      window.removeEventListener('scroll', onScroll);
      observer?.disconnect();
    };
  }, [enabled, loading, thresholdPx, itemCount, direction]);

  return sentinelRef;
}
