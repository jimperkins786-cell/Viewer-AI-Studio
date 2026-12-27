import React, { useEffect, useState, useSyncExternalStore } from 'react';
import {
  ChevronRight,
  Compass,
  Image,
  Plus,
  RotateCcw,
  Search,
  SlidersHorizontal,
  Sparkles,
  X,
} from 'lucide-react';
import { isModelCached, pictureModelsSupported } from '../core/pictureHelpers';
import { onTagStatus, setPictureTagging, tagStatus } from '../core/pictureTagger';
import { describePictureTagIndicator } from '../core/pictureTaggingUi';
import { loadTaughtTags, onTaughtTagsChange } from '../core/taughtTags';
import { TeachTagModal } from './TeachTagModal';
import {
  DEFAULT_SUGGEST_OPTIONS,
  isTagFuzzy,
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

/** How a tag chip looks and what it says, by what is asked of the tag. */
const CHIP_LOOKS = {
  neutral: {
    sign: '#', name: 'Nice to have', next: 'must have',
    backgroundColor: 'transparent', borderColor: 'var(--border-strong)', color: 'var(--text-secondary)',
  },
  like: {
    sign: '~', name: 'Nice to have, pulls results towards it', next: 'must have',
    backgroundColor: 'var(--accent-soft)', borderColor: 'var(--accent)', color: 'var(--accent)',
  },
  must: {
    sign: '+', name: 'Must have', next: 'leave out',
    backgroundColor: 'rgba(16, 185, 129, 0.16)', borderColor: 'rgba(16, 185, 129, 0.65)', color: '#34D399',
  },
  avoid: {
    sign: '−', name: 'Left out', next: 'nice to have',
    backgroundColor: 'rgba(244, 63, 94, 0.12)', borderColor: 'rgba(244, 63, 94, 0.6)', color: '#FDA4AF',
  },
};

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
    settings,
    applySuggestPreset,
    toggleSuggestTag,
    setSuggestTagRule,
    updateSuggestOptions,
    resetSuggestOptions,
    jumpSuggestionTrail,
    refreshSuggestions,
    searchDeeperSuggestions,
  } = useViewerStore();

  const [moreOpen, setMoreOpen] = useState(false);
  const [addingTag, setAddingTag] = useState(false);
  const [newTagText, setNewTagText] = useState('');
  const [confirmTagDownload, setConfirmTagDownload] = useState(false);
  const [taggerCached, setTaggerCached] = useState(false);
  const [teachOpen, setTeachOpen] = useState(false);
  const [isMobile, setIsMobile] = useState(() => (typeof window !== 'undefined' ? window.innerWidth < 768 : false));

  const modelsSupported = pictureModelsSupported();
  const pictureStatus = useSyncExternalStore(onTagStatus, tagStatus);
  const taughtKey = useSyncExternalStore(onTaughtTagsChange, () =>
    loadTaughtTags()
      .map((t) => `${t.id}:${t.name}:${t.updatedAt}`)
      .join('|'),
  );
  const taughtTags = React.useMemo(() => (taughtKey ? loadTaughtTags() : []), [taughtKey]);

  useEffect(() => {
    if (typeof window === 'undefined') return;
    const mq = window.matchMedia('(max-width: 767px)');
    const sync = () => setIsMobile(mq.matches);
    sync();
    mq.addEventListener('change', sync);
    return () => mq.removeEventListener('change', sync);
  }, []);

  useEffect(() => {
    if (!modelsSupported) return;
    let alive = true;
    void isModelCached('tags').then((cached) => {
      if (alive) setTaggerCached(cached);
    });
    return () => {
      alive = false;
    };
  }, [modelsSupported, pictureStatus.state]);

  if (suggest.seeds.length === 0 && !suggest.activeMixId) return null;

  const { options, seedTags, seedNiches, trail, commonalitySummary, refining, deepSearching, comparing, tagging } = suggest;
  const visibleNiches = seedNiches.slice(0, 4);
  const nicheSet = new Set(visibleNiches);
  const customRuleTags = Object.keys(options.tagRules).filter((t) => !seedTags.includes(t) && !nicheSet.has(t));
  // The user's own tags always show, however many the post has itself
  const chipTags = Array.from(
    new Set([
      ...seedTags.filter((t) => !nicheSet.has(t)).slice(0, 14),
      ...Object.keys(options.tagRules).filter((t) => seedTags.includes(t) && !nicheSet.has(t)),
      ...customRuleTags,
    ]),
  );
  const mustTagCount = Object.values(options.tagRules).filter((r) => r === 'must').length;
  const fewResults =
    !suggest.loading && !refining && !deepSearching && suggest.seeds.length > 0 && suggest.posts.length < 10;
  const allFuzzy = options.fuzzyTags !== false;
  const setTagFuzzy = (tag: string, on: boolean) => {
    const next = { ...options.fuzzyByTag };
    if (on === allFuzzy) delete next[tag];
    else next[tag] = on;
    updateSuggestOptions({ fuzzyByTag: next });
  };
  const activeOptionCount = countNonDefaultOptions(options);
  const isDirty =
    activeOptionCount > 0 ||
    Object.keys(options.tagRules).length > 0 ||
    Boolean(options.relaxMustTags) ||
    !allFuzzy ||
    Object.keys(options.fuzzyByTag || {}).length > 0 ||
    options.preset !== 'balanced' ||
    Math.abs(options.explore - DEFAULT_SUGGEST_OPTIONS.explore) > 0.04;

  const pictureInfo = describePictureTagIndicator(pictureStatus, suggest.seeds, settings.nsfwMode);

  const handleTogglePictureTag = async () => {
    if (pictureInfo.checked) {
      // Switch off without deleting downloaded model files so re-enabling is instant
      setConfirmTagDownload(false);
      await setPictureTagging(false);
      return;
    }
    const alreadyCached = taggerCached || (await isModelCached('tags'));
    if (alreadyCached) {
      await setPictureTagging(true);
      if (tagStatus().state === 'on') {
        void refreshSuggestions();
      }
      return;
    }
    setConfirmTagDownload(true);
  };

  const handleConfirmPictureTagDownload = async () => {
    setConfirmTagDownload(false);
    await setPictureTagging(true);
    if (tagStatus().state === 'on') {
      void refreshSuggestions();
    }
  };

  const handleAddTag = (e: React.FormEvent) => {
    e.preventDefault();
    const cleaned = normalizeTag(newTagText);
    if (cleaned) {
      setSuggestTagRule(cleaned, 'like');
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

      {/* Row 2: Niche & tag chips (nice to have -> must -> avoid) + Add tag */}
      <div className="flex flex-wrap items-center gap-1.5">
        {visibleNiches.map((niche) => {
          const rule = options.tagRules[niche];
          const fuzzy = isTagFuzzy(options, niche);
          const slug = niche.replace(/\s+/g, '-');
          const look = CHIP_LOOKS[rule || 'neutral'];
          return (
            <span
              key={`niche:${niche}`}
              className={`min-h-[28px] rounded-md border text-[11.5px] font-medium inline-flex items-stretch transition-colors ${
                rule === 'avoid' ? 'border-dashed' : ''
              }`}
              style={{
                backgroundColor: rule ? look.backgroundColor : 'var(--bg-elevated)',
                borderColor: look.borderColor,
                color: rule ? look.color : 'var(--text-secondary)',
              }}
            >
              <button
                type="button"
                data-testid={`suggest-niche-${slug}`}
                data-state={rule || 'neutral'}
                onClick={() => toggleSuggestTag(niche)}
                aria-label={`Niche ${niche}: ${look.name}`}
                title={`RedGIFs niche (${look.name}). Tap for ${look.next}.`}
                className={`px-2.5 inline-flex items-center gap-1 ${rule === 'avoid' ? 'line-through' : ''}`}
              >
                {rule ? (
                  <span className="font-bold">{look.sign}</span>
                ) : (
                  <Sparkles className="w-3 h-3 shrink-0" style={{ color: 'var(--accent)' }} />
                )}
                <span>{niche}</span>
              </button>
              {rule && (
                <button
                  type="button"
                  data-testid={`suggest-fuzzy-niche-${slug}`}
                  aria-pressed={fuzzy}
                  aria-label={`Similar spellings of ${niche}`}
                  title={fuzzy ? 'Similar spellings count too. Tap for this spelling only.' : 'Only this spelling. Tap to count similar ones too.'}
                  onClick={() => setTagFuzzy(niche, !fuzzy)}
                  className="min-w-[26px] px-1.5 border-l inline-flex items-center justify-center text-[13px] font-bold"
                  style={{ borderColor: look.borderColor, opacity: fuzzy ? 1 : 0.4 }}
                >
                  {fuzzy ? '≈' : '='}
                </button>
              )}
            </span>
          );
        })}
        {chipTags.map((tag) => {
          const rule = options.tagRules[tag];
          const own = !seedTags.includes(tag);
          const fuzzy = isTagFuzzy(options, tag);
          const slug = tag.replace(/\s+/g, '-');
          const look = CHIP_LOOKS[rule || 'neutral'];
          return (
            <span
              key={tag}
              className={`min-h-[28px] rounded-md border text-[11.5px] font-medium inline-flex items-stretch transition-colors ${
                rule === 'avoid' ? 'border-dashed' : ''
              }`}
              style={{ backgroundColor: look.backgroundColor, borderColor: look.borderColor, color: look.color }}
            >
              <button
                type="button"
                data-testid={`suggest-tag-${slug}`}
                data-state={rule || 'neutral'}
                onClick={() => toggleSuggestTag(tag)}
                aria-label={`${tag}: ${look.name}`}
                title={`${look.name}. Tap for ${look.next}.`}
                className={`px-2.5 inline-flex items-center gap-1 ${rule === 'avoid' ? 'line-through' : ''}`}
              >
                <span className="font-bold">{look.sign}</span>
                <span>{tag}</span>
              </button>
              {rule && (
                <button
                  type="button"
                  data-testid={`suggest-fuzzy-${slug}`}
                  aria-pressed={fuzzy}
                  aria-label={`Similar spellings of ${tag}`}
                  title={fuzzy ? 'Similar spellings count too. Tap for this spelling only.' : 'Only this spelling. Tap to count similar ones too.'}
                  onClick={() => setTagFuzzy(tag, !fuzzy)}
                  className="min-w-[26px] px-1.5 border-l inline-flex items-center justify-center text-[13px] font-bold"
                  style={{ borderColor: look.borderColor, opacity: fuzzy ? 1 : 0.4 }}
                >
                  {fuzzy ? '≈' : '='}
                </button>
              )}
              {own && (
                <button
                  type="button"
                  aria-label={`Remove tag ${tag}`}
                  title="Remove tag"
                  onClick={() => setSuggestTagRule(tag, 'neutral')}
                  className="min-w-[26px] px-1.5 border-l inline-flex items-center justify-center"
                  style={{ borderColor: look.borderColor }}
                >
                  <X className="w-3 h-3" />
                </button>
              )}
            </span>
          );
        })}

        {addingTag ? (
          <form onSubmit={handleAddTag} className="inline-flex items-center gap-1">
            <input
              type="text"
              value={newTagText}
              onChange={(e) => setNewTagText(e.target.value)}
              placeholder="Add tag…"
              aria-label="Add tag"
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
        <button
          type="button"
          role="switch"
          aria-checked={allFuzzy}
          data-testid="suggest-fuzzy-all"
          onClick={() => updateSuggestOptions({ fuzzyTags: !allFuzzy, fuzzyByTag: {} })}
          title={
            allFuzzy
              ? 'Capitals, dashes, underscores and similar spellings of every tag count. Click for exact spellings.'
              : 'Only tags spelled exactly like this. Click to count similar spellings of every tag.'
          }
          className="min-h-[28px] px-2.5 rounded-full border text-[11px] font-semibold inline-flex items-center gap-1 transition-colors"
          style={{
            borderColor: allFuzzy ? 'var(--accent)' : 'var(--border-subtle)',
            backgroundColor: allFuzzy ? 'var(--accent-soft)' : 'transparent',
            color: allFuzzy ? 'var(--accent)' : 'var(--text-muted)',
          }}
        >
          <span className="text-[13px] leading-none">≈</span>
          <span>Fuzzy tags</span>
        </button>
        {modelsSupported &&
          taughtTags.map((tt) => {
            const active = options.taughtTagId === tt.id;
            return (
              <button
                key={tt.id}
                type="button"
                aria-pressed={active}
                data-testid={`suggest-taught-${tt.id}`}
                onClick={() => updateSuggestOptions({ taughtTagId: active ? null : tt.id })}
                title="Taught tag — sorts results already found on this device (cannot search a site for this tag)."
                className="min-h-[28px] px-2.5 rounded-full border text-[11px] font-semibold inline-flex items-center gap-1 transition-colors"
                style={{
                  borderColor: active ? 'var(--accent)' : 'var(--border-strong)',
                  backgroundColor: active ? 'var(--accent-soft)' : 'transparent',
                  color: active ? 'var(--accent)' : 'var(--text-secondary)',
                }}
              >
                <Sparkles className="w-3 h-3" />
                <span>{tt.name}</span>
              </button>
            );
          })}
        {modelsSupported && (
          <button
            type="button"
            onClick={() => setTeachOpen(true)}
            data-testid="suggest-teach-tag-btn"
            title="Teach a tag from 10–20 example posts to sort results on this device"
            className="min-h-[28px] px-2.5 rounded-md border border-dashed text-[11.5px] font-medium inline-flex items-center gap-1 hover:bg-[var(--bg-hover)]"
            style={{ borderColor: 'var(--border-strong)', color: 'var(--text-muted)' }}
          >
            <Sparkles className="w-3 h-3" />
            <span>Teach a tag…</span>
          </button>
        )}
      </div>
      {Object.keys(options.tagRules).length > 0 && (
        <p className="text-[11px]" style={{ color: 'var(--text-muted)' }} data-testid="suggest-tag-legend">
          Tap a tag to change it: ~ nice to have, + must have, − left out. ≈ also counts similar spellings, = only this one.
        </p>
      )}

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

        <div className="flex flex-wrap items-center gap-1.5 shrink-0">
          {(deepSearching || refining || tagging || comparing) && (
            <span className="text-[11px] mr-1" style={{ color: 'var(--text-muted)' }}>
              {deepSearching ? 'Searching deeper…' : refining ? 'Fetching more…' : tagging ? 'Reading the picture…' : 'Comparing pictures…'}
            </span>
          )}
          <button
            type="button"
            disabled={deepSearching || suggest.loading}
            onClick={() => void searchDeeperSuggestions()}
            data-testid="suggest-search-deeper-btn"
            title="Run a wider multi-source search across more tag pairs, synonyms, and older top posts"
            className="min-h-[32px] px-2.5 rounded-lg border text-xs font-semibold inline-flex items-center gap-1.5 hover:bg-[var(--bg-hover)] disabled:opacity-50"
            style={{
              borderColor: fewResults ? 'var(--accent)' : 'var(--border-strong)',
              backgroundColor: fewResults ? 'var(--accent-soft)' : 'transparent',
              color: fewResults ? 'var(--accent)' : 'var(--text-primary)',
            }}
          >
            <Search className="w-3.5 h-3.5" />
            <span>{deepSearching ? 'Searching…' : 'Search deeper'}</span>
          </button>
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

      {/* Helpful hint when strict tags yield very few results */}
      {(fewResults || options.relaxMustTags) && (
        <div
          data-testid="suggest-few-results-bar"
          className="pt-2 border-t flex flex-wrap items-center justify-between gap-2 text-xs"
          style={{ borderColor: 'var(--border-subtle)' }}
        >
          <span style={{ color: 'var(--text-secondary)' }}>
            {options.relaxMustTags
              ? 'Showing partial matches (posts matching all + tags stay at the top).'
              : suggest.posts.length === 0
                ? 'No posts matched all of these tags yet.'
                : `Only ${suggest.posts.length} ${suggest.posts.length === 1 ? 'result' : 'results'} so far with these tags.`}
          </span>
          <div className="flex flex-wrap items-center gap-1.5">
            {mustTagCount >= 2 && (
              <button
                type="button"
                data-testid="suggest-relax-must-btn"
                aria-pressed={Boolean(options.relaxMustTags)}
                onClick={() => updateSuggestOptions({ relaxMustTags: !options.relaxMustTags })}
                className="min-h-[28px] px-2.5 rounded-lg border text-[11.5px] font-semibold transition-colors"
                style={
                  options.relaxMustTags
                    ? {
                        backgroundColor: 'var(--accent)',
                        borderColor: 'var(--accent)',
                        color: 'var(--accent-fg)',
                      }
                    : {
                        backgroundColor: 'var(--bg-elevated)',
                        borderColor: 'var(--border-strong)',
                        color: 'var(--text-primary)',
                      }
                }
              >
                {options.relaxMustTags ? 'Partial matches: On' : 'Include partial matches'}
              </button>
            )}
            <button
              type="button"
              disabled={deepSearching}
              onClick={() => void searchDeeperSuggestions()}
              className="min-h-[28px] px-2.5 rounded-lg border text-[11.5px] font-semibold hover:bg-[var(--bg-hover)] disabled:opacity-50"
              style={{ borderColor: 'var(--accent)', color: 'var(--accent)' }}
            >
              Search deeper
            </button>
          </div>
        </div>
      )}

      {/* Picture-tagging status & switch (hidden where models aren't supported, e.g. Android) */}
      {modelsSupported && (
        <div
          data-testid="suggest-picture-tagging"
          className="pt-2 border-t space-y-2"
          style={{ borderColor: 'var(--border-subtle)' }}
        >
          <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
            <div className="flex flex-wrap items-center gap-2 min-w-0">
              <Image className="w-3.5 h-3.5 shrink-0" style={{ color: 'var(--text-muted)' }} />
              <span className="font-medium" style={{ color: 'var(--text-secondary)' }}>
                Picture tagging:
              </span>
              <span
                data-testid="suggest-picture-tag-status"
                className="font-semibold"
                style={{
                  color:
                    pictureInfo.tone === 'ok'
                      ? '#34D399'
                      : pictureInfo.tone === 'accent'
                        ? 'var(--accent)'
                        : pictureInfo.tone === 'error'
                          ? '#FDA4AF'
                          : 'var(--text-muted)',
                }}
              >
                {pictureInfo.label}
              </span>
              {pictureInfo.eligibilityNote && (
                <span
                  data-testid="suggest-picture-tag-note"
                  className="text-[11px]"
                  style={{ color: 'var(--text-muted)' }}
                >
                  · {pictureInfo.eligibilityNote}
                </span>
              )}
            </div>
            <button
              type="button"
              role="switch"
              aria-checked={pictureInfo.checked}
              aria-label="Tag posts by their picture"
              data-testid="suggest-picture-tag-switch"
              onClick={() => void handleTogglePictureTag()}
              className="min-h-[28px] px-2.5 rounded-full border text-[11px] font-semibold inline-flex items-center gap-1.5 transition-colors shrink-0"
              style={{
                borderColor: pictureInfo.checked ? 'var(--accent)' : 'var(--border-strong)',
                backgroundColor: pictureInfo.checked ? 'var(--accent-soft)' : 'transparent',
                color: pictureInfo.checked ? 'var(--accent)' : 'var(--text-secondary)',
              }}
            >
              <span
                aria-hidden="true"
                className="w-2 h-2 rounded-full"
                style={{
                  backgroundColor:
                    pictureInfo.tone === 'ok'
                      ? '#34D399'
                      : pictureInfo.tone === 'accent'
                        ? 'var(--accent)'
                        : pictureInfo.tone === 'error'
                          ? '#F43F5E'
                          : 'var(--text-muted)',
                }}
              />
              <span>{pictureInfo.checked ? 'On' : 'Off'}</span>
            </button>
          </div>

          {confirmTagDownload && (
            <div
              data-testid="suggest-picture-tag-confirm"
              className="p-2.5 rounded-xl border text-xs flex flex-wrap items-center justify-between gap-2"
              style={{
                backgroundColor: 'var(--bg-elevated)',
                borderColor: 'var(--border-strong)',
                color: 'var(--text-secondary)',
              }}
            >
              <p className="leading-snug flex-1 min-w-[200px]">
                Turn on picture tagging? Downloads about 403 MB once (WD ViT v3 + 24 MB gore check) to tag untagged adult posts and run visual safety checks on this device. Turning it off later keeps the files cached.
              </p>
              <div className="flex items-center gap-1.5 shrink-0">
                <button
                  type="button"
                  onClick={() => void handleConfirmPictureTagDownload()}
                  data-testid="suggest-picture-tag-confirm-yes"
                  className="px-3 py-1 rounded-lg text-xs font-semibold"
                  style={{ backgroundColor: 'var(--accent)', color: 'var(--accent-fg)' }}
                >
                  Download (~403 MB)
                </button>
                <button
                  type="button"
                  onClick={() => setConfirmTagDownload(false)}
                  data-testid="suggest-picture-tag-confirm-cancel"
                  className="px-2.5 py-1 rounded-lg text-xs hover:bg-[var(--bg-hover)]"
                  style={{ color: 'var(--text-secondary)' }}
                >
                  Cancel
                </button>
              </div>
            </div>
          )}
        </div>
      )}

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
      {teachOpen && (
        <TeachTagModal
          open={teachOpen}
          onClose={() => setTeachOpen(false)}
          candidatePosts={[...suggest.seeds, ...suggest.posts]}
        />
      )}
    </section>
  );
}
