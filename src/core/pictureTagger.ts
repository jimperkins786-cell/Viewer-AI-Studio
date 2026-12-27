import { isConfirmedDrawnOr3D } from './contentSafety';
import { lookPictureUrl } from './lookMatch';
import { combineFrameEvaluations, type FrameEvaluation } from './mediaFrames';
import { personalIndex } from './personalIndex';
import { registerModelSlot, withExclusiveBigModel } from './pictureCoordinator';
import { canUseGraphicsChip, deleteModelFiles, modelIsOn, pictureModelsSupported, setModelOn, startModel } from './pictureHelpers';
import { MODELS, type ModelKind } from './pictureModels';
import { extractWdUnderageScores, readWdTags, WD_UNDERAGE_THRESHOLD, type WdTaggingResult } from './pictureTags';
import type { PictureReply, PictureRequest } from './pictureWorker';
import type { RedditPost } from './types';
import { samplePostVisuals } from './videoFrameReader';

/** Pictures read for one seed tagging pass. */
const MOST_PICTURES = 3;
const GIVE_UP_MS = 60_000;
export const WD_EMBEDDING_REVISION = `${MODELS.tags.id}@${MODELS.tags.revision}`;

export type TagStatus = { state: 'off' | 'on' | 'failed' } | { state: 'loading'; percent: number };

export interface CachedPostAnalysis {
  tags: string[];
  extremeTags: string[];
  allowed: boolean;
  embedding?: Float32Array;
}

/** Post key -> cached analysis result (tags, safety verdict, embedding). */
const analysisByKey = new Map<string, CachedPostAnalysis>();
const listeners = new Set<() => void>();
let status: TagStatus = { state: modelIsOn('tags') ? 'on' : 'off' };
let tagWorker: Worker | null = null;
let goreWorker: Worker | null = null;
/** Incremented when turned off so in-flight work stops cleanly. */
let round = 0;

function setStatus(next: TagStatus): void {
  status = next;
  for (const listener of listeners) listener();
}

export const tagStatus = (): TagStatus => status;
export const pictureTaggingOn = (): boolean => status.state !== 'off';

