import type { SearchDifference } from './searchOptions';

export type ThemeId = 'carbon' | 'amoled' | 'graphite' | 'midnight' | 'paper' | 'sepia';
export type AccentId = 'ember' | 'cobalt' | 'sage' | 'amber';
export type LayoutMode =
  | 'card'
  | 'autofit'
  | 'gallery'
  | 'broadsheet'
  | 'compact'
  | 'showcase'
  | 'split';
export type AutoFitDirection = 'auto' | 'width' | 'height' | 'stretch';
export type FeedDensity = 'seamless' | 'compact' | 'comfortable';
export type CardRadius = 'sharp' | 'crisp' | 'soft';
export type NsfwMode = 'blur' | 'show' | 'hide';
export type MediaQuality = 'max' | 'high' | 'data-saver';
export type StatsNsfwDisplay = 'show' | 'blur' | 'hide';

export type SortMode = 'best' | 'top' | 'hot' | 'new' | 'rising' | 'controversial';
export type TimeWindow = 'hour' | 'day' | 'week' | 'month' | 'year' | 'all';
export type RankingAlgorithm =
  | 'median'
  | 'round-robin'
  | 'random'
  | 'zscore'
  | 'velocity'
  | 'comments'
  | 'raw';
export type MediaFilter = 'all' | 'media' | 'images' | 'video' | 'galleries' | 'comics' | 'text';
export type MediaTypeToken = 'photos' | 'gifs' | 'videos' | 'galleries' | 'comics' | 'text';
export type CommentSort = 'top' | 'confidence' | 'new' | 'controversial' | 'old' | 'qa';
export type InboxBox = 'inbox' | 'unread' | 'comments' | 'messages' | 'mentions' | 'sent';
export type LibraryTab = 'saved' | 'upvoted' | 'downvoted' | 'hidden' | 'read';
export type AppSection =
  | 'feed'
  | 'search'
  | 'user'
  | 'creators'
  | 'foryou'
  | 'library'
  | 'history'
  | 'stats'
  | 'inbox'
  | 'account'
  | 'settings';

export type VideoDurationFilter = 'all' | 'short' | 'medium' | 'long';
export type PostSwipeAction = 'none' | 'save' | 'upvote' | 'hide' | 'mark-read';
export type PanicCoverStyle = 'obsidian' | 'notes' | 'timer';
export type WorkspaceId = 'main' | 'after-hours';
export type RandomSubMode = 'subscribed' | 'sfw' | 'nsfw' | 'multireddit';

export interface UserSearchResult {
  name: string;
  iconUrl?: string;
  totalKarma: number;
  createdUtc: number;
  over18: boolean;
  description?: string;
}
/** How a mouse reveals the controls in Reels: by moving, or by clicking (the original way). */
export type ReelMouseReveal = 'move' | 'click';
export type ReelBarMode = 'frame' | 'top-free' | 'overlay';
export type ReelSideButtons = 'forward-next' | 'back-next' | 'off';
export type Handedness = 'right' | 'left';

/** What a folder that fills itself contains. Flat, so it can be synced as it is. */
export interface SmartFolderRule {
  from: 'saved' | 'upvoted' | 'either';
  words?: string;
  exclude?: string;
  type?: MediaFilter;
  types?: MediaTypeToken[];
  minSec?: number;
  maxSec?: number;
  sound?: boolean;
  nsfw?: NsfwFilter;
  subs?: string[];
  authors?: string[];
  flairs?: string[];
  excludedFlairs?: string[];
  minScore?: number;
}

export interface SavedFolder {
  id: string;
  name: string;
  postIds: string[];
  savedAtByPost: Record<string, number>;
  createdAt: number;
  updatedAt?: number;
  /** Present when the folder fills itself. */
  rule?: SmartFolderRule;
}

export interface UserTagEntry {
  label: string;
  color: 'ember' | 'cobalt' | 'sage' | 'amber' | 'rose' | 'neutral';
  note?: string;
  updatedAt: number;
}

/** Which posts to show by rating: every post, only NSFW ones, or none of them. */
export type NsfwFilter = 'all' | 'only' | 'sfw';

