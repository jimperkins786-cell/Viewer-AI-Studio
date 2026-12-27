import { isNativeCapacitor, resolveDirectMediaUrl } from './apiClient';
import type { RedditPost } from './types';

const extensionOf = (url: string, fallback: string) =>
  /\.(mp4|webm|png|gif|webp|jpe?g)(?:$|\?)/i.exec(url)?.[1].toLowerCase().replace('jpeg', 'jpg') || fallback;

/** Every file of a post, with the name it gets on disk. */
export function filesOfPost(post: RedditPost): Array<{ url: string; name: string }> {
  const base = `${post.origin || post.subreddit}_${post.id}`;
  if (post.video?.mp4Url) return [{ url: post.video.mp4Url, name: `${base}.${extensionOf(post.video.mp4Url, 'mp4')}` }];
  if (post.gallery && post.gallery.length > 0) {
    return post.gallery.map((g, i) => {
      const url = g.mp4Url || g.originalUrl || g.url;
      return { url, name: `${base}_${String(i + 1).padStart(2, '0')}.${extensionOf(url, g.mp4Url ? 'mp4' : 'jpg')}` };
    });
  }
  const url = post.originalImageUrl || post.imageUrl;
  return url ? [{ url, name: `${base}.${extensionOf(url, 'jpg')}` }] : [];
}

export async function downloadFile(url: string, name: string): Promise<void> {
  const a = document.createElement('a');
  a.download = name;
  // Our own copies and drawn pictures are here already
  if (/^(data:|blob:|\/api\/kept\/)/.test(url)) a.href = url;
  else if (isNativeCapacitor()) {
    a.removeAttribute('download');
    a.href = (await resolveDirectMediaUrl(url)) || url;
    a.target = '_blank';
    a.rel = 'noopener noreferrer';
  } else a.href = `/api/download-media?url=${encodeURIComponent(url)}&filename=${encodeURIComponent(name)}`;
  document.body.appendChild(a);
  a.click();
  a.remove();
}
