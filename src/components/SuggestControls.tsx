import React, { useEffect, useState } from 'react';
import {
  ChevronRight,
  Compass,
  Plus,
  RotateCcw,
  SlidersHorizontal,
  Sparkles,
  X,
} from 'lucide-react';
import {
  DEFAULT_SUGGEST_OPTIONS,
  normalizeTag,
  type SuggestOptions,
  type SuggestPresetId,
} from '../core/similarityEngine';
import { useViewerStore } from '../store/viewerStore';

const PRESETS: Array<{ id: SuggestPresetId; label: string; title: string }> = [
  { id: 'balanced', label: 'Balanced', title: 'Blend tags, niches, and related communities' },
  { id: 'same-act', label: 'Same act, new people', title: 'Match what happens in the clip with different creators' },
  { id: 'same-creator', label: 'Same creator', title: 'More clips from this creator across Reddit and RedGIFs' },
  { id: 'same-mood', label: 'Same mood', title: 'Similar energy, style, pace, and sound from new places' },
  { id: 'surprise', label: 'Surprise me', title: 'Wider discovery and hidden gems' },
];

function Segmented<T extends string>({
  label,
  value,
  options,
  onChange,
}: {
  label: string;
  value: T;
  options: Array<{ value: T; label: string }>;
  onChange: (next: T) => void;
}) {
  return (
    <div className="space-y-1.5 min-w-0">
      <div className="text-[11px] font-semibold uppercase tracking-wide" style={{ color: 'var(--text-muted)' }}>
        {label}
      </div>
      <div className="flex flex-wrap gap-1">
        {options.map((opt) => {
          const active = value === opt.value;
          return (
            <button
              key={opt.value}
              type="button"
              onClick={() => onChange(opt.value)}
              aria-pressed={active}
              className="min-h-[30px] px-2.5 rounded-lg border text-xs font-medium transition-colors"
              style={
                active
                  ? {
                      backgroundColor: 'var(--accent)',
                      borderColor: 'var(--accent)',
                      color: 'var(--accent-fg)',
                    }
                  : {
                      backgroundColor: 'transparent',
                      borderColor: 'var(--border-strong)',
                      color: 'var(--text-secondary)',
                    }
              }
            >
              {opt.label}
            </button>
          );
        })}
      </div>
    </div>
  );
}

