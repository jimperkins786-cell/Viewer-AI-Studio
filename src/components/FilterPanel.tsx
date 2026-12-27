import React, { useEffect, useMemo, useState } from 'react';
import {
  BookmarkPlus,
  Check,
  Eye,
  Filter,
  FolderPlus,
  Layers,
  Loader2,
  Minus,
  Search,
  Trash2,
  Volume2,
  X,
} from 'lucide-react';
import { describeRule, ruleFromFilter } from '../core/smartFolders';
import { collectFlairs, flairKey, type FlairOption } from '../core/flairs';
import { searchFlairs } from '../core/flairSearch';
import {
  ALL_MEDIA_TYPES,
  isVisualMediaPreset,
  MEDIA_TYPE_LABELS,
} from '../core/postFilter';
import type { MediaTypeToken, NsfwFilter, TimeWindow, VideoDurationFilter } from '../core/types';
import { usePostFilter } from '../hooks/usePostFilter';
import { useViewerStore } from '../store/viewerStore';
import { resolveGroupOrComboSubs } from '../core/feedGroups';

const RATINGS: Array<{ id: NsfwFilter; label: string }> = [
  { id: 'all', label: 'All posts' },
  { id: 'only', label: 'Only NSFW' },
  { id: 'sfw', label: 'No NSFW' },
];
const LENGTHS: Array<{ id: VideoDurationFilter; label: string }> = [
  { id: 'all', label: 'Any' },
  { id: 'short', label: 'Under 15 s' },
  { id: 'medium', label: '15–60 s' },
  { id: 'long', label: 'Over 1 min' },
];
const TIMES: Array<{ id: TimeWindow; label: string }> = [
  { id: 'day', label: 'Today' },
  { id: 'week', label: 'Week' },
  { id: 'month', label: 'Month' },
  { id: 'year', label: 'Year' },
  { id: 'all', label: 'All time' },
];
const SCORES = [
  { id: 0, label: 'Any' },
  { id: 50, label: '50+' },
  { id: 250, label: '250+' },
  { id: 1000, label: '1k+' },
  { id: 5000, label: '5k+' },
];
const FLAIRS_SHOWN = 24;

function Chip({
  active,
  neutral = false,
  danger = false,
  onClick,
  children,
  ...rest
}: { active: boolean; neutral?: boolean; danger?: boolean } & React.ButtonHTMLAttributes<HTMLButtonElement>) {
  const highlighted = active && !neutral;
  return (
    <button
      type="button"
      aria-pressed={active}
      data-filter-active={highlighted ? 'true' : 'false'}
      onClick={onClick}
      className="min-h-[34px] md:min-h-[30px] px-2.5 rounded-lg text-xs font-medium border inline-flex items-center gap-1.5 transition-colors disabled:opacity-40"
      style={{
        borderColor: danger
          ? 'rgba(239, 68, 68, 0.55)'
          : highlighted
            ? 'var(--accent)'
            : active
              ? 'var(--border-strong)'
              : 'var(--border-subtle)',
        backgroundColor: danger
          ? 'rgba(239, 68, 68, 0.12)'
          : highlighted
            ? 'var(--accent-soft)'
            : active
              ? 'var(--bg-hover)'
              : 'var(--bg-elevated)',
        color: danger
          ? '#f87171'
          : highlighted
            ? 'var(--accent)'
            : active
              ? 'var(--text-primary)'
              : 'var(--text-secondary)',
      }}
      {...rest}
    >
      {children}
    </button>
  );
}

function Group({
  title,
  active = false,
  aside,
  children,
}: {
  title: string;
  active?: boolean;
  aside?: React.ReactNode;
  children: React.ReactNode;
}) {
  return (
    <section className="space-y-2" aria-label={title}>
      <div className="flex items-center justify-between gap-2 min-h-[18px]">
        <h3 className="text-xs font-semibold inline-flex items-center gap-1.5" style={{ color: active ? 'var(--accent)' : 'var(--text-primary)' }}>
          {active && (
            <span
              className="w-1.5 h-1.5 rounded-full shrink-0"
              style={{ backgroundColor: 'var(--accent)' }}
            />
          )}
          {title}
        </h3>
        {aside}
      </div>
      <div className="flex flex-wrap gap-1.5">{children}</div>
    </section>
  );
}

