import React, { useMemo, useState } from 'react';
import { ChevronDown, ChevronRight, Filter, Minus } from 'lucide-react';
import { groupPostsByFlair } from '../core/flairs';
import type { RedditPost } from '../core/types';
import { useViewerStore } from '../store/viewerStore';

interface FlairGroupedSectionsProps<T extends RedditPost> {
  posts: T[];
  renderGroupPosts: (groupPosts: T[], groupKey: string) => React.ReactNode;
}

/**
 * Renders any list of posts partitioned into collapsible flair sections
 * with quick "Only this flair" and "Exclude flair" actions.
 */
export function FlairGroupedSections<T extends RedditPost>({
  posts,
  renderGroupPosts,
}: FlairGroupedSectionsProps<T>) {
  const { setFlairFilters, toggleExcludeFlairFilter } = useViewerStore();
  const [collapsed, setCollapsed] = useState<Record<string, boolean>>({});

  const groups = useMemo(() => groupPostsByFlair(posts), [posts]);

  const toggleCollapse = (key: string) => {
    setCollapsed((prev) => ({ ...prev, [key]: !prev[key] }));
  };

  return (
    <div className="space-y-5" data-testid="flair-grouped-sections">
      {groups.map((group) => {
        const isCollapsed = Boolean(collapsed[group.key]);
        const isUnflaired = group.key === '__unflaired__';
        const rawFlair = group.posts[0]?.flairText || group.label;
        return (
          <section key={group.key} className="space-y-3" aria-label={`Flair group ${group.label}`}>
            <div
              className="px-3 py-2 rounded-xl border flex items-center justify-between gap-2"
              style={{
                backgroundColor: 'var(--bg-surface)',
                borderColor: 'var(--border-subtle)',
              }}
            >
              <button
                type="button"
                onClick={() => toggleCollapse(group.key)}
                aria-expanded={!isCollapsed}
                className="flex items-center gap-2 min-w-0 flex-1 text-left"
              >
                {isCollapsed ? (
                  <ChevronRight className="w-4 h-4 shrink-0" style={{ color: 'var(--text-muted)' }} />
                ) : (
                  <ChevronDown className="w-4 h-4 shrink-0" style={{ color: 'var(--accent)' }} />
                )}
                <span
                  className="text-xs sm:text-sm font-semibold truncate"
                  style={{ color: isUnflaired ? 'var(--text-secondary)' : 'var(--text-primary)' }}
                >
                  {group.label}
                </span>
                <span
                  className="font-mono-tabular text-[11px] px-1.5 py-0.5 rounded shrink-0"
                  style={{
                    backgroundColor: 'var(--bg-elevated)',
                    color: 'var(--text-muted)',
                  }}
                >
                  {group.posts.length}
                </span>
              </button>

              {!isUnflaired && (
                <div className="flex items-center gap-1 shrink-0">
                  <button
                    type="button"
                    onClick={() => setFlairFilters([rawFlair])}
                    title={`Show only "${group.label}"`}
                    className="px-2 py-1 rounded-lg border text-[11px] font-medium inline-flex items-center gap-1 hover:bg-[var(--bg-hover)]"
                    style={{
                      borderColor: 'var(--border-subtle)',
                      color: 'var(--text-secondary)',
                    }}
                  >
                    <Filter className="w-3 h-3" />
                    <span className="hidden sm:inline">Only</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => toggleExcludeFlairFilter(rawFlair)}
                    title={`Exclude "${group.label}"`}
                    className="px-2 py-1 rounded-lg border text-[11px] font-medium inline-flex items-center gap-1 hover:bg-red-500/15 hover:text-red-400"
                    style={{
                      borderColor: 'var(--border-subtle)',
                      color: 'var(--text-muted)',
                    }}
                  >
                    <Minus className="w-3 h-3" />
                    <span className="hidden sm:inline">Exclude</span>
                  </button>
                </div>
              )}
            </div>

            {!isCollapsed && renderGroupPosts(group.posts, group.key)}
          </section>
        );
      })}
    </div>
  );
}
