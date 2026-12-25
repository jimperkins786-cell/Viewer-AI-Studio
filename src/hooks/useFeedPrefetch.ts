import { useEffect } from 'react';
import { useViewerStore } from '../store/viewerStore';

const HOVER_MS = 110;

/**
 * Starts loading a feed as soon as the user aims for it: when the mouse rests on a link marked
 * with data-prefetch-sub or data-prefetch-feed, or when a finger or button goes down on it.
 */
export function useFeedPrefetch() {
  useEffect(() => {
    let timer: number | null = null;
    const clear = () => {
      if (timer !== null) window.clearTimeout(timer);
      timer = null;
    };
    const linkOf = (e: Event) =>
      (e.target as Element | null)?.closest?.<HTMLElement>('[data-prefetch-sub],[data-prefetch-feed]') || null;
    const start = (el: HTMLElement) => {
      const { prefetchSub, prefetchFeed } = el.dataset;
      void useViewerStore
        .getState()
        .prefetchFeed(prefetchSub ? { subreddit: prefetchSub } : { feedId: prefetchFeed });
    };
    const onOver = (e: PointerEvent) => {
      clear();
      const el = e.pointerType === 'mouse' ? linkOf(e) : null;
      if (el) timer = window.setTimeout(() => start(el), HOVER_MS);
    };
    const onDown = (e: PointerEvent) => {
      const el = linkOf(e);
      if (el) start(el);
    };
    document.addEventListener('pointerover', onOver, { passive: true });
    document.addEventListener('pointerdown', onDown, { passive: true });
    return () => {
      clear();
      document.removeEventListener('pointerover', onOver);
      document.removeEventListener('pointerdown', onDown);
    };
  }, []);
}
