import React, { useState } from 'react';
import { describeRule, isEmptyRule } from '../core/smartFolders';
import type { MediaFilter, SavedFolder, SmartFolderRule } from '../core/types';
import { useViewerStore } from '../store/viewerStore';

const FROM: Array<{ id: SmartFolderRule['from']; label: string }> = [
  { id: 'saved', label: 'Saved' },
  { id: 'upvoted', label: 'Upvoted' },
  { id: 'either', label: 'Both' },
];
const TYPES: Array<{ id: MediaFilter; label: string }> = [
  { id: 'all', label: 'Anything' },
  { id: 'video', label: 'Videos' },
  { id: 'images', label: 'Images' },
  { id: 'galleries', label: 'Galleries' },
  { id: 'comics', label: 'Comics' },
];
const LENGTHS: Array<{ label: string; minSec?: number; maxSec?: number }> = [
  { label: 'Any length' },
  { label: 'Under 15 s', maxSec: 15 },
  { label: '15–60 s', minSec: 15, maxSec: 60 },
  { label: 'Over 1 min', minSec: 60 },
  { label: 'Over 5 min', minSec: 300 },
];

const fieldStyle = { borderColor: 'var(--border-strong)', color: 'var(--text-primary)', backgroundColor: 'var(--bg-elevated)' };

function Pick({ on, onClick, children }: { on: boolean; onClick: () => void; children: React.ReactNode }) {
  return (
    <button
      type="button"
      aria-pressed={on}
      onClick={onClick}
      className="min-h-[34px] md:min-h-[30px] px-2.5 rounded-lg border text-xs font-medium"
      style={{
        borderColor: on ? 'var(--accent)' : 'var(--border-subtle)',
        backgroundColor: on ? 'var(--accent-soft)' : 'transparent',
        color: on ? 'var(--accent)' : 'var(--text-secondary)',
      }}
    >
      {children}
    </button>
  );
}

function Row({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="flex flex-col sm:flex-row sm:items-center gap-1.5 sm:gap-3">
      <span className="text-xs sm:w-16 shrink-0" style={{ color: 'var(--text-muted)' }}>{label}</span>
      <div className="flex flex-wrap gap-1.5">{children}</div>
    </div>
  );
}

