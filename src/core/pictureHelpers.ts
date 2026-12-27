import { isNativeCapacitor } from './apiClient';
import { MODELS, type ModelKind } from './pictureModels';
import type { PictureReply, PictureRequest } from './pictureWorker';

/** Only for this computer: a phone that syncs with it must not start downloading a model. */
const ON_KEYS: Record<ModelKind, string> = {
  looks: 'viewer_match_by_looks',
  tags: 'viewer_tag_by_picture',
  gore: 'viewer_gore_safety_check',
};
/** Where Transformers.js keeps the models and its engine. */
export const MODEL_CACHE = 'transformers-cache';

export function pictureModelsSupported(): boolean {
  if (typeof window === 'undefined' || !window.isSecureContext || isNativeCapacitor()) return false;
  if (/Android|iPhone|iPad|Mobile/i.test(navigator.userAgent)) return false;
  return typeof Worker !== 'undefined' && typeof OffscreenCanvas !== 'undefined' && typeof WebAssembly !== 'undefined';
}

export function modelIsOn(kind: ModelKind): boolean {
  try {
    if (!pictureModelsSupported()) return false;
    // The tiny 24 MB gore safety classifier stays paired with picture tagging unless explicitly disabled
    if (kind === 'gore') {
      return localStorage.getItem(ON_KEYS.tags) === '1' || localStorage.getItem(ON_KEYS.gore) === '1';
    }
    return localStorage.getItem(ON_KEYS[kind]) === '1';
  } catch {
    return false;
  }
}

export function setModelOn(kind: ModelKind, on: boolean): void {
  try {
    if (on) localStorage.setItem(ON_KEYS[kind], '1');
    else localStorage.removeItem(ON_KEYS[kind]);
  } catch {
    // Then it lasts until the app is closed
  }
}

/** Checks whether the model files for `kind` are already stored in the browser cache. */
export async function isModelCached(kind: ModelKind): Promise<boolean> {
  try {
    if (typeof caches === 'undefined') return false;
    const hasCache = await caches.has(MODEL_CACHE);
    if (!hasCache) return false;
    const cache = await caches.open(MODEL_CACHE);
    const needle = `/${MODELS[kind].id}/`;
    for (const { url } of await cache.keys()) {
      if (url.includes(needle)) return true;
    }
    return false;
  } catch {
    return false;
  }
}

/** Deletes cached files for specific model kinds only. Removes the whole cache only when no models remain. */
export async function deleteModelFiles(kinds: ModelKind[]): Promise<void> {
  if (kinds.length === 0) return;
  try {
    if (typeof caches === 'undefined') return;
    const hasCache = await caches.has(MODEL_CACHE);
    if (!hasCache) return;
    const cache = await caches.open(MODEL_CACHE);
    const needles = kinds.map((k) => `/${MODELS[k].id}/`);
    let remainingModelFiles = 0;
    for (const req of await cache.keys()) {
      const url = req.url;
      if (needles.some((needle) => url.includes(needle))) {
        await cache.delete(req);
      } else if (new URL(url).host === 'huggingface.co') {
        remainingModelFiles += 1;
      }
    }
    if (remainingModelFiles === 0) {
      await caches.delete(MODEL_CACHE);
    }
  } catch {
    // They only take up space
  }
}

/** Deletes the files of models that are off or no longer used. The engine stays while any model is on. */
export async function deleteUnusedModels(): Promise<void> {
  const off = (Object.keys(MODELS) as ModelKind[]).filter((k) => !modelIsOn(k));
  await deleteModelFiles(off);
}

/** A worker with the model loaded. */
export function startModel(kind: ModelKind, device: 'webgpu' | 'wasm', onPercent?: (percent: number) => void): Promise<Worker> {
  return new Promise((resolve, reject) => {
    const worker = new Worker(new URL('./pictureWorker.ts', import.meta.url), { type: 'module' });
    const fail = (message: string) => {
      worker.terminate();
      reject(new Error(message));
    };
    worker.onerror = (e) => fail(e.message || 'The worker could not start.');
    worker.onmessage = ({ data }: MessageEvent<PictureReply>) => {
      if ('loaded' in data) resolve(worker);
      else if ('loadError' in data) fail(data.loadError);
      else if ('percent' in data) onPercent?.(data.percent);
    };
    worker.postMessage({ load: device, kind } satisfies PictureRequest);
  });
}

type Gpu = { requestAdapter(): Promise<{ features: Set<string> } | null> };

/** Whether there is a graphics chip that this model can run on. */
export async function canUseGraphicsChip(kind: ModelKind): Promise<boolean> {
  try {
    const adapter = await (navigator as unknown as { gpu?: Gpu }).gpu?.requestAdapter();
    return Boolean(adapter && (MODELS[kind].dtype !== 'fp16' || adapter.features.has('shader-f16')));
  } catch {
    return false;
  }
}