export function onTagStatus(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

const postKeyOf = (post: RedditPost) => post.fullName || lookPictureUrl(post, MODELS.tags.size) || '';

function stopWorkers(): void {
  tagWorker?.terminate();
  tagWorker = null;
  goreWorker?.terminate();
  goreWorker = null;
}

registerModelSlot('tagger', stopWorkers);

async function startKind(kind: ModelKind, mine: number): Promise<Worker> {
  const onPercent = (percent: number) => {
    if (kind === 'tags' && mine === round) setStatus({ state: 'loading', percent });
  };
  if (kind === 'tags') onPercent(0);
  try {
    const onChip = (await canUseGraphicsChip(kind))
      ? await startModel(kind, 'webgpu', onPercent).catch(() => null)
      : null;
    const started = onChip || (await startModel(kind, 'wasm', onPercent));
    if (mine !== round) {
      started.terminate();
      throw new Error('Turned off.');
    }
    if (kind === 'tags') {
      setStatus({ state: 'on' });
      tagWorker = started;
    } else if (kind === 'gore') {
      goreWorker = started;
    }
    return started;
  } catch (e) {
    if (kind === 'tags' && mine === round) {
      console.warn('Tags from the picture could not start:', e);
      setStatus({ state: 'failed' });
    }
    throw e;
  }
}

function askWorker(
  from: Worker,
  input: { url: string } | { blob: Blob },
): Promise<{ numbers: Float32Array; embedding?: Float32Array } | null> {
  return new Promise((resolve) => {
    const timer = setTimeout(resolve, GIVE_UP_MS, null);
    const done = (res: { numbers: Float32Array; embedding?: Float32Array } | null) => {
      clearTimeout(timer);
      resolve(res);
    };
    from.onerror = () => done(null);
    from.onmessage = ({ data }: MessageEvent<PictureReply>) => {
      if ('id' in data) {
        done(data.numbers ? { numbers: data.numbers, embedding: data.embedding } : null);
      }
    };
    const req: PictureRequest = 'blob' in input ? { id: 1, blob: input.blob } : { id: 1, url: input.url };
    from.postMessage(req);
  });
}

/** Runs one exclusive tagger batch (releasing other big models first, and terminating afterwards to save RAM). */
function inTurn<T>(work: () => Promise<T>): Promise<T> {
  return withExclusiveBigModel('tagger', () => work().finally(stopWorkers));
}

/** The tags of this post if its picture was read before (returns empty array if visually blocked). */
export function knownPictureTags(post: RedditPost): string[] | undefined {
  if (!pictureTaggingOn()) return undefined;
  const key = postKeyOf(post);
  const hit = key ? analysisByKey.get(key) : undefined;
  return hit ? (hit.allowed ? hit.tags : []) : undefined;
}

/** Whether a post has already been visually verified as safe (or explicitly blocked). */
export function knownVisualSafety(post: RedditPost): boolean | undefined {
  const key = postKeyOf(post);
  const hit = key ? analysisByKey.get(key) : undefined;
  return hit ? hit.allowed : undefined;
}

async function analyzeOnePost(
  post: RedditPost,
  wd: Worker,
  gore: Worker | null,
  opts: { allowVideoFrames: boolean; requireVerified: boolean; signal?: AbortSignal },
): Promise<CachedPostAnalysis> {
  const confirmedDrawn = isConfirmedDrawnOr3D(post);
  const sample = await samplePostVisuals(post, {
    allowVideoFrames: opts.allowVideoFrames,
    signal: opts.signal,
    targetSize: MODELS.tags.size,
  });

  const inputs: Array<{ url: string } | { blob: Blob }> = [
    ...sample.blobs.map((blob) => ({ blob })),
    ...sample.urls.map((url) => ({ url })),
  ];

  if (inputs.length === 0) {
    return { tags: [], extremeTags: [], allowed: !opts.requireVerified };
  }

  const frames: FrameEvaluation[] = [];
  for (const inp of inputs) {
    if (opts.signal?.aborted) {
      return { tags: [], extremeTags: [], allowed: !opts.requireVerified };
    }
    const wdAns = await askWorker(wd, inp);
    if (!wdAns) {
      frames.push({ underageScores: null });
      continue;
    }
    const underageScores = extractWdUnderageScores(wdAns.numbers);
    let nsflScore: number | null = null;
    if (gore) {
      const gAns = await askWorker(gore, inp);
      if (gAns && gAns.numbers.length >= 1) {
        nsflScore = gAns.numbers[0]; // [NSFL, NSFW, SFW] -> use only NSFL
      }
    }
    frames.push({
      scores: wdAns.numbers,
      embedding: wdAns.embedding,
      underageScores,
      nsflScore,
    });
  }

  const combined = combineFrameEvaluations(frames, {
    confirmedDrawnOr3D: confirmedDrawn,
    requireVerified: opts.requireVerified,
  });

  if (!combined.verdict.allowed || !combined.scores) {
    return { tags: [], extremeTags: [], allowed: false };
  }

  const parsed: WdTaggingResult = readWdTags(combined.scores, {
    confirmedDrawnOr3D: confirmedDrawn,
    requireVerified: opts.requireVerified,
    nsflScore: combined.verdict.addGoreTag ? 0.5 : null,
    underageThreshold: WD_UNDERAGE_THRESHOLD,
  });

  if (!parsed.verdict.allowed) {
    return { tags: [], extremeTags: [], allowed: false };
  }

  return {
    tags: parsed.tags,
    extremeTags: parsed.extremeTags,
    allowed: true,
    embedding: combined.embedding,
  };
}

/**
 * Reads the pictures (or 4 video frames / up to 6 gallery pages) of untagged seed posts.
 * Also runs the 24 MB gore classifier on real posts (blocks NSFL) and confirmed drawn/3D posts (gore helper).
 */
export async function tagPictures(posts: RedditPost[], wanted: () => boolean): Promise<void> {
  const unique = posts.filter((p) => postKeyOf(p)).slice(0, MOST_PICTURES);
  if (!pictureTaggingOn() || unique.every((p) => analysisByKey.has(postKeyOf(p)))) return;

  await inTurn(async () => {
    const open = unique.filter((p) => !analysisByKey.has(postKeyOf(p)));
    if (open.length === 0 || !pictureTaggingOn() || !wanted()) return;
    const mine = round;
    const controller = new AbortController();
    const wd = await startKind('tags', mine);
    const gore = await startKind('gore', mine).catch(() => null);

    for (const post of open) {
      if (mine !== round || !wanted()) {
        controller.abort();
        return;
      }
      const res = await analyzeOnePost(post, wd, gore, {
        allowVideoFrames: true,
        requireVerified: post.origin === 'rule34',
        signal: controller.signal,
      });
      if (mine !== round) return;
      analysisByKey.set(postKeyOf(post), res);
      if (res.allowed) {
        personalIndex.record(post, { tags: res.tags });
      }
    }
  }).catch(() => {});
}

/**
 * Phase 4 progressive safety verifier for new-source posts (Rule34.xxx).
 *
 * - Every post MUST pass the raw-score underage check BEFORE it is shown.
 * - If the check fails, times out, or cannot load, the post is NEVER passed to `onPassed` (fail closed!).
 * - Calls `onPassed(enrichedPost)` one by one as each post passes so the page does not wait for all of them.
 */
export async function verifySourcePostsProgressively(
  posts: RedditPost[],
  onPassed: (post: RedditPost) => void,
  wanted: () => boolean,
): Promise<void> {
  if (!pictureTaggingOn() || posts.length === 0) return;

  // Emit already-verified posts immediately
  const pending: RedditPost[] = [];
  for (const post of posts) {
    const key = postKeyOf(post);
    const cached = key ? analysisByKey.get(key) : undefined;
    if (cached) {
      if (cached.allowed) {
        onPassed(cached.extremeTags.length > 0 ? { ...post, pictureTags: [...(post.pictureTags || []), ...cached.extremeTags] } : post);
      }
    } else {
      pending.push(post);
    }
  }
  if (pending.length === 0 || !wanted()) return;

  await inTurn(async () => {
    if (!pictureTaggingOn() || !wanted()) return;
    const mine = round;
    const controller = new AbortController();
    let wd: Worker;
    try {
      wd = await startKind('tags', mine);
    } catch {
      // Fail closed: if safety model cannot load, show NO unverified source posts
      return;
    }
    const gore = await startKind('gore', mine).catch(() => null);

    for (const post of pending) {
      if (mine !== round || !wanted()) {
        controller.abort();
        return;
      }
      const res = await analyzeOnePost(post, wd, gore, {
        allowVideoFrames: false, // fast thumbnail check for candidate lists; seed videos read 4 frames
        requireVerified: true,
        signal: controller.signal,
      });
      if (mine !== round || !wanted()) return;
      analysisByKey.set(postKeyOf(post), res);
      if (res.allowed) {
        const enriched =
          res.extremeTags.length > 0
            ? { ...post, pictureTags: Array.from(new Set([...(post.pictureTags || []), ...res.extremeTags])) }
            : post;
        personalIndex.record(enriched, { tags: res.tags });
        onPassed(enriched);
      }
    }
  }).catch(() => {});
}

/** Turning it on fetches the WD ViT v3 tagger (+ 24 MB gore helper) if not already cached; turning it off keeps cached files unless deleteFiles is set. */
export async function setPictureTagging(on: boolean, opts?: { deleteFiles?: boolean }): Promise<void> {
  if (on && !pictureModelsSupported()) return;
  setModelOn('tags', on);
  setModelOn('gore', on);
  if (on) {
    setStatus({ state: 'loading', percent: 0 });
    await inTurn(async () => {
      const mine = round;
      await startKind('tags', mine);
      await startKind('gore', mine).catch(() => null);
    }).catch(() => {});
    return;
  }
  round += 1;
  stopWorkers();
  analysisByKey.clear();
  setStatus({ state: 'off' });
  if (opts?.deleteFiles) {
    await deleteModelFiles(['tags', 'gore']);
  }
}

/** Turns off picture tagging and deletes its downloaded model files (~403 MB) from the browser cache. */
export async function deletePictureTaggingModels(): Promise<void> {
  await setPictureTagging(false, { deleteFiles: true });
}
