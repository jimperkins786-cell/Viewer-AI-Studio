import React, { useEffect, useMemo, useState } from 'react';
import {
  ArrowLeft,
  ArrowRight,
  ArrowUpRight,
  ChevronLeft,
  ChevronRight,
  RefreshCw,
  Trash2,
  X,
} from 'lucide-react';
import {
  MEDIA_LABELS,
  formatDurationShort,
  formatHourLabel,
  formatScrollDistance,
  type StatsMediaCategory,
} from '../core/activityStats';
import {
  buildRecap,
  countOf,
  formatDay,
  recapSlides,
  type RecapPeriod,
  type RewatchedPost,
} from '../core/recap';
import { AppLink } from './AppLink';
import { feedPath, postPath, subPath, userPath } from '../core/appLinks';
import type { StatsNsfwDisplay } from '../core/types';
import { CURRENT_DEVICE_ID, useViewerStore } from '../store/viewerStore';

const PERIOD_OPTIONS: Array<{ id: RecapPeriod; label: string }> = [
  { id: 'today', label: 'Today' },
  { id: 'week', label: 'Week' },
  { id: 'month', label: 'Month' },
  { id: 'year', label: 'Year' },
  { id: 'all', label: 'All Time' },
];

const NSFW_DISPLAY_OPTIONS: Array<{ id: StatsNsfwDisplay; label: string }> = [
  { id: 'show', label: 'Show' },
  { id: 'blur', label: 'Blur' },
  { id: 'hide', label: 'Hide' },
];

const WEEKDAY_LABELS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
const HOUR_TICKS = ['12 AM', '6 AM', '12 PM', '6 PM', '11 PM'];
const BLURRED = 'blur-[4px] select-none';

/** Colours for the page (theme variables) and for the black fullscreen recap. */
const PAGE = {
  strong: 'var(--text-primary)',
  soft: 'var(--text-secondary)',
  muted: 'var(--text-muted)',
  rule: 'var(--border-subtle)',
  ruleStrong: 'var(--border-strong)',
  track: 'var(--bg-elevated)',
  onStrong: 'var(--bg-canvas)',
};
const SPREAD: typeof PAGE = {
  strong: '#ffffff',
  soft: 'rgba(255,255,255,0.7)',
  muted: 'rgba(255,255,255,0.55)',
  rule: 'rgba(255,255,255,0.12)',
  ruleStrong: 'rgba(255,255,255,0.2)',
  track: 'rgba(255,255,255,0.12)',
  onStrong: '#000000',
};
type Tone = typeof PAGE;

function SectionTitle({ title, aside, tone = PAGE }: { title: string; aside?: string; tone?: Tone }) {
  return (
    <div
      className="flex items-baseline justify-between gap-3 pb-2.5 border-b"
      style={{ borderColor: tone.ruleStrong }}
    >
      <h2
        className="text-xs font-mono-tabular uppercase tracking-[0.12em] font-semibold"
        style={{ color: tone.strong }}
      >
        {title}
      </h2>
      {aside && (
        <span className="text-[11px] font-mono-tabular text-right" style={{ color: tone.muted }}>
          {aside}
        </span>
      )}
    </div>
  );
}

const Note = ({ children, tone = PAGE }: { children: React.ReactNode; tone?: Tone }) => (
  <p className="text-xs leading-relaxed" style={{ color: tone.muted }}>
    {children}
  </p>
);

/** One bar per value, the highest in the accent colour. */
function Bars({
  values,
  describe,
  labels,
  ticks,
  summary,
  tone = PAGE,
}: {
  values: number[];
  describe: (i: number) => string;
  /** One label under every bar. */
  labels?: string[];
  /** Labels spread over the width, when there are too many bars for one each. */
  ticks?: string[];
  summary: string;
  tone?: Tone;
}) {
  const max = Math.max(1, ...values);
  const peak = values.indexOf(max);
  return (
    <div className="space-y-2">
      <div
        role="img"
        aria-label={summary}
        className={`h-32 flex items-end border-b pb-1 ${values.length > 12 ? 'gap-[3px]' : 'gap-2'}`}
        style={{ borderColor: tone.ruleStrong }}
      >
        {values.map((val, i) => (
          <div key={i} title={describe(i)} className="flex-1 h-full flex items-end">
            <div
              className="w-full"
              style={{
                height: `${val > 0 ? Math.max(6, Math.round((val / max) * 100)) : 2}%`,
                backgroundColor: i === peak ? 'var(--accent)' : val > 0 ? tone.soft : tone.ruleStrong,
                opacity: i === peak ? 1 : 0.6,
              }}
            />
          </div>
        ))}
      </div>
      <div
        className={`flex text-[10px] font-mono-tabular uppercase ${
          labels ? (values.length > 12 ? 'gap-[3px]' : 'gap-2') : 'justify-between'
        }`}
        style={{ color: tone.muted }}
        aria-hidden="true"
      >
        {(labels || ticks || []).map((l, i) => (
          <span key={i} className={labels ? 'flex-1 min-w-0 text-center overflow-visible whitespace-nowrap' : ''}>
            {l}
          </span>
        ))}
      </div>
    </div>
  );
}

