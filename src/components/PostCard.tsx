import { FloatingMenu } from './FloatingMenu';
import React, { useEffect, useRef, useState } from 'react';
import {
  ArrowBigDown,
  ArrowBigUp,
  Bookmark,
  Check,
  CheckSquare,
  ChevronLeft,
  ChevronRight,
  Download,
  ExternalLink,
  Eye,
  EyeOff,
  FolderPlus,
  Image as ImageIcon,
  ImageOff,
  Maximize2,
  MessageSquare,
  MoreHorizontal,
  Play,
  RotateCw,
  Share2,
  Sparkles,
  Tag,
  UserCheck,
  UserPlus,
  UserX,
  VolumeX,
} from 'lucide-react';
import { postOriginLabel, type LayoutMode, type PostSwipeAction, type RankedPost, type RedditPost } from '../core/types';
import { formatRelativeAge } from '../core/ranking';
import { sanitizeExternalUrl } from '../core/mediaResolver';
import {
  resolveGalleryItemUrlForQuality,
  resolveImageUrlForQuality,
  resolvePreviewPlaceholderUrl,
} from '../core/mediaQuality';
import { downloadFile } from '../core/downloadMedia';
import { useKept } from '../store/kept';
import { sharePostLink } from '../core/uiScale';
import { useViewerStore } from '../store/viewerStore';
import { UniversalMediaPlayer } from './UniversalMediaPlayer';
import { autoFitStyles, postMediaAspect, reservedPicture, reservedVideo } from '../core/autoFit';
import { UniversalEmbedPlayer } from './UniversalEmbedPlayer';
import { MarkdownRenderer } from './MarkdownRenderer';
import { ProgressiveImage, markImageLoaded, preloadImageUrl } from './ProgressiveImage';
import { AppLink, PostLinkContext, PostPictureLink } from './AppLink';
import { postPath, subPath, userPath } from '../core/appLinks';

interface PostCardProps {
  post: RankedPost | RedditPost;
  layoutMode: LayoutMode;
  onOpenReel: (slideIdx?: number, viewMode?: 'slide' | 'comic' | 'grid' | 'spread') => void;
  isSelected?: boolean;
  isLead?: boolean;
}

function isRanked(post: RankedPost | RedditPost): post is RankedPost {
  return 'badgeText' in post && 'subMedian' in post;
}