export interface FilterPreset {
  id: string;
  name: string;
  includeWords: string;
  excludeWords: string;
  mediaFilter: MediaFilter;
  mediaTypes?: MediaTypeToken[];
  minScore: number;
  hasSoundOnly?: boolean;
  durationFilter?: VideoDurationFilter;
  nsfwFilter?: NsfwFilter;
  flairs?: string[];
  excludedFlairs?: string[];
}

export interface SubredditSortPref {
  sort: SortMode;
  timeWindow: TimeWindow;
}

export interface WeightSet {
  id: string;
  name: string;
  weights: Record<string, number>;
  updatedAt?: number;
}

export type MediaKind =
  | 'image'
  | 'gallery'
  | 'video'
  | 'gif'
  | 'embed'
  | 'link'
  | 'self';

export interface GalleryItem {
  id: string;
  url: string;
  originalUrl: string;
  lowUrl?: string;
  mp4Url?: string;
  gifUrl?: string;
  isAnimated: boolean;
  width: number;
  height: number;
  caption?: string;
}

export interface VideoMedia {
  mp4Url?: string;
  sdMp4Url?: string;
  hlsUrl?: string;
  dashUrl?: string;
  audioUrl?: string;
  audioCandidates?: string[];
  redgifsId?: string;
  embedFallbackUrl?: string;
  gifFallbackUrl?: string;
  posterUrl?: string;
  sourceUrl?: string;
  hasAudio: boolean;
  isGif: boolean;
  width?: number;
  height?: number;
  duration?: number;
}

export type EmbedProvider =
  | 'youtube'
  | 'streamable'
  | 'vimeo'
  | 'twitch'
  | 'tiktok'
  | 'dailymotion'
  | 'coub'
  | 'rumble'
  | 'kick'
  | 'oembed'
  | 'generic';

export interface EmbedMedia {
  provider: EmbedProvider;
  embedUrl: string;
  sourceUrl?: string;
  videoId?: string;
  posterUrl?: string;
  aspectRatio?: number;
  isPortrait?: boolean;
  startSeconds?: number;
}

export type PostOrigin = 'redgifs' | 'rule34';

export type TagCategory = 'artist' | 'character' | 'series' | 'general' | 'meta';

export interface TypedTag {
  name: string;
  category: TagCategory;
  count?: number;
}

export function postOriginLabel(post: Pick<RedditPost, 'origin' | 'subreddit'>): string {
  if (post.origin === 'rule34') return 'Rule34';
  if (post.origin === 'redgifs') return 'RedGIFs';
  return `r/${post.subreddit}`;
}

export interface RedditPost {
  id: string;
  fullName: string; // Always t3_<id>
  subreddit: string; // Normalized lowercase or display case (display preserved, lowercase used in keys)
  subredditPrefixed: string;
  author: string;
  title: string;
  selftext: string;
  url: string;
  permalink: string;
  domain: string;
  createdUtc: number;
  score: number;
  upvoteRatio: number;
  numComments: number;
  likes: 1 | 0 | -1; // Authoritative normalized vote state
  saved: boolean;
  hidden: boolean;
  over18: boolean;
  spoiler: boolean;
  stickied: boolean;
  flairText?: string;
  mediaKind: MediaKind;
  thumbnailUrl?: string;
  imageUrl?: string;
  originalImageUrl?: string;
  imageVariants?: Array<{ url: string; width: number; height: number }>;
  imageWidth?: number;
  imageHeight?: number;
  gallery?: GalleryItem[];
  video?: VideoMedia;
  embed?: EmbedMedia;
  isComic: boolean;
  /** Set when it does not come from Reddit, so it has no votes, comments or subreddit. */
  origin?: PostOrigin;
  redgifsTags?: string[];
  redgifsNiches?: string[];
  redgifsViews?: number;
  /** Categorised tags from booru-style tagged sources (artist, character, series, general). */
  typedTags?: TypedTag[];
  /** Original raw tags before cleanup, used for safety checks and exact matching. */
  rawSourceTags?: string[];
  /** Parent post ID on sources that link variations/edits to a parent post. */
  sourceParentId?: string;
  /** What a model on this computer saw in the picture, see pictureTagger.ts. Only on the post that More like this starts from. */
  pictureTags?: string[];
  crosspostParent?: string;
  crosspostParentSub?: string;
  crosspostParentTitle?: string;
  crosspostParentPermalink?: string;
  intraSubIndex?: number;
}

