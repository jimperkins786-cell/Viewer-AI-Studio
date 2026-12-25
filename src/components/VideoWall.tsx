import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Bookmark, Clapperboard, FastForward, Repeat, SkipForward, Volume2, VolumeX, X } from 'lucide-react';
import { isNativeCapacitor, resolveDirectMediaUrl } from '../core/apiClient';
import { postMediaAspect } from '../core/autoFit';
import { canLevel, evenedVolume, firstGain, levelVolume, listenable } from '../core/evenVolume';
import { resolveVideoMp4ForQuality } from '../core/mediaQuality';
import { extractRedditVideoId } from '../core/mediaResolver';
import type { RedditPost } from '../core/types';
import { videoCoordinator } from '../core/videoCoordinator';
import { nextOnWall, wallColumns } from '../core/wallLayout';
import { useKept } from '../store/kept';
import { useViewerStore } from '../store/viewerStore';

const COUNT_KEY = 'viewer_wall_count';
const COUNTS = [2, 3, 4];

function savedCount(): number {
  const n = Number(localStorage.getItem(COUNT_KEY));
  return COUNTS.includes(n) ? n : window.innerWidth < 768 ? 2 : 4;
}

/** Several clips at once. Only the one under the mouse (or tapped last) is heard. */
export function VideoWall() {
  const wall = useViewerStore((s) => s.wall);
  return wall ? <Wall key="wall" posts={wall.posts} start={wall.start} /> : null;
}

