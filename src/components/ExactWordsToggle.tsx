import React from 'react';
import { onlyAsTyped } from '../core/searchOptions';
import { useViewerStore } from '../store/viewerStore';

/** Fuzzy search by default; pressed, only the words as typed. The choice is remembered. */
export function ExactWordsToggle({ onChange }: { onChange: (exact: boolean) => void }) {
  const exact = useViewerStore((s) => onlyAsTyped({ exact: s.settings.searchExact, strict: s.settings.searchStrict }));
  return (
    <button
      type="button"
      role="switch"
      aria-checked={exact}
      aria-label="Exact words only"
      title={
        exact
          ? 'Only exactly these words. Click for fuzzy search.'
          : 'Fuzzy: "omniman" also finds "Omni-Man". Click for exactly these words, or put a phrase in "quotes".'
      }
      data-testid="exact-words-toggle"
      onClick={() => onChange(!exact)}
      className="shrink-0 min-h-[28px] px-2.5 rounded-full border text-[11px] font-semibold transition-colors"
      style={{
        borderColor: exact ? 'var(--accent)' : 'var(--border-subtle)',
        backgroundColor: exact ? 'var(--accent-soft)' : 'transparent',
        color: exact ? 'var(--accent)' : 'var(--text-muted)',
      }}
    >
      Exact
    </button>
  );
}
