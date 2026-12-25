export interface VideoCandidateRect {
  id: number;
  top: number;
  bottom: number;
  height: number;
}

export function pickActiveVideoCandidate(
  candidates: VideoCandidateRect[],
  viewportHeight: number,
  currentWinnerId: number | null,
  minVisibleRatio = 0.35,
  hysteresisPx = 60,
): number | null {
  if (viewportHeight <= 0 || candidates.length === 0) return null;
  const center = viewportHeight / 2;
  let bestId: number | null = null;
  let bestScore = Number.POSITIVE_INFINITY;

  for (const c of candidates) {
    if (c.height <= 0) continue;
    const visTop = Math.max(0, c.top);
    const visBottom = Math.min(viewportHeight, c.bottom);
    const visHeight = Math.max(0, visBottom - visTop);
    const denom = Math.min(c.height, viewportHeight);
    if (denom <= 0 || visHeight / denom < minVisibleRatio) continue;

    const mid = (c.top + c.bottom) / 2;
    let score = Math.abs(mid - center);
    if (c.id === currentWinnerId) {
      score = Math.max(0, score - hysteresisPx);
    }
    if (score < bestScore) {
      bestScore = score;
      bestId = c.id;
    }
  }

  return bestId;
}

interface RegisteredPlayer {
  el: HTMLElement;
  onActiveChange: (active: boolean) => void;
}

class VideoPlaybackCoordinator {
  private players = new Map<number, RegisteredPlayer>();
  private activeId: number | null = null;
  private manualId: number | null = null;
  private fullscreenCount = 0;
  private rafId: number | null = null;
  private listenersAttached = false;
  private scrollEl: HTMLElement | null = null;

  register(id: number, el: HTMLElement, onActiveChange: (active: boolean) => void): void {
    this.players.set(id, { el, onActiveChange });
    this.attachListeners();
    this.scheduleEvaluate();
  }

  unregister(id: number): void {
    this.players.delete(id);
    if (this.activeId === id) this.activeId = null;
    if (this.manualId === id) this.manualId = null;
    if (this.players.size === 0) {
      this.detachListeners();
    } else {
      this.scheduleEvaluate();
    }
  }

  requestManualPlay(id: number): void {
    if (!this.players.has(id) || this.fullscreenCount > 0) return;
    this.manualId = id;
    this.setActive(id);
  }

  clearManualPlay(id: number): void {
    if (this.manualId === id) {
      this.manualId = null;
    }
  }

  setFullscreenActive(active: boolean): void {
    this.fullscreenCount = Math.max(0, this.fullscreenCount + (active ? 1 : -1));
    if (this.fullscreenCount > 0) {
      this.setActive(null);
    } else {
      this.scheduleEvaluate();
    }
  }

  refresh(): void {
    this.scheduleEvaluate();
  }

  private handleScroll = () => {
    this.scheduleEvaluate();
  };

  private attachListeners(): void {
    if (typeof window === 'undefined' || this.listenersAttached) return;
    this.listenersAttached = true;
    window.addEventListener('scroll', this.handleScroll, { passive: true, capture: true });
    window.addEventListener('resize', this.handleScroll, { passive: true });
    this.scrollEl = document.getElementById('viewer-main-scroll');
    this.scrollEl?.addEventListener('scroll', this.handleScroll, { passive: true });
  }

  private detachListeners(): void {
    if (typeof window === 'undefined' || !this.listenersAttached) return;
    this.listenersAttached = false;
    window.removeEventListener('scroll', this.handleScroll, { capture: true });
    window.removeEventListener('resize', this.handleScroll);
    this.scrollEl?.removeEventListener('scroll', this.handleScroll);
    this.scrollEl = null;
    if (this.rafId !== null) {
      window.cancelAnimationFrame(this.rafId);
      this.rafId = null;
    }
  }

  private scheduleEvaluate(): void {
    if (typeof window === 'undefined') return;
    if (this.rafId !== null) return;
    this.rafId = window.requestAnimationFrame(() => {
      this.rafId = null;
      this.evaluateNow();
    });
  }

  private evaluateNow(): void {
    if (this.fullscreenCount > 0) {
      this.setActive(null);
      return;
    }
    const vh = window.innerHeight || 0;
    const candidates: VideoCandidateRect[] = [];
    let manualStillVisible = false;

    for (const [id, entry] of this.players.entries()) {
      const rect = entry.el.getBoundingClientRect();
      if (rect.height <= 0 || rect.width <= 0) continue;
      candidates.push({ id, top: rect.top, bottom: rect.bottom, height: rect.height });

      if (id === this.manualId) {
        const vis = Math.max(0, Math.min(vh, rect.bottom) - Math.max(0, rect.top));
        const denom = Math.min(rect.height, vh);
        if (denom > 0 && vis / denom >= 0.25) {
          manualStillVisible = true;
        }
      }
    }

    if (this.manualId !== null && manualStillVisible) {
      this.setActive(this.manualId);
      return;
    }
    this.manualId = null;

    const winner = pickActiveVideoCandidate(candidates, vh, this.activeId);
    this.setActive(winner);
  }

  private setActive(nextId: number | null): void {
    if (this.activeId === nextId) return;
    const prevId = this.activeId;
    this.activeId = nextId;
    if (prevId !== null) {
      this.players.get(prevId)?.onActiveChange(false);
    }
    if (nextId !== null) {
      this.players.get(nextId)?.onActiveChange(true);
    }
  }
}

export const videoCoordinator = new VideoPlaybackCoordinator();
