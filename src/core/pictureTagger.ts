import { lookPictureUrl } from './lookMatch';
import { canUseGraphicsChip, deleteUnusedModels, modelIsOn, pictureModelsSupported, setModelOn, startModel } from './pictureHelpers';
import { MODELS } from './pictureModels';
import { readTags } from './pictureTags';
import type { PictureReply, PictureRequest } from './pictureWorker';
import type { RedditPost } from './types';

/** Pictures read for one page. Each takes about half a second. */
const MOST_PICTURES = 3;
const GIVE_UP_MS = 60_000;

export type TagStatus = { state: 'off' | 'on' | 'failed' } | { state: 'loading'; percent: number };

/** Picture -> its tags, as the same post is often started from again. */
const known = new Map<string, string[]>();
const listeners = new Set<() => void>();
let status: TagStatus = { state: modelIsOn('tags') ? 'on' : 'off' };
let worker: Worker | null = null;
/** One model at a time, as it takes a good deal of memory while it works. */
let turn: Promise<unknown> = Promise.resolve();
/** Goes up when it is turned off, so work that was under way knows it is no longer wanted. */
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

const pictureOf = (post: RedditPost) => lookPictureUrl(post, MODELS.tags.size);

function stop(): void {
  worker?.terminate();
  worker = null;
}

async function start(): Promise<Worker> {
  const mine = round;
  const onPercent = (percent: number) => {
    if (mine === round) setStatus({ state: 'loading', percent });
  };
  onPercent(0);
  try {
    const onChip = (await canUseGraphicsChip('tags')) ? await startModel('tags', 'webgpu', onPercent).catch(() => null) : null;
    const started = onChip || (await startModel('tags', 'wasm', onPercent));
    if (mine !== round) {
      started.terminate();
      throw new Error('Turned off.');
    }
    setStatus({ state: 'on' });
    worker = started;
    return started;
  } catch (e) {
    if (mine === round) {
      console.warn('Tags from the picture could not start:', e);
      setStatus({ state: 'failed' });
    }
    throw e;
  }
}

function ask(from: Worker, url: string): Promise<Float32Array | null> {
  return new Promise((resolve) => {
    const timer = setTimeout(resolve, GIVE_UP_MS, null);
    const done = (numbers: Float32Array | null) => {
      clearTimeout(timer);
      resolve(numbers);
    };
    from.onerror = () => done(null);
    from.onmessage = ({ data }: MessageEvent<PictureReply>) => {
      if ('id' in data) done(data.numbers || null);
    };
    from.postMessage({ id: 1, url } satisfies PictureRequest);
  });
}

/** One after the other. The model leaves the memory again after each. */
function inTurn<T>(work: () => Promise<T>): Promise<T> {
  const mine = turn.then(work).finally(stop);
  turn = mine.catch(() => {});
  return mine;
}

/** The tags of this post if its picture was read before. */
export function knownPictureTags(post: RedditPost): string[] | undefined {
  const url = pictureTaggingOn() ? pictureOf(post) : undefined;
  return url ? known.get(url) : undefined;
}

/** Reads the pictures of these posts. `wanted` is asked again before the model is loaded. */
export async function tagPictures(posts: RedditPost[], wanted: () => boolean): Promise<void> {
  const urls = [...new Set(posts.map(pictureOf))].filter((u): u is string => Boolean(u)).slice(0, MOST_PICTURES);
  if (!pictureTaggingOn() || urls.every((u) => known.has(u))) return;
  await inTurn(async () => {
    const open = urls.filter((u) => !known.has(u));
    if (open.length === 0 || !pictureTaggingOn() || !wanted()) return;
    const mine = round;
    const from = await start();
    for (const url of open) {
      const ratings = await ask(from, url);
      if (mine !== round) return;
      if (ratings) known.set(url, readTags(ratings));
    }
  }).catch(() => {});
}

/** Turning it on fetches the model right away, turning it off deletes it again. */
export async function setPictureTagging(on: boolean): Promise<void> {
  if (on && !pictureModelsSupported()) return;
  setModelOn('tags', on);
  if (on) {
    setStatus({ state: 'loading', percent: 0 });
    await inTurn(start).catch(() => {});
    return;
  }
  round += 1;
  stop();
  known.clear();
  setStatus({ state: 'off' });
  await deleteUnusedModels();
}
