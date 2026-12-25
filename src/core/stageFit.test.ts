import test from 'node:test';
import assert from 'node:assert/strict';
import { stageFitCrops } from './stageFit';

test('filling only crops when the media overflows the other direction', () => {
  const phone = 9 / 19.5;
  const desktop = 16 / 9;
  assert.equal(stageFitCrops('fit', 1, phone), false);
  assert.equal(stageFitCrops('fit-height', 16 / 9, phone), true);
  assert.equal(stageFitCrops('fit-width', 16 / 9, phone), false);
  assert.equal(stageFitCrops('fit-width', 9 / 16, desktop), true);
  assert.equal(stageFitCrops('fit-height', 9 / 16, desktop), false);
});
