import test from 'node:test';
import assert from 'node:assert/strict';
import {
  clampPan,
  computePinchTransform,
  shouldBlockSwipe,
  swipePastEdge,
  topAlignedOffset,
  touchDistance,
  touchMidpoint,
} from './pinchZoom';

test('computePinchTransform scales cleanly around focal point and clamps pan within bounds', () => {
  const zoomed = computePinchTransform({
    startScale: 1,
    startX: 0,
    startY: 0,
    startDist: 100,
    currentDist: 200,
    startMid: { x: 200, y: 300 },
    currentMid: { x: 200, y: 300 },
    containerCenter: { x: 200, y: 300 },
    width: 400,
    height: 600,
    maxScale: 5,
  });
  assert.equal(zoomed.scale, 2);
  assert.equal(zoomed.x, 0);
  assert.equal(zoomed.y, 0);

  const clamped = clampPan(999, -999, 2, 400, 600);
  assert.equal(clamped.x, 200);
  assert.equal(clamped.y, -300);

  assert.deepEqual(clampPan(50, 50, 1, 400, 600), { x: 0, y: 0 });
  assert.equal(touchDistance({ x: 0, y: 0 }, { x: 3, y: 4 }), 5);
  assert.deepEqual(touchMidpoint({ x: 10, y: 20 }, { x: 30, y: 60 }), { x: 20, y: 40 });
});

test('shouldBlockSwipe prevents accidental post/slide swipes during pinch, zoomed pan, and post-pinch cooldown', () => {
  assert.equal(shouldBlockSwipe({ scale: 1, isPinching: false, lastPinchEndMs: 0 }, 5000), false);
  assert.equal(shouldBlockSwipe({ scale: 1, isPinching: true, lastPinchEndMs: 0 }, 5000), true);
  assert.equal(shouldBlockSwipe({ scale: 1.5, isPinching: false, lastPinchEndMs: 0 }, 5000), true);
  assert.equal(shouldBlockSwipe({ scale: 1, isPinching: false, lastPinchEndMs: 5000 }, 5150), true);
  assert.equal(shouldBlockSwipe({ scale: 1, isPinching: false, lastPinchEndMs: 5000 }, 5350), false);
});

test('a zoomed drag only counts as a swipe when it pulls past the edge it started on', () => {
  const base = { scale: 2, width: 400, height: 800, startY: 0, dy: 0 };
  assert.equal(swipePastEdge({ ...base, startX: -200, dx: -120 }), 'left');
  assert.equal(swipePastEdge({ ...base, startX: 0, dx: -120 }), null, 'still panning');
  assert.equal(swipePastEdge({ ...base, startX: 200, dx: 120 }), 'right');
  assert.equal(swipePastEdge({ ...base, startX: -200, dx: -40 }), null, 'too short');
  assert.equal(swipePastEdge({ ...base, startX: 0, dx: 5, startY: -400, dy: -130 }), 'up');
});

test('a carried-over zoom opens at the top of a tall page and centres a short one', () => {
  assert.equal(topAlignedOffset(800, 2, 800), 400);
  assert.equal(topAlignedOffset(200, 2, 800), 0);
});