function PostCardInner({
  post,
  layoutMode,
  onOpenReel,
  isSelected = false,
  isLead = false,
}: PostCardProps) {
  const {
    settings,
    incognitoMode,
    feeds,
    savedFolders,
    followedUsers,
    userTags,
    votePost,
    toggleSavePost,
    toggleHidePost,
    markPostRead,
    recordPostView,
    openComments,
    openSuggestions,
    prepareSuggestions,
    openSubreddit,
    openUserProfile,
    openAddToFeedPicker,
    muteSubreddit,
    toggleMuteUser,
    toggleFollowUser,
    setUserTag,
    togglePostInFolder,
    pushToast,
    setSelecting,
  } = useViewerStore();

  const isGifGallery = Boolean(post.gallery?.some((item) => item.isAnimated));
  const computeDefaultGalleryView = (): 'carousel' | 'grid' | 'comic' => {
    if (isGifGallery) return settings.defaultGifGalleryMode || 'carousel';
    return settings.defaultGalleryMode || 'carousel';
  };

  const [galleryIdx, setGalleryIdx] = useState(0);
  const [galleryView, setGalleryView] = useState<'carousel' | 'grid' | 'comic'>(
    computeDefaultGalleryView,
  );

  useEffect(() => {
    setGalleryView(
      isGifGallery
        ? settings.defaultGifGalleryMode || 'carousel'
        : settings.defaultGalleryMode || 'carousel',
    );
  }, [
    isGifGallery,
    settings.defaultGalleryMode,
    settings.defaultGifGalleryMode,
  ]);

  const toReelViewMode = (): 'slide' | 'comic' | 'grid' =>
    galleryView === 'comic' ? 'comic' : galleryView === 'grid' ? 'grid' : 'slide';
  const [nsfwRevealed, setNsfwRevealed] = useState(false);
  const [mathOpen, setMathOpen] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);
  const [imgFailed, setImgFailed] = useState(false);
  const [imgRetryKey, setImgRetryKey] = useState(0);
  const [comicExpanded, setComicExpanded] = useState(false);
  const [tagEditorOpen, setTagEditorOpen] = useState(false);
  const [tagDraft, setTagDraft] = useState('');
  const [loadedAspect, setLoadedAspect] = useState<number | null>(null);

  const cardRef = useRef<HTMLElement>(null);
  const loggedViewportViewRef = useRef<string | null>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const galleryTouchStartRef = useRef<{ x: number; y: number } | null>(null);
  const cardSwipeRef = useRef<{ x: number; y: number; time: number } | null>(null);
  const isRead = useViewerStore((st) => st.readPostIds.has(post.id));
  const shouldBlurNsfw = post.over18 && settings.nsfwMode !== 'show' && !nsfwRevealed;
  const authorKey = post.author.toLowerCase();
  const authorTag = settings.enableUserTags ? userTags[authorKey] : undefined;
  const isFollowingAuthor = followedUsers.some((u) => u.toLowerCase() === authorKey);

  // Accurate viewport dwell tracking for Stats & Wrapped across all post types (SFW + NSFW)
  useEffect(() => {
    if (!settings.enableStatsTracking || incognitoMode) return;
    if (loggedViewportViewRef.current === post.id) return;
    const el = cardRef.current;
    if (!el || typeof IntersectionObserver === 'undefined') return;

    let dwellTimer: number | null = null;
    const observer = new IntersectionObserver(
      ([entry]) => {
        if (entry.isIntersecting && entry.intersectionRatio >= 0.35) {
          if (dwellTimer === null && loggedViewportViewRef.current !== post.id) {
            dwellTimer = window.setTimeout(() => {
              if (document.visibilityState === 'visible' && loggedViewportViewRef.current !== post.id) {
                loggedViewportViewRef.current = post.id;
                recordPostView(post, { trackRevisit: false });
              }
              dwellTimer = null;
            }, 950);
          }
        } else if (dwellTimer !== null) {
          window.clearTimeout(dwellTimer);
          dwellTimer = null;
        }
      },
      { threshold: [0, 0.35, 0.6] },
    );

    observer.observe(el);
    return () => {
      if (dwellTimer !== null) window.clearTimeout(dwellTimer);
      observer.disconnect();
    };
  }, [post.id, settings.enableStatsTracking, incognitoMode, recordPostView]);

  const executeSwipeAction = (action: PostSwipeAction) => {
    switch (action) {
      case 'upvote':
        votePost(post, 1);
        break;
      case 'save':
        toggleSavePost(post);
        break;
      case 'hide':
        toggleHidePost(post, true);
        break;
      case 'mark-read':
        markPostRead(post.id, !isRead);
        pushToast({ message: isRead ? 'Marked unread.' : 'Marked read.', tone: 'info' });
        break;
      default:
        break;
    }
  };

  const handleCardTouchStart = (e: React.TouchEvent) => {
    if (!settings.enableSwipePostActions || e.touches.length !== 1) return;
    const target = e.target as HTMLElement | null;
    if (
      target?.closest('[data-gallery-carousel="true"]') ||
      target?.closest('input') ||
      target?.closest('[data-testid="universal-video-player"]')
    ) {
      cardSwipeRef.current = null;
      return;
    }
    cardSwipeRef.current = {
      x: e.touches[0].clientX,
      y: e.touches[0].clientY,
      time: Date.now(),
    };
  };

  const handleCardTouchEnd = (e: React.TouchEvent) => {
    const start = cardSwipeRef.current;
    cardSwipeRef.current = null;
    if (!start || !settings.enableSwipePostActions || e.changedTouches.length !== 1) return;
    const dx = e.changedTouches[0].clientX - start.x;
    const dy = e.changedTouches[0].clientY - start.y;
    const dt = Date.now() - start.time;
    if (dt > 520 || Math.abs(dx) < 88 || Math.abs(dx) < Math.abs(dy) * 1.8) return;
    if (dx < 0 && settings.swipeLeftAction !== 'none') {
      executeSwipeAction(settings.swipeLeftAction);
    } else if (dx > 0 && settings.swipeRightAction !== 'none') {
      executeSwipeAction(settings.swipeRightAction);
    }
  };

  const safeExternalUrl = sanitizeExternalUrl(post.url);
  const subName = postOriginLabel(post);
  const openSource = () => {
    if (post.origin) window.open(post.url, '_blank', 'noopener');
    else openSubreddit(post.subreddit);
  };
  const redditUrl = post.origin ? post.url : `https://www.reddit.com${post.permalink}`;
  const activeMediaQuality = settings.mediaQuality || 'max';
  const displayImage = resolveImageUrlForQuality(
    post,
    activeMediaQuality,
    settings.preferOriginalImages,
  );
  const previewPlaceholder = resolvePreviewPlaceholderUrl(post, displayImage);

  // Preload next 2 slides whenever viewing a gallery so swiping/clicking is instantaneous
  useEffect(() => {
    if (!post.gallery || post.gallery.length < 2) return;
    [post.gallery[galleryIdx + 1], post.gallery[galleryIdx + 2]].forEach((slide) => {
      if (!slide) return;
      const target = resolveGalleryItemUrlForQuality(slide, activeMediaQuality);
      if (target) preloadImageUrl(target);
      if (slide.lowUrl && slide.lowUrl !== target) preloadImageUrl(slide.lowUrl);
    });
  }, [post.gallery, galleryIdx, activeMediaQuality]);

  const formatScore = (n: number) => {
    if (n >= 10000) return `${(n / 1000).toFixed(1)}k`;
    if (n >= 1000) return `${(n / 1000).toFixed(1)}k`;
    return String(n);
  };

  const handleCopyMedia = () => {
    const target = post.originalImageUrl || post.video?.mp4Url || post.url;
    if (target && navigator.clipboard) {
      navigator.clipboard.writeText(target).catch(() => {});
      pushToast({ message: 'Copied media URL to clipboard.', tone: 'info' });
    }
    setMenuOpen(false);
  };

  const handleDownloadMedia = async () => {
    const target = post.originalImageUrl || post.imageUrl || post.video?.mp4Url;
    if (!target) return;
    const ext = post.video?.mp4Url === target || target.includes('.mp4') ? 'mp4' : target.startsWith('data:') ? 'svg' : target.includes('.png') ? 'png' : 'jpg';
    await downloadFile(target, `${post.subreddit}_${post.id}.${ext}`);
  };

  const handleSharePost = async () => {
    const result = await sharePostLink({ title: post.title, url: redditUrl });
    if (result === 'copied') {
      pushToast({ message: 'Post link copied to clipboard.', tone: 'info' });
    }
  };

  const handleGalleryTouchStart = (e: React.TouchEvent) => {
    warmFullscreenMedia(galleryIdx);
    const t = e.touches[0];
    if (!t || !post.gallery || post.gallery.length < 2) return;
    galleryTouchStartRef.current = { x: t.clientX, y: t.clientY };
  };

  const handleGalleryTouchEnd = (e: React.TouchEvent) => {
    const start = galleryTouchStartRef.current;
    galleryTouchStartRef.current = null;
    if (!start || !post.gallery || post.gallery.length < 2) return;
    const t = e.changedTouches[0];
    if (!t) return;
    const dx = t.clientX - start.x;
    const dy = t.clientY - start.y;
    if (Math.abs(dx) > 44 && Math.abs(dx) > Math.abs(dy) * 1.4) {
      if (dx < 0) {
        setGalleryIdx((i) => Math.min(post.gallery!.length - 1, i + 1));
      } else {
        setGalleryIdx((i) => Math.max(0, i - 1));
      }
    }
  };

  // Warm full-resolution HD image on hover/touch intent so clicking fullscreen is instantaneous
  const warmFullscreenMedia = (slideIndex = galleryIdx) => {
    if (post.gallery && post.gallery.length > 0) {
      const target = post.gallery[slideIndex];
      if (target?.originalUrl && target.originalUrl !== target.url) {
        preloadImageUrl(target.originalUrl);
      }
      const next = post.gallery[slideIndex + 1];
      if (next?.url) preloadImageUrl(next.url);
    } else if (post.originalImageUrl && post.originalImageUrl !== displayImage) {
      preloadImageUrl(post.originalImageUrl);
    }
  };

  // ==============================================================
  // BROADSHEET LAYOUT (Editorial Magazine — Fraunces serif, open rules)
  // ==============================================================
  if (layoutMode === 'broadsheet') {
    const heroImg =
      (post.gallery?.[0]
        ? resolveGalleryItemUrlForQuality(post.gallery[0], activeMediaQuality)
        : undefined) || displayImage;
    return (
      <article
        ref={cardRef}
        data-post-id={post.id}
        data-post-link={postPath(post)}
        data-origin={post.origin}
        className={`flex flex-col justify-between pb-5 border-b transition-opacity ${
          isLead ? 'md:col-span-2 pb-7' : ''
        }`}
        style={{
          borderColor: 'var(--border-strong)',
          opacity: isRead ? 0.72 : 1,
        }}
      >
        <div className={isLead ? 'grid grid-cols-1 lg:grid-cols-[1.15fr_1fr] gap-6 items-start' : 'space-y-3'}>
          <div className="space-y-2 min-w-0">
            <div
              className="flex items-center flex-wrap gap-x-1.5 gap-y-0.5 text-[11.5px] uppercase tracking-wider font-mono-tabular"
              style={{ color: 'var(--text-muted)' }}
            >
              <AppLink
                data-prefetch-sub={post.subreddit}
                to={post.origin ? post.url : subPath(post.subreddit)}
                onClick={openSource}
                className="font-semibold hover:underline"
                style={{ color: 'var(--accent)' }}
              >
                {subName}
              </AppLink>
              <span aria-hidden="true">·</span>
              <span>{formatRelativeAge(post.createdUtc)}</span>
              {isRanked(post) && settings.showEqualizerMath && (
                <>
                  <span aria-hidden="true">·</span>
                  <span style={{ color: 'var(--text-secondary)' }}>{post.badgeText}</span>
                </>
              )}
              {post.over18 && (
                <>
                  <span aria-hidden="true">·</span>
                  <span className="text-red-500 font-bold">NSFW</span>
                </>
              )}
            </div>

            <AppLink
              to={postPath(post)}
              onClick={() => openComments(post)}
              className="text-left block w-full group"
            >
              <h2
                className={`font-editorial font-semibold tracking-tight group-hover:underline ${
                  isLead
                    ? 'text-2xl sm:text-3xl md:text-[34px] leading-[1.12]'
                    : 'text-lg sm:text-[20px] leading-[1.2]'
                }`}
                style={{ color: 'var(--text-primary)' }}
              >
                {post.title}
              </h2>
            </AppLink>

            <div className="text-xs" style={{ color: 'var(--text-muted)' }}>
              By{' '}
              {post.origin === 'rule34' ? (
                <span className="font-medium" style={{ color: 'var(--text-secondary)' }}>
                  {post.author}
                </span>
              ) : (
                <AppLink
                  to={userPath(post.author)}
                  onClick={() => openUserProfile(post.author)}
                  className="hover:underline font-medium"
                  style={{ color: 'var(--text-secondary)' }}
                >
                  u/{post.author}
                </AppLink>
              )}
              {post.flairText && settings.showPostFlairs && (
                <span> · {post.flairText}</span>
              )}
            </div>

            {post.mediaKind === 'self' && post.selftext && (
              <div
                className="pt-1 text-sm leading-relaxed line-clamp-4"
                style={{ color: 'var(--text-secondary)' }}
              >
                <MarkdownRenderer
                  text={post.selftext}
                  onSubredditClick={openSubreddit}
                  onUserClick={openUserProfile}
                />
              </div>
            )}
          </div>

          {/* Broadsheet Media Figure */}
          {(post.mediaKind === 'video' || post.mediaKind === 'gif') && post.video ? (
            <div className="overflow-hidden border" style={{ borderColor: 'var(--border-subtle)', backgroundColor: 'var(--bg-stage)' }}>
              {shouldBlurNsfw ? (
                <button
                  type="button"
                  onClick={() => setNsfwRevealed(true)}
                  className="w-full py-16 flex flex-col items-center justify-center gap-2 text-xs text-white/85"
                >
                  <Eye className="w-4 h-4" />
                  <span>NSFW blurred — tap to reveal</span>
                </button>
              ) : (
                <UniversalMediaPlayer
                  video={post.video}
                  post={post}
                  title={post.title}
                  sourceUrl={post.url}
                  onOpenFullscreen={() => onOpenReel(0)}
                  boxStyle={reservedVideo(postMediaAspect(post))}
                />
              )}
            </div>
          ) : post.mediaKind === 'embed' && post.embed ? (
            <div className="overflow-hidden border" style={{ borderColor: 'var(--border-subtle)', backgroundColor: 'var(--bg-stage)' }}>
              {shouldBlurNsfw ? (
                <button
                  type="button"
                  onClick={() => setNsfwRevealed(true)}
                  className="w-full py-16 flex flex-col items-center justify-center gap-2 text-xs text-white/85"
                >
                  <Eye className="w-4 h-4" />
                  <span>NSFW blurred — tap to reveal</span>
                </button>
              ) : (
                <UniversalEmbedPlayer
                  embed={post.embed}
                  title={post.title}
                  sourceUrl={post.url}
                  onOpenFullscreen={() => onOpenReel(0)}
                />
              )}
            </div>
          ) : heroImg && !imgFailed ? (
            <div
              className="relative overflow-hidden border"
              style={{ borderColor: 'var(--border-subtle)', backgroundColor: 'var(--bg-stage)' }}
              onPointerEnter={() => warmFullscreenMedia(0)}
              onTouchStart={() => warmFullscreenMedia(0)}
            >
              <button
                type="button"
                onClick={() => {
                  if (shouldBlurNsfw) setNsfwRevealed(true);
                  else onOpenReel(0);
                }}
                aria-label={`View ${post.title} fullscreen`}
                className="w-full block cursor-zoom-in"
              >
                <ProgressiveImage
                  src={heroImg}
                  previewSrc={
                    post.gallery?.[0]
                      ? post.gallery[0].lowUrl || post.gallery[0].url
                      : previewPlaceholder
                  }
                  alt={post.title}
                  loading={isLead ? 'eager' : 'lazy'}
                  fetchPriority={isLead ? 'high' : 'auto'}
                  onLoad={() => markImageLoaded(heroImg)}
                  onError={() => setImgFailed(true)}
                  style={isLead ? { aspectRatio: String(postMediaAspect(post) || 'auto') } : undefined}
                  className={`w-full object-cover ${isLead ? 'max-h-[460px]' : 'aspect-[16/10]'} ${
                    shouldBlurNsfw ? 'blur-2xl scale-105' : ''
                  }`}
                />
              </button>
              {post.gallery && post.gallery.length > 1 && (
                <span className="pointer-events-none absolute bottom-2 right-2 px-2 py-0.5 bg-black/75 text-white font-mono-tabular text-[11px]">
                  {post.gallery.length} pages
                </span>
              )}
            </div>
          ) : null}
        </div>

        {/* Understated Editorial Action Strip */}
        <div
          className="mt-3 pt-2.5 flex items-center justify-between gap-2 text-xs border-t"
          style={{ borderColor: 'var(--border-subtle)', color: 'var(--text-muted)' }}
        >
          <div className="flex items-center gap-3">
            <div className="flex items-center gap-1">
              <button
                type="button"
                data-reddit-only
                onClick={() => votePost(post, 1)}
                aria-label={`Upvote ${post.title}`}
                className="p-1 hover:bg-[var(--bg-hover)] rounded"
                style={{ color: post.likes === 1 ? 'var(--upvote)' : 'var(--text-secondary)' }}
              >
                <ArrowBigUp className={`w-4 h-4 ${post.likes === 1 ? 'fill-current' : ''}`} />
              </button>
              <span className="font-mono-tabular font-semibold" style={{ color: 'var(--text-primary)' }}>
                {formatScore(post.score)}
              </span>
              <button
                type="button"
                data-reddit-only
                onClick={() => votePost(post, -1)}
                aria-label={`Downvote ${post.title}`}
                className="p-1 hover:bg-[var(--bg-hover)] rounded"
                style={{ color: post.likes === -1 ? 'var(--downvote)' : 'var(--text-muted)' }}
              >
                <ArrowBigDown className={`w-4 h-4 ${post.likes === -1 ? 'fill-current' : ''}`} />
              </button>
            </div>

            <AppLink
 data-reddit-only=""
              to={postPath(post)}
              onClick={() => openComments(post)}
              className="flex items-center gap-1 hover:underline font-mono-tabular"
            >
              <MessageSquare className="w-3.5 h-3.5" />
              <span>{post.numComments}</span>
            </AppLink>

            <button
              type="button"
              data-reddit-only
              onClick={() => toggleSavePost(post)}
              className="flex items-center gap-1 hover:underline"
              style={{ color: post.saved ? 'var(--save)' : 'var(--text-muted)' }}
            >
              <Bookmark className={`w-3.5 h-3.5 ${post.saved ? 'fill-current' : ''}`} />
              <span>{post.saved ? 'Saved' : 'Save'}</span>
            </button>
          </div>

          <button
            type="button"
            onClick={() => onOpenReel(0)}
            className="hover:underline flex items-center gap-1"
            style={{ color: 'var(--text-secondary)' }}
          >
            <Maximize2 className="w-3.5 h-3.5" />
            <span>Expand</span>
          </button>
        </div>
      </article>
    );
  }

  // ==============================================================
  // SHOWCASE LAYOUT (Cinematic Full-Bleed Darkroom + Floating Right Rail)
  // ==============================================================
  if (layoutMode === 'showcase') {
    const isVideo = (post.mediaKind === 'video' || post.mediaKind === 'gif') && Boolean(post.video);
    const isEmbed = post.mediaKind === 'embed' && Boolean(post.embed);
    const isVideoOrEmbed = isVideo || isEmbed;
    const activeGalleryItem = post.gallery && post.gallery.length > 0 ? post.gallery[galleryIdx] : null;
    const visualSrc =
      (activeGalleryItem
        ? resolveGalleryItemUrlForQuality(activeGalleryItem, activeMediaQuality)
        : undefined) || displayImage;

    return (
      <article
        ref={cardRef}
        data-post-id={post.id}
        data-post-link={postPath(post)}
        data-origin={post.origin}
        className="relative overflow-hidden border shadow-lg"
        style={{
          backgroundColor: 'var(--bg-stage)',
          borderColor: isSelected ? 'var(--accent)' : 'var(--border-subtle)',
          borderRadius: 'var(--radius-card)',
          opacity: isRead ? 0.8 : 1,
        }}
        onPointerEnter={() => warmFullscreenMedia(galleryIdx)}
        onTouchStart={handleGalleryTouchStart}
        onTouchEnd={handleGalleryTouchEnd}
      >
        {/* Top Scrim Header for video/embed posts (avoids colliding with bottom media controls!) */}
        {isVideoOrEmbed && (
          <div className="px-4 py-3 flex items-start justify-between gap-3 border-b border-white/10 bg-black/50">
            <div className="min-w-0">
              <div className="flex items-center gap-1.5 text-[11px] text-white/70">
                <AppLink
                  data-prefetch-sub={post.subreddit}
                to={post.origin ? post.url : subPath(post.subreddit)}
                onClick={openSource}
                  className="font-semibold text-white hover:underline"
                >
                  {subName}
                </AppLink>
                <span>·</span>
                <span>{formatRelativeAge(post.createdUtc)}</span>
                {isRanked(post) && settings.showEqualizerMath && (
                  <>
                    <span>·</span>
                    <span className="font-mono-tabular" style={{ color: 'var(--accent)' }}>
                      {post.badgeText}
                    </span>
                  </>
                )}
              </div>
              <AppLink to={postPath(post)} onClick={() => openComments(post)} className="text-left block mt-0.5">
                <h2 className="font-display text-sm sm:text-base font-semibold text-white leading-snug line-clamp-2 hover:underline">
                  {post.title}
                </h2>
              </AppLink>
            </div>
          </div>
        )}

        {/* Cinematic Media Canvas */}
        <div className="relative w-full min-h-[340px] sm:min-h-[440px] flex items-center justify-center bg-black">
          {isVideo && post.video ? (
            shouldBlurNsfw ? (
              <button
                type="button"
                onClick={() => setNsfwRevealed(true)}
                className="w-full py-28 flex flex-col items-center justify-center gap-2 text-xs text-white/85"
              >
                <Eye className="w-5 h-5" />
                <span>NSFW media blurred — tap to reveal</span>
              </button>
            ) : (
              <UniversalMediaPlayer
                video={post.video}
                post={post}
                title={post.title}
                sourceUrl={post.url}
                onOpenFullscreen={() => onOpenReel(0)}
                boxStyle={reservedVideo(postMediaAspect(post))}
              />
            )
          ) : isEmbed && post.embed ? (
            shouldBlurNsfw ? (
              <button
                type="button"
                onClick={() => setNsfwRevealed(true)}
                className="w-full py-28 flex flex-col items-center justify-center gap-2 text-xs text-white/85"
              >
                <Eye className="w-5 h-5" />
                <span>NSFW embed blurred — tap to reveal</span>
              </button>
            ) : (
              <div className="w-full">
                <UniversalEmbedPlayer
                  embed={post.embed}
                  title={post.title}
                  sourceUrl={post.url}
                  onOpenFullscreen={() => onOpenReel(0)}
                />
              </div>
            )
          ) : activeGalleryItem?.mp4Url ? (
            <UniversalMediaPlayer
              video={{
                mp4Url: activeGalleryItem.mp4Url,
                posterUrl: activeGalleryItem.url,
                sourceUrl: post.url,
                hasAudio: false,
                isGif: true,
              }}
              title={activeGalleryItem.caption || post.title}
              sourceUrl={post.url}
              onOpenFullscreen={() => onOpenReel(galleryIdx)}
            />
          ) : visualSrc && !imgFailed ? (
            <button
              type="button"
              onClick={() => {
                if (shouldBlurNsfw) setNsfwRevealed(true);
                else onOpenReel(galleryIdx);
              }}
              aria-label={`Open ${post.title} fullscreen`}
              className="w-full flex items-center justify-center cursor-zoom-in"
            >
              <ProgressiveImage
                src={visualSrc}
                previewSrc={
                  activeGalleryItem
                    ? activeGalleryItem.lowUrl || activeGalleryItem.url
                    : previewPlaceholder
                }
                alt={post.title}
                loading={isLead ? 'eager' : 'lazy'}
                fetchPriority={isLead ? 'high' : 'auto'}
                onLoad={() => markImageLoaded(visualSrc)}
                onError={() => setImgFailed(true)}
                style={{ aspectRatio: String(postMediaAspect(post, galleryIdx) || 'auto') }}
                className={`w-full max-h-[76vh] object-contain ${
                  shouldBlurNsfw ? 'blur-2xl scale-105' : ''
                }`}
              />
            </button>
          ) : (
            <AppLink
              to={postPath(post)}
              onClick={() => openComments(post)}
              className="w-full min-h-[300px] p-8 pr-20 flex flex-col justify-center text-left space-y-3"
              style={{
                background: 'linear-gradient(135deg, var(--bg-surface) 0%, var(--bg-stage) 100%)',
              }}
            >
              <span className="text-xs font-mono-tabular uppercase tracking-wider" style={{ color: 'var(--accent)' }}>
                {subName} · {formatRelativeAge(post.createdUtc)}
              </span>
              <h2 className="font-display text-xl sm:text-2xl font-bold leading-snug" style={{ color: 'var(--text-primary)' }}>
                {post.title}
              </h2>
              {post.selftext && (
                <p className="text-sm line-clamp-4 max-w-[60ch]" style={{ color: 'var(--text-secondary)' }}>
                  {post.selftext}
                </p>
              )}
            </AppLink>
          )}

          {/* Gallery arrows in Showcase */}
          {post.gallery && post.gallery.length > 1 && (
            <>
              <span className="pointer-events-none absolute top-3 left-3 px-2 py-0.5 rounded-full bg-black/65 backdrop-blur-md text-white font-mono-tabular text-[11px] border border-white/15">
                {galleryIdx + 1} / {post.gallery.length}
              </span>
              {galleryIdx > 0 && (
                <button
                  type="button"
                  onClick={() => setGalleryIdx((i) => Math.max(0, i - 1))}
                  aria-label="Previous slide"
                  className="absolute left-3 top-1/2 -translate-y-1/2 w-8 h-8 rounded-full bg-black/65 text-white flex items-center justify-center hover:bg-black/85"
                >
                  <ChevronLeft className="w-4 h-4" />
                </button>
              )}
              {galleryIdx < post.gallery.length - 1 && (
                <button
                  type="button"
                  onClick={() => setGalleryIdx((i) => Math.min(post.gallery!.length - 1, i + 1))}
                  aria-label="Next slide"
                  className="absolute right-14 top-1/2 -translate-y-1/2 w-8 h-8 rounded-full bg-black/65 text-white flex items-center justify-center hover:bg-black/85"
                >
                  <ChevronRight className="w-4 h-4" />
                </button>
              )}
            </>
          )}

          {/* Floating Right-Edge Vertical Action Rail */}
          <div className="absolute right-2.5 top-1/2 -translate-y-1/2 z-10 flex flex-col items-center gap-1.5 py-2 px-1 rounded-full bg-black/60 backdrop-blur-md border border-white/15 text-white">
            <button
              type="button"
              data-reddit-only
              onClick={() => votePost(post, 1)}
              aria-label={`Upvote ${post.title}`}
              className="w-8 h-8 flex items-center justify-center rounded-full hover:bg-white/15"
              style={{ color: post.likes === 1 ? 'var(--upvote)' : '#ffffff' }}
            >
              <ArrowBigUp className={`w-4 h-4 ${post.likes === 1 ? 'fill-current' : ''}`} />
            </button>
            <span className="font-mono-tabular text-[10.5px] font-semibold leading-none">
              {formatScore(post.score)}
            </span>
            <button
              type="button"
              data-reddit-only
              onClick={() => votePost(post, -1)}
              aria-label={`Downvote ${post.title}`}
              className="w-8 h-8 flex items-center justify-center rounded-full hover:bg-white/15"
              style={{ color: post.likes === -1 ? 'var(--downvote)' : '#ffffff' }}
            >
              <ArrowBigDown className={`w-4 h-4 ${post.likes === -1 ? 'fill-current' : ''}`} />
            </button>
            <span className="w-4 h-px bg-white/15 my-0.5" />
            <AppLink
 data-reddit-only=""
              to={postPath(post)}
              onClick={() => openComments(post)}
              aria-label={`Open ${post.numComments} comments`}
              className="flex flex-col items-center gap-0.5 py-1 px-1 rounded-full hover:bg-white/15"
            >
              <MessageSquare className="w-3.5 h-3.5" />
              <span className="font-mono-tabular text-[10px]">{formatScore(post.numComments)}</span>
            </AppLink>
            <button
              type="button"
              data-reddit-only
              onClick={() => toggleSavePost(post)}
              aria-label={post.saved ? 'Unsave post' : 'Save post'}
              className="w-8 h-8 flex items-center justify-center rounded-full hover:bg-white/15"
              style={{ color: post.saved ? 'var(--save)' : '#ffffff' }}
            >
              <Bookmark className={`w-3.5 h-3.5 ${post.saved ? 'fill-current' : ''}`} />
            </button>
            <button
              type="button"
              onClick={() => onOpenReel(galleryIdx)}
              aria-label="Open fullscreen"
              className="w-8 h-8 flex items-center justify-center rounded-full hover:bg-white/15"
            >
              <Maximize2 className="w-3.5 h-3.5" />
            </button>
          </div>

          {/* Bottom Scrim Overlay for non-video/non-embed media */}
          {!isVideoOrEmbed && !activeGalleryItem?.mp4Url && visualSrc && !imgFailed && (
            <div className="pointer-events-none absolute inset-x-0 bottom-0 px-4 pr-16 pb-3.5 pt-14 bg-gradient-to-t from-black/90 via-black/50 to-transparent text-white">
              <div className="pointer-events-auto flex items-center flex-wrap gap-x-1.5 text-[11.5px] text-white/80">
                <AppLink
                  data-prefetch-sub={post.subreddit}
                to={post.origin ? post.url : subPath(post.subreddit)}
                onClick={openSource}
                  className="font-semibold text-white hover:underline"
                >
                  {subName}
                </AppLink>
                <span>·</span>
                <span>{formatRelativeAge(post.createdUtc)}</span>
                {isRanked(post) && settings.showEqualizerMath && (
                  <>
                    <span>·</span>
                    <span className="font-mono-tabular font-semibold" style={{ color: 'var(--accent)' }}>
                      {post.badgeText}
                    </span>
                  </>
                )}
              </div>
              <AppLink
                to={postPath(post)}
                onClick={() => openComments(post)}
                className="pointer-events-auto text-left block mt-0.5"
              >
                <h2 className="font-display text-sm sm:text-base font-semibold leading-snug text-white line-clamp-2 hover:underline">
                  {post.title}
                </h2>
              </AppLink>
            </div>
          )}
        </div>
      </article>
    );
  }

  // ==============================================================
  // COMPACT LAYOUT (High-density Continuum/Sync list row)
  // ==============================================================
  if (layoutMode === 'compact') {
    return (
      <article
        ref={cardRef}
        data-post-id={post.id}
        data-post-link={postPath(post)}
        data-origin={post.origin}
        className="flex items-center gap-3 px-3.5 py-2.5 border-b transition-colors hover:bg-[var(--bg-hover)]"
        style={{
          borderColor: 'var(--border-subtle)',
          backgroundColor: isSelected ? 'var(--accent-soft)' : 'var(--bg-surface)',
          opacity: isRead ? 0.72 : 1,
        }}
      >
        {/* Compact Vote Column */}
        <div className="flex flex-col items-center w-11 shrink-0">
          <button
            type="button"
            data-reddit-only
            onClick={() => votePost(post, 1)}
            aria-label={`Upvote ${post.title}`}
            className="p-1 rounded hover:bg-[var(--bg-hover)]"
            style={{ color: post.likes === 1 ? 'var(--upvote)' : 'var(--text-muted)' }}
          >
            <ArrowBigUp className={`w-4 h-4 ${post.likes === 1 ? 'fill-current' : ''}`} />
          </button>
          <span
            className="font-mono-tabular text-xs font-semibold"
            style={{
              color:
                post.likes === 1
                  ? 'var(--upvote)'
                  : post.likes === -1
                    ? 'var(--downvote)'
                    : 'var(--text-secondary)',
            }}
          >
            {formatScore(post.score)}
          </span>
        </div>

        {/* Title & Quiet Metadata */}
        <div className="flex-1 min-w-0">
          <div className="flex items-center flex-wrap gap-x-1.5 gap-y-0.5 text-xs" style={{ color: 'var(--text-muted)' }}>
            <AppLink
              data-prefetch-sub={post.subreddit}
                to={post.origin ? post.url : subPath(post.subreddit)}
                onClick={openSource}
              className="font-semibold hover:underline"
              style={{ color: 'var(--text-secondary)' }}
            >
              {subName}
            </AppLink>
            <span aria-hidden="true">·</span>
            <span>{formatRelativeAge(post.createdUtc)}</span>
            {isRanked(post) && settings.showEqualizerMath && (
              <>
                <span aria-hidden="true">·</span>
                <span className="font-mono-tabular font-medium" style={{ color: 'var(--accent)' }}>
                  {post.badgeText}
                </span>
              </>
            )}
            {post.over18 && (
              <>
                <span aria-hidden="true">·</span>
                <span className="font-semibold text-red-400">NSFW</span>
              </>
            )}
          </div>
          <AppLink
            to={postPath(post)}
            onClick={() => openComments(post)}
            className="text-left block w-full mt-0.5"
          >
            <h3
              className="font-display text-[14.5px] font-semibold leading-snug line-clamp-2 hover:underline"
              style={{ color: 'var(--text-primary)' }}
            >
              {post.title}
            </h3>
          </AppLink>
          <div className="mt-1 flex items-center gap-3 text-xs" style={{ color: 'var(--text-muted)' }}>
            <AppLink
 data-reddit-only=""
              to={postPath(post)}
              onClick={() => openComments(post)}
              className="hover:underline font-mono-tabular"
            >
              {post.numComments} comments
            </AppLink>
            <button
              type="button"
              data-reddit-only
              onClick={() => toggleSavePost(post)}
              className="hover:underline"
              style={{ color: post.saved ? 'var(--save)' : 'var(--text-muted)' }}
            >
              {post.saved ? 'Saved' : 'Save'}
            </button>
            {post.origin === 'rule34' ? (
              <span className="truncate">{post.author}</span>
            ) : (
              <AppLink
                to={userPath(post.author)}
                onClick={() => openUserProfile(post.author)}
                className="hover:underline truncate"
              >
                u/{post.author}
              </AppLink>
            )}
          </div>
        </div>

        {/* Right Square Media Thumbnail */}
        {(post.thumbnailUrl || displayImage) && !imgFailed && (
          <button
            type="button"
            onClick={() => onOpenReel(0)}
            onMouseEnter={() => warmFullscreenMedia(0)}
            aria-label={`Preview media for ${post.title}`}
            className="relative w-[68px] h-[68px] rounded-[var(--radius-control)] overflow-hidden shrink-0 border"
            style={{
              backgroundColor: 'var(--bg-stage)',
              borderColor: 'var(--border-subtle)',
            }}
          >
            <img
              src={post.thumbnailUrl || displayImage}
              alt={post.title}
              referrerPolicy="no-referrer"
              loading="lazy"
              onError={() => setImgFailed(true)}
              className={`w-full h-full object-cover ${shouldBlurNsfw ? 'blur-md scale-110' : ''}`}
            />
            {post.mediaKind === 'video' && (
              <span className="absolute bottom-1 right-1 bg-black/70 text-white p-0.5 rounded">
                <Play className="w-3 h-3 fill-current" />
              </span>
            )}
          </button>
        )}
      </article>
    );
  }

  // ==============================================================
  // GALLERY / VISUAL WALL CARD (Infinite-inspired media tile)
  // ==============================================================
  if (layoutMode === 'gallery') {
    return (
      <article
        ref={cardRef}
        data-post-id={post.id}
        data-post-link={postPath(post)}
        data-origin={post.origin}
        className="group flex flex-col overflow-hidden border transition-colors"
        style={{
          backgroundColor: 'var(--bg-surface)',
          borderColor: isSelected ? 'var(--accent)' : 'var(--border-subtle)',
          borderRadius: 'var(--radius-card)',
          opacity: isRead ? 0.78 : 1,
        }}
      >
        <div
          className="relative aspect-[4/3] w-full overflow-hidden flex items-center justify-center"
          style={{ backgroundColor: 'var(--bg-stage)' }}
        >
          {displayImage && !imgFailed ? (
            <button
              type="button"
              onClick={() => {
                if (shouldBlurNsfw) setNsfwRevealed(true);
                else onOpenReel(0);
              }}
              onPointerEnter={() => warmFullscreenMedia(0)}
              onTouchStart={() => warmFullscreenMedia(0)}
              aria-label={`Open ${post.title} in fullscreen`}
              className="w-full h-full block"
            >
              <ProgressiveImage
                src={displayImage}
                previewSrc={previewPlaceholder}
                alt={post.title}
                loading={isLead ? 'eager' : 'lazy'}
                fetchPriority={isLead ? 'high' : 'auto'}
                onLoad={() => markImageLoaded(displayImage)}
                onError={() => setImgFailed(true)}
                className={`w-full h-full object-cover transition-transform duration-300 group-hover:scale-[1.02] ${
                  shouldBlurNsfw ? 'blur-2xl scale-110' : ''
                }`}
              />
            </button>
          ) : (
            <AppLink
 data-reddit-only=""
              to={postPath(post)}
              onClick={() => openComments(post)}
              className="w-full h-full p-5 flex flex-col justify-between text-left"
              style={{ backgroundColor: 'var(--bg-elevated)' }}
            >
              <span className="text-xs font-medium" style={{ color: 'var(--accent)' }}>
                {subName}
              </span>
              <p className="font-display text-sm font-semibold line-clamp-4" style={{ color: 'var(--text-primary)' }}>
                {post.title}
              </p>
              <span className="text-xs font-mono-tabular" style={{ color: 'var(--text-muted)' }}>
                {post.numComments} comments
              </span>
            </AppLink>
          )}

          {shouldBlurNsfw && (
            <div className="pointer-events-none absolute inset-0 flex items-center justify-center bg-black/40 text-white text-xs font-medium">
              Tap to reveal NSFW
            </div>
          )}

          {post.gallery && post.gallery.length > 1 && (
            <span className="pointer-events-none absolute top-2.5 right-2.5 px-2 py-0.5 rounded bg-black/70 text-white font-mono-tabular text-[11px]">
              1/{post.gallery.length}
            </span>
          )}
        </div>

        <div className="p-3 space-y-1.5">
          <div className="flex items-center justify-between gap-2 text-xs" style={{ color: 'var(--text-muted)' }}>
            <AppLink
              data-prefetch-sub={post.subreddit}
                to={post.origin ? post.url : subPath(post.subreddit)}
                onClick={openSource}
              className="font-semibold truncate hover:underline"
              style={{ color: 'var(--text-secondary)' }}
            >
              {subName}
            </AppLink>
            {isRanked(post) && settings.showEqualizerMath && (
              <span className="font-mono-tabular shrink-0" style={{ color: 'var(--accent)' }}>
                {post.badgeText}
              </span>
            )}
          </div>

          <AppLink
            to={postPath(post)}
            onClick={() => openComments(post)}
            className="text-left block w-full"
          >
            <h3
              className="font-display text-[13.5px] font-semibold leading-snug line-clamp-2 hover:underline"
              style={{ color: 'var(--text-primary)' }}
            >
              {post.title}
            </h3>
          </AppLink>

          <div className="pt-1 flex items-center justify-between text-xs" style={{ color: 'var(--text-muted)' }}>
            <div className="flex items-center gap-2">
              <button
                type="button"
                data-reddit-only
                onClick={() => votePost(post, 1)}
                aria-label={`Upvote ${post.title}`}
                className="flex items-center gap-1 hover:text-[var(--upvote)]"
                style={{ color: post.likes === 1 ? 'var(--upvote)' : 'var(--text-secondary)' }}
              >
                <ArrowBigUp className={`w-4 h-4 ${post.likes === 1 ? 'fill-current' : ''}`} />
                <span className="font-mono-tabular">{formatScore(post.score)}</span>
              </button>
              <AppLink
 data-reddit-only=""
                to={postPath(post)}
                onClick={() => openComments(post)}
                aria-label={`Open ${post.numComments} comments`}
                className="flex items-center gap-1 hover:underline"
              >
                <MessageSquare className="w-3.5 h-3.5" />
                <span className="font-mono-tabular">{post.numComments}</span>
              </AppLink>
            </div>
            <button
              type="button"
              data-reddit-only
              onClick={() => toggleSavePost(post)}
              aria-label={post.saved ? 'Unsave post' : 'Save post'}
              style={{ color: post.saved ? 'var(--save)' : 'var(--text-muted)' }}
            >
              <Bookmark className={`w-3.5 h-3.5 ${post.saved ? 'fill-current' : ''}`} />
            </button>
          </div>
        </div>
      </article>
    );
  }

  // ==============================================================
  // STANDARD CARD & SPLIT STREAM ANATOMY (Continuum-inspired)
  // ==============================================================
  const isMediaCard =
    post.mediaKind === 'video' ||
    post.mediaKind === 'gif' ||
    post.mediaKind === 'gallery' ||
    Boolean(displayImage && !imgFailed && post.mediaKind !== 'embed');
  // Strips and grids already lay out several pictures, so only one-at-a-time media is fitted
  const isFittable =
    layoutMode === 'autofit' &&
    isMediaCard &&
    !shouldBlurNsfw &&
    !(post.isComic && comicExpanded) &&
    (post.mediaKind !== 'gallery' || galleryView === 'carousel');
  const fit = isFittable
    ? autoFitStyles(
        settings.autoFitDirection,
        postMediaAspect(post, galleryIdx) || (post.mediaKind === 'gallery' ? null : loadedAspect),
        settings.autoFitMarginPx,
      )
    : null;
  const mediaAspect = postMediaAspect(post, galleryIdx);
  const reserved = reservedPicture(mediaAspect, post.gallery?.[galleryIdx]?.width || post.imageWidth);
  const reservedVid = reservedVideo(mediaAspect);
  const cardWidth =
    layoutMode === 'autofit' ? fit?.card.width || 'min(100%, var(--autofit-text))' : undefined;
  const fitImageClass = `w-full ${fit?.stretches ? 'object-fill' : fit?.crops ? 'object-cover' : 'h-auto object-contain'}`;

  const padClass =
    settings.feedDensity === 'seamless'
      ? 'px-2.5 sm:px-3.5 py-1.5 sm:py-2'
      : settings.feedDensity === 'compact'
        ? 'px-3 sm:px-4 py-1.5 sm:py-2.5'
        : 'px-3 sm:px-4 md:px-5 py-2 sm:py-2.5';

  return (
    <article
      ref={cardRef}
      data-post-id={post.id}
      data-post-link={postPath(post)}
      data-origin={post.origin}
      onTouchStart={handleCardTouchStart}
      onTouchEnd={handleCardTouchEnd}
      className="border overflow-hidden transition-colors"
      style={{
        backgroundColor: 'var(--bg-surface)',
        borderColor: isSelected ? 'var(--accent)' : 'var(--border-subtle)',
        borderRadius: 'var(--radius-card)',
        opacity: isRead ? 0.8 : 1,
        width: cardWidth,
        marginInline: cardWidth ? 'auto' : undefined,
      }}
    >
      {/* 1. Compact Single-Line Metadata Header */}
      <div className={`${padClass} pb-1.5 sm:pb-2 flex items-start justify-between gap-2`}>
        <div className="min-w-0 space-y-0.5 sm:space-y-1 flex-1">
          <div
            data-testid="post-meta-line"
            className="flex items-center flex-nowrap overflow-hidden whitespace-nowrap gap-1 text-[11px] sm:text-xs leading-tight"
            style={{ color: 'var(--text-muted)' }}
          >
            <AppLink
              data-prefetch-sub={post.subreddit}
                to={post.origin ? post.url : subPath(post.subreddit)}
                onClick={openSource}
              className="font-semibold hover:underline truncate max-w-[38%] shrink-0"
              style={{ color: 'var(--text-primary)' }}
            >
              {subName}
            </AppLink>
            <span aria-hidden="true" className="shrink-0">·</span>
            {post.origin === 'rule34' ? (
              <span className="truncate min-w-0">{post.author}</span>
            ) : (
              <AppLink
                to={userPath(post.author)}
                onClick={() => openUserProfile(post.author)}
                className="hover:underline truncate min-w-0"
              >
                u/{post.author}
              </AppLink>
            )}
            {authorTag && (
              <button
                type="button"
                onClick={() => {
                  setTagDraft(authorTag.label);
                  setTagEditorOpen((v) => !v);
                }}
                title={authorTag.note || 'Edit user tag'}
                className="font-mono-tabular text-[10.5px] font-semibold hover:underline shrink-0"
                style={{ color: 'var(--accent)' }}
              >
                [{authorTag.label}]
              </button>
            )}
            <span aria-hidden="true" className="shrink-0">·</span>
            <span className="shrink-0">{formatRelativeAge(post.createdUtc)}</span>

            {isRanked(post) && settings.showEqualizerMath && (
              <>
                <span aria-hidden="true" className="shrink-0">·</span>
                <button
                  type="button"
                  onClick={() => setMathOpen((v) => !v)}
                  title="Show equalization math"
                  className="font-mono-tabular font-medium hover:underline shrink-0"
                  style={{ color: 'var(--accent)' }}
                >
                  {post.badgeText}
                </button>
              </>
            )}

            {settings.showPostFlairs && post.flairText && (
              <>
                <span aria-hidden="true" className="hidden sm:inline shrink-0">·</span>
                <span className="hidden sm:inline truncate max-w-[140px]" style={{ color: 'var(--text-secondary)' }}>
                  {post.flairText}
                </span>
              </>
            )}

            {post.over18 && (
              <>
                <span aria-hidden="true" className="shrink-0">·</span>
                <span className="font-semibold text-red-400 shrink-0">NSFW</span>
              </>
            )}
          </div>

          {/* Inline RES User Tag Editor */}
          {tagEditorOpen && settings.enableUserTags && post.author !== '[deleted]' && (
            <form
              onSubmit={(e) => {
                e.preventDefault();
                setUserTag(post.author, tagDraft, authorTag?.note || '', authorTag?.color || 'cobalt');
                setTagEditorOpen(false);
              }}
              className="flex items-center gap-1.5 py-1"
            >
              <input
                type="text"
                value={tagDraft}
                onChange={(e) => setTagDraft(e.target.value)}
                placeholder={`Tag u/${post.author} (blank to clear)...`}
                autoFocus
                className="flex-1 max-w-[220px] px-2.5 py-1 rounded-md border bg-transparent text-xs"
                style={{ borderColor: 'var(--border-strong)', color: 'var(--text-primary)' }}
              />
              <button
                type="submit"
                className="px-2.5 py-1 rounded-md text-xs font-semibold"
                style={{ backgroundColor: 'var(--accent)', color: 'var(--accent-fg)' }}
              >
                Save
              </button>
              <button
                type="button"
                onClick={() => setTagEditorOpen(false)}
                className="px-2 py-1 rounded-md text-xs hover:bg-[var(--bg-hover)]"
                style={{ color: 'var(--text-muted)' }}
              >
                Cancel
              </button>
            </form>
          )}

          {/* Expandable Equalization Math Readout */}
          {isRanked(post) && mathOpen && (
            <div
              className="px-3 py-2 rounded-lg text-xs font-mono-tabular flex flex-wrap items-center gap-x-4 gap-y-1 border"
              style={{
                backgroundColor: 'var(--bg-elevated)',
                borderColor: 'var(--border-subtle)',
                color: 'var(--text-secondary)',
              }}
            >
              <span>Raw score: {post.score.toLocaleString()}</span>
              <span>Sub median: {Math.round(post.subMedian).toLocaleString()}</span>
              <span>Ratio: {post.relativeScore.toFixed(2)}×</span>
              <span>Weight: {post.weight.toFixed(1)}×</span>
              <span>Z-score: {post.zScore >= 0 ? '+' : ''}{post.zScore.toFixed(2)}σ</span>
            </div>
          )}

          {/* Crosspost Attribution */}
          {post.crosspostParentSub && (
            <div className="text-xs" style={{ color: 'var(--text-muted)' }}>
              Crossposted from{' '}
              <AppLink
                to={subPath(post.crosspostParentSub!)}
                onClick={() => openSubreddit(post.crosspostParentSub!)}
                className="hover:underline font-medium"
                style={{ color: 'var(--text-secondary)' }}
              >
                r/{post.crosspostParentSub}
              </AppLink>
            </div>
          )}

          {/* Clean Display Title */}
          <AppLink
            to={postPath(post)}
            onClick={() => openComments(post)}
            className="text-left block w-full group"
          >
            <h2
              className="font-display text-[15px] sm:text-[17px] md:text-[18px] font-semibold leading-snug max-w-[72ch] group-hover:underline"
              style={{ color: 'var(--text-primary)' }}
            >
              {post.title}
            </h2>
          </AppLink>
        </div>
      </div>

      {/* 2. Full-Bleed Darkroom Media Stage */}
      {post.mediaKind === 'self' && post.selftext && (
        <div className="px-4 md:px-5 pb-3 max-w-[72ch]" style={{ color: 'var(--text-secondary)' }}>
          <div className="line-clamp-5">
            <MarkdownRenderer
              text={post.selftext}
              onSubredditClick={openSubreddit}
              onUserClick={openUserProfile}
            />
          </div>
        </div>
      )}

      {post.mediaKind === 'video' || post.mediaKind === 'gif' ? (
        post.video && (
          <div className="relative" style={{ backgroundColor: 'var(--bg-stage)' }}>
            {shouldBlurNsfw ? (
              <button
                type="button"
                onClick={() => setNsfwRevealed(true)}
                className="w-full py-20 flex flex-col items-center justify-center gap-2 text-sm text-white/85"
              >
                <Eye className="w-5 h-5" />
                <span>NSFW media blurred — tap to reveal</span>
              </button>
            ) : (
              <UniversalMediaPlayer
                video={post.video}
                post={post}
                title={post.title}
                sourceUrl={post.url}
                onOpenFullscreen={onOpenReel}
                boxStyle={fit?.media || reservedVid}
                boxCrops={fit?.crops}
                boxStretches={fit?.stretches}
                onAspect={fit ? setLoadedAspect : undefined}
              />
            )}
          </div>
        )
      ) : post.mediaKind === 'gallery' && post.gallery && post.gallery.length > 0 ? (
        <div className="relative" style={{ backgroundColor: 'var(--bg-stage)' }}>
          {shouldBlurNsfw ? (
            <button
              type="button"
              onClick={() => setNsfwRevealed(true)}
              className="w-full py-20 flex flex-col items-center justify-center gap-2 text-sm text-white/85"
            >
              <Eye className="w-5 h-5" />
              <span>NSFW gallery ({post.gallery.length} items) — tap to reveal</span>
            </button>
          ) : (
            <>
              {/* Gallery Mode Selector */}
              <div className="flex items-center justify-between px-3 py-2 text-xs text-white/75 border-b border-white/10">
                <span className="font-mono-tabular">
                  {galleryView === 'carousel'
                    ? `${isGifGallery ? 'GIF' : 'Slide'} ${galleryIdx + 1} of ${post.gallery.length}`
                    : `${post.gallery.length} ${isGifGallery ? 'GIFs' : 'images'}`}
                </span>
                <div className="flex items-center gap-1">
                  {(['carousel', 'grid', 'comic'] as const).map((mode) => (
                    <button
                      key={mode}
                      type="button"
                      onClick={() => setGalleryView(mode)}
                      className={`px-2 py-0.5 rounded capitalize ${
                        galleryView === mode ? 'bg-white/20 text-white' : 'hover:bg-white/10'
                      }`}
                    >
                      {mode === 'comic' ? 'Strip' : mode}
                    </button>
                  ))}
                </div>
              </div>

              {galleryView === 'carousel' && (
                <div
                  data-gallery-carousel="true"
                  className="relative flex items-center justify-center min-h-[260px]"
                  onPointerEnter={() => warmFullscreenMedia(galleryIdx)}
                  onTouchStart={handleGalleryTouchStart}
                  onTouchEnd={handleGalleryTouchEnd}
                >
                  {post.gallery[galleryIdx]?.mp4Url ? (
                    <UniversalMediaPlayer
                      video={{
                        mp4Url: post.gallery[galleryIdx].mp4Url,
                        posterUrl: post.gallery[galleryIdx].url,
                        sourceUrl: post.url,
                        hasAudio: false,
                        isGif: true,
                      }}
                      title={post.gallery[galleryIdx].caption || post.title}
                      sourceUrl={post.url}
                      onOpenFullscreen={() => onOpenReel(galleryIdx, toReelViewMode())}
                      boxStyle={fit?.media || reservedVid}
                      boxCrops={fit?.crops}
                      boxStretches={fit?.stretches}
                    />
                  ) : (
                    <ProgressiveImage
                      src={resolveGalleryItemUrlForQuality(post.gallery[galleryIdx], activeMediaQuality)}
                      previewSrc={post.gallery[galleryIdx]?.lowUrl || post.gallery[galleryIdx]?.url}
                      alt={post.gallery[galleryIdx]?.caption || post.title}
                      loading={isLead ? 'eager' : 'lazy'}
                      fetchPriority={isLead ? 'high' : 'auto'}
                      onLoad={() =>
                        markImageLoaded(
                          resolveGalleryItemUrlForQuality(post.gallery![galleryIdx], activeMediaQuality),
                        )
                      }
                      onClick={() => onOpenReel(galleryIdx, toReelViewMode())}
                      style={fit?.media || reserved}
                      className={`cursor-zoom-in ${
                        fit ? fitImageClass : 'max-h-[72vh] w-auto max-w-full object-contain'
                      }`}
                    />
                  )}
                  {galleryIdx > 0 && (
                    <button
                      type="button"
                      onClick={() => setGalleryIdx((i) => Math.max(0, i - 1))}
                      aria-label="Previous slide"
                      className="absolute left-2.5 top-1/2 -translate-y-1/2 w-8 h-8 md:w-9 md:h-9 rounded-full bg-black/65 text-white flex items-center justify-center hover:bg-black/85"
                    >
                      <ChevronLeft className="w-4 h-4 md:w-5 md:h-5" />
                    </button>
                  )}
                  {galleryIdx < post.gallery.length - 1 && (
                    <button
                      type="button"
                      onClick={() =>
                        setGalleryIdx((i) => Math.min(post.gallery!.length - 1, i + 1))
                      }
                      aria-label="Next slide"
                      className="absolute right-2.5 top-1/2 -translate-y-1/2 w-8 h-8 md:w-9 md:h-9 rounded-full bg-black/65 text-white flex items-center justify-center hover:bg-black/85"
                    >
                      <ChevronRight className="w-4 h-4 md:w-5 md:h-5" />
                    </button>
                  )}
                  {post.gallery[galleryIdx]?.caption && (
                    <div className="absolute bottom-0 inset-x-0 px-4 py-2 bg-gradient-to-t from-black/80 to-transparent text-xs text-white/90">
                      {post.gallery[galleryIdx].caption}
                    </div>
                  )}
                </div>
              )}

              {galleryView === 'grid' && (
                <div className="grid grid-cols-2 gap-0.5">
                  {post.gallery.slice(0, 4).map((item, idx) => (
                    <button
                      key={item.id}
                      type="button"
                      onClick={() => onOpenReel(idx, 'slide')}
                      onPointerEnter={() => warmFullscreenMedia(idx)}
                      className="relative aspect-square overflow-hidden"
                    >
                      {item.mp4Url ? (
                        <video
                          src={item.mp4Url}
                          poster={item.url}
                          playsInline
                          autoPlay
                          loop
                          muted
                          className="w-full h-full object-cover"
                        />
                      ) : (
                        <PostPictureLink>
                          <img
                            src={item.gifUrl || item.url}
                            alt={item.caption || `${post.title} ${idx + 1}`}
                            referrerPolicy="no-referrer"
                            loading="lazy"
                            onLoad={() => markImageLoaded(item.url)}
                            className="w-full h-full object-cover"
                          />
                        </PostPictureLink>
                      )}
                      {idx === 3 && post.gallery!.length > 4 && (
                        <div className="absolute inset-0 bg-black/60 flex items-center justify-center text-white font-display font-semibold text-lg">
                          +{post.gallery!.length - 4}
                        </div>
                      )}
                    </button>
                  ))}
                </div>
              )}

              {galleryView === 'comic' && (
                <div className="max-h-[75vh] overflow-y-auto flex flex-col items-center">
                  {post.gallery.map((item, idx) =>
                    item.mp4Url ? (
                      <div key={item.id} className="w-full max-w-[780px]">
                        <UniversalMediaPlayer
                          video={{
                            mp4Url: item.mp4Url,
                            posterUrl: item.url,
                            sourceUrl: post.url,
                            hasAudio: false,
                            isGif: true,
                          }}
                          title={item.caption || `${post.title} clip ${idx + 1}`}
                          sourceUrl={post.url}
                          onOpenFullscreen={() => onOpenReel(idx, 'comic')}
                        />
                      </div>
                    ) : (
                      <img
                        key={item.id}
                        src={resolveGalleryItemUrlForQuality(item, activeMediaQuality)}
                        alt={item.caption || `${post.title} page ${idx + 1}`}
                        referrerPolicy="no-referrer"
                        loading="lazy"
                        decoding="async"
                        onLoad={() =>
                          markImageLoaded(resolveGalleryItemUrlForQuality(item, activeMediaQuality))
                        }
                        onPointerEnter={() => warmFullscreenMedia(idx)}
                        onClick={() => onOpenReel(idx, 'comic')}
                        className="w-full max-w-[780px] h-auto cursor-zoom-in"
                      />
                    ),
                  )}
                </div>
              )}
            </>
          )}
        </div>
      ) : post.mediaKind === 'embed' && post.embed ? (
        <div className="relative w-full" style={{ backgroundColor: 'var(--bg-stage)' }}>
          {shouldBlurNsfw ? (
            <button
              type="button"
              onClick={() => setNsfwRevealed(true)}
              className="w-full py-20 flex flex-col items-center justify-center gap-2 text-sm text-white/85"
            >
              <Eye className="w-5 h-5" />
              <span>NSFW embed blurred — tap to reveal</span>
            </button>
          ) : (
            <UniversalEmbedPlayer
              embed={post.embed}
              title={post.title}
              sourceUrl={post.url}
              onOpenFullscreen={() => onOpenReel(0)}
            />
          )}
        </div>
      ) : displayImage && !imgFailed ? (
        <div
          className="relative w-full flex flex-col items-center justify-center overflow-hidden"
          style={{ backgroundColor: 'var(--bg-stage)' }}
        >
          {shouldBlurNsfw ? (
            <button
              type="button"
              onClick={() => setNsfwRevealed(true)}
              className="w-full py-20 flex flex-col items-center justify-center gap-2 text-sm text-white/85"
            >
              <Eye className="w-5 h-5" />
              <span>NSFW image blurred — tap to reveal</span>
            </button>
          ) : (
            <>
              <button
                type="button"
                onClick={() => onOpenReel(0)}
                onPointerEnter={() => warmFullscreenMedia(0)}
                onTouchStart={() => warmFullscreenMedia(0)}
                aria-label={`View ${post.title} fullscreen`}
                className="w-full flex justify-center cursor-zoom-in"
              >
                <ProgressiveImage
                  key={imgRetryKey}
                  src={displayImage}
                  previewSrc={previewPlaceholder}
                  alt={post.title}
                  loading={isLead ? 'eager' : 'lazy'}
                  fetchPriority={isLead ? 'high' : 'auto'}
                  onLoad={() => markImageLoaded(displayImage)}
                  onError={() => setImgFailed(true)}
                  style={
                    fit?.media ||
                    (post.isComic && comicExpanded
                      ? mediaAspect ? { aspectRatio: String(mediaAspect) } : undefined
                      : reserved)
                  }
                  className={
                    post.isComic && comicExpanded
                      ? `w-full h-auto ${layoutMode === 'autofit' ? '' : 'max-w-[780px]'}`
                      : fit
                        ? fitImageClass
                        : 'max-h-[72vh] w-auto max-w-full object-contain'
                  }
                />
              </button>
              {post.isComic && (
                <button
                  type="button"
                  onClick={() => setComicExpanded((v) => !v)}
                  className="w-full py-2 text-xs font-medium border-t border-white/10 text-white/85 hover:bg-white/10"
                >
                  {comicExpanded ? 'Collapse comic strip' : 'Read full vertical comic strip'}
                </button>
              )}
            </>
          )}
        </div>
      ) : displayImage && imgFailed ? (
        <div
          className="w-full py-10 px-5 flex flex-col items-center justify-center gap-2.5 text-center"
          style={{ backgroundColor: 'var(--bg-stage)', color: 'var(--text-secondary)' }}
        >
          <ImageOff className="w-5 h-5 text-red-400" />
          <div className="text-xs font-medium" style={{ color: 'var(--text-primary)' }}>
            Image could not be loaded (it may have been deleted or removed).
          </div>
          <div className="flex flex-wrap items-center justify-center gap-2 pt-1">
            <button
              type="button"
              onClick={() => {
                setImgFailed(false);
                setImgRetryKey((k) => k + 1);
              }}
              className="px-3 py-1.5 rounded-lg text-xs font-medium flex items-center gap-1.5 border hover:bg-[var(--bg-hover)]"
              style={{ borderColor: 'var(--border-strong)', color: 'var(--text-primary)' }}
            >
              <RotateCw className="w-3.5 h-3.5" />
              <span>Retry</span>
            </button>
            {safeExternalUrl && (
              <a
                href={safeExternalUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="px-3 py-1.5 rounded-lg text-xs font-medium flex items-center gap-1.5 border hover:bg-[var(--bg-hover)]"
                style={{ borderColor: 'var(--border-strong)', color: 'var(--text-secondary)' }}
              >
                <ExternalLink className="w-3.5 h-3.5" />
                <span>Open original</span>
              </a>
            )}
          </div>
        </div>
      ) : post.mediaKind === 'link' && safeExternalUrl ? (
        <div className="px-4 md:px-5 pb-3">
          <a
            href={safeExternalUrl}
            target="_blank"
            rel="noopener noreferrer"
            className="flex items-center justify-between gap-3 px-3.5 py-2.5 rounded-[var(--radius-control)] border text-xs transition-colors hover:bg-[var(--bg-hover)]"
            style={{
              borderColor: 'var(--border-subtle)',
              color: 'var(--text-secondary)',
            }}
          >
            <span className="truncate font-mono-tabular">{post.domain}</span>
            <ExternalLink className="w-3.5 h-3.5 shrink-0" />
          </a>
        </div>
      ) : null}

      {/* 3. Slim Action Footer (media-first proportions; wraps & stays compact in autofit so icons never clip) */}
      <div
        data-testid="post-action-footer"
        className={`${
          layoutMode === 'autofit' ? 'px-2 py-1' : 'px-2 sm:px-4 md:px-5 py-1 sm:py-1.5'
        } flex flex-wrap items-center justify-between gap-x-1 gap-y-0.5 border-t`}
        style={{ borderColor: 'var(--border-subtle)' }}
      >
        <div className="flex items-center flex-wrap gap-0.5 md:gap-1 min-w-0">
          {/* Upvote / Score / Downvote */}
          <div className="flex items-center">
            <button
              type="button"
              data-reddit-only
              onClick={() => votePost(post, 1)}
              aria-label={`Upvote ${post.title}`}
              aria-pressed={post.likes === 1}
              className="min-h-[28px] min-w-[26px] md:min-h-[32px] md:min-w-[32px] flex items-center justify-center rounded-lg hover:bg-[var(--bg-hover)] transition-colors"
              style={{ color: post.likes === 1 ? 'var(--upvote)' : 'var(--text-secondary)' }}
            >
              <ArrowBigUp className={`w-4 h-4 md:w-[18px] md:h-[18px] ${post.likes === 1 ? 'fill-current' : ''}`} />
            </button>

            <span
              className="font-mono-tabular text-[11.5px] md:text-xs font-semibold px-0.5 select-none"
              style={{
                color:
                  post.likes === 1
                    ? 'var(--upvote)'
                    : post.likes === -1
                      ? 'var(--downvote)'
                      : 'var(--text-primary)',
              }}
            >
              {formatScore(post.score)}
            </span>

            <button
              type="button"
              data-reddit-only
              onClick={() => votePost(post, -1)}
              aria-label={`Downvote ${post.title}`}
              aria-pressed={post.likes === -1}
              className="min-h-[28px] min-w-[26px] md:min-h-[32px] md:min-w-[32px] flex items-center justify-center rounded-lg hover:bg-[var(--bg-hover)] transition-colors"
              style={{ color: post.likes === -1 ? 'var(--downvote)' : 'var(--text-secondary)' }}
            >
              <ArrowBigDown
                className={`w-4 h-4 md:w-[18px] md:h-[18px] ${post.likes === -1 ? 'fill-current' : ''}`}
              />
            </button>
          </div>

          {/* Comments */}
          <AppLink
 data-reddit-only=""
            to={postPath(post)}
            onClick={() => openComments(post)}
            aria-label={`Open ${post.numComments} comments for ${post.title}`}
            className="min-h-[28px] md:min-h-[32px] px-1.5 md:px-2 flex items-center gap-1 rounded-lg text-[11.5px] md:text-xs hover:bg-[var(--bg-hover)] transition-colors"
            style={{ color: 'var(--text-secondary)' }}
          >
            <MessageSquare className="w-3.5 h-3.5" />
            <span className="font-mono-tabular">{post.numComments}</span>
          </AppLink>

          {/* Save */}
          <button
            type="button"
            data-reddit-only
            onClick={() => toggleSavePost(post)}
            aria-label={post.saved ? `Unsave ${post.title}` : `Save ${post.title}`}
            aria-pressed={post.saved}
            className="min-h-[28px] md:min-h-[32px] px-1.5 md:px-2 flex items-center gap-1 rounded-lg text-[11.5px] md:text-xs hover:bg-[var(--bg-hover)] transition-colors"
            style={{ color: post.saved ? 'var(--save)' : 'var(--text-secondary)' }}
          >
            <Bookmark className={`w-3.5 h-3.5 ${post.saved ? 'fill-current' : ''}`} />
            {layoutMode !== 'autofit' && (
              <span className="hidden sm:inline text-xs font-medium">
                {post.saved ? 'Saved' : 'Save'}
              </span>
            )}
          </button>

          {/* Share */}
          <button
            type="button"
            onClick={handleSharePost}
            aria-label={`Share ${post.title}`}
            title="Share post"
            className="min-h-[28px] min-w-[28px] md:min-h-[32px] px-1.5 flex items-center gap-1 rounded-lg text-[11.5px] md:text-xs hover:bg-[var(--bg-hover)] transition-colors"
            style={{ color: 'var(--text-secondary)' }}
          >
            <Share2 className="w-3.5 h-3.5" />
            {layoutMode !== 'autofit' && (
              <span className="hidden md:inline text-xs font-medium">Share</span>
            )}
          </button>
        </div>

        {/* Right Utilities + Overflow Menu */}
        <div className="flex items-center gap-0.5 md:gap-1 shrink-0 ml-auto">
          {['image', 'gallery', 'video', 'gif', 'embed'].includes(post.mediaKind) && (
            <>
              {post.mediaKind !== 'embed' && (
                <button
                  type="button"
                  onClick={handleDownloadMedia}
                  aria-label="Download media"
                  title="Download original media"
                  className={`${
                    layoutMode === 'autofit' ? 'flex' : 'hidden sm:flex'
                  } min-h-[28px] min-w-[28px] md:min-h-[30px] md:min-w-[30px] items-center justify-center rounded-lg hover:bg-[var(--bg-hover)]`}
                  style={{ color: 'var(--text-muted)' }}
                >
                  <Download className="w-3.5 h-3.5" />
                </button>
              )}
              <button
                type="button"
                onClick={() => onOpenReel(galleryIdx, post.gallery && post.gallery.length > 1 ? toReelViewMode() : undefined)}
                onPointerEnter={() => warmFullscreenMedia(galleryIdx)}
                aria-label="Open fullscreen"
                title="Open in Fullscreen Reel"
                className="min-h-[28px] min-w-[28px] md:min-h-[32px] md:min-w-[32px] flex items-center justify-center rounded-lg hover:bg-[var(--bg-hover)]"
                style={{ color: 'var(--text-muted)' }}
              >
                <Maximize2 className="w-3.5 h-3.5" />
              </button>
            </>
          )}

          {/* Overflow Menu */}
          <div className="relative" ref={menuRef}>
            <button
              type="button"
              onClick={() => {
                if (!menuOpen && !post.origin) prepareSuggestions(post);
                setMenuOpen((v) => !v);
              }}
              aria-label={`More actions for ${post.title}`}
              aria-expanded={menuOpen}
              className="min-h-[28px] min-w-[28px] md:min-h-[32px] md:min-w-[32px] flex items-center justify-center rounded-lg hover:bg-[var(--bg-hover)]"
              style={{ color: 'var(--text-muted)' }}
            >
              <MoreHorizontal className="w-4 h-4" />
            </button>

            {menuOpen && (
              <FloatingMenu
                anchor={menuRef}
                width={224}
                onClose={() => setMenuOpen(false)}
                label={`Actions for ${post.title}`}
                origin={post.origin}
              >
                {settings.enableMoreLikeThis !== false && (
                  <button
                    type="button"
                    onClick={() => {
                      setMenuOpen(false);
                      openSuggestions(post);
                    }}
                    data-testid="more-like-this"
                    className="w-full px-3.5 py-2 flex items-center gap-2.5 hover:bg-[var(--bg-hover)] text-left"
                  >
                    <Sparkles className="w-3.5 h-3.5" />
                    <span>More like this</span>
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => {
                    markPostRead(post.id, !isRead);
                    setMenuOpen(false);
                  }}
                  className="w-full px-3.5 py-2 flex items-center gap-2.5 hover:bg-[var(--bg-hover)] text-left"
                >
                  <Eye className="w-3.5 h-3.5" />
                  <span>{isRead ? 'Mark as unread' : 'Mark as read'}</span>
                </button>
                {settings.enableMultiSelect && (
                  <button
                    type="button"
                    onClick={() => {
                      setMenuOpen(false);
                      setSelecting(true, post);
                    }}
                    data-testid="select-posts"
                    className="w-full px-3.5 py-2 flex items-center gap-2.5 hover:bg-[var(--bg-hover)] text-left"
                  >
                    <CheckSquare className="w-3.5 h-3.5" />
                    <span>Select posts</span>
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => {
                    toggleHidePost(post, true);
                    setMenuOpen(false);
                  }}
                  className="w-full px-3.5 py-2 flex items-center gap-2.5 hover:bg-[var(--bg-hover)] text-left"
                >
                  <EyeOff className="w-3.5 h-3.5" />
                  <span>Hide post on Reddit</span>
                </button>
                <button
                  type="button"
                  onClick={handleCopyMedia}
                  className="w-full px-3.5 py-2 flex items-center gap-2.5 hover:bg-[var(--bg-hover)] text-left"
                >
                  <ImageIcon className="w-3.5 h-3.5" />
                  <span>Copy direct URL</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    openAddToFeedPicker(post.subreddit);
                    setMenuOpen(false);
                  }}
                  className="w-full px-3.5 py-2 flex items-center gap-2.5 hover:bg-[var(--bg-hover)] text-left"
                >
                  <FolderPlus className="w-3.5 h-3.5" />
                  <span className="truncate">Add r/{post.subreddit} to a feed…</span>
                </button>
                {!post.origin && settings.enableSavedFolders && savedFolders.some((f) => !f.rule) && (
                  <div className="border-y my-1 py-1" style={{ borderColor: 'var(--border-subtle)' }}>
                    <div
                      className="px-3.5 py-1 text-[10px] font-semibold uppercase tracking-wider"
                      style={{ color: 'var(--text-muted)' }}
                    >
                      Save to Folder
                    </div>
                    {savedFolders.filter((f) => !f.rule).slice(0, 12).map((folder) => {
                      const inFolder = folder.postIds.includes(post.fullName);
                      return (
                        <button
                          key={folder.id}
                          type="button"
                          onClick={() => {
                            togglePostInFolder(folder.id, post.fullName);
                            setMenuOpen(false);
                          }}
                          className="w-full px-3.5 py-1.5 flex items-center justify-between gap-2 hover:bg-[var(--bg-hover)] text-left"
                        >
                          <span className="truncate">{folder.name}</span>
                          {inFolder && (
                            <span className="font-mono-tabular text-[10px]" style={{ color: 'var(--accent)' }}>
                              Saved
                            </span>
                          )}
                        </button>
                      );
                    })}
                  </div>
                )}
                {post.author && post.author !== '[deleted]' && (
                  <>
                    {settings.enableFollowedCreators && (
                      <button
                        type="button"
                        onClick={() => {
                          toggleFollowUser(post.author);
                          setMenuOpen(false);
                        }}
                        className="w-full px-3.5 py-2 flex items-center gap-2.5 hover:bg-[var(--bg-hover)] text-left"
                      >
                        {isFollowingAuthor ? (
                          <UserCheck className="w-3.5 h-3.5" style={{ color: 'var(--accent)' }} />
                        ) : (
                          <UserPlus className="w-3.5 h-3.5" />
                        )}
                        <span className="truncate">
                          {isFollowingAuthor ? `Unfollow u/${post.author}` : `Follow u/${post.author}`}
                        </span>
                      </button>
                    )}
                    {settings.enableUserTags && (
                      <button
                        type="button"
                        onClick={() => {
                          setTagDraft(authorTag?.label || '');
                          setTagEditorOpen(true);
                          setMenuOpen(false);
                        }}
                        className="w-full px-3.5 py-2 flex items-center gap-2.5 hover:bg-[var(--bg-hover)] text-left"
                      >
                        <Tag className="w-3.5 h-3.5" />
                        <span className="truncate">
                          {authorTag ? `Edit tag (${authorTag.label})` : `Tag u/${post.author}`}
                        </span>
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => {
                        toggleMuteUser(post.author);
                        setMenuOpen(false);
                      }}
                      className="w-full px-3.5 py-2 flex items-center gap-2.5 hover:bg-[var(--bg-hover)] text-left"
                    >
                      <UserX className="w-3.5 h-3.5" />
                      <span className="truncate">Mute u/{post.author}</span>
                    </button>
                  </>
                )}
                <button
                  type="button"
                  onClick={() => {
                    muteSubreddit(post.subreddit);
                    setMenuOpen(false);
                  }}
                  className="w-full px-3.5 py-2 flex items-center gap-2.5 hover:bg-[var(--bg-hover)] text-left"
                >
                  <VolumeX className="w-3.5 h-3.5" />
                  <span>Mute r/{post.subreddit}</span>
                </button>
                <a
                  href={redditUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  onClick={() => setMenuOpen(false)}
                  className="w-full px-3.5 py-2 flex items-center gap-2.5 hover:bg-[var(--bg-hover)] text-left"
                >
                  <ExternalLink className="w-3.5 h-3.5" />
                  <span>Open on Reddit</span>
                </a>
              </FloatingMenu>
            )}
          </div>
        </div>
      </div>
    </article>
  );
}

export const PostCard = React.memo(function PostCard(props: PostCardProps) {
  const { post, gone } = useKept(props.post);
  const selecting = useViewerStore((st) => st.selection !== null);
  const picked = useViewerStore((st) => Boolean(st.selection?.[props.post.fullName]));
  const toggleSelected = useViewerStore((st) => st.toggleSelected);
  const card = (
    <PostLinkContext.Provider value={postPath(props.post)}>
      <PostCardInner {...props} post={post} />
    </PostLinkContext.Provider>
  );
  return (
    <div className="relative" data-kept-copy={post !== props.post ? '' : undefined}>
      {gone && (
        <p className="px-1 pb-1 text-[11px] font-medium" style={{ color: 'var(--accent)' }} data-testid="kept-note">
          Deleted on Reddit. This is your copy.
        </p>
      )}
      {card}
      {selecting && (
        // Covers the card, so a tap anywhere on it picks the post instead of opening something
        <button
          type="button"
          role="checkbox"
          aria-checked={picked}
          aria-label={`Select ${post.title}`}
          data-testid="select-cover"
          onClick={(e) => toggleSelected(props.post, e.shiftKey)}
          className="absolute inset-0 z-[5] select-none"
          style={{
            borderRadius: 'var(--radius-card)',
            boxShadow: picked ? 'inset 0 0 0 2px var(--accent)' : undefined,
            backgroundColor: picked ? 'color-mix(in srgb, var(--accent) 16%, transparent)' : 'transparent',
          }}
        >
          <span
            className="absolute top-2.5 left-2.5 w-7 h-7 rounded-lg border-2 flex items-center justify-center shadow-md"
            style={{
              borderColor: picked ? 'var(--accent)' : 'var(--text-secondary)',
              backgroundColor: picked ? 'var(--accent)' : 'var(--bg-elevated)',
              color: 'var(--accent-fg)',
            }}
          >
            {picked && <Check className="w-4 h-4" strokeWidth={3} />}
          </span>
        </button>
      )}
    </div>
  );
});