export interface RankedPost extends RedditPost {
  rankPosition: number;
  subMedian: number;
  relativeScore: number;
  zScore: number;
  velocityScore: number;
  weight: number;
  finalScore: number;
  badgeText: string;
  intraSubRank: number;
}

export interface SubredditBalance {
  subreddit: string;
  weight: number;
  median: number;
  loadedCount: number;
  unseenCount: number;
  exhausted: boolean;
  cursor: string | null;
  lastError?: string;
}

export interface FeedConfig {
  id: string;
  name: string;
  subreddits: string[];
  kind: 'home' | 'global' | 'multi' | 'custom';
  sourcePath?: string; // e.g., user/me/m/slug for 2-way synced Reddit multireddits
  visibility?: 'private' | 'public' | 'hidden';
  description?: string;
}

export interface FeedGroup {
  id: string;
  name: string;
  /** Feed IDs (both Reddit multireddits and custom feeds). Stored separately so account re-syncs never drop grouping. */
  feedIds: string[];
  updatedAt?: number;
}

export interface Multireddit {
  name: string;
  displayName: string;
  path: string; // /user/<u>/m/<slug>
  subreddits: string[];
  visibility: 'private' | 'public' | 'hidden';
  description?: string;
  iconUrl?: string;
}

export interface CommentInlineMedia {
  type: 'image' | 'gif' | 'video';
  url: string;
}

export interface CommentNode {
  id: string;
  fullName: string; // t1_<id>
  author: string;
  body: string;
  score: number;
  likes: 1 | 0 | -1;
  createdUtc: number;
  depth: number;
  isSubmitter: boolean;
  distinguished?: string | null;
  flairText?: string;
  inlineMedia: CommentInlineMedia[];
  replies: CommentNode[];
  moreChildrenIds?: string[];
  moreCount?: number;
}

/** A comment on its own, with what is needed to open its discussion. */
export interface FoundComment {
  id: string;
  fullName: string;
  author: string;
  body: string;
  score: number;
  createdUtc: number;
  replies: number;
  subreddit: string;
  over18: boolean;
  postFullName: string;
  postTitle: string;
  postPermalink: string;
}

export interface InboxMessage {
  id: string;
  fullName: string; // t1_ or t4_
  author: string;
  subject: string;
  body: string;
  subreddit?: string;
  context?: string;
  createdUtc: number;
  isNew: boolean;
  wasComment: boolean;
  linkTitle?: string;
}

export interface SubredditAbout {
  name: string;
  displayNamePrefixed: string;
  title: string;
  publicDescription: string;
  subscribers: number;
  activeUsers: number;
  iconUrl?: string;
  bannerUrl?: string;
  over18: boolean;
  userIsSubscriber: boolean;
  primaryColor?: string;
}

export interface UserProfile {
  name: string;
  iconUrl?: string;
  totalKarma: number;
  linkKarma: number;
  commentKarma: number;
  createdUtc: number;
}

export interface ViewerSettings {
  theme: ThemeId;
  accent: AccentId;
  layoutMode: LayoutMode;
  desktopCols: 1 | 2 | 3 | 4;
  feedDensity: FeedDensity;
  cardRadius: CardRadius;
  uiScale: number;
  hapticFeedback: boolean;
  nsfwMode: NsfwMode;
  hideTextOnlyPosts: boolean;
  showEqualizerMath: boolean;
  showPostFlairs: boolean;
  showUpvoteRatio: boolean;
  autoMarkReadOnScroll: boolean;
  hideRead: boolean;
  preferOriginalImages: boolean;
  mediaQuality: MediaQuality;
  autoDetectComics: boolean;
  defaultGalleryMode: 'carousel' | 'grid' | 'comic';
  defaultGifGalleryMode: 'carousel' | 'grid' | 'comic';
  comicReadingDirection: 'ltr' | 'rtl';
  doubleClickZoomScale: 2 | 2.5 | 4;
  enableHoverLoupe: boolean;
  autoplayVideos: boolean;
  alwaysPlayWithSound: boolean;
  defaultMuted: boolean;
  defaultVolume: number;
  loopVideos: boolean;
  defaultPlaybackRate: 0.25 | 0.5 | 0.75 | 1 | 1.25 | 1.5 | 2;
  slideshowIntervalSec: 2.5 | 4 | 6 | 10;
  lazyModeIntervalSec: 4 | 6 | 10 | 15;
  lazyModeWaitForMedia: boolean;
  defaultSort: SortMode;
  defaultTimeWindow: TimeWindow;
  defaultSorts?: Partial<Record<'subreddit' | 'user' | 'home' | 'multi' | 'global', { sort: SortMode; timeWindow: TimeWindow }>>;
  defaultAlgorithm: RankingAlgorithm;
  mutedSubreddits: string[];
  mutedKeywords: string[];
  mutedDomains: string[];

