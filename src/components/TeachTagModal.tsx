import React, { useMemo, useState } from 'react';
import { Check, Plus, Sparkles, Trash2, X } from 'lucide-react';
import {
  deleteTaughtTag,
  filterSafeTrainingPosts,
  loadTaughtTags,
  renameTaughtTag,
  trainTaughtTagClassifier,
  upsertTaughtTag,
  validateTaughtTagName,
  type TaughtTagModel,
} from '../core/taughtTags';
import { personalIndex } from '../core/personalIndex';
import { ACTIVE_EMBEDDING_REVISION, computePostEmbeddings } from '../core/lookMatcher';
import type { RedditPost } from '../core/types';
import { useViewerStore } from '../store/viewerStore';

interface TeachTagModalProps {
  open: boolean;
  onClose: () => void;
  /** Optional initial posts to pick from (e.g. current More like this results). */
  candidatePosts?: RedditPost[];
  /** Optional existing taught tag to correct with more yes/no examples. */
  editingId?: string | null;
}

export function TeachTagModal({ open, onClose, candidatePosts = [], editingId = null }: TeachTagModalProps) {
  const entities = useViewerStore((s) => s.entities);
  const [taughtList, setTaughtList] = useState<TaughtTagModel[]>(() => loadTaughtTags());
  const editing = useMemo(() => taughtList.find((t) => t.id === editingId) || null, [taughtList, editingId]);

  const [name, setName] = useState(editing?.name || '');
  const [posIds, setPosIds] = useState<Set<string>>(() => new Set(editing?.positiveIds || []));
  const [negIds, setNegIds] = useState<Set<string>>(() => new Set(editing?.negativeIds || []));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [renamingId, setRenamingId] = useState<string | null>(null);
  const [renameDraft, setRenameDraft] = useState('');

  const pickPool = useMemo(() => {
    const merged = new Map<string, RedditPost>();
    for (const p of candidatePosts) {
      if (p?.fullName && (p.thumbnailUrl || p.imageUrl || p.video?.posterUrl)) merged.set(p.fullName, p);
    }
    for (const p of Object.values(entities)) {
      if (merged.size >= 80) break;
      if (p?.fullName && (p.thumbnailUrl || p.imageUrl || p.video?.posterUrl)) merged.set(p.fullName, p);
    }
    return filterSafeTrainingPosts([...merged.values()]).slice(0, 60);
  }, [candidatePosts, entities]);

  if (!open) return null;

  const togglePost = (fullName: string, vote: 'yes' | 'no') => {
    setError(null);
    const nextPos = new Set(posIds);
    const nextNeg = new Set(negIds);
    if (vote === 'yes') {
      nextNeg.delete(fullName);
      if (nextPos.has(fullName)) nextPos.delete(fullName);
      else nextPos.add(fullName);
    } else {
      nextPos.delete(fullName);
      if (nextNeg.has(fullName)) nextNeg.delete(fullName);
      else nextNeg.add(fullName);
    }
    setPosIds(nextPos);
    setNegIds(nextNeg);
  };

  const handleTrain = async () => {
    setError(null);
    setNotice(null);
    const nameCheck = validateTaughtTagName(name);
    if (!nameCheck.ok) {
      setError(nameCheck.error);
      return;
    }
    if (posIds.size < 3) {
      setError('Pick at least 3 matching examples (10–20 works best).');
      return;
    }

    setBusy(true);
    try {
      const selectedPosts = pickPool.filter((p) => posIds.has(p.fullName) || negIds.has(p.fullName));
      const bgPosts = pickPool.filter((p) => !posIds.has(p.fullName) && !negIds.has(p.fullName)).slice(0, 24);
      const needed = [...selectedPosts, ...bgPosts];

      // Gather existing embeddings from personal index first, compute missing ones on-device
      const vecMap = new Map<string, Float32Array>();
      const missing: RedditPost[] = [];
      for (const p of needed) {
        const cached = personalIndex.getEmbedding(p.fullName, ACTIVE_EMBEDDING_REVISION);
        if (cached) vecMap.set(p.fullName, cached);
        else missing.push(p);
      }

      if (missing.length > 0) {
        const computed = await computePostEmbeddings(missing);
        for (const [id, vec] of computed) {
          vecMap.set(id, vec);
          const post = missing.find((p) => p.fullName === id);
          if (post) personalIndex.record(post, { embedding: vec, modelRevision: ACTIVE_EMBEDDING_REVISION });
        }
      }

      const posVecs = [...posIds].map((id) => vecMap.get(id)).filter((v): v is Float32Array => Boolean(v));
      const explicitNegVecs = [...negIds].map((id) => vecMap.get(id)).filter((v): v is Float32Array => Boolean(v));
      const bgNegVecs = bgPosts.map((p) => vecMap.get(p.fullName)).filter((v): v is Float32Array => Boolean(v));
      const negVecs = explicitNegVecs.length > 0 ? [...explicitNegVecs, ...bgNegVecs.slice(0, 16)] : bgNegVecs;

      if (posVecs.length === 0) {
        setError('Could not read picture numbers for those posts. Turn on Match by looks or Tag by picture first.');
        setBusy(false);
        return;
      }

      const trained = trainTaughtTagClassifier(posVecs, negVecs);
      const model: TaughtTagModel = {
        id: editing?.id || `taught_${Date.now().toString(36)}`,
        name: nameCheck.name,
        modelRevision: ACTIVE_EMBEDDING_REVISION,
        positiveIds: [...posIds],
        negativeIds: [...negIds],
        weights: trained.weights,
        bias: trained.bias,
        updatedAt: Date.now(),
      };
      const updated = upsertTaughtTag(model);
      setTaughtList(updated);
      setNotice(`Saved "${nameCheck.name}" (${posVecs.length} yes, ${explicitNegVecs.length} no).`);
      if (!editing) {
        setName('');
        setPosIds(new Set());
        setNegIds(new Set());
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not train tag.');
    } finally {
      setBusy(false);
    }
  };

  const handleRenameSubmit = (id: string) => {
    const res = renameTaughtTag(id, renameDraft);
    if (!res.ok) {
      setError(res.error);
      return;
    }
    setTaughtList(res.list);
    setRenamingId(null);
    setRenameDraft('');
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/70 backdrop-blur-xs"
      onClick={onClose}
      data-testid="teach-tag-modal"
    >
      <div
        role="dialog"
        aria-label="Teach a tag"
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-3xl max-h-[88dvh] overflow-y-auto rounded-2xl border p-4 sm:p-5 space-y-4 shadow-2xl"
        style={{ backgroundColor: 'var(--bg-surface)', borderColor: 'var(--border-strong)' }}
      >
        <div className="flex items-start justify-between gap-3">
          <div>
            <h3 className="font-display text-base font-bold flex items-center gap-2" style={{ color: 'var(--text-primary)' }}>
              <Sparkles className="w-4 h-4" style={{ color: 'var(--accent)' }} />
              <span>Teach a tag</span>
            </h3>
            <p className="text-xs mt-1" style={{ color: 'var(--text-muted)' }}>
              Pick 10–20 example posts and name the tag. It trains on this device in seconds. Taught tags sort results already found — they cannot search a site for the new tag.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close teach a tag"
            className="p-1.5 rounded-lg hover:bg-[var(--bg-hover)]"
            style={{ color: 'var(--text-muted)' }}
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Name + Train */}
        <div className="flex flex-wrap items-center gap-2">
          <input
            type="text"
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder="Tag name (e.g. neon cyberpunk)"
            aria-label="Taught tag name"
            data-testid="teach-tag-name-input"
            className="flex-1 min-w-[200px] h-9 px-3 rounded-lg border bg-transparent text-xs outline-none focus:border-[var(--accent)]"
            style={{ borderColor: 'var(--border-strong)', color: 'var(--text-primary)' }}
          />
          <span className="text-xs font-mono-tabular" style={{ color: 'var(--text-secondary)' }}>
            Yes: {posIds.size} · No: {negIds.size}
          </span>
          <button
            type="button"
            disabled={busy}
            onClick={() => void handleTrain()}
            data-testid="teach-tag-train-btn"
            className="h-9 px-4 rounded-lg text-xs font-semibold inline-flex items-center gap-1.5 disabled:opacity-50"
            style={{ backgroundColor: 'var(--accent)', color: 'var(--accent-fg)' }}
          >
            <Plus className="w-3.5 h-3.5" />
            <span>{busy ? 'Training…' : editing ? 'Update tag' : 'Train tag'}</span>
          </button>
        </div>

        {error && (
          <p className="text-xs text-rose-400" role="alert" data-testid="teach-tag-error">
            {error}
          </p>
        )}
        {notice && (
          <p className="text-xs text-emerald-400" data-testid="teach-tag-notice">
            {notice}
          </p>
        )}

        {/* Existing taught tags */}
        {taughtList.length > 0 && (
          <div className="space-y-1.5 pt-2 border-t" style={{ borderColor: 'var(--border-subtle)' }}>
            <div className="text-[11px] font-semibold uppercase tracking-wide" style={{ color: 'var(--text-muted)' }}>
              Your taught tags ({taughtList.length})
            </div>
            <div className="flex flex-wrap gap-2">
              {taughtList.map((m) => (
                <div
                  key={m.id}
                  className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg border text-xs"
                  style={{ borderColor: 'var(--border-strong)', backgroundColor: 'var(--bg-elevated)', color: 'var(--text-primary)' }}
                >
                  {renamingId === m.id ? (
                    <>
                      <input
                        type="text"
                        value={renameDraft}
                        onChange={(e) => setRenameDraft(e.target.value)}
                        className="w-28 bg-transparent border-b outline-none text-xs"
                        style={{ borderColor: 'var(--accent)' }}
                        autoFocus
                      />
                      <button type="button" onClick={() => handleRenameSubmit(m.id)} aria-label="Save rename">
                        <Check className="w-3.5 h-3.5 text-emerald-400" />
                      </button>
                      <button type="button" onClick={() => setRenamingId(null)} aria-label="Cancel rename">
                        <X className="w-3.5 h-3.5" />
                      </button>
                    </>
                  ) : (
                    <>
                      <span className="font-medium">{m.name}</span>
                      <span className="text-[10.5px]" style={{ color: 'var(--text-muted)' }}>
                        ({m.positiveIds.length}+/{m.negativeIds.length}-)
                      </span>
                      <button
                        type="button"
                        onClick={() => {
                          setName(m.name);
                          setPosIds(new Set(m.positiveIds));
                          setNegIds(new Set(m.negativeIds));
                        }}
                        className="text-[10.5px] underline hover:opacity-80"
                        style={{ color: 'var(--accent)' }}
                      >
                        Correct
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setRenamingId(m.id);
                          setRenameDraft(m.name);
                        }}
                        className="text-[10.5px] underline hover:opacity-80"
                        style={{ color: 'var(--text-secondary)' }}
                      >
                        Rename
                      </button>
                      <button
                        type="button"
                        onClick={() => setTaughtList(deleteTaughtTag(m.id))}
                        aria-label={`Delete ${m.name}`}
                        className="hover:text-rose-400"
                      >
                        <Trash2 className="w-3 h-3" />
                      </button>
                    </>
                  )}
                </div>
              ))}
            </div>
          </div>
        )}

        {/* Example picker grid */}
        <div className="space-y-2 pt-2 border-t" style={{ borderColor: 'var(--border-subtle)' }}>
          <div className="text-xs font-medium" style={{ color: 'var(--text-secondary)' }}>
            Mark examples as Yes (matches) or No (does not match)
          </div>
          {pickPool.length === 0 ? (
            <p className="text-xs" style={{ color: 'var(--text-muted)' }}>
              Open a feed or More like this first so there are posts here to pick from.
            </p>
          ) : (
            <div className="grid grid-cols-3 sm:grid-cols-4 md:grid-cols-5 gap-2">
              {pickPool.map((p) => {
                const isYes = posIds.has(p.fullName);
                const isNo = negIds.has(p.fullName);
                const img = p.thumbnailUrl || p.video?.posterUrl || p.imageUrl;
                return (
                  <div
                    key={p.fullName}
                    className="rounded-lg border overflow-hidden flex flex-col"
                    style={{
                      borderColor: isYes ? '#34D399' : isNo ? '#F43F5E' : 'var(--border-subtle)',
                      backgroundColor: 'var(--bg-elevated)',
                    }}
                  >
                    <div className="aspect-square bg-black/30 overflow-hidden">
                      {img && <img src={img} alt="" className="w-full h-full object-cover" loading="lazy" />}
                    </div>
                    <div className="grid grid-cols-2 border-t text-[11px] font-semibold" style={{ borderColor: 'var(--border-subtle)' }}>
                      <button
                        type="button"
                        onClick={() => togglePost(p.fullName, 'yes')}
                        className="py-1 text-center transition-colors"
                        style={{
                          backgroundColor: isYes ? 'rgba(16,185,129,0.22)' : 'transparent',
                          color: isYes ? '#34D399' : 'var(--text-secondary)',
                        }}
                      >
                        Yes
                      </button>
                      <button
                        type="button"
                        onClick={() => togglePost(p.fullName, 'no')}
                        className="py-1 text-center border-l transition-colors"
                        style={{
                          borderColor: 'var(--border-subtle)',
                          backgroundColor: isNo ? 'rgba(244,63,94,0.22)' : 'transparent',
                          color: isNo ? '#FDA4AF' : 'var(--text-secondary)',
                        }}
                      >
                        No
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
