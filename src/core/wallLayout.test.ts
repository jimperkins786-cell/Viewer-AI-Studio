import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { nextOnWall, wallColumns } from './wallLayout';

const tall = 9 / 16;
const wide = 16 / 9;
describe('video wall', () => {
  it('puts tall clips side by side on a wide screen, and wide ones in a square', () => {
    assert.equal(wallColumns(1920, 1080, [tall, tall, tall, tall]), 4);
    assert.equal(wallColumns(1920, 1080, [wide, wide, wide, wide]), 2);
  });
  it('stacks wide clips on a phone, and makes four tall ones a square', () => {
    assert.equal(wallColumns(390, 844, [wide, wide, wide]), 1);
    assert.equal(wallColumns(390, 844, [tall, tall, tall, tall]), 2);
  });
  it('never shows a clip twice while others are left', () => {
    assert.equal(nextOnWall([0, 1, 2, 3], 3, 10), 4);
    assert.equal(nextOnWall([8, 9, 0], 9, 10), 1);
    assert.equal(nextOnWall([0, 1], 1, 2), 0);
  });
});
