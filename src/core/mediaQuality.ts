import type { GalleryItem, MediaQuality, RedditPost, VideoMedia } from './types';

export const MEDIA_QUALITY_META: Record<
  MediaQuality,
  { label: string; shortLabel: string; description: string }
> = {
  max: {
    label: 'Maximum (Original)',
    shortLabel: 'MAX',
    description: 'Uncompressed original images & full-bitrate HD video (best clarity).',
  },
  high: {
    label: 'Balanced (1080p / 720p)',
    shortLabel: 'HD',
    description: 'Sharp 1080px images & 720p video with ~60% smaller transfers.',
  },
  'data-saver': {
    label: 'Fast / Data Saver (480p)',
    shortLabel: 'FAST',
    description: 'Lightweight 480p previews & SD video streams for instant loading.',
  },
};

function rewriteImgurImageForQuality(url: string, quality: MediaQuality): string {
  if (quality === 'max') return url;
  // Imgur supports real server-side thumbnails: `h` (1024px huge) and `m` (320px/640px `l`)
  const m = url.match(/^(https?:\/\/i\.imgur\.com\/[a-zA-Z0-9]{5,10})(\.(?:jpg|jpeg|png|webp))(\?.*)?$/i);
  if (!m) return url;
  const suffix = quality === 'data-saver' ? 'l' : 'h';
  return `${m[1]}${suffix}${m[2]}${m[3] || ''}`;
}

/**
 * Selects a real network image URL matching the requested quality tier so lowering
 * quality genuinely downloads smaller CDN assets and speeds up loading.
 */
export function resolveImageUrlForQuality(
  post: Pick<RedditPost, 'imageUrl' | 'originalImageUrl' | 'thumbnailUrl' | 'imageVariants'>,
  quality: MediaQuality,
  preferOriginalLegacy = true,
): string | undefined {
  const original = post.originalImageUrl || post.imageUrl;
  const variants = (post.imageVariants || [])
    .filter((v) => v && v.url && v.width > 0)
    .sort((a, b) => a.width - b.width);

  if (quality === 'max') {
    return preferOriginalLegacy
      ? original || variants[variants.length - 1]?.url || post.thumbnailUrl
      : post.imageUrl || original || post.thumbnailUrl;
  }

  if (quality === 'data-saver') {
    const fastVariant =
      variants.find((v) => v.width >= 480 && v.width <= 720) ||
      variants.find((v) => v.width >= 320) ||
      variants[0];
    if (fastVariant?.url) return fastVariant.url;
    if (post.thumbnailUrl && /^https?:\/\//i.test(post.thumbnailUrl)) return post.thumbnailUrl;
    if (original) return rewriteImgurImageForQuality(original, 'data-saver');
    return post.imageUrl;
  }

  // 'high' (~960px - 1080px)
  const balancedVariant =
    variants.find((v) => v.width >= 960 && v.width <= 1280) ||
    variants.find((v) => v.width >= 640) ||
    variants[variants.length - 1];
  if (balancedVariant?.url) return balancedVariant.url;
  if (post.imageUrl) return rewriteImgurImageForQuality(post.imageUrl, 'high');
  return original ? rewriteImgurImageForQuality(original, 'high') : post.thumbnailUrl;
}

/**
 * Picks the low-res instant preview placeholder URL for ProgressiveImage when upgrading to higher quality.
 */
export function resolvePreviewPlaceholderUrl(
  post: Pick<RedditPost, 'thumbnailUrl' | 'imageUrl' | 'imageVariants'>,
  targetUrl: string | undefined,
): string | undefined {
  if (!targetUrl) return undefined;
  const variants = (post.imageVariants || [])
    .filter((v) => v && v.url && v.width > 0)
    .sort((a, b) => a.width - b.width);
  const small =
    variants.find((v) => v.width >= 320 && v.width <= 640)?.url ||
    post.thumbnailUrl ||
    post.imageUrl;
  return small && small !== targetUrl ? small : undefined;
}

/**
 * Selects the real network URL for a gallery slide based on quality tier.
 */
export function resolveGalleryItemUrlForQuality(
  item: Pick<GalleryItem, 'url' | 'originalUrl' | 'lowUrl'>,
  quality: MediaQuality,
): string {
  if (quality === 'max') return item.originalUrl || item.url;
  if (quality === 'data-saver') {
    return item.lowUrl || rewriteImgurImageForQuality(item.url || item.originalUrl, 'data-saver');
  }
  return item.url || item.originalUrl;
}

/**
 * Resolves the real video stream URL for non-HLS / proxy-resolved videos (RedGIFs HD vs SD,
 * Streamable HD vs mobile MP4, v.redd.it DASH MP4 resolution downshift).
 */
export function resolveVideoMp4ForQuality(
  video: Pick<VideoMedia, 'mp4Url' | 'sdMp4Url' | 'redgifsId'>,
  quality: MediaQuality,
): string | undefined {
  const baseUrl = video.mp4Url;
  if (!baseUrl) return undefined;

  if (quality === 'data-saver' && video.sdMp4Url) {
    return video.sdMp4Url;
  }

  // RedGIFs & Streamable backend proxies support explicit ?quality=sd|hd query param
  if (/^\/api\/(redgifs|streamable)-video\//.test(baseUrl)) {
    const qParam = quality === 'data-saver' ? 'sd' : 'hd';
    const sep = baseUrl.includes('?') ? '&' : '?';
    return `${baseUrl}${sep}quality=${qParam}`;
  }

  // Reddit v.redd.it DASH / CMAF direct MP4 fallback downshift for data-saver or high
  if (baseUrl.includes('v.redd.it/')) {
    if (quality === 'data-saver') {
      return baseUrl.replace(/(DASH|CMAF)_(1080|720|480)\.mp4/i, '$1_360.mp4');
    }
    if (quality === 'high') {
      return baseUrl.replace(/(DASH|CMAF)_1080\.mp4/i, '$1_720.mp4');
    }
  }

  return baseUrl;
}

/**
 * Computes the HLS.js level index to start/cap at for a given MediaQuality tier.
 * Returns `{ startLevel, autoLevelCapping }` where `-1` means uncapped / auto.
 */
export function computeHlsQualityConfig(
  levels: Array<{ height?: number; bitrate?: number }>,
  quality: MediaQuality,
): { startLevel: number; autoLevelCapping: number; targetLevel: number } {
  if (!levels || levels.length === 0) {
    return { startLevel: -1, autoLevelCapping: -1, targetLevel: -1 };
  }

  // Sort level indices by vertical resolution (or bitrate fallback) ascending
  const indexed = levels
    .map((lvl, idx) => ({
      idx,
      height: lvl.height || 0,
      bitrate: lvl.bitrate || 0,
    }))
    .sort((a, b) => (a.height !== b.height ? a.height - b.height : a.bitrate - b.bitrate));

  if (quality === 'max') {
    const top = indexed[indexed.length - 1].idx;
    return { startLevel: top, autoLevelCapping: -1, targetLevel: top };
  }

  if (quality === 'data-saver') {
    const under480 = indexed.filter((l) => l.height > 0 && l.height <= 480);
    const chosen = under480.length > 0 ? under480[under480.length - 1].idx : indexed[0].idx;
    return { startLevel: chosen, autoLevelCapping: chosen, targetLevel: chosen };
  }

  // 'high' -> cap at <= 720p
  const under720 = indexed.filter((l) => l.height > 0 && l.height <= 720);
  const chosen = under720.length > 0 ? under720[under720.length - 1].idx : indexed[indexed.length - 1].idx;
  return { startLevel: chosen, autoLevelCapping: chosen, targetLevel: chosen };
}
