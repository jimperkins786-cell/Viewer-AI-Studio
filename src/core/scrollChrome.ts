export interface ScrollChromeState {
  hidden: boolean;
  lastScrollTop: number;
  downAccum: number;
  upAccum: number;
  cooldownUntilMs: number;
}

export interface ScrollChromeInput {
  scrollTop: number;
  nowMs: number;
  lockedOpen?: boolean;
  hideThresholdPx?: number;
  revealThresholdPx?: number;
  topAlwaysVisiblePx?: number;
  minHideScrollTopPx?: number;
  cooldownMs?: number;
}

export function createInitialScrollChromeState(scrollTop = 0): ScrollChromeState {
  return {
    hidden: false,
    lastScrollTop: Math.max(0, scrollTop),
    downAccum: 0,
    upAccum: 0,
    cooldownUntilMs: 0,
  };
}

export function computeNextScrollChromeState(
  prev: ScrollChromeState,
  input: ScrollChromeInput,
): ScrollChromeState {
  const scrollTop = Math.max(0, Number.isFinite(input.scrollTop) ? input.scrollTop : 0);
  const nowMs = input.nowMs;
  const hideThresholdPx = input.hideThresholdPx ?? 36;
  const revealThresholdPx = input.revealThresholdPx ?? 14;
  const topAlwaysVisiblePx = input.topAlwaysVisiblePx ?? 20;
  const minHideScrollTopPx = input.minHideScrollTopPx ?? 64;
  const cooldownMs = input.cooldownMs ?? 260;

  if (input.lockedOpen || scrollTop <= topAlwaysVisiblePx) {
    return {
      hidden: false,
      lastScrollTop: scrollTop,
      downAccum: 0,
      upAccum: 0,
      cooldownUntilMs: prev.hidden ? nowMs + cooldownMs : prev.cooldownUntilMs,
    };
  }

  if (nowMs < prev.cooldownUntilMs) {
    return {
      hidden: prev.hidden,
      lastScrollTop: scrollTop,
      downAccum: 0,
      upAccum: 0,
      cooldownUntilMs: prev.cooldownUntilMs,
    };
  }

  const delta = scrollTop - prev.lastScrollTop;
  if (delta === 0) {
    return prev;
  }

  if (delta > 0) {
    const downAccum = prev.downAccum + delta;
    if (!prev.hidden && scrollTop >= minHideScrollTopPx && downAccum >= hideThresholdPx) {
      return {
        hidden: true,
        lastScrollTop: scrollTop,
        downAccum: 0,
        upAccum: 0,
        cooldownUntilMs: nowMs + cooldownMs,
      };
    }
    return {
      hidden: prev.hidden,
      lastScrollTop: scrollTop,
      downAccum,
      upAccum: 0,
      cooldownUntilMs: prev.cooldownUntilMs,
    };
  }

  const upAccum = prev.upAccum + -delta;
  if (prev.hidden && upAccum >= revealThresholdPx) {
    return {
      hidden: false,
      lastScrollTop: scrollTop,
      downAccum: 0,
      upAccum: 0,
      cooldownUntilMs: nowMs + cooldownMs,
    };
  }
  return {
    hidden: prev.hidden,
    lastScrollTop: scrollTop,
    downAccum: 0,
    upAccum,
    cooldownUntilMs: prev.cooldownUntilMs,
  };
}
