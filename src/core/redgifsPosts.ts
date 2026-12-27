import type { RedditPost } from './types';
import { rememberVideoFacts } from './videoFacts';

/** What RedGIFs says about one of its videos or pictures. */
export interface RedgifsItem {
  id: string;
  createDate: number;
  duration?: number;
  hasAudio?: boolean;
  width?: number;
  height?: number;
  likes?: number;
  views?: number;
  tags?: string[];
  niches?: string[];
  /** 1 is a video, 2 a picture. */
  type?: number;
  userName: string;
  description?: string;
  urls: { hd?: string; sd?: string; poster?: string; thumbnail?: string };
}

export interface RedgifsPage {
  items: RedgifsItem[];
  page: number;
  pages: number;
  total: number;
}

export interface RedgifsSearchParams {
  tags?: string[];
  niche?: string;
  searchText?: string;
  order?: 'trending' | 'top' | 'new' | 'best';
  count?: number;
  page?: number;
  type?: 'g' | 'i';
}

export function redgifsUserUrl(username: string, page: number, order: 'new' | 'top'): string {
  const qs = new URLSearchParams({ order, count: '60', page: String(page) });
  return `https://api.redgifs.com/v2/users/${encodeURIComponent(username.toLowerCase())}/search?${qs}`;
}

export function redgifsSearchUrl(params: RedgifsSearchParams): string {
  const count = Math.max(10, Math.min(80, params.count || 40));
  const page = Math.max(1, Math.min(20, params.page || 1));
  const order = params.order || 'best';
  const qs = new URLSearchParams({
    order,
    count: String(count),
    page: String(page),
  });
  if (params.type === 'g' || params.type === 'i') {
    qs.set('type', params.type);
  }
  // RedGIFs refuses a search with an order it does not know, and niches know other ones than tags
  const byNiche = Boolean(params.niche && /^[a-z0-9_-]{2,60}$/i.test(params.niche));
  qs.set('order', (byNiche ? { best: 'best', top: 'top', new: 'latest', trending: 'hot' } : { best: 'score', top: 'top', new: 'latest', trending: 'trending' })[order]);
  if (params.niche && byNiche) {
    return `https://api.redgifs.com/v2/niches/${encodeURIComponent(params.niche.toLowerCase())}/gifs?${qs}`;
  }
  const cleanTags = (params.tags || [])
    .map((t) => t.trim())
    .filter(Boolean)
    .slice(0, 4);
  if (cleanTags.length > 0) {
    qs.set('tags', cleanTags.join(','));
  }
  if (params.searchText?.trim()) {
    qs.set('search_text', params.searchText.trim().slice(0, 80));
  }
  return `https://api.redgifs.com/v2/gifs/search?${qs}`;
}

/** Keeps only what the app uses, so the answer stays small. */
export function readRedgifsPage(json: unknown): RedgifsPage {
  const j = (json || {}) as { gifs?: RedgifsItem[]; page?: number; pages?: number; total?: number };
  return {
    items: (Array.isArray(j.gifs) ? j.gifs : [])
      .filter((g) => g?.id && g.urls && (g.urls.hd || g.urls.sd))
      .map((g) => ({
        id: String(g.id).toLowerCase(),
        createDate: Number(g.createDate) || 0,
        duration: g.duration || undefined,
        hasAudio: Boolean(g.hasAudio),
        width: g.width,
        height: g.height,
        likes: g.likes,
        views: typeof g.views === 'number' ? g.views : undefined,
        tags: (g.tags || []).slice(0, 16),
        niches: (g.niches || []).slice(0, 8),
        type: g.type,
        userName: String(g.userName || ''),
        description: g.description || undefined,
        urls: { hd: g.urls.hd, sd: g.urls.sd, poster: g.urls.poster, thumbnail: g.urls.thumbnail },
      })),
    page: j.page || 1,
    pages: j.pages || 1,
    total: j.total || 0,
  };
}

/** A RedGIFs video in the shape of a Reddit post, so every list, filter and the reel can show it. */
export function redgifsToPost(item: RedgifsItem, author: string, native: boolean): RedditPost {
  const url = `https://www.redgifs.com/watch/${item.id}`;
  const picture = item.type === 2;
  const poster = item.urls.poster || item.urls.thumbnail;
  if (!picture && (item.duration || (item.tags && item.tags.length > 0))) {
    rememberVideoFacts(item.id, {
      duration: item.duration || 0,
      hasAudio: Boolean(item.hasAudio),
      user: item.userName,
      tags: item.tags,
      niches: item.niches,
      views: item.views,
    });
  }
  const title = item.description?.trim().split('\n')[0].slice(0, 200) || (item.tags || []).slice(0, 6).join(', ') || 'RedGIFs video';
  return {
    id: `rg_${item.id}`,
    fullName: `rg_${item.id}`,
    origin: 'redgifs',
    subreddit: 'RedGIFs',
    subredditPrefixed: 'RedGIFs',
    author: author || item.userName || 'RedGIFs',
    title,
    selftext: '',
    url,
    permalink: '',
    domain: 'redgifs.com',
    createdUtc: item.createDate,
    score: item.likes || 0,
    upvoteRatio: 1,
    numComments: 0,
    likes: 0,
    saved: false,
    hidden: false,
    over18: true,
    spoiler: false,
    stickied: false,
    mediaKind: picture ? 'image' : 'video',
    thumbnailUrl: item.urls.thumbnail || poster,
    imageUrl: picture ? item.urls.hd || item.urls.sd : poster,
    imageWidth: item.width,
    imageHeight: item.height,
    redgifsTags: item.tags,
    redgifsNiches: item.niches,
    redgifsViews: item.views,
    ...(picture
      ? {}
      : {
          video: {
            redgifsId: item.id,
            mp4Url: native ? undefined : `/api/redgifs-video/${item.id}`,
            embedFallbackUrl: `https://www.redgifs.com/ifr/${item.id}`,
            posterUrl: poster,
            sourceUrl: url,
            hasAudio: Boolean(item.hasAudio),
            isGif: false,
            width: item.width,
            height: item.height,
            duration: item.duration,
          },
        }),
    isComic: false,
  };
}

/** Reddit and RedGIFs together, newest first. A video that is in a Reddit post is not shown a second time. */
export function mergeCreatorPosts(reddit: RedditPost[], redgifs: RedditPost[], byDate: boolean): RedditPost[] {
  const onReddit = new Set(reddit.map((p) => p.video?.redgifsId?.toLowerCase()).filter(Boolean));
  const seen = new Set<string>();
  const list = [...reddit, ...redgifs.filter((p) => !onReddit.has(p.id.slice(3)))].filter(
    (p) => !seen.has(p.fullName) && Boolean(seen.add(p.fullName)),
  );
  return byDate ? list.sort((a, b) => b.createdUtc - a.createdUtc) : list;
}

/** The RedGIFs account behind someone's Reddit posts: the one most of their RedGIFs links come from. */
export function likelyRedgifsUser(uploaders: Array<string | undefined>): string | null {
  const counts = new Map<string, number>();
  for (const u of uploaders) if (u) counts.set(u.toLowerCase(), (counts.get(u.toLowerCase()) || 0) + 1);
  const [best, second] = Array.from(counts).sort((a, b) => b[1] - a[1]);
  if (!best) return null;
  const total = Array.from(counts.values()).reduce((a, b) => a + b, 0);
  // Someone who posts videos of many others has no account of their own here
  return best[1] / total >= 0.6 && best[1] > (second?.[1] || 0) ? best[0] : null;
}
