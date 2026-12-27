import React from 'react';
import {
  ArrowUpDown,
  Check,
  ChevronsUpDown,
  EyeOff,
  Flame,
  Layers,
  Minus,
  Plus,
  RotateCcw,
  Shield,
  ShieldOff,
  Shuffle,
  Sparkles,
  Trophy,
  X,
} from 'lucide-react';
import {
  ALL_MEDIA_TYPES,
  MEDIA_TYPE_LABELS,
  isVisualMediaPreset,
} from '../core/postFilter';
import {
  ALGORITHM_META,
  EXPERIENCE_PRESETS,
  SORT_META,
  type NsfwMode,
  type RankingAlgorithm,
  type SortMode,
  type TimeWindow,
} from '../core/types';
import {
  MAX_UI_SCALE,
  MIN_UI_SCALE,
  UI_SCALE_PRESETS,
  formatUiScalePercent,
  stepUiScale,
} from '../core/uiScale';
import { useViewerStore } from '../store/viewerStore';
import { resolveGroupOrComboName } from '../core/feedGroups';
import { LeftNavRail } from './LeftNavRail';
import { BalancesDrawer } from './BalancesDrawer';

const SORT_ORDER: SortMode[] = ['best', 'top', 'hot', 'new', 'rising', 'controversial'];
const ALGO_ORDER: RankingAlgorithm[] = [
  'median',
  'round-robin',
  'random',
  'zscore',
  'velocity',
  'comments',
  'raw',
];

const TIME_LABELS: Record<TimeWindow, string> = {
  hour: 'Hour',
  day: 'Today',
  week: 'Week',
  month: 'Month',
  year: 'Year',
  all: 'All Time',
};

