import type { AutoFitDirection, RedditPost } from './types';

export const MIN_AUTOFIT_MARGIN_PX = 0;
export const MAX_AUTOFIT_MARGIN_PX = 96;
export const DEFAULT_AUTOFIT_MARGIN_PX = 16;

export function clampAutoFitMargin(marginPx?: number): number {
  if (typeof marginPx !== 'number' || !Number.isFinite(marginPx)) {
    return DEFAULT_AUTOFIT_MARGIN_PX;
  }
  return Math.max(MIN_AUTOFIT_MARGIN_PX, Math.min(MAX_AUTOFIT_MARGIN_PX, Math.round(marginPx)));
}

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
  media: { aspectRatio?: string; maxHeight?: string; height?: string; width?: string };
  /** Media overflows its box and is cropped instead of being shown whole. */
  crops: boolean;
  /** Media stretches to fill both width and height of the available screen frame. */
  stretches: boolean;
}

/**
 * Sizes a card around its media using the user's chosen screen border margin (`marginPx`, 0–96px):
 * - auto: as large as fits within the screen minus the outer border margin, never cropped
 * - width: fills the full screen width minus the outer border margin, however tall that makes it
 * - height: fills the full screen height minus the outer border margin, cropping wide media sides
 * - stretch: fills both width and height up to the outer border margin (works for vertical & horizontal)
 */
export function autoFitStyles(
  direction: AutoFitDirection,
  aspect: number | null,
  marginPx: number = DEFAULT_AUTOFIT_MARGIN_PX,
): AutoFitStyles {
  const margin = clampAutoFitMargin(marginPx);
  const availWidth = margin === 0 ? '100%' : `calc(100% - ${margin * 2}px)`;
  const room =
    margin === 0
      ? '(100dvh - var(--autofit-chrome))'
      : `(100dvh - var(--autofit-chrome) - ${margin * 2}px)`;

  if (direction === 'stretch') {
    return {
      card: { width: availWidth },
      media: { width: '100%', height: `calc${room}` },
      crops: false,
      stretches: true,
    };
  }

  if (!aspect) {
    return {
      card: { width: availWidth },
      media: direction === 'width' ? {} : { maxHeight: `calc${room}` },
      crops: false,
      stretches: false,
    };
  }

  const ratio = aspect.toFixed(4);
  if (direction === 'width') {
    return {
      card: { width: availWidth },
      media: { aspectRatio: ratio },
      crops: false,
      stretches: false,
    };
  }

  const fittedWidth = `min(${availWidth}, max(var(--autofit-min), calc(${room} * ${ratio})))`;
  if (direction === 'height') {
    return {
      card: { width: fittedWidth },
      media: { height: `calc${room}` },
      crops: true,
      stretches: false,
    };
  }

  // Fit whole post cleanly inside the viewport minus the user's chosen screen border margin
  return {
    card: { width: fittedWidth },
    media: { aspectRatio: ratio, maxHeight: `calc(${room} * 1.04)` },
    crops: false,
    stretches: false,
  };
}
