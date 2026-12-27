import { MODELS, type ModelKind, type ModelSpec } from './pictureModels';

/**
 * Runs an image model on pictures, away from the page so scrolling stays smooth.
 * The library and the model are fetched only when this worker is told to load, and the browser keeps them.
 */
const LIBRARY = 'https://cdn.jsdelivr.net/npm/@huggingface/transformers@4.3.2';

type Model = (input: Record<string, unknown>) => Promise<Record<string, { data: ArrayLike<number> }>>;
type Device = 'webgpu' | 'wasm';

/** The little that is used of Transformers.js, which is not a dependency of the app. */
interface Library {
  env: { backends: { onnx: { wasm: { numThreads: number } } } };
  Tensor: new (type: 'float32', data: Float32Array, dims: number[]) => unknown;
}
type Loaders = Record<ModelSpec['loader'], { from_pretrained(id: string, options: Record<string, unknown>): Promise<Model> }>;

export type PictureRequest = { load: Device; kind: ModelKind } | { id: number; url: string };
export type PictureReply =
  | { loaded: true }
  | { loadError: string }
  | { percent: number }
  | { id: number; numbers?: Float32Array };

let library: Library;
let model: Model;
let spec: ModelSpec;
/** The model takes one picture at a time. */
let turn: Promise<unknown> = Promise.resolve();

const say = (reply: PictureReply) => self.postMessage(reply);

/** Hosts that do not let this page read their pictures. Reddit's refuses pages on "localhost", for one. */
const closedHosts = new Set<string>();

/** Browsers open only six connections to the app's server, and videos need some of them. */
const SERVER_AT_ONCE = 4;
let atServer = 0;
const inLine: Array<() => void> = [];

async function throughServer<T>(work: () => Promise<T>): Promise<T> {
  if (atServer >= SERVER_AT_ONCE) await new Promise<void>((go) => inLine.push(go));
  else atServer += 1;
  try {
    return await work();
  } finally {
    // The place goes straight to the next in line
    const next = inLine.shift();
    if (next) next();
    else atServer -= 1;
  }
}

/** Waiting for a free connection counts as well, and a page that is still loading keeps them all busy. */
const PATIENCE_MS = { direct: 8000, server: 25_000 };

async function fetchPicture(url: string): Promise<Blob> {
  const ask = async (from: string, patience: number) => {
    const res = await fetch(from, { referrerPolicy: 'no-referrer', signal: AbortSignal.timeout(patience) });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    return res.blob();
  };
  const { host, origin } = new URL(url, self.location.origin);
  if (origin === self.location.origin) return throughServer(() => ask(url, PATIENCE_MS.server));
  if (!closedHosts.has(host)) {
    try {
      return await ask(url, PATIENCE_MS.direct);
    } catch (e) {
      // Only a refusal is a TypeError. A picture that is gone or slow is no better by another way
      if (!(e instanceof TypeError)) throw e;
      closedHosts.add(host);
    }
  }
  // The app's own server may fetch it, from the same hosts that it downloads from
  return throughServer(() => ask(`/api/download-media?url=${encodeURIComponent(url)}`, PATIENCE_MS.server));
}

/** The picture as the model wants it: red, then green, then blue. */
async function toPixels(picture: ImageBitmapSource): Promise<Float32Array> {
  const { size, crop, mean, spread } = spec;
  const bitmap = await createImageBitmap(picture);
  const fit = crop ? Math.max : Math.min;
  const scale = fit(size / bitmap.width, size / bitmap.height);
  const canvas = new OffscreenCanvas(size, size).getContext('2d', { willReadFrequently: true })!;
  canvas.fillStyle = '#fff';
  canvas.fillRect(0, 0, size, size);
  canvas.imageSmoothingQuality = 'high';
  const [w, h] = [bitmap.width * scale, bitmap.height * scale];
  canvas.drawImage(bitmap, (size - w) / 2, (size - h) / 2, w, h);
  bitmap.close();
  const { data } = canvas.getImageData(0, 0, size, size);
  const count = size * size;
  const out = new Float32Array(3 * count);
  for (let i = 0; i < count; i += 1) {
    for (let c = 0; c < 3; c += 1) out[c * count + i] = (data[i * 4 + c] / 255 - mean[c]) / spread[c];
  }
  return out;
}

async function toNumbers(pixels: Float32Array): Promise<Float32Array> {
  const { input, output, size } = spec;
  const answer = await model({ [input]: new library.Tensor('float32', pixels, [1, 3, size, size]) });
  const numbers = Float32Array.from((output ? answer[output] : Object.values(answer)[0]).data);
  if (!numbers.some((n) => n !== 0) || !numbers.every(Number.isFinite)) throw new Error('The model gave no usable answer.');
  return numbers;
}

async function load(kind: ModelKind, device: Device): Promise<void> {
  spec = MODELS[kind];
  const loaded = (await import(/* @vite-ignore */ LIBRARY)) as Library & Loaders;
  library = loaded;
  library.env.backends.onnx.wasm.numThreads = 1;
  let said = -1;
  model = await loaded[spec.loader].from_pretrained(spec.id, {
    revision: spec.revision,
    dtype: spec.dtype,
    device,
    ...spec.place,
    progress_callback: (p: { status?: string; file?: string; progress?: number }) => {
      const percent = Math.floor(p.progress ?? 0);
      if (p.status !== 'progress' || !p.file?.endsWith('.onnx') || percent <= said) return;
      said = percent;
      say({ percent });
    },
  });
  // The first picture is slow and shows whether the graphics chip can do it at all
  const canvas = new OffscreenCanvas(spec.size, spec.size);
  canvas.getContext('2d')!.fillRect(20, 20, 90, 90);
  await toNumbers(await toPixels(canvas.transferToImageBitmap()));
}

self.onmessage = async ({ data }: MessageEvent<PictureRequest>) => {
  if ('load' in data) {
    await load(data.kind, data.load).then(
      () => say({ loaded: true }),
      (e: unknown) => say({ loadError: e instanceof Error ? e.message : String(e) }),
    );
    return;
  }
  try {
    const pixels = await toPixels(await fetchPicture(data.url));
    const mine = turn.then(() => toNumbers(pixels));
    turn = mine.catch(() => {});
    say({ id: data.id, numbers: await mine });
  } catch {
    say({ id: data.id });
  }
};
