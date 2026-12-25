import type { RedditPost } from './types';

/**
 * What Reddit does not say about RedGIFs videos: how long they are, whether they have sound and who made
 * them. RedGIFs says it when a video is looked up, and it is kept on this device so it is asked only once.
 */
export interface VideoFacts {
  duration: number;
  hasAudio: boolean;
  /** RedGIFs account that uploaded it. */
  user: string;
  tags?: string[];
  niches?: string[];
  views?: number;
}

const STORAGE_KEY = 'viewer_video_facts_v1';
const MAX_FACTS = 6000;

let facts: Map<string, VideoFacts> | null = null;
let saving = true;
/** In a private session what is looked up is kept in memory only. */
export function saveVideoFacts(on: boolean): void {
  saving = on;
}
let saveTimer: ReturnType<typeof setTimeout> | null = null;

type StoredFactRow = [string, number, number, string, string[]?, string[]?, number?];

function load(): Map<string, VideoFacts> {
  if (facts) return facts;
  facts = new Map();
  try {
    const raw = typeof localStorage === 'undefined' ? null : localStorage.getItem(STORAGE_KEY);
    for (const row of raw ? (JSON.parse(raw) as StoredFactRow[]) : []) {
      const [id, duration, audio, user, tags, niches, views] = row;
      facts.set(id, {
        duration,
        hasAudio: audio === 1,
        user,
        ...(Array.isArray(tags) && tags.length > 0 ? { tags } : {}),
        ...(Array.isArray(niches) && niches.length > 0 ? { niches } : {}),
        ...(typeof views === 'number' ? { views } : {}),
      });
    }
  } catch {
    // Starts empty; everything can be looked up again
  }
  return facts;
}

export function rememberVideoFacts(redgifsId: string, value: VideoFacts): void {
  const map = load();
  const id = redgifsId.toLowerCase();
  const existing = map.get(id);
  const merged: VideoFacts = {
    duration: value.duration || existing?.duration || 0,
    hasAudio: value.hasAudio ?? existing?.hasAudio ?? false,
    user: value.user || existing?.user || '',
    tags: value.tags?.length ? value.tags.slice(0, 14) : existing?.tags,
    niches: value.niches?.length ? value.niches.slice(0, 6) : existing?.niches,
    views: value.views ?? existing?.views,
  };
  map.delete(id);
  map.set(id, merged);
  while (map.size > MAX_FACTS) map.delete(map.keys().next().value as string);
  if (!saving || saveTimer || typeof localStorage === 'undefined') return;
  saveTimer = setTimeout(() => {
    saveTimer = null;
    try {
      localStorage.setItem(
        STORAGE_KEY,
        JSON.stringify(
          Array.from(map, ([k, f]): StoredFactRow => [
            k,
            Math.round(f.duration * 10) / 10,
            f.hasAudio ? 1 : 0,
            f.user,
            f.tags,
            f.niches,
            f.views,
          ]),
        ),
      );
    } catch {
      // No room: kept for this session only
    }
  }, 2000);
}

export function clearVideoFacts(): void {
  facts = new Map();
  if (typeof localStorage !== 'undefined') localStorage.removeItem(STORAGE_KEY);
}

export function factsOfVideo(redgifsId: string | undefined): VideoFacts | undefined {
  return redgifsId ? load().get(redgifsId.toLowerCase()) : undefined;
}

/** True when the length or sound of this post is not known yet but can be looked up. */
export function lacksVideoFacts(post: RedditPost): boolean {
  return Boolean(post.video?.redgifsId && !post.video.duration && !factsOfVideo(post.video.redgifsId));
}

/** Length in seconds, or null when there is none or it is not known. */
export function videoLength(post: RedditPost): number | null {
  const sec = post.video?.duration || factsOfVideo(post.video?.redgifsId)?.duration;
  return typeof sec === 'number' && sec > 0 ? sec : null;
}

export function hasSound(post: RedditPost): boolean {
  if (post.mediaKind === 'embed') return true;
  if (post.mediaKind !== 'video' || !post.video) return false;
  return factsOfVideo(post.video.redgifsId)?.hasAudio ?? Boolean(post.video.hasAudio);
}