  // Toggleable Privacy & Discreet Controls
  enablePanicButton: boolean;
  panicCoverStyle: PanicCoverStyle;
  enableQuickNsfwToggle: boolean;
  enableIncognitoButton: boolean;
  autoBlurOnTabSwitch: boolean;
  enablePinLock: boolean;
  pinHash: string;
  autoLockOnReturn: boolean;
  blurNsfwInWrapped: boolean;
  statsNsfwDisplay: StatsNsfwDisplay;

  // Toggleable Discovery & Navigation
  enableRandomNsfwSub: boolean;
  enableMoreLikeThis: boolean;
  enableRelatedSubs: boolean;
  enableReverseScroll: boolean;
  enableQuickScroll: boolean;
  rememberSortPerSub: boolean;

  // Toggleable Playback, Hands-Free & Mobile Ergonomics
  enableVerticalReelMode: boolean;
  enableVideoAbLoop: boolean;
  enableDoubleTapSeek: boolean;
  stickyAudioPreference: boolean;
  /** Turns loud clips down and quiet ones up. */
  evenVolume: boolean;
  enableVideoZoom: boolean;
  enableWakeLock: boolean;
  reelAutoAdvanceLoops: 0 | 1 | 2 | 3;
  autoFitDirection: AutoFitDirection;
  /** Outer buffer in px from viewport borders in Auto-fit mode (0 = exact edge-to-edge, up to 96px). */
  autoFitMarginPx: number;
  reelBarMode: ReelBarMode;
  reelMouseReveal: ReelMouseReveal;
  reelSideButtons: ReelSideButtons;
  /** Cross-axis scroll wheel zoom in fullscreen (side wheel zooms in Fit Width, main wheel zooms in Fit Height). */
  reelWheelZoom: boolean;
  enableSwipePostActions: boolean;
  swipeRightAction: PostSwipeAction;
  swipeLeftAction: PostSwipeAction;
  enableHideAllReadFab: boolean;
  enableCommentJumpFab: boolean;
  enableSourceFinder: boolean;
  handedness: Handedness;

  // Toggleable Visual Hygiene, Organization & Stats
  suppressCrossSessionDupes: boolean;
  reduceSpamFloods: boolean;
  defaultCreatorMediaGrid: boolean;
  enableSavedFolders: boolean;
  enableFollowedCreators: boolean;
  enableUserTags: boolean;
  enableFilterPresets: boolean;
  /** Keep the last posts of each feed on this device so feeds open at once. */
  enableSavedFeeds: boolean;
  /** Search for the words as typed instead of similar ones too. */
  searchExact: boolean;
  /** Differences that count in a fuzzy search. */
  searchStrict: SearchDifference[];
  enableWorkspaces: boolean;
  /** Which saved posts get their own copy of the media on this device. */
  keepSaved: KeepSavedMode;
  keepLimitGb: number;
  enableLibrarySearch: boolean;
  enableMultiSelect: boolean;
  enableCreatorCounts: boolean;
  enableVideoWall: boolean;
  /** Keep a list of errors on this device, and explain it when the app cannot start. */
  enableErrorLog: boolean;
  enableStatsTracking: boolean;
  savedSearches?: import('./savedSearches').SavedSearchEntry[];
  savedMixes?: import('./similarityEngine').SavedSuggestMix[];
}

