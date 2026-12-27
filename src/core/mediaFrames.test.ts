import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  combineFrameEvaluations,
  pickGallerySampleUrls,
  pickVideoFrameTimes,
} from './mediaFrames';

describe('Phase 5: multi-frame video and gallery combining', () => {
  it('picks 4 evenly spaced timestamps for videos and caps gallery pages evenly', () => {
    assert.deepEqual(pickVideoFrameTimes(100), [15, 38, 62, 85]);
    assert.deepEqual(pickVideoFrameTimes(0), [0]);

    const urls = Array.from({ length: 12 }, (_, i) => `https://i.redd.it/p${i + 1}.jpg`);
    const sampled = pickGallerySampleUrls(urls, 6);
    assert.equal(sampled.length, 6);
    assert.equal(sampled[0], 'https://i.redd.it/p1.jpg');
    assert.equal(sampled[5], 'https://i.redd.it/p12.jpg');
  });

  it('takes max score per tag across frames and L2-normalized average for embeddings', () => {
    const res = combineFrameEvaluations(
      [
        {
          scores: new Float32Array([0.1, 0.8, 0.2]),
          embedding: new Float32Array([1, 0]),
          underageScores: { loli: 0.01 },
        },
        {
          scores: new Float32Array([0.9, 0.3, 0.4]),
          embedding: new Float32Array([0, 1]),
          underageScores: { loli: 0.02 },
        },
      ],
      { confirmedDrawnOr3D: true, requireVerified: true },
    );

    assert.equal(res.verdict.allowed, true);
    assert.equal(res.frameCount, 2);
    assert.ok(Math.abs(res.scores![0] - 0.9) < 1e-6);
    assert.ok(Math.abs(res.scores![1] - 0.8) < 1e-6);
    assert.ok(Math.abs(res.scores![2] - 0.4) < 1e-6);
    // Average of [1, 0] and [0, 1] normalized = [0.7071, 0.7071]
    assert.ok(Math.abs(res.embedding![0] - Math.SQRT1_2) < 1e-5);
    assert.ok(Math.abs(res.embedding![1] - Math.SQRT1_2) < 1e-5);
  });

  it('blocks the entire video/gallery if ANY single frame triggers underage or fails safety check', () => {
    const blockedUnderage = combineFrameEvaluations(
      [
        { scores: new Float32Array([0.9]), underageScores: { loli: 0.01 } },
        { scores: new Float32Array([0.9]), underageScores: { loli: 0.25 } }, // frame 2 fails!
        { scores: new Float32Array([0.9]), underageScores: { loli: 0.01 } },
      ],
      { confirmedDrawnOr3D: true, requireVerified: true },
    );
    assert.equal(blockedUnderage.verdict.allowed, false);
    assert.equal(blockedUnderage.verdict.reason, 'underage-signal');

    const failedFrame = combineFrameEvaluations(
      [
        { scores: new Float32Array([0.9]), underageScores: { loli: 0.01 } },
        { scores: new Float32Array([0.9]), underageScores: null }, // frame 2 failed/timed out!
      ],
      { confirmedDrawnOr3D: true, requireVerified: true },
    );
    assert.equal(failedFrame.verdict.allowed, false);
    assert.equal(failedFrame.verdict.reason, 'check-failed');
  });

  it('marks gore tag on confirmed drawn if any frame hits NSFL, and blocks real video if any frame hits NSFL', () => {
    const drawnGore = combineFrameEvaluations(
      [
        { underageScores: { loli: 0.01 }, nsflScore: 0.1 },
        { underageScores: { loli: 0.01 }, nsflScore: 0.6 },
      ],
      { confirmedDrawnOr3D: true, requireVerified: true },
    );
    assert.equal(drawnGore.verdict.allowed, true);
    assert.equal(drawnGore.verdict.addGoreTag, true);

    const realGore = combineFrameEvaluations(
      [
        { underageScores: { loli: 0.01 }, nsflScore: 0.1 },
        { underageScores: { loli: 0.01 }, nsflScore: 0.6 },
      ],
      { confirmedDrawnOr3D: false, requireVerified: false },
    );
    assert.equal(realGore.verdict.allowed, false);
    assert.equal(realGore.verdict.reason, 'real-gore-signal');
  });
});
