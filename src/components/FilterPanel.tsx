import React, { useEffect, useMemo, useState } from 'react';
import { BookmarkPlus, Check, Filter, FolderPlus, Loader2, Search, Trash2, Volume2, X } from 'lucide-react';
import { describeRule, ruleFromFilter } from '../core/smartFolders';
import { collectFlairs, flairKey } from '../core/flairs';
import type { MediaFilter, NsfwFilter, TimeWindow, VideoDurationFilter } from '../core/types';
import { usePostFilter } from '../hooks/usePostFilter';
import { useViewerStore } from '../store/viewerStore';

const TYPES: Array<{ id: MediaFilter; label: string }> = [
  { id: 'all', label: 'All' },
  { id: 'media', label: 'Media' },
  { id: 'video', label: 'Videos' },
  { id: 'images', label: 'Images' },
  { id: 'galleries', label: 'Galleries' },
  { id: 'comics', label: 'Comics' },
  { id: 'text', label: 'Text' },
];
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
  onClick,
  children,
  ...rest
}: { active: boolean; neutral?: boolean } & React.ButtonHTMLAttributes<HTMLButtonElement>) {
  const highlighted = active && !neutral;
  return (
    <button
      type="button"
      aria-pressed={active}
      data-filter-active={highlighted ? 'true' : 'false'}
      onClick={onClick}
      className="min-h-[34px] md:min-h-[30px] px-2.5 rounded-lg text-xs font-medium border inline-flex items-center gap-1.5 transition-colors disabled:opacity-40"
      style={{
        borderColor: highlighted
          ? 'var(--accent)'
          : active
            ? 'var(--border-strong)'
            : 'var(--border-subtle)',
        backgroundColor: highlighted
          ? 'var(--accent-soft)'
          : active
            ? 'var(--bg-hover)'
            : 'var(--bg-elevated)',
        color: highlighted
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
    sortMode,
    timeWindow,
    setTimeWindow,
    settings,
    updateSettings,
    inlineQuery,
    setInlineQuery,
    excludeWords,
    setExcludeWords,
    mediaFilter,
    setMediaFilter,
    minScore,
    setMinScore,
    hasSoundOnly,
    setHasSoundOnly,
    durationFilter,
    setDurationFilter,
    nsfwFilter,
    setNsfwFilter,
    activeFlairFilters,
    setFlairFilters,
    toggleFlairFilter,
    subFlairs,
    loadSubFlairs,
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
  } = useViewerStore();
  const { active, activeCount, criteria } = usePostFilter();
  const [flairSearch, setFlairSearch] = useState('');
  const [allFlairs, setAllFlairs] = useState(false);
  const [presetName, setPresetName] = useState<string | null>(null);

  const close = () => setFilterBarOpen(false);
  const flairSub = section === 'feed' ? activeSubreddit : null;
  const listed = flairSub ? subFlairs[flairSub] : undefined;

  useEffect(() => {
    if (flairSub) void loadSubFlairs(flairSub);
    setFlairSearch('');
    setAllFlairs(false);
  }, [flairSub, loadSubFlairs]);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || e.defaultPrevented) return;
      e.preventDefault();
      setFilterBarOpen(false);
    };
    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  }, [setFilterBarOpen]);

  const flairs = useMemo(
    () => (listed?.length ? listed : collectFlairs(filterSource?.posts || [])),
    [listed, filterSource],
  );
  const chosen = new Set(activeFlairFilters.map(flairKey));
  const needle = flairSearch.trim().toLowerCase();
  const matchingFlairs = needle ? flairs.filter((f) => f.key.includes(needle)) : flairs;
  const shownFlairs =
    allFlairs || needle
      ? matchingFlairs
      : matchingFlairs.filter((f, i) => i < FLAIRS_SHOWN || chosen.has(f.key));
  const matching = filterSource?.matching ?? 0;
  const nsfwHidden = settings.nsfwMode === 'hide';
  const folderRule = active ? ruleFromFilter(criteria, flairSub) : null;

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

          {(flairs.length > 0 || flairSub) && (
            <Group
              title={flairSub ? `Flairs in r/${flairSub}` : 'Flairs'}
              active={chosen.size > 0}
              aside={
                chosen.size > 0 ? (
                  <button
                    type="button"
                    onClick={() => setFlairFilters([])}
                    className="text-[11px] font-semibold hover:underline"
                    style={{ color: 'var(--accent)' }}
                  >
                    Clear {chosen.size}
                  </button>
                ) : (
                  <span className="text-[11px]" style={{ color: 'var(--text-muted)' }}>
                    Pick one or more
                  </span>
                )
              }
            >
              {flairs.length > 12 && (
                <input
                  type="search"
                  value={flairSearch}
                  onChange={(e) => setFlairSearch(e.target.value)}
                  placeholder={`Find in ${flairs.length} flairs`}
                  aria-label="Find a flair"
                  className="w-full h-9 px-3 rounded-lg border text-sm md:text-xs outline-none focus:border-[var(--accent)]"
                  style={fieldStyle}
                />
              )}
              {shownFlairs.map((f) => (
                <Chip key={f.key} active={chosen.has(f.key)} onClick={() => toggleFlairFilter(f.raw)}>
                  {chosen.has(f.key) && <Check className="w-3 h-3" />}
                  <span className="truncate max-w-[220px]">{f.label}</span>
                </Chip>
              ))}
              {shownFlairs.length < matchingFlairs.length && (
                <button
                  type="button"
                  onClick={() => setAllFlairs(true)}
                  className="min-h-[30px] px-2 text-xs font-semibold hover:underline"
                  style={{ color: 'var(--accent)' }}
                >
                  Show all {matchingFlairs.length}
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
              {needle && matchingFlairs.length === 0 && (
                <span className="text-[11px]" style={{ color: 'var(--text-muted)' }}>
                  No flair called "{flairSearch.trim()}".
                </span>
              )}
            </Group>
          )}

          {section === 'feed' && (sortMode === 'top' || sortMode === 'controversial') && (
            <Group title={sortMode === 'top' ? 'Top posts from' : 'Controversial posts from'}>
              {TIMES.map((t) => (
                <Chip key={t.id} active={timeWindow === t.id} onClick={() => void setTimeWindow(t.id)}>
                  {t.label}
                </Chip>
              ))}
            </Group>
          )}

          <Group title="Type" active={mediaFilter !== 'all'}>
            {TYPES.map((t) => (
              <Chip key={t.id} active={mediaFilter === t.id} neutral={t.id === 'all'} onClick={() => setMediaFilter(t.id)}>
                {t.label}
              </Chip>
            ))}
          </Group>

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
    mediaFilter,
    setMediaFilter,
    minScore,
    setMinScore,
    hasSoundOnly,
    setHasSoundOnly,
    durationFilter,
    setDurationFilter,
    nsfwFilter,
    setNsfwFilter,
    activeFlairFilters,
    toggleFlairFilter,
  } = useViewerStore();
  const { active } = usePostFilter();
  if (!active || filterBarOpen) return null;

  const labelOf = <T,>(list: Array<{ id: T; label: string }>, id: T) => list.find((x) => x.id === id)?.label || '';
  const items: Array<{ label: string; remove: () => void }> = [];
  if (inlineQuery.trim()) items.push({ label: `"${inlineQuery.trim()}"`, remove: () => setInlineQuery('') });
  if (nsfwFilter !== 'all') items.push({ label: labelOf(RATINGS, nsfwFilter), remove: () => setNsfwFilter('all') });
  for (const f of collectFlairs([], activeFlairFilters.map((raw) => ({ raw, count: 0 })))) {
    items.push({ label: f.label, remove: () => toggleFlairFilter(f.raw) });
  }
  if (mediaFilter !== 'all') items.push({ label: labelOf(TYPES, mediaFilter), remove: () => setMediaFilter('all') });
  if (durationFilter !== 'all') items.push({ label: labelOf(LENGTHS, durationFilter), remove: () => setDurationFilter('all') });
  if (hasSoundOnly) items.push({ label: 'Has sound', remove: () => setHasSoundOnly(false) });
  if (minScore > 0) items.push({ label: `Score ${minScore.toLocaleString()}+`, remove: () => setMinScore(0) });
  if (excludeWords.trim()) items.push({ label: `Not "${excludeWords.trim()}"`, remove: () => setExcludeWords('') });

  return (
    <div className="flex items-center gap-1.5 flex-wrap" data-testid="active-filters">
      <button
        type="button"
        onClick={() => setFilterBarOpen(true)}
        className="min-h-[30px] pr-1 text-xs font-semibold inline-flex items-center gap-1.5 hover:underline"
        style={{ color: 'var(--accent)' }}
      >
        <Filter className="w-3.5 h-3.5" /> Filtered
      </button>
      {items.map((item) => (
        <button
          key={item.label}
          type="button"
          onClick={item.remove}
          aria-label={`Remove filter ${item.label}`}
          className="min-h-[30px] max-w-[220px] px-2.5 rounded-lg text-xs font-medium inline-flex items-center gap-1.5"
          style={{ backgroundColor: 'var(--accent-soft)', color: 'var(--accent)' }}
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
    </div>
  );
}
