import { readRedgifsPage, redgifsSearchUrl, redgifsUserUrl, type RedgifsPage, type RedgifsSearchParams } from './redgifsPosts';
import type { MediaQuality, RedditPost } from './types';
import { extractRedditVideoId } from './mediaResolver';
import { rememberVideoFacts } from './videoFacts';
import {
  resolveGalleryItemUrlForQuality,
  resolveImageUrlForQuality,
  resolvePreviewPlaceholderUrl,
} from './mediaQuality';

export interface ResolvedRedgifsMedia {
  hd?: string;
  sd?: string;
  hls?: string;
  poster?: string;
  duration?: number;
  hasAudio?: boolean;
  user?: string;
  tags?: string[];
  niches?: string[];
  views?: number;
  width?: number;
  height?: number;
  type?: number;
  description?: string;
}

function learnFacts(id: string, media: ResolvedRedgifsMedia | null): void {
  if (!media) return;
  if (typeof media.duration !== 'number' && !media.tags?.length && !media.niches?.length) return;
  rememberVideoFacts(id, {
    duration: typeof media.duration === 'number' ? media.duration : 0,
    hasAudio: media.hasAudio !== false,
    user: media.user || '',
    tags: media.tags,
    niches: media.niches,
    views: media.views,
  });
}

export interface ResolvedStreamableMedia {
  hd?: string;
  sd?: string;
}

export interface BatchResolveRequest {
  redgifs?: string[];
  streamable?: string[];
  redditAudio?: string[];
}

export interface BatchResolveResponse {
  redgifs: Record<string, ResolvedRedgifsMedia | null>;
  streamable: Record<string, ResolvedStreamableMedia | null>;
  redditAudio: Record<string, string | null>;
}

interface TtlEntry<T> {
  value: T;
  expiresAt: number;
}

const SESSION_CACHE_KEY = 'viewer.mediaAccelCache.v2';
const REDGIFS_TTL_MS = 25 * 60_000;
const REDGIFS_NEG_TTL_MS = 90_000;
const STREAMABLE_TTL_MS = 30 * 60_000;
const AUDIO_TTL_MS = 60 * 60_000;
const REDGIFS_TOKEN_TTL_MS = 32 * 60_000;
const MAX_CACHE_ENTRIES = 350;

export const REDDIT_AUDIO_FILENAMES = [
  'CMAF_AUDIO_160.mp4',
  'CMAF_AUDIO_128.mp4',
  'DASH_AUDIO_128.mp4',
  'DASH_audio.mp4',
  'CMAF_AUDIO_64.mp4',
  'DASH_AUDIO_64.mp4',
  'audio',
  'HLS_AUDIO_160_K.aac',
  'HLS_AUDIO_128.aac',
  'HLS_AUDIO_64_K.aac',
  'HLS_AUDIO_64.aac',
] as const;

export function extractStreamableIdFromApiUrl(url?: string | null): string | null {
  if (!url) return null;
  const match = url.match(/^\/api\/streamable-video\/([a-zA-Z0-9_-]+)/);
  return match ? match[1] : null;
}

export function extractRedgifsIdFromApiUrl(url?: string | null): string | null {
  if (!url) return null;
  const match = url.match(/^\/api\/redgifs-video\/([a-zA-Z0-9_-]+)/);
  return match ? match[1].toLowerCase() : null;
}

export function extractRedditAudioIdFromApiUrl(url?: string | null): string | null {
  if (!url) return null;
  const match = url.match(/^\/api\/reddit-audio\/([a-zA-Z0-9_-]+)/);
  return match ? match[1] : null;
}

/**
 * Robustly extracts a Reddit OAuth authorization code from raw clipboard text,
 * Chrome's "This site can't be reached http://127.0.0.1/?state=...&code=...#_"
 * error snippets, partial query strings, or bare codes.
 */
