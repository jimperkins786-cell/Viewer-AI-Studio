import type { AutoFitDirection, RedditPost } from './types';

/** Width divided by height of what the card shows, when Reddit told us. */
export function postMediaAspect(post: RedditPost, galleryIdx = 0): number | null {
  const item = post.gallery?.[galleryIdx];
  const [w, h] = item
    ? [item.width, item.height]
    : post.video
      ? [post.video.width || post.imageWidth, post.video.height || post.imageHeight]
      : [post.imageWidth, post.imageHeight];
  return w && h ? w / h : null;
}

/** Room for a picture before it has loaded, so the page does not jump. Same size as once it is there. */
export function reservedPicture(aspect: number | null, naturalWidth?: number, maxHeight = '72vh') {
  if (!aspect) return undefined;
  const natural = naturalWidth ? `, ${naturalWidth}px` : '';
  return { aspectRatio: String(aspect), width: `min(100%, ${maxHeight} * ${aspect.toFixed(4)}${natural})` };
}

/** The same for a video, which always takes the full width. */
export function reservedVideo(aspect: number | null, maxHeight = '75dvh') {
  return aspect ? { aspectRatio: String(aspect), maxHeight } : undefined;
}

export interface AutoFitStyles {
  card: { width: string };
  media: { aspectRatio?: string; maxHeight?: string; height?: string };
  /** Media overflows its box and is cropped instead of being shown whole. */
  crops: boolean;
}

/** Height left for media once the top bar, the card's header and its actions are on screen. */
const ROOM = '(100dvh - var(--autofit-chrome))';

/**
 * Sizes a card around its media so there are no empty bars beside it.
 * - auto: as large as it can be while the whole thing stays on screen
 * - width: always the full width of the feed, however tall that makes it
 * - height: always the full height of the screen, cropping the sides of wide media
 */
export function autoFitStyles(direction: AutoFitDirection, aspect: number | null): AutoFitStyles {
  if (!aspect) {
    return { card: { width: '100%' }, media: direction === 'width' ? {} : { maxHeight: `calc${ROOM}` }, crops: false };
  }
  const ratio = aspect.toFixed(4);
  if (direction === 'width') {
    return { card: { width: '100%' }, media: { aspectRatio: ratio }, crops: false };
  }
  const width = `min(100%, max(var(--autofit-min), calc(${ROOM} * ${ratio})))`;
  if (direction === 'height') {
    return { card: { width }, media: { height: `calc${ROOM}` }, crops: true };
  }
  // The small allowance lets a tall video fill the narrowest card rather than leave thin bars.
  return {
    card: { width },
    media: { aspectRatio: ratio, maxHeight: `calc(${ROOM} * 1.12)` },
    crops: false,
  };
}