export type KeepSavedMode = 'off' | 'new' | 'all';

export interface OutboxMutation {
  id: string;
  type: 'vote' | 'save' | 'hide' | 'subscribe' | 'markRead';
  targetFullName: string;
  payload: Record<string, unknown>;
  createdAt: number;
  attempts: number;
}

export interface AccountInfo {
  connected: boolean;
  username: string | null;
  scope: string[];
  inboxCount: number;
  subscribedSubs: string[];
  followedUsers?: string[];
  multireddits: Multireddit[];
  lastSyncedAt: number | null;
  authMode: 'oauth' | 'anonymous';
  clientId?: string;
  callbackUrl?: string;
}

export const DEFAULT_SETTINGS: ViewerSettings = {
  theme: 'amoled',
  accent: 'ember',
  layoutMode: 'card',
  desktopCols: 1,
  feedDensity: 'comfortable',
  cardRadius: 'crisp',
  uiScale: 1,
  hapticFeedback: true,
  nsfwMode: 'blur',
  hideTextOnlyPosts: false,
  showEqualizerMath: true,
  showPostFlairs: true,
  showUpvoteRatio: true,
  autoMarkReadOnScroll: false,
  hideRead: false,
  preferOriginalImages: true,
  mediaQuality: 'max',
  autoDetectComics: true,
  defaultGalleryMode: 'carousel',
  defaultGifGalleryMode: 'carousel',
  comicReadingDirection: 'ltr',
  doubleClickZoomScale: 2.5,
  enableHoverLoupe: true,
  autoplayVideos: true,
  alwaysPlayWithSound: true,
  defaultMuted: false,
  defaultVolume: 0.8,
  loopVideos: true,
  defaultPlaybackRate: 1,
  slideshowIntervalSec: 4,
  lazyModeIntervalSec: 6,
  lazyModeWaitForMedia: true,
  defaultSort: 'top',
  defaultTimeWindow: 'week',
  defaultSorts: {},
  defaultAlgorithm: 'median',
  mutedSubreddits: [],
  mutedKeywords: [],
  mutedDomains: [],

  // Privacy & Discreet Controls
  enablePanicButton: true,
  panicCoverStyle: 'obsidian',
  enableQuickNsfwToggle: true,
  enableIncognitoButton: true,
  autoBlurOnTabSwitch: false,
  enablePinLock: false,
  pinHash: '',
  autoLockOnReturn: false,
  blurNsfwInWrapped: false,
  statsNsfwDisplay: 'show',

  // Discovery & Navigation
  enableRandomNsfwSub: true,
  enableMoreLikeThis: true,
  enableRelatedSubs: true,
  enableReverseScroll: true,
  enableQuickScroll: true,
  rememberSortPerSub: true,

  // Playback, Hands-Free & Mobile Ergonomics
  enableVerticalReelMode: true,
  enableVideoAbLoop: true,
  enableDoubleTapSeek: true,
  stickyAudioPreference: true,
  evenVolume: true,
  enableVideoZoom: true,
  enableWakeLock: true,
  reelAutoAdvanceLoops: 0,
  autoFitDirection: 'auto',
  autoFitMarginPx: 16,
  reelBarMode: 'frame',
  reelMouseReveal: 'move',
  reelSideButtons: 'forward-next',
  reelWheelZoom: false,
  enableSwipePostActions: true,
  swipeRightAction: 'upvote',
  swipeLeftAction: 'save',
  enableHideAllReadFab: true,
  enableCommentJumpFab: true,
  enableSourceFinder: true,
  handedness: 'right',

  // Visual Hygiene, Organization & Stats
  suppressCrossSessionDupes: false,
  reduceSpamFloods: true,
  defaultCreatorMediaGrid: true,
  enableSavedFolders: true,
  enableFollowedCreators: true,
  enableUserTags: true,
  enableFilterPresets: true,
  enableSavedFeeds: true,
  searchExact: false,
  searchStrict: [],
  enableWorkspaces: true,
  keepSaved: 'new',
  keepLimitGb: 5,
  enableLibrarySearch: true,
  enableMultiSelect: true,
  enableCreatorCounts: true,
  enableVideoWall: true,
  enableErrorLog: true,
  enableStatsTracking: true,
  savedSearches: [],
  savedMixes: [],
};

