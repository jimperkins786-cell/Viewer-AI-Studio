import type {
  CommentInlineMedia,
  CommentNode,
  EmbedMedia,
  GalleryItem,
  MediaKind,
  RedditPost,
  VideoMedia,
} from './types';

const COMIC_SUB_HINTS = new Set([
  'comic',
  'comics',
  'manga',
  'webtoon',
  'manhwa',
  'webcomics',
  'xkcd',
  'greentext',
  '4panel',
  'bonehurtingjuice',
  'polandball',
  'comicsans',
  'calvinandhobbes',
  'srgrafo',
]);

export const DOWNLOAD_DOMAIN_ALLOWLIST = [
  'redd.it',
  'reddit.com',
  'redditmedia.com',
  'imgur.com',
  'redgifs.com',
  'rule34.xxx',
  'giphy.com',
  'tenor.com',
  'catbox.moe',
  'twimg.com',
  'wikimedia.org',
  'streamable.com',
  'cdn-cf-east.streamable.com',
  'discord.com',
  'discordapp.com',
  'discordapp.net',
  'postimg.cc',
  'ibb.co',
  'imgchest.com',
  'flickr.com',
  'staticflickr.com',
];

export function decodeHtmlEntities(input: string): string {
  if (!input) return '';
  return input
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&#x27;/gi, "'");
}

/**
 * Strictly validates that a URL uses http/https so untrusted links never execute javascript: or data:.
 */
export function sanitizeExternalUrl(raw: string | undefined | null): string | null {
  if (!raw || typeof raw !== 'string') return null;
  const trimmed = decodeHtmlEntities(raw).trim();
  if (!trimmed) return null;
  if (trimmed.startsWith('/r/') || trimmed.startsWith('/u/') || trimmed.startsWith('/user/')) {
    return `https://www.reddit.com${trimmed}`;
  }
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return null;
    return parsed.toString();
  } catch {
    return null;
  }
}

/**
 * SSRF-safe host & IP validation for media download proxies.
 */
export function isSafeDownloadUrl(rawUrl: string): boolean {
  try {
    const parsed = new URL(rawUrl);
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') return false;
    if (parsed.username || parsed.password) return false;

    const host = parsed.hostname.toLowerCase();
    // Block localhost, loopback, IPv6 brackets, metadata, and RFC1918 private networks
    if (
      host === 'localhost' ||
      host.endsWith('.local') ||
      host.endsWith('.internal') ||
      host.startsWith('[') ||
      /^\d{1,3}(\.\d{1,3}){3}$/.test(host)
    ) {
      return false;
    }

    return DOWNLOAD_DOMAIN_ALLOWLIST.some(
      (allowed) => host === allowed || host.endsWith(`.${allowed}`),
    );
  } catch {
    return false;
  }
}

export function detectIsComic(
  subreddit: string,
  width?: number,
  height?: number,
  gallery?: GalleryItem[],
): boolean {
  const subKey = subreddit.toLowerCase();
  const isComicSub =
    COMIC_SUB_HINTS.has(subKey) ||
    /(?:comic|comix|manga|doujin|webtoon|manhwa)/i.test(subKey);
  if (gallery && gallery.length > 0) {
    // Animated GIF / video slideshows (e.g. vertical 9:16 phone GIFs) should not be auto-treated as comics
    if (gallery.some((item) => item.isAnimated)) return false;
    if (isComicSub) return true;
    return gallery.some((item) => item.width > 0 && item.height / item.width >= 1.6);
  }
  if (isComicSub) return true;
  if (width && height && width > 0 && height / width >= 1.6) return true;
  return false;
}