function Wall({ posts, start }: { posts: RedditPost[]; start: number }) {
  const { settings, closeWall, openReel, extendWall, globalVideoMuted, setGlobalVideoMuted, panicActive, pinLocked, privacyBlurred } = useViewerStore();
  const [count, setCount] = useState(savedCount);
  const [shown, setShown] = useState<number[]>(() =>
    Array.from({ length: Math.min(savedCount(), posts.length) }, (_, i) => (start + i) % posts.length));
  const [heard, setHeard] = useState(0);
  const [loop, setLoop] = useState(true);
  const [revealed, setRevealed] = useState(settings.nsfwMode === 'show');
  const [box, setBox] = useState({ w: window.innerWidth, h: window.innerHeight });
  const stage = useRef<HTMLDivElement>(null);
  const furthest = useRef(shown[shown.length - 1] ?? 0);
  const covered = panicActive || pinLocked || privacyBlurred;

  useEffect(() => {
    videoCoordinator.setFullscreenActive(true);
    const el = stage.current;
    const observer = new ResizeObserver(() => el && setBox({ w: el.clientWidth, h: el.clientHeight }));
    if (el) observer.observe(el);
    return () => {
      videoCoordinator.setFullscreenActive(false);
      observer.disconnect();
    };
  }, []);

  const replace = useCallback((slots: number[]) => {
    setShown((now) => {
      const next = [...now];
      for (const slot of slots) {
        const at = nextOnWall(next, furthest.current, posts.length);
        furthest.current = at;
        next[slot] = at;
      }
      return next;
    });
  }, [posts.length]);

  // More clips are fetched before the last ones are reached
  const left = posts.length - 1 - Math.max(...shown);
  useEffect(() => {
    if (left < 8) void extendWall();
  }, [left, extendWall]);

  // A page with few videos starts with less than was asked for. The free places fill as more are found
  useEffect(() => {
    setShown((now) => {
      const next = [...now];
      for (let at = 0; at < posts.length && next.length < count; at += 1) {
        if (next.includes(at)) continue;
        next.push(at);
        furthest.current = Math.max(furthest.current, at);
      }
      return next.length > now.length ? next : now;
    });
  }, [posts.length, count]);

  const choose = (n: number) => {
    localStorage.setItem(COUNT_KEY, String(n));
    setCount(n);
    setShown((now) => {
      const next = now.slice(0, n);
      while (next.length < Math.min(n, posts.length)) {
        const at = nextOnWall(next, furthest.current, posts.length);
        furthest.current = at;
        next.push(at);
      }
      return next;
    });
    setHeard((h) => Math.min(h, n - 1));
  };
  const nextAll = useCallback(() => replace(shown.map((_, i) => i)), [replace, shown]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.ctrlKey || e.metaKey || e.altKey) return;
      if (e.key === 'Escape') closeWall();
      else if (e.key === 'm') setGlobalVideoMuted(!globalVideoMuted);
      else if (e.key === 'n' || e.key === 'ArrowDown' || e.key === 'ArrowRight') nextAll();
      else if (COUNTS.includes(Number(e.key))) choose(Number(e.key));
      else return;
      e.preventDefault();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  });

  const cols = useMemo(
    () => wallColumns(box.w, box.h, shown.map((i) => postMediaAspect(posts[i]) || 9 / 16)),
    [box, shown, posts],
  );
  const button = 'min-w-[40px] h-10 px-2.5 rounded-lg flex items-center justify-center gap-1.5 text-xs font-semibold text-white hover:bg-white/15';

  return (
    <div role="dialog" aria-modal="true" aria-label="Video wall" data-testid="video-wall" className="fixed inset-0 z-50 bg-black flex flex-col pt-safe pb-safe">
      <div className="h-12 shrink-0 px-2 flex items-center justify-between gap-2">
        <div className="flex items-center gap-1" role="group" aria-label="Number of videos">
          <span className="sr-only" aria-live="polite">{shown.length} on screen</span>
          {COUNTS.map((n) => (
            <button
              key={n}
              type="button"
              aria-pressed={count === n}
              aria-label={`${n} videos`}
              onClick={() => choose(n)}
              className={button}
              style={count === n ? { backgroundColor: 'var(--accent)', color: 'var(--accent-fg)' } : undefined}
            >
              {n}
            </button>
          ))}
        </div>
        <div className="flex items-center gap-1">
          <button type="button" className={button} onClick={nextAll} title="Next for all (N)" aria-label="Next video everywhere">
            <FastForward className="w-4 h-4" />
            <span className="hidden sm:inline">Next all</span>
          </button>
          <button
            type="button"
            className={button}
            aria-pressed={loop}
            onClick={() => setLoop((v) => !v)}
            title={loop ? 'Clips repeat' : 'Goes on to the next clip at the end'}
            aria-label={loop ? 'Clips repeat' : 'Clips play on'}
          >
            {loop ? <Repeat className="w-4 h-4" /> : <SkipForward className="w-4 h-4" />}
            <span className="hidden sm:inline">{loop ? 'Repeat' : 'Play on'}</span>
          </button>
          <button type="button" className={button} onClick={() => setGlobalVideoMuted(!globalVideoMuted)} title="Sound (M)" aria-label={globalVideoMuted ? 'Sound on' : 'Sound off'}>
            {globalVideoMuted ? <VolumeX className="w-4 h-4" /> : <Volume2 className="w-4 h-4" />}
          </button>
          <button type="button" className={button} onClick={closeWall} aria-label="Close video wall">
            <X className="w-5 h-5" />
          </button>
        </div>
      </div>
      <div
        ref={stage}
        className="flex-1 min-h-0 grid gap-1 p-1"
        style={{ gridTemplateColumns: `repeat(${cols}, minmax(0, 1fr))`, gridAutoRows: 'minmax(0, 1fr)' }}
      >
        {shown.map((at, slot) => (
          <Tile
            key={`${slot}:${posts[at].fullName}`}
            post={posts[at]}
            audible={heard === slot && !globalVideoMuted && !covered}
            chosen={heard === slot}
            paused={covered}
            loop={loop}
            wide={slot === shown.length - 1 ? cols - (slot % cols) : 1}
            blurred={!revealed && posts[at].over18}
            onReveal={() => setRevealed(true)}
            onPoint={() => setHeard(slot)}
            onTap={() => {
              const same = heard === slot;
              setHeard(slot);
              setGlobalVideoMuted(same ? !globalVideoMuted : false);
            }}
            onNext={() => replace([slot])}
            onReel={() => {
              closeWall();
              openReel(posts, at, 'Video wall');
            }}
          />
        ))}
      </div>
    </div>
  );
}

interface TileProps {
  post: RedditPost;
  audible: boolean;
  chosen: boolean;
  paused: boolean;
  loop: boolean;
  /** The last one also takes the places next to it that would stay empty. */
  wide: number;
  blurred: boolean;
  onReveal: () => void;
  onPoint: () => void;
  onTap: () => void;
  onNext: () => void;
  onReel: () => void;
}

/** Clips that could not be played one after the other. Stops the wall from racing through a dead list. */
let failedInARow = 0;