export const STARTER_FEEDS: FeedConfig[] = [
  {
    id: 'feed-visual-discovery',
    name: 'Visual Discovery',
    kind: 'custom',
    subreddits: ['architecture', 'earthporn', 'analog', 'space', 'mechanicalkeyboards', 'comics'],
    description: 'Balanced mix of large and niche visual communities.',
  },
  {
    id: 'feed-design-craft',
    name: 'Design & Craft',
    kind: 'custom',
    subreddits: ['designporn', 'industrialdesign', 'typography', 'woodworking', 'minimalism'],
    description: 'Product design, craft, and visual systems.',
  },
  {
    id: 'feed-tech-builds',
    name: 'Tech & Systems',
    kind: 'custom',
    subreddits: ['programming', 'homelab', 'battlestations', 'unixporn', 'dataisbeautiful'],
    description: 'Software engineering, hardware setups, and visualizations.',
  },
];

export const SORT_META: Record<
  SortMode,
  { label: string; shortDesc: string; needsTimeWindow: boolean }
> = {
  best: {
    label: 'Best',
    shortDesc: 'Smartest all-around mix of fresh, high-ratio posts',
    needsTimeWindow: false,
  },
  top: {
    label: 'Top',
    shortDesc: 'Highest-scoring posts in your chosen time window',
    needsTimeWindow: true,
  },
  hot: {
    label: 'Hot',
    shortDesc: 'What communities are actively buzzing about right now',
    needsTimeWindow: false,
  },
  new: {
    label: 'New',
    shortDesc: 'Most recently submitted posts, newest first',
    needsTimeWindow: false,
  },
  rising: {
    label: 'Rising',
    shortDesc: 'Fresh posts climbing fast before they hit the front page',
    needsTimeWindow: false,
  },
  controversial: {
    label: 'Controversial',
    shortDesc: 'Most heavily debated posts with split upvotes and downvotes',
    needsTimeWindow: true,
  },
};

export const ALGORITHM_META: Record<
  RankingAlgorithm,
  { label: string; tagline: string; explanation: string }
> = {
  median: {
    label: 'Fair Balance',
    tagline: 'Levels small & huge subreddits',
    explanation:
      'Compares each post against its community’s true median score on a log scale with gentle community spacing, so small and mega subreddits share the feed fairly.',
  },
  'round-robin': {
    label: 'Take Turns',
    tagline: 'Cycles evenly through every community',
    explanation:
      'Steps through your saved shuffled deck of every community and creator one turn at a time, remembering your deck position across visits until you hit Reset.',
  },
  random: {
    label: 'Random Pick',
    tagline: 'True locked random across all communities',
    explanation:
      'Picks random communities and random posts from their full listing using a locked seed — completely independent of load order — and stays fixed until you hit Reset.',
  },
  zscore: {
    label: 'Hidden Gems',
    tagline: 'Standout hits from smaller communities',
    explanation:
      'Finds high-approval breakout posts well above their community’s norm, boosting smaller and mid-sized communities and unseen posts.',
  },
  velocity: {
    label: 'Fast Climbers',
    tagline: 'Recent record-breakers & fast risers',
    explanation:
      'On Top All Time / Year, surfaces recent record-breakers with a 1-year half-life; on shorter windows, highlights fresh posts gaining upvotes fastest.',
  },
  comments: {
    label: 'Discussion First',
    tagline: 'More conversation than score predicts',
    explanation:
      'Ranks posts with unusually high comment activity relative to what their upvote score predicts, surfacing genuine discussions instead of passive upvotes.',
  },
  raw: {
    label: 'No Balancing',
    tagline: 'Standard Reddit order — raw score',
    explanation:
      'Turns off balancing and subreddit weights completely, sorting strictly by raw Reddit upvotes (or native Reddit order for Best and Hot).',
  },
};

export interface ExperiencePreset {
  id: string;
  name: string;
  tagline: string;
  description: string;
  previewKind: 'stream' | 'wall' | 'editorial' | 'classic' | 'cinema' | 'split';
  swatchBg: string;
  swatchSurface: string;
  swatchAccent: string;
  settings: Pick<ViewerSettings, 'theme' | 'accent' | 'layoutMode' | 'feedDensity' | 'cardRadius'>;
}

