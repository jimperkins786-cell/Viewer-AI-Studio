import React, { useEffect, useState, useRef, useSyncExternalStore } from 'react';
import { SettingsFinder } from './SettingsFinder';
import { ToolSettings } from './ToolSettings';
import { AppLink } from './AppLink';
import { sectionPath } from '../core/appLinks';
import {
  BarChart3,
  Check,
  Compass,
  Hand,
  Keyboard,
  Lock,
  Minus,
  Plus,
  Shield,
  SlidersHorizontal,
  X,
} from 'lucide-react';
import {
  EXPERIENCE_PRESETS,
  SORT_META,
  type AccentId,
  type AutoFitDirection,
  type CardRadius,
  type ExperiencePreset,
  type FeedDensity,
  type Handedness,
  type LayoutMode,
  type MediaQuality,
  type NsfwMode,
  type PanicCoverStyle,
  type PostSwipeAction,
  type SortMode,
  type StatsNsfwDisplay,
  type ThemeId,
  type TimeWindow,
} from '../core/types';
import {
  DEFAULT_SORT_SCOPES,
  resolveDefaultSort,
  type DefaultSortScope,
} from '../core/defaultSorts';
import { MEDIA_QUALITY_META } from '../core/mediaQuality';
import { apiClient } from '../core/apiClient';
import { deleteLookMatchingModel, lookStatus, onLookStatus, setLookMatching, type LookStatus } from '../core/lookMatcher';
import { isModelCached, pictureModelsSupported } from '../core/pictureHelpers';
import { deletePictureTaggingModels, onTagStatus, setPictureTagging, tagStatus, type TagStatus } from '../core/pictureTagger';
import {
  isRule34Enabled,
  isRule34HideAiMade,
  onTaggedSourceChange,
  setRule34Enabled,
  setRule34HideAiMade,
  taggedSourcesSupported,
  type TaggedSourceStatus,
} from '../core/taggedSource';
import { personalIndex } from '../core/personalIndex';
import { deleteTaughtTag, loadTaughtTags, onTaughtTagsChange } from '../core/taughtTags';
import { TeachTagModal } from './TeachTagModal';
import {
  DEFAULT_UI_SCALE,
  MAX_UI_SCALE,
  MIN_UI_SCALE,
  UI_SCALE_PRESETS,
  UI_SCALE_STEP,
  clampUiScale,
  formatUiScalePercent,
  stepUiScale,
} from '../core/uiScale';
import {
  MAX_AUTOFIT_MARGIN_PX,
  MIN_AUTOFIT_MARGIN_PX,
  clampAutoFitMargin,
} from '../core/autoFit';
import { useViewerStore } from '../store/viewerStore';

const LOOK_STATUS_TEXT: Record<LookStatus, string> = {
  off: 'Compares thumbnails on this computer and moves pictures that look alike up in More like this. Downloads about 76 MB once. Turning it off keeps the file cached unless you delete it.',
  idle: 'On for this computer. Loads when you open More like this.',
  loading: 'Getting ready. The first time downloads about 76 MB.',
  ready: 'On for this computer, and ready.',
  failed: 'Could not start. Check your connection. It tries again when you open More like this.',
};

function tagStatusText(status: TagStatus): string {
  if (status.state === 'loading') return `Getting ready, ${status.percent}%. The first time downloads about 403 MB.`;
  if (status.state === 'on') return 'On for this computer. Loads for a moment when you open More like this on a post without tags or check new-source posts.';
  if (status.state === 'failed') return 'Could not start. Check your connection. It tries again when you open More like this.';
  return 'Reads untagged adult posts (including drawn, 3D, comics, and video frames) on this computer and runs the visual safety check. Downloads about 403 MB once (WD ViT v3 + gore check). Turning it off keeps the files cached unless you delete them.';
}

/** Kept on this computer only, so these are not among the synced settings. */
function PictureModelSettings({ disabled }: { disabled: boolean }) {
  const looks = useSyncExternalStore(onLookStatus, lookStatus);
  const tags = useSyncExternalStore(onTagStatus, tagStatus);
  const r34On = useSyncExternalStore(onTaggedSourceChange, isRule34Enabled);
  const r34HideAi = useSyncExternalStore(onTaggedSourceChange, isRule34HideAiMade);
  const indexStats = useSyncExternalStore(
    personalIndex.subscribe,
    () => {
      const s = personalIndex.stats();
      return `${s.count}|${s.withEmbeddings}|${s.maxEntries}`;
    },
  );
  const taughtCount = useSyncExternalStore(onTaughtTagsChange, () => loadTaughtTags().length);
  const [r34Status, setR34Status] = useState<TaggedSourceStatus | null>(null);
  const [teachOpen, setTeachOpen] = useState(false);
  const [looksCached, setLooksCached] = useState(false);
  const [tagsCached, setTagsCached] = useState(false);

  const [idxCount, idxWithEmb, idxMax] = indexStats.split('|').map(Number);

  useEffect(() => {
    void personalIndex.hydrate();
  }, []);

  useEffect(() => {
    if (!pictureModelsSupported()) return;
    let alive = true;
    void Promise.all([isModelCached('looks'), isModelCached('tags')]).then(([l, t]) => {
      if (!alive) return;
      setLooksCached(l);
      setTagsCached(t);
    });
    return () => {
      alive = false;
    };
  }, [looks, tags.state]);

  useEffect(() => {
    if (!taggedSourcesSupported()) return;
    let alive = true;
    void apiClient.getRule34Status().then((st) => {
      if (alive) setR34Status(st);
    });
    return () => {
      alive = false;
    };
  }, [r34On]);

  if (!pictureModelsSupported()) return null;
  const rows = [
    {
      id: 'match-by-looks',
      name: 'Match by looks in “More like this”',
      text: LOOK_STATUS_TEXT[looks],
      on: looks !== 'off',
      cached: looksCached,
      sizeLabel: '~76 MB',
      set: (next: boolean) => setLookMatching(next),
      clearFiles: async () => {
        await deleteLookMatchingModel();
        setLooksCached(false);
      },
    },
    {
      id: 'tag-by-picture',
      name: 'Tag posts by their picture in “More like this”',
      text: tagStatusText(tags),
      on: tags.state !== 'off',
      cached: tagsCached,
      sizeLabel: '~403 MB',
      set: (next: boolean) => setPictureTagging(next),
      clearFiles: async () => {
        await deletePictureTaggingModels();
        setTagsCached(false);
      },
    },
  ];

  const r34MissingKey = r34Status !== null && !r34Status.configured;
  const r34Text = r34MissingKey
    ? `Key not found on this PC. Create ${r34Status.keyFilePath || 'rule34-key.json'} with {"user_id":"...","api_key":"..."} (or set RULE34_USER_ID and RULE34_API_KEY).`
    : r34On
      ? 'On for this computer. Searches drawn/3D posts (score 20+, 7+ days old) and checks each picture on this device before showing it.'
      : 'Use Rule34.xxx for drawn, animated and 3D discovery in “More like this” and “For You”. Off by default; needs an API key and runs the on-device safety check before showing posts.';

  return (
    <>
      {rows.map(({ id, name, text, on, cached, sizeLabel, set, clearFiles }) => (
        <div key={id} className="p-2.5 rounded-lg border space-y-2" style={{ borderColor: 'var(--border-subtle)' }}>
          <label className="flex items-center justify-between gap-3 cursor-pointer">
            <span style={{ color: 'var(--text-primary)' }}>
              {name}
              <span className="block text-[11px] mt-0.5" style={{ color: 'var(--text-muted)' }} data-testid={`${id}-status`}>
                {text}
              </span>
            </span>
            <input
              type="checkbox"
              data-testid={`setting-${id}`}
              checked={on}
              disabled={disabled}
              onChange={(e) => void set(e.target.checked)}
              className="accent-[var(--accent)] shrink-0"
            />
          </label>
          {cached && (
            <div className="flex items-center justify-between gap-2 pt-1.5 border-t text-[11px]" style={{ borderColor: 'var(--border-subtle)' }}>
              <span style={{ color: 'var(--text-muted)' }}>Downloaded on this PC ({sizeLabel})</span>
              <button
                type="button"
                data-testid={`delete-${id}-files-btn`}
                onClick={() => void clearFiles()}
                className="px-2 py-0.5 rounded-md border text-[11px] font-medium hover:bg-[var(--bg-hover)]"
                style={{ borderColor: 'var(--border-strong)', color: '#FDA4AF' }}
              >
                Delete cached files
              </button>
            </div>
          )}
        </div>
      ))}
      {taggedSourcesSupported() && (
        <div className="space-y-2">
          <label className="flex items-center justify-between gap-3 p-2.5 rounded-lg border cursor-pointer" style={{ borderColor: 'var(--border-subtle)' }}>
            <span style={{ color: 'var(--text-primary)' }}>
              Rule34.xxx source for drawn &amp; 3D content
              <span className="block text-[11px] mt-0.5" style={{ color: r34MissingKey ? '#F59E0B' : 'var(--text-muted)' }} data-testid="rule34-source-status">
                {r34Text}
              </span>
            </span>
            <input
              type="checkbox"
              data-testid="setting-source-rule34"
              checked={r34On}
              disabled={disabled || r34MissingKey}
              onChange={(e) => {
                const next = e.target.checked;
                setRule34Enabled(next);
                // Turning Rule34 on also ensures the on-device safety tagger is enabled
                if (next && tagStatus().state === 'off') {
                  void setPictureTagging(true);
                }
              }}
              className="accent-[var(--accent)] shrink-0"
            />
          </label>
          <label className="flex items-center justify-between gap-3 p-2.5 pl-5 rounded-lg border cursor-pointer" style={{ borderColor: 'var(--border-subtle)' }}>
            <span style={{ color: 'var(--text-primary)' }}>
              Hide AI-made posts from Rule34.xxx
              <span className="block text-[11px] mt-0.5" style={{ color: 'var(--text-muted)' }}>
                Filters out posts tagged as AI-generated (on by default).
              </span>
            </span>
            <input
              type="checkbox"
              data-testid="setting-source-rule34-hide-ai"
              checked={r34HideAi}
              disabled={disabled}
              onChange={(e) => setRule34HideAiMade(e.target.checked)}
              className="accent-[var(--accent)] shrink-0"
            />
          </label>
        </div>
      )}
      <div className="flex flex-wrap items-center justify-between gap-3 p-2.5 rounded-lg border" style={{ borderColor: 'var(--border-subtle)' }}>
        <span style={{ color: 'var(--text-primary)' }}>
          Personal discovery index (this device only)
          <span className="block text-[11px] mt-0.5" style={{ color: 'var(--text-muted)' }} data-testid="personal-index-stats">
            {idxCount} saved posts ({idxWithEmb} with picture numbers), limit {idxMax.toLocaleString()}. Instant local matches; never synced.
          </span>
        </span>
        <button
          type="button"
          data-testid="clear-personal-index-btn"
          disabled={idxCount === 0}
          onClick={() => void personalIndex.clear()}
          className="px-2.5 py-1.5 rounded-lg border text-xs font-medium hover:bg-[var(--bg-hover)] disabled:opacity-40 shrink-0"
          style={{ borderColor: 'var(--border-strong)', color: 'var(--text-secondary)' }}
        >
          Clear index
        </button>
      </div>
      <div className="flex flex-wrap items-center justify-between gap-3 p-2.5 rounded-lg border" style={{ borderColor: 'var(--border-subtle)' }}>
        <span style={{ color: 'var(--text-primary)' }}>
          Taught tags ({taughtCount})
          <span className="block text-[11px] mt-0.5" style={{ color: 'var(--text-muted)' }}>
            Teach your own tags from 10–20 example posts. Sorts results already found; cannot search a site for the new tag.
          </span>
        </span>
        <div className="flex items-center gap-1.5 shrink-0">
          <button
            type="button"
            data-testid="open-teach-tag-settings-btn"
            disabled={disabled}
            onClick={() => setTeachOpen(true)}
            className="px-2.5 py-1.5 rounded-lg border text-xs font-medium hover:bg-[var(--bg-hover)] disabled:opacity-40"
            style={{ borderColor: 'var(--border-strong)', color: 'var(--text-primary)' }}
          >
            Manage / Teach…
          </button>
          {taughtCount > 0 && (
            <button
              type="button"
              onClick={() => {
                for (const m of loadTaughtTags()) deleteTaughtTag(m.id);
              }}
              className="px-2 py-1.5 rounded-lg border text-xs hover:bg-[var(--bg-hover)]"
              style={{ borderColor: 'var(--border-strong)', color: 'var(--text-muted)' }}
            >
              Clear all
            </button>
          )}
        </div>
      </div>
      {teachOpen && <TeachTagModal open={teachOpen} onClose={() => setTeachOpen(false)} />}
    </>
  );
}

