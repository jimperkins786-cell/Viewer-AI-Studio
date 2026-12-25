import { useLayoutEffect } from 'react';
import { useViewerStore } from '../store/viewerStore';

/**
 * Restores and briefly stabilizes `#viewer-main-scroll` onto `pendingScrollAnchor.postId`
 * after Reverse Scroll, Read Sweep / Undo, or exiting Fullscreen Reel mode.
 * Automatically aborts stabilization the instant the user scrolls or touches the viewport.
 */
export function useScrollAnchorRestore(deps: readonly unknown[] = []): void {
  const pendingScrollAnchor = useViewerStore((s) => s.pendingScrollAnchor);
  const clearPendingScrollAnchor = useViewerStore((s) => s.clearPendingScrollAnchor);

  useLayoutEffect(() => {
    if (!pendingScrollAnchor) return;
    const targetPostId = pendingScrollAnchor.postId;
    const targetTopOffset = pendingScrollAnchor.topOffset;
    const scrollEl = document.getElementById('viewer-main-scroll');
    if (!scrollEl) return;

    const alignAnchor = () => {
      const anchorEl = scrollEl.querySelector<HTMLElement>(`[data-post-id="${targetPostId}"]`);
      if (!anchorEl) return false;
      const containerTop = scrollEl.getBoundingClientRect().top;
      const currentOffset = anchorEl.getBoundingClientRect().top - containerTop;
      const delta = currentOffset - targetTopOffset;
      if (Math.abs(delta) > 1) {
        scrollEl.dataset.programmaticScrollUntil = String(Date.now() + 800);
        scrollEl.scrollTop = Math.max(0, scrollEl.scrollTop + delta);
        useViewerStore.getState().setChromeHidden(false);
      }
      return true;
    };

    const aligned = alignAnchor();
    if (!aligned) {
      // Wait briefly in case posts are still mounting before clearing stale anchor
      const fallbackClear = window.setTimeout(() => {
        if (!alignAnchor()) {
          clearPendingScrollAnchor();
        } else {
          clearPendingScrollAnchor();
        }
      }, 650);
      return () => window.clearTimeout(fallbackClear);
    }

    clearPendingScrollAnchor();

    let stopped = false;
    let ro: ResizeObserver | null = null;
    const timers: number[] = [];

    const stopStabilizing = () => {
      if (stopped) return;
      stopped = true;
      ro?.disconnect();
      timers.forEach((id) => window.clearTimeout(id));
      scrollEl.removeEventListener('wheel', stopStabilizing);
      scrollEl.removeEventListener('touchstart', stopStabilizing);
      scrollEl.removeEventListener('pointerdown', stopStabilizing);
    };

    scrollEl.addEventListener('wheel', stopStabilizing, { passive: true });
    scrollEl.addEventListener('touchstart', stopStabilizing, { passive: true });
    scrollEl.addEventListener('pointerdown', stopStabilizing, { passive: true });

    const rafId = window.requestAnimationFrame(() => {
      if (!stopped) alignAnchor();
    });

    if (typeof ResizeObserver !== 'undefined' && scrollEl.firstElementChild) {
      ro = new ResizeObserver(() => {
        if (!stopped) alignAnchor();
      });
      ro.observe(scrollEl.firstElementChild);
    }

    timers.push(window.setTimeout(() => { if (!stopped) alignAnchor(); }, 120));
    timers.push(window.setTimeout(() => { if (!stopped) alignAnchor(); }, 320));
    timers.push(window.setTimeout(stopStabilizing, 650));

    return () => {
      window.cancelAnimationFrame(rafId);
      stopStabilizing();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pendingScrollAnchor, clearPendingScrollAnchor, ...deps]);
}