export function extractAuthCodeRobust(rawInput: string | null | undefined): string | null {
  if (!rawInput || typeof rawInput !== 'string') return null;
  const trimmed = rawInput.trim();
  if (!trimmed) return null;

  const embeddedUrlMatch = trimmed.match(/https?:\/\/[^\s"'<>]+code=[^\s"'<>]+/i);
  const candidate = (embeddedUrlMatch ? embeddedUrlMatch[0] : trimmed).replace(/#_$/, '').trim();

  if (candidate.includes('code=')) {
    try {
      const normalized = /^https?:\/\//i.test(candidate)
        ? candidate
        : `http://127.0.0.1/?${candidate.replace(/^[?&]+/, '')}`;
      const parsed = new URL(normalized);
      const code = parsed.searchParams.get('code');
      if (code) {
        const clean = code.replace(/#_$/, '').trim();
        return clean || null;
      }
    } catch {
      // Fall through to regex extraction
    }
    const regexMatch = candidate.match(/(?:[?&]|^)code=([^&#\s]+)/);
    if (regexMatch?.[1]) {
      try {
        const clean = decodeURIComponent(regexMatch[1]).replace(/#_$/, '').trim();
        return clean || null;
      } catch {
        const clean = regexMatch[1].replace(/#_$/, '').trim();
        return clean || null;
      }
    }
    return null;
  }

  if (/\s/.test(candidate)) return null;
  const bare = candidate.replace(/#_$/, '').trim();
  return bare.length >= 6 ? bare : null;
}

export function hasActionableRedirectInput(
  stateValue: string,
  domValue?: string | null,
): boolean {
  return Boolean((stateValue && stateValue.trim()) || (domValue && domValue.trim()));
}

export function needsAsyncMediaResolution(url: string | undefined, isNative: boolean): boolean {
  if (!url) return false;
  if (!isNative) return false;
  return /^\/api\/(redgifs-video|streamable-video|reddit-audio)\//.test(url);
}

/**
 * Races multiple candidate URLs with concurrent HEAD requests and resolves
 * immediately upon the first 200 OK response (aborting remaining slower probes!).
 * Falls back to DASHPlaylist.mpd XML parsing if HEAD probes all fail.
 */
export async function raceRedditAudioUrl(
  videoId: string,
  fetchFn: typeof fetch = globalThis.fetch,
  timeoutMs = 2400,
): Promise<string | null> {
  if (!/^[a-zA-Z0-9_-]{4,32}$/.test(videoId)) return null;

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);

  const probeCandidate = async (filename: string): Promise<string> => {
    const url = `https://v.redd.it/${videoId}/${filename}`;
    const res = await fetchFn(url, {
      method: 'HEAD',
      signal: controller.signal,
    });
    if (res.ok) return url;
    throw new Error(`HTTP ${res.status}`);
  };

  const dashProbe = async (): Promise<string> => {
    const res = await fetchFn(`https://v.redd.it/${videoId}/DASHPlaylist.mpd`, {
      signal: controller.signal,
    });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const xml = await res.text();
    const audioSection =
      xml.match(
        /<AdaptationSet[^>]*(?:contentType="audio"|mimeType="audio\/[^"]+")[\s\S]*?<\/AdaptationSet>/i,
      )?.[0] || '';
    const baseMatch = audioSection.match(/<BaseURL>([^<]+)<\/BaseURL>/i);
    if (baseMatch?.[1]) {
      const cleanFile = baseMatch[1].trim();
      return cleanFile.startsWith('http')
        ? cleanFile
        : `https://v.redd.it/${videoId}/${cleanFile}`;
    }
    throw new Error('No audio BaseURL in DASH manifest');
  };

  try {
    const fastWave = REDDIT_AUDIO_FILENAMES.slice(0, 7).map(probeCandidate);
    const winner = await Promise.any([...fastWave, dashProbe()]);
    controller.abort();
    clearTimeout(timer);
    return winner;
  } catch {
    clearTimeout(timer);
  }

  const slowController = new AbortController();
  const slowTimer = setTimeout(() => slowController.abort(), timeoutMs);
  try {
    const legacyWinner = await Promise.any(
      REDDIT_AUDIO_FILENAMES.slice(7).map(async (filename) => {
        const url = `https://v.redd.it/${videoId}/${filename}`;
        const res = await fetchFn(url, { method: 'HEAD', signal: slowController.signal });
        if (res.ok) return url;
        throw new Error(`HTTP ${res.status}`);
      }),
    );
    slowController.abort();
    clearTimeout(slowTimer);
    return legacyWinner;
  } catch {
    clearTimeout(slowTimer);
    return null;
  }
}

export interface MediaAcceleratorDeps {
  fetchFn?: typeof fetch;
  isNative?: () => boolean;
  preloadImage?: (url: string) => void;
  storage?: {
    getItem(key: string): string | null;
    setItem(key: string, value: string): void;
  } | null;
}

export function createMediaAccelerator(deps: MediaAcceleratorDeps = {}) {
  const fetchFn: typeof fetch = deps.fetchFn || ((...args) => globalThis.fetch(...args));
  const checkNative =
    deps.isNative ||
    (() => {
      if (typeof window === 'undefined') return false;
      const cap = (window as unknown as { Capacitor?: { isNativePlatform?: () => boolean } })
        .Capacitor;
      return Boolean(cap?.isNativePlatform?.());
    });
  const storage =
    deps.storage !== undefined
      ? deps.storage
      : typeof window !== 'undefined'
        ? (() => {
            try {
              return window.sessionStorage;
            } catch {
              return null;
            }
          })()
        : null;

  const redgifsCache = new Map<string, TtlEntry<ResolvedRedgifsMedia | null>>();
  const streamableCache = new Map<string, TtlEntry<ResolvedStreamableMedia | null>>();
  const audioCache = new Map<string, TtlEntry<string | null>>();

  const redgifsInflight = new Map<string, Promise<ResolvedRedgifsMedia | null>>();
  const streamableInflight = new Map<string, Promise<ResolvedStreamableMedia | null>>();
  const audioInflight = new Map<string, Promise<string | null>>();
  const warmedHlsUrls = new Set<string>();

  let redgifsToken: { token: string; expiresAt: number } | null = null;
  let redgifsTokenInflight: Promise<string | null> | null = null;
  let persistTimer: ReturnType<typeof setTimeout> | null = null;

  const setBounded = <T>(
    map: Map<string, TtlEntry<T>>,
    key: string,
    value: T,
    ttlMs: number,
  ) => {
    if (map.has(key)) map.delete(key);
    while (map.size >= MAX_CACHE_ENTRIES) {
      const oldest = map.keys().next().value;
      if (!oldest) break;
      map.delete(oldest);
    }
    map.set(key, { value, expiresAt: Date.now() + ttlMs });
    schedulePersist();
  };

  const getBounded = <T>(map: Map<string, TtlEntry<T>>, key: string): { hit: boolean; value: T | null } => {
    const entry = map.get(key);
    if (!entry) return { hit: false, value: null };
    if (entry.expiresAt <= Date.now()) {
      map.delete(key);
      return { hit: false, value: null };
    }
    return { hit: true, value: entry.value };
  };

  const schedulePersist = () => {
    if (!storage || persistTimer !== null) return;
    persistTimer = setTimeout(() => {
      persistTimer = null;
      try {
        const now = Date.now();
        const serialize = <T>(m: Map<string, TtlEntry<T>>) => {
          const out: Array<[string, TtlEntry<T>]> = [];
          for (const [k, v] of m.entries()) {
            if (v.expiresAt > now && v.value !== null) out.push([k, v]);
          }
          return out.slice(-150);
        };
        storage.setItem(
          SESSION_CACHE_KEY,
          JSON.stringify({
            rg: serialize(redgifsCache),
            st: serialize(streamableCache),
            au: serialize(audioCache),
          }),
        );
      } catch {
        // ignore quota errors
      }
    }, 500);
  };

  if (storage) {
    try {
      const raw = storage.getItem(SESSION_CACHE_KEY);
      if (raw) {
        const parsed = JSON.parse(raw) as {
          rg?: Array<[string, TtlEntry<ResolvedRedgifsMedia>]>;
          st?: Array<[string, TtlEntry<ResolvedStreamableMedia>]>;
          au?: Array<[string, TtlEntry<string>]>;
        };
        const now = Date.now();
        for (const [k, v] of parsed.rg || []) {
          if (v && v.expiresAt > now) redgifsCache.set(k, v);
        }
        for (const [k, v] of parsed.st || []) {
          if (v && v.expiresAt > now) streamableCache.set(k, v);
        }
        for (const [k, v] of parsed.au || []) {
          if (v && v.expiresAt > now) audioCache.set(k, v);
        }
      }
    } catch {
      // ignore corrupted sessionStorage
    }
  }

  const getNativeRedgifsToken = async (forceRefresh = false): Promise<string | null> => {
    if (!forceRefresh && redgifsToken && Date.now() < redgifsToken.expiresAt - 60_000) {
      return redgifsToken.token;
    }
    if (!forceRefresh && redgifsTokenInflight) return redgifsTokenInflight;

    let p: Promise<string | null> | null = null;
    p = (async () => {
      try {
        const res = await fetchFn('https://api.redgifs.com/v2/auth/temporary', {
          signal: AbortSignal.timeout(5000),
        });
        if (!res.ok) return null;
        const json = (await res.json()) as { token?: string };
        if (!json.token) return null;
        redgifsToken = {
          token: json.token,
          expiresAt: Date.now() + REDGIFS_TOKEN_TTL_MS,
        };
        return json.token;
      } catch {
        return null;
      } finally {
        if (redgifsTokenInflight === p) redgifsTokenInflight = null;
      }
    })();

    redgifsTokenInflight = p;
    return p;
  };

  const fetchRedgifsUser = async (username: string, page: number, order: 'new' | 'top'): Promise<RedgifsPage> => {
    for (const refresh of [false, true]) {
      const token = await getNativeRedgifsToken(refresh);
      if (!token) break;
      try {
        const res = await fetchFn(redgifsUserUrl(username, page, order), {
          headers: { Authorization: `Bearer ${token}` },
          signal: AbortSignal.timeout(8000),
        });
        if (res.ok) return readRedgifsPage(await res.json());
        if (res.status !== 401) break;
      } catch {
        break;
      }
    }
    return readRedgifsPage(null);
  };

  const searchRedgifs = async (params: RedgifsSearchParams): Promise<RedgifsPage> => {
    for (const refresh of [false, true]) {
      const token = await getNativeRedgifsToken(refresh);
      if (!token) break;
      try {
        const res = await fetchFn(redgifsSearchUrl(params), {
          headers: { Authorization: `Bearer ${token}` },
          signal: AbortSignal.timeout(7000),
        });
        if (res.ok) return readRedgifsPage(await res.json());
        if (res.status !== 401) break;
      } catch {
        break;
      }
    }
    return readRedgifsPage(null);
  };

  const resolveRedgifsDirectNative = async (gifId: string): Promise<ResolvedRedgifsMedia | null> => {
    const cleanId = gifId.toLowerCase().replace(/[^a-z0-9_-]/g, '');
    if (!cleanId) return null;

    const cached = getBounded(redgifsCache, cleanId);
    if (cached.hit) return cached.value;

    const existing = redgifsInflight.get(cleanId);
    if (existing) return existing;

    const promise = (async (): Promise<ResolvedRedgifsMedia | null> => {
      try {
        let token = await getNativeRedgifsToken(false);
        if (!token) return null;
        let res = await fetchFn(`https://api.redgifs.com/v2/gifs/${cleanId}`, {
          headers: { Authorization: `Bearer ${token}` },
          signal: AbortSignal.timeout(6000),
        });
        if (res.status === 401 || res.status === 403) {
          token = await getNativeRedgifsToken(true);
          if (token) {
            res = await fetchFn(`https://api.redgifs.com/v2/gifs/${cleanId}`, {
              headers: { Authorization: `Bearer ${token}` },
              signal: AbortSignal.timeout(6000),
            });
          }
        }
        if (res.status === 404 || res.status === 410) {
          setBounded(redgifsCache, cleanId, null, REDGIFS_NEG_TTL_MS);
          return null;
        }
        if (!res.ok) return null;
        const json = (await res.json()) as {
          gif?: {
            urls?: { hd?: string; sd?: string; hls?: string; poster?: string };
            duration?: number;
            hasAudio?: boolean;
            userName?: string;
            tags?: string[];
            niches?: string[];
            views?: number;
            width?: number;
            height?: number;
            type?: number;
            description?: string;
          };
        };
        const urls = json.gif?.urls;
        if (!urls?.hd && !urls?.sd) {
          setBounded(redgifsCache, cleanId, null, REDGIFS_NEG_TTL_MS);
          return null;
        }
        const entry: ResolvedRedgifsMedia = {
          hd: urls.hd || urls.sd,
          sd: urls.sd || urls.hd,
          hls: urls.hls,
          poster: urls.poster,
          duration: json.gif?.duration,
          hasAudio: json.gif?.hasAudio,
          user: json.gif?.userName,
          tags: Array.isArray(json.gif?.tags) ? json.gif.tags.slice(0, 16) : undefined,
          niches: Array.isArray(json.gif?.niches) ? json.gif.niches.slice(0, 8) : undefined,
          views: typeof json.gif?.views === 'number' ? json.gif.views : undefined,
          width: json.gif?.width,
          height: json.gif?.height,
          type: json.gif?.type,
          description: json.gif?.description,
        };
        learnFacts(cleanId, entry);
        setBounded(redgifsCache, cleanId, entry, REDGIFS_TTL_MS);
        return entry;
      } catch {
        return null;
      } finally {
        redgifsInflight.delete(cleanId);
      }
    })();

    redgifsInflight.set(cleanId, promise);
    return promise;
  };

  const resolveStreamableDirectNative = async (
    shortcode: string,
  ): Promise<ResolvedStreamableMedia | null> => {
    const cleanId = shortcode.replace(/[^a-zA-Z0-9_-]/g, '');
    if (!cleanId) return null;

    const cached = getBounded(streamableCache, cleanId);
    if (cached.hit) return cached.value;

    const existing = streamableInflight.get(cleanId);
    if (existing) return existing;

    const promise = (async (): Promise<ResolvedStreamableMedia | null> => {
      try {
        const res = await fetchFn(`https://api.streamable.com/videos/${cleanId}`, {
          signal: AbortSignal.timeout(4500),
        });
        if (res.status === 404 || res.status === 410 || res.status === 403) {
          setBounded(streamableCache, cleanId, null, REDGIFS_NEG_TTL_MS);
          return null;
        }
        if (!res.ok) return null;
        const json = (await res.json()) as {
          files?: { mp4?: { url?: string }; 'mp4-mobile'?: { url?: string } };
        };
        const norm = (u?: string | null) => (u ? (u.startsWith('//') ? `https:${u}` : u) : undefined);
        const hd = norm(json.files?.mp4?.url) || norm(json.files?.['mp4-mobile']?.url);
        const sd = norm(json.files?.['mp4-mobile']?.url) || norm(json.files?.mp4?.url);
        if (!hd && !sd) {
          setBounded(streamableCache, cleanId, null, REDGIFS_NEG_TTL_MS);
          return null;
        }
        const entry: ResolvedStreamableMedia = { hd, sd };
        setBounded(streamableCache, cleanId, entry, STREAMABLE_TTL_MS);
        return entry;
      } catch {
        return null;
      } finally {
        streamableInflight.delete(cleanId);
      }
    })();

    streamableInflight.set(cleanId, promise);
    return promise;
  };

  const resolveRedditAudioNative = async (videoId: string): Promise<string | null> => {
    const cached = getBounded(audioCache, videoId);
    if (cached.hit) return cached.value;

    const existing = audioInflight.get(videoId);
    if (existing) return existing;

    const promise = raceRedditAudioUrl(videoId, fetchFn)
      .then((resolved) => {
        setBounded(audioCache, videoId, resolved, resolved ? AUDIO_TTL_MS : 5 * 60_000);
        return resolved;
      })
      .finally(() => {
        audioInflight.delete(videoId);
      });

    audioInflight.set(videoId, promise);
    return promise;
  };

  const ingestBatchResponse = (data: Partial<BatchResolveResponse>): void => {
    if (data.redgifs) {
      for (const [id, val] of Object.entries(data.redgifs)) {
        const cleanId = id.toLowerCase();
        learnFacts(cleanId, val);
        setBounded(redgifsCache, cleanId, val || null, val ? REDGIFS_TTL_MS : REDGIFS_NEG_TTL_MS);
      }
    }
    if (data.streamable) {
      for (const [id, val] of Object.entries(data.streamable)) {
        setBounded(streamableCache, id, val || null, val ? STREAMABLE_TTL_MS : REDGIFS_NEG_TTL_MS);
      }
    }
    if (data.redditAudio) {
      for (const [id, val] of Object.entries(data.redditAudio)) {
        setBounded(audioCache, id, val || null, val ? AUDIO_TTL_MS : 5 * 60_000);
      }
    }
  };

  const batchResolve = async (req: BatchResolveRequest): Promise<void> => {
    const missingRg = Array.from(
      new Set((req.redgifs || []).map((id) => id.toLowerCase()).filter(Boolean)),
    ).filter((id) => !getBounded(redgifsCache, id).hit && !redgifsInflight.has(id));

    const missingSt = Array.from(new Set((req.streamable || []).filter(Boolean))).filter(
      (id) => !getBounded(streamableCache, id).hit && !streamableInflight.has(id),
    );

    const missingAudio = Array.from(new Set((req.redditAudio || []).filter(Boolean))).filter(
      (id) => !getBounded(audioCache, id).hit && !audioInflight.has(id),
    );

    if (missingRg.length === 0 && missingSt.length === 0 && missingAudio.length === 0) {
      return;
    }

    if (checkNative()) {
      if (missingRg.length > 0) {
        await getNativeRedgifsToken(false);
      }
      const tasks: Array<() => Promise<unknown>> = [
        ...missingRg.map((id) => () => resolveRedgifsDirectNative(id)),
        ...missingSt.map((id) => () => resolveStreamableDirectNative(id)),
        ...missingAudio.map((id) => () => resolveRedditAudioNative(id)),
      ];
      const concurrency = 6;
      for (let i = 0; i < tasks.length; i += concurrency) {
        await Promise.allSettled(tasks.slice(i, i + concurrency).map((fn) => fn()));
      }
      return;
    }

    const chunkRg = missingRg.slice(0, 20);
    const chunkSt = missingSt.slice(0, 15);
    const chunkAudio = missingAudio.slice(0, 20);

    try {
      const res = await fetchFn('/api/media/batch-resolve', {
        method: 'POST',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          redgifs: chunkRg,
          streamable: chunkSt,
          redditAudio: chunkAudio,
        }),
        signal: AbortSignal.timeout(8000),
      });
      if (!res.ok) return;
      const data = (await res.json()) as BatchResolveResponse;
      ingestBatchResponse(data);
    } catch {
      // Best-effort warming
    }
  };

  const getCachedDirectMediaUrl = (
    url: string | undefined,
    quality: MediaQuality = 'max',
  ): string | undefined => {
    if (!url) return undefined;
    if (/[?&]proxy=1\b/i.test(url)) return checkNative() ? undefined : url;

    const preferSd = quality === 'data-saver' || /[?&]quality=sd\b/i.test(url);

    const rgId = extractRedgifsIdFromApiUrl(url);
    if (rgId) {
      const cached = getBounded(redgifsCache, rgId);
      if (cached.hit && cached.value) {
        return preferSd
          ? cached.value.sd || cached.value.hd
          : cached.value.hd || cached.value.sd;
      }
      return undefined;
    }

    const stId = extractStreamableIdFromApiUrl(url);
    if (stId) {
      const cached = getBounded(streamableCache, stId);
      if (cached.hit && cached.value) {
        return preferSd
          ? cached.value.sd || cached.value.hd
          : cached.value.hd || cached.value.sd;
      }
      return undefined;
    }

    const audioId = extractRedditAudioIdFromApiUrl(url);
    if (audioId) {
      const cached = getBounded(audioCache, audioId);
      if (cached.hit && cached.value) return cached.value;
      return undefined;
    }

    return url;
  };

  const getCachedRedgifsPoster = (redgifsId?: string): string | undefined => {
    if (!redgifsId) return undefined;
    const cached = getBounded(redgifsCache, redgifsId.toLowerCase());
    return cached.value?.poster;
  };

  const getCachedRedditAudio = (videoId?: string | null): string | null | undefined => {
    if (!videoId) return undefined;
    const cached = getBounded(audioCache, videoId);
    return cached.hit ? cached.value : undefined;
  };

  const resolveDirectMediaUrl = async (
    url: string | undefined,
    quality: MediaQuality = 'max',
  ): Promise<string | undefined> => {
    if (!url) return undefined;
    if (/[?&]proxy=1\b/i.test(url)) {
      return checkNative() ? undefined : url;
    }

    const syncHit = getCachedDirectMediaUrl(url, quality);
    if (syncHit) return syncHit;

    const preferSd = quality === 'data-saver' || /[?&]quality=sd\b/i.test(url);
    const rgId = extractRedgifsIdFromApiUrl(url);
    if (rgId) {
      if (checkNative()) {
        const resolved = await resolveRedgifsDirectNative(rgId);
        return resolved ? (preferSd ? resolved.sd || resolved.hd : resolved.hd || resolved.sd) : undefined;
      }
      await batchResolve({ redgifs: [rgId] });
      return getCachedDirectMediaUrl(url, quality) || url;
    }

    const stId = extractStreamableIdFromApiUrl(url);
    if (stId) {
      if (checkNative()) {
        const resolved = await resolveStreamableDirectNative(stId);
        return resolved ? (preferSd ? resolved.sd || resolved.hd : resolved.hd || resolved.sd) : undefined;
      }
      await batchResolve({ streamable: [stId] });
      return getCachedDirectMediaUrl(url, quality) || url;
    }

    const audioId = extractRedditAudioIdFromApiUrl(url);
    if (audioId) {
      if (checkNative()) {
        return (await resolveRedditAudioNative(audioId)) || undefined;
      }
      await batchResolve({ redditAudio: [audioId] });
      return getCachedDirectMediaUrl(url, quality) || url;
    }

    return url;
  };

  const warmHlsManifest = (hlsUrl?: string): void => {
    if (!hlsUrl || warmedHlsUrls.has(hlsUrl)) return;
    if (warmedHlsUrls.size > 120) warmedHlsUrls.clear();
    warmedHlsUrls.add(hlsUrl);
    fetchFn(hlsUrl, {
      method: 'GET',
      mode: 'cors',
      credentials: 'omit',
      signal: AbortSignal.timeout(4000),
    }).catch(() => {
      // ignore warming errors
    });
  };

  const warmPostsMedia = (
    posts: RedditPost[],
    quality: MediaQuality = 'max',
    opts?: { preferOriginal?: boolean; maxHlsWarm?: number; maxFullImages?: number },
  ): Promise<void> => {
    if (!posts || posts.length === 0) return Promise.resolve();

    const redgifsIds: string[] = [];
    const streamableIds: string[] = [];
    const redditAudioIds: string[] = [];
    const hlsUrls: string[] = [];
    const maxHlsWarm = opts?.maxHlsWarm ?? 3;
    const maxFullImages = opts?.maxFullImages ?? 4;
    const preferOriginal = opts?.preferOriginal ?? true;
    let warmedFullImages = 0;

    for (const post of posts) {
      if (!post) continue;

      if (post.video) {
        if (post.video.redgifsId) {
          redgifsIds.push(post.video.redgifsId);
        } else {
          const rgFromUrl = extractRedgifsIdFromApiUrl(post.video.mp4Url);
          if (rgFromUrl) redgifsIds.push(rgFromUrl);
        }
        const stId = extractStreamableIdFromApiUrl(post.video.mp4Url);
        if (stId) {
          streamableIds.push(stId);
        }
        if (post.video.hlsUrl && hlsUrls.length < maxHlsWarm) {
          hlsUrls.push(post.video.hlsUrl);
        }
        if (!post.video.isGif && post.video.mp4Url) {
          const vidId = extractRedditVideoId(post.video.mp4Url);
          if (vidId && (!post.video.hlsUrl || checkNative())) {
            redditAudioIds.push(vidId);
          }
        }
        if (post.video.posterUrl && deps.preloadImage) {
          deps.preloadImage(post.video.posterUrl);
        }
      }

      if (post.embed?.posterUrl && deps.preloadImage) {
        deps.preloadImage(post.embed.posterUrl);
      }

      if (deps.preloadImage) {
        if (post.gallery && post.gallery.length > 0) {
          const first = post.gallery[0];
          const preview = first.lowUrl || first.url;
          if (preview) deps.preloadImage(preview);
          if (warmedFullImages < maxFullImages) {
            const target = resolveGalleryItemUrlForQuality(first, quality);
            if (target && target !== preview) deps.preloadImage(target);
            warmedFullImages += 1;
          }
        } else if (post.mediaKind === 'image' || post.imageUrl) {
          const target = resolveImageUrlForQuality(post, quality, preferOriginal);
          const preview = resolvePreviewPlaceholderUrl(post, target);
          if (preview) deps.preloadImage(preview);
          if (target && warmedFullImages < maxFullImages) {
            deps.preloadImage(target);
            warmedFullImages += 1;
          }
        }
      }
    }

    for (const hlsUrl of hlsUrls) {
      warmHlsManifest(hlsUrl);
    }

    if (redgifsIds.length > 0 || streamableIds.length > 0 || redditAudioIds.length > 0) {
      return batchResolve({
        redgifs: redgifsIds,
        streamable: streamableIds,
        redditAudio: redditAudioIds,
      });
    }
    return Promise.resolve();
  };

  return {
    getCachedDirectMediaUrl,
    getCachedRedgifsPoster,
    getCachedRedditAudio,
    resolveDirectMediaUrl,
    batchResolve,
    fetchRedgifsUser,
    fetchRedgifsGif: resolveRedgifsDirectNative,
    searchRedgifs,
    warmHlsManifest,
    warmPostsMedia,
    clearCaches: () => {
      redgifsCache.clear();
      streamableCache.clear();
      audioCache.clear();
      warmedHlsUrls.clear();
      redgifsToken = null;
    },
  };
}

let defaultAccelerator: ReturnType<typeof createMediaAccelerator> | null = null;

export function getMediaAccelerator() {
  if (!defaultAccelerator) {
    defaultAccelerator = createMediaAccelerator({
      preloadImage: (url: string) => {
        if (typeof window === 'undefined' || !url) return;
        const img = new Image();
        img.referrerPolicy = 'no-referrer';
        img.decoding = 'async';
        img.src = url;
      },
    });
  }
  return defaultAccelerator;
}
