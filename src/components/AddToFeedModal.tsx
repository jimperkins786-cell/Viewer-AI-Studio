import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Check, FolderPlus, Layers, Plus, Search, X } from 'lucide-react';
import { normalizeSubKey } from '../core/ranking';
import { useViewerStore } from '../store/viewerStore';

export function AddToFeedModal() {
  const {
    feedPickerSub,
    closeAddToFeedPicker,
    feeds,
    addSubToFeed,
    removeSubFromFeed,
    createCustomFeed,
  } = useViewerStore();

  const [filter, setFilter] = useState('');
  const [creating, setCreating] = useState(false);
  const [newFeedName, setNewFeedName] = useState('');
  const newInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!feedPickerSub) return;
    setFilter('');
    setCreating(false);
    setNewFeedName('');
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') closeAddToFeedPicker();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [feedPickerSub, closeAddToFeedPicker]);

  useEffect(() => {
    if (creating) {
      window.setTimeout(() => newInputRef.current?.focus(), 20);
    }
  }, [creating]);

  const cleanSub = normalizeSubKey(feedPickerSub || '');

  const sortedFeeds = useMemo(() => {
    const q = filter.trim().toLowerCase();
    return feeds
      .filter((f) => !q || f.name.toLowerCase().includes(q))
      .sort((a, b) => {
        const aHas = a.subreddits.some((s) => normalizeSubKey(s) === cleanSub);
        const bHas = b.subreddits.some((s) => normalizeSubKey(s) === cleanSub);
        if (aHas !== bHas) return aHas ? -1 : 1;
        if (a.kind !== b.kind) return a.kind === 'multi' ? -1 : 1;
        return a.name.localeCompare(b.name);
      });
  }, [feeds, filter, cleanSub]);

  if (!feedPickerSub || !cleanSub) return null;

  const handleToggle = (feedId: string, hasSub: boolean) => {
    if (hasSub) {
      removeSubFromFeed(feedId, cleanSub);
    } else {
      addSubToFeed(feedId, cleanSub);
    }
  };

  const handleCreate = (e: React.FormEvent) => {
    e.preventDefault();
    const name = newFeedName.trim();
    if (!name) return;
    createCustomFeed(name, [cleanSub]);
    setCreating(false);
    setNewFeedName('');
  };

  return (
    <div
      className="fixed inset-0 z-[75] flex items-center justify-center p-4 bg-black/65 backdrop-blur-sm"
      onClick={closeAddToFeedPicker}
      role="dialog"
      aria-modal="true"
      aria-label={`Add r/${cleanSub} to a feed or multireddit`}
      data-testid="add-to-feed-modal"
    >
      <div
        className="w-full max-w-md rounded-2xl border shadow-2xl overflow-hidden flex flex-col max-h-[80vh]"
        style={{
          backgroundColor: 'var(--bg-surface)',
          borderColor: 'var(--border-strong)',
        }}
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div
          className="px-4 py-3 border-b flex items-center justify-between gap-2"
          style={{ borderColor: 'var(--border-subtle)' }}
        >
          <div className="min-w-0">
            <div className="font-display text-sm font-bold truncate" style={{ color: 'var(--text-primary)' }}>
              Add r/{cleanSub} to Feed
            </div>
            <div className="text-[11px]" style={{ color: 'var(--text-muted)' }}>
              Choose one or more multireddits or custom feeds
            </div>
          </div>
          <button
            type="button"
            onClick={closeAddToFeedPicker}
            aria-label="Close feed picker"
            className="p-1.5 rounded-lg hover:bg-[var(--bg-hover)]"
            style={{ color: 'var(--text-secondary)' }}
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Filter input if user has several feeds */}
        {feeds.length > 5 && (
          <div className="px-4 pt-3">
            <div
              className="flex items-center gap-2 px-2.5 py-1.5 rounded-lg border"
              style={{
                backgroundColor: 'var(--bg-elevated)',
                borderColor: 'var(--border-subtle)',
              }}
            >
              <Search className="w-3.5 h-3.5 shrink-0" style={{ color: 'var(--text-muted)' }} />
              <input
                type="text"
                value={filter}
                onChange={(e) => setFilter(e.target.value)}
                placeholder="Filter feeds & multireddits..."
                aria-label="Filter feeds"
                className="w-full bg-transparent text-xs focus:outline-none"
                style={{ color: 'var(--text-primary)' }}
              />
            </div>
          </div>
        )}

        {/* Feeds & Multireddits List */}
        <div className="flex-1 overflow-y-auto p-3 space-y-1">
          {sortedFeeds.length === 0 ? (
            <div className="py-6 text-center text-xs" style={{ color: 'var(--text-muted)' }}>
              No matching feeds yet. Create a new one below.
            </div>
          ) : (
            sortedFeeds.map((feed) => {
              const hasSub = feed.subreddits.some((s) => normalizeSubKey(s) === cleanSub);
              return (
                <button
                  key={feed.id}
                  type="button"
                  onClick={() => handleToggle(feed.id, hasSub)}
                  data-testid={`feed-picker-option-${feed.id}`}
                  aria-pressed={hasSub}
                  className="w-full px-3 py-2.5 rounded-xl border flex items-center justify-between gap-3 text-left transition-colors hover:bg-[var(--bg-hover)]"
                  style={{
                    borderColor: hasSub ? 'var(--accent)' : 'var(--border-subtle)',
                    backgroundColor: hasSub ? 'var(--accent-soft)' : 'var(--bg-elevated)',
                  }}
                >
                  <div className="min-w-0 flex items-center gap-2.5">
                    <span
                      className="w-5 h-5 rounded-md border flex items-center justify-center shrink-0"
                      style={{
                        borderColor: hasSub ? 'var(--accent)' : 'var(--border-strong)',
                        backgroundColor: hasSub ? 'var(--accent)' : 'transparent',
                        color: hasSub ? 'var(--accent-fg)' : 'transparent',
                      }}
                    >
                      <Check className="w-3.5 h-3.5" />
                    </span>
                    <div className="min-w-0">
                      <div className="text-xs font-semibold truncate flex items-center gap-1.5" style={{ color: 'var(--text-primary)' }}>
                        {feed.kind === 'multi' ? (
                          <Layers className="w-3.5 h-3.5 shrink-0" style={{ color: 'var(--accent)' }} />
                        ) : (
                          <FolderPlus className="w-3.5 h-3.5 shrink-0" style={{ color: 'var(--text-muted)' }} />
                        )}
                        <span className="truncate">{feed.name}</span>
                      </div>
                      <div className="text-[11px] font-mono-tabular" style={{ color: 'var(--text-muted)' }}>
                        {feed.kind === 'multi' ? 'Multireddit' : 'Custom feed'} · {feed.subreddits.length}{' '}
                        {feed.subreddits.length === 1 ? 'sub' : 'subs'}
                      </div>
                    </div>
                  </div>
                  <span
                    className="text-[11px] font-semibold shrink-0"
                    style={{ color: hasSub ? 'var(--accent)' : 'var(--text-muted)' }}
                  >
                    {hasSub ? 'Added' : 'Add'}
                  </span>
                </button>
              );
            })
          )}
        </div>

        {/* Footer: Create New Feed */}
        <div
          className="px-4 py-3 border-t"
          style={{ borderColor: 'var(--border-subtle)', backgroundColor: 'var(--bg-elevated)' }}
        >
          {!creating ? (
            <div className="flex items-center justify-between gap-2">
              <button
                type="button"
                onClick={() => setCreating(true)}
                className="px-3 py-1.5 rounded-lg border text-xs font-semibold flex items-center gap-1.5 hover:bg-[var(--bg-hover)]"
                style={{ borderColor: 'var(--border-strong)', color: 'var(--text-primary)' }}
              >
                <Plus className="w-3.5 h-3.5" />
                <span>New custom feed</span>
              </button>
              <button
                type="button"
                onClick={closeAddToFeedPicker}
                className="px-3.5 py-1.5 rounded-lg text-xs font-semibold"
                style={{ backgroundColor: 'var(--accent)', color: 'var(--accent-fg)' }}
              >
                Done
              </button>
            </div>
          ) : (
            <form onSubmit={handleCreate} className="flex items-center gap-2">
              <input
                ref={newInputRef}
                type="text"
                value={newFeedName}
                onChange={(e) => setNewFeedName(e.target.value)}
                placeholder={`New feed name for r/${cleanSub}...`}
                className="flex-1 min-w-0 px-2.5 py-1.5 rounded-lg border text-xs focus:outline-none"
                style={{
                  backgroundColor: 'var(--bg-surface)',
                  borderColor: 'var(--border-strong)',
                  color: 'var(--text-primary)',
                }}
              />
              <button
                type="submit"
                disabled={!newFeedName.trim()}
                className="px-3 py-1.5 rounded-lg text-xs font-semibold disabled:opacity-50"
                style={{ backgroundColor: 'var(--accent)', color: 'var(--accent-fg)' }}
              >
                Create & Add
              </button>
              <button
                type="button"
                onClick={() => setCreating(false)}
                className="px-2 py-1.5 rounded-lg text-xs hover:bg-[var(--bg-hover)]"
                style={{ color: 'var(--text-secondary)' }}
              >
                Cancel
              </button>
            </form>
          )}
        </div>
      </div>
    </div>
  );
}