interface RankItem {
  key: string;
  label: string;
  value: string;
  weight: number;
  blurred?: boolean;
  over18?: boolean;
  to?: string;
  onOpen?: () => void;
}

function RankList({ items, tone = PAGE }: { items: RankItem[]; tone?: Tone }) {
  const max = Math.max(1, ...items.map((i) => i.weight));
  return (
    <ol className="divide-y" style={{ borderColor: tone.rule }}>
      {items.map((item, idx) => {
        const body = (
          <>
            <span className="flex items-baseline justify-between gap-2 text-xs">
              <span className="flex items-baseline gap-2 min-w-0">
                <span
                  className="font-mono-tabular text-[10.5px] w-4 shrink-0"
                  style={{ color: idx === 0 ? 'var(--accent)' : tone.muted }}
                >
                  {String(idx + 1).padStart(2, '0')}
                </span>
                <span
                  className={`truncate font-medium ${item.onOpen ? 'group-hover:underline' : ''} ${
                    item.blurred ? BLURRED : ''
                  }`}
                  style={{ color: tone.strong }}
                >
                  {item.label}
                </span>
                {item.over18 && !item.blurred && (
                  <span className="text-[9.5px] font-mono-tabular uppercase text-red-400 shrink-0">18+</span>
                )}
              </span>
              <span className="font-mono-tabular text-[11px] shrink-0" style={{ color: tone.soft }}>
                {item.value}
              </span>
            </span>
            <span className="block h-[2px] w-full" style={{ backgroundColor: tone.track }}>
              <span
                className="block h-full"
                style={{
                  width: `${Math.max(4, Math.round((item.weight / max) * 100))}%`,
                  backgroundColor: idx === 0 ? 'var(--accent)' : tone.muted,
                  opacity: idx === 0 ? 1 : 0.45,
                }}
              />
            </span>
          </>
        );
        return (
          <li key={item.key} style={{ borderColor: tone.rule }}>
            {item.onOpen ? (
              <AppLink
                to={item.to}
                onClick={item.onOpen}
                className="block w-full py-2.5 text-left group hover:bg-[var(--bg-hover)] transition-colors space-y-1.5"
              >
                {body}
              </AppLink>
            ) : (
              <div className="py-2.5 space-y-1.5">{body}</div>
            )}
          </li>
        );
      })}
    </ol>
  );
}

const viewsLabel = (posts: number, visits: number, noun: string) =>
  visits > 0 ? `${countOf(posts, 'post')} · ${countOf(visits, noun)}` : countOf(posts, 'post');

