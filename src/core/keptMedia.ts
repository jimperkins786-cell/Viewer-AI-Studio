import type { RedditPost } from './types';
import { extractRedditVideoId } from './mediaResolver';

/** One file that belongs to a kept post. */
export interface KeptFile {
  /** video, audio, poster, image, or g0, g1… for the pictures of a gallery. */
  name: string;
  type: string;
  bytes: number;
}

/** A saved post with its own copy of the media, so it still plays once the original is deleted. */
export interface KeptItem {
  id: string;
  post: RedditPost;
  files: KeptFile[];
  bytes: number;
  at: number;
  /** Set when the post is no longer saved. The copy goes a day later, so a slip can be undone. */
  dropAt?: number;
}

export interface WantedFile {
  name: string;
  url: string;
  /** Without this one the copy is of no use. */
  needed: boolean;
}

export const DROP_AFTER_MS = 24 * 60 * 60_000;
export const KEPT_ID = /^t3_[a-z0-9]{1,16}$/i;
export const KEPT_NAME = /^(video|audio|poster|image|g\d{1,3})$/;

/** What has to be copied to show this post without Reddit. Empty when it has no media of its own. */
export function mediaToKeep(post: RedditPost): WantedFile[] {
  if (post.origin || !KEPT_ID.test(post.fullName)) return [];
  const out: WantedFile[] = [];
  const add = (name: string, url: string | undefined, needed: boolean) => {
    if (url && /^(https:\/\/|\/api\/(redgifs-video|streamable-video|reddit-audio)\/)/.test(url)) out.push({ name, url, needed });
  };
  if (post.video?.mp4Url) {
    const { video } = post;
    add('video', video.mp4Url, true);
    const redditId = extractRedditVideoId(video.mp4Url!);
    if (redditId && !video.isGif) add('audio', `/api/reddit-audio/${redditId}`, false);
    add('poster', video.posterUrl || post.imageUrl || post.thumbnailUrl, false);
  } else if (post.gallery && post.gallery.length > 0) {
    post.gallery.slice(0, 200).forEach((item, i) => add(`g${i}`, item.mp4Url || item.originalUrl || item.url, true));
  } else if (post.mediaKind === 'image' || post.mediaKind === 'gif') {
    add('image', post.originalImageUrl || post.imageUrl, true);
  }
  return out.some((f) => f.needed) ? out : [];
}

const blank = (s: string) => /^\[(deleted|removed)[^\]]*\]$/i.test(s.trim());

/** Whether Reddit no longer has what was saved. */
export function isGone(now: RedditPost, kept: RedditPost): boolean {
  if (blank(now.title) || (blank(now.author) && !blank(kept.author))) return true;
  const hadMedia = Boolean(kept.video || kept.gallery || kept.imageUrl);
  return hadMedia && !now.video && !now.gallery && !now.embed && !now.imageUrl;
}

export interface KeptView {
  post: RedditPost;
  gone: boolean;
}

/** The post as it is on Reddit now, with its media (and lost title or author) taken from the copy. */
export function withKept(post: RedditPost, item: KeptItem, urlOf: (name: string) => string | undefined): KeptView {
  const kept = item.post;
  const gone = isGone(post, kept);
  const poster = urlOf('poster');
  const next: RedditPost = {
    ...post,
    title: blank(post.title) ? kept.title : post.title,
    author: blank(post.author) ? kept.author : post.author,
    ...(gone ? { selftext: kept.selftext, flairText: post.flairText || kept.flairText, over18: post.over18 || kept.over18 } : {}),
    url: gone ? kept.url : post.url,
    domain: gone ? kept.domain : post.domain,
    isComic: kept.isComic,
    mediaKind: kept.mediaKind,
    imageWidth: kept.imageWidth,
    imageHeight: kept.imageHeight,
  };
  const picture = (src: string | undefined) => {
    next.imageUrl = src;
    next.originalImageUrl = src;
    next.thumbnailUrl = src;
    next.imageVariants = undefined;
  };
  if (kept.video && urlOf('video')) {
    const audio = urlOf('audio');
    next.gallery = undefined;
    next.embed = undefined;
    next.video = {
      ...kept.video,
      mp4Url: urlOf('video'),
      sdMp4Url: undefined,
      hlsUrl: undefined,
      dashUrl: undefined,
      redgifsId: undefined,
      embedFallbackUrl: undefined,
      gifFallbackUrl: undefined,
      audioUrl: audio,
      audioCandidates: audio ? [audio] : [],
      posterUrl: poster,
    };
    picture(poster);
  } else if (kept.gallery) {
    next.video = undefined;
    next.gallery = kept.gallery.map((g, i) => {
      const src = urlOf(`g${i}`);
      if (!src) return g;
      return g.mp4Url ? { ...g, mp4Url: src, lowUrl: undefined } : { ...g, url: src, originalUrl: src, lowUrl: undefined };
    });
    picture(next.gallery.find((g) => !g.mp4Url)?.url || kept.thumbnailUrl);
  } else if (urlOf('image')) {
    next.video = undefined;
    picture(urlOf('image'));
  } else {
    return { post, gone };
  }
  return { post: next, gone };
}

export function formatBytes(n: number): string {
  if (n >= 1024 ** 3) return `${(n / 1024 ** 3).toFixed(1)} GB`;
  if (n >= 1024 ** 2) return `${Math.round(n / 1024 ** 2)} MB`;
  return `${Math.max(0, Math.round(n / 1024))} KB`;
}