export const EXPERIENCE_PRESETS: ExperiencePreset[] = [
  {
    id: 'continuum',
    name: 'Continuum',
    tagline: 'Darkroom Media Stream',
    description: 'Clean floating cards on deep obsidian with full-width media stages.',
    previewKind: 'stream',
    swatchBg: '#0F1115',
    swatchSurface: '#161920',
    swatchAccent: '#E85D3F',
    settings: {
      theme: 'carbon',
      accent: 'ember',
      layoutMode: 'card',
      feedDensity: 'comfortable',
      cardRadius: 'crisp',
    },
  },
  {
    id: 'infinite-wall',
    name: 'Infinite Wall',
    tagline: 'AMOLED Masonry Grid',
    description: 'True-black multi-column visual wall built for rapid browsing of photos and videos.',
    previewKind: 'wall',
    swatchBg: '#000000',
    swatchSurface: '#0B0C0F',
    swatchAccent: '#3B82F6',
    settings: {
      theme: 'amoled',
      accent: 'cobalt',
      layoutMode: 'gallery',
      feedDensity: 'seamless',
      cardRadius: 'sharp',
    },
  },
  {
    id: 'broadsheet',
    name: 'Broadsheet',
    tagline: 'Editorial Magazine',
    description: 'Daylight paper canvas, serif headlines, two-column lead stories, and hairline rules.',
    previewKind: 'editorial',
    swatchBg: '#F6F3EC',
    swatchSurface: '#FCFBF8',
    swatchAccent: '#D97706',
    settings: {
      theme: 'sepia',
      accent: 'amber',
      layoutMode: 'broadsheet',
      feedDensity: 'comfortable',
      cardRadius: 'sharp',
    },
  },
  {
    id: 'showcase',
    name: 'Showcase',
    tagline: 'Cinematic Full-Bleed',
    description: 'Immersive edge-to-edge media cards with floating side actions and title scrims.',
    previewKind: 'cinema',
    swatchBg: '#070910',
    swatchSurface: '#101420',
    swatchAccent: '#E85D3F',
    settings: {
      theme: 'midnight',
      accent: 'ember',
      layoutMode: 'showcase',
      feedDensity: 'seamless',
      cardRadius: 'soft',
    },
  },
  {
    id: 'classic-old',
    name: 'Classic Compact',
    tagline: 'Old Reddit / Apollo Rows',
    description: 'High-density scannable rows with left-column votes and crisp square thumbnails.',
    previewKind: 'classic',
    swatchBg: '#F7F7F5',
    swatchSurface: '#FFFFFF',
    swatchAccent: '#22A06B',
    settings: {
      theme: 'paper',
      accent: 'sage',
      layoutMode: 'compact',
      feedDensity: 'compact',
      cardRadius: 'sharp',
    },
  },
  {
    id: 'studio-split',
    name: 'Studio Split',
    tagline: 'Dual-Pane Reader',
    description: 'Side-by-side feed list on the left and live comments thread on the right.',
    previewKind: 'split',
    swatchBg: '#181B22',
    swatchSurface: '#20242E',
    swatchAccent: '#3B82F6',
    settings: {
      theme: 'graphite',
      accent: 'cobalt',
      layoutMode: 'split',
      feedDensity: 'compact',
      cardRadius: 'crisp',
    },
  },
];

export const RANDOM_DISCOVERY_SUBS = [
  'architecture',
  'earthporn',
  'analog',
  'space',
  'interestingasfuck',
  'damnthatsinteresting',
  'oddlysatisfying',
  'natureisfuckinglit',
  'cozyplaces',
  'cyberpunk',
  'designporn',
  'industrialdesign',
  'dataisbeautiful',
  'beamazed',
  'nextfuckinglevel',
  'mechanicalkeyboards',
  'battlestations',
  'woodworking',
  'cooking',
  'foodporn',
  'cityporn',
  'streetphotography',
  'minimalism',
  'art',
  'pixelart',
  'cinematography',
  'mildlyinteresting',
  'explainlikeimfive',
  'todayilearned',
  'aww',
];