/** Makes a folder, or changes the name and rule of one. */
export function FolderForm({ folder, onDone }: { folder?: SavedFolder; onDone: (id: string | null) => void }) {
  const { createSavedFolder, updateSavedFolder } = useViewerStore();
  const [name, setName] = useState(folder?.name || '');
  const [smart, setSmart] = useState(Boolean(folder?.rule));
  const [rule, setRule] = useState<SmartFolderRule>(folder?.rule || { from: 'saved' });
  const patch = (p: Partial<SmartFolderRule>) => setRule((r) => ({ ...r, ...p }));
  const list = (text: string, prefix: RegExp) => text.split(/[\s,]+/).map((x) => x.replace(prefix, '')).filter(Boolean);
  const [subs, setSubs] = useState((folder?.rule?.subs || []).join(', '));
  const [authors, setAuthors] = useState((folder?.rule?.authors || []).join(', '));
  const full: SmartFolderRule = { ...rule, subs: list(subs, /^\/?r\//i), authors: list(authors, /^\/?u\//i) };
  const ready = smart ? !isEmptyRule(full) : name.trim().length > 0;

  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!ready) return;
    const text = describeRule(full);
    const finalName = name.trim() || (text.length > 40 ? `${text.slice(0, 38)}…` : text);
    if (folder) {
      updateSavedFolder(folder.id, { name: finalName, ...(smart ? { rule: full } : {}) });
      onDone(folder.id);
    } else {
      onDone(createSavedFolder(finalName, smart ? full : undefined).id);
    }
  };

  return (
    <form
      onSubmit={submit}
      data-testid="folder-form"
      className="p-3.5 rounded-xl border space-y-3 max-w-[640px]"
      style={{ borderColor: 'var(--border-strong)', backgroundColor: 'var(--bg-surface)' }}
    >
      {!folder && (
        <div className="flex gap-1.5">
          <Pick on={!smart} onClick={() => setSmart(false)}>I pick the posts</Pick>
          <Pick on={smart} onClick={() => setSmart(true)}>Fills itself</Pick>
        </div>
      )}
      <input
        type="text"
        value={name}
        onChange={(e) => setName(e.target.value)}
        placeholder={smart ? 'Name (optional)' : 'Folder name'}
        aria-label="Folder name"
        autoFocus={!folder}
        data-testid="new-folder-input"
        className="w-full h-10 px-3 rounded-lg border text-sm md:text-xs outline-none focus:border-[var(--accent)]"
        style={fieldStyle}
      />
      {smart && (
        <>
          <Row label="From">
            {FROM.map((f) => (
              <Pick key={f.id} on={rule.from === f.id} onClick={() => patch({ from: f.id })}>{f.label}</Pick>
            ))}
          </Row>
          <Row label="Type">
            {TYPES.map((t) => (
              <Pick key={t.id} on={(rule.type || 'all') === t.id} onClick={() => patch({ type: t.id })}>{t.label}</Pick>
            ))}
          </Row>
          <Row label="Length">
            {LENGTHS.map((l) => (
              <Pick
                key={l.label}
                on={(rule.minSec || 0) === (l.minSec || 0) && (rule.maxSec || 0) === (l.maxSec || 0)}
                onClick={() => patch({ minSec: l.minSec, maxSec: l.maxSec })}
              >
                {l.label}
              </Pick>
            ))}
          </Row>
          <Row label="Also">
            <Pick on={Boolean(rule.sound)} onClick={() => patch({ sound: !rule.sound })}>Has sound</Pick>
            <Pick on={rule.nsfw === 'only'} onClick={() => patch({ nsfw: rule.nsfw === 'only' ? 'all' : 'only' })}>Only NSFW</Pick>
            <Pick on={rule.nsfw === 'sfw'} onClick={() => patch({ nsfw: rule.nsfw === 'sfw' ? 'all' : 'sfw' })}>No NSFW</Pick>
            <Pick on={(rule.minScore || 0) >= 1000} onClick={() => patch({ minScore: rule.minScore ? 0 : 1000 })}>1k+ points</Pick>
          </Row>
          <div className="grid sm:grid-cols-3 gap-2">
            {[
              { label: 'Title words', value: rule.words || '', set: (v: string) => patch({ words: v }), hint: 'Title words' },
              { label: 'Subreddits', value: subs, set: setSubs, hint: 'Subreddits' },
              { label: 'Creators', value: authors, set: setAuthors, hint: 'Creators' },
            ].map((f) => (
              <input
                key={f.label}
                type="text"
                value={f.value}
                onChange={(e) => f.set(e.target.value)}
                placeholder={f.hint}
                aria-label={f.label}
                className="h-10 md:h-9 px-3 rounded-lg border text-sm md:text-xs outline-none focus:border-[var(--accent)] min-w-0"
                style={fieldStyle}
              />
            ))}
          </div>
          <p className="text-xs" data-testid="rule-text" style={{ color: 'var(--text-secondary)' }}>
            {isEmptyRule(full) ? 'Choose at least one thing the posts have in common.' : describeRule(full)}
          </p>
        </>
      )}
      <div className="flex gap-2">
        <button
          type="submit"
          disabled={!ready}
          className="h-9 px-4 rounded-lg text-xs font-semibold disabled:opacity-40"
          style={{ backgroundColor: 'var(--accent)', color: 'var(--accent-fg)' }}
        >
          {folder ? 'Save changes' : 'Create folder'}
        </button>
        <button
          type="button"
          onClick={() => onDone(null)}
          className="h-9 px-3 rounded-lg text-xs font-medium hover:bg-[var(--bg-hover)]"
          style={{ color: 'var(--text-secondary)' }}
        >
          Cancel
        </button>
      </div>
    </form>
  );
}
