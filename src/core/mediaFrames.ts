import { evaluateVisualSafety, type VisualSafetyThresholds, type VisualSafetyVerdict, DEFAULT_VISUAL_SAFETY_THRESHOLDS } from './contentSafety';

/**
 * Multi-frame video and multi-page gallery reading helpers (Phase 5).
 *
 * Rules:
 * - Videos: sample 4 evenly spaced timestamps (15%, 38%, 62%, 85% of duration).
 * - Galleries: sample up to MAX_GALLERY_PAGES evenly spaced pages.
 * - Combine across frames/pages:
 *   - Tag probabilities: MAX score per tag across frames.
 *   - Picture embeddings: ELEMENT-WISE AVERAGE, then L2-normalize.
 *   - Underage/safety check: BLOCK if ANY frame fails or triggers underage/real-gore!
 */

export const VIDEO_FRAME_FRACTIONS = [0.15, 0.38, 0.62, 0.85] as const;
export const MAX_GALLERY_PAGES = 6;

export interface FrameEvaluation {
  /** Tag probability vector (0..1) or raw logits if same scale across frames. */
  scores?: Float32Array;
  /** L2-normalized or raw picture embedding vector. */
  embedding?: Float32Array;
  /** Raw underage tag scores BEFORE any cleanup. Null if safety check failed on this frame. */
  underageScores: Record<string, number> | null;
  /** Optional NSFL score (0..1) from gore classifier. */
  nsflScore?: number | null;
}

export interface CombinedMediaResult {
  scores?: Float32Array;
  embedding?: Float32Array;
  verdict: VisualSafetyVerdict;
  frameCount: number;
}

/** Computes evenly spaced seek timestamps (in seconds) for a video of `durationSec`. */
export function pickVideoFrameTimes(durationSec: number, count = 4): number[] {
  if (!Number.isFinite(durationSec) || durationSec <= 0.2) return [0];
  if (count === 4) {
    return VIDEO_FRAME_FRACTIONS.map((f) => Number((durationSec * f).toFixed(3)));
  }
  const n = Math.max(1, Math.min(8, Math.floor(count)));
  const out: number[] = [];
  for (let i = 0; i < n; i += 1) {
    const frac = (i + 0.5) / n;
    out.push(Number((durationSec * frac).toFixed(3)));
  }
  return out;
}

/** Picks up to `cap` evenly spaced gallery page URLs (always keeping first and last when capped). */
export function pickGallerySampleUrls(urls: readonly string[], cap = MAX_GALLERY_PAGES): string[] {
  const clean = urls.filter((u) => Boolean(u && /^(https?:|\/|blob:)/.test(u)));
  if (clean.length <= cap) return clean;
  if (cap <= 1) return clean.slice(0, 1);
  const out: string[] = [];
  for (let i = 0; i < cap; i += 1) {
    const idx = Math.round((i * (clean.length - 1)) / (cap - 1));
    const url = clean[idx];
    if (!out.includes(url)) out.push(url);
  }
  return out;
}

/**
 * Combines tag scores (element-wise max), embeddings (normalized average), and safety verdicts
 * across multiple frames or gallery pages.
 *
 * Strict rule: if ANY frame fails or triggers a block, the entire combined result is BLOCKED.
 */
export function combineFrameEvaluations(
  frames: readonly FrameEvaluation[],
  options: {
    confirmedDrawnOr3D: boolean;
    requireVerified: boolean;
    thresholds?: VisualSafetyThresholds;
  },
): CombinedMediaResult {
  const thresholds = options.thresholds ?? DEFAULT_VISUAL_SAFETY_THRESHOLDS;

  if (frames.length === 0) {
    return {
      frameCount: 0,
      verdict: {
        allowed: !options.requireVerified,
        reason: options.requireVerified ? 'check-failed' : undefined,
        addGoreTag: false,
      },
    };
  }

  let addGoreTag = false;
  for (const frame of frames) {
    const v = evaluateVisualSafety(
      {
        underageScores: frame.underageScores,
        nsflScore: frame.nsflScore,
        confirmedDrawnOr3D: options.confirmedDrawnOr3D,
        requireVerified: options.requireVerified,
      },
      thresholds,
    );
    if (!v.allowed) {
      // ANY failing or unsafe frame immediately blocks the whole video/gallery
      return {
        frameCount: frames.length,
        verdict: v,
      };
    }
    if (v.addGoreTag) addGoreTag = true;
  }

  // Max score per tag across frames
  let scores: Float32Array | undefined;
  for (const frame of frames) {
    if (!frame.scores) continue;
    if (!scores) {
      scores = new Float32Array(frame.scores);
    } else if (frame.scores.length === scores.length) {
      for (let i = 0; i < scores.length; i += 1) {
        if (frame.scores[i] > scores[i]) scores[i] = frame.scores[i];
      }
    }
  }

  // Average embeddings across frames, then L2-normalize
  let embedding: Float32Array | undefined;
  let embCount = 0;
  for (const frame of frames) {
    if (!frame.embedding) continue;
    if (!embedding) {
      embedding = new Float32Array(frame.embedding);
      embCount = 1;
    } else if (frame.embedding.length === embedding.length) {
      for (let i = 0; i < embedding.length; i += 1) {
        embedding[i] += frame.embedding[i];
      }
      embCount += 1;
    }
  }
  if (embedding && embCount > 0) {
    let normSq = 0;
    for (let i = 0; i < embedding.length; i += 1) {
      embedding[i] /= embCount;
      normSq += embedding[i] * embedding[i];
    }
    const norm = Math.sqrt(normSq);
    if (norm > 0) {
      for (let i = 0; i < embedding.length; i += 1) {
        embedding[i] /= norm;
      }
    }
  }

  return {
    scores,
    embedding,
    verdict: { allowed: true, addGoreTag },
    frameCount: frames.length,
  };
}