export function StatsWrappedView() {
  const {
    activityStats,
    settings,
    updateSettings,
    syncStatsWithServer,
    resetActivityStats,
    openSubreddit,
    expandUserProfileToPage,
    selectFeed,
    openComments,
    entities,
    pushToast,
    cloudUser,
    syncStatus,
    setSection,
  } = useViewerStore();

  const [period, setPeriod] = useState<RecapPeriod>('week');
  const [offset, setOffset] = useState(0);
  const [wrappedOpen, setWrappedOpen] = useState(false);
  const [slideIdx, setSlideIdx] = useState(0);
  const [syncing, setSyncing] = useState(false);
  const [confirmReset, setConfirmReset] = useState(false);

  const nsfwDisplay: StatsNsfwDisplay =
    settings.statsNsfwDisplay || (settings.blurNsfwInWrapped ? 'blur' : 'show');
  const blurNsfw = nsfwDisplay === 'blur';
  const hideNsfw = nsfwDisplay === 'hide';

  useEffect(() => {
    syncStatsWithServer();
  }, [syncStatsWithServer]);

  const recap = useMemo(
    () =>
      buildRecap(activityStats, { period, offset, nsfwDisplay, currentDeviceId: CURRENT_DEVICE_ID }),
    [activityStats, period, offset, nsfwDisplay],
  );
  const slides = useMemo(() => recapSlides(recap, nsfwDisplay), [recap, nsfwDisplay]);
  const summary = recap.stats;
  const scrollDist = formatScrollDistance(summary.scrollPixels);

  useEffect(() => {
    if (!wrappedOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        setWrappedOpen(false);
      } else if (e.key === 'ArrowRight' || e.key === ' ') {
        e.preventDefault();
        setSlideIdx((i) => Math.min(slides.length - 1, i + 1));
      } else if (e.key === 'ArrowLeft') {
        e.preventDefault();
        setSlideIdx((i) => Math.max(0, i - 1));
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [wrappedOpen, slides.length]);

  const handleManualSync = async () => {
    setSyncing(true);
    await syncStatsWithServer(true);
    setSyncing(false);
    const st = useViewerStore.getState();
    const { cloud, local } = st.syncStatus;
    const trouble = [cloud, local].find((s) => s.phase === 'failed' || s.phase === 'offline');
    if (trouble) {
      pushToast({ message: trouble.reason || 'Sync did not go through.', tone: 'error' });
    } else if (st.cloudUser?.emailVerified) {
      const deviceCount = Object.keys(st.activityStats.devices || {}).length;
      pushToast({
        message: `Cloud stats synced across ${deviceCount} ${deviceCount === 1 ? 'device' : 'devices'}.`,
        tone: 'success',
      });
    } else {
      pushToast({
        message: 'Local stats refreshed. Sign in to Cloud Sync under Account & Sync to combine devices.',
        tone: 'info',
      });
    }
  };

  const mediaRows = (Object.keys(MEDIA_LABELS) as StatsMediaCategory[])
    .map((key) => ({ key, label: MEDIA_LABELS[key], count: summary.byMedia[key] || 0 }))
    .sort((a, b) => b.count - a.count);
  const totalMedia = Math.max(1, mediaRows.reduce((acc, r) => acc + r.count, 0));

  const openRewatched = (rec: RewatchedPost) => {
    const existing = entities[rec.fullName];
    setWrappedOpen(false);
    if (existing) openComments(existing);
    else openSubreddit(rec.sub);
  };

  const subItems = (max: number, linked: boolean): RankItem[] =>
    summary.topSubs.slice(0, max).map((s) => ({
      key: s.name,
      label: `r/${s.name}`,
      value: viewsLabel(s.postsViewed, s.visits, 'visit'),
      weight: s.postsViewed + s.visits,
      blurred: blurNsfw && s.over18,
      over18: s.over18,
      to: linked ? subPath(s.name) : undefined,
      onOpen: linked ? () => openSubreddit(s.name) : undefined,
    }));
  const userItems = (max: number, linked: boolean): RankItem[] =>
    summary.topUsers.slice(0, max).map((u) => ({
      key: u.username,
      label: `u/${u.username}`,
      value: viewsLabel(u.postsViewed, u.visits, 'visit'),
      weight: u.postsViewed + u.visits,
      blurred: blurNsfw && u.over18,
      over18: u.over18,
      to: linked ? userPath(u.username) : undefined,
      onOpen: linked ? () => expandUserProfileToPage(u.username) : undefined,
    }));
  const deviceItems: RankItem[] = recap.devices.map((d) => ({
    key: d.id,
    label: d.isCurrent ? `${d.label} (this device)` : d.label,
    value: `${formatDurationShort(d.activeTimeSec)} · ${countOf(d.postsViewed, 'post')}`,
    weight: d.activeTimeSec,
  }));

  const hourBars = (tone: Tone) => (
    <Bars
      values={summary.hourlyBuckets}
      describe={(h) => `${formatHourLabel(h)}: ${countOf(summary.hourlyBuckets[h], 'post')}`}
      ticks={HOUR_TICKS}
      summary={`Posts per hour of the day, most around ${formatHourLabel(summary.peakHour)}`}
      tone={tone}
    />
  );
  const weekdayBars = (tone: Tone) => (
    <Bars
      values={recap.weekdays}
      describe={(i) => `${WEEKDAY_LABELS[i]}: ${countOf(recap.weekdays[i], 'post')}`}
      labels={WEEKDAY_LABELS}
      summary="Posts per day of the week"
      tone={tone}
    />
  );
  const rewatchedRows = (tone: Tone, max: number) => (
    <div className="divide-y" style={{ borderColor: tone.rule }}>
      {recap.rewatched.slice(0, max).map((rec, idx) => {
        const isRedacted = blurNsfw && rec.over18;
        const linkTo = postPath({ id: rec.fullName, subreddit: rec.sub });
        return (
          <AppLink
            key={rec.fullName}
            to={linkTo}
            onClick={() => openRewatched(rec)}
            className="w-full py-3 flex items-center gap-3.5 text-left hover:bg-[var(--bg-hover)] transition-colors group"
            style={{ borderColor: tone.rule }}
          >
            <span
              className="font-mono-tabular text-[11px] w-5 shrink-0"
              style={{ color: idx === 0 ? 'var(--accent)' : tone.muted }}
            >
              {String(idx + 1).padStart(2, '0')}
            </span>
            {rec.thumbnailUrl && (
              <span className="w-11 h-11 shrink-0 overflow-hidden border" style={{ borderColor: tone.rule }}>
                <img
                  src={rec.thumbnailUrl}
                  alt=""
                  referrerPolicy="no-referrer"
                  className={`w-full h-full object-cover ${isRedacted ? 'blur-md' : ''}`}
                />
              </span>
            )}
            <span className="min-w-0 flex-1 space-y-0.5">
              <span
                className={`block text-xs sm:text-[13px] font-medium truncate group-hover:underline ${
                  isRedacted ? BLURRED : ''
                }`}
                style={{ color: tone.strong }}
              >
                {rec.title}
              </span>
              <span className="block text-[11px] font-mono-tabular truncate" style={{ color: tone.muted }}>
                <span className={isRedacted ? BLURRED : ''}>
                  r/{rec.sub} · u/{rec.author}
                </span>
                {rec.watchSec > 0 && ` · ${formatDurationShort(rec.watchSec)} watched`}
              </span>
            </span>
            <span
              className="font-mono-tabular text-xs font-semibold shrink-0"
              style={{ color: idx === 0 ? 'var(--accent)' : tone.soft }}
            >
              {rec.count}×
            </span>
          </AppLink>
        );
      })}
    </div>
  );

  /** "+12% on the week before", or nothing when there is nothing to compare with. */
  const change = (now: number, before: number | undefined): string | null => {
    if (!recap.previous || before === undefined) return null;
    if (before === 0) return now > 0 ? `None in ${recap.previous.label}` : null;
    const pct = Math.round(((now - before) / before) * 100);
    return `${pct > 0 ? '+' : pct < 0 ? '−' : '±'}${Math.abs(pct)}% on ${recap.previous.label}`;
  };
  const metrics = [
    {
      label: 'Posts Viewed',
      testId: 'stats-posts-viewed',
      value: summary.postsViewed.toLocaleString(),
      detail: hideNsfw
        ? 'NSFW hidden'
        : `${summary.sfwViews.toLocaleString()} SFW · ${summary.nsfwViews.toLocaleString()} NSFW`,
      change: change(summary.postsViewed, recap.previous?.postsViewed),
    },
    {
      label: 'Time Spent',
      testId: 'stats-active-time',
      value: formatDurationShort(summary.activeTimeSec),
      detail:
        recap.videoWatchSec === null
          ? `Video time ${recap.videoNote || 'not tracked'}`
          : `${formatDurationShort(recap.videoWatchSec)} video${recap.videoNote ? ` (${recap.videoNote})` : ''}`,
      change: change(summary.activeTimeSec, recap.previous?.activeTimeSec),
    },
    {
      label: 'Distance Scrolled',
      testId: 'stats-scroll-distance',
      value: scrollDist.primary,
      detail: scrollDist.comparison,
      change: change(summary.scrollPixels, recap.previous?.scrollPixels),
    },
    {
      label: 'Current Streak',
      testId: 'stats-streak',
      value: countOf(summary.currentStreakDays, 'day'),
      detail: `Longest ${countOf(summary.longestStreakDays, 'day')}`,
      change: `${countOf(summary.activeDaysCount, 'active day')} ${period === 'all' ? 'in all' : 'in this period'}`,
    },
  ];

  const renderNsfwSegmented = (testIdPrefix: string, tone: Tone = PAGE) => (
    <div
      role="group"
      aria-label="Stats NSFW display"
      data-testid={`${testIdPrefix}-nsfw-group`}
      className="inline-flex items-center border"
      style={{ borderColor: tone.ruleStrong }}
    >
      <span
        className="px-2 py-1.5 text-[10px] font-mono-tabular uppercase tracking-wider border-r select-none"
        style={{ borderColor: tone.rule, color: tone.muted }}
      >
        NSFW
      </span>
      {NSFW_DISPLAY_OPTIONS.map((opt) => {
        const active = nsfwDisplay === opt.id;
        return (
          <button
            key={opt.id}
            type="button"
            onClick={() => updateSettings({ statsNsfwDisplay: opt.id, blurNsfwInWrapped: opt.id === 'blur' })}
            aria-pressed={active}
            data-testid={`${testIdPrefix}-nsfw-${opt.id}`}
            className="px-2.5 py-1.5 text-[11px] font-mono-tabular font-medium transition-colors"
            style={{
              backgroundColor: active ? tone.strong : 'transparent',
              color: active ? tone.onStrong : tone.soft,
            }}
          >
            {opt.label}
          </button>
        );
      })}
    </div>
  );

  // Fewer chapters after a filter change must not leave the recap on a chapter that is gone.
  const slideNo = Math.min(slideIdx, slides.length - 1);
  const activeSlide = slides[slideNo];
  const slideBlurred = activeSlide.headline.startsWith('Hidden');
  const sfwPct = Math.max(0, 100 - summary.nsfwPercent);
  const empty = summary.postsViewed === 0;
  const seriesTitle = period === 'week' || period === 'month' ? 'Posts per Day' : 'Posts per Month';

  return (
    <div
      data-testid="stats-wrapped-view"
      className="max-w-[1120px] mx-auto px-4 md:px-8 py-5 md:py-8 space-y-7 md:space-y-10"
    >
      <header
        className="pb-5 border-b flex flex-col lg:flex-row lg:items-end justify-between gap-5"
        style={{ borderColor: 'var(--border-strong)' }}
      >
        <div className="space-y-1.5">
          <p
            className="text-[11px] font-mono-tabular uppercase tracking-[0.14em]"
            style={{ color: 'var(--text-muted)' }}
          >
            {recap.trackingSince ? `Tracking since ${formatDay(recap.trackingSince)}` : 'Nothing tracked yet'}
          </p>
          <h1
            className="font-display text-2xl sm:text-3xl font-bold tracking-tight"
            style={{ color: 'var(--text-primary)' }}
          >
            Stats &amp; Wrapped
          </h1>
          <p className="text-xs max-w-[56ch]" style={{ color: 'var(--text-secondary)' }}>
            What you viewed, on all your devices. Incognito browsing is never counted.
          </p>
          <p
            data-testid="stats-cloud-status"
            className="text-[11px] font-mono-tabular flex flex-wrap items-center gap-x-2 gap-y-0.5"
            style={{ color: 'var(--text-muted)' }}
          >
            {cloudUser?.emailVerified ? (
              <>
                <span>
                  Cloud Sync: {cloudUser.email} · {Object.keys(activityStats.devices || {}).length}{' '}
                  {Object.keys(activityStats.devices || {}).length === 1 ? 'device' : 'devices'}
                </span>
                {(syncStatus.cloud.phase === 'failed' || syncStatus.cloud.phase === 'offline') && (
                  <span className="text-amber-400">
                    ({syncStatus.cloud.reason || 'cloud sync paused'})
                  </span>
                )}
              </>
            ) : (
              <>
                <span>Only showing this device ·</span>
                <AppLink
                  to="/account"
                  onClick={() => setSection('account')}
                  className="underline hover:opacity-80"
                  style={{ color: 'var(--accent)' }}
                >
                  Sign in to Cloud Sync
                </AppLink>
                <span>to combine laptop &amp; phone stats</span>
              </>
            )}
          </p>
          {!settings.enableStatsTracking && (
            <p className="text-xs text-amber-400">Tracking is paused in Settings. Nothing new is counted.</p>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          {renderNsfwSegmented('stats')}
          <button
            type="button"
            onClick={handleManualSync}
            disabled={syncing}
            className="px-3 py-1.5 border text-xs font-mono-tabular flex items-center gap-1.5 hover:bg-[var(--bg-hover)] disabled:opacity-50 transition-colors"
            style={{ borderColor: 'var(--border-strong)', color: 'var(--text-primary)' }}
          >
            <RefreshCw className={`w-3.5 h-3.5 ${syncing ? 'animate-spin' : ''}`} />
            <span>Sync</span>
          </button>
          <button
            type="button"
            onClick={() => {
              setSlideIdx(0);
              setWrappedOpen(true);
            }}
            data-testid="open-mini-wrapped-btn"
            className="px-4 py-1.5 text-xs font-semibold tracking-wide flex items-center gap-1.5 transition-opacity hover:opacity-90"
            style={{ backgroundColor: 'var(--accent)', color: 'var(--accent-fg)' }}
          >
            <span>Open Wrapped</span>
            <ArrowUpRight className="w-3.5 h-3.5" />
          </button>
        </div>
      </header>

      {/* Period and paging */}
      <div className="space-y-4 -mt-3 md:-mt-5">
        <div
          className="flex items-center justify-between sm:justify-start sm:gap-6 border-b"
          style={{ borderColor: 'var(--border-subtle)' }}
          role="tablist"
          aria-label="Recap period"
        >
          {PERIOD_OPTIONS.map((opt) => {
            const active = period === opt.id;
            return (
              <button
                key={opt.id}
                type="button"
                role="tab"
                aria-selected={active}
                data-testid={`stats-period-${opt.id}`}
                onClick={() => {
                  setPeriod(opt.id);
                  setOffset(0);
                }}
                className="py-2.5 -mb-px text-xs font-mono-tabular uppercase tracking-wider transition-colors"
                style={{
                  color: active ? 'var(--text-primary)' : 'var(--text-muted)',
                  borderBottom: active ? '2px solid var(--accent)' : '2px solid transparent',
                }}
              >
                {opt.label}
              </button>
            );
          })}
        </div>
        <div className="flex items-center gap-2">
          {period !== 'all' && (
            <button
              type="button"
              aria-label="Earlier"
              data-testid="stats-earlier"
              disabled={!recap.canGoBack}
              onClick={() => setOffset((o) => o + 1)}
              className="w-9 h-9 flex items-center justify-center border hover:bg-[var(--bg-hover)] disabled:opacity-30"
              style={{ borderColor: 'var(--border-strong)', color: 'var(--text-primary)' }}
            >
              <ChevronLeft className="w-4 h-4" />
            </button>
          )}
          <div
            data-testid="stats-period-title"
            aria-live="polite"
            className="font-display text-base sm:text-lg font-semibold px-1"
            style={{ color: 'var(--text-primary)' }}
          >
            {recap.title}
          </div>
          {period !== 'all' && (
            <button
              type="button"
              aria-label="Later"
              data-testid="stats-later"
              disabled={offset === 0}
              onClick={() => setOffset((o) => Math.max(0, o - 1))}
              className="w-9 h-9 flex items-center justify-center border hover:bg-[var(--bg-hover)] disabled:opacity-30"
              style={{ borderColor: 'var(--border-strong)', color: 'var(--text-primary)' }}
            >
              <ChevronRight className="w-4 h-4" />
            </button>
          )}
        </div>
      </div>

      {/* Key numbers */}
      <section aria-label="Key numbers" className="space-y-3">
        <div className="grid grid-cols-2 lg:grid-cols-4 border-y" style={{ borderColor: 'var(--border-strong)' }}>
          {metrics.map((m, i) => (
            <div
              key={m.testId}
              className={`py-5 space-y-1.5 min-w-0 ${i % 2 ? 'pl-4 border-l' : 'pr-3'} ${
                i > 1 ? 'border-t lg:border-t-0' : ''
              } ${i > 0 ? 'lg:pl-5 lg:border-l' : ''} lg:pr-4`}
              style={{ borderColor: 'var(--border-subtle)' }}
            >
              <div
                className="text-[10.5px] font-mono-tabular uppercase tracking-[0.12em]"
                style={{ color: 'var(--text-muted)' }}
              >
                {m.label}
              </div>
              <div
                data-testid={m.testId}
                className="font-mono-tabular text-2xl sm:text-4xl font-semibold tracking-tight"
                style={{ color: 'var(--text-primary)' }}
              >
                {m.value}
              </div>
              <div className="text-[11.5px] leading-snug" style={{ color: 'var(--text-secondary)' }}>
                {m.detail}
              </div>
              {m.change && (
                <div className="text-[11px] leading-snug" style={{ color: 'var(--text-muted)' }}>
                  {m.change}
                </div>
              )}
            </div>
          ))}
        </div>
        {recap.compareNote && <Note>{recap.compareNote}</Note>}
        {recap.hideNote && <Note>{recap.hideNote}</Note>}
      </section>

      {empty ? (
        <p className="text-sm py-6" style={{ color: 'var(--text-secondary)' }}>
          {hideNsfw ? 'No SFW posts were viewed in this period.' : 'No posts were viewed in this period.'}
        </p>
      ) : (
        <>
          {recap.series.length > 1 && (
            <section className="space-y-4">
              <SectionTitle
                title={seriesTitle}
                aside={
                  recap.bestDay
                    ? `Best day ${formatDay(recap.bestDay.key)}, ${countOf(recap.bestDay.postsViewed, 'post')}`
                    : undefined
                }
              />
              <Bars
                values={recap.series.map((s) => s.postsViewed)}
                describe={(i) => `${recap.series[i].key}: ${countOf(recap.series[i].postsViewed, 'post')}`}
                labels={
                  recap.series.length <= 12
                    ? recap.series.map((s) => s.label)
                    : recap.series.map((s, i) => (i % 5 === 0 ? s.label : ''))
                }
                summary={`${seriesTitle}, ${recap.title}`}
              />
            </section>
          )}

          {/* When */}
          <section className="grid grid-cols-1 lg:grid-cols-2 gap-8 lg:gap-10">
            <div className="space-y-4">
              <SectionTitle
                title="Time of Day"
                aside={summary.peakHour === null ? undefined : `Peak ${formatHourLabel(summary.peakHour)}`}
              />
              {summary.peakHour === null ? <Note>{recap.detailNote}</Note> : hourBars(PAGE)}
            </div>
            {period !== 'today' && (
              <div className="space-y-4">
                <SectionTitle title="Day of the Week" aside="Posts viewed" />
                {weekdayBars(PAGE)}
              </div>
            )}
          </section>

          {/* What and where */}
          <section className="grid grid-cols-1 lg:grid-cols-2 gap-8 lg:gap-10">
            <div className="space-y-2">
              <SectionTitle
                title="Formats"
                aside={hideNsfw ? undefined : `${sfwPct}% SFW · ${summary.nsfwPercent}% NSFW`}
              />
              <RankList
                items={mediaRows
                  .filter((row) => row.count > 0)
                  .map((row) => ({
                    key: row.key,
                    label: row.label,
                    value: `${row.count.toLocaleString()} · ${Math.round((row.count / totalMedia) * 100)}%`,
                    weight: row.count,
                  }))}
              />
            </div>
            <div className="space-y-2">
              <SectionTitle title="Devices" aside="Time spent" />
              <RankList items={deviceItems} />
            </div>
          </section>

          {/* Who */}
          <section className="space-y-3">
            <div className={`grid grid-cols-1 gap-8 ${period === 'all' ? 'md:grid-cols-3' : 'md:grid-cols-2'}`}>
              <div className="space-y-2">
                <SectionTitle title="Top Subreddits" />
                {summary.topSubs.length === 0 ? (
                  <Note>{recap.detailNote || 'No subreddits to show.'}</Note>
                ) : (
                  <RankList items={subItems(8, true)} />
                )}
              </div>
              <div className="space-y-2">
                <SectionTitle title="Top Creators" />
                {summary.topUsers.length === 0 ? (
                  <Note>{recap.detailNote || 'No creators to show.'}</Note>
                ) : (
                  <RankList items={userItems(8, true)} />
                )}
              </div>
              {period === 'all' && (
                <div className="space-y-2">
                  <SectionTitle title="Top Feeds" />
                  {summary.topFeeds.length === 0 ? (
                    <Note>Open Home, Popular or one of your feeds to see it here.</Note>
                  ) : (
                    <RankList
                      items={summary.topFeeds.map((f) => ({
                        key: f.id,
                        label: f.name,
                        value: countOf(f.visits, 'visit'),
                        weight: f.visits,
                        to: feedPath(f.id),
                        onOpen: () => selectFeed(f.id),
                      }))}
                    />
                  )}
                </div>
              )}
            </div>
            {recap.detailNote && summary.topSubs.length > 0 && <Note>{recap.detailNote}</Note>}
          </section>

          <section className="space-y-2">
            <SectionTitle title="Most Rewatched" />
            {recap.rewatched.length === 0 ? (
              <Note>No post was viewed twice in this period. {recap.rewatchNote}</Note>
            ) : (
              <>
                {rewatchedRows(PAGE, 8)}
                <Note>{recap.rewatchNote}</Note>
              </>
            )}
          </section>
        </>
      )}

      <footer
        className="pt-5 border-t flex flex-wrap items-center justify-between gap-3 text-xs"
        style={{ borderColor: 'var(--border-subtle)', color: 'var(--text-muted)' }}
      >
        <span>Each device keeps its own count. The totals add them up.</span>
        {confirmReset ? (
          <div className="flex flex-wrap items-center gap-3">
            <span className="text-red-400">Clear the stats of all your devices?</span>
            <button
              type="button"
              onClick={async () => {
                await resetActivityStats();
                setConfirmReset(false);
              }}
              className="px-2.5 py-1 bg-red-600 text-white font-semibold"
            >
              Clear
            </button>
            <button
              type="button"
              onClick={() => setConfirmReset(false)}
              className="hover:underline"
              style={{ color: 'var(--text-secondary)' }}
            >
              Cancel
            </button>
          </div>
        ) : (
          <button
            type="button"
            onClick={() => setConfirmReset(true)}
            className="flex items-center gap-1.5 hover:text-red-400 transition-colors"
          >
            <Trash2 className="w-3.5 h-3.5" />
            <span>Reset Stats</span>
          </button>
        )}
      </footer>

      {/* Fullscreen recap */}
      {wrappedOpen && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Recap"
          data-testid="mini-wrapped-modal"
          className="fixed inset-0 z-50 bg-[#000000] text-white flex flex-col"
        >
          <div
            className="grid gap-1 px-4 sm:px-8 pt-safe pt-3 shrink-0"
            style={{ gridTemplateColumns: `repeat(${slides.length}, minmax(0, 1fr))` }}
          >
            {slides.map((s, idx) => (
              <button
                key={s.id}
                type="button"
                onClick={() => setSlideIdx(idx)}
                aria-label={`Go to chapter ${idx + 1}: ${s.kicker}`}
                className="py-2 group"
              >
                <span
                  className="block h-[2px] w-full transition-colors"
                  style={{
                    backgroundColor:
                      idx === slideNo
                        ? 'var(--accent)'
                        : idx < slideNo
                          ? 'rgba(255,255,255,0.65)'
                          : 'rgba(255,255,255,0.16)',
                  }}
                />
              </button>
            ))}
          </div>

          <div className="px-4 sm:px-8 py-3 border-b border-white/12 flex flex-wrap items-center justify-between gap-2.5 shrink-0">
            <div className="flex items-center gap-2.5 text-[11px] font-mono-tabular uppercase tracking-[0.14em] text-white/60 min-w-0">
              <span className="text-white font-semibold shrink-0">
                {slideNo + 1} / {slides.length}
              </span>
              <span className="truncate">{recap.title}</span>
            </div>
            <div className="flex items-center gap-2.5 sm:order-3">
              <div className="hidden sm:block">{renderNsfwSegmented('wrapped', SPREAD)}</div>
              <button
                type="button"
                onClick={() => setWrappedOpen(false)}
                aria-label="Close recap"
                className="min-w-[36px] min-h-[36px] flex items-center justify-center border border-white/15 hover:bg-white/10 transition-colors"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="w-full sm:hidden pt-1">{renderNsfwSegmented('wrapped-mobile', SPREAD)}</div>
          </div>

          <div className="flex-1 min-h-0 overflow-y-auto px-4 sm:px-8 py-6 lg:py-10 flex">
            <div className="w-full max-w-[1180px] m-auto grid grid-cols-1 lg:grid-cols-12 gap-8 lg:gap-12 items-center">
              <div className="lg:col-span-7 space-y-5 min-w-0">
                <div
                  className="text-xs font-mono-tabular uppercase tracking-[0.16em]"
                  style={{ color: 'var(--accent)' }}
                >
                  {activeSlide.kicker}
                </div>
                <h2
                  className={`font-display text-3xl sm:text-5xl font-bold tracking-tight leading-[1.06] break-words line-clamp-4 ${
                    slideBlurred ? 'text-white/55' : 'text-white'
                  }`}
                >
                  {activeSlide.headline}
                </h2>
                <div
                  className="font-mono-tabular font-bold tracking-[-0.04em] leading-[0.94] text-white pt-1"
                  style={{ fontSize: 'clamp(3.25rem, 8.5vw, 6.25rem)' }}
                >
                  {activeSlide.bigMetric}
                </div>
                <p className="text-sm sm:text-base text-white/70 max-w-[48ch] leading-relaxed">
                  {activeSlide.subMetric}
                </p>
              </div>

              <div className="lg:col-span-5 lg:border-l lg:border-white/12 lg:pl-10 space-y-5 min-w-0">
                {activeSlide.id === 'overview' && (
                  <>
                    <dl className="divide-y divide-white/12 border-y border-white/12">
                      {[
                        ['Posts', summary.postsViewed.toLocaleString(), metrics[0].change],
                        ['Time', formatDurationShort(summary.activeTimeSec), metrics[1].change],
                        [
                          'Video',
                          recap.videoWatchSec === null ? 'Not tracked' : formatDurationShort(recap.videoWatchSec),
                          recap.videoNote,
                        ],
                        ['Scrolled', scrollDist.primary, metrics[2].change],
                        ['Active days', summary.activeDaysCount.toLocaleString(), null],
                      ].map(([label, value, extra]) => (
                        <div key={label} className="py-3 flex items-baseline justify-between gap-4">
                          <dt className="text-xs font-mono-tabular uppercase tracking-wider text-white/55">{label}</dt>
                          <dd className="text-right">
                            <span className="font-mono-tabular text-lg font-semibold">{value}</span>
                            {extra && <span className="block text-[11px] text-white/55">{extra}</span>}
                          </dd>
                        </div>
                      ))}
                    </dl>
                    {recap.compareNote && <Note tone={SPREAD}>{recap.compareNote}</Note>}
                  </>
                )}
                {activeSlide.id === 'rhythm' && (
                  <>
                    <SectionTitle title="Time of Day" tone={SPREAD} />
                    {hourBars(SPREAD)}
                    {period !== 'today' && (
                      <>
                        <SectionTitle title="Day of the Week" tone={SPREAD} />
                        {weekdayBars(SPREAD)}
                      </>
                    )}
                  </>
                )}
                {activeSlide.id === 'format' && (
                  <>
                    <SectionTitle title="All Formats" tone={SPREAD} />
                    <RankList
                      tone={SPREAD}
                      items={mediaRows
                        .filter((row) => row.count > 0)
                        .map((row) => ({
                          key: row.key,
                          label: row.label,
                          value: `${row.count.toLocaleString()} · ${Math.round((row.count / totalMedia) * 100)}%`,
                          weight: row.count,
                        }))}
                    />
                    {recap.hideNote && <Note tone={SPREAD}>{recap.hideNote}</Note>}
                  </>
                )}
                {activeSlide.id === 'subs' && (
                  <>
                    <SectionTitle title="Top Subreddits" tone={SPREAD} />
                    <RankList items={subItems(6, false)} tone={SPREAD} />
                    {recap.detailNote && <Note tone={SPREAD}>{recap.detailNote}</Note>}
                  </>
                )}
                {activeSlide.id === 'creators' && (
                  <>
                    <SectionTitle title="Top Creators" tone={SPREAD} />
                    <RankList items={userItems(6, false)} tone={SPREAD} />
                    {recap.detailNote && <Note tone={SPREAD}>{recap.detailNote}</Note>}
                  </>
                )}
                {activeSlide.id === 'rewatched' && (
                  <>
                    <SectionTitle title="Most Rewatched" tone={SPREAD} />
                    {rewatchedRows(SPREAD, 5)}
                    <Note tone={SPREAD}>{recap.rewatchNote}</Note>
                  </>
                )}
                {activeSlide.id === 'devices' && (
                  <>
                    <SectionTitle title="Time by Device" tone={SPREAD} />
                    <RankList items={deviceItems} tone={SPREAD} />
                  </>
                )}
                {activeSlide.id === 'profile' && recap.series.length > 1 && (
                  <>
                    <SectionTitle title={seriesTitle} tone={SPREAD} />
                    <Bars
                      values={recap.series.map((s) => s.postsViewed)}
                      describe={(i) => `${recap.series[i].key}: ${countOf(recap.series[i].postsViewed, 'post')}`}
                      labels={recap.series.map((s, i) =>
                        recap.series.length <= 12 || i % 5 === 0 ? s.label : '',
                      )}
                      summary={`${seriesTitle}, ${recap.title}`}
                      tone={SPREAD}
                    />
                  </>
                )}
              </div>
            </div>
          </div>

          <div className="px-4 sm:px-8 py-3.5 pb-safe border-t border-white/12 flex items-center justify-between shrink-0">
            <button
              type="button"
              disabled={slideNo === 0}
              onClick={() => setSlideIdx(slideNo - 1)}
              className="min-h-[38px] px-3 border border-white/15 text-xs font-mono-tabular uppercase tracking-wider flex items-center gap-2 hover:bg-white/10 disabled:opacity-30 transition-colors"
            >
              <ArrowLeft className="w-3.5 h-3.5" />
              <span>Previous</span>
            </button>
            {slideNo < slides.length - 1 ? (
              <button
                type="button"
                data-testid="wrapped-next"
                onClick={() => setSlideIdx(slideNo + 1)}
                className="min-h-[38px] px-4 text-xs font-mono-tabular uppercase tracking-wider font-semibold flex items-center gap-2 transition-opacity hover:opacity-90"
                style={{ backgroundColor: 'var(--accent)', color: 'var(--accent-fg)' }}
              >
                <span>Next</span>
                <ArrowRight className="w-3.5 h-3.5" />
              </button>
            ) : (
              <button
                type="button"
                onClick={() => setWrappedOpen(false)}
                className="min-h-[38px] px-4 border border-white/25 text-xs font-mono-tabular uppercase tracking-wider font-semibold hover:bg-white/10 transition-colors"
              >
                Done
              </button>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
