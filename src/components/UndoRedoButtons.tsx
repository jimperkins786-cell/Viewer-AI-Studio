import React from 'react';
import { Redo2, Undo2 } from 'lucide-react';
import { useViewerStore } from '../store/viewerStore';

const isMac = typeof navigator !== 'undefined' && /mac|iphone|ipad/i.test(navigator.platform || '');
const KEY = isMac ? '⌘' : 'Ctrl+';

/** Undo and redo. `labelled` is the wide version for the menu, which says what would happen. */
export function UndoRedoButtons({ labelled = false, className = '' }: { labelled?: boolean; className?: string }) {
  const { undo, redo, undoLabel, redoLabel } = useViewerStore();
  const buttons = [
    { name: 'Undo', label: undoLabel, run: undo, icon: Undo2, keys: `${KEY}Z` },
    { name: 'Redo', label: redoLabel, run: redo, icon: Redo2, keys: `${KEY}Shift+Z` },
  ];
  return (
    <div className={labelled ? `grid grid-cols-2 gap-1.5 ${className}` : `flex items-center shrink-0 ${className}`}>
      {buttons.map(({ name, label, run, icon: Icon, keys }) => (
        <button
          key={name}
          type="button"
          onClick={() => void run()}
          disabled={!label}
          aria-label={label ? `${name}: ${label}` : name}
          title={label ? `${name}: ${label} (${keys})` : `Nothing to ${name.toLowerCase()}`}
          data-testid={`${name.toLowerCase()}-btn`}
          className={
            labelled
              ? 'min-w-0 px-3 py-2.5 rounded-xl border flex items-center gap-2 text-left text-xs font-medium transition-colors hover:bg-[var(--bg-hover)] disabled:opacity-45'
              : 'min-h-[36px] min-w-[34px] md:min-h-[36px] md:min-w-[32px] flex items-center justify-center rounded-[var(--radius-control)] transition-colors hover:bg-[var(--bg-hover)] disabled:opacity-35 disabled:hover:bg-transparent'
          }
          style={
            labelled
              ? { backgroundColor: 'var(--bg-surface)', borderColor: 'var(--border-subtle)', color: 'var(--text-primary)' }
              : { color: 'var(--text-secondary)' }
          }
        >
          <Icon className={labelled ? 'w-3.5 h-3.5 shrink-0' : 'w-4 h-4'} />
          {labelled && (
            <span className="min-w-0">
              <span className="block leading-tight">{name}</span>
              <span className="block truncate text-[10.5px] leading-tight mt-0.5" style={{ color: 'var(--text-muted)' }}>
                {label || 'Nothing yet'}
              </span>
            </span>
          )}
        </button>
      ))}
    </div>
  );
}