const fieldStyle = {
  backgroundColor: 'var(--bg-elevated)',
  borderColor: 'var(--border-subtle)',
  color: 'var(--text-primary)',
};

/** Slides in from the right over the feed, which stays usable beside it on wide screens. */
export function FilterPanel() {
  const open = useViewerStore((s) => s.filterBarOpen);
  return open ? <OpenFilterPanel /> : null;
}

function OpenFilterPanel() {
  const {
    section,
    activeSubreddit,
    activeFeedId,
    feeds,
    feedGroups,
    sortMode,
    timeWindow,
    setTimeWindow,
    settings,
    updateSettings,
    inlineQuery,
    setInlineQuery,
    excludeWords,
    setExcludeWords,
    mediaTypes,
    toggleMediaType,
    setMediaPreset,
    minScore,
    setMinScore,
    hasSoundOnly,
    setHasSoundOnly,
    durationFilter,
    setDurationFilter,
    nsfwFilter,
    setNsfwFilter,
    activeFlairFilters,
    excludedFlairFilters,
    groupByFlair,
    setFlairFilters,
    toggleFlairFilter,
    setExcludedFlairFilters,
    toggleExcludeFlairFilter,
    setGroupByFlair,
    subFlairs,
    loadSubFlairs,
    loadMultiSubFlairs,
    filterSource,
    filterScanning,
    pumpFilteredPosts,
    clearAllFilters,
    setFilterBarOpen,
    filterPresets,
    saveFilterPreset,
    applyFilterPreset,
    deleteFilterPreset,
    createSavedFolder,
    loadLibraryTab,
    sweptReadIds,
    restoreSweptReadPosts,
  } = useViewerStore();
  const { active, activeCount, criteria } = usePostFilter();
  const [flairSearch, setFlairSearch] = useState('');
  const [flairMode, setFlairMode] = useState<'include' | 'exclude'>('include');
  const [allFlairs, setAllFlairs] = useState(false);
  const [presetName, setPresetName] = useState<string | null>(null);

  const close = () => setFilterBarOpen(false);
  const flairSub = section === 'feed' ? activeSubreddit : null;
  const activeMultiSubs = useMemo(() => {
    if (section !== 'feed' || activeSubreddit) return [];
    const grouped = resolveGroupOrComboSubs(activeFeedId, feeds, feedGroups);
    if (grouped) return grouped.subreddits;
    const found = feeds.find((f) => f.id === activeFeedId);
    return found?.subreddits || [];
  }, [section, activeSubreddit, feeds, feedGroups, activeFeedId]);
  const listed = flairSub ? subFlairs[flairSub] : undefined;

  useEffect(() => {
    if (flairSub) void loadSubFlairs(flairSub);
    else if (activeMultiSubs.length > 0 && activeMultiSubs.length <= 40) {
      void loadMultiSubFlairs(activeMultiSubs);
    }
    setFlairSearch('');
    setAllFlairs(false);
  }, [flairSub, activeMultiSubs, loadSubFlairs, loadMultiSubFlairs]);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || e.defaultPrevented) return;
      e.preventDefault();
      setFilterBarOpen(false);
    };
    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  }, [setFilterBarOpen]);

  const flairs = useMemo(() => {
    const postFlairs = collectFlairs(filterSource?.posts || []);
    const extras: Array<{ raw: string; count: number; subs?: string[] }> = [];
    if (listed?.length) {
      for (const f of listed) {
        extras.push({ raw: f.raw, count: f.count ?? 0, ...(flairSub ? { subs: [flairSub] } : {}) });
      }
    } else if (activeMultiSubs.length > 0) {
      for (const sub of activeMultiSubs) {
        const subList = subFlairs[sub];
        if (!subList) continue;
        for (const f of subList) extras.push({ raw: f.raw, count: f.count ?? 0, subs: [sub] });
      }
    }
    const merged = extras.length > 0 ? collectFlairs(filterSource?.posts || [], extras) : postFlairs;
    const map = new Map<string, FlairOption>();
    for (const f of merged) map.set(f.key, f);
    for (const raw of [...activeFlairFilters, ...excludedFlairFilters]) {
      const k = flairKey(raw);
      if (k && !map.has(k)) map.set(k, { key: k, label: raw, raw, count: 0 });
    }
    return Array.from(map.values());
  }, [listed, flairSub, activeMultiSubs, subFlairs, filterSource, activeFlairFilters, excludedFlairFilters]);

  const includedSet = useMemo(() => new Set(activeFlairFilters.map(flairKey)), [activeFlairFilters]);
  const excludedSet = useMemo(() => new Set(excludedFlairFilters.map(flairKey)), [excludedFlairFilters]);
  const needle = flairSearch.trim();
  const searchedFlairs = useMemo(
    () => searchFlairs(flairs, needle, allFlairs || needle ? 200 : FLAIRS_SHOWN + includedSet.size + excludedSet.size),
    [flairs, needle, allFlairs, includedSet.size, excludedSet.size],
  );
  const shownFlairs = useMemo(() => {
    if (allFlairs || needle) return searchedFlairs;
    const picked: typeof searchedFlairs = [];
    const seen = new Set<string>();
    for (const r of searchedFlairs) {
      if (includedSet.has(r.option.key) || excludedSet.has(r.option.key)) {
        picked.push(r);
        seen.add(r.option.key);
      }
    }
    for (const r of searchedFlairs) {
      if (picked.length >= FLAIRS_SHOWN) break;
      if (!seen.has(r.option.key)) {
        picked.push(r);
        seen.add(r.option.key);
      }
    }
    return picked;
  }, [allFlairs, needle, searchedFlairs, includedSet, excludedSet]);

  const matching = filterSource?.matching ?? 0;
  const nsfwHidden = settings.nsfwMode === 'hide';
  const folderRule = active ? ruleFromFilter(criteria, flairSub) : null;
  const totalFlairSelections = includedSet.size + excludedSet.size;
  const visualPresetActive = isVisualMediaPreset(mediaTypes);
  const allTypesActive = mediaTypes.length === 0;

  return (
    <div className="fixed inset-0 z-40 flex justify-end md:pointer-events-none" data-testid="filter-panel">
      <div className="absolute inset-0 bg-black/45 md:hidden" onClick={close} />
      <aside
        role="dialog"
        aria-label="Filter posts"
        className="filter-panel relative pointer-events-auto w-[88vw] max-w-[360px] h-full border-l flex flex-col shadow-2xl pt-safe pb-safe"
        style={{
          backgroundColor: 'var(--bg-canvas)',
          borderColor: 'var(--border-strong)',
          color: 'var(--text-primary)',
        }}
      >
        <header
          className="h-[52px] px-4 border-b flex items-center gap-2 shrink-0"
          style={{ borderColor: 'var(--border-subtle)', backgroundColor: 'var(--bg-surface)' }}
        >
          <Filter
            className="w-4 h-4 shrink-0"
            style={{ color: active ? 'var(--accent)' : 'var(--text-muted)' }}
          />
          <h2 className="text-sm font-semibold flex items-center gap-2 flex-1 min-w-0">
            <span>Filter posts</span>
            {activeCount > 0 && (
              <span
                data-testid="filter-panel-active-count"
                className="font-mono-tabular text-[10px] font-semibold px-1.5 py-0.5 rounded"
                style={{ backgroundColor: 'var(--accent-soft)', color: 'var(--accent)' }}
              >
                {activeCount} active
              </span>
            )}
          </h2>
          {active && (
            <button
              type="button"
              onClick={clearAllFilters}
              className="h-8 px-2.5 rounded-lg text-xs font-semibold hover:bg-[var(--bg-hover)]"
              style={{ color: 'var(--accent)' }}
            >
              Clear all
            </button>
          )}
          <button
            type="button"
            onClick={close}
            aria-label="Close filters"
            className="w-9 h-9 -mr-1.5 rounded-lg flex items-center justify-center hover:bg-[var(--bg-hover)]"
            style={{ color: 'var(--text-secondary)' }}
          >
            <X className="w-4 h-4" />
          </button>
        </header>

        <div className="flex-1 min-h-0 overflow-y-auto overscroll-contain px-4 py-4 space-y-5">
          <div className="relative">
            <Search
              className="w-3.5 h-3.5 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none"
              style={{ color: inlineQuery.trim() ? 'var(--accent)' : 'var(--text-muted)' }}
            />
            <input
              type="text"
              value={inlineQuery}
              onChange={(e) => setInlineQuery(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') void pumpFilteredPosts({ forceMore: true });
              }}
              placeholder="Words in the title, -word to leave out"
              aria-label="Filter posts by title words"
              data-testid="feed-filter-input"
              className="w-full h-10 pl-8 pr-8 rounded-xl border text-sm md:text-xs outline-none focus:border-[var(--accent)]"
              style={
                inlineQuery.trim()
                  ? {
                      ...fieldStyle,
                      borderColor: 'var(--accent)',
                      backgroundColor: 'var(--accent-soft)',
                    }
                  : fieldStyle
              }
            />
            {inlineQuery && (
              <button
                type="button"
                onClick={() => setInlineQuery('')}
                aria-label="Clear title words"
                className="absolute right-1.5 top-1/2 -translate-y-1/2 p-1.5 rounded hover:bg-[var(--bg-hover)]"
                style={{ color: 'var(--text-muted)' }}
              >
                <X className="w-3.5 h-3.5" />
              </button>
            )}
          </div>

          <Group
            title="Media types"
            active={mediaTypes.length > 0}
            aside={
              <span className="text-[11px]" style={{ color: 'var(--text-muted)' }}>
                {mediaTypes.length > 1 ? `${mediaTypes.length} combined` : 'Combine any'}
              </span>
            }
          >
            <Chip
              active={allTypesActive}
              neutral
              onClick={() => setMediaPreset('all')}
              data-testid="filter-media-all"
            >
              All
            </Chip>
            <Chip
              active={visualPresetActive}
              onClick={() => setMediaPreset(visualPresetActive ? 'all' : 'media')}
              data-testid="filter-media-visual"
            >
              {visualPresetActive && <Check className="w-3 h-3" />}
              All media
            </Chip>
            {ALL_MEDIA_TYPES.map((token: MediaTypeToken) => {
              const selected = mediaTypes.includes(token);
              return (
                <Chip
                  key={token}
                  active={selected}
                  onClick={() => toggleMediaType(token)}
                  data-testid={`filter-media-${token}`}
                >
                  {selected && <Check className="w-3 h-3" />}
                  {MEDIA_TYPE_LABELS[token]}
                </Chip>
              );
            })}
          </Group>

          {(flairs.length > 0 || flairSub) && (
            <Group
              title={flairSub ? `Flairs in r/${flairSub}` : 'Flairs'}
              active={totalFlairSelections > 0 || groupByFlair}
              aside={
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => setGroupByFlair(!groupByFlair)}
                    aria-pressed={groupByFlair}
                    className="text-[11px] font-semibold inline-flex items-center gap-1 hover:underline"
                    style={{ color: groupByFlair ? 'var(--accent)' : 'var(--text-muted)' }}
                  >
                    <Layers className="w-3 h-3" />
                    <span>{groupByFlair ? 'Grouped' : 'Group'}</span>
                  </button>
                  {totalFlairSelections > 0 && (
                    <button
                      type="button"
                      onClick={() => {
                        setFlairFilters([]);
                        setExcludedFlairFilters([]);
                      }}
                      className="text-[11px] font-semibold hover:underline"
                      style={{ color: 'var(--accent)' }}
                    >
                      Clear {totalFlairSelections}
                    </button>
                  )}
                </div>
              }
            >
              {/* Smart Search Input + Include / Exclude Mode Switch */}
              <div className="w-full space-y-1.5">
                <div className="flex items-center gap-1.5">
                  <div className="relative flex-1 min-w-0">
                    <Search
                      className="w-3 h-3 absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none"
                      style={{ color: needle ? 'var(--accent)' : 'var(--text-muted)' }}
                    />
                    <input
                      type="search"
                      value={flairSearch}
                      onChange={(e) => setFlairSearch(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter' && shownFlairs[0]) {
                          e.preventDefault();
                          const f = shownFlairs[0].option;
                          if (e.shiftKey || flairMode === 'exclude') toggleExcludeFlairFilter(f.raw);
                          else toggleFlairFilter(f.raw);
                        }
                      }}
                      placeholder={`Smart search ${flairs.length} flairs (typos, acronyms, r/sub)`}
                      aria-label="Smart search flairs"
                      data-testid="filter-panel-flair-search"
                      className="w-full h-9 pl-7 pr-2.5 rounded-lg border text-sm md:text-xs outline-none focus:border-[var(--accent)]"
                      style={fieldStyle}
                    />
                  </div>
                  <div
                    className="inline-flex rounded-lg border overflow-hidden shrink-0"
                    style={{ borderColor: 'var(--border-subtle)', backgroundColor: 'var(--bg-elevated)' }}
                  >
                    <button
                      type="button"
                      onClick={() => setFlairMode('include')}
                      aria-pressed={flairMode === 'include'}
                      className="h-9 px-2 text-[11px] font-semibold transition-colors"
                      style={{
                        backgroundColor: flairMode === 'include' ? 'var(--accent-soft)' : 'transparent',
                        color: flairMode === 'include' ? 'var(--accent)' : 'var(--text-muted)',
                      }}
                    >
                      Include
                    </button>
                    <button
                      type="button"
                      onClick={() => setFlairMode('exclude')}
                      aria-pressed={flairMode === 'exclude'}
                      className="h-9 px-2 text-[11px] font-semibold border-l transition-colors"
                      style={{
                        borderColor: 'var(--border-subtle)',
                        backgroundColor: flairMode === 'exclude' ? 'rgba(239, 68, 68, 0.14)' : 'transparent',
                        color: flairMode === 'exclude' ? '#f87171' : 'var(--text-muted)',
                      }}
                    >
                      Exclude
                    </button>
                  </div>
                </div>
              </div>

              {shownFlairs.map(({ option: f, reason }) => {
                const isInc = includedSet.has(f.key);
                const isExc = excludedSet.has(f.key);
                return (
                  <Chip
                    key={f.key}
                    active={isInc || isExc}
                    danger={isExc}
                    onClick={(e) => {
                      if (e.shiftKey || flairMode === 'exclude') toggleExcludeFlairFilter(f.raw);
                      else toggleFlairFilter(f.raw);
                    }}
                    title={
                      f.subs && f.subs.length > 0
                        ? `${f.label} (${f.subs.slice(0, 3).map((s) => `r/${s}`).join(', ')})`
                        : f.label
                    }
                  >
                    {isInc && <Check className="w-3 h-3 shrink-0" />}
                    {isExc && <Minus className="w-3 h-3 shrink-0" />}
                    <span className={`truncate max-w-[190px] ${isExc ? 'line-through' : ''}`}>
                      {f.label}
                    </span>
                    {f.count > 0 && (
                      <span className="font-mono-tabular text-[10px] opacity-65">{f.count}</span>
                    )}
                    {needle && (reason === 'typo' || reason === 'synonym' || reason === 'acronym') && (
                      <span className="text-[9.5px] opacity-70">· {reason === 'typo' ? 'fuzzy' : reason}</span>
                    )}
                  </Chip>
                );
              })}

              {!allFlairs && !needle && flairs.length > shownFlairs.length && (
                <button
                  type="button"
                  onClick={() => setAllFlairs(true)}
                  className="min-h-[30px] px-2 text-xs font-semibold hover:underline"
                  style={{ color: 'var(--accent)' }}
                >
                  Show all {flairs.length}
                </button>
              )}
              {flairSub && !listed && (
                <span className="min-h-[30px] flex items-center gap-1.5 text-[11px]" style={{ color: 'var(--text-muted)' }}>
                  <Loader2 className="w-3 h-3 animate-spin" /> Looking for more flairs
                </span>
              )}
              {listed && flairs.length === 0 && (
                <span className="text-[11px]" style={{ color: 'var(--text-muted)' }}>
                  This subreddit does not use flairs.
                </span>
              )}
              {needle && searchedFlairs.length === 0 && (
                <span className="text-[11px]" style={{ color: 'var(--text-muted)' }}>
                  No flair matched "{needle}".
                </span>
              )}
            </Group>
          )}

          <Group title="NSFW" active={nsfwFilter !== 'all'}>
            {RATINGS.map((r) => (
              <Chip
                key={r.id}
                active={nsfwFilter === r.id}
                neutral={r.id === 'all'}
                disabled={nsfwHidden && r.id === 'only'}
                onClick={() => setNsfwFilter(r.id)}
              >
                {r.label}
              </Chip>
            ))}
            {nsfwHidden && (
              <p className="text-[11px] leading-snug w-full" style={{ color: 'var(--text-muted)' }}>
                NSFW posts are hidden in your settings.{' '}
                <button
                  type="button"
                  onClick={() => updateSettings({ nsfwMode: 'blur' })}
                  className="font-semibold underline"
                  style={{ color: 'var(--accent)' }}
                >
                  Blur them instead
                </button>
              </p>
            )}
          </Group>

          {section === 'feed' && (sortMode === 'top' || sortMode === 'controversial') && (
            <Group title={sortMode === 'top' ? 'Top posts from' : 'Controversial posts from'}>
              {TIMES.map((t) => (
                <Chip key={t.id} active={timeWindow === t.id} onClick={() => void setTimeWindow(t.id)}>
                  {t.label}
                </Chip>
              ))}
            </Group>
          )}

          <Group title="Video length" active={durationFilter !== 'all' || hasSoundOnly}>
            {LENGTHS.map((d) => (
              <Chip key={d.id} active={durationFilter === d.id} neutral={d.id === 'all'} onClick={() => setDurationFilter(d.id)}>
                {d.label}
              </Chip>
            ))}
            <Chip
              active={hasSoundOnly}
              onClick={() => setHasSoundOnly(!hasSoundOnly)}
              data-testid="filter-has-sound-btn"
            >
              <Volume2 className="w-3 h-3" />
              Has sound
            </Chip>
          </Group>

          <Group title="Score" active={minScore > 0}>
            {SCORES.map((o) => (
              <Chip key={o.id} active={minScore === o.id} neutral={o.id === 0} onClick={() => setMinScore(o.id)}>
                {o.label}
              </Chip>
            ))}
          </Group>

          <Group title="Leave out" active={Boolean(excludeWords.trim())}>
            <input
              type="text"
              value={excludeWords}
              onChange={(e) => setExcludeWords(e.target.value)}
              placeholder="Words to hide, such as repost, meta"
              aria-label="Leave out posts with these words"
              className="w-full h-10 px-3 rounded-xl border text-sm md:text-xs outline-none focus:border-[var(--accent)]"
              style={
                excludeWords.trim()
                  ? {
                      ...fieldStyle,
                      borderColor: 'var(--accent)',
                      backgroundColor: 'var(--accent-soft)',
                    }
                  : fieldStyle
              }
            />
          </Group>

          {sweptReadIds.size > 0 && (
            <div
              className="p-2.5 rounded-xl border flex items-center justify-between gap-2 text-xs"
              style={{ borderColor: 'var(--border-subtle)', backgroundColor: 'var(--bg-elevated)' }}
            >
              <span style={{ color: 'var(--text-secondary)' }}>
                <strong className="font-mono-tabular" style={{ color: 'var(--text-primary)' }}>
                  {sweptReadIds.size}
                </strong>{' '}
                read post{sweptReadIds.size === 1 ? '' : 's'} hidden
              </span>
              <button
                type="button"
                onClick={restoreSweptReadPosts}
                className="px-2.5 py-1 rounded-lg border text-xs font-semibold inline-flex items-center gap-1 hover:bg-[var(--bg-hover)]"
                style={{ borderColor: 'var(--accent)', color: 'var(--accent)' }}
              >
                <Eye className="w-3 h-3" />
                <span>Restore</span>
              </button>
            </div>
          )}

          {settings.enableFilterPresets && (active || filterPresets.length > 0) && (
            <Group title="Saved filters">
              {filterPresets.map((preset) => (
                <div
                  key={preset.id}
                  className="inline-flex items-stretch rounded-lg border overflow-hidden text-xs"
                  style={{ borderColor: 'var(--border-subtle)', backgroundColor: 'var(--bg-elevated)' }}
                >
                  <button
                    type="button"
                    onClick={() => applyFilterPreset(preset.id)}
                    className="min-h-[34px] md:min-h-[30px] px-2.5 font-medium hover:bg-[var(--bg-hover)]"
                  >
                    {preset.name}
                  </button>
                  <button
                    type="button"
                    onClick={() => deleteFilterPreset(preset.id)}
                    aria-label={`Delete saved filter ${preset.name}`}
                    className="px-2 hover:bg-red-500/20 text-red-400"
                  >
                    <Trash2 className="w-3 h-3" />
                  </button>
                </div>
              ))}
              {active && presetName === null && (
                <button
                  type="button"
                  onClick={() => setPresetName('')}
                  className="min-h-[30px] px-1.5 text-xs font-semibold inline-flex items-center gap-1.5 hover:underline"
                  style={{ color: 'var(--accent)' }}
                >
                  <BookmarkPlus className="w-3.5 h-3.5" /> Save this filter
                </button>
              )}
              {folderRule && settings.enableSavedFolders && presetName === null && (
                <button
                  type="button"
                  onClick={() => {
                    const folder = createSavedFolder(describeRule(folderRule).slice(0, 48), folderRule);
                    clearAllFilters();
                    setFilterBarOpen(false);
                    void loadLibraryTab('saved', false);
                    useViewerStore.setState({ section: 'library', activeFolderId: folder.id });
                  }}
                  title={describeRule(folderRule)}
                  className="min-h-[30px] px-1.5 text-xs font-semibold inline-flex items-center gap-1.5 hover:underline"
                  style={{ color: 'var(--accent)' }}
                >
                  <FolderPlus className="w-3.5 h-3.5" /> Make a folder of saved posts like this
                </button>
              )}
              {presetName !== null && (
                <form
                  className="w-full flex gap-1.5"
                  onSubmit={(e) => {
                    e.preventDefault();
                    if (!presetName.trim()) return;
                    saveFilterPreset(presetName.trim());
                    setPresetName(null);
                  }}
                >
                  <input
                    type="text"
                    autoFocus
                    value={presetName}
                    onChange={(e) => setPresetName(e.target.value)}
                    placeholder="Name"
                    aria-label="Name for this filter"
                    className="flex-1 min-w-0 h-9 px-3 rounded-lg border text-sm md:text-xs outline-none focus:border-[var(--accent)]"
                    style={fieldStyle}
                  />
                  <button
                    type="submit"
                    className="h-9 px-3 rounded-lg text-xs font-semibold"
                    style={{ backgroundColor: 'var(--accent)', color: 'var(--accent-fg)' }}
                  >
                    Save
                  </button>
                </form>
              )}
            </Group>
          )}
        </div>

        {filterSource && (
          <footer
            className="px-4 py-3 border-t flex items-center gap-2 shrink-0"
            style={{ borderColor: 'var(--border-subtle)', backgroundColor: 'var(--bg-surface)' }}
          >
            <span className="flex-1 text-xs flex items-center gap-1.5" aria-live="polite" style={{ color: 'var(--text-secondary)' }}>
              {filterScanning && <Loader2 className="w-3.5 h-3.5 animate-spin" style={{ color: 'var(--accent)' }} />}
              {active
                ? `${matching.toLocaleString()} matching${filterScanning ? ' so far' : ''}`
                : `${matching.toLocaleString()} posts loaded`}
            </span>
            {active && section === 'feed' && (
              <button
                type="button"
                onClick={() => void pumpFilteredPosts({ forceMore: true })}
                disabled={filterScanning}
                className="h-9 px-3 rounded-lg border text-xs font-semibold hover:bg-[var(--bg-hover)] disabled:opacity-50"
                style={{ borderColor: 'var(--border-strong)' }}
              >
                Find more
              </button>
            )}
            <button
              type="button"
              onClick={close}
              className="md:hidden h-9 px-3.5 rounded-lg text-xs font-semibold"
              style={{ backgroundColor: 'var(--accent)', color: 'var(--accent-fg)' }}
            >
              Show posts
            </button>
          </footer>
        )}
      </aside>
    </div>
  );
}

