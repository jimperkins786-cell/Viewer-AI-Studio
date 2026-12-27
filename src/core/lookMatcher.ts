import { closestLooks, lookPictureUrl } from './lookMatch';
import { personalIndex } from './personalIndex';
import { registerModelSlot, releaseOtherBigModels } from './pictureCoordinator';
import { canUseGraphicsChip, deleteModelFiles, modelIsOn, pictureModelsSupported, setModelOn, startModel } from './pictureHelpers';
import { MODELS } from './pictureModels';
import type { PictureReply, PictureRequest } from './pictureWorker';
import type { RedditPost } from './types';

export const ACTIVE_EMBEDDING_REVISION = `${MODELS.looks.id}@${MODELS.looks.revision}`;

const IDLE_MS = 3 * 60_000;
const KEEP_VECTORS = 3000;
/** New pictures at once: about three seconds of work on the graphics chip, and ten without it. */
const BATCH = { chip: 80, processor: 20 };
/** Pictures on their way per worker, so the model does not wait for the network. */
const AT_ONCE = 12;

export type LookStatus = 'off' | 'idle' | 'loading' | 'ready' | 'failed';

interface Helper {
  worker: Worker;
  busy: number;
}
interface Job {
  url: string;
  done: (vector: Float32Array | null) => void;
}

const vectors = new Map<string, Float32Array>();
const waiting = new Map<string, Promise<Float32Array | null>>();
const listeners = new Set<() => void>();
let queue: Job[] = [];
let helpers: Helper[] = [];
let engine: Promise<boolean> | null = null;
let onGraphicsChip = false;
let idleTimer: ReturnType<typeof setTimeout> | null = null;
/** Goes up when everything is stopped, so a load that was under way knows it is no longer wanted. */
let round = 0;
let nextId = 1;
const open = new Map<number, Job>();

let status: LookStatus = modelIsOn('looks') ? 'idle' : 'off';

function setStatus(next: LookStatus): void {
  if (status === next) return;
  status = next;
  for (const listener of listeners) listener();
}

export const lookStatus = (): LookStatus => status;
export const lookMatchingOn = (): boolean => status !== 'off';

