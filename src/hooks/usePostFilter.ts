import { useEffect, useMemo } from 'react';
import { countActivePostFilters, type PostFilterCriteria } from '../core/postFilter';
import type { RedditPost } from '../core/types';
import { useViewerStore } from '../store/viewerStore';

/** The filter chosen in the filter panel. It applies to every list of posts in the app. */
export function usePostFilter(): {
  criteria: PostFilterCriteria;
  active: boolean;
  activeCount: number;
  groupByFlair: boolean;
} {
  const {
    inlineQuery,
    excludeWords,
    mediaFilter,
    mediaTypes,
    minScore,
    hasSoundOnly,
    durationFilter,
    nsfwFilter,
    activeFlairFilters,
    excludedFlairFilters,
    groupByFlair,
    videoFactsVersion,
  } = useViewerStore();
  const facts = hasSoundOnly || durationFilter !== 'all' ? videoFactsVersion : 0;
  return useMemo(() => {
    const criteria: PostFilterCriteria = {
      includeWords: inlineQuery,
      excludeWords,
      mediaFilter,
      mediaTypes,
      minScore,
      hasSoundOnly,
      durationFilter,
      nsfwFilter,
      flairs: activeFlairFilters,
      excludedFlairs: excludedFlairFilters,
    };
    const activeCount = countActivePostFilters(criteria);
    return { criteria, active: activeCount > 0, activeCount, groupByFlair };
  }, [
    inlineQuery,
    excludeWords,
    mediaFilter,
    mediaTypes,
    minScore,
    hasSoundOnly,
    durationFilter,
    nsfwFilter,
    activeFlairFilters,
    excludedFlairFilters,
    groupByFlair,
    facts,
  ]);
}

/** Tells the filter panel what the list on screen holds, for its flairs and match count. */
export function usePublishFilterSource(posts: RedditPost[], matching: number) {
  useEffect(() => {
    useViewerStore.setState({ filterSource: { posts, matching } });
    return () => useViewerStore.setState({ filterSource: null });
  }, [posts, matching]);
}

/** Looks up the length and sound of these videos while a filter (or a folder's rule) asks for them. */
export function useVideoFacts(posts: RedditPost[], wanted = false) {
  const { hasSoundOnly, durationFilter, learnVideoFacts } = useViewerStore();
  const needed = wanted || hasSoundOnly || durationFilter !== 'all';
  useEffect(() => {
    if (needed) void learnVideoFacts(posts);
  }, [needed, posts, learnVideoFacts]);
}
