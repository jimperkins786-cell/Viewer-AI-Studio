/** One thing the user did that can be taken back. */
export interface UndoStep {
  /** What was done, such as "Upvote" or "Opened r/space". Shown on the buttons. */
  label: string;
  undo: () => void | Promise<void>;
  redo: () => void | Promise<void>;
  /** Steps with the same key made in quick succession, such as typing, count as one. */
  mergeKey?: string;
  at: number;
}

export const MAX_UNDO_STEPS = 60;
const MERGE_WINDOW_MS = 1500;

export interface UndoStacks {
  past: UndoStep[];
  future: UndoStep[];
}

/** Adds a step. Doing something new drops the steps that could have been redone. */
export function pushStep(stacks: UndoStacks, step: UndoStep): UndoStacks {
  const top = stacks.past[stacks.past.length - 1];
  if (top && step.mergeKey && top.mergeKey === step.mergeKey && step.at - top.at < MERGE_WINDOW_MS) {
    const merged = { ...step, undo: top.undo };
    return { past: [...stacks.past.slice(0, -1), merged], future: [] };
  }
  return { past: [...stacks.past, step].slice(-MAX_UNDO_STEPS), future: [] };
}

export function takeUndo(stacks: UndoStacks): { step: UndoStep | null; stacks: UndoStacks } {
  const step = stacks.past[stacks.past.length - 1];
  if (!step) return { step: null, stacks };
  return { step, stacks: { past: stacks.past.slice(0, -1), future: [...stacks.future, step] } };
}

export function takeRedo(stacks: UndoStacks): { step: UndoStep | null; stacks: UndoStacks } {
  const step = stacks.future[stacks.future.length - 1];
  if (!step) return { step: null, stacks };
  return { step, stacks: { past: [...stacks.past, step], future: stacks.future.slice(0, -1) } };
}