const THEMES: Array<{ id: ThemeId; name: string; swatch: string; desc: string }> = [
  { id: 'amoled', name: 'AMOLED Black', swatch: '#000000', desc: 'True black OLED default' },
  { id: 'carbon', name: 'Carbon', swatch: '#0F1115', desc: 'Continuum darkroom' },
  { id: 'graphite', name: 'Graphite', swatch: '#181B22', desc: 'Cool studio slate' },
  { id: 'midnight', name: 'Midnight', swatch: '#080A12', desc: 'Deep cinema blue' },
  { id: 'paper', name: 'Paper', swatch: '#F7F7F5', desc: 'Crisp daylight' },
  { id: 'sepia', name: 'Sepia', swatch: '#F4EFE4', desc: 'Warm broadsheet' },
];

const ACCENTS: Array<{ id: AccentId; name: string; hex: string }> = [
  { id: 'ember', name: 'Ember', hex: '#E85D3F' },
  { id: 'cobalt', name: 'Cobalt', hex: '#3B82F6' },
  { id: 'sage', name: 'Sage', hex: '#22A06B' },
  { id: 'amber', name: 'Amber', hex: '#D97706' },
];

function PresetWireframe({ preset }: { preset: ExperiencePreset }) {
  const { previewKind, swatchBg, swatchSurface, swatchAccent } = preset;
  const isLight = preset.settings.theme === 'paper' || preset.settings.theme === 'sepia';
  const line = isLight ? 'rgba(28,25,20,0.2)' : 'rgba(255,255,255,0.22)';
  const faint = isLight ? 'rgba(28,25,20,0.09)' : 'rgba(255,255,255,0.08)';

  return (
    <div
      className="w-full h-[76px] rounded-lg border overflow-hidden p-2 flex flex-col gap-1.5"
      style={{ backgroundColor: swatchBg, borderColor: line }}
    >
      {previewKind === 'stream' && (
        <div className="mx-auto w-[72%] h-full rounded border p-1.5 flex flex-col gap-1" style={{ backgroundColor: swatchSurface, borderColor: line }}>
          <div className="h-1.5 w-1/2 rounded-full" style={{ backgroundColor: line }} />
          <div className="flex-1 rounded" style={{ backgroundColor: faint }} />
          <div className="h-1.5 w-1/3 rounded-full" style={{ backgroundColor: swatchAccent }} />
        </div>
      )}

      {previewKind === 'wall' && (
        <div className="grid grid-cols-3 gap-1 h-full">
          {[0, 1, 2, 3, 4, 5].map((i) => (
            <div key={i} className="rounded-sm" style={{ backgroundColor: i === 1 ? swatchAccent : swatchSurface, opacity: i === 1 ? 0.65 : 1, border: `1px solid ${line}` }} />
          ))}
        </div>
      )}

      {previewKind === 'editorial' && (
        <div className="h-full flex flex-col gap-1">
          <div className="flex items-center justify-between border-b pb-0.5" style={{ borderColor: line }}>
            <div className="h-2 w-12 rounded-sm" style={{ backgroundColor: line }} />
            <div className="h-1.5 w-5 rounded-sm" style={{ backgroundColor: swatchAccent }} />
          </div>
          <div className="grid grid-cols-2 gap-1.5 flex-1">
            <div className="flex flex-col gap-1">
              <div className="h-2 w-full rounded-sm" style={{ backgroundColor: line }} />
              <div className="flex-1 rounded-sm" style={{ backgroundColor: faint }} />
            </div>
            <div className="flex flex-col gap-1">
              <div className="h-2 w-4/5 rounded-sm" style={{ backgroundColor: line }} />
              <div className="flex-1 rounded-sm" style={{ backgroundColor: faint }} />
            </div>
          </div>
        </div>
      )}

      {previewKind === 'cinema' && (
        <div className="relative mx-auto w-[78%] h-full rounded-md overflow-hidden" style={{ backgroundColor: swatchSurface, border: `1px solid ${line}` }}>
          <div className="absolute right-1 top-1/2 -translate-y-1/2 w-2 h-8 rounded-full" style={{ backgroundColor: swatchAccent }} />
          <div className="absolute bottom-1.5 left-1.5 right-5 space-y-1">
            <div className="h-1.5 w-10 rounded-full" style={{ backgroundColor: swatchAccent }} />
            <div className="h-1.5 w-full rounded-full" style={{ backgroundColor: line }} />
          </div>
        </div>
      )}

      {previewKind === 'classic' && (
        <div className="flex flex-col gap-1 h-full justify-center">
          {[0, 1, 2].map((i) => (
            <div key={i} className="flex items-center gap-1.5 px-1 py-0.5 rounded-sm" style={{ backgroundColor: swatchSurface, border: `1px solid ${line}` }}>
              <div className="w-2 h-2.5 rounded-sm" style={{ backgroundColor: i === 0 ? swatchAccent : line }} />
              <div className="flex-1 h-1.5 rounded-full" style={{ backgroundColor: line }} />
              <div className="w-3 h-3 rounded-sm" style={{ backgroundColor: faint }} />
            </div>
          ))}
        </div>
      )}

      {previewKind === 'split' && (
        <div className="grid grid-cols-[1fr_1.4fr] gap-1.5 h-full">
          <div className="flex flex-col gap-1">
            <div className="h-3 rounded-sm" style={{ backgroundColor: swatchAccent, opacity: 0.7 }} />
            <div className="h-3 rounded-sm" style={{ backgroundColor: swatchSurface, border: `1px solid ${line}` }} />
            <div className="h-3 rounded-sm" style={{ backgroundColor: swatchSurface, border: `1px solid ${line}` }} />
          </div>
          <div className="rounded-sm p-1 flex flex-col gap-1" style={{ backgroundColor: swatchSurface, border: `1px solid ${line}` }}>
            <div className="h-1.5 w-2/3 rounded-full" style={{ backgroundColor: line }} />
            <div className="flex-1 rounded-sm" style={{ backgroundColor: faint }} />
          </div>
        </div>
      )}
    </div>
  );
}