export function onLookStatus(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

function stop(): void {
  round += 1;
  for (const { worker } of helpers) worker.terminate();
  helpers = [];
  engine = null;
  if (idleTimer) clearTimeout(idleTimer);
  idleTimer = null;
  for (const job of [...queue, ...open.values()]) job.done(null);
  queue = [];
  open.clear();
  if (status === 'ready') setStatus('idle');
}

registerModelSlot('looks', stop);

/** The model holds a good deal of memory, so it goes when nobody has needed it for a while. */
function restIdleTimer(): void {
  if (idleTimer) clearTimeout(idleTimer);
  idleTimer = setTimeout(() => {
    if (helpers.some((h) => h.busy > 0) || queue.length > 0) return restIdleTimer();
    stop();
  }, IDLE_MS);
}

const startWorker = (device: 'webgpu' | 'wasm'): Promise<Helper> =>
  startModel('looks', device).then((worker) => ({ worker, busy: 0 }));

function load(): Promise<boolean> {
  if (engine) return engine;
  releaseOtherBigModels('looks');
  const mine = round;
  setStatus('loading');
  engine = (async () => {
    let started: Helper[] = [];
    let chip = false;
    try {
      if (await canUseGraphicsChip('looks')) {
        started = await startWorker('webgpu').then((h) => [h], () => []);
        chip = started.length > 0;
      }
      if (!chip) {
        started = [await startWorker('wasm')];
        await startWorker('wasm').then((h) => started.push(h), () => {});
      }
    } catch (e) {
      if (mine === round) {
        console.warn('Match by looks could not start:', e);
        engine = null;
        setStatus('failed');
      }
      return false;
    }
    if (mine !== round) {
      for (const { worker } of started) worker.terminate();
      return false;
    }
    onGraphicsChip = chip;
    helpers = started;
    for (const helper of started) listen(helper);
    setStatus('ready');
    restIdleTimer();
    return true;
  })();
  return engine;
}

function listen(helper: Helper): void {
  helper.worker.onmessage = ({ data }: MessageEvent<PictureReply>) => {
    if (!('id' in data)) return;
    helper.busy -= 1;
    open.get(data.id)?.done(data.numbers || null);
    open.delete(data.id);
    feed();
  };
}

function feed(): void {
  for (const helper of helpers) {
    while (helper.busy < AT_ONCE && queue.length > 0) {
      const job = queue.shift()!;
      const id = nextId++;
      open.set(id, job);
      helper.busy += 1;
      helper.worker.postMessage({ id, url: job.url } satisfies PictureRequest);
    }
  }
}

function vectorOf(url: string): Promise<Float32Array | null> {
  const known = vectors.get(url);
  if (known) return Promise.resolve(known);
  const asked = waiting.get(url);
  if (asked) return asked;
  const answer = new Promise<Float32Array | null>((done) => queue.push({ url, done })).then((vector) => {
    waiting.delete(url);
    if (vector) {
      vectors.set(url, vector);
      if (vectors.size > KEEP_VECTORS) vectors.delete(vectors.keys().next().value as string);
    }
    return vector;
  });
  waiting.set(url, answer);
  return answer;
}

/** Returns already-cached embeddings for `posts` (from memory or personal index), with zero inference. */
export function knownPostEmbeddings(posts: readonly RedditPost[]): Map<string, Float32Array> {
  const out = new Map<string, Float32Array>();
  for (const post of posts) {
    const url = lookPictureUrl(post);
    const inMem = url ? vectors.get(url) : undefined;
    if (inMem) {
      out.set(post.fullName, inMem);
      continue;
    }
    const indexed = personalIndex.getEmbedding(post.fullName, ACTIVE_EMBEDDING_REVISION);
    if (indexed) {
      out.set(post.fullName, indexed);
      if (url) vectors.set(url, indexed);
    }
  }
  return out;
}

/** Computes MobileCLIP S2 embeddings for a set of posts (used by Teach a tag and near-duplicate checks). */
export async function computePostEmbeddings(posts: readonly RedditPost[]): Promise<Map<string, Float32Array>> {
  const out = knownPostEmbeddings(posts);
  const missing = posts.filter((p) => !out.has(p.fullName) && Boolean(lookPictureUrl(p)));
  if (missing.length === 0 || !pictureModelsSupported()) return out;
  if (!(await load())) return out;
  restIdleTimer();
  const jobs = missing.map((p) => {
    const url = lookPictureUrl(p)!;
    return vectorOf(url).then((vec) => {
      if (vec) {
        out.set(p.fullName, vec);
        personalIndex.record(p, { embedding: vec, modelRevision: ACTIVE_EMBEDDING_REVISION });
      }
    });
  });
  feed();
  await Promise.all(jobs);
  return out;
}

/**
 * How close the pictures of these posts are to the starting posts, or null where a picture cannot be read.
 * Also stores computed embeddings in the personal index for instant local recall & near-duplicate removal.
 */
export async function compareLooks(seeds: RedditPost[], posts: RedditPost[]): Promise<Map<string, number | null>> {
  const out = new Map<string, number | null>();
  const seedUrls = seeds.map((seed) => lookPictureUrl(seed)).filter((u): u is string => Boolean(u));
  if (!lookMatchingOn() || seedUrls.length === 0 || posts.length === 0 || !(await load())) return out;
  restIdleTimer();
  const seedJobs = seedUrls.map(vectorOf);
  let room = onGraphicsChip ? BATCH.chip : BATCH.processor;
  const batch: RedditPost[] = [];
  const jobs: Array<Promise<Float32Array | null>> = [];
  for (const post of posts) {
    const url = lookPictureUrl(post);
    const indexed = !vectors.has(url || '') ? personalIndex.getEmbedding(post.fullName, ACTIVE_EMBEDDING_REVISION) : null;
    if (indexed && url) vectors.set(url, indexed);
    if (url && !vectors.has(url) && room-- <= 0) continue;
    batch.push(post);
    jobs.push(url ? vectorOf(url) : Promise.resolve(null));
  }
  feed();
  const seedVectors = (await Promise.all(seedJobs)).filter((v): v is Float32Array => Boolean(v));
  const found = await Promise.all(jobs);
  if (helpers.length > 0 && seedVectors.length === 0 && !found.some(Boolean)) {
    stop();
  }
  if (seedVectors.length === 0) return out;

  // Record vectors into personal index for fast future recall & near-duplicate detection
  seeds.forEach((s, i) => {
    const sv = seedVectors[i];
    if (sv) personalIndex.record(s, { embedding: sv, modelRevision: ACTIVE_EMBEDDING_REVISION });
  });
  found.forEach((vec, i) => {
    if (vec) personalIndex.record(batch[i], { embedding: vec, modelRevision: ACTIVE_EMBEDDING_REVISION });
  });

  closestLooks(seedVectors, found).forEach((closeness, i) => out.set(batch[i].fullName, closeness));
  return out;
}

/** Turning it on fetches the model if not already cached; turning it off keeps the cached file unless deleteFiles is set. */
export async function setLookMatching(on: boolean, opts?: { deleteFiles?: boolean }): Promise<void> {
  if (on && !pictureModelsSupported()) return;
  setModelOn('looks', on);
  if (on) {
    await load();
    return;
  }
  stop();
  vectors.clear();
  setStatus('off');
  if (opts?.deleteFiles) {
    await deleteModelFiles(['looks']);
  }
}

/** Turns off Match by looks and deletes its downloaded model files (~76 MB) from the browser cache. */
export async function deleteLookMatchingModel(): Promise<void> {
  await setLookMatching(false, { deleteFiles: true });
}