/** Extracts an Imgur album/gallery ID from `imgur.com/a/<id>` or `imgur.com/gallery/<slug>-<id>`. */
export function extractImgurAlbumId(url: string): string | null {
  if (!url) return null;
  const match = url.match(
    /^https?:\/\/(?:www\.|m\.)?imgur\.com\/(?:a|gallery)\/(?:[a-z0-9-]+-)?([a-zA-Z0-9]{5,12})(?:[/?#]|$)/i,
  );
  return match ? match[1] : null;
}

export function extractRedgifsId(url: string): string | null {
  const match = url.match(
    /(?:redgifs\.com\/(?:watch|ifr|gifs\/detail|i)\/|(?:thumbs\d+|media|i)\.redgifs\.com\/(?:i\/)?)([a-zA-Z0-9_-]+)/i,
  );
  if (!match) return null;
  const cleaned = match[1].replace(/-(?:mobile|silent|large|poster|size_restricted)$/i, '');
  return cleaned.toLowerCase();
}

/**
 * Parses YouTube start timestamp parameters like `90`, `90s`, `1m30s`, `1h2m3s`.
 */
export function parseYouTubeStartSeconds(raw: string | null): number | undefined {
  if (!raw) return undefined;
  const trimmed = raw.trim().toLowerCase();
  if (/^\d+$/.test(trimmed)) {
    const n = Number(trimmed);
    return n > 0 ? n : undefined;
  }
  const hms = trimmed.match(/^(?:(\d+)h)?(?:(\d+)m)?(?:(\d+)s?)?$/);
  if (hms && (hms[1] || hms[2] || hms[3])) {
    const total =
      Number(hms[1] || 0) * 3600 + Number(hms[2] || 0) * 60 + Number(hms[3] || 0);
    return total > 0 ? total : undefined;
  }
  return undefined;
}

export interface ParsedYouTubeLink {
  id: string;
  isShort: boolean;
  startSeconds?: number;
}

export function parseYouTubeUrl(url: string): ParsedYouTubeLink | null {
  try {
    let parsed = new URL(url);
    let host = parsed.hostname.toLowerCase().replace(/^www\./, '');

    // Unwrap youtube.com/attribution_link?u=/watch%3Fv%3D...
    if (
      (host === 'youtube.com' || host === 'm.youtube.com') &&
      parsed.pathname === '/attribution_link'
    ) {
      const inner = parsed.searchParams.get('u');
      if (inner) {
        parsed = new URL(inner, 'https://www.youtube.com');
        host = parsed.hostname.toLowerCase().replace(/^www\./, '');
      }
    }

    const startSeconds = parseYouTubeStartSeconds(
      parsed.searchParams.get('t') || parsed.searchParams.get('start'),
    );

    if (host === 'youtu.be') {
      const id = parsed.pathname.slice(1).split('/')[0];
      return /^[a-zA-Z0-9_-]{6,20}$/.test(id)
        ? { id, isShort: false, startSeconds }
        : null;
    }

    if (
      host === 'youtube.com' ||
      host === 'm.youtube.com' ||
      host === 'music.youtube.com' ||
      host === 'youtube-nocookie.com'
    ) {
      if (parsed.pathname === '/watch') {
        const v = parsed.searchParams.get('v');
        return v && /^[a-zA-Z0-9_-]{6,20}$/.test(v)
          ? { id: v, isShort: false, startSeconds }
          : null;
      }
      const pathMatch = parsed.pathname.match(
        /^\/(shorts|embed|live|v)\/([a-zA-Z0-9_-]{6,20})/,
      );
      if (pathMatch) {
        return {
          id: pathMatch[2],
          isShort: pathMatch[1].toLowerCase() === 'shorts',
          startSeconds,
        };
      }
    }
  } catch {
    return null;
  }
  return null;
}

export function extractYouTubeId(url: string): string | null {
  return parseYouTubeUrl(url)?.id ?? null;
}

const SAFE_OEMBED_IFRAME_HOSTS = [
  'youtube.com',
  'youtube-nocookie.com',
  'player.vimeo.com',
  'streamable.com',
  'clips.twitch.tv',
  'player.twitch.tv',
  'tiktok.com',
  'dailymotion.com',
  'geo.dailymotion.com',
  'coub.com',
  'rumble.com',
  'player.kick.com',
  'redgifs.com',
  'embed.ted.com',
  'www.loom.com',
  'fast.wistia.net',
  'player.bilibili.com',
  'odysee.com',
  'medal.tv',
];

export function extractSafeOembedIframe(
  oembedHtml?: string | null,
  sourceUrl?: string,
  posterUrl?: string,
): EmbedMedia | null {
  if (!oembedHtml || typeof oembedHtml !== 'string') return null;
  const decoded = decodeHtmlEntities(oembedHtml);
  const srcMatch = decoded.match(/<iframe[^>]+src=["']([^"']+)["']/i);
  if (!srcMatch?.[1]) return null;
  let candidate = srcMatch[1].trim();
  if (candidate.startsWith('//')) candidate = `https:${candidate}`;
  try {
    const parsed = new URL(candidate);
    if (parsed.protocol !== 'https:') return null;
    const host = parsed.hostname.toLowerCase().replace(/^www\./, '');
    const allowed = SAFE_OEMBED_IFRAME_HOSTS.some(
      (h) => host === h || host.endsWith(`.${h}`),
    );
    if (!allowed) return null;

    const widthMatch = decoded.match(/\bwidth=["']?(\d+)/i);
    const heightMatch = decoded.match(/\bheight=["']?(\d+)/i);
    const w = widthMatch ? Number(widthMatch[1]) : 0;
    const h = heightMatch ? Number(heightMatch[1]) : 0;
    const aspectRatio = w > 0 && h > 0 ? w / h : 16 / 9;

    const provider: EmbedMedia['provider'] = host.includes('youtube')
      ? 'youtube'
      : host.includes('vimeo')
        ? 'vimeo'
        : host.includes('twitch')
          ? 'twitch'
          : host.includes('tiktok')
            ? 'tiktok'
            : host.includes('streamable')
              ? 'streamable'
              : host.includes('dailymotion')
                ? 'dailymotion'
                : host.includes('coub')
                  ? 'coub'
                  : host.includes('rumble')
                    ? 'rumble'
                    : host.includes('kick')
                      ? 'kick'
                      : 'oembed';

    return {
      provider,
      embedUrl: parsed.toString(),
      sourceUrl: sourceUrl || parsed.toString(),
      posterUrl,
      aspectRatio,
      isPortrait: aspectRatio < 0.85,
    };
  } catch {
    return null;
  }
}

export function buildRedditAudioCandidates(fallbackUrl: string): string[] {
  try {
    const parsed = new URL(fallbackUrl);
    if (!parsed.hostname.includes('v.redd.it')) return [];
    const parts = parsed.pathname.split('/').filter(Boolean);
    const videoId = parts[0];
    if (!videoId) return [];
    const base = `https://v.redd.it/${videoId}`;
    const isCmaf = fallbackUrl.includes('CMAF_');
    const ordered = isCmaf
      ? [
          `${base}/CMAF_AUDIO_128.mp4`,
          `${base}/CMAF_AUDIO_64.mp4`,
          `${base}/DASH_AUDIO_128.mp4`,
          `${base}/DASH_audio.mp4`,
          `${base}/audio`,
        ]
      : [
          `${base}/DASH_AUDIO_128.mp4`,
          `${base}/DASH_audio.mp4`,
          `${base}/CMAF_AUDIO_128.mp4`,
          `${base}/DASH_AUDIO_64.mp4`,
          `${base}/audio`,
        ];
    return ordered;
  } catch {
    return [];
  }
}

export function extractRedditVideoId(fallbackUrl: string): string | null {
  try {
    const parsed = new URL(fallbackUrl);
    if (!parsed.hostname.includes('v.redd.it')) return null;
    const parts = parsed.pathname.split('/').filter(Boolean);
    return parts[0] || null;
  } catch {
    return null;
  }
}

function inferRedditGalleryExt(raw: Record<string, any>): string | null {
  const thumb = typeof raw.thumbnail === 'string' ? decodeHtmlEntities(raw.thumbnail) : '';
  const m = thumb.match(/redd\.it\/[a-z0-9]{8,20}\.(jpeg|jpg|png|webp|gif)(?:[?#]|$)/i);
  return m ? m[1].toLowerCase() : null;
}

function extractGallery(
  raw: Record<string, any>,
  useDirectRedgifs?: boolean,
): GalleryItem[] | undefined {
  const meta = (raw.media_metadata && typeof raw.media_metadata === 'object'
    ? raw.media_metadata
    : {}) as Record<string, any>;
  const galleryOrder: Array<{ media_id: string; caption?: string; is_deleted?: boolean }> =
    Array.isArray(raw.gallery_data?.items) && raw.gallery_data.items.length > 0
      ? raw.gallery_data.items
      : Object.keys(meta).map((media_id) => ({ media_id }));

  if (!raw.is_gallery || galleryOrder.length === 0) return undefined;

  const inferredExt = inferRedditGalleryExt(raw);
  const items: GalleryItem[] = [];
  for (const entry of galleryOrder) {
    if (!entry?.media_id || entry.is_deleted === true) continue;
    const item = meta[entry.media_id];
    if (item && item.status === 'valid') {
      const s = item.s || {};
      const previews: Array<{ u?: string; x?: number; y?: number }> = item.p || [];
      const bestPreview =
        previews.find((p) => (p.x ?? 0) >= 1080) || previews[previews.length - 1];
      const lowPreview =
        previews.find((p) => (p.x ?? 0) >= 480 && (p.x ?? 0) <= 720) ||
        previews.find((p) => (p.x ?? 0) >= 320) ||
        previews[0];
      const originalUrl = decodeHtmlEntities(s.u || s.gif || s.mp4 || '');
      const previewUrl = decodeHtmlEntities(bestPreview?.u || originalUrl);
      const lowUrl = lowPreview?.u ? decodeHtmlEntities(lowPreview.u) : undefined;
      const mp4Url = s.mp4 ? decodeHtmlEntities(s.mp4) : undefined;
      const gifUrl = s.gif ? decodeHtmlEntities(s.gif) : undefined;
      if (!previewUrl && !mp4Url) continue;

      items.push({
        id: entry.media_id,
        url: previewUrl || originalUrl,
        originalUrl: originalUrl || previewUrl,
        lowUrl: lowUrl && lowUrl !== originalUrl ? lowUrl : undefined,
        mp4Url,
        gifUrl,
        isAnimated: Boolean(mp4Url || gifUrl || item.e === 'AnimatedImage'),
        width: Number(s.x || bestPreview?.x || 1200),
        height: Number(s.y || bestPreview?.y || 900),
        caption: entry.caption,
      });
    } else if (
      item?.status !== 'deleted' &&
      /^[a-z0-9]{8,20}$/i.test(String(entry.media_id))
    ) {
      // Reddit's API sometimes returns media_metadata[id] = { status: "failed" } even though
      // https://i.redd.it/<media_id>.<ext> is live at full resolution.
      const cleanId = String(entry.media_id);
      const recoveredUrl = inferredExt
        ? `https://i.redd.it/${cleanId}.${inferredExt}`
        : useDirectRedgifs
          ? `https://i.redd.it/${cleanId}.jpeg`
          : `/api/reddit-gallery-image/${cleanId}`;
      items.push({
        id: cleanId,
        url: recoveredUrl,
        originalUrl: recoveredUrl,
        isAnimated: inferredExt === 'gif',
        width: 1200,
        height: 1600,
        caption: entry.caption,
      });
    }
  }
  return items.length > 0 ? items : undefined;
}

function extractExternalVideoOrEmbed(
  url: string,
  posterUrl?: string,
  useDirectRedgifs?: boolean,
): { kind: MediaKind; video?: VideoMedia; embed?: EmbedMedia } | null {
  if (!url) return null;
  const lower = url.toLowerCase();

  // Imgur .gifv / .mp4 / .webm
  const imgurVideo = url.match(/https?:\/\/(?:i\.|m\.)?imgur\.com\/([a-zA-Z0-9]+)\.(gifv|mp4|webm)/i);
  if (imgurVideo) {
    return {
      kind: 'video',
      video: {
        mp4Url: `https://i.imgur.com/${imgurVideo[1]}.mp4`,
        posterUrl: posterUrl || `https://i.imgur.com/${imgurVideo[1]}h.jpg`,
        sourceUrl: url,
        hasAudio: true,
        isGif: false,
      },
    };
  }

  // RedGIFs (evaluated BEFORE reddit_video_preview so silent previews never mask audio)
  const redgifsId = extractRedgifsId(url);
  if (redgifsId) {
    return {
      kind: 'video',
      video: {
        redgifsId,
        mp4Url: useDirectRedgifs ? undefined : `/api/redgifs-video/${redgifsId}`,
        embedFallbackUrl: `https://www.redgifs.com/ifr/${redgifsId}`,
        posterUrl,
        sourceUrl: url,
        hasAudio: true,
        isGif: false,
      },
    };
  }

  // Streamable -> native MP4 proxy (plays inline with full sound, speed, fullscreen!)
  const streamable = url.match(/https?:\/\/(?:www\.)?streamable\.com\/(?:e\/|o\/)?([a-zA-Z0-9]+)/i);
  if (streamable) {
    return {
      kind: 'video',
      video: {
        mp4Url: `/api/streamable-video/${streamable[1]}`,
        embedFallbackUrl: `https://streamable.com/e/${streamable[1]}`,
        posterUrl,
        sourceUrl: url,
        hasAudio: true,
        isGif: false,
      },
      embed: {
        provider: 'streamable',
        embedUrl: `https://streamable.com/e/${streamable[1]}`,
        sourceUrl: url,
        videoId: streamable[1],
        posterUrl,
        aspectRatio: 16 / 9,
      },
    };
  }

  // Giphy (all variants: giphy.com/gifs/..., media*.giphy.com, i.giphy.com)
  const giphyMatch = url.match(
    /(?:giphy\.com\/(?:gifs|media|embed)\/(?:[a-zA-Z0-9-]+-)?|i\.giphy\.com\/)([a-zA-Z0-9]+)/i,
  );
  if (giphyMatch) {
    return {
      kind: 'gif',
      video: {
        mp4Url: `https://media.giphy.com/media/${giphyMatch[1]}/giphy.mp4`,
        gifFallbackUrl: `https://media.giphy.com/media/${giphyMatch[1]}/giphy.gif`,
        posterUrl,
        sourceUrl: url,
        hasAudio: false,
        isGif: true,
      },
    };
  }

  // Direct HLS stream (.m3u8)
  if (/\.m3u8(\?.*)?$/i.test(lower)) {
    return {
      kind: 'video',
      video: {
        hlsUrl: url,
        posterUrl,
        sourceUrl: url,
        hasAudio: true,
        isGif: false,
      },
    };
  }

  // Direct video files (.mp4, .webm, .mov, .m4v, .ogv, .mkv, .3gp, .mpeg, .mpg — Catbox, Discord, Tenor media, X/Twitter, etc.)
  if (/\.(mp4|webm|mov|m4v|ogv|mkv|3gp|mpeg|mpg)(\?.*)?$/i.test(lower)) {
    return {
      kind: 'video',
      video: {
        mp4Url: url,
        posterUrl,
        sourceUrl: url,
        hasAudio: !lower.includes('tenor.com'),
        isGif: lower.includes('tenor.com'),
      },
    };
  }

  // YouTube, Shorts, Music & Live (with start timestamp support)
  const yt = parseYouTubeUrl(url);
  if (yt) {
    const startParam = yt.startSeconds ? `&start=${yt.startSeconds}` : '';
    return {
      kind: 'embed',
      embed: {
        provider: 'youtube',
        videoId: yt.id,
        embedUrl: `https://www.youtube-nocookie.com/embed/${yt.id}?autoplay=1&playsinline=1&rel=0&modestbranding=1${startParam}`,
        sourceUrl: url,
        posterUrl: posterUrl || `https://i.ytimg.com/vi/${yt.id}/hqdefault.jpg`,
        aspectRatio: yt.isShort ? 9 / 16 : 16 / 9,
        isPortrait: yt.isShort,
        startSeconds: yt.startSeconds,
      },
    };
  }

  // Vimeo (standard, channels, groups, player, and unlisted hashes)
  const vimeoMatch = url.match(
    /https?:\/\/(?:www\.|player\.)?vimeo\.com\/(?:video\/|channels\/[^/]+\/|groups\/[^/]+\/videos\/)?(\d+)(?:\/([a-zA-Z0-9]+))?/i,
  );
  if (vimeoMatch) {
    const hashParam = vimeoMatch[2] ? `&h=${vimeoMatch[2]}` : '';
    return {
      kind: 'embed',
      embed: {
        provider: 'vimeo',
        videoId: vimeoMatch[1],
        embedUrl: `https://player.vimeo.com/video/${vimeoMatch[1]}?autoplay=1&playsinline=1${hashParam}`,
        sourceUrl: url,
        posterUrl,
        aspectRatio: 16 / 9,
      },
    };
  }

  // Twitch Clips & VODs
  const twitchClip = url.match(
    /https?:\/\/(?:clips\.twitch\.tv\/|(?:www\.|m\.)?twitch\.tv\/[^/]+\/clip\/)([a-zA-Z0-9_-]+)/i,
  );
  if (twitchClip) {
    return {
      kind: 'embed',
      embed: {
        provider: 'twitch',
        videoId: twitchClip[1],
        embedUrl: `https://clips.twitch.tv/embed?clip=${twitchClip[1]}&autoplay=true`,
        sourceUrl: url,
        posterUrl,
        aspectRatio: 16 / 9,
      },
    };
  }
  const twitchVod = url.match(/https?:\/\/(?:www\.|m\.)?twitch\.tv\/videos\/(\d+)/i);
  if (twitchVod) {
    return {
      kind: 'embed',
      embed: {
        provider: 'twitch',
        videoId: twitchVod[1],
        embedUrl: `https://player.twitch.tv/?video=${twitchVod[1]}&autoplay=true`,
        sourceUrl: url,
        posterUrl,
        aspectRatio: 16 / 9,
      },
    };
  }

  // TikTok videos
  const tiktokMatch = url.match(
    /https?:\/\/(?:www\.|m\.)?tiktok\.com\/(?:@[^/]+\/video\/|v\/)(\d+)/i,
  );
  if (tiktokMatch) {
    return {
      kind: 'embed',
      embed: {
        provider: 'tiktok',
        videoId: tiktokMatch[1],
        embedUrl: `https://www.tiktok.com/embed/v2/${tiktokMatch[1]}`,
        sourceUrl: url,
        posterUrl,
        aspectRatio: 9 / 16,
        isPortrait: true,
      },
    };
  }

  // Dailymotion
  const dmMatch = url.match(
    /https?:\/\/(?:(?:www\.|geo\.)?dailymotion\.com\/(?:video|embed\/video)\/|dai\.ly\/)([a-zA-Z0-9]+)/i,
  );
  if (dmMatch) {
    return {
      kind: 'embed',
      embed: {
        provider: 'dailymotion',
        videoId: dmMatch[1],
        embedUrl: `https://geo.dailymotion.com/player.html?video=${dmMatch[1]}`,
        sourceUrl: url,
        posterUrl,
        aspectRatio: 16 / 9,
      },
    };
  }

  // Coub
  const coubMatch = url.match(/https?:\/\/(?:www\.)?coub\.com\/(?:view|embed)\/([a-zA-Z0-9]+)/i);
  if (coubMatch) {
    return {
      kind: 'embed',
      embed: {
        provider: 'coub',
        videoId: coubMatch[1],
        embedUrl: `https://coub.com/embed/${coubMatch[1]}?muted=false&autostart=true&originalSize=false&startWithHD=true`,
        sourceUrl: url,
        posterUrl,
        aspectRatio: 16 / 9,
      },
    };
  }

  // Rumble embed URLs
  const rumbleEmbed = url.match(/https?:\/\/(?:www\.)?rumble\.com\/embed\/([a-zA-Z0-9]+)/i);
  if (rumbleEmbed) {
    return {
      kind: 'embed',
      embed: {
        provider: 'rumble',
        videoId: rumbleEmbed[1],
        embedUrl: `https://rumble.com/embed/${rumbleEmbed[1]}/`,
        sourceUrl: url,
        posterUrl,
        aspectRatio: 16 / 9,
      },
    };
  }

  // Kick streams / clips
  const kickMatch = url.match(/https?:\/\/(?:www\.)?kick\.com\/([a-zA-Z0-9_-]+)(?:\/clips\/([a-zA-Z0-9_-]+))?/i);
  if (kickMatch && !['categories', 'browse', 'following', 'about', 'terms-of-service'].includes(kickMatch[1].toLowerCase())) {
    const channel = kickMatch[1];
    return {
      kind: 'embed',
      embed: {
        provider: 'kick',
        videoId: kickMatch[2] || channel,
        embedUrl: `https://player.kick.com/${channel}`,
        sourceUrl: url,
        posterUrl,
        aspectRatio: 16 / 9,
      },
    };
  }

  return null;
}

interface ResolvedMediaPayload {
  url: string;
  mediaKind: MediaKind;
  thumbnailUrl?: string;
  imageUrl?: string;
  originalImageUrl?: string;
  imageVariants: Array<{ url: string; width: number; height: number }>;
  imageWidth?: number;
  imageHeight?: number;
  gallery?: GalleryItem[];
  video?: VideoMedia;
  embed?: EmbedMedia;
}

const MEDIA_RICHNESS: Record<MediaKind, number> = {
  gallery: 6,
  video: 5,
  gif: 5,
  embed: 4,
  image: 3,
  link: 1,
  self: 0,
};

function unwrapCrosspostChain(rawData: Record<string, any>): Record<string, any>[] {
  const parents: Record<string, any>[] = [];
  let cursor: Record<string, any> | null = rawData;
  const seen = new Set<string>();
  for (let depth = 0; depth < 5 && cursor; depth += 1) {
    const next: Record<string, any> | null = Array.isArray(cursor.crosspost_parent_list)
      ? cursor.crosspost_parent_list[0]
      : null;
    if (!next || typeof next !== 'object') break;
    const key = String(next.id || next.name || depth);
    if (seen.has(key)) break;
    seen.add(key);
    parents.push(next);
    cursor = next;
  }
  return parents;
}

function resolveMediaFromRaw(
  mediaSource: Record<string, any>,
  fallbackThumbnail: string | undefined,
  permalink: string,
  useDirectRedgifs?: boolean,
): ResolvedMediaPayload {
  const rawUrl = decodeHtmlEntities(String(mediaSource.url_overridden_by_dest || mediaSource.url || ''));
  const url = rawUrl;

  const firstPreview = mediaSource.preview?.images?.[0];
  const resolutions: Array<{ url: string; width: number; height: number }> =
    firstPreview?.resolutions || [];
  const imageVariants: Array<{ url: string; width: number; height: number }> = resolutions
    .filter((r) => Boolean(r?.url) && Number(r.width) > 0)
    .map((r) => ({
      url: decodeHtmlEntities(r.url),
      width: Number(r.width),
      height: Number(r.height || 0),
    }));
  const thumbRes =
    resolutions.find((r) => r.width >= 320 && r.width <= 640) || resolutions[0];
  const highRes =
    resolutions.find((r) => r.width >= 1080) ||
    resolutions[resolutions.length - 1] ||
    firstPreview?.source;

  const thumbnailUrl =
    (thumbRes?.url && decodeHtmlEntities(thumbRes.url)) ||
    (mediaSource.thumbnail && /^https?:\/\//i.test(mediaSource.thumbnail)
      ? decodeHtmlEntities(mediaSource.thumbnail)
      : undefined) ||
    fallbackThumbnail;
  const previewHighRes = highRes?.url ? decodeHtmlEntities(highRes.url) : undefined;
  const sourceImage = firstPreview?.source?.url
    ? decodeHtmlEntities(firstPreview.source.url)
    : undefined;
  const imageWidth = Number(firstPreview?.source?.width || highRes?.width || 0) || undefined;
  const imageHeight = Number(firstPreview?.source?.height || highRes?.height || 0) || undefined;
  if (sourceImage && imageWidth && !imageVariants.some((v) => v.url === sourceImage)) {
    imageVariants.push({ url: sourceImage, width: imageWidth, height: imageHeight || 0 });
  }

  let mediaKind: MediaKind = mediaSource.is_self ? 'self' : 'link';
  let gallery: GalleryItem[] | undefined;
  let video: VideoMedia | undefined;
  let embed: EmbedMedia | undefined;
  let imageUrl: string | undefined;
  let originalImageUrl: string | undefined;

  const extractedGallery = extractGallery(mediaSource, useDirectRedgifs);
  if (extractedGallery) {
    mediaKind = 'gallery';
    gallery = extractedGallery;
    imageUrl = extractedGallery[0].url;
    originalImageUrl = extractedGallery[0].originalUrl;
  } else {
    const oembedObj = mediaSource.secure_media?.oembed || mediaSource.media?.oembed;
    const oembedPoster = oembedObj?.thumbnail_url
      ? decodeHtmlEntities(oembedObj.thumbnail_url)
      : undefined;
    const candidateExternalUrl =
      url ||
      (typeof oembedObj?.url === 'string' ? decodeHtmlEntities(oembedObj.url) : '');
    const external = extractExternalVideoOrEmbed(
      candidateExternalUrl,
      previewHighRes || oembedPoster || thumbnailUrl,
      useDirectRedgifs,
    );
    if (external) {
      mediaKind = external.kind;
      video = external.video;
      embed = external.embed;
      imageUrl = previewHighRes || oembedPoster || thumbnailUrl;
    } else {
      const rv =
        mediaSource.secure_media?.reddit_video ||
        mediaSource.media?.reddit_video ||
        mediaSource.preview?.reddit_video_preview;
      if (rv && (rv.fallback_url || rv.hls_url)) {
        const fallback = rv.fallback_url ? decodeHtmlEntities(rv.fallback_url) : undefined;
        const hls = rv.hls_url ? decodeHtmlEntities(rv.hls_url) : undefined;
        const isGif = Boolean(rv.is_gif);
        const audioCandidates = !isGif && fallback ? buildRedditAudioCandidates(fallback) : [];
        mediaKind = isGif ? 'gif' : 'video';
        video = {
          mp4Url: fallback,
          hlsUrl: hls,
          dashUrl: rv.dash_url ? decodeHtmlEntities(rv.dash_url) : undefined,
          audioUrl: audioCandidates[0],
          audioCandidates,
          posterUrl: previewHighRes || thumbnailUrl,
          sourceUrl: url || `https://www.reddit.com${permalink}`,
          hasAudio: !isGif && rv.has_audio !== false,
          isGif,
          width: rv.width,
          height: rv.height,
          duration: rv.duration,
        };
        imageUrl = previewHighRes || thumbnailUrl;
      } else if (/^https?:\/\/v\.redd\.it\/([a-zA-Z0-9_-]+)/i.test(url)) {
        const bareId = url.match(/^https?:\/\/v\.redd\.it\/([a-zA-Z0-9_-]+)/i)?.[1];
        if (bareId) {
          const fallback = `https://v.redd.it/${bareId}/DASH_720.mp4`;
          const audioCandidates = buildRedditAudioCandidates(fallback);
          mediaKind = 'video';
          video = {
            hlsUrl: `https://v.redd.it/${bareId}/HLSPlaylist.m3u8`,
            mp4Url: fallback,
            audioUrl: audioCandidates[0],
            audioCandidates,
            posterUrl: previewHighRes || thumbnailUrl,
            sourceUrl: url,
            hasAudio: true,
            isGif: false,
          };
          imageUrl = previewHighRes || thumbnailUrl;
        }
      } else if (firstPreview?.variants?.mp4?.source?.url) {
        mediaKind = 'gif';
        video = {
          mp4Url: decodeHtmlEntities(firstPreview.variants.mp4.source.url),
          gifFallbackUrl: firstPreview.variants.gif?.source?.url
            ? decodeHtmlEntities(firstPreview.variants.gif.source.url)
            : undefined,
          posterUrl: previewHighRes || thumbnailUrl,
          sourceUrl: url,
          hasAudio: false,
          isGif: true,
          width: imageWidth,
          height: imageHeight,
        };
        imageUrl = previewHighRes || thumbnailUrl;
      } else {
        const safeOembed = extractSafeOembedIframe(
          oembedObj?.html,
          url,
          previewHighRes || oembedPoster || thumbnailUrl,
        );
        if (safeOembed) {
          const embedRedgifs = extractRedgifsId(safeOembed.embedUrl);
          if (embedRedgifs) {
            mediaKind = 'video';
            video = {
              redgifsId: embedRedgifs,
              mp4Url: useDirectRedgifs ? undefined : `/api/redgifs-video/${embedRedgifs}`,
              embedFallbackUrl: `https://www.redgifs.com/ifr/${embedRedgifs}`,
              posterUrl: safeOembed.posterUrl || previewHighRes || thumbnailUrl,
              sourceUrl: url || safeOembed.sourceUrl,
              hasAudio: true,
              isGif: false,
            };
            imageUrl = safeOembed.posterUrl || previewHighRes || thumbnailUrl;
          } else {
            mediaKind = 'embed';
            embed = safeOembed;
            imageUrl = safeOembed.posterUrl || previewHighRes || thumbnailUrl;
          }
        } else if (
          /\.(jpg|jpeg|png|webp|gif|avif|apng|bmp)(\?.*)?$/i.test(url) ||
          /^https?:\/\/i\.redd\.it\//i.test(url) ||
          /^https?:\/\/i\.imgur\.com\//i.test(url) ||
          /^https?:\/\/(files|litter)\.catbox\.moe\//i.test(url) ||
          /^https?:\/\/(i\.postimg\.cc|i\.ibb\.co|pbs\.twimg\.com\/media)\//i.test(url) ||
          mediaSource.post_hint === 'image'
        ) {
          mediaKind = 'image';
          imageUrl = previewHighRes || url;
          originalImageUrl = url || sourceImage || previewHighRes;
        } else {
          const imgurPage = url.match(/^https?:\/\/(?:www\.|m\.)?imgur\.com\/([a-zA-Z0-9]{5,10})$/i);
          const imgurAlbumId = extractImgurAlbumId(url);
          if (imgurPage) {
            mediaKind = 'image';
            imageUrl = `https://i.imgur.com/${imgurPage[1]}.jpg`;
            originalImageUrl = imageUrl;
          } else if (imgurAlbumId && (previewHighRes || sourceImage || oembedPoster)) {
            // Imgur album/gallery link: render Reddit's full preview natively immediately,
            // and upgrade to the full Imgur gallery when the album is still live.
            mediaKind = 'image';
            imageUrl = previewHighRes || sourceImage || oembedPoster;
            originalImageUrl = sourceImage || previewHighRes || oembedPoster;
          } else if (previewHighRes && !mediaSource.is_self) {
            imageUrl = previewHighRes;
            originalImageUrl = sourceImage || previewHighRes;
          }
        }
      }
    }
  }

  return {
    url,
    mediaKind,
    thumbnailUrl,
    imageUrl,
    originalImageUrl,
    imageVariants,
    imageWidth,
    imageHeight,
    gallery,
    video,
    embed,
  };
}

export function normalizeRedditPost(
  rawData: Record<string, any>,
  options: { intraSubIndex?: number; useDirectRedgifs?: boolean } = {},
): RedditPost {
  const id = String(rawData.id || '');
  const fullName = String(rawData.name || `t3_${id}`);
  const subreddit = String(rawData.subreddit || 'all');
  const permalink = String(rawData.permalink || `/r/${subreddit}/comments/${id}/`);

  const crosspostChain = unwrapCrosspostChain(rawData);
  const directParent = crosspostChain[0] || null;
  const rootParent = crosspostChain.length > 0 ? crosspostChain[crosspostChain.length - 1] : null;
  const rawThumb =
    rawData.thumbnail && /^https?:\/\//i.test(rawData.thumbnail)
      ? decodeHtmlEntities(rawData.thumbnail)
      : undefined;

  let resolved = resolveMediaFromRaw(rawData, rawThumb, permalink, options.useDirectRedgifs);
  if (crosspostChain.length > 0) {
    for (let i = crosspostChain.length - 1; i >= 0; i -= 1) {
      const parentResolved = resolveMediaFromRaw(
        crosspostChain[i],
        resolved.thumbnailUrl || rawThumb,
        permalink,
        options.useDirectRedgifs,
      );
      const parentScore = MEDIA_RICHNESS[parentResolved.mediaKind];
      const currentScore = MEDIA_RICHNESS[resolved.mediaKind];
      const childPointsToReddit =
        !resolved.url ||
        /^https?:\/\/(?:www\.|old\.|np\.)?reddit\.com\/r\//i.test(resolved.url) ||
        resolved.url.startsWith('/r/');
      if (
        parentScore > currentScore ||
        (parentScore === currentScore &&
          (childPointsToReddit || (!resolved.imageUrl && Boolean(parentResolved.imageUrl))))
      ) {
        resolved = {
          ...parentResolved,
          thumbnailUrl: parentResolved.thumbnailUrl || resolved.thumbnailUrl,
          imageUrl: parentResolved.imageUrl || resolved.imageUrl,
        };
      }
    }
  }

  const likes: 1 | 0 | -1 = rawData.likes === true ? 1 : rawData.likes === false ? -1 : 0;
  const effectiveSelftext = decodeHtmlEntities(
    String(rawData.selftext || (crosspostChain.length > 0 ? rootParent?.selftext || '' : '')),
  );
  const effectiveDomain =
    resolved.mediaKind !== 'self' && rootParent?.domain && rawData.domain?.startsWith('self.')
      ? String(rootParent.domain)
      : String(rawData.domain || rootParent?.domain || `self.${subreddit}`);

  return {
    id,
    fullName,
    subreddit,
    subredditPrefixed: `r/${subreddit}`,
    author: String(rawData.author || '[deleted]'),
    title: decodeHtmlEntities(String(rawData.title || '')),
    selftext: effectiveSelftext,
    url: resolved.url,
    permalink,
    domain: effectiveDomain,
    createdUtc: Number(rawData.created_utc || Math.floor(Date.now() / 1000)),
    score: Number(rawData.score || 0),
    upvoteRatio: Number(rawData.upvote_ratio ?? 0.95),
    numComments: Number(rawData.num_comments || 0),
    likes,
    saved: Boolean(rawData.saved),
    hidden: Boolean(rawData.hidden),
    over18: Boolean(rawData.over_18 || rootParent?.over_18),
    spoiler: Boolean(rawData.spoiler),
    stickied: Boolean(rawData.stickied || rawData.pinned),
    flairText: rawData.link_flair_text
      ? decodeHtmlEntities(String(rawData.link_flair_text))
      : undefined,
    mediaKind: resolved.mediaKind,
    thumbnailUrl: resolved.thumbnailUrl,
    imageUrl: resolved.imageUrl,
    originalImageUrl: resolved.originalImageUrl,
    imageVariants: resolved.imageVariants.length > 0 ? resolved.imageVariants : undefined,
    imageWidth: resolved.imageWidth,
    imageHeight: resolved.imageHeight,
    gallery: resolved.gallery,
    video: resolved.video,
    embed: resolved.embed,
    isComic: detectIsComic(subreddit, resolved.imageWidth, resolved.imageHeight, resolved.gallery),
    crosspostParent:
      (typeof rootParent?.name === 'string' && rootParent.name) ||
      (typeof directParent?.name === 'string' && directParent.name) ||
      (typeof rawData.crosspost_parent === 'string' && rawData.crosspost_parent) ||
      undefined,
    crosspostParentSub: directParent?.subreddit,
    crosspostParentTitle: directParent?.title
      ? decodeHtmlEntities(String(directParent.title))
      : undefined,
    crosspostParentPermalink: directParent?.permalink,
    intraSubIndex: options.intraSubIndex,
  };
}

export function extractInlineCommentMedia(
  body: string,
  mediaMetadata?: Record<string, any>,
): CommentInlineMedia[] {
  const results: CommentInlineMedia[] = [];
  const seen = new Set<string>();

  if (mediaMetadata) {
    for (const meta of Object.values(mediaMetadata)) {
      const url = decodeHtmlEntities(meta?.s?.mp4 || meta?.s?.gif || meta?.s?.u || '');
      if (url && !seen.has(url)) {
        seen.add(url);
        results.push({
          type: meta?.s?.mp4 ? 'video' : meta?.s?.gif ? 'gif' : 'image',
          url,
        });
      }
    }
  }

  const urlRegex = /https?:\/\/[^\s)\]]+\.(?:jpg|jpeg|png|webp|gif|mp4)(?:\?[^\s)\]]*)?/gi;
  for (const match of body.matchAll(urlRegex)) {
    const clean = sanitizeExternalUrl(match[0]);
    if (clean && !seen.has(clean)) {
      seen.add(clean);
      results.push({
        type: clean.toLowerCase().includes('.mp4')
          ? 'video'
          : clean.toLowerCase().includes('.gif')
            ? 'gif'
            : 'image',
        url: clean,
      });
    }
  }
  return results;
}

export function parseCommentTree(
  children: Array<{ kind: string; data: Record<string, any> }>,
  depth = 0,
  maxDepth = 10,
): { comments: CommentNode[]; moreIds: string[]; moreCount: number } {
  const comments: CommentNode[] = [];
  let moreIds: string[] = [];
  let moreCount = 0;

  for (const child of children) {
    if (child.kind === 'more') {
      const ids: string[] = Array.isArray(child.data?.children) ? child.data.children : [];
      moreIds = moreIds.concat(ids);
      moreCount += Number(child.data?.count || ids.length);
      continue;
    }
    if (child.kind !== 't1' || !child.data) continue;
    const d = child.data;
    const body = decodeHtmlEntities(String(d.body || ''));
    if ((body === '[deleted]' || body === '[removed]') && !d.replies?.data?.children?.length) {
      continue;
    }

    const nested =
      depth < maxDepth && d.replies?.data?.children
        ? parseCommentTree(d.replies.data.children, depth + 1, maxDepth)
        : { comments: [], moreIds: [], moreCount: 0 };

    comments.push({
      id: String(d.id || ''),
      fullName: String(d.name || `t1_${d.id}`),
      author: String(d.author || '[deleted]'),
      body,
      score: Number(d.score || 0),
      likes: d.likes === true ? 1 : d.likes === false ? -1 : 0,
      createdUtc: Number(d.created_utc || Math.floor(Date.now() / 1000)),
      depth,
      isSubmitter: Boolean(d.is_submitter),
      distinguished: d.distinguished || null,
      flairText: d.author_flair_text ? decodeHtmlEntities(String(d.author_flair_text)) : undefined,
      inlineMedia: extractInlineCommentMedia(body, d.media_metadata),
      replies: nested.comments,
      moreChildrenIds: nested.moreIds.length > 0 ? nested.moreIds : undefined,
      moreCount: nested.moreCount > 0 ? nested.moreCount : undefined,
    });
  }

  return { comments, moreIds, moreCount };
}