export function MobileSheets() {
  const {
    mobileSheetOpen,
    setMobileSheetOpen,
    sortMode,
    setSortMode,
    timeWindow,
    setTimeWindow,
    algorithm,
    setAlgorithm,
    resetAlgorithmOrder,
    applyTopAllTimeStandard,
    feeds,
    feedGroups,
    activeFeedId,
    activeSubreddit,
    setQuickScrollOpen,
    readPostIds,
    getRankedFeedPosts,
    sweepReadPostsInPlace,
    mediaTypes,
    toggleMediaType,
    setMediaPreset,
    settings,
    updateSettings,
    applyExperiencePreset,
    openRandomSubreddit,
    reverseOrder,
    anchorClimbActive,
    toggleReverseOrder,
    exitReverseScroll,
    incognitoMode,
    setIncognitoMode,
    togglePanic,
  } = useViewerStore();

  const activeMultiFeed =
    !activeSubreddit
      ? feeds.find((f) => f.id === activeFeedId && (f.kind === 'multi' || f.kind === 'custom')) ||
        (resolveGroupOrComboName(activeFeedId, feeds, feedGroups)
          ? { id: activeFeedId, name: resolveGroupOrComboName(activeFeedId, feeds, feedGroups)!, subreddits: [] as string[], kind: 'custom' as const }
          : null)
      : null;

  const readCountInFeed = getRankedFeedPosts().filter((p) => readPostIds.has(p.id)).length;

  if (mobileSheetOpen === 'none') return null;

  const close = () => setMobileSheetOpen('none');

  if (mobileSheetOpen === 'feeds') {
    return (
      <div
        role="dialog"
        aria-modal="true"
        aria-label="Feeds navigation"
        className="md:hidden fixed inset-0 z-50 bg-black/60 backdrop-blur-[2px] flex"
        onClick={close}
      >
        <div className="w-[84vw] max-w-[310px] h-full" onClick={(e) => e.stopPropagation()}>
          <LeftNavRail isMobileSheet onCloseMobile={close} />
        </div>
      </div>
    );
  }

  if (mobileSheetOpen === 'weights') {
    return (
      <div
        role="dialog"
        aria-modal="true"
        aria-label="Equalizer and subreddit weights"
        className="md:hidden fixed inset-0 z-50 bg-black/60 backdrop-blur-[2px] flex items-end"
        onClick={close}
      >
        <div
          onClick={(e) => e.stopPropagation()}
          className="w-full h-[80vh] rounded-t-3xl overflow-hidden"
          style={{ backgroundColor: 'var(--bg-surface)' }}
        >
          <BalancesDrawer onClose={close} isMobileSheet />
        </div>
      </div>
    );
  }

  const supportsBalancing =
    sortMode === 'best' ||
    sortMode === 'top' ||
    sortMode === 'hot' ||
    sortMode === 'controversial';

  const activePreset = EXPERIENCE_PRESETS.find(
    (p) =>
      p.settings.theme === settings.theme && p.settings.layoutMode === settings.layoutMode,
  );

  // Mobile Sort, Balance & Theme Bottom Sheet
  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Sort, balance, and themes"
      className="md:hidden fixed inset-0 z-50 bg-black/60 backdrop-blur-[2px] flex items-end"
      onClick={close}
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="w-full max-h-[86vh] overflow-y-auto rounded-t-3xl border-t p-4 pb-safe space-y-5"
        style={{
          backgroundColor: 'var(--bg-surface)',
          borderColor: 'var(--border-strong)',
        }}
      >
        <div
          className="w-10 h-1 rounded-full mx-auto -mt-1"
          style={{ backgroundColor: 'var(--border-strong)' }}
        />
        <div className="flex items-center justify-between">
          <h2 className="font-display text-base font-bold" style={{ color: 'var(--text-primary)' }}>
            Sort, Balance & Themes
          </h2>
          <button
            type="button"
            onClick={close}
            aria-label="Close sort sheet"
            className="min-h-[36px] min-w-[36px] flex items-center justify-center rounded-lg"
            style={{ color: 'var(--text-secondary)' }}
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Reddit Sort */}
        <div>
          <p className="text-xs font-semibold mb-2" style={{ color: 'var(--text-primary)' }}>
            Reddit Sort
          </p>
          <div className="grid grid-cols-3 gap-1.5">
            {SORT_ORDER.map((s) => (
              <button
                key={s}
                type="button"
                onClick={() => setSortMode(s)}
                className="min-h-[36px] rounded-xl text-xs font-semibold"
                style={{
                  backgroundColor: sortMode === s ? 'var(--accent)' : 'var(--bg-elevated)',
                  color: sortMode === s ? 'var(--accent-fg)' : 'var(--text-primary)',
                }}
              >
                {SORT_META[s].label}
              </button>
            ))}
          </div>
          <p className="mt-1.5 text-[11.5px] leading-snug" style={{ color: 'var(--text-muted)' }}>
            <strong style={{ color: 'var(--text-secondary)' }}>{SORT_META[sortMode].label}:</strong>{' '}
            {SORT_META[sortMode].shortDesc}
          </p>
          <button
            type="button"
            onClick={() => {
              void applyTopAllTimeStandard();
              close();
            }}
            className="mt-2.5 w-full min-h-[38px] px-3 rounded-xl border text-xs font-semibold flex items-center justify-between gap-2"
            style={{
              backgroundColor:
                sortMode === 'top' && timeWindow === 'all' && algorithm === 'raw'
                  ? 'var(--accent-soft)'
                  : 'var(--bg-elevated)',
              borderColor:
                sortMode === 'top' && timeWindow === 'all' && algorithm === 'raw'
                  ? 'var(--accent)'
                  : 'var(--border-subtle)',
              color:
                sortMode === 'top' && timeWindow === 'all' && algorithm === 'raw'
                  ? 'var(--accent)'
                  : 'var(--text-primary)',
            }}
          >
            <span className="flex items-center gap-1.5">
              <Trophy className="w-3.5 h-3.5" style={{ color: 'var(--accent)' }} />
              <span>Top of All Time (No Balancing)</span>
            </span>
            <span className="text-[10.5px] font-mono-tabular opacity-75">Standard</span>
          </button>
        </div>

        {/* Time Window */}
        {SORT_META[sortMode].needsTimeWindow && (
          <div>
            <p className="text-xs font-semibold mb-2" style={{ color: 'var(--text-primary)' }}>
              Time Window
            </p>
            <div className="grid grid-cols-3 gap-1.5">
              {(['hour', 'day', 'week', 'month', 'year', 'all'] as TimeWindow[]).map((tw) => (
                <button
                  key={tw}
                  type="button"
                  onClick={() => setTimeWindow(tw)}
                  className="min-h-[36px] rounded-xl text-xs font-semibold"
                  style={{
                    backgroundColor: timeWindow === tw ? 'var(--accent)' : 'var(--bg-elevated)',
                    color: timeWindow === tw ? 'var(--accent-fg)' : 'var(--text-primary)',
                  }}
                >
                  {TIME_LABELS[tw]}
                </button>
              ))}
            </div>
          </div>
        )}

        {/* Balancing Style */}
        {supportsBalancing && (
          <div>
            <div className="flex items-center justify-between gap-2 mb-2">
              <p className="text-xs font-semibold" style={{ color: 'var(--text-primary)' }}>
                Balancing Style
              </p>
              {(algorithm === 'round-robin' || algorithm === 'random') && (
                <button
                  type="button"
                  data-testid="mobile-reset-algo-btn"
                  onClick={() => resetAlgorithmOrder()}
                  className="px-2.5 py-1 rounded-lg border text-[11px] font-semibold flex items-center gap-1"
                  style={{ borderColor: 'var(--accent)', color: 'var(--accent)' }}
                >
                  <RotateCcw className="w-3 h-3" />
                  <span>Reset order</span>
                </button>
              )}
            </div>
            <div className="grid grid-cols-2 gap-1.5">
              {ALGO_ORDER.map((id) => {
                const meta = ALGORITHM_META[id];
                const active = algorithm === id;
                return (
                  <button
                    key={id}
                    type="button"
                    onClick={() => setAlgorithm(id)}
                    className="p-2.5 rounded-xl border text-left"
                    style={{
                      backgroundColor: active ? 'var(--accent-soft)' : 'var(--bg-elevated)',
                      borderColor: active ? 'var(--accent)' : 'var(--border-subtle)',
                    }}
                  >
                    <div
                      className="text-xs font-semibold"
                      style={{ color: active ? 'var(--accent)' : 'var(--text-primary)' }}
                    >
                      {meta.label}
                    </div>
                    <div className="text-[10.5px] mt-0.5 leading-snug" style={{ color: 'var(--text-muted)' }}>
                      {meta.tagline}
                    </div>
                  </button>
                );
              })}
            </div>
            <div
              className="mt-2 p-2.5 rounded-xl border text-[11.5px] leading-relaxed"
              style={{
                backgroundColor: 'var(--bg-elevated)',
                borderColor: 'var(--border-subtle)',
                color: 'var(--text-secondary)',
              }}
            >
              <strong style={{ color: 'var(--text-primary)' }}>
                {ALGORITHM_META[algorithm].label}:{' '}
              </strong>
              {ALGORITHM_META[algorithm].explanation}
            </div>
          </div>
        )}

        {/* Dramatic Experience Themes */}
        <div>
          <p className="text-xs font-semibold mb-2" style={{ color: 'var(--text-primary)' }}>
            Experience Themes & Layouts
          </p>
          <div className="grid grid-cols-2 gap-1.5">
            {EXPERIENCE_PRESETS.map((preset) => {
              const isSelected = activePreset?.id === preset.id;
              return (
                <button
                  key={preset.id}
                  type="button"
                  onClick={() => applyExperiencePreset(preset.id)}
                  className="p-2.5 rounded-xl border text-left"
                  style={{
                    backgroundColor: isSelected ? 'var(--accent-soft)' : 'var(--bg-elevated)',
                    borderColor: isSelected ? 'var(--accent)' : 'var(--border-subtle)',
                  }}
                >
                  <div className="flex items-center justify-between mb-1">
                    <div className="flex items-center gap-1">
                      <span
                        className="w-2.5 h-2.5 rounded-full border border-white/20"
                        style={{ backgroundColor: preset.swatchBg }}
                      />
                      <span
                        className="w-2.5 h-2.5 rounded-full border border-white/20"
                        style={{ backgroundColor: preset.swatchSurface }}
                      />
                      <span
                        className="w-2.5 h-2.5 rounded-full"
                        style={{ backgroundColor: preset.swatchAccent }}
                      />
                    </div>
                    {isSelected && <Check className="w-3.5 h-3.5" style={{ color: 'var(--accent)' }} />}
                  </div>
                  <div className="text-xs font-semibold" style={{ color: 'var(--text-primary)' }}>
                    {preset.name}
                  </div>
                  <div className="text-[10.5px]" style={{ color: 'var(--text-muted)' }}>
                    {preset.tagline}
                  </div>
                </button>
              );
            })}
          </div>
        </div>

        {/* Mobile UI Scale */}
        <div>
          <div className="flex items-center justify-between mb-2">
            <p className="text-xs font-semibold" style={{ color: 'var(--text-primary)' }}>
              UI Scale
            </p>
            <span className="text-xs font-mono-tabular font-semibold" style={{ color: 'var(--accent)' }}>
              {formatUiScalePercent(settings.uiScale)}
            </span>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => updateSettings({ uiScale: stepUiScale(settings.uiScale, -1) })}
              disabled={settings.uiScale <= MIN_UI_SCALE}
              aria-label="Decrease UI scale"
              className="min-h-[42px] min-w-[44px] rounded-xl border flex items-center justify-center disabled:opacity-40"
              style={{
                backgroundColor: 'var(--bg-elevated)',
                borderColor: 'var(--border-subtle)',
                color: 'var(--text-primary)',
              }}
            >
              <Minus className="w-4 h-4" />
            </button>
            <div className="flex-1 grid grid-cols-3 gap-1.5">
              {UI_SCALE_PRESETS.map((preset) => {
                const active = Math.abs(settings.uiScale - preset.value) < 0.01;
                return (
                  <button
                    key={preset.label}
                    type="button"
                    onClick={() => updateSettings({ uiScale: preset.value })}
                    className="min-h-[42px] rounded-xl text-xs font-semibold border"
                    style={{
                      backgroundColor: active ? 'var(--accent)' : 'var(--bg-elevated)',
                      borderColor: active ? 'var(--accent)' : 'var(--border-subtle)',
                      color: active ? 'var(--accent-fg)' : 'var(--text-secondary)',
                    }}
                  >
                    {preset.label}
                  </button>
                );
              })}
            </div>
            <button
              type="button"
              onClick={() => updateSettings({ uiScale: stepUiScale(settings.uiScale, 1) })}
              disabled={settings.uiScale >= MAX_UI_SCALE}
              aria-label="Increase UI scale"
              className="min-h-[42px] min-w-[44px] rounded-xl border flex items-center justify-center disabled:opacity-40"
              style={{
                backgroundColor: 'var(--bg-elevated)',
                borderColor: 'var(--border-subtle)',
                color: 'var(--text-primary)',
              }}
            >
              <Plus className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* Media Types (Combinable Multi-Select) + Random Subreddit */}
        <div className="space-y-3">
          <div>
            <div className="flex items-center justify-between mb-2">
              <p className="text-xs font-semibold" style={{ color: 'var(--text-primary)' }}>
                Media Types
              </p>
              <span className="text-[11px]" style={{ color: 'var(--text-muted)' }}>
                Select multiple
              </span>
            </div>
            <div className="flex flex-wrap gap-1.5">
              <button
                type="button"
                aria-pressed={mediaTypes.length === 0}
                onClick={() => setMediaPreset('all')}
                className="min-h-[34px] px-3 rounded-lg border text-xs font-medium"
                style={{
                  borderColor: mediaTypes.length === 0 ? 'var(--accent)' : 'var(--border-subtle)',
                  backgroundColor: mediaTypes.length === 0 ? 'var(--accent)' : 'var(--bg-elevated)',
                  color: mediaTypes.length === 0 ? 'var(--accent-fg)' : 'var(--text-secondary)',
                }}
              >
                All
              </button>
              <button
                type="button"
                aria-pressed={isVisualMediaPreset(mediaTypes)}
                onClick={() => setMediaPreset('media')}
                className="min-h-[34px] px-3 rounded-lg border text-xs font-medium"
                style={{
                  borderColor: isVisualMediaPreset(mediaTypes)
                    ? 'var(--accent)'
                    : 'var(--border-subtle)',
                  backgroundColor: isVisualMediaPreset(mediaTypes)
                    ? 'var(--accent)'
                    : 'var(--bg-elevated)',
                  color: isVisualMediaPreset(mediaTypes)
                    ? 'var(--accent-fg)'
                    : 'var(--text-secondary)',
                }}
              >
                All media
              </button>
              {ALL_MEDIA_TYPES.map((token) => {
                const active = mediaTypes.includes(token);
                return (
                  <button
                    key={token}
                    type="button"
                    aria-pressed={active}
                    onClick={() => toggleMediaType(token)}
                    className="min-h-[34px] px-2.5 rounded-lg border text-xs font-medium inline-flex items-center gap-1"
                    style={{
                      borderColor: active ? 'var(--accent)' : 'var(--border-subtle)',
                      backgroundColor: active ? 'var(--accent-soft)' : 'var(--bg-elevated)',
                      color: active ? 'var(--accent)' : 'var(--text-secondary)',
                    }}
                  >
                    {active && <Check className="w-3 h-3 shrink-0" />}
                    <span>{token === 'text' ? 'Text' : MEDIA_TYPE_LABELS[token]}</span>
                  </button>
                );
              })}
            </div>
          </div>

          {/* Quick Privacy & Order Controls */}
          <div className="space-y-2.5 pt-2 border-t" style={{ borderColor: 'var(--border-subtle)' }}>
            {settings.enableQuickNsfwToggle && (
              <div>
                <p className="text-xs font-semibold mb-1.5" style={{ color: 'var(--text-primary)' }}>
                  NSFW Display
                </p>
                <div className="grid grid-cols-3 gap-1.5">
                  {(['show', 'blur', 'hide'] as NsfwMode[]).map((nm) => (
                    <button
                      key={nm}
                      type="button"
                      onClick={() => updateSettings({ nsfwMode: nm })}
                      className="min-h-[38px] rounded-xl text-xs font-semibold capitalize"
                      style={{
                        backgroundColor:
                          settings.nsfwMode === nm ? 'var(--accent)' : 'var(--bg-elevated)',
                        color:
                          settings.nsfwMode === nm ? 'var(--accent-fg)' : 'var(--text-secondary)',
                      }}
                    >
                      {nm}
                    </button>
                  ))}
                </div>
              </div>
            )}

            <div className="grid grid-cols-2 gap-1.5">
              {settings.enableQuickScroll && (
                <button
                  type="button"
                  onClick={() => {
                    close();
                    setQuickScrollOpen(true);
                  }}
                  data-testid="mobile-jump-btn"
                  className="min-h-[42px] rounded-xl border flex items-center justify-center gap-1.5 text-xs font-semibold"
                  style={{
                    backgroundColor: 'var(--bg-elevated)',
                    borderColor: 'var(--border-subtle)',
                    color: 'var(--text-primary)',
                  }}
                >
                  <ChevronsUpDown className="w-3.5 h-3.5" style={{ color: 'var(--accent)' }} />
                  <span>Quick Jump</span>
                </button>
              )}

              {settings.enableHideAllReadFab && readCountInFeed > 0 && (
                <button
                  type="button"
                  onClick={() => {
                    close();
                    sweepReadPostsInPlace();
                  }}
                  data-testid="mobile-hide-read-btn"
                  className="min-h-[42px] rounded-xl border flex items-center justify-center gap-1.5 text-xs font-semibold"
                  style={{
                    backgroundColor: 'var(--bg-elevated)',
                    borderColor: 'var(--border-subtle)',
                    color: 'var(--text-primary)',
                  }}
                >
                  <EyeOff className="w-3.5 h-3.5" style={{ color: 'var(--accent)' }} />
                  <span>Hide {readCountInFeed} Read</span>
                </button>
              )}

              {settings.enableReverseScroll && (
                <button
                  type="button"
                  onClick={() => {
                    if (reverseOrder || anchorClimbActive) {
                      exitReverseScroll();
                    } else {
                      toggleReverseOrder();
                    }
                    close();
                  }}
                  data-testid="mobile-reverse-scroll-btn"
                  className="min-h-[42px] rounded-xl border flex items-center justify-center gap-1.5 text-xs font-semibold"
                  style={{
                    backgroundColor: reverseOrder || anchorClimbActive ? 'var(--accent-soft)' : 'var(--bg-elevated)',
                    borderColor: reverseOrder || anchorClimbActive ? 'var(--accent)' : 'var(--border-subtle)',
                    color: reverseOrder || anchorClimbActive ? 'var(--accent)' : 'var(--text-primary)',
                  }}
                >
                  <ArrowUpDown className="w-3.5 h-3.5" />
                  <span>{reverseOrder || anchorClimbActive ? 'Exit Reverse (#1)' : 'Reverse Scroll'}</span>
                </button>
              )}

              {settings.enableIncognitoButton && (
                <button
                  type="button"
                  onClick={() => setIncognitoMode(!incognitoMode)}
                  className="min-h-[42px] rounded-xl border flex items-center justify-center gap-1.5 text-xs font-semibold"
                  style={{
                    backgroundColor: incognitoMode ? 'var(--accent-soft)' : 'var(--bg-elevated)',
                    borderColor: incognitoMode ? 'var(--accent)' : 'var(--border-subtle)',
                    color: incognitoMode ? 'var(--accent)' : 'var(--text-primary)',
                  }}
                >
                  <ShieldOff className="w-3.5 h-3.5" />
                  <span>{incognitoMode ? 'Incognito: On' : 'Incognito'}</span>
                </button>
              )}
            </div>

            {settings.enablePanicButton && (
              <button
                type="button"
                onClick={() => {
                  close();
                  togglePanic(true);
                }}
                className="w-full min-h-[42px] rounded-xl border flex items-center justify-center gap-2 text-xs font-semibold"
                style={{
                  backgroundColor: 'var(--bg-elevated)',
                  borderColor: 'var(--border-strong)',
                  color: 'var(--text-primary)',
                }}
              >
                <Shield className="w-3.5 h-3.5" />
                <span>Activate Boss Cover Screen</span>
              </button>
            )}
          </div>

          {/* 3-Mode Random Subreddit Discovery */}
          <div className="space-y-1.5 pt-2 border-t" style={{ borderColor: 'var(--border-subtle)' }}>
            <p className="text-xs font-semibold" style={{ color: 'var(--text-primary)' }}>
              Random Subreddit Discovery
            </p>
            <div className="grid grid-cols-1 gap-1.5">
              {activeMultiFeed && activeMultiFeed.subreddits.length > 0 && (
                <button
                  type="button"
                  onClick={() => {
                    void openRandomSubreddit('multireddit');
                    close();
                  }}
                  className="w-full min-h-[42px] rounded-xl border flex items-center justify-center gap-2 text-xs font-semibold"
                  style={{
                    backgroundColor: 'var(--accent-soft)',
                    borderColor: 'var(--accent)',
                    color: 'var(--accent)',
                  }}
                >
                  <Layers className="w-3.5 h-3.5" />
                  <span className="truncate">Random from {activeMultiFeed.name}</span>
                </button>
              )}
              <button
                type="button"
                onClick={() => {
                  void openRandomSubreddit('subscribed');
                  close();
                }}
                className="w-full min-h-[42px] rounded-xl border flex items-center justify-center gap-2 text-xs font-semibold"
                style={{
                  backgroundColor: 'var(--bg-elevated)',
                  borderColor: 'var(--border-strong)',
                  color: 'var(--text-primary)',
                }}
              >
                <Shuffle className="w-3.5 h-3.5" style={{ color: 'var(--accent)' }} />
                <span>Random Subscribed Sub</span>
              </button>
              <div className="grid grid-cols-2 gap-1.5">
                <button
                  type="button"
                  onClick={() => {
                    void openRandomSubreddit('sfw');
                    close();
                  }}
                  className="min-h-[42px] rounded-xl border flex items-center justify-center gap-1.5 text-xs font-semibold"
                  style={{
                    backgroundColor: 'var(--bg-elevated)',
                    borderColor: 'var(--border-subtle)',
                    color: 'var(--text-primary)',
                  }}
                >
                  <Sparkles className="w-3.5 h-3.5" />
                  <span>Random Sub</span>
                </button>
                {settings.enableRandomNsfwSub && (
                  <button
                    type="button"
                    onClick={() => {
                      void openRandomSubreddit('nsfw');
                      close();
                    }}
                    className="min-h-[42px] rounded-xl border flex items-center justify-center gap-1.5 text-xs font-semibold"
                    style={{
                      backgroundColor: 'var(--bg-elevated)',
                      borderColor: 'var(--border-subtle)',
                      color: 'var(--text-primary)',
                    }}
                  >
                    <Flame className="w-3.5 h-3.5 text-rose-400" />
                    <span>Random NSFW</span>
                  </button>
                )}
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
