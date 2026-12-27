import { normalizeSubKey } from './ranking';
import type { SortMode, TimeWindow } from './types';

export interface MissingCommunity {
  sub: string;
  reason: string;
}

export interface FeedCoverage {
  total: number;
  /** Communities with posts in the feed. */
  loaded: number;
  /** Asked for already, whatever the answer was. */
  checked: number;
  /** Everything that was asked for and has no posts here, with why. */
  missing: MissingCommunity[];
}

const WINDOW_NAMES: Record<TimeWindow, string> = {
  hour: 'in the last hour',
  day: 'today',
  week: 'this week',
  month: 'this month',
  year: 'this year',
  all: 'at all',
};

/** Reddit's error in words that say what is the matter with the community. */
export function whyUnavailable(message: string): string {
  if (/banned/i.test(message)) return 'banned by Reddit';
  if (/private/i.test(message)) return 'private';
  if (/quarantined/i.test(message)) return 'quarantined';
  if (/gated/i.test(message)) return 'needs an opt-in on Reddit';
  if (/gold_only/i.test(message)) return 'for Reddit Premium members';
  if (/\b403\b|forbidden/i.test(message)) return 'closed to visitors';
  if (/\b404\b|not found/i.test(message)) return 'does not exist';
  if (/\b429\b/.test(message)) return 'Reddit was too busy';
  return 'did not answer';
}

/** Accounts for every community of a feed, so none is left out without a word. */
export function coverageOf(
  subs: readonly string[],
  st: { postsBySub: Record<string, string[]>; pendingSubs: string[]; errorsBySub: Record<string, string> },
  sort: SortMode,
  t: TimeWindow,
): FeedCoverage {
  const all = new Set(subs.map(normalizeSubKey).filter(Boolean));
  const pending = new Set(st.pendingSubs.map(normalizeSubKey));
  const missing: MissingCommunity[] = [];
  let loaded = 0;
  let waiting = 0;
  for (const sub of all) {
    if ((st.postsBySub[sub]?.length || 0) > 0) loaded += 1;
    else if (pending.has(sub)) waiting += 1;
    else if (st.errorsBySub[sub]) missing.push({ sub, reason: whyUnavailable(st.errorsBySub[sub]) });
    else {
      const windowed = sort === 'top' || sort === 'controversial';
      missing.push({ sub, reason: windowed ? `no posts ${WINDOW_NAMES[t]}` : 'no posts' });
    }
  }
  return { total: all.size, loaded, checked: all.size - waiting, missing };
}
