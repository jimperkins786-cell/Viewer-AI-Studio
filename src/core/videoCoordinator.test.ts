import test from 'node:test';
import assert from 'node:assert/strict';
import { pickActiveVideoCandidate, type VideoCandidateRect } from './videoCoordinator';

test('pickActiveVideoCandidate chooses closest-to-center visible candidate and enforces 35% floor', () => {
  const vh = 900;
  const candidates: VideoCandidateRect[] = [
    { id: 1, top: -240, bottom: 60, height: 300 }, // 60/300 = 20% < 35% floor
    { id: 2, top: 300, bottom: 560, height: 260 }, // mid 430 (dist 20 from 450), 100% visible
    { id: 3, top: 640, bottom: 880, height: 240 }, // mid 760 (dist 310), 100% visible
  ];
  assert.equal(pickActiveVideoCandidate(candidates, vh, null), 2);
});

test('pickActiveVideoCandidate applies hysteresis so adjacent landscape videos never fight for playback', () => {
  const vh = 900; // center = 450
  const candidates: VideoCandidateRect[] = [
    { id: 10, top: 270, bottom: 510, height: 240 }, // mid 390 (dist 60)
    { id: 20, top: 365, bottom: 605, height: 240 }, // mid 485 (dist 35; only 25px closer < 60px hysteresis)
  ];
  assert.equal(pickActiveVideoCandidate(candidates, vh, 10), 10);

  const shifted: VideoCandidateRect[] = [
    { id: 10, top: 160, bottom: 400, height: 240 }, // mid 280 (dist 170, minus 60 hysteresis = 110)
    { id: 20, top: 340, bottom: 580, height: 240 }, // mid 460 (dist 10)
  ];
  assert.equal(pickActiveVideoCandidate(shifted, vh, 10), 20);
});

test('pickActiveVideoCandidate returns null when no candidate meets minimum visibility', () => {
  const vh = 900;
  const candidates: VideoCandidateRect[] = [
    { id: 1, top: -280, bottom: 20, height: 300 }, // 6.6%
    { id: 2, top: 860, bottom: 1160, height: 300 }, // 13.3%
  ];
  assert.equal(pickActiveVideoCandidate(candidates, vh, 1), null);
});
