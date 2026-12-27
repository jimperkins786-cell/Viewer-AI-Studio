import React, { useMemo } from 'react';
import { userPath, subPath } from '../core/appLinks';
import { excerptOf } from '../core/commentSearch';
import { formatRelativeAge } from '../core/ranking';
import { parseSearch } from '../core/smartSearch';
import type { FoundComment } from '../core/types';
import { useViewerStore } from '../store/viewerStore';
import { AppLink } from './AppLink';

/** Comments that fit a search. A click opens the discussion at that comment. */
export function FoundComments({ comments, query }: { comments: FoundComment[]; query: string }) {
  const { openFoundComment, openSubreddit, openUserProfile } = useViewerStore();
  const parsed = useMemo(() => parseSearch(query), [query]);
  return (
    <div className="space-y-3">
      {comments.map((c, i) => (
        <article
          key={c.fullName}
          data-comment-index={i}
          data-testid="found-comment"
          onClick={() => void openFoundComment(c)}
          className="p-4 rounded-xl border space-y-1.5 cursor-pointer transition-colors hover:bg-[var(--bg-hover)]"
          style={{ backgroundColor: 'var(--bg-surface)', borderColor: 'var(--border-subtle)', contentVisibility: 'auto', containIntrinsicSize: 'auto 130px' }}
        >
          <div className="flex items-center gap-1.5 flex-wrap text-xs" style={{ color: 'var(--text-muted)' }}>
            <AppLink
              to={userPath(c.author)}
              onClick={(e) => {
                e.stopPropagation();
                openUserProfile(c.author);
              }}
              className="font-semibold hover:underline"
              style={{ color: 'var(--text-primary)' }}
            >
              u/{c.author}
            </AppLink>
            <span aria-hidden="true">·</span>
            <AppLink
              to={subPath(c.subreddit)}
              onClick={(e) => {
                e.stopPropagation();
                openSubreddit(c.subreddit, { fromSearch: true });
              }}
              className="hover:underline"
              style={{ color: 'var(--accent)' }}
            >
              r/{c.subreddit}
            </AppLink>
            <span aria-hidden="true">·</span>
            <span>{formatRelativeAge(c.createdUtc)}</span>
            <span aria-hidden="true">·</span>
            <span className="font-mono-tabular">{c.score.toLocaleString()} pts</span>
          </div>
          <p className="text-sm leading-relaxed break-words" style={{ color: 'var(--text-primary)' }}>
            {excerptOf(c.body, parsed).map((x, k) =>
              x.hit ? (
                <mark key={k} className="rounded px-0.5" style={{ backgroundColor: 'var(--accent-soft)', color: 'var(--accent)' }}>
                  {x.text}
                </mark>
              ) : (
                x.text
              ),
            )}
          </p>
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              void openFoundComment(c);
            }}
            className="block max-w-full text-left text-xs truncate hover:underline"
            style={{ color: 'var(--text-secondary)' }}
          >
            on “{c.postTitle}”
          </button>
        </article>
      ))}
    </div>
  );
}
