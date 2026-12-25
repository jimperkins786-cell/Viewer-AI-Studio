import test from 'node:test';
import assert from 'node:assert/strict';
import { MAX_UNDO_STEPS, pushStep, takeRedo, takeUndo, type UndoStacks } from './undoStack';

const step = (label: string, at: number, mergeKey?: string) => ({ label, at, mergeKey, undo: () => {}, redo: () => {} });
const empty: UndoStacks = { past: [], future: [] };

test('undo and redo walk the same steps, and something new drops what could be redone', () => {
  let s = pushStep(pushStep(empty, step('a', 1)), step('b', 2));
  const u1 = takeUndo(s);
  const u2 = takeUndo(u1.stacks);
  assert.deepEqual([u1.step?.label, u2.step?.label, takeUndo(u2.stacks).step], ['b', 'a', null]);
  const r = takeRedo(u2.stacks);
  assert.equal(r.step?.label, 'a');
  s = pushStep(r.stacks, step('c', 3));
  assert.deepEqual(s.past.map((x) => x.label), ['a', 'c']);
  assert.equal(takeRedo(s).step, null);
});

test('typing counts as one step that goes back to before the first letter', () => {
  const first = step('Filter', 0, 'words');
  let s = pushStep(empty, first);
  for (let i = 1; i <= 5; i += 1) s = pushStep(s, step('Filter', i * 200, 'words'));
  assert.equal(s.past.length, 1);
  assert.equal(s.past[0].undo, first.undo);
  assert.equal(pushStep(s, step('Filter', 9000, 'words')).past.length, 2);
});

test('only the latest steps are kept', () => {
  let s = empty;
  for (let i = 0; i < MAX_UNDO_STEPS + 10; i += 1) s = pushStep(s, step(String(i), i));
  assert.equal(s.past.length, MAX_UNDO_STEPS);
  assert.equal(s.past[0].label, '10');
});