function MoreOptionsGrid({
  options,
  onChange,
}: {
  options: SuggestOptions;
  onChange: (patch: Partial<SuggestOptions>) => void;
}) {
  return (
    <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3.5 text-xs">
      <Segmented
        label="Creator"
        value={options.creator}
        onChange={(creator) => onChange({ creator })}
        options={[
          { value: 'same', label: 'Only them' },
          { value: 'any', label: 'Any' },
          { value: 'different', label: 'New people' },
        ]}
      />
      <Segmented
        label="Who's in it"
        value={options.cast}
        onChange={(cast) => onChange({ cast })}
        options={[
          { value: 'same', label: 'Same' },
          { value: 'any', label: 'Any' },
          { value: 'solo', label: 'Solo' },
          { value: 'couple', label: 'Couple' },
          { value: 'group', label: 'Group' },
          { value: 'different', label: 'Different' },
        ]}
      />
      <Segmented
        label="Style"
        value={options.style}
        onChange={(style) => onChange({ style })}
        options={[
          { value: 'same', label: 'Same' },
          { value: 'any', label: 'Any' },
          { value: 'amateur', label: 'Amateur' },
          { value: 'professional', label: 'Professional' },
          { value: 'different', label: 'Different' },
        ]}
      />
      <Segmented
        label="Place (subs & niches)"
        value={options.place}
        onChange={(place) => onChange({ place })}
        options={[
          { value: 'same', label: 'Same places' },
          { value: 'any', label: 'Any' },
          { value: 'different', label: 'New places' },
        ]}
      />
      <div className="space-y-2.5">
        <Segmented
          label="Format"
          value={options.format}
          onChange={(format) => onChange({ format })}
          options={[
            { value: 'same', label: 'Same' },
            { value: 'any', label: 'Any' },
            { value: 'video', label: 'Video' },
            { value: 'image', label: 'Picture' },
          ]}
        />
        <Segmented
          label="Orientation"
          value={options.orientation}
          onChange={(orientation) => onChange({ orientation })}
          options={[
            { value: 'any', label: 'Any' },
            { value: 'vertical', label: 'Upright' },
            { value: 'horizontal', label: 'Wide' },
            { value: 'different', label: 'Different' },
          ]}
        />
      </div>
      <div className="space-y-2.5">
        <Segmented
          label="Length"
          value={options.length}
          onChange={(length) => onChange({ length })}
          options={[
            { value: 'any', label: 'Any' },
            { value: 'short', label: 'Short' },
            { value: 'medium', label: 'Medium' },
            { value: 'long', label: 'Long' },
            { value: 'same', label: 'Same' },
          ]}
        />
        <Segmented
          label="Sound"
          value={options.sound}
          onChange={(sound) => onChange({ sound })}
          options={[
            { value: 'any', label: 'Any' },
            { value: 'with-sound', label: 'With sound' },
            { value: 'silent', label: 'Silent' },
            { value: 'same', label: 'Same' },
          ]}
        />
      </div>
      <Segmented
        label="Popularity"
        value={options.popularity}
        onChange={(popularity) => onChange({ popularity })}
        options={[
          { value: 'any', label: 'Any' },
          { value: 'popular', label: 'Well known' },
          { value: 'hidden-gems', label: 'Hidden gems' },
        ]}
      />
    </div>
  );
}

function countNonDefaultOptions(o: SuggestOptions): number {
  let n = 0;
  if (o.creator !== 'any') n += 1;
  if (o.cast !== 'any') n += 1;
  if (o.style !== 'any') n += 1;
  if (o.place !== 'any') n += 1;
  if (o.format !== 'any') n += 1;
  if (o.orientation !== 'any') n += 1;
  if (o.length !== 'any') n += 1;
  if (o.sound !== 'any') n += 1;
  if (o.popularity !== 'any') n += 1;
  return n;
}

