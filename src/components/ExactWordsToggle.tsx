import React from 'react';
import { useViewerStore } from '../store/viewerStore';

/** Search for the words as typed, or for similar ones too. The choice is remembered. */
export function ExactWordsToggle({ onChange }: { onChange: (exact: boolean) => void }) {
  const exact = useViewerStore((s) => s.settings.searchExact);
  return (
    <button
      type="button"
      role="switch"
      aria-checked={exact}
      aria-label="Exact words only"
      title={
        exact
          ? 'Only posts with exactly these words. Click to include similar words.'
          : 'Similar words count too. Click for exactly these words. "Quotes" also match capitals.'
      }
      data-testid="exact-words-toggle"
      onClick={() => onChange(!exact)}
      className="shrink-0 min-h-[28px] px-2 rounded-lg border text-[11px] font-semibold transition-colors"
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
