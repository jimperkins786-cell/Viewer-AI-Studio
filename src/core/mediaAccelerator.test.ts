import test from 'node:test';
import assert from 'node:assert/strict';
import {
  createMediaAccelerator,
  extractAuthCodeRobust,
  hasActionableRedirectInput,
  needsAsyncMediaResolution,
  raceRedditAudioUrl,
} from './mediaAccelerator';
import {
  computeNextScrollChromeState,
  createInitialScrollChromeState,
} from './scrollChrome';

function makeMemoryStorage(): Storage {
  const map = new Map<string, string>();
  return {
    get length() {
      return map.size;
    },
    clear: () => map.clear(),
    getItem: (k: string) => map.get(k) ?? null,
    key: (i: number) => Array.from(map.keys())[i] ?? null,
    removeItem: (k: string) => {
      map.delete(k);
    },
    setItem: (k: string, v: string) => {
      map.set(k, v);
    },
  };
}

test('extractAuthCodeRobust handles Android pasted URLs, zero-width chars, smart quotes, encoded params, and bare codes', () => {
  assert.equal(
    extractAuthCodeRobust('  \u200Bhttp://127.0.0.1/?state=abc&code=GoodCode_123#_\u200B  '),
    'GoodCode_123',
  );
  assert.equal(
    extractAuthCodeRobust('“http://127.0.0.1/?code=SmartQuote99#_”'),
    'SmartQuote99',
  );
  assert.equal(
    extractAuthCodeRobust('http://127.0.0.1/?state=xyz&code=UrlEnc%2D42#_'),
    'UrlEnc-42',
  );
  assert.equal(extractAuthCodeRobust('Copied: http://127.0.0.1/?code=Prefix77#_'), 'Prefix77');
  assert.equal(extractAuthCodeRobust('bare_token_98765#_'), 'bare_token_98765');
  assert.equal(extractAuthCodeRobust('   \u200B  '), null);
});

test('hasActionableRedirectInput and needsAsyncMediaResolution behave accurately on web vs native', () => {
  assert.equal(hasActionableRedirectInput('http://127.0.0.1/?state=1&code=abc123#_'), true);
  assert.equal(hasActionableRedirectInput('abc12345'), true);
  assert.equal(hasActionableRedirectInput('   '), false);

  assert.equal(needsAsyncMediaResolution('/api/redgifs-video/demo123?quality=hd', true), true);
  assert.equal(needsAsyncMediaResolution('/api/redgifs-video/demo123?quality=hd', false), false);
  assert.equal(needsAsyncMediaResolution('/api/streamable-video/xyz?quality=hd', true), true);
  assert.equal(needsAsyncMediaResolution('https://media.redgifs.com/demo.mp4', true), false);
});

test('raceRedditAudioUrl races HEAD probes in parallel and falls back to DASHPlaylist.mpd parsing', async () => {
  const probed: string[] = [];
  const headHitFetch = (async (input: RequestInfo | URL) => {
    const url = String(input);
    probed.push(url);
    if (url.endsWith('/DASH_AUDIO_128.mp4')) {
      return new Response('', { status: 200, headers: { 'content-type': 'audio/mp4' } });
    }
    return new Response('', { status: 404 });
  }) as typeof fetch;

  const fastHit = await raceRedditAudioUrl('vidAlpha1', headHitFetch);
  assert.equal(fastHit, 'https://v.redd.it/vidAlpha1/DASH_AUDIO_128.mp4');
  assert.ok(probed.length >= 2);

  // When all HEAD probes 404, DASHPlaylist.mpd should parse mimeType="audio/mp4" BaseURL
  const mpdFallbackFetch = (async (input: RequestInfo | URL) => {
    const url = String(input);
    if (url.endsWith('/DASHPlaylist.mpd')) {
      return new Response(
        `<MPD><Period><AdaptationSet mimeType="audio/mp4"><Representation><BaseURL>CMAF_AUDIO_96.mp4</BaseURL></Representation></AdaptationSet></Period></MPD>`,
        { status: 200 },
      );
    }
    return new Response('', { status: 404 });
  }) as typeof fetch;

  const mpdHit = await raceRedditAudioUrl('vidBeta2', mpdFallbackFetch);
  assert.equal(mpdHit, 'https://v.redd.it/vidBeta2/CMAF_AUDIO_96.mp4');
});