export function SuggestControls() {
  const {
    suggest,
    applySuggestPreset,
    toggleSuggestTag,
    setSuggestTagRule,
    updateSuggestOptions,
    resetSuggestOptions,
    jumpSuggestionTrail,
  } = useViewerStore();

  const [moreOpen, setMoreOpen] = useState(false);
  const [addingTag, setAddingTag] = useState(false);
  const [newTagText, setNewTagText] = useState('');
  const [isMobile, setIsMobile] = useState(() => (typeof window !== 'undefined' ? window.innerWidth < 768 : false));

  useEffect(() => {
    if (typeof window === 'undefined') return;
    const mq = window.matchMedia('(max-width: 767px)');
    const sync = () => setIsMobile(mq.matches);
    sync();
    mq.addEventListener('change', sync);
    return () => mq.removeEventListener('change', sync);
  }, []);

  if (suggest.seeds.length === 0 && !suggest.activeMixId) return null;

  const { options, seedTags, seedNiches, trail, commonalitySummary, refining } = suggest;
  const customRuleTags = Object.keys(options.tagRules).filter((t) => !seedTags.includes(t));
  const chipTags = Array.from(new Set([...seedTags, ...customRuleTags])).slice(0, 14);
  const activeOptionCount = countNonDefaultOptions(options);
  const isDirty =
    activeOptionCount > 0 ||
    Object.keys(options.tagRules).length > 0 ||
    options.preset !== 'balanced' ||
    Math.abs(options.explore - DEFAULT_SUGGEST_OPTIONS.explore) > 0.04;

  const handleAddTag = (e: React.FormEvent) => {
    e.preventDefault();
    const cleaned = normalizeTag(newTagText);
    if (cleaned) {
      setSuggestTagRule(cleaned, 'must');
    }
    setNewTagText('');
    setAddingTag(false);
  };

  return (
    <section
      data-testid="suggest-controls"
      className="rounded-2xl border p-3 sm:p-4 space-y-3"
      style={{ backgroundColor: 'var(--bg-surface)', borderColor: 'var(--border-subtle)' }}
    >
      {/* Clickable breadcrumb trail when using "Go deeper" */}
      {trail.length > 0 && (
        <nav
          data-testid="suggest-trail"
          aria-label="Exploration trail"
          className="flex flex-wrap items-center gap-1 text-[11px]"
          style={{ color: 'var(--text-muted)' }}
        >
          {trail.map((entry, idx) => (
            <React.Fragment key={entry.key}>
              <button
                type="button"
                onClick={() => jumpSuggestionTrail(idx)}
                className="px-2 py-0.5 rounded-md hover:bg-[var(--bg-hover)] truncate max-w-[160px] font-medium"
                style={{ color: 'var(--accent)' }}
                title={`Back to ${entry.label}`}
              >
                {entry.label}
              </button>
              <ChevronRight className="w-3 h-3 shrink-0 opacity-60" />
            </React.Fragment>
          ))}
          <span className="font-semibold truncate max-w-[180px]" style={{ color: 'var(--text-primary)' }}>
            {suggest.activeMixName || suggest.seed?.title || 'Current'}
          </span>
        </nav>
      )}

      {/* Multi-seed commonality summary */}
      {commonalitySummary && (
        <p className="text-xs leading-relaxed" style={{ color: 'var(--text-secondary)' }}>
          {commonalitySummary}
        </p>
      )}

      {/* Row 1: Presets */}
      <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar pb-0.5">
        {PRESETS.map((p) => {
          const active = options.preset === p.id;
          return (
            <button
              key={p.id}
              type="button"
              data-testid={`suggest-preset-${p.id}`}
              aria-pressed={active}
              title={p.title}
              onClick={() => applySuggestPreset(p.id)}
              className="shrink-0 min-h-[32px] px-3 rounded-lg border text-xs font-semibold transition-colors whitespace-nowrap"
              style={
                active
                  ? {
                      backgroundColor: 'var(--accent)',
                      borderColor: 'var(--accent)',
                      color: 'var(--accent-fg)',
                    }
                  : {
                      backgroundColor: 'var(--bg-elevated)',
                      borderColor: 'var(--border-subtle)',
                      color: 'var(--text-primary)',
                    }
              }
            >
              {p.label}
            </button>
          );
        })}
      </div>

      {/* Row 2: Tri-state clip tag chips (neutral -> must -> avoid -> neutral) + Add tag */}
      <div className="flex flex-wrap items-center gap-1.5">
        {seedNiches.slice(0, 3).map((niche) => (
          <span
            key={`niche:${niche}`}
            className="inline-flex items-center gap-1 px-2 py-1 rounded-md text-[11px] font-medium border"
            style={{
              backgroundColor: 'var(--bg-elevated)',
              borderColor: 'var(--border-subtle)',
              color: 'var(--text-muted)',
            }}
            title="RedGIFs niche"
          >
            <Sparkles className="w-3 h-3" style={{ color: 'var(--accent)' }} />
            {niche}
          </span>
        ))}
        {chipTags.map((tag) => {
          const rule = options.tagRules[tag] || 'neutral';
          const slug = tag.replace(/\s+/g, '-');
          return (
            <button
              key={tag}
              type="button"
              data-testid={`suggest-tag-${slug}`}
              data-state={rule}
              onClick={() => toggleSuggestTag(tag)}
              title={
                rule === 'must'
                  ? `Must include "${tag}" — tap again to avoid`
                  : rule === 'avoid'
                    ? `Avoiding "${tag}" — tap again to clear`
                    : `Tap once to require "${tag}", twice to avoid`
              }
              className={`min-h-[28px] px-2.5 rounded-md border text-[11.5px] font-medium inline-flex items-center gap-1 transition-colors ${
                rule === 'avoid' ? 'line-through border-dashed' : ''
              }`}
              style={
                rule === 'must'
                  ? {
                      backgroundColor: 'rgba(16, 185, 129, 0.16)',
                      borderColor: 'rgba(16, 185, 129, 0.65)',
                      color: '#34D399',
                    }
                  : rule === 'avoid'
                    ? {
                        backgroundColor: 'rgba(244, 63, 94, 0.12)',
                        borderColor: 'rgba(244, 63, 94, 0.6)',
                        color: '#FDA4AF',
                      }
                    : {
                        backgroundColor: 'transparent',
                        borderColor: 'var(--border-strong)',
                        color: 'var(--text-secondary)',
                      }
              }
            >
              <span className="font-bold">{rule === 'must' ? '+' : rule === 'avoid' ? '−' : '#'}</span>
              <span>{tag}</span>
            </button>
          );
        })}

        {addingTag ? (
          <form onSubmit={handleAddTag} className="inline-flex items-center gap-1">
            <input
              type="text"
              value={newTagText}
              onChange={(e) => setNewTagText(e.target.value)}
              placeholder="Add tag…"
              aria-label="Add required tag"
              autoFocus
              className="h-7 w-28 px-2 rounded-md border bg-transparent text-xs outline-none focus:border-[var(--accent)]"
              style={{ borderColor: 'var(--border-strong)', color: 'var(--text-primary)' }}
            />
            <button
              type="submit"
              className="h-7 px-2 rounded-md text-[11px] font-semibold"
              style={{ backgroundColor: 'var(--accent)', color: 'var(--accent-fg)' }}
            >
              Add
            </button>
            <button
              type="button"
              onClick={() => {
                setAddingTag(false);
                setNewTagText('');
              }}
              aria-label="Cancel adding tag"
              className="h-7 w-7 rounded-md flex items-center justify-center hover:bg-[var(--bg-hover)]"
              style={{ color: 'var(--text-muted)' }}
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </form>
        ) : (
          <button
            type="button"
            onClick={() => setAddingTag(true)}
            data-testid="suggest-add-tag-btn"
            className="min-h-[28px] px-2.5 rounded-md border border-dashed text-[11.5px] font-medium inline-flex items-center gap-1 hover:bg-[var(--bg-hover)]"
            style={{ borderColor: 'var(--border-strong)', color: 'var(--text-muted)' }}
          >
            <Plus className="w-3 h-3" />
            <span>Add tag</span>
          </button>
        )}
      </div>

      {/* Row 3: Close <-> Adventurous slider + More options button + Reset */}
      <div className="flex flex-wrap items-center justify-between gap-3 pt-1 border-t" style={{ borderColor: 'var(--border-subtle)' }}>
        <label className="flex items-center gap-2.5 text-xs flex-1 min-w-[200px] max-w-md">
          <Compass className="w-3.5 h-3.5 shrink-0" style={{ color: 'var(--text-muted)' }} />
          <span className="text-[11px] font-medium whitespace-nowrap" style={{ color: 'var(--text-muted)' }}>
            Close
          </span>
          <input
            type="range"
            min={0}
            max={100}
            step={5}
            value={Math.round(options.explore * 100)}
            onChange={(e) => updateSuggestOptions({ explore: Number(e.target.value) / 100 })}
            aria-label="Close to adventurous"
            data-testid="suggest-explore-slider"
            className="flex-1 accent-[var(--accent)] cursor-pointer"
          />
          <span className="text-[11px] font-medium whitespace-nowrap" style={{ color: 'var(--text-muted)' }}>
            Adventurous
          </span>
        </label>

        <div className="flex items-center gap-1.5 shrink-0">
          {refining && (
            <span className="text-[11px] mr-1" style={{ color: 'var(--text-muted)' }}>
              Fetching more…
            </span>
          )}
          {isDirty && (
            <button
              type="button"
              onClick={() => resetSuggestOptions()}
              data-testid="suggest-reset-btn"
              className="min-h-[32px] px-2.5 rounded-lg border text-xs font-medium inline-flex items-center gap-1 hover:bg-[var(--bg-hover)]"
              style={{ borderColor: 'var(--border-strong)', color: 'var(--text-secondary)' }}
            >
              <RotateCcw className="w-3 h-3" />
              <span>Reset</span>
            </button>
          )}
          <button
            type="button"
            onClick={() => setMoreOpen((v) => !v)}
            aria-expanded={moreOpen}
            data-testid="suggest-more-options-btn"
            className="min-h-[32px] px-3 rounded-lg border text-xs font-semibold inline-flex items-center gap-1.5 hover:bg-[var(--bg-hover)]"
            style={{
              borderColor: moreOpen || activeOptionCount > 0 ? 'var(--accent)' : 'var(--border-strong)',
              color: moreOpen || activeOptionCount > 0 ? 'var(--accent)' : 'var(--text-primary)',
            }}
          >
            <SlidersHorizontal className="w-3.5 h-3.5" />
            <span>More options</span>
            {activeOptionCount > 0 && (
              <span
                className="px-1.5 py-0.2 rounded text-[10px] font-mono-tabular"
                style={{ backgroundColor: 'var(--accent)', color: 'var(--accent-fg)' }}
              >
                {activeOptionCount}
              </span>
            )}
          </button>
        </div>
      </div>

      {/* Desktop inline collapsible "More options" panel */}
      {moreOpen && !isMobile && (
        <div
          data-testid="suggest-more-options-desktop"
          className="pt-3 border-t"
          style={{ borderColor: 'var(--border-subtle)' }}
        >
          <MoreOptionsGrid options={options} onChange={updateSuggestOptions} />
        </div>
      )}

      {/* Mobile slide-up bottom sheet for "More options" */}
      {moreOpen && isMobile && (
        <div
          className="fixed inset-0 z-50 flex flex-col justify-end bg-black/60 backdrop-blur-xs"
          onClick={() => setMoreOpen(false)}
        >
          <div
            data-testid="suggest-more-options-sheet"
            role="dialog"
            aria-label="More similarity options"
            onClick={(e) => e.stopPropagation()}
            className="w-full max-h-[82dvh] overflow-y-auto rounded-t-2xl border-t p-4 pb-safe space-y-4 shadow-2xl"
            style={{ backgroundColor: 'var(--bg-surface)', borderColor: 'var(--border-strong)' }}
          >
            <div className="flex items-center justify-between gap-2 pb-2 border-b" style={{ borderColor: 'var(--border-subtle)' }}>
              <div className="flex items-center gap-2">
                <SlidersHorizontal className="w-4 h-4" style={{ color: 'var(--accent)' }} />
                <h3 className="font-display text-sm font-bold" style={{ color: 'var(--text-primary)' }}>
                  More options
                </h3>
              </div>
              <div className="flex items-center gap-2">
                {isDirty && (
                  <button
                    type="button"
                    onClick={() => resetSuggestOptions()}
                    className="px-2.5 py-1 rounded-lg border text-xs font-medium"
                    style={{ borderColor: 'var(--border-strong)', color: 'var(--text-secondary)' }}
                  >
                    Reset
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => setMoreOpen(false)}
                  aria-label="Close options"
                  className="px-3 py-1 rounded-lg text-xs font-semibold"
                  style={{ backgroundColor: 'var(--accent)', color: 'var(--accent-fg)' }}
                >
                  Done
                </button>
              </div>
            </div>
            <MoreOptionsGrid options={options} onChange={updateSuggestOptions} />
          </div>
        </div>
      )}
    </section>
  );
}
