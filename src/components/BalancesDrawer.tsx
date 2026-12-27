import React, { useState } from 'react';
import { Bookmark, Check, Minus, Pencil, Plus, RefreshCw, RotateCcw, Save, Search, Trash2, X } from 'lucide-react';
import { coverageOf } from '../core/coverage';
import { findNames } from '../core/fuzzy';
import { useViewerStore } from '../store/viewerStore';
import { clampWeight, formatScore, normalizeSubKey } from '../core/ranking';
import { AppLink } from './AppLink';
import { subPath } from '../core/appLinks';

interface BalancesDrawerProps {
  onClose: () => void;
  isMobileSheet?: boolean;
}

export function BalancesDrawer({ onClose, isMobileSheet = false }: BalancesDrawerProps) {
  const {
    getBalances,
    setSubWeight,
    weightsBySub,
    weightSets,
    saveWeightSet,
    loadWeightSet,
    renameWeightSet,
    overwriteWeightSet,
    deleteWeightSet,
    resetAllWeights,
    subFilter,
    setSubFilter,
    openSubreddit,
    inlineQuery,
    setInlineQuery,
    algorithm,
    pendingSubs,
    errorsBySub,
    postsBySub,
    sortMode,
    timeWindow,
    getActiveSubreddits,
    sampleAllCommunities,
    stopSamplingAll,
    retryFailedCommunities,
    samplingAll,
    feedRefreshing,
  } = useViewerStore();

  const [filterText, setFilterText] = useState('');
  const [savingSet, setSavingSet] = useState(false);
  const [newSetName, setNewSetName] = useState('');
  const [renamingSetId, setRenamingSetId] = useState<string | null>(null);
  const [renameText, setRenameText] = useState('');
  const balances = getBalances();
  const activeSubs = getActiveSubreddits();
  const totalCommunities = activeSubs.length;
  const failedCount = coverageOf(activeSubs, { postsBySub, pendingSubs, errorsBySub }, sortMode, timeWindow).missing.length;
  const modifiedWeightCount = Object.values(weightsBySub).filter((w) => clampWeight(w) !== 1).length;

  const handleSaveSet = (e: React.FormEvent) => {
    e.preventDefault();
    if (!newSetName.trim()) return;
    saveWeightSet(newSetName);
    setNewSetName('');
    setSavingSet(false);
  };

  const handleRenameSet = (e: React.FormEvent, id: string) => {
    e.preventDefault();
    if (!renameText.trim()) return;
    renameWeightSet(id, renameText);
    setRenamingSetId(null);
    setRenameText('');
  };

  const visibleBalances = filterText.trim()
    ? findNames(balances, filterText, (b) => b.subreddit)
    : balances;

  return (
    <aside
      aria-label="Subreddit weights and equalization balances"
      className={`flex flex-col h-full ${
        isMobileSheet ? 'w-full' : 'w-[320px] shrink-0 border-l'
      }`}
      style={{
        backgroundColor: 'var(--bg-surface)',
        borderColor: 'var(--border-subtle)',
      }}
    >
      <div
        className="h-[52px] px-4 flex items-center justify-between border-b shrink-0"
        style={{ borderColor: 'var(--border-subtle)' }}
      >
        <div>
          <h2 className="font-display text-sm font-semibold" style={{ color: 'var(--text-primary)' }}>
            Equalizer & Weights
          </h2>
          <p className="text-[11px] font-mono-tabular" style={{ color: 'var(--text-muted)' }}>
            {totalCommunities > balances.length
              ? `${balances.length} of ${totalCommunities} sampled · ${algorithm}`
              : `${balances.length} active · ${algorithm}`}
          </p>
        </div>
        <button
          type="button"
          onClick={onClose}
          aria-label="Close equalizer drawer"
          className="min-h-[38px] min-w-[38px] flex items-center justify-center rounded-lg hover:bg-[var(--bg-hover)]"
          style={{ color: 'var(--text-secondary)' }}
        >
          <X className="w-4 h-4" />
        </button>
      </div>

      {/* Quick Feed Text Filter + Sub Search + Sample All + Weight Sets */}
      <div className="p-3 border-b space-y-2 shrink-0" style={{ borderColor: 'var(--border-subtle)' }}>
        <div className="flex items-center gap-1.5">
          <button
            type="button"
            onClick={() => setSavingSet((v) => !v)}
            data-testid="weight-set-save-toggle"
            className="flex-1 min-h-[32px] px-2.5 rounded-[var(--radius-control)] border text-xs font-medium flex items-center justify-center gap-1.5 hover:bg-[var(--bg-hover)]"
            style={{
              borderColor: savingSet ? 'var(--accent)' : 'var(--border-strong)',
              color: savingSet ? 'var(--accent)' : 'var(--text-primary)',
            }}
          >
            <Bookmark className="w-3.5 h-3.5" />
            <span>Save weights</span>
          </button>
          <button
            type="button"
            disabled={modifiedWeightCount === 0}
            onClick={() => resetAllWeights()}
            data-testid="weights-reset-all-btn"
            title="Reset every subreddit weight (including ones not in this feed) back to 1.0×"
            className="min-h-[32px] px-2.5 rounded-[var(--radius-control)] border text-xs font-medium flex items-center justify-center gap-1 hover:bg-[var(--bg-hover)] disabled:opacity-40 disabled:pointer-events-none"
            style={{ borderColor: 'var(--border-strong)', color: 'var(--text-secondary)' }}
          >
            <RotateCcw className="w-3.5 h-3.5" />
            <span>Reset all{modifiedWeightCount > 0 ? ` (${modifiedWeightCount})` : ''}</span>
          </button>
        </div>

        {savingSet && (
          <form
            onSubmit={handleSaveSet}
            className="flex items-center gap-1.5 p-2 rounded-lg border"
            style={{ backgroundColor: 'var(--bg-elevated)', borderColor: 'var(--border-subtle)' }}
          >
            <input
              type="text"
              value={newSetName}
              onChange={(e) => setNewSetName(e.target.value)}
              placeholder="Weight set name…"
              aria-label="Weight set name"
              data-testid="weight-set-name-input"
              autoFocus
              className="flex-1 min-w-0 px-2 py-1 text-xs rounded border bg-transparent"
              style={{ borderColor: 'var(--border-strong)', color: 'var(--text-primary)' }}
            />
            <button
              type="submit"
              disabled={!newSetName.trim()}
              data-testid="weight-set-save-submit"
              className="min-h-[28px] px-2.5 text-xs font-semibold rounded disabled:opacity-40"
              style={{ backgroundColor: 'var(--accent)', color: 'var(--accent-fg)' }}
            >
              Save
            </button>
            <button
              type="button"
              onClick={() => {
                setSavingSet(false);
                setNewSetName('');
              }}
              aria-label="Cancel saving weight set"
              className="min-h-[28px] min-w-[28px] flex items-center justify-center rounded hover:bg-[var(--bg-hover)]"
              style={{ color: 'var(--text-muted)' }}
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </form>
        )}

        {weightSets.length > 0 && (
          <div className="space-y-1 max-h-[140px] overflow-y-auto" data-testid="weight-sets-list">
            {weightSets.map((ws) => {
              const count = Object.keys(ws.weights || {}).length;
              const isRenaming = renamingSetId === ws.id;
              return (
                <div
                  key={ws.id}
                  data-testid={`weight-set-${ws.id}`}
                  className="flex items-center gap-1 px-2 py-1 rounded-lg border text-xs"
                  style={{
                    backgroundColor: 'var(--bg-elevated)',
                    borderColor: 'var(--border-subtle)',
                  }}
                >
                  {isRenaming ? (
                    <form
                      onSubmit={(e) => handleRenameSet(e, ws.id)}
                      className="flex-1 flex items-center gap-1 min-w-0"
                    >
                      <input
                        type="text"
                        value={renameText}
                        onChange={(e) => setRenameText(e.target.value)}
                        aria-label={`Rename weight set ${ws.name}`}
                        autoFocus
                        className="flex-1 min-w-0 px-1.5 py-0.5 text-xs rounded border bg-transparent"
                        style={{ borderColor: 'var(--border-strong)', color: 'var(--text-primary)' }}
                      />
                      <button
                        type="submit"
                        aria-label="Confirm rename"
                        className="min-h-[26px] min-w-[26px] flex items-center justify-center rounded hover:bg-[var(--bg-hover)]"
                        style={{ color: 'var(--accent)' }}
                      >
                        <Check className="w-3.5 h-3.5" />
                      </button>
                      <button
                        type="button"
                        onClick={() => setRenamingSetId(null)}
                        aria-label="Cancel rename"
                        className="min-h-[26px] min-w-[26px] flex items-center justify-center rounded hover:bg-[var(--bg-hover)]"
                        style={{ color: 'var(--text-muted)' }}
                      >
                        <X className="w-3.5 h-3.5" />
                      </button>
                    </form>
                  ) : (
                    <>
                      <button
                        type="button"
                        onClick={() => loadWeightSet(ws.id)}
                        title={`Load "${ws.name}" (${count} weighted sub${count === 1 ? '' : 's'}; others reset to 1.0×)`}
                        className="flex-1 min-w-0 flex items-center justify-between gap-1.5 py-0.5 text-left hover:underline"
                        style={{ color: 'var(--text-primary)' }}
                      >
                        <span className="truncate font-medium">{ws.name}</span>
                        <span className="font-mono-tabular text-[10.5px] shrink-0" style={{ color: 'var(--text-muted)' }}>
                          {count}
                        </span>
                      </button>
                      <button
                        type="button"
                        onClick={() => overwriteWeightSet(ws.id)}
                        title={`Overwrite "${ws.name}" with current weights`}
                        aria-label={`Overwrite weight set ${ws.name}`}
                        className="min-h-[26px] min-w-[26px] flex items-center justify-center rounded hover:bg-[var(--bg-hover)]"
                        style={{ color: 'var(--text-muted)' }}
                      >
                        <Save className="w-3 h-3" />
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setRenamingSetId(ws.id);
                          setRenameText(ws.name);
                        }}
                        title={`Rename "${ws.name}"`}
                        aria-label={`Rename weight set ${ws.name}`}
                        className="min-h-[26px] min-w-[26px] flex items-center justify-center rounded hover:bg-[var(--bg-hover)]"
                        style={{ color: 'var(--text-muted)' }}
                      >
                        <Pencil className="w-3 h-3" />
                      </button>
                      <button
                        type="button"
                        onClick={() => deleteWeightSet(ws.id)}
                        title={`Delete "${ws.name}"`}
                        aria-label={`Delete weight set ${ws.name}`}
                        className="min-h-[26px] min-w-[26px] flex items-center justify-center rounded hover:bg-[var(--bg-hover)]"
                        style={{ color: 'var(--text-muted)' }}
                      >
                        <Trash2 className="w-3 h-3" />
                      </button>
                    </>
                  )}
                </div>
              );
            })}
          </div>
        )}
        {samplingAll && pendingSubs.length > 0 ? (
          <button
            type="button"
            onClick={() => stopSamplingAll()}
            data-testid="balances-stop-sampling-btn"
            className="w-full px-3 py-1.5 rounded-[var(--radius-control)] border text-xs font-semibold flex items-center justify-center gap-1.5 hover:bg-[var(--bg-hover)]"
            style={{
              borderColor: 'var(--border-strong)',
              backgroundColor: 'var(--bg-elevated)',
              color: 'var(--text-primary)',
            }}
          >
            <RefreshCw className="w-3 h-3 animate-spin" style={{ color: 'var(--accent)' }} />
            <span>Sampling ({pendingSubs.length} left) · Stop</span>
          </button>
        ) : pendingSubs.length > 0 ? (
          <button
            type="button"
            disabled={feedRefreshing}
            onClick={() => void sampleAllCommunities()}
            data-testid="balances-sample-all-btn"
            className="w-full px-3 py-1.5 rounded-[var(--radius-control)] border text-xs font-semibold flex items-center justify-center gap-1.5 hover:bg-[var(--bg-hover)] disabled:opacity-50"
            style={{
              borderColor: 'var(--accent)',
              backgroundColor: 'var(--accent-soft)',
              color: 'var(--accent)',
            }}
          >
            <RefreshCw className={`w-3 h-3 ${feedRefreshing ? 'animate-spin' : ''}`} />
            <span>
              {feedRefreshing
                ? 'Sampling communities…'
                : `Sample all (${pendingSubs.length} remaining)`}
            </span>
          </button>
        ) : failedCount > 0 ? (
          <button
            type="button"
            onClick={() => void retryFailedCommunities()}
            className="w-full px-3 py-1.5 rounded-[var(--radius-control)] border text-xs font-medium flex items-center justify-center gap-1.5 hover:bg-[var(--bg-hover)]"
            style={{ borderColor: 'var(--border-strong)', color: 'var(--text-secondary)' }}
          >
            <RefreshCw className="w-3 h-3" />
            <span>Check {failedCount} without posts again</span>
          </button>
        ) : null}
        <div className="relative">
          <Search
            className="w-3.5 h-3.5 absolute left-2.5 top-1/2 -translate-y-1/2"
            style={{ color: 'var(--text-muted)' }}
          />
          <input
            type="text"
            value={inlineQuery}
            onChange={(e) => setInlineQuery(e.target.value)}
            placeholder="Filter visible posts by keyword..."
            aria-label="Filter feed posts by keyword"
            className="w-full pl-8 pr-3 py-1.5 text-xs rounded-[var(--radius-control)] border bg-transparent"
            style={{
              borderColor: 'var(--border-subtle)',
              color: 'var(--text-primary)',
            }}
          />
        </div>
        {balances.length > 6 && (
          <input
            type="text"
            value={filterText}
            onChange={(e) => setFilterText(e.target.value)}
            placeholder="Filter subreddits list..."
            aria-label="Filter subreddits in equalizer"
            className="w-full px-2.5 py-1.5 text-xs rounded-[var(--radius-control)] border bg-transparent"
            style={{
              borderColor: 'var(--border-subtle)',
              color: 'var(--text-primary)',
            }}
          />
        )}
        {subFilter && (
          <div className="flex items-center justify-between text-xs pt-1">
            <span style={{ color: 'var(--text-secondary)' }}>
              Focused on <strong style={{ color: 'var(--text-primary)' }}>r/{subFilter}</strong>
            </span>
            <button
              type="button"
              onClick={() => setSubFilter(null)}
              className="text-xs font-medium hover:underline"
              style={{ color: 'var(--accent)' }}
            >
              Clear focus
            </button>
          </div>
        )}
      </div>

      {/* Balances List */}
      <div className="flex-1 overflow-y-auto divide-y" style={{ borderColor: 'var(--border-subtle)' }}>
        {visibleBalances.map((b) => {
          const isFocused = subFilter && normalizeSubKey(subFilter) === normalizeSubKey(b.subreddit);
          const pct = Math.min(100, (b.weight / 5) * 100);
          return (
            <div
              key={b.subreddit}
              className="px-4 py-3 space-y-2 transition-colors"
              style={{
                backgroundColor: isFocused ? 'var(--accent-soft)' : 'transparent',
                borderColor: 'var(--border-subtle)',
              }}
            >
              <div className="flex items-center justify-between gap-2">
                <div className="min-w-0">
                  <button
                    type="button"
                    onClick={() => setSubFilter(isFocused ? null : b.subreddit)}
                    className="text-xs font-semibold truncate hover:underline block text-left max-w-full"
                    style={{ color: isFocused ? 'var(--accent)' : 'var(--text-primary)' }}
                  >
                    r/{b.subreddit}
                  </button>
                  <div
                    className="text-[11px] font-mono-tabular flex items-center gap-1.5 mt-0.5 whitespace-nowrap"
                    style={{ color: 'var(--text-muted)' }}
                  >
                    <span>med {formatScore(b.median)}</span>
                    <span aria-hidden="true">·</span>
                    <span>
                      {b.unseenCount}/{b.loadedCount} unseen
                    </span>
                  </div>
                </div>

                <div className="flex items-center gap-1 shrink-0">
                  <button
                    type="button"
                    onClick={() => setSubWeight(b.subreddit, b.weight - 0.2)}
                    aria-label={`Decrease weight for r/${b.subreddit}`}
                    className="min-h-[30px] min-w-[30px] flex items-center justify-center rounded border hover:bg-[var(--bg-hover)]"
                    style={{ borderColor: 'var(--border-subtle)', color: 'var(--text-secondary)' }}
                  >
                    <Minus className="w-3 h-3" />
                  </button>
                  <span
                    className="w-10 text-center font-mono-tabular text-xs font-semibold"
                    style={{
                      color: b.weight !== 1 ? 'var(--accent)' : 'var(--text-primary)',
                    }}
                  >
                    {b.weight.toFixed(1)}×
                  </span>
                  <button
                    type="button"
                    onClick={() => setSubWeight(b.subreddit, b.weight + 0.2)}
                    aria-label={`Increase weight for r/${b.subreddit}`}
                    className="min-h-[30px] min-w-[30px] flex items-center justify-center rounded border hover:bg-[var(--bg-hover)]"
                    style={{ borderColor: 'var(--border-subtle)', color: 'var(--text-secondary)' }}
                  >
                    <Plus className="w-3 h-3" />
                  </button>
                  {b.weight !== 1 && (
                    <button
                      type="button"
                      onClick={() => setSubWeight(b.subreddit, 1.0)}
                      aria-label={`Reset weight for r/${b.subreddit}`}
                      title="Reset to 1.0×"
                      className="p-1 rounded hover:bg-[var(--bg-hover)]"
                      style={{ color: 'var(--text-muted)' }}
                    >
                      <RotateCcw className="w-3 h-3" />
                    </button>
                  )}
                </div>
              </div>

              {/* Subtle Weight Proportion Bar */}
              <div className="flex items-center justify-between gap-2">
                <div
                  className="h-1 flex-1 rounded-full overflow-hidden"
                  style={{ backgroundColor: 'var(--bg-elevated)' }}
                >
                  <div
                    className="h-full rounded-full transition-all"
                    style={{
                      width: `${pct}%`,
                      backgroundColor: b.weight !== 1 ? 'var(--accent)' : 'var(--text-muted)',
                    }}
                  />
                </div>
                <AppLink
                  to={subPath(b.subreddit)}
                  onClick={() => {
                    openSubreddit(b.subreddit);
                    if (isMobileSheet) onClose();
                  }}
                  className="text-[11px] hover:underline shrink-0"
                  style={{ color: 'var(--text-muted)' }}
                >
                  Browse
                </AppLink>
              </div>
            </div>
          );
        })}
      </div>
    </aside>
  );
}
