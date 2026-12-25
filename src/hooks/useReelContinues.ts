import { useEffect, useRef } from 'react';
import type { RedditPost } from '../core/types';
import { setReelSource } from '../store/viewerStore';

/** Lets the reel go on past the posts it was opened with, by reading on in the list behind it. */
export function useReelContinues(posts: RedditPost[], hasMore: boolean, loadMore?: () => Promise<void>) {
  const now = useRef({ posts, hasMore, loadMore });
  now.current = { posts, hasMore, loadMore };
  useEffect(() => {
    const source = () => now.current;
    setReelSource(source);
    return () => setReelSource(null, source);
  }, []);
}
