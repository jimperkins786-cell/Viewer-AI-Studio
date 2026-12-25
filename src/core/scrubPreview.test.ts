import assert from 'node:assert/strict';
import test from 'node:test';
import {
  ScrubPreviewEngine,
  buildPrefillTimes,
  findNearestTime,
  getScrubPreviewCandidates,
} from './scrubPreview';

function fakeVideo() {
  const seeks: number[] = [];
  const v = {
    seeks,
    preload: '',
    src: '',
    muted: false,
    playsInline: false,
    readyState: 1,
    duration: 100,
    videoWidth: 392,
    videoHeight: 220,
    onloadeddata: null as null | (() => void),
    onseeked: null as null | (() => void),
    onerror: null as null | (() => void),
    set currentTime(t: number) {
      seeks.push(t);
    },
    load() {},
    removeAttribute() {},
  };
  return v;
}

const tick = () => new Promise((r) => setTimeout(r, 0));

function makeEngine(videos: ReturnType<typeof fakeVideo>[], candidates = ['a.mp4']) {
  let i = 0;
  return new ScrubPreviewEngine({
    candidates,
    resolveUrl: async (u) => u,
    prefill: false,
    createVideo: () => videos[i++] as unknown as HTMLVideoElement,
    captureFrame: () => ({}) as HTMLCanvasElement,
  });
}

test('scrub preview prefers small Reddit renditions and keeps the original as a fallback', () => {
  const src = 'https://v.redd.it/abc/CMAF_720.mp4?source=fallback';
  assert.deepEqual(getScrubPreviewCandidates({ mp4Url: src }), [
    'https://v.redd.it/abc/CMAF_220.mp4',
    'https://v.redd.it/abc/CMAF_240.mp4',
    'https://v.redd.it/abc/CMAF_360.mp4',
    src,
  ]);
  assert.deepEqual(getScrubPreviewCandidates({ mp4Url: 'https://v.redd.it/abc/DASH_240.mp4' }), [
    'https://v.redd.it/abc/DASH_220.mp4',
    'https://v.redd.it/abc/DASH_240.mp4',
  ]);
  assert.equal(
    getScrubPreviewCandidates({ redgifsId: 'x', mp4Url: '/api/redgifs-video/x' })[0],
    '/api/redgifs-video/x?quality=sd',
  );
  assert.deepEqual(getScrubPreviewCandidates({}), []);
});

test('moving during a seek never interrupts it, and the final position is always sought', async () => {
  const v = fakeVideo();
  const engine = makeEngine([v]);
  engine.request(10);
  await tick();
  v.onloadeddata!();
  assert.deepEqual(v.seeks, [10]);
  for (const t of [20, 30, 41.3, 42]) engine.request(t);
  assert.deepEqual(v.seeks, [10]);
  v.onseeked!();
  assert.deepEqual(v.seeks, [10, 42]);
  v.onseeked!();
  assert.deepEqual(v.seeks, [10, 42]);
  engine.request(10);
  assert.deepEqual(v.seeks, [10, 42], 'cached frames need no new seek');
  engine.dispose();
});

test('a rendition that fails to load falls through to the next one', async () => {
  const first = fakeVideo();
  const second = fakeVideo();
  const engine = makeEngine([first, second], ['missing.mp4', 'ok.mp4']);
  engine.request(5);
  await tick();
  first.onerror!();
  await tick();
  assert.equal(second.src, 'ok.mp4');
  second.onloadeddata!();
  assert.deepEqual(second.seeks, [5]);
  engine.dispose();
});

test('prefill times cover the timeline once each and nearest lookup picks the closest', () => {
  const times = buildPrefillTimes(100, 20);
  assert.equal(times.length, 20);
  assert.equal(new Set(times).size, 20);
  assert.ok(times.every((t) => t > 0 && t < 100));
  assert.deepEqual(buildPrefillTimes(0), []);
  assert.equal(findNearestTime([1, 5, 9], 6), 5);
  assert.equal(findNearestTime([], 6), null);
});