function Tile({ post: rawPost, audible, chosen, paused, loop, wide, blurred, onReveal, onPoint, onTap, onNext, onReel }: TileProps) {
  const { settings, entities, toggleSavePost, markPostRead, recordPostView } = useViewerStore();
  const live = entities[rawPost.fullName] || rawPost;
  const { post } = useKept(live);
  const video = post.video;
  const videoRef = useRef<HTMLVideoElement>(null);
  const audioRef = useRef<HTMLAudioElement>(null);
  // A part of the screen does not show more than 720p, and several clips have to load at once
  const [asIs, setAsIs] = useState(false);
  const quality = asIs || (settings.mediaQuality || 'max') !== 'max' ? settings.mediaQuality || 'max' : 'high';
  const wanted = video && resolveVideoMp4ForQuality(video, quality);
  const [src, setSrc] = useState<string>();
  const [audioSrc, setAudioSrc] = useState<string>();
  const [plain, setPlain] = useState(false);
  const [failed, setFailed] = useState(false);
  const level = settings.evenVolume && canLevel() && !plain;
  const redditId = video?.mp4Url ? extractRedditVideoId(video.mp4Url) : null;
  const separate = video?.isGif ? undefined : video?.audioCandidates?.[0]?.startsWith('/api/kept/') || video?.audioCandidates?.[0]?.startsWith('blob:')
    ? video.audioCandidates[0]
    : redditId ? `/api/reddit-audio/${redditId}` : undefined;
  const separateRef = useRef(separate);
  separateRef.current = separate;

  useEffect(() => {
    let off = false;
    setFailed(false);
    void Promise.resolve(isNativeCapacitor() ? resolveDirectMediaUrl(wanted, quality) : wanted).then((url) => {
      if (off) return;
      if (url) setSrc(url);
      else setFailed(true);
    });
    return () => {
      off = true;
    };
  }, [wanted, quality]);

  // The sound of a Reddit video is a file of its own. It is only fetched for a clip that is listened to
  useEffect(() => {
    if (!audible || !separate || audioSrc) return;
    let off = false;
    void Promise.resolve(isNativeCapacitor() ? resolveDirectMediaUrl(separate) : separate).then((url) => {
      if (!off && url && !(isNativeCapacitor() && url.startsWith('/'))) setAudioSrc(url);
    });
    return () => {
      off = true;
    };
  }, [audible, separate, audioSrc]);

  useEffect(() => {
    const v = videoRef.current;
    const a = audioRef.current;
    const rate = settings.defaultPlaybackRate || 1;
    if (v) v.playbackRate = rate;
    if (a) a.playbackRate = rate;
  }, [settings.defaultPlaybackRate, src, audioSrc]);

  useEffect(() => {
    const v = videoRef.current;
    if (!v || !src) return;
    v.playbackRate = settings.defaultPlaybackRate || 1;
    if (paused) v.pause();
    else void v.play().catch(() => {});
  }, [paused, src, settings.defaultPlaybackRate]);

  const key = redditId || video?.redgifsId || wanted || '';
  const volume = settings.defaultVolume || 1;
  useEffect(() => {
    const v = videoRef.current;
    const a = audioRef.current;
    if (!v) return;
    const el: HTMLMediaElement | null = separate ? a : v;
    v.muted = !(audible && !separate);
    if (a) a.muted = !audible;
    if (!audible || !el || !(separate ? audioSrc : src)) {
      a?.pause();
      return;
    }
    el.volume = level ? evenedVolume(volume, firstGain(key)) : volume;
    if (a && separate) {
      a.currentTime = v.currentTime;
      void a.play().catch(() => {});
    }
    // A browser that does not allow sound yet pauses the video; it goes on without
    void v.play().catch(() => {
      v.muted = true;
      void v.play().catch(() => {});
    });
    return level ? levelVolume(el, key, (gain) => { el.volume = evenedVolume(volume, gain); }) : undefined;
  }, [audible, separate, audioSrc, src, level, key, volume]);

  const keepInStep = () => {
    const v = videoRef.current;
    const a = audioRef.current;
    if (!v || !a || !audioSrc || a.muted) return;
    if (Math.abs(a.currentTime - v.currentTime) > 0.25 && v.currentTime < (a.duration || Infinity)) a.currentTime = v.currentTime;
    if (a.paused && !v.paused) void a.play().catch(() => {});
  };

  useEffect(() => {
    if (blurred) return;
    const timer = window.setTimeout(() => {
      markPostRead(rawPost.id);
      recordPostView(rawPost, { trackRevisit: false });
    }, 3000);
    return () => window.clearTimeout(timer);
  }, [rawPost, blurred, markPostRead, recordPostView]);

  useEffect(() => {
    if (!failed) return;
    failedInARow += 1;
    if (failedInARow > 12) return;
    const timer = window.setTimeout(onNext, 700);
    return () => window.clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [failed]);

  const small = 'w-9 h-9 rounded-lg bg-black/65 text-white flex items-center justify-center hover:bg-black/90';
  return (
    <div
      className="group relative min-w-0 min-h-0 overflow-hidden rounded-md bg-[#0b0c0e]"
      data-testid="wall-tile"
      data-post={rawPost.id}
      data-audible={audible}
      style={{ gridColumn: wide > 1 ? `span ${wide}` : undefined, outline: chosen ? '2px solid var(--accent)' : 'none', outlineOffset: '-2px' }}
      onPointerEnter={(e) => e.pointerType === 'mouse' && onPoint()}
    >
      {src && !failed && (
        <video
          ref={videoRef}
          src={src}
          crossOrigin={level && !separate && listenable(src) ? 'anonymous' : undefined}
          poster={video?.posterUrl || post.imageUrl}
          autoPlay={!paused}
          muted
          loop={loop}
          playsInline
          onPlaying={() => {
            failedInARow = 0;
            keepInStep();
          }}
          onTimeUpdate={keepInStep}
          onWaiting={() => audioRef.current?.pause()}
          onPause={() => audioRef.current?.pause()}
          onEnded={() => !loop && onNext()}
          onError={() => {
            if (level && !plain && !separate) setPlain(true);
            else if (!asIs && video && wanted !== resolveVideoMp4ForQuality(video, settings.mediaQuality || 'max')) setAsIs(true);
            else setFailed(true);
          }}
          className={`absolute inset-0 w-full h-full object-contain ${blurred ? 'blur-2xl scale-110' : ''}`}
        />
      )}
      {audioSrc && <audio ref={audioRef} src={audioSrc} crossOrigin={level && listenable(audioSrc) ? 'anonymous' : undefined} loop={loop} preload="auto" />}
      <button
        type="button"
        onClick={blurred ? onReveal : onTap}
        aria-label={blurred ? 'Show NSFW clips' : `${audible ? 'Mute' : 'Listen to'} ${post.title}`}
        className="absolute inset-0 w-full h-full"
      >
        {blurred && <span className="px-3 py-1.5 rounded-lg bg-black/70 text-white text-xs font-medium">NSFW. Tap to show</span>}
        {failed && <span className="text-white/70 text-xs">This clip is gone. Next one…</span>}
      </button>
      <div
        className={`absolute inset-x-0 bottom-0 p-2 flex items-end justify-between gap-2 bg-gradient-to-t from-black/75 to-transparent pointer-events-none transition-opacity ${
          chosen ? 'opacity-100' : 'opacity-0'
        } md:opacity-0 md:group-hover:opacity-100 focus-within:opacity-100`}
      >
        <span className="min-w-0 text-white text-xs">
          <span className="block truncate font-medium">{post.title}</span>
          <span className="block truncate text-white/65">{post.origin ? 'RedGIFs' : `r/${post.subreddit}`}</span>
        </span>
        <span className="flex gap-1 shrink-0 pointer-events-auto">
          {!post.origin && (
            <button type="button" className={small} onClick={() => void toggleSavePost(live)} aria-label={live.saved ? 'Unsave' : 'Save'}>
              <Bookmark className={`w-4 h-4 ${live.saved ? 'fill-current' : ''}`} />
            </button>
          )}
          <button type="button" className={small} onClick={onReel} aria-label="Open in Reels">
            <Clapperboard className="w-4 h-4" />
          </button>
          <button type="button" className={small} onClick={onNext} aria-label="Next video here">
            <SkipForward className="w-4 h-4" />
          </button>
        </span>
      </div>
      {audible && <Volume2 className="absolute top-2 right-2 w-4 h-4 text-white drop-shadow pointer-events-none" aria-hidden="true" />}
    </div>
  );
}