export function SettingsView() {
  const {
    settings,
    updateSettings,
    applyExperiencePreset,
    unmuteSubreddit,
    muteSubreddit,
    mutedUsers,
    toggleMuteUser,
    setPinCode,
    clearPinCode,
    lockWithPin,
    setSection,
  } = useViewerStore();
  const [newMutedSub, setNewMutedSub] = useState('');
  const pageRef = useRef<HTMLDivElement>(null);
  const [newMutedKw, setNewMutedKw] = useState('');
  const [pinDraft, setPinDraft] = useState('');
  const [pinError, setPinError] = useState('');

  const handleAddMutedSub = (e: React.FormEvent) => {
    e.preventDefault();
    if (!newMutedSub.trim()) return;
    muteSubreddit(newMutedSub.trim());
    setNewMutedSub('');
  };

  const handleAddMutedKw = (e: React.FormEvent) => {
    e.preventDefault();
    const kw = newMutedKw.trim().toLowerCase();
    if (!kw || settings.mutedKeywords.includes(kw)) return;
    updateSettings({ mutedKeywords: [...settings.mutedKeywords, kw] });
    setNewMutedKw('');
  };

  return (
    <div ref={pageRef} data-testid="settings-view" className="max-w-[900px] mx-auto px-4 md:px-6 py-6 space-y-6">
      <div className="flex items-center justify-between gap-3">
        <div>
          <h2 className="font-display text-xl font-bold" style={{ color: 'var(--text-primary)' }}>
            Themes & Settings
          </h2>
          <p className="text-xs mt-1" style={{ color: 'var(--text-muted)' }}>
            Most of these follow you to your other devices. Text size, layout, sound and video quality stay per device.
          </p>
        </div>
        <AppLink
          to={sectionPath('account')}
          onClick={() => setSection('account')}
          className="px-3 py-2 rounded-lg border text-xs font-medium hover:bg-[var(--bg-hover)] shrink-0"
          style={{ borderColor: 'var(--border-strong)', color: 'var(--text-primary)' }}
        >
          Account & Android APK
        </AppLink>
      </div>

      <SettingsFinder root={pageRef} />

      {/* 1. Dramatic Experience Themes (Layout + Typography + Surface) */}
      <section
        className="p-5 rounded-2xl border space-y-4"
        style={{ backgroundColor: 'var(--bg-surface)', borderColor: 'var(--border-subtle)' }}
      >
        <div className="flex items-center gap-2">
          <SlidersHorizontal className="w-4 h-4" style={{ color: 'var(--accent)' }} />
          <div>
            <h3 className="font-display text-sm font-semibold" style={{ color: 'var(--text-primary)' }}>
              Experience Themes (Complete Layout Transformations)
            </h3>
            <p className="text-[11.5px]" style={{ color: 'var(--text-muted)' }}>
              Switch between completely different Reddit reading layouts, typography, and palettes in one tap.
            </p>
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
          {EXPERIENCE_PRESETS.map((preset) => {
            const isActive =
              settings.layoutMode === preset.settings.layoutMode &&
              settings.theme === preset.settings.theme;
            return (
              <button
                key={preset.id}
                type="button"
                onClick={() => applyExperiencePreset(preset.id)}
                className="p-3 rounded-xl border text-left transition-all hover:border-[var(--accent)] flex flex-col gap-2.5"
                style={{
                  backgroundColor: isActive ? 'var(--accent-soft)' : 'var(--bg-elevated)',
                  borderColor: isActive ? 'var(--accent)' : 'var(--border-subtle)',
                }}
              >
                <PresetWireframe preset={preset} />
                <div className="space-y-0.5">
                  <div className="flex items-center justify-between gap-2">
                    <span
                      className="font-display text-xs font-bold"
                      style={{ color: isActive ? 'var(--accent)' : 'var(--text-primary)' }}
                    >
                      {preset.name}
                    </span>
                    {isActive ? (
                      <Check className="w-3.5 h-3.5 shrink-0" style={{ color: 'var(--accent)' }} />
                    ) : (
                      <span className="text-[10.5px] font-mono-tabular" style={{ color: 'var(--text-muted)' }}>
                        {preset.tagline}
                      </span>
                    )}
                  </div>
                  <p className="text-[11px] leading-relaxed" style={{ color: 'var(--text-secondary)' }}>
                    {preset.description}
                  </p>
                </div>
              </button>
            );
          })}
        </div>
      </section>

      {/* 2. Fine-Grained Customization */}
      <section
        className="p-5 rounded-2xl border space-y-5"
        style={{ backgroundColor: 'var(--bg-surface)', borderColor: 'var(--border-subtle)' }}
      >
        <h3 className="font-display text-sm font-semibold" style={{ color: 'var(--text-primary)' }}>
          Fine-Tune Palette & Structure
        </h3>

        <div>
          <div className="text-xs font-medium mb-2" style={{ color: 'var(--text-secondary)' }}>
            Surface Palette
          </div>
          <div className="grid grid-cols-2 sm:grid-cols-3 gap-2.5">
            {THEMES.map((t) => {
              const active = settings.theme === t.id;
              return (
                <button
                  key={t.id}
                  type="button"
                  onClick={() => updateSettings({ theme: t.id })}
                  className="p-2.5 rounded-xl border text-left transition-colors flex items-center gap-2.5"
                  style={{
                    backgroundColor: active ? 'var(--accent-soft)' : 'var(--bg-elevated)',
                    borderColor: active ? 'var(--accent)' : 'var(--border-subtle)',
                  }}
                >
                  <span
                    className="w-6 h-6 rounded-full border shrink-0"
                    style={{ backgroundColor: t.swatch, borderColor: 'var(--border-strong)' }}
                  />
                  <div className="min-w-0">
                    <div className="text-xs font-semibold" style={{ color: 'var(--text-primary)' }}>
                      {t.name}
                    </div>
                    <div className="text-[11px] truncate" style={{ color: 'var(--text-muted)' }}>
                      {t.desc}
                    </div>
                  </div>
                </button>
              );
            })}
          </div>
        </div>

        <div>
          <div className="text-xs font-medium mb-2" style={{ color: 'var(--text-secondary)' }}>
            Layout Mode
          </div>
          <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
            {(
              [
                ['card', 'Card Stream', 'Continuum media-first'],
                ['autofit', 'Auto-fit', 'Each post sized to your screen'],
                ['gallery', 'Visual Gallery', 'Infinite multi-column wall'],
                ['broadsheet', 'Broadsheet', 'Serif editorial magazine'],
                ['showcase', 'Showcase', 'Full-bleed + side rail'],
                ['compact', 'Compact List', 'High-density Apollo rows'],
                ['split', 'Split Reader', 'Feed + live comments pane'],
              ] as Array<[LayoutMode, string, string]>
            ).map(([id, name, desc]) => (
              <button
                key={id}
                type="button"
                onClick={() => updateSettings({ layoutMode: id })}
                className="p-2.5 rounded-xl border text-left"
                style={{
                  backgroundColor:
                    settings.layoutMode === id ? 'var(--accent-soft)' : 'var(--bg-elevated)',
                  borderColor:
                    settings.layoutMode === id ? 'var(--accent)' : 'var(--border-subtle)',
                }}
              >
                <div
                  className="text-xs font-semibold"
                  style={{ color: settings.layoutMode === id ? 'var(--accent)' : 'var(--text-primary)' }}
                >
                  {name}
                </div>
                <div className="text-[11px] mt-0.5" style={{ color: 'var(--text-muted)' }}>
                  {desc}
                </div>
              </button>
            ))}
          </div>

          {/* Auto-Fit Screen Sizing (Fit Mode + Outer Border Margin / Buffer + Stretch Fit) */}
          <div
            data-testid="settings-autofit-panel"
            className="mt-3 p-3.5 rounded-xl border space-y-3"
            style={{
              backgroundColor: 'var(--bg-elevated)',
              borderColor:
                settings.layoutMode === 'autofit' ? 'var(--accent)' : 'var(--border-subtle)',
            }}
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <div className="text-xs font-semibold" style={{ color: 'var(--text-primary)' }}>
                  Auto-Fit Screen Sizing
                </div>
                <div className="text-[11px] mt-0.5" style={{ color: 'var(--text-muted)' }}>
                  Set how vertical & horizontal posts fit your viewport on mobile and desktop, including exact edge-to-edge or a custom outer border buffer.
                </div>
              </div>
              {settings.layoutMode !== 'autofit' && (
                <button
                  type="button"
                  onClick={() => updateSettings({ layoutMode: 'autofit' })}
                  className="px-2.5 py-1 rounded-lg border text-[11px] font-semibold hover:bg-[var(--bg-hover)] shrink-0"
                  style={{ borderColor: 'var(--accent)', color: 'var(--accent)' }}
                >
                  Use Auto-fit
                </button>
              )}
            </div>

            <div>
              <div className="text-[11px] font-medium mb-1.5" style={{ color: 'var(--text-secondary)' }}>
                Fit Mode
              </div>
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-1.5">
                {(
                  [
                    ['auto', 'Auto (Whole)', 'Largest uncropped fit'],
                    ['width', 'Fill Width', 'Full width inside margin'],
                    ['height', 'Fill Height', 'Full height, crops sides'],
                    ['stretch', 'Stretch Fit', 'Fill both width & height'],
                  ] as Array<[AutoFitDirection, string, string]>
                ).map(([dir, label, hint]) => {
                  const active = settings.autoFitDirection === dir;
                  return (
                    <button
                      key={dir}
                      type="button"
                      aria-pressed={active}
                      data-testid={`settings-autofit-dir-${dir}`}
                      onClick={() => updateSettings({ autoFitDirection: dir })}
                      className="p-2 rounded-lg border text-left transition-colors"
                      style={{
                        backgroundColor: active ? 'var(--accent-soft)' : 'var(--bg-surface)',
                        borderColor: active ? 'var(--accent)' : 'var(--border-subtle)',
                      }}
                    >
                      <div
                        className="text-xs font-semibold"
                        style={{ color: active ? 'var(--accent)' : 'var(--text-primary)' }}
                      >
                        {label}
                      </div>
                      <div className="text-[10.5px] mt-0.5" style={{ color: 'var(--text-muted)' }}>
                        {hint}
                      </div>
                    </button>
                  );
                })}
              </div>
            </div>

            <div className="space-y-2">
              <div className="flex items-center justify-between gap-2">
                <label
                  htmlFor="autofit-margin-slider"
                  className="text-[11px] font-medium"
                  style={{ color: 'var(--text-secondary)' }}
                >
                  Outer Screen Border Margin / Buffer
                </label>
                <span
                  className="font-mono-tabular text-xs font-semibold"
                  style={{ color: 'var(--accent)' }}
                  data-testid="settings-autofit-margin-value"
                >
                  {clampAutoFitMargin(settings.autoFitMarginPx) === 0
                    ? '0px (Exact Edge)'
                    : `${clampAutoFitMargin(settings.autoFitMarginPx)}px`}
                </span>
              </div>
              <input
                id="autofit-margin-slider"
                data-testid="settings-autofit-margin-slider"
                type="range"
                min={MIN_AUTOFIT_MARGIN_PX}
                max={MAX_AUTOFIT_MARGIN_PX}
                step={2}
                value={clampAutoFitMargin(settings.autoFitMarginPx)}
                onChange={(e) =>
                  updateSettings({ autoFitMarginPx: clampAutoFitMargin(Number(e.target.value)) })
                }
                className="w-full accent-[var(--accent)]"
              />
              <div className="flex items-center gap-1.5 flex-wrap">
                {(
                  [
                    [0, '0px Exact'],
                    [12, '12px Tight'],
                    [24, '24px Balanced'],
                    [48, '48px Framed'],
                    [72, '72px Wide'],
                  ] as const
                ).map(([px, label]) => {
                  const active = clampAutoFitMargin(settings.autoFitMarginPx) === px;
                  return (
                    <button
                      key={px}
                      type="button"
                      onClick={() => updateSettings({ autoFitMarginPx: px })}
                      className="px-2 py-1 rounded-md border text-[11px] font-medium font-mono-tabular transition-colors"
                      style={{
                        backgroundColor: active ? 'var(--accent-soft)' : 'var(--bg-surface)',
                        borderColor: active ? 'var(--accent)' : 'var(--border-subtle)',
                        color: active ? 'var(--accent)' : 'var(--text-secondary)',
                      }}
                    >
                      {label}
                    </button>
                  );
                })}
              </div>
            </div>
          </div>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-3 gap-5">
          <div>
            <div className="text-xs font-medium mb-2" style={{ color: 'var(--text-secondary)' }}>
              Accent Color
            </div>
            <div className="flex items-center gap-1.5 flex-wrap">
              {ACCENTS.map((a) => (
                <button
                  key={a.id}
                  type="button"
                  onClick={() => updateSettings({ accent: a.id })}
                  className="px-2.5 py-1.5 rounded-lg border text-xs font-medium flex items-center gap-1.5"
                  style={{
                    borderColor: settings.accent === a.id ? a.hex : 'var(--border-subtle)',
                    backgroundColor: settings.accent === a.id ? 'var(--bg-elevated)' : 'transparent',
                    color: 'var(--text-primary)',
                  }}
                >
                  <span className="w-2.5 h-2.5 rounded-full" style={{ backgroundColor: a.hex }} />
                  <span>{a.name}</span>
                </button>
              ))}
            </div>
          </div>

          <div>
            <div className="text-xs font-medium mb-2" style={{ color: 'var(--text-secondary)' }}>
              Card Corners
            </div>
            <div className="flex items-center gap-1.5">
              {(['sharp', 'crisp', 'soft'] as CardRadius[]).map((r) => (
                <button
                  key={r}
                  type="button"
                  onClick={() => updateSettings({ cardRadius: r })}
                  className="px-3 py-1.5 rounded-lg text-xs capitalize font-medium"
                  style={{
                    backgroundColor:
                      settings.cardRadius === r ? 'var(--accent)' : 'var(--bg-elevated)',
                    color: settings.cardRadius === r ? 'var(--accent-fg)' : 'var(--text-secondary)',
                  }}
                >
                  {r}
                </button>
              ))}
            </div>
          </div>

          <div>
            <div className="text-xs font-medium mb-2" style={{ color: 'var(--text-secondary)' }}>
              Card Density
            </div>
            <div className="flex items-center gap-1.5">
              {(['seamless', 'compact', 'comfortable'] as FeedDensity[]).map((d) => (
                <button
                  key={d}
                  type="button"
                  onClick={() => updateSettings({ feedDensity: d })}
                  className="px-2.5 py-1.5 rounded-lg text-xs capitalize font-medium"
                  style={{
                    backgroundColor:
                      settings.feedDensity === d ? 'var(--accent)' : 'var(--bg-elevated)',
                    color:
                      settings.feedDensity === d ? 'var(--accent-fg)' : 'var(--text-secondary)',
                  }}
                >
                  {d}
                </button>
              ))}
            </div>
          </div>
        </div>

        {/* UI Scale (Mobile & Desktop) */}
        <div
          className="pt-4 border-t space-y-3"
          style={{ borderColor: 'var(--border-subtle)' }}
        >
          <div className="flex items-center justify-between gap-2">
            <div>
              <div className="text-xs font-semibold" style={{ color: 'var(--text-primary)' }}>
                Interface Scale (Mobile & Desktop)
              </div>
              <div className="text-[11px]" style={{ color: 'var(--text-muted)' }}>
                Slightly scale typography, buttons, and spacing up or down for comfortable reading.
              </div>
            </div>
            <button
              type="button"
              onClick={() => updateSettings({ uiScale: DEFAULT_UI_SCALE })}
              className="px-2.5 py-1 rounded-lg border text-xs font-mono-tabular font-semibold shrink-0 hover:bg-[var(--bg-hover)]"
              style={{
                borderColor: 'var(--border-strong)',
                color: 'var(--accent)',
              }}
              title="Reset scale to 100%"
            >
              {formatUiScalePercent(settings.uiScale)}
            </button>
          </div>

          <div className="flex flex-wrap items-center gap-3">
            <div className="flex items-center gap-2 flex-1 min-w-[200px]">
              <button
                type="button"
                onClick={() => updateSettings({ uiScale: stepUiScale(settings.uiScale, -1) })}
                disabled={settings.uiScale <= MIN_UI_SCALE}
                aria-label="Scale UI down"
                className="min-h-[38px] min-w-[38px] rounded-lg border flex items-center justify-center disabled:opacity-40 hover:bg-[var(--bg-hover)]"
                style={{
                  borderColor: 'var(--border-subtle)',
                  backgroundColor: 'var(--bg-elevated)',
                  color: 'var(--text-primary)',
                }}
              >
                <Minus className="w-4 h-4" />
              </button>
              <input
                type="range"
                aria-label="UI scale percentage"
                min={MIN_UI_SCALE}
                max={MAX_UI_SCALE}
                step={UI_SCALE_STEP}
                value={clampUiScale(settings.uiScale)}
                onChange={(e) => updateSettings({ uiScale: clampUiScale(Number(e.target.value)) })}
                className="flex-1 accent-[var(--accent)] cursor-pointer"
              />
              <button
                type="button"
                onClick={() => updateSettings({ uiScale: stepUiScale(settings.uiScale, 1) })}
                disabled={settings.uiScale >= MAX_UI_SCALE}
                aria-label="Scale UI up"
                className="min-h-[38px] min-w-[38px] rounded-lg border flex items-center justify-center disabled:opacity-40 hover:bg-[var(--bg-hover)]"
                style={{
                  borderColor: 'var(--border-subtle)',
                  backgroundColor: 'var(--bg-elevated)',
                  color: 'var(--text-primary)',
                }}
              >
                <Plus className="w-4 h-4" />
              </button>
            </div>

            <div className="flex items-center gap-1.5">
              {UI_SCALE_PRESETS.map((preset) => {
                const active = Math.abs(settings.uiScale - preset.value) < 0.01;
                return (
                  <button
                    key={preset.label}
                    type="button"
                    onClick={() => updateSettings({ uiScale: preset.value })}
                    className="px-3 py-1.5 rounded-lg text-xs font-medium border"
                    style={{
                      backgroundColor: active ? 'var(--accent)' : 'var(--bg-elevated)',
                      borderColor: active ? 'var(--accent)' : 'var(--border-subtle)',
                      color: active ? 'var(--accent-fg)' : 'var(--text-secondary)',
                    }}
                  >
                    {preset.label} ({Math.round(preset.value * 100)}%)
                  </button>
                );
              })}
            </div>
          </div>
        </div>
      </section>

      {/* 3. Playback & Reading Preferences */}
      <section
        className="p-5 rounded-2xl border space-y-4"
        style={{ backgroundColor: 'var(--bg-surface)', borderColor: 'var(--border-subtle)' }}
      >
        <h3 className="font-display text-sm font-semibold" style={{ color: 'var(--text-primary)' }}>
          Media & Reading Options
        </h3>

        {/* Real Bandwidth-Saving Media Quality Tier Selector */}
        <div
          className="p-3.5 rounded-xl border space-y-2.5"
          style={{ borderColor: 'var(--border-strong)', backgroundColor: 'var(--bg-elevated)' }}
        >
          <div className="flex flex-wrap items-baseline justify-between gap-2">
            <div>
              <div className="text-xs font-semibold" style={{ color: 'var(--text-primary)' }}>
                Media Quality (Real Stream &amp; CDN Resolution)
              </div>
              <div className="text-[11px]" style={{ color: 'var(--text-muted)' }}>
                Defaults to uncompressed maximum quality. Lower tiers fetch genuinely smaller CDN images, HLS levels, and SD video streams for faster loading.
              </div>
            </div>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-2" role="group" aria-label="Media quality tier">
            {(['max', 'high', 'data-saver'] as MediaQuality[]).map((tier) => {
              const active = (settings.mediaQuality || 'max') === tier;
              const meta = MEDIA_QUALITY_META[tier];
              return (
                <button
                  key={tier}
                  type="button"
                  data-testid={`settings-quality-${tier}`}
                  onClick={() => updateSettings({ mediaQuality: tier })}
                  className="p-2.5 rounded-lg border text-left transition-colors space-y-0.5"
                  style={{
                    backgroundColor: active ? 'var(--accent-soft)' : 'var(--bg-surface)',
                    borderColor: active ? 'var(--accent)' : 'var(--border-subtle)',
                  }}
                >
                  <div className="flex items-center justify-between gap-2">
                    <span
                      className="text-xs font-semibold"
                      style={{ color: active ? 'var(--accent)' : 'var(--text-primary)' }}
                    >
                      {meta.label}
                    </span>
                    <span className="text-[10px] font-mono-tabular uppercase" style={{ color: 'var(--text-muted)' }}>
                      {meta.shortLabel}
                    </span>
                  </div>
                  <p className="text-[11px] leading-snug" style={{ color: 'var(--text-secondary)' }}>
                    {meta.description}
                  </p>
                </button>
              );
            })}
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
          <label
            data-testid="settings-always-sound-label"
            className="flex items-center justify-between p-2.5 rounded-lg border cursor-pointer"
            style={{
              borderColor: settings.alwaysPlayWithSound ? 'var(--accent)' : 'var(--border-subtle)',
              backgroundColor: settings.alwaysPlayWithSound ? 'var(--accent-soft)' : 'transparent',
            }}
          >
            <span style={{ color: 'var(--text-primary)' }}>
              Auto-play every video with sound (unlocks after first tap)
            </span>
            <input
              type="checkbox"
              checked={settings.alwaysPlayWithSound}
              onChange={(e) => updateSettings({ alwaysPlayWithSound: e.target.checked })}
              className="accent-[var(--accent)]"
            />
          </label>
          <label className="flex items-center justify-between p-2.5 rounded-lg border cursor-pointer" style={{ borderColor: 'var(--border-subtle)' }}>
            <span style={{ color: 'var(--text-primary)' }}>Autoplay videos &amp; GIFs in viewport</span>
            <input
              type="checkbox"
              checked={settings.autoplayVideos}
              onChange={(e) => updateSettings({ autoplayVideos: e.target.checked })}
              className="accent-[var(--accent)]"
            />
          </label>
          <label className="flex items-center justify-between p-2.5 rounded-lg border cursor-pointer" style={{ borderColor: 'var(--border-subtle)' }}>
            <span style={{ color: 'var(--text-primary)' }}>Start videos muted (when auto-sound is off)</span>
            <input
              type="checkbox"
              checked={!settings.alwaysPlayWithSound && settings.defaultMuted}
              disabled={settings.alwaysPlayWithSound}
              onChange={(e) => updateSettings({ defaultMuted: e.target.checked })}
              className="accent-[var(--accent)] disabled:opacity-40"
            />
          </label>
          <label className="flex items-center justify-between p-2.5 rounded-lg border cursor-pointer" style={{ borderColor: 'var(--border-subtle)' }}>
            <span style={{ color: 'var(--text-primary)' }}>Auto-detect vertical comics</span>
            <input
              type="checkbox"
              checked={settings.autoDetectComics}
              onChange={(e) => updateSettings({ autoDetectComics: e.target.checked })}
              className="accent-[var(--accent)]"
            />
          </label>
          <label className="flex items-center justify-between p-2.5 rounded-lg border cursor-pointer" style={{ borderColor: 'var(--border-subtle)' }}>
            <span style={{ color: 'var(--text-primary)' }}>Show equalizer score math (3.4× MED)</span>
            <input
              type="checkbox"
              checked={settings.showEqualizerMath}
              onChange={(e) => updateSettings({ showEqualizerMath: e.target.checked })}
              className="accent-[var(--accent)]"
            />
          </label>
          <label className="flex items-center justify-between p-2.5 rounded-lg border cursor-pointer" style={{ borderColor: 'var(--border-subtle)' }}>
            <span style={{ color: 'var(--text-primary)' }}>Subtle haptic feedback on mobile</span>
            <input
              type="checkbox"
              checked={settings.hapticFeedback}
              onChange={(e) => updateSettings({ hapticFeedback: e.target.checked })}
              className="accent-[var(--accent)]"
            />
          </label>
          <label className="flex items-center justify-between p-2.5 rounded-lg border cursor-pointer" style={{ borderColor: 'var(--border-subtle)' }}>
            <span style={{ color: 'var(--text-primary)' }}>Hide text-only posts in feed</span>
            <input
              type="checkbox"
              checked={settings.hideTextOnlyPosts}
              onChange={(e) => updateSettings({ hideTextOnlyPosts: e.target.checked })}
              className="accent-[var(--accent)]"
            />
          </label>
        </div>

        {/* Gallery & GIF Collection Default View Modes */}
        <div
          className="pt-3 border-t grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs"
          style={{ borderColor: 'var(--border-subtle)' }}
        >
          <div className="space-y-1.5">
            <p className="font-medium" style={{ color: 'var(--text-secondary)' }}>
              GIF Collections & Slideshows Default View
            </p>
            <div className="grid grid-cols-3 gap-1">
              {(
                [
                  ['carousel', 'Carousel'],
                  ['grid', 'Grid'],
                  ['comic', 'Strip'],
                ] as const
              ).map(([modeId, label]) => (
                <button
                  key={modeId}
                  type="button"
                  onClick={() => updateSettings({ defaultGifGalleryMode: modeId })}
                  className="py-1.5 px-2 rounded-lg font-medium transition-colors"
                  style={{
                    backgroundColor:
                      settings.defaultGifGalleryMode === modeId
                        ? 'var(--accent)'
                        : 'var(--bg-elevated)',
                    color:
                      settings.defaultGifGalleryMode === modeId
                        ? 'var(--accent-fg)'
                        : 'var(--text-secondary)',
                  }}
                >
                  {label}
                </button>
              ))}
            </div>
          </div>

          <div className="space-y-1.5">
            <p className="font-medium" style={{ color: 'var(--text-secondary)' }}>
              Photo Galleries Default View
            </p>
            <div className="grid grid-cols-3 gap-1">
              {(
                [
                  ['carousel', 'Carousel'],
                  ['grid', 'Grid'],
                  ['comic', 'Strip'],
                ] as const
              ).map(([modeId, label]) => (
                <button
                  key={modeId}
                  type="button"
                  onClick={() => updateSettings({ defaultGalleryMode: modeId })}
                  className="py-1.5 px-2 rounded-lg font-medium transition-colors"
                  style={{
                    backgroundColor:
                      settings.defaultGalleryMode === modeId
                        ? 'var(--accent)'
                        : 'var(--bg-elevated)',
                    color:
                      settings.defaultGalleryMode === modeId
                        ? 'var(--accent-fg)'
                        : 'var(--text-secondary)',
                  }}
                >
                  {label}
                </button>
              ))}
            </div>
          </div>
        </div>

        {/* Default Video Playback Speed */}
        <div
          className="pt-3 border-t space-y-2 text-xs"
          style={{ borderColor: 'var(--border-subtle)' }}
          data-testid="settings-playback-speed"
        >
          <div className="flex items-center justify-between gap-2">
            <p className="font-medium" style={{ color: 'var(--text-secondary)' }}>
              Default Video Playback Speed
            </p>
            <span className="font-mono-tabular text-[11px]" style={{ color: 'var(--text-muted)' }}>
              {settings.defaultPlaybackRate}× across feeds, reels &amp; video wall
            </span>
          </div>
          <div className="grid grid-cols-7 gap-1">
            {([0.25, 0.5, 0.75, 1, 1.25, 1.5, 2] as const).map((rate) => {
              const active = settings.defaultPlaybackRate === rate;
              return (
                <button
                  key={rate}
                  type="button"
                  data-testid={`playback-speed-${rate}`}
                  aria-pressed={active}
                  onClick={() => updateSettings({ defaultPlaybackRate: rate })}
                  className="py-1.5 px-1 rounded-lg font-mono-tabular font-medium transition-colors"
                  style={{
                    backgroundColor: active ? 'var(--accent)' : 'var(--bg-elevated)',
                    color: active ? 'var(--accent-fg)' : 'var(--text-secondary)',
                  }}
                >
                  {rate}×
                </button>
              );
            })}
          </div>
        </div>
      </section>

      {/* Default Sort by View */}
      <section
        data-testid="settings-default-sorts"
        className="p-5 rounded-2xl border space-y-4"
        style={{ backgroundColor: 'var(--bg-surface)', borderColor: 'var(--border-subtle)' }}
      >
        <div className="space-y-0.5">
          <h3 className="font-display text-sm font-semibold" style={{ color: 'var(--text-primary)' }}>
            Default Sort by View
          </h3>
          <p className="text-xs" style={{ color: 'var(--text-muted)' }}>
            Choose the default sort and time period whenever you open a subreddit, user profile, homepage, multireddit, or global feed.
          </p>
        </div>

        <div className="space-y-2.5 text-xs">
          {DEFAULT_SORT_SCOPES.map(({ scope, label, description }) => {
            const resolved = resolveDefaultSort(scope, settings);
            const needsWindow = SORT_META[resolved.sort]?.needsTimeWindow;
            const updateScope = (nextSort: SortMode, nextWindow: TimeWindow) => {
              const prevMap = settings.defaultSorts || {};
              updateSettings({
                defaultSorts: {
                  ...prevMap,
                  [scope]: { sort: nextSort, timeWindow: nextWindow },
                } as Record<DefaultSortScope, { sort: SortMode; timeWindow: TimeWindow }>,
              });
            };
            return (
              <div
                key={scope}
                data-testid={`default-sort-row-${scope}`}
                className="flex flex-wrap items-center justify-between gap-2.5 p-2.5 rounded-xl border"
                style={{ borderColor: 'var(--border-subtle)' }}
              >
                <div className="min-w-0">
                  <div className="font-medium" style={{ color: 'var(--text-primary)' }}>
                    {label}
                  </div>
                  <div className="text-[11px]" style={{ color: 'var(--text-muted)' }}>
                    {description}
                  </div>
                </div>
                <div className="flex items-center gap-1.5 shrink-0">
                  <select
                    aria-label={`${label} default sort`}
                    data-testid={`default-sort-select-${scope}`}
                    value={resolved.sort}
                    onChange={(e) => updateScope(e.target.value as SortMode, resolved.timeWindow)}
                    className="px-2.5 py-1.5 rounded-lg border text-xs font-medium"
                    style={{
                      backgroundColor: 'var(--bg-elevated)',
                      borderColor: 'var(--border-subtle)',
                      color: 'var(--text-primary)',
                    }}
                  >
                    {(Object.keys(SORT_META) as SortMode[]).map((mode) => (
                      <option key={mode} value={mode}>
                        {SORT_META[mode].label}
                      </option>
                    ))}
                  </select>
                  {needsWindow && (
                    <select
                      aria-label={`${label} default time window`}
                      data-testid={`default-time-select-${scope}`}
                      value={resolved.timeWindow}
                      onChange={(e) => updateScope(resolved.sort, e.target.value as TimeWindow)}
                      className="px-2.5 py-1.5 rounded-lg border text-xs font-medium"
                      style={{
                        backgroundColor: 'var(--bg-elevated)',
                        borderColor: 'var(--border-subtle)',
                        color: 'var(--text-primary)',
                      }}
                    >
                      <option value="hour">Past Hour</option>
                      <option value="day">Today</option>
                      <option value="week">Past Week</option>
                      <option value="month">Past Month</option>
                      <option value="year">Past Year</option>
                      <option value="all">All Time</option>
                    </select>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      </section>

      {/* 4. Content & Mute Filters */}
      <section
        className="p-5 rounded-2xl border space-y-4"
        style={{ backgroundColor: 'var(--bg-surface)', borderColor: 'var(--border-subtle)' }}
      >
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 className="font-display text-sm font-semibold" style={{ color: 'var(--text-primary)' }}>
            Content & Mute Filters
          </h3>
          <div className="flex items-center gap-1.5 text-xs">
            <span style={{ color: 'var(--text-muted)' }}>NSFW:</span>
            {(['blur', 'show', 'hide'] as NsfwMode[]).map((m) => (
              <button
                key={m}
                type="button"
                onClick={() => updateSettings({ nsfwMode: m })}
                className="px-2.5 py-1 rounded capitalize font-medium"
                style={{
                  backgroundColor: settings.nsfwMode === m ? 'var(--accent)' : 'var(--bg-elevated)',
                  color: settings.nsfwMode === m ? 'var(--accent-fg)' : 'var(--text-secondary)',
                }}
              >
                {m}
              </button>
            ))}
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <div className="space-y-2">
            <form onSubmit={handleAddMutedSub} className="flex gap-1.5">
              <input
                type="text"
                value={newMutedSub}
                onChange={(e) => setNewMutedSub(e.target.value)}
                placeholder="Mute subreddit (e.g. politics)"
                aria-label="Mute subreddit"
                className="flex-1 px-2.5 py-1.5 text-xs rounded-lg border bg-transparent"
                style={{ borderColor: 'var(--border-subtle)', color: 'var(--text-primary)' }}
              />
              <button
                type="submit"
                aria-label="Add muted subreddit"
                className="px-2.5 py-1.5 rounded-lg border hover:bg-[var(--bg-hover)]"
                style={{ borderColor: 'var(--border-subtle)', color: 'var(--text-primary)' }}
              >
                <Plus className="w-3.5 h-3.5" />
              </button>
            </form>
            <div className="flex flex-wrap gap-1.5">
              {settings.mutedSubreddits.map((sub) => (
                <button
                  key={sub}
                  type="button"
                  onClick={() => unmuteSubreddit(sub)}
                  className="px-2 py-1 rounded-md text-xs flex items-center gap-1 border hover:bg-[var(--bg-hover)]"
                  style={{ borderColor: 'var(--border-subtle)', color: 'var(--text-secondary)' }}
                >
                  <span>r/{sub}</span>
                  <X className="w-3 h-3" />
                </button>
              ))}
            </div>
          </div>

          <div className="space-y-2">
            <form onSubmit={handleAddMutedKw} className="flex gap-1.5">
              <input
                type="text"
                value={newMutedKw}
                onChange={(e) => setNewMutedKw(e.target.value)}
                placeholder="Mute title keyword"
                aria-label="Mute keyword"
                className="flex-1 px-2.5 py-1.5 text-xs rounded-lg border bg-transparent"
                style={{ borderColor: 'var(--border-subtle)', color: 'var(--text-primary)' }}
              />
              <button
                type="submit"
                aria-label="Add muted keyword"
                className="px-2.5 py-1.5 rounded-lg border hover:bg-[var(--bg-hover)]"
                style={{ borderColor: 'var(--border-subtle)', color: 'var(--text-primary)' }}
              >
                <Plus className="w-3.5 h-3.5" />
              </button>
            </form>
            <div className="flex flex-wrap gap-1.5">
              {settings.mutedKeywords.map((kw) => (
                <button
                  key={kw}
                  type="button"
                  onClick={() =>
                    updateSettings({
                      mutedKeywords: settings.mutedKeywords.filter((k) => k !== kw),
                    })
                  }
                  className="px-2 py-1 rounded-md text-xs flex items-center gap-1 border hover:bg-[var(--bg-hover)]"
                  style={{ borderColor: 'var(--border-subtle)', color: 'var(--text-secondary)' }}
                >
                  <span>{kw}</span>
                  <X className="w-3 h-3" />
                </button>
              ))}
            </div>
          </div>
        </div>

        {/* Muted Users */}
        {mutedUsers.length > 0 && (
          <div className="pt-3 border-t space-y-2" style={{ borderColor: 'var(--border-subtle)' }}>
            <div className="text-xs font-medium" style={{ color: 'var(--text-secondary)' }}>
              Muted Users ({mutedUsers.length})
            </div>
            <div className="flex flex-wrap gap-1.5">
              {mutedUsers.map((u) => (
                <button
                  key={u}
                  type="button"
                  onClick={() => toggleMuteUser(u)}
                  className="px-2 py-1 rounded-md text-xs flex items-center gap-1 border hover:bg-[var(--bg-hover)]"
                  style={{ borderColor: 'var(--border-subtle)', color: 'var(--text-secondary)' }}
                >
                  <span>u/{u}</span>
                  <X className="w-3 h-3" />
                </button>
              ))}
            </div>
          </div>
        )}
      </section>

      {/* 5. Privacy & Discreet Browsing Controls (All Toggleable) */}
      <section
        data-testid="settings-privacy-section"
        className="p-5 rounded-2xl border space-y-4"
        style={{ backgroundColor: 'var(--bg-surface)', borderColor: 'var(--border-subtle)' }}
      >
        <div className="flex items-center gap-2">
          <Shield className="w-4 h-4" style={{ color: 'var(--accent)' }} />
          <div>
            <h3 className="font-display text-sm font-semibold" style={{ color: 'var(--text-primary)' }}>
              Privacy & Discreet Controls
            </h3>
            <p className="text-[11px]" style={{ color: 'var(--text-muted)' }}>
              Every discreet control can be individually enabled or hidden from the interface.
            </p>
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
          <label className="flex items-center justify-between p-2.5 rounded-lg border cursor-pointer" style={{ borderColor: 'var(--border-subtle)' }}>
            <span style={{ color: 'var(--text-primary)' }}>Panic / Boss Cover button & B hotkey</span>
            <input
              type="checkbox"
              checked={settings.enablePanicButton}
              onChange={(e) => updateSettings({ enablePanicButton: e.target.checked })}
              className="accent-[var(--accent)]"
            />
          </label>
          <label className="flex items-center justify-between p-2.5 rounded-lg border cursor-pointer" style={{ borderColor: 'var(--border-subtle)' }}>
            <span style={{ color: 'var(--text-primary)' }}>Quick NSFW switcher in top bar</span>
            <input
              type="checkbox"
              checked={settings.enableQuickNsfwToggle}
              onChange={(e) => updateSettings({ enableQuickNsfwToggle: e.target.checked })}
              className="accent-[var(--accent)]"
            />
          </label>
          <label className="flex items-center justify-between p-2.5 rounded-lg border cursor-pointer" style={{ borderColor: 'var(--border-subtle)' }}>
            <span style={{ color: 'var(--text-primary)' }}>Incognito mode toggle (pauses history & stats)</span>
            <input
              type="checkbox"
              checked={settings.enableIncognitoButton}
              onChange={(e) => updateSettings({ enableIncognitoButton: e.target.checked })}
              className="accent-[var(--accent)]"
            />
          </label>
          <label className="flex items-center justify-between p-2.5 rounded-lg border cursor-pointer" style={{ borderColor: 'var(--border-subtle)' }}>
            <span style={{ color: 'var(--text-primary)' }}>Auto-blur screen when switching tabs/apps</span>
            <input
              type="checkbox"
              checked={settings.autoBlurOnTabSwitch}
              onChange={(e) => updateSettings({ autoBlurOnTabSwitch: e.target.checked })}
              className="accent-[var(--accent)]"
            />
          </label>
          <div
            className="flex items-center justify-between gap-2 p-2.5 rounded-lg border"
            style={{ borderColor: 'var(--border-subtle)' }}
          >
            <span style={{ color: 'var(--text-primary)' }}>NSFW in Stats &amp; Wrapped</span>
            <div className="flex items-center gap-1">
              {(['show', 'blur', 'hide'] as StatsNsfwDisplay[]).map((mode) => {
                const active = (settings.statsNsfwDisplay || (settings.blurNsfwInWrapped ? 'blur' : 'show')) === mode;
                return (
                  <button
                    key={mode}
                    type="button"
                    onClick={() => updateSettings({ statsNsfwDisplay: mode })}
                    className="px-2 py-0.5 rounded capitalize text-[11px] font-medium"
                    style={{
                      backgroundColor: active ? 'var(--accent)' : 'var(--bg-elevated)',
                      color: active ? 'var(--accent-fg)' : 'var(--text-secondary)',
                    }}
                  >
                    {mode}
                  </button>
                );
              })}
            </div>
          </div>
          <label className="flex items-center justify-between p-2.5 rounded-lg border cursor-pointer" style={{ borderColor: 'var(--border-subtle)' }}>
            <span style={{ color: 'var(--text-primary)' }}>Auto-lock with PIN on app return</span>
            <input
              type="checkbox"
              checked={settings.autoLockOnReturn}
              disabled={!settings.enablePinLock || !settings.pinHash}
              onChange={(e) => updateSettings({ autoLockOnReturn: e.target.checked })}
              className="accent-[var(--accent)] disabled:opacity-40"
            />
          </label>
        </div>

        {/* Panic Cover Style & Local PIN Lock */}
        <div className="pt-3 border-t grid grid-cols-1 sm:grid-cols-2 gap-4 text-xs" style={{ borderColor: 'var(--border-subtle)' }}>
          <div className="space-y-2">
            <div className="font-medium" style={{ color: 'var(--text-secondary)' }}>
              Panic Cover Decoy Style
            </div>
            <div className="grid grid-cols-3 gap-1.5">
              {(
                [
                  ['notes', 'Work Notes'],
                  ['obsidian', 'Blank Black'],
                  ['timer', 'Focus Timer'],
                ] as Array<[PanicCoverStyle, string]>
              ).map(([styleId, label]) => (
                <button
                  key={styleId}
                  type="button"
                  onClick={() => updateSettings({ panicCoverStyle: styleId })}
                  className="py-1.5 px-2 rounded-lg font-medium border"
                  style={{
                    borderColor: settings.panicCoverStyle === styleId ? 'var(--accent)' : 'var(--border-subtle)',
                    backgroundColor: settings.panicCoverStyle === styleId ? 'var(--accent-soft)' : 'var(--bg-elevated)',
                    color: settings.panicCoverStyle === styleId ? 'var(--accent)' : 'var(--text-secondary)',
                  }}
                >
                  {label}
                </button>
              ))}
            </div>
          </div>

          <div className="space-y-2">
            <div className="flex items-center justify-between">
              <span className="font-medium flex items-center gap-1.5" style={{ color: 'var(--text-secondary)' }}>
                <Lock className="w-3.5 h-3.5" />
                <span>Local App PIN Lock</span>
              </span>
              {settings.enablePinLock && settings.pinHash && (
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={lockWithPin}
                    className="font-semibold hover:underline"
                    style={{ color: 'var(--accent)' }}
                  >
                    Lock now
                  </button>
                  <button
                    type="button"
                    onClick={clearPinCode}
                    className="text-red-400 hover:underline"
                  >
                    Remove PIN
                  </button>
                </div>
              )}
            </div>
            <form
              onSubmit={async (e) => {
                e.preventDefault();
                const clean = pinDraft.replace(/\D/g, '');
                if (clean.length < 4 || clean.length > 6) {
                  setPinError('Enter 4 to 6 digits.');
                  return;
                }
                setPinError('');
                await setPinCode(clean);
                setPinDraft('');
              }}
              className="flex items-center gap-1.5"
            >
              <input
                type="password"
                inputMode="numeric"
                maxLength={6}
                value={pinDraft}
                onChange={(e) => setPinDraft(e.target.value.replace(/\D/g, ''))}
                placeholder={settings.pinHash ? 'Change 4–6 digit PIN...' : 'Set 4–6 digit PIN...'}
                className="flex-1 px-2.5 py-1.5 rounded-lg border bg-transparent font-mono-tabular"
                style={{ borderColor: 'var(--border-subtle)', color: 'var(--text-primary)' }}
              />
              <button
                type="submit"
                className="px-3 py-1.5 rounded-lg font-semibold"
                style={{ backgroundColor: 'var(--accent)', color: 'var(--accent-fg)' }}
              >
                {settings.pinHash ? 'Update' : 'Set PIN'}
              </button>
            </form>
            {pinError && <p className="text-[11px] text-red-400">{pinError}</p>}
          </div>
        </div>
      </section>

      {/* 6. Playback, Vertical Reel & One-Handed Ergonomics */}
      <section
        data-testid="settings-ergonomics-section"
        className="p-5 rounded-2xl border space-y-4"
        style={{ backgroundColor: 'var(--bg-surface)', borderColor: 'var(--border-subtle)' }}
      >
        <div className="flex items-center gap-2">
          <Hand className="w-4 h-4" style={{ color: 'var(--accent)' }} />
          <h3 className="font-display text-sm font-semibold" style={{ color: 'var(--text-primary)' }}>
            Playback, Vertical Reel & One-Handed Ergonomics
          </h3>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
          <label className="flex items-center justify-between p-2.5 rounded-lg border cursor-pointer" style={{ borderColor: 'var(--border-subtle)' }}>
            <span style={{ color: 'var(--text-primary)' }}>Vertical swipe-up Reel mode & mobile rail</span>
            <input
              type="checkbox"
              checked={settings.enableVerticalReelMode}
              onChange={(e) => updateSettings({ enableVerticalReelMode: e.target.checked })}
              className="accent-[var(--accent)]"
            />
          </label>
          <label className="flex items-center justify-between gap-2 p-2.5 rounded-lg border" style={{ borderColor: 'var(--border-subtle)' }}>
            <span style={{ color: 'var(--text-primary)' }}>Fullscreen Reel control bars</span>
            <select
              data-testid="setting-reel-bar-mode"
              value={settings.reelBarMode || 'frame'}
              onChange={(e) =>
                updateSettings({ reelBarMode: e.target.value as typeof settings.reelBarMode })
              }
              className="px-2 py-1 rounded-lg border text-xs"
              style={{
                backgroundColor: 'var(--bg-elevated)',
                borderColor: 'var(--border-subtle)',
                color: 'var(--text-primary)',
              }}
            >
              <option value="frame">Cinema Frame (never overlaps)</option>
              <option value="top-free">Top-Free (bottom dock only)</option>
              <option value="overlay">Floating Overlay (auto-hide)</option>
            </select>
          </label>
          <label className="flex items-center justify-between p-2.5 rounded-lg border cursor-pointer" style={{ borderColor: 'var(--border-subtle)' }}>
            <span style={{ color: 'var(--text-primary)' }}>Moving the mouse shows Reels controls (off: click to show)</span>
            <input
              type="checkbox"
              data-testid="setting-reel-mouse-reveal"
              checked={settings.reelMouseReveal !== 'click'}
              onChange={(e) => updateSettings({ reelMouseReveal: e.target.checked ? 'move' : 'click' })}
              className="accent-[var(--accent)]"
            />
          </label>
          <label className="flex items-center justify-between gap-2 p-2.5 rounded-lg border" style={{ borderColor: 'var(--border-subtle)' }}>
            <span style={{ color: 'var(--text-primary)' }}>Mouse side buttons in Reels</span>
            <select
              data-testid="setting-reel-side-buttons"
              value={settings.reelSideButtons}
              onChange={(e) =>
                updateSettings({ reelSideButtons: e.target.value as typeof settings.reelSideButtons })
              }
              className="px-2 py-1 rounded-lg border text-xs"
              style={{
                backgroundColor: 'var(--bg-elevated)',
                borderColor: 'var(--border-subtle)',
                color: 'var(--text-primary)',
              }}
            >
              <option value="forward-next">Forward = next post</option>
              <option value="back-next">Back = next post</option>
              <option value="off">Off (browser back/forward)</option>
            </select>
          </label>
          <label className="flex items-center justify-between gap-3 p-2.5 rounded-lg border cursor-pointer" style={{ borderColor: 'var(--border-subtle)' }}>
            <span style={{ color: 'var(--text-primary)' }}>
              One-handed wheel zoom in Fullscreen
              <span className="block text-[11px] mt-0.5" style={{ color: 'var(--text-muted)' }}>
                Side wheel zooms in Fit Width, main wheel zooms in Fit Height/Fit. Middle-hold + wheel always zooms.
              </span>
            </span>
            <input
              type="checkbox"
              data-testid="setting-reel-wheel-zoom"
              checked={settings.reelWheelZoom}
              onChange={(e) => updateSettings({ reelWheelZoom: e.target.checked })}
              className="accent-[var(--accent)] shrink-0"
            />
          </label>
          <label className="flex items-center justify-between p-2.5 rounded-lg border cursor-pointer" style={{ borderColor: 'var(--border-subtle)' }}>
            <span style={{ color: 'var(--text-primary)' }}>Video A–B segment loop button</span>
            <input
              type="checkbox"
              checked={settings.enableVideoAbLoop}
              onChange={(e) => updateSettings({ enableVideoAbLoop: e.target.checked })}
              className="accent-[var(--accent)]"
            />
          </label>
          <label className="flex items-center justify-between gap-3 p-2.5 rounded-lg border cursor-pointer" style={{ borderColor: 'var(--border-subtle)' }}>
            <span style={{ color: 'var(--text-primary)' }}>
              Even volume
              <span className="block text-[11px] mt-0.5" style={{ color: 'var(--text-muted)' }}>
                Turns loud clips down and quiet ones up, so the next one never blasts
              </span>
            </span>
            <input
              type="checkbox"
              checked={settings.evenVolume}
              onChange={(e) => updateSettings({ evenVolume: e.target.checked })}
              aria-label="Even volume"
              className="accent-[var(--accent)]"
            />
          </label>
          <label className="flex items-center justify-between p-2.5 rounded-lg border cursor-pointer" style={{ borderColor: 'var(--border-subtle)' }}>
            <span style={{ color: 'var(--text-primary)' }}>Sticky mute/unmute across videos</span>
            <input
              type="checkbox"
              checked={settings.stickyAudioPreference}
              onChange={(e) => updateSettings({ stickyAudioPreference: e.target.checked })}
              className="accent-[var(--accent)]"
            />
          </label>
          <label className="flex items-center justify-between p-2.5 rounded-lg border cursor-pointer" style={{ borderColor: 'var(--border-subtle)' }}>
            <span style={{ color: 'var(--text-primary)' }}>Video zoom (1×–3×) in Fullscreen Reel</span>
            <input
              type="checkbox"
              checked={settings.enableVideoZoom}
              onChange={(e) => updateSettings({ enableVideoZoom: e.target.checked })}
              className="accent-[var(--accent)]"
            />
          </label>
          <label className="flex items-center justify-between p-2.5 rounded-lg border cursor-pointer" style={{ borderColor: 'var(--border-subtle)' }}>
            <span style={{ color: 'var(--text-primary)' }}>Keep screen awake in Fullscreen Reel</span>
            <input
              type="checkbox"
              checked={settings.enableWakeLock}
              onChange={(e) => updateSettings({ enableWakeLock: e.target.checked })}
              className="accent-[var(--accent)]"
            />
          </label>
          <label className="flex items-center justify-between p-2.5 rounded-lg border cursor-pointer" style={{ borderColor: 'var(--border-subtle)' }}>
            <span style={{ color: 'var(--text-primary)' }}>Double-tap video left/right to seek ±5s</span>
            <input
              type="checkbox"
              checked={settings.enableDoubleTapSeek}
              onChange={(e) => updateSettings({ enableDoubleTapSeek: e.target.checked })}
              className="accent-[var(--accent)]"
            />
          </label>
          <label className="flex items-center justify-between p-2.5 rounded-lg border cursor-pointer" style={{ borderColor: 'var(--border-subtle)' }}>
            <span style={{ color: 'var(--text-primary)' }}>Floating "Hide All Read" button (in-place Undo)</span>
            <input
              type="checkbox"
              checked={settings.enableHideAllReadFab}
              onChange={(e) => updateSettings({ enableHideAllReadFab: e.target.checked })}
              className="accent-[var(--accent)]"
            />
          </label>
          <label className="flex items-center justify-between p-2.5 rounded-lg border cursor-pointer" style={{ borderColor: 'var(--border-subtle)' }}>
            <span style={{ color: 'var(--text-primary)' }}>Apollo-style Comment Jump dock</span>
            <input
              type="checkbox"
              checked={settings.enableCommentJumpFab}
              onChange={(e) => updateSettings({ enableCommentJumpFab: e.target.checked })}
              className="accent-[var(--accent)]"
            />
          </label>
          <label className="flex items-center justify-between p-2.5 rounded-lg border cursor-pointer" style={{ borderColor: 'var(--border-subtle)' }}>
            <span style={{ color: 'var(--text-primary)' }}>1-tap "Find Source / Sauce" comment filter</span>
            <input
              type="checkbox"
              checked={settings.enableSourceFinder}
              onChange={(e) => updateSettings({ enableSourceFinder: e.target.checked })}
              className="accent-[var(--accent)]"
            />
          </label>
          <label className="flex items-center justify-between p-2.5 rounded-lg border cursor-pointer" style={{ borderColor: 'var(--border-subtle)' }}>
            <span style={{ color: 'var(--text-primary)' }}>Post card horizontal swipe gestures</span>
            <input
              type="checkbox"
              checked={settings.enableSwipePostActions}
              onChange={(e) => updateSettings({ enableSwipePostActions: e.target.checked })}
              className="accent-[var(--accent)]"
            />
          </label>
        </div>

        <div className="pt-3 border-t grid grid-cols-1 sm:grid-cols-3 gap-3 text-xs" style={{ borderColor: 'var(--border-subtle)' }}>
          <div className="space-y-1.5">
            <div className="font-medium" style={{ color: 'var(--text-secondary)' }}>
              Thumb-Zone Handedness
            </div>
            <div className="grid grid-cols-2 gap-1">
              {(['right', 'left'] as Handedness[]).map((h) => (
                <button
                  key={h}
                  type="button"
                  onClick={() => updateSettings({ handedness: h })}
                  className="py-1.5 px-2 rounded-lg capitalize font-medium border"
                  style={{
                    borderColor: settings.handedness === h ? 'var(--accent)' : 'var(--border-subtle)',
                    backgroundColor: settings.handedness === h ? 'var(--accent-soft)' : 'var(--bg-elevated)',
                    color: settings.handedness === h ? 'var(--accent)' : 'var(--text-secondary)',
                  }}
                >
                  {h} hand
                </button>
              ))}
            </div>
          </div>

          <div className="space-y-1.5">
            <div className="font-medium" style={{ color: 'var(--text-secondary)' }}>
              Reel Auto-Advance After Loops
            </div>
            <div className="grid grid-cols-4 gap-1">
              {([0, 1, 2, 3] as const).map((n) => (
                <button
                  key={n}
                  type="button"
                  onClick={() => updateSettings({ reelAutoAdvanceLoops: n })}
                  className="py-1.5 rounded-lg font-mono-tabular font-medium border"
                  style={{
                    borderColor: settings.reelAutoAdvanceLoops === n ? 'var(--accent)' : 'var(--border-subtle)',
                    backgroundColor: settings.reelAutoAdvanceLoops === n ? 'var(--accent-soft)' : 'var(--bg-elevated)',
                    color: settings.reelAutoAdvanceLoops === n ? 'var(--accent)' : 'var(--text-secondary)',
                  }}
                >
                  {n === 0 ? 'Off' : `${n}×`}
                </button>
              ))}
            </div>
          </div>

          <div className="space-y-1.5">
            <div className="font-medium" style={{ color: 'var(--text-secondary)' }}>
              Card Swipe Left / Right
            </div>
            <div className="grid grid-cols-2 gap-1.5">
              <select
                value={settings.swipeLeftAction}
                onChange={(e) => updateSettings({ swipeLeftAction: e.target.value as PostSwipeAction })}
                aria-label="Swipe left action"
                className="px-2 py-1.5 rounded-lg border text-xs"
                style={{
                  backgroundColor: 'var(--bg-elevated)',
                  borderColor: 'var(--border-subtle)',
                  color: 'var(--text-primary)',
                }}
              >
                <option value="none">← Off</option>
                <option value="save">← Save</option>
                <option value="upvote">← Upvote</option>
                <option value="hide">← Hide</option>
                <option value="mark-read">← Mark Read</option>
              </select>
              <select
                value={settings.swipeRightAction}
                onChange={(e) => updateSettings({ swipeRightAction: e.target.value as PostSwipeAction })}
                aria-label="Swipe right action"
                className="px-2 py-1.5 rounded-lg border text-xs"
                style={{
                  backgroundColor: 'var(--bg-elevated)',
                  borderColor: 'var(--border-subtle)',
                  color: 'var(--text-primary)',
                }}
              >
                <option value="none">→ Off</option>
                <option value="save">→ Save</option>
                <option value="upvote">→ Upvote</option>
                <option value="hide">→ Hide</option>
                <option value="mark-read">→ Mark Read</option>
              </select>
            </div>
          </div>
        </div>
      </section>

      {/* 7. Discovery, Quick Scroll, Hygiene & Organization */}
      <section
        data-testid="settings-qol-section"
        className="p-5 rounded-2xl border space-y-4"
        style={{ backgroundColor: 'var(--bg-surface)', borderColor: 'var(--border-subtle)' }}
      >
        <div className="flex items-center gap-2">
          <Compass className="w-4 h-4" style={{ color: 'var(--accent)' }} />
          <h3 className="font-display text-sm font-semibold" style={{ color: 'var(--text-primary)' }}>
            Discovery, Hygiene, Organization & Stats
          </h3>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
          <label className="flex items-center justify-between p-2.5 rounded-lg border cursor-pointer" style={{ borderColor: 'var(--border-subtle)' }}>
            <span style={{ color: 'var(--text-primary)' }}>Global Reverse Scroll & Top Window Climb</span>
            <input
              type="checkbox"
              checked={settings.enableReverseScroll}
              onChange={(e) => updateSettings({ enableReverseScroll: e.target.checked })}
              className="accent-[var(--accent)]"
            />
          </label>
          <label className="flex items-center justify-between p-2.5 rounded-lg border cursor-pointer" style={{ borderColor: 'var(--border-subtle)' }}>
            <span style={{ color: 'var(--text-primary)' }}>Quick-Scroll & Time-Jump Scrubber</span>
            <input
              type="checkbox"
              checked={settings.enableQuickScroll}
              onChange={(e) => updateSettings({ enableQuickScroll: e.target.checked })}
              className="accent-[var(--accent)]"
            />
          </label>
          <label className="flex items-center justify-between p-2.5 rounded-lg border cursor-pointer" style={{ borderColor: 'var(--border-subtle)' }}>
            <span style={{ color: 'var(--text-primary)' }}>Include Random NSFW Subreddit option</span>
            <input
              type="checkbox"
              checked={settings.enableRandomNsfwSub}
              onChange={(e) => updateSettings({ enableRandomNsfwSub: e.target.checked })}
              className="accent-[var(--accent)]"
            />
          </label>
          <label className="flex items-center justify-between gap-3 p-2.5 rounded-lg border cursor-pointer" style={{ borderColor: 'var(--border-subtle)' }}>
            <span style={{ color: 'var(--text-primary)' }}>
              Smart “More like this” suggestions &amp; steering controls
              <span className="block text-[11px] mt-0.5" style={{ color: 'var(--text-muted)' }}>
                Match clips by tags and niches across Reddit and RedGIFs, with presets, filters, and saved mixes.
              </span>
            </span>
            <input
              type="checkbox"
              data-testid="setting-enable-more-like-this"
              checked={settings.enableMoreLikeThis !== false}
              onChange={(e) => updateSettings({ enableMoreLikeThis: e.target.checked })}
              className="accent-[var(--accent)] shrink-0"
            />
          </label>
          <PictureModelSettings disabled={settings.enableMoreLikeThis === false} />
          <label className="flex items-center justify-between p-2.5 rounded-lg border cursor-pointer" style={{ borderColor: 'var(--border-subtle)' }}>
            <span style={{ color: 'var(--text-primary)' }}>Show Related Subreddits strip</span>
            <input
              type="checkbox"
              checked={settings.enableRelatedSubs}
              onChange={(e) => updateSettings({ enableRelatedSubs: e.target.checked })}
              className="accent-[var(--accent)]"
            />
          </label>
          <label className="flex items-center justify-between p-2.5 rounded-lg border cursor-pointer" style={{ borderColor: 'var(--border-subtle)' }}>
            <span style={{ color: 'var(--text-primary)' }}>Remember Sort & Time Window per Subreddit</span>
            <input
              type="checkbox"
              checked={settings.rememberSortPerSub}
              onChange={(e) => updateSettings({ rememberSortPerSub: e.target.checked })}
              className="accent-[var(--accent)]"
            />
          </label>
          <label className="flex items-center justify-between p-2.5 rounded-lg border cursor-pointer" style={{ borderColor: 'var(--border-subtle)' }}>
            <span style={{ color: 'var(--text-primary)' }}>Hide already-seen media across sessions</span>
            <input
              type="checkbox"
              checked={settings.suppressCrossSessionDupes}
              onChange={(e) => updateSettings({ suppressCrossSessionDupes: e.target.checked })}
              className="accent-[var(--accent)]"
            />
          </label>
          <label className="flex items-center justify-between p-2.5 rounded-lg border cursor-pointer" style={{ borderColor: 'var(--border-subtle)' }}>
            <span style={{ color: 'var(--text-primary)' }}>Collapse same-author crosspost floods</span>
            <input
              type="checkbox"
              checked={settings.reduceSpamFloods}
              onChange={(e) => updateSettings({ reduceSpamFloods: e.target.checked })}
              className="accent-[var(--accent)]"
            />
          </label>
          <label className="flex items-center justify-between p-2.5 rounded-lg border cursor-pointer" style={{ borderColor: 'var(--border-subtle)' }}>
            <span style={{ color: 'var(--text-primary)' }}>Default creator profiles to Media-Only Grid</span>
            <input
              type="checkbox"
              checked={settings.defaultCreatorMediaGrid}
              onChange={(e) => updateSettings({ defaultCreatorMediaGrid: e.target.checked })}
              className="accent-[var(--accent)]"
            />
          </label>
          <label className="flex items-center justify-between p-2.5 rounded-lg border cursor-pointer" style={{ borderColor: 'var(--border-subtle)' }}>
            <span style={{ color: 'var(--text-primary)' }}>Cross-device Saved Folders in Library</span>
            <input
              type="checkbox"
              checked={settings.enableSavedFolders}
              onChange={(e) => updateSettings({ enableSavedFolders: e.target.checked })}
              className="accent-[var(--accent)]"
            />
          </label>
          <label className="flex items-center justify-between p-2.5 rounded-lg border cursor-pointer" style={{ borderColor: 'var(--border-subtle)' }}>
            <span style={{ color: 'var(--text-primary)' }}>Followed Creators hub & Follow buttons</span>
            <input
              type="checkbox"
              checked={settings.enableFollowedCreators}
              onChange={(e) => updateSettings({ enableFollowedCreators: e.target.checked })}
              className="accent-[var(--accent)]"
            />
          </label>
          <label className="flex items-center justify-between p-2.5 rounded-lg border cursor-pointer" style={{ borderColor: 'var(--border-subtle)' }}>
            <span style={{ color: 'var(--text-primary)' }}>Inline RES-style User Tags & Notes</span>
            <input
              type="checkbox"
              checked={settings.enableUserTags}
              onChange={(e) => updateSettings({ enableUserTags: e.target.checked })}
              className="accent-[var(--accent)]"
            />
          </label>
          <label className="flex items-center justify-between gap-3 p-2.5 rounded-lg border cursor-pointer" style={{ borderColor: 'var(--border-subtle)' }}>
            <span style={{ color: 'var(--text-primary)' }}>
              Open feeds instantly
              <span className="block text-[11px]" style={{ color: 'var(--text-muted)' }}>
                Keeps the last posts of each feed on this device for a day. Turning it off deletes them.
              </span>
            </span>
            <input
              type="checkbox"
              checked={settings.enableSavedFeeds}
              onChange={(e) => updateSettings({ enableSavedFeeds: e.target.checked })}
              className="accent-[var(--accent)] shrink-0"
            />
          </label>
          <label className="flex items-center justify-between p-2.5 rounded-lg border cursor-pointer" style={{ borderColor: 'var(--border-subtle)' }}>
            <span style={{ color: 'var(--text-primary)' }}>1-tap Saved Filter Presets</span>
            <input
              type="checkbox"
              checked={settings.enableFilterPresets}
              onChange={(e) => updateSettings({ enableFilterPresets: e.target.checked })}
              className="accent-[var(--accent)]"
            />
          </label>
          <label className="flex items-center justify-between p-2.5 rounded-lg border cursor-pointer" style={{ borderColor: 'var(--border-subtle)' }}>
            <span style={{ color: 'var(--text-primary)' }}>Main vs. After-Hours Workspace Switcher</span>
            <input
              type="checkbox"
              checked={settings.enableWorkspaces}
              onChange={(e) => updateSettings({ enableWorkspaces: e.target.checked })}
              className="accent-[var(--accent)]"
            />
          </label>
          <label className="flex items-center justify-between p-2.5 rounded-lg border cursor-pointer" style={{ borderColor: 'var(--border-subtle)' }}>
            <span className="flex items-center gap-1.5" style={{ color: 'var(--text-primary)' }}>
              <BarChart3 className="w-3.5 h-3.5" style={{ color: 'var(--accent)' }} />
              <span>Track Activity Stats & Mini Wrapped</span>
            </span>
            <input
              type="checkbox"
              checked={settings.enableStatsTracking}
              onChange={(e) => updateSettings({ enableStatsTracking: e.target.checked })}
              className="accent-[var(--accent)]"
            />
          </label>
        </div>
      </section>

      {/* 5. Keyboard Shortcuts Reference */}
      <ToolSettings />

      <section
        className="p-5 rounded-2xl border space-y-3"
        style={{ backgroundColor: 'var(--bg-surface)', borderColor: 'var(--border-subtle)' }}
      >
        <div className="flex items-center gap-2">
          <Keyboard className="w-4 h-4" style={{ color: 'var(--accent)' }} />
          <h3 className="font-display text-sm font-semibold" style={{ color: 'var(--text-primary)' }}>
            Keyboard Shortcuts
          </h3>
        </div>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-x-6 gap-y-2 text-xs">
          {[
            ['/ or Ctrl+K', 'Search communities & posts'],
            ['j / k', 'Scroll to next / previous post'],
            ['Ctrl+Z / Ctrl+Shift+Z', 'Undo / redo'],
            ['+ / -', 'Scale UI size up / down'],
            ['t', 'Cycle visual theme preset'],
            ['f', 'Open Fullscreen Media Reel'],
            ['r', 'Jump to random subreddit'],
            ['b', 'Instant Panic / Boss Cover'],
            ['l', 'Toggle Lazy auto-scroll mode'],
            ['w', 'Open the video wall'],
            ['x', 'Select several posts'],
            ['[  /  ]', 'Toggle navigation rail / weights drawer'],
            ['← / → (in Reel)', 'Next / previous gallery slide'],
            ['u / d / b (in Reel)', 'Upvote / downvote / save post'],
            ['G / C / 2 / P', 'Grid / Comic Strip / Spread / Slideshow'],
          ].map(([keys, desc]) => (
            <div
              key={keys}
              className="flex items-center justify-between py-1 border-b"
              style={{ borderColor: 'var(--border-subtle)' }}
            >
              <span style={{ color: 'var(--text-secondary)' }}>{desc}</span>
              <kbd
                className="font-mono-tabular px-1.5 py-0.5 rounded text-[11px]"
                style={{ backgroundColor: 'var(--bg-elevated)', color: 'var(--text-primary)' }}
              >
                {keys}
              </kbd>
            </div>
          ))}
        </div>
      </section>
    </div>
  );
}
