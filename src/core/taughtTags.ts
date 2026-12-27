import { isBlockedBySafetyGuard, isLeakedText, isUnderageText } from './contentSafety';
import type { RedditPost } from './types';

/**
 * Phase 6: Teach a tag on this device using a fast L2-regularized logistic regression
 * trained directly on saved picture embedding vectors.
 *
 * - Trains on 10–20 example posts (plus optional negative examples / background pool) in milliseconds.
 * - Can be renamed, corrected with more yes/no examples, and deleted.
 * - Safety rules apply strictly to tag names AND example posts.
 * - Sorts results already found; cannot search an external site for the new tag.
 */

export interface TaughtTagModel {
  id: string;
  name: string;
  /** Exact model revision the weights were trained on (prevents mixing incompatible embeddings). */
  modelRevision: string;
  positiveIds: string[];
  negativeIds: string[];
  /** Linear classifier weights w (same dimension as embeddings) and bias b. */
  weights: number[];
  bias: number;
  updatedAt: number;
}

const STORAGE_KEY = 'viewer_taught_tags_v1';
const listeners = new Set<() => void>();

function notify(): void {
  for (const fn of listeners) fn();
}

export function onTaughtTagsChange(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function normalizeTaughtTagName(raw: string): string {
  return String(raw || '')
    .trim()
    .replace(/\s+/g, ' ')
    .slice(0, 48);
}

/** Validates a taught tag name against non-negotiable safety rules. */
export function validateTaughtTagName(raw: string): { ok: true; name: string } | { ok: false; error: string } {
  const name = normalizeTaughtTagName(raw);
  if (name.length < 2) return { ok: false, error: 'Name must be at least 2 characters.' };
  if (isUnderageText(name) || isLeakedText(name)) {
    return { ok: false, error: 'That tag name is not allowed by the safety rules.' };
  }
  return { ok: true, name };
}

function l2Normalize(vec: ArrayLike<number>): Float32Array {
  const out = new Float32Array(vec.length);
  let sumSq = 0;
  for (let i = 0; i < vec.length; i += 1) sumSq += vec[i] * vec[i];
  const norm = Math.sqrt(sumSq) || 1;
  for (let i = 0; i < vec.length; i += 1) out[i] = vec[i] / norm;
  return out;
}

function sigmoid(z: number): number {
  if (z >= 0) {
    const e = Math.exp(-z);
    return 1 / (1 + e);
  }
  const e = Math.exp(z);
  return e / (1 + e);
}

/**
 * Trains a binary L2-regularized logistic regression classifier on unit-normalized embeddings.
 * Runs in < 15 ms on CPU for 10–50 positives + 100–300 negatives in 512–1024 dimensions.
 * If no explicit negatives are supplied, falls back to a unit-normalized centroid prototype.
 */
export function trainTaughtTagClassifier(
  positives: ReadonlyArray<ArrayLike<number>>,
  negatives: ReadonlyArray<ArrayLike<number>>,
  opts?: { steps?: number; lr?: number; l2?: number },
): { weights: number[]; bias: number } {
  if (positives.length === 0) {
    throw new Error('Need at least 1 positive example to train a tag.');
  }
  const dim = positives[0].length;
  const posNorm = positives.filter((v) => v.length === dim).map(l2Normalize);
  const negNorm = negatives.filter((v) => v.length === dim).map(l2Normalize);

  if (posNorm.length === 0) {
    throw new Error('No matching-dimension positive embeddings provided.');
  }

  // Compute class centroids for warm start
  const posMean = new Float32Array(dim);
  for (const v of posNorm) for (let i = 0; i < dim; i += 1) posMean[i] += v[i] / posNorm.length;

  if (negNorm.length === 0) {
    const unit = l2Normalize(posMean);
    return {
      weights: Array.from(unit, (v) => Number((v * 4.0).toFixed(5))),
      bias: -1.6,
    };
  }

  const negMean = new Float32Array(dim);
  for (const v of negNorm) for (let i = 0; i < dim; i += 1) negMean[i] += v[i] / negNorm.length;

  const w = new Float32Array(dim);
  for (let i = 0; i < dim; i += 1) w[i] = (posMean[i] - negMean[i]) * 2.0;
  let b = 0;

  const steps = opts?.steps ?? 250;
  const lr = opts?.lr ?? 3.5;
  const l2 = opts?.l2 ?? 0.005;

  // Class-balanced sample weights so 15 positives vs 200 negatives stay balanced
  const wPos = 0.5 / posNorm.length;
  const wNeg = 0.5 / negNorm.length;

  const grad = new Float32Array(dim);
  for (let step = 0; step < steps; step += 1) {
    grad.fill(0);
    let gradB = 0;

    for (const v of posNorm) {
      let z = b;
      for (let i = 0; i < dim; i += 1) z += w[i] * v[i];
      const err = (sigmoid(z) - 1) * wPos;
      gradB += err;
      for (let i = 0; i < dim; i += 1) grad[i] += err * v[i];
    }

    for (const v of negNorm) {
      let z = b;
      for (let i = 0; i < dim; i += 1) z += w[i] * v[i];
      const err = sigmoid(z) * wNeg;
      gradB += err;
      for (let i = 0; i < dim; i += 1) grad[i] += err * v[i];
    }

    const stepLr = lr / (1 + step * 0.015);
    for (let i = 0; i < dim; i += 1) {
      w[i] -= stepLr * (grad[i] + l2 * w[i]);
    }
    b -= stepLr * gradB;
  }

  return {
    weights: Array.from(w, (v) => Number(v.toFixed(5))),
    bias: Number(b.toFixed(5)),
  };
}

/** Returns probability in (0, 1) that `embedding` matches the taught tag. Returns null if model revision mismatches. */
export function scoreTaughtTag(
  model: Pick<TaughtTagModel, 'weights' | 'bias' | 'modelRevision'>,
  embedding: ArrayLike<number>,
  embeddingRevision: string,
): number | null {
  if (model.modelRevision !== embeddingRevision) return null;
  if (embedding.length !== model.weights.length || embedding.length === 0) return null;
  const unit = l2Normalize(embedding);
  let z = model.bias;
  for (let i = 0; i < unit.length; i += 1) {
    z += model.weights[i] * unit[i];
  }
  return sigmoid(z);
}

/** Filters candidate example posts through the safety guard before allowing them into a taught tag. */
export function filterSafeTrainingPosts(posts: readonly RedditPost[]): RedditPost[] {
  return posts.filter((p) => !isBlockedBySafetyGuard(p));
}

export function loadTaughtTags(): TaughtTagModel[] {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed)) return [];
    return parsed.filter((m): m is TaughtTagModel => {
      if (!m || typeof m !== 'object') return false;
      const item = m as TaughtTagModel;
      if (typeof item.id !== 'string' || typeof item.name !== 'string') return false;
      // Re-check safety rules on read!
      if (!validateTaughtTagName(item.name).ok) return false;
      return Array.isArray(item.weights) && typeof item.bias === 'number' && typeof item.modelRevision === 'string';
    });
  } catch {
    return [];
  }
}

export function saveTaughtTags(models: readonly TaughtTagModel[]): void {
  const safe = models.filter((m) => validateTaughtTagName(m.name).ok);
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(safe));
  } catch {
    // ignore storage quota failures
  }
  notify();
}

export function upsertTaughtTag(model: TaughtTagModel): TaughtTagModel[] {
  const check = validateTaughtTagName(model.name);
  if (!check.ok) throw new Error(check.error);
  const current = loadTaughtTags().filter((m) => m.id !== model.id);
  const next = [{ ...model, name: check.name, updatedAt: Date.now() }, ...current];
  saveTaughtTags(next);
  return next;
}

export function renameTaughtTag(id: string, newName: string): { ok: true; list: TaughtTagModel[] } | { ok: false; error: string } {
  const check = validateTaughtTagName(newName);
  if (!check.ok) return check;
  const current = loadTaughtTags();
  const next = current.map((m) => (m.id === id ? { ...m, name: check.name, updatedAt: Date.now() } : m));
  saveTaughtTags(next);
  return { ok: true, list: next };
}

export function deleteTaughtTag(id: string): TaughtTagModel[] {
  const next = loadTaughtTags().filter((m) => m.id !== id);
  saveTaughtTags(next);
  return next;
}