/** One line above a list that says which filters are on, so missing posts are never a mystery. */
export function ActiveFilterLine() {
  const {
    filterBarOpen,
    setFilterBarOpen,
    clearAllFilters,
    inlineQuery,
    setInlineQuery,
    excludeWords,
    setExcludeWords,
    mediaTypes,
    toggleMediaType,
    setMediaPreset,
    minScore,
    setMinScore,
    hasSoundOnly,
    setHasSoundOnly,
    durationFilter,
    setDurationFilter,
    nsfwFilter,
    setNsfwFilter,
    activeFlairFilters,
    excludedFlairFilters,
    groupByFlair,
    toggleFlairFilter,
    toggleExcludeFlairFilter,
    setGroupByFlair,
    sweptReadIds,
    restoreSweptReadPosts,
  } = useViewerStore();
  const { active } = usePostFilter();
  const hasAnything = active || groupByFlair || sweptReadIds.size > 0;
  if (!hasAnything || filterBarOpen) return null;

  const labelOf = <T,>(list: Array<{ id: T; label: string }>, id: T) => list.find((x) => x.id === id)?.label || '';
  const items: Array<{ key: string; label: string; danger?: boolean; remove: () => void }> = [];
  if (inlineQuery.trim()) {
    items.push({ key: 'q', label: `"${inlineQuery.trim()}"`, remove: () => setInlineQuery('') });
  }
  if (nsfwFilter !== 'all') {
    items.push({ key: 'nsfw', label: labelOf(RATINGS, nsfwFilter), remove: () => setNsfwFilter('all') });
  }
  for (const f of collectFlairs([], activeFlairFilters.map((raw) => ({ raw, count: 0 })))) {
    items.push({ key: `inc:${f.key}`, label: f.label, remove: () => toggleFlairFilter(f.raw) });
  }
  for (const f of collectFlairs([], excludedFlairFilters.map((raw) => ({ raw, count: 0 })))) {
    items.push({
      key: `exc:${f.key}`,
      label: `Not: ${f.label}`,
      danger: true,
      remove: () => toggleExcludeFlairFilter(f.raw),
    });
  }
  if (groupByFlair) {
    items.push({ key: 'grp', label: 'Grouped by flair', remove: () => setGroupByFlair(false) });
  }
  if (isVisualMediaPreset(mediaTypes)) {
    items.push({ key: 'media-visual', label: 'All media', remove: () => setMediaPreset('all') });
  } else {
    for (const token of mediaTypes) {
      items.push({
        key: `mt:${token}`,
        label: MEDIA_TYPE_LABELS[token],
        remove: () => toggleMediaType(token),
      });
    }
  }
  if (durationFilter !== 'all') {
    items.push({ key: 'dur', label: labelOf(LENGTHS, durationFilter), remove: () => setDurationFilter('all') });
  }
  if (hasSoundOnly) {
    items.push({ key: 'snd', label: 'Has sound', remove: () => setHasSoundOnly(false) });
  }
  if (minScore > 0) {
    items.push({ key: 'score', label: `Score ${minScore.toLocaleString()}+`, remove: () => setMinScore(0) });
  }
  if (excludeWords.trim()) {
    items.push({ key: 'excl', label: `Not "${excludeWords.trim()}"`, remove: () => setExcludeWords('') });
  }

  return (
    <div className="flex items-center gap-1.5 flex-wrap" data-testid="active-filters">
      {items.length > 0 && (
        <button
          type="button"
          onClick={() => setFilterBarOpen(true)}
          className="min-h-[30px] pr-1 text-xs font-semibold inline-flex items-center gap-1.5 hover:underline"
          style={{ color: 'var(--accent)' }}
        >
          <Filter className="w-3.5 h-3.5" /> Filtered
        </button>
      )}
      {items.map((item) => (
        <button
          key={item.key}
          type="button"
          onClick={item.remove}
          aria-label={`Remove filter ${item.label}`}
          className="min-h-[30px] max-w-[220px] px-2.5 rounded-lg text-xs font-medium inline-flex items-center gap-1.5"
          style={{
            backgroundColor: item.danger ? 'rgba(239, 68, 68, 0.12)' : 'var(--accent-soft)',
            color: item.danger ? '#f87171' : 'var(--accent)',
          }}
        >
          <span className="truncate">{item.label}</span>
          <X className="w-3 h-3 shrink-0" />
        </button>
      ))}
      {items.length > 1 && (
        <button
          type="button"
          onClick={clearAllFilters}
          className="min-h-[30px] px-1.5 text-xs font-medium hover:underline"
          style={{ color: 'var(--text-secondary)' }}
        >
          Clear all
        </button>
      )}
      {sweptReadIds.size > 0 && (
        <button
          type="button"
          onClick={restoreSweptReadPosts}
          data-testid="restore-swept-read-btn"
          className="min-h-[30px] px-2.5 rounded-lg border text-xs font-medium inline-flex items-center gap-1.5 hover:bg-[var(--bg-hover)]"
          style={{ borderColor: 'var(--border-subtle)', color: 'var(--text-secondary)' }}
        >
          <Eye className="w-3 h-3" style={{ color: 'var(--accent)' }} />
          <span>Restore {sweptReadIds.size} hidden read</span>
        </button>
      )}
    </div>
  );
}