test('createMediaAccelerator batch-resolves on desktop, returns 0ms cache hits, and dedupes RedGIFs token on native', async () => {
  // Desktop mode: single POST /api/media/batch-resolve warms RedGIFs, Streamable, and Reddit audio
  let batchCalls = 0;
  const desktopFetch = (async (input: RequestInfo | URL) => {
    const url = String(input);
    if (url === '/api/media/batch-resolve') {
      batchCalls += 1;
      return new Response(
        JSON.stringify({
          redgifs: {
            clipone: {
              hd: 'https://media.redgifs.com/ClipOne.mp4',
              sd: 'https://media.redgifs.com/ClipOne-mobile.mp4',
              poster: 'https://thumbs4.redgifs.com/ClipOne-poster.jpg',
            },
          },
          streamable: {
            st1: {
              hd: 'https://cdn-cf-east.streamable.com/video/mp4/st1.mp4',
              sd: 'https://cdn-cf-east.streamable.com/video/mp4-mobile/st1.mp4',
            },
          },
          redditAudio: {
            v123: 'https://v.redd.it/v123/DASH_AUDIO_128.mp4',
          },
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      );
    }
    return new Response('#EXTM3U', { status: 200 });
  }) as typeof fetch;

  const desktopAcc = createMediaAccelerator({
    isNative: () => false,
    fetchFn: desktopFetch,
    storage: makeMemoryStorage(),
  });

  await desktopAcc.warmPostsMedia(
    [
      {
        id: 'p1',
        mediaKind: 'video',
        video: {
          redgifsId: 'clipone',
          mp4Url: '/api/redgifs-video/clipone?quality=hd',
          sdMp4Url: '/api/redgifs-video/clipone?quality=sd',
          hasAudio: true,
        },
      },
      {
        id: 'p2',
        mediaKind: 'video',
        video: {
          mp4Url: '/api/streamable-video/st1?quality=hd',
          hasAudio: true,
        },
      },
      {
        id: 'p3',
        mediaKind: 'video',
        video: {
          mp4Url: 'https://v.redd.it/v123/DASH_720.mp4',
          hasAudio: true,
        },
      },
    ] as unknown as Parameters<typeof desktopAcc.warmPostsMedia>[0],
    'max',
  );

  assert.equal(batchCalls, 1);
  assert.equal(
    desktopAcc.getCachedDirectMediaUrl('/api/redgifs-video/clipone?quality=hd', 'max'),
    'https://media.redgifs.com/ClipOne.mp4',
  );
  assert.equal(
    desktopAcc.getCachedDirectMediaUrl('/api/redgifs-video/clipone?quality=sd', 'data-saver'),
    'https://media.redgifs.com/ClipOne-mobile.mp4',
  );
  assert.equal(
    desktopAcc.getCachedRedgifsPoster('clipone'),
    'https://thumbs4.redgifs.com/ClipOne-poster.jpg',
  );
  assert.equal(
    desktopAcc.getCachedDirectMediaUrl('/api/streamable-video/st1?quality=hd', 'max'),
    'https://cdn-cf-east.streamable.com/video/mp4/st1.mp4',
  );
  assert.equal(
    desktopAcc.getCachedRedditAudio('v123'),
    'https://v.redd.it/v123/DASH_AUDIO_128.mp4',
  );

  // Native mode: concurrent RedGIFs resolutions share a single temporary auth token fetch
  let tokenFetches = 0;
  const nativeFetch = (async (input: RequestInfo | URL) => {
    const url = String(input);
    if (url.includes('/v2/auth/temporary')) {
      tokenFetches += 1;
      await new Promise((r) => setTimeout(r, 15));
      return new Response(JSON.stringify({ token: 'rg_tok_1' }), { status: 200 });
    }
    if (url.includes('/v2/gifs/alpha')) {
      return new Response(
        JSON.stringify({ gif: { urls: { hd: 'https://media.redgifs.com/Alpha.mp4' } } }),
        { status: 200 },
      );
    }
    if (url.includes('/v2/gifs/beta')) {
      return new Response(
        JSON.stringify({ gif: { urls: { hd: 'https://media.redgifs.com/Beta.mp4' } } }),
        { status: 200 },
      );
    }
    return new Response('{}', { status: 404 });
  }) as typeof fetch;

  const nativeAcc = createMediaAccelerator({
    isNative: () => true,
    fetchFn: nativeFetch,
    storage: makeMemoryStorage(),
  });

  const [a, b] = await Promise.all([
    nativeAcc.resolveDirectMediaUrl('/api/redgifs-video/alpha?quality=hd', 'max'),
    nativeAcc.resolveDirectMediaUrl('/api/redgifs-video/beta?quality=hd', 'max'),
  ]);
  assert.equal(tokenFetches, 1);
  assert.equal(a, 'https://media.redgifs.com/Alpha.mp4');
  assert.equal(b, 'https://media.redgifs.com/Beta.mp4');
});

test('scrollChrome hides panels when scrolling down past threshold, reveals immediately on scroll up, and honors lockedOpen', () => {
  let state = createInitialScrollChromeState(0);
  assert.equal(state.hidden, false);

  // Small scroll near top should not hide
  state = computeNextScrollChromeState(state, { scrollTop: 40, nowMs: 1000 });
  assert.equal(state.hidden, false);

  // Downward scroll past minHideScrollTopPx (64) and hideThresholdPx (36) hides chrome
  state = computeNextScrollChromeState(state, { scrollTop: 150, nowMs: 1400 });
  assert.equal(state.hidden, true);

  // Within cooldown window (260ms), small jitter does not flicker
  state = computeNextScrollChromeState(state, { scrollTop: 130, nowMs: 1500 });
  assert.equal(state.hidden, true);

  // After cooldown, scrolling up past revealThresholdPx (14) reveals chrome immediately
  state = computeNextScrollChromeState(state, { scrollTop: 110, nowMs: 1800 });
  assert.equal(state.hidden, false);

  // Scroll down again to hide
  state = computeNextScrollChromeState(state, { scrollTop: 260, nowMs: 2200 });
  assert.equal(state.hidden, true);

  // lockedOpen always reveals
  state = computeNextScrollChromeState(state, { scrollTop: 280, nowMs: 2300, lockedOpen: true });
  assert.equal(state.hidden, false);

  // Scrolling back near the very top always reveals even inside cooldown
  state = computeNextScrollChromeState(state, { scrollTop: 200, nowMs: 2700 });
  state = computeNextScrollChromeState(state, { scrollTop: 320, nowMs: 3100 });
  assert.equal(state.hidden, true);
  state = computeNextScrollChromeState(state, { scrollTop: 10, nowMs: 3150 });
  assert.equal(state.hidden, false);
});
