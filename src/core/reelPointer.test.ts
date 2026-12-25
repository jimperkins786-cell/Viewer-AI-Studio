import test from 'node:test';
import assert from 'node:assert/strict';
import {
  createSideButtonDeduper,
  isMouseParked,
  sideButtonForKey,
  stepForSideButton,
} from './reelPointer';

test('mouse parks on the last pixels of a maximised window and needs to come back in to unpark', () => {
  assert.equal(isMouseParked(false, 1900, 1920), false);
  assert.equal(isMouseParked(false, 1919, 1920), true);
  assert.equal(isMouseParked(true, 1890, 1920), true, 'jitter while scrolling stays parked');
  assert.equal(isMouseParked(true, 1800, 1920), false);
});

test('side buttons step posts, can be swapped and turned off', () => {
  assert.equal(stepForSideButton(4, 'forward-next'), 'next');
  assert.equal(stepForSideButton(3, 'forward-next'), 'prev');
  assert.equal(stepForSideButton(4, 'back-next'), 'prev');
  assert.equal(stepForSideButton(3, 'back-next'), 'next');
  assert.equal(stepForSideButton(4, 'off'), null);
  assert.equal(stepForSideButton(0, 'forward-next'), null);
});

test('side buttons sent as keyboard shortcuts are recognised, plain arrows are not', () => {
  assert.equal(sideButtonForKey({ key: 'ArrowLeft', altKey: true }), 3);
  assert.equal(sideButtonForKey({ key: 'BrowserForward', altKey: false }), 4);
  assert.equal(sideButtonForKey({ key: 'Unidentified', code: 'BrowserBack', altKey: false }), 3);
  assert.equal(sideButtonForKey({ key: 'ArrowRight', altKey: false }), null);
});

test('side button deduper fires once per press and still steps if mousedown is skipped', () => {
  const d = createSideButtonDeduper(280);
  // Normal press: pointerdown -> mousedown -> pointerup -> mouseup -> auxclick
  assert.equal(d.shouldStep(4, 'down', 100), true);
  assert.equal(d.shouldStep(4, 'down', 102), false);
  assert.equal(d.shouldStep(4, 'up', 140), false);
  assert.equal(d.shouldStep(4, 'up', 141), false);
  // Next press shortly after release
  assert.equal(d.shouldStep(4, 'down', 200), true);
  // Right-edge press where only mouseup arrives
  assert.equal(d.shouldStep(3, 'up', 500), true);
  assert.equal(d.shouldStep(3, 'up', 505), false);
});
