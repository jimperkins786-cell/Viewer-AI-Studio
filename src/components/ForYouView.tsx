import React, { useEffect, useMemo, useState } from 'react';
import {
  ArrowLeft,
  BookmarkPlus,
  CornerDownRight,
  Play,
  RefreshCw,
  Sparkles,
  ThumbsDown,
  ThumbsUp,
  Trash2,
} from 'lucide-react';
import { matchesPostFilter } from '../core/postFilter';
import { useScrollAnchorRestore } from '../core/useScrollAnchorRestore';
import { usePostFilter, usePublishFilterSource, useVideoFacts } from '../hooks/usePostFilter';
import { useViewerStore } from '../store/viewerStore';
import { ActiveFilterLine } from './FilterPanel';
import { ListPlaceholder, pageWidth, PostList } from './PostList';
import { AppLink } from './AppLink';
import { sectionPath } from '../core/appLinks';
import { SuggestControls } from './SuggestControls';

/** Suggestions made on this device: For You, More like this, Multi-seed, and Saved Mixes. */
export function ForYouView() {
  const {
    suggest,
    entities,
    settings,
    account,
    sweptReadIds,
    openSuggestions,
    refreshSuggestions,
    loadMoreSuggestions,
    navigateBack,
    openReel,
    setSection,
    goDeeperSuggestion,
    steerSuggestion,
    saveCurrentMix,
    openSavedMix,
    deleteSavedMix,
  } = useViewerStore();
  const { seed, seeds, loading, activeMixId, activeMixName } = suggest;
  const isSeedMode = seeds.length > 0 || Boolean(activeMixId);
  const savedMixes = settings.savedMixes || [];

  const [savingMix, setSavingMix] = useState(false);
  const [mixNameInput, setMixNameInput] = useState('');

  useEffect(() => {
    if (!loading && suggest.posts.length === 0 && !suggest.done && !isSeedMode) {
      openSuggestions(seed);
    }
    // Only when the page opens
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const { criteria, active } = usePostFilter();
  const all = useMemo(
    () =>
      suggest.posts
        .map((p) => entities[p.fullName] || p)
        .filter((p) => !p.hidden && !sweptReadIds.has(p.id)),
    [suggest.posts, entities, sweptReadIds],
  );
  const posts = useMemo(
    () => (active ? all.filter((p) => matchesPostFilter(p, criteria)) : all),
    [all, active, criteria],
  );
  usePublishFilterSource(all, posts.length);
  useVideoFacts(all);
  useScrollAnchorRestore([posts.length]);

  const title = activeMixName
    ? activeMixName
    : seeds.length > 1
      ? `More like these (${seeds.length})`
      : seed
        ? 'More like this'
        : 'For You';

  const openSaveMixForm = () => {
    const suggestedName =
      suggest.seedTags.length >= 2
        ? `${suggest.seedTags[0]} + ${suggest.seedTags[1]}`
        : seed?.title?.slice(0, 34) || 'Custom Mix';
    setMixNameInput(activeMixName || suggestedName);
    setSavingMix(true);
  };

  const handleConfirmSaveMix = (e: React.FormEvent) => {
    e.preventDefault();
    saveCurrentMix(mixNameInput.trim());
    setSavingMix(false);
  };

  return (
    <div
      className={`${pageWidth(settings.layoutMode)} mx-auto px-3 md:px-6 py-4 md:py-6 space-y-4 pb-24`}
      data-testid="for-you-view"
    >
      <header className="flex items-start justify-between gap-3">
        <div className="min-w-0 space-y-1">
          {isSeedMode && (
            <button
              type="button"
              onClick={() => navigateBack()}
              className="inline-flex items-center gap-1.5 text-xs font-semibold hover:underline"
              style={{ color: 'var(--accent)' }}
            >
              <ArrowLeft className="w-3.5 h-3.5" /> Back
            </button>
          )}
          <h2 className="font-display text-xl font-bold flex items-center gap-2" style={{ color: 'var(--text-primary)' }}>
            <Sparkles className="w-5 h-5 shrink-0" style={{ color: 'var(--accent)' }} />
            <span className="truncate">{title}</span>
          </h2>
          <p className="text-xs leading-relaxed line-clamp-2" style={{ color: 'var(--text-muted)' }}>
            {activeMixName
              ? `Saved refreshing feed · ${suggest.seedTags.slice(0, 5).join(' · ') || 'Custom mix'}`
              : seeds.length > 1
                ? seeds.map((s) => s.title).slice(0, 3).join(' · ')
                : seed
                  ? seed.title
                  : suggest.basedOn > 0
                    ? `From ${suggest.basedOn} posts you saved, upvoted or watched again. ${suggest.likes.slice(0, 7).join(' · ')}`
                    : loading
                      ? 'Looking at what you save, upvote and watch again. This stays on your device.'
                      : 'Save, upvote or rewatch a few posts and this page will follow your taste.'}
          </p>
        </div>
        <div className="flex items-center gap-1.5 shrink-0">
          {isSeedMode && (
            <button
              type="button"
              onClick={openSaveMixForm}
              data-testid="save-mix-btn"
              title="Save this mix as a refreshing feed"
              className="h-9 px-2.5 rounded-lg border text-xs font-semibold flex items-center gap-1.5 hover:bg-[var(--bg-hover)]"
              style={{ borderColor: 'var(--border-strong)', color: 'var(--text-primary)' }}
            >
              <BookmarkPlus className="w-3.5 h-3.5" />
              <span className="hidden sm:inline">Save mix</span>
            </button>
          )}
          <button
            type="button"
            onClick={() => void refreshSuggestions()}
            disabled={loading}
            aria-label="Show other suggestions"
            title="Show other suggestions"
            className="w-9 h-9 rounded-lg border flex items-center justify-center hover:bg-[var(--bg-hover)] disabled:opacity-50"
            style={{ borderColor: 'var(--border-strong)', color: 'var(--text-secondary)' }}
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
          </button>
          {posts.length > 0 && (
            <button
              type="button"
              onClick={() => openReel(posts, 0, title)}
              className="h-9 px-3 rounded-lg text-xs font-semibold flex items-center gap-1.5"
              style={{ backgroundColor: 'var(--accent)', color: 'var(--accent-fg)' }}
            >
              <Play className="w-3.5 h-3.5 fill-current" /> Reel
            </button>
          )}
        </div>
      </header>

      {/* Inline Save Mix form */}
      {savingMix && (
        <form
          data-testid="save-mix-form"
          onSubmit={handleConfirmSaveMix}
          className="p-3 rounded-xl border flex flex-wrap items-center gap-2"
          style={{ backgroundColor: 'var(--bg-surface)', borderColor: 'var(--border-strong)' }}
        >
          <input
            type="text"
            value={mixNameInput}
            onChange={(e) => setMixNameInput(e.target.value)}
            placeholder="Mix name (e.g. Amateur POV)"
            aria-label="Saved mix name"
            autoFocus
            className="flex-1 min-w-[180px] h-9 px-3 rounded-lg border bg-transparent text-xs outline-none focus:border-[var(--accent)]"
            style={{ borderColor: 'var(--border-strong)', color: 'var(--text-primary)' }}
          />
          <button
            type="submit"
            data-testid="save-mix-confirm"
            className="h-9 px-3.5 rounded-lg text-xs font-semibold"
            style={{ backgroundColor: 'var(--accent)', color: 'var(--accent-fg)' }}
          >
            Save feed
          </button>
          <button
            type="button"
            onClick={() => setSavingMix(false)}
            className="h-9 px-3 rounded-lg border text-xs font-medium hover:bg-[var(--bg-hover)]"
            style={{ borderColor: 'var(--border-strong)', color: 'var(--text-secondary)' }}
          >
            Cancel
          </button>
        </form>
      )}

      {/* Saved Mixes quick strip on For You page */}
      {!isSeedMode && savedMixes.length > 0 && (
        <div
          data-testid="saved-mixes-strip"
          className="flex items-center gap-2 overflow-x-auto no-scrollbar py-0.5"
        >
          <span className="text-[11px] font-semibold uppercase tracking-wide shrink-0" style={{ color: 'var(--text-muted)' }}>
            Saved mixes:
          </span>
          {savedMixes.map((mix) => (
            <div
              key={mix.id}
              className="inline-flex items-center rounded-lg border shrink-0 overflow-hidden"
              style={{ backgroundColor: 'var(--bg-surface)', borderColor: 'var(--border-subtle)' }}
            >
              <button
                type="button"
                onClick={() => openSavedMix(mix.id)}
                className="px-2.5 py-1.5 text-xs font-medium hover:bg-[var(--bg-hover)] flex items-center gap-1.5"
                style={{ color: 'var(--text-primary)' }}
              >
                <Sparkles className="w-3 h-3" style={{ color: 'var(--accent)' }} />
                <span>{mix.name}</span>
              </button>
              <button
                type="button"
                onClick={() => deleteSavedMix(mix.id)}
                aria-label={`Remove saved mix ${mix.name}`}
                className="px-1.5 py-1.5 hover:bg-[var(--bg-hover)]"
                style={{ color: 'var(--text-muted)' }}
              >
                <Trash2 className="w-3 h-3" />
              </button>
            </div>
          ))}
        </div>
      )}

      {/* Steering controls for More like this / Multi-seed / Saved Mix */}
      {isSeedMode && <SuggestControls />}

      <ActiveFilterLine />

      {posts.length === 0 && loading ? (
        <ListPlaceholder />
      ) : posts.length === 0 ? (
        <div
          className="p-10 rounded-2xl border text-center space-y-3"
          style={{ backgroundColor: 'var(--bg-surface)', borderColor: 'var(--border-subtle)' }}
        >
          <p className="text-sm font-medium" style={{ color: 'var(--text-primary)' }}>
            {active && all.length > 0
              ? 'No suggestions match your filter'
              : isSeedMode
                ? 'No loaded clips match these exact options yet'
                : 'Nothing found right now'}
          </p>
          <p className="text-xs" style={{ color: 'var(--text-muted)' }}>
            {!account.connected && !isSeedMode
              ? 'Connect your Reddit account so your saved and upvoted posts can be used.'
              : isSeedMode
                ? 'Try loosening a tag rule, sliding toward Adventurous, or tapping Refresh.'
                : 'Try again in a moment, or refresh for other places to look.'}
          </p>
          {!account.connected && !isSeedMode && (
            <AppLink
              to={sectionPath('account')}
              onClick={() => setSection('account')}
              className="inline-block px-4 py-2 rounded-lg text-xs font-semibold"
              style={{ backgroundColor: 'var(--accent)', color: 'var(--accent-fg)' }}
            >
              Connect Reddit account
            </AppLink>
          )}
        </div>
      ) : (
        <PostList
          posts={posts}
          title={title}
          listKey={`foryou:${activeMixId || seed?.fullName || ''}`}
          hasMore={!suggest.done}
          loadingMore={suggest.loadingMore}
          onLoadMore={loadMoreSuggestions}
          note={(post) => {
            const reason = suggest.reasons[post.fullName];
            const liked = suggest.feedback.likedIds.includes(post.fullName);
            if (!reason && !isSeedMode) return null;
            return (
              <div className="px-1 pb-1.5 flex items-center justify-between gap-2 text-[11.5px]">
                <p className="truncate min-w-0" style={{ color: 'var(--text-muted)' }}>
                  {reason || 'Suggested match'}
                </p>
                {isSeedMode && (
                  <div className="flex items-center gap-1 shrink-0">
                    <button
                      type="button"
                      data-testid={`steer-more-${post.id}`}
                      onClick={() => steerSuggestion(post, 'more')}
                      title="More like this result"
                      aria-label={`More like ${post.title}`}
                      className="h-6 px-2 rounded-md border inline-flex items-center gap-1 text-[11px] font-medium hover:bg-[var(--bg-hover)]"
                      style={
                        liked
                          ? { borderColor: 'rgba(16, 185, 129, 0.6)', color: '#34D399' }
                          : { borderColor: 'var(--border-subtle)', color: 'var(--text-secondary)' }
                      }
                    >
                      <ThumbsUp className="w-3 h-3" />
                      <span className="hidden sm:inline">More</span>
                    </button>
                    <button
                      type="button"
                      data-testid={`steer-less-${post.id}`}
                      onClick={() => steerSuggestion(post, 'less')}
                      title="Less like this result"
                      aria-label={`Less like ${post.title}`}
                      className="h-6 px-2 rounded-md border inline-flex items-center gap-1 text-[11px] font-medium hover:bg-[var(--bg-hover)]"
                      style={{ borderColor: 'var(--border-subtle)', color: 'var(--text-secondary)' }}
                    >
                      <ThumbsDown className="w-3 h-3" />
                      <span className="hidden sm:inline">Less</span>
                    </button>
                    <button
                      type="button"
                      data-testid={`go-deeper-${post.id}`}
                      onClick={() => goDeeperSuggestion(post)}
                      title="Use this clip as the new starting point"
                      aria-label={`Go deeper from ${post.title}`}
                      className="h-6 px-2 rounded-md border inline-flex items-center gap-1 text-[11px] font-semibold hover:bg-[var(--bg-hover)]"
                      style={{ borderColor: 'var(--border-subtle)', color: 'var(--accent)' }}
                    >
                      <CornerDownRight className="w-3 h-3" />
                      <span>Deeper</span>
                    </button>
                  </div>
                )}
              </div>
            );
          }}
        />
      )}
    </div>
  );
}
