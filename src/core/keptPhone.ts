import { resolveDirectMediaUrl } from './apiClient';
import { DROP_AFTER_MS, mediaToKeep, type KeptFile, type KeptItem } from './keptMedia';
import type { RedditPost } from './types';

/** The phone app has no server next to it, so it keeps its copies in the web view's own database. */
let opening: Promise<IDBDatabase> | null = null;
function open(): Promise<IDBDatabase> {
  opening ||= new Promise<IDBDatabase>((resolve, reject) => {
    const req = indexedDB.open('viewer_kept', 1);
    req.onupgradeneeded = () => {
      req.result.createObjectStore('items', { keyPath: 'id' });
      req.result.createObjectStore('files');
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  }).catch((err) => {
    opening = null;
    throw err;
  });
  return opening;
}

async function run<T>(mode: IDBTransactionMode, work: (items: IDBObjectStore, files: IDBObjectStore) => IDBRequest<T> | void): Promise<T> {
  const db = await open();
  return new Promise<T>((resolve, reject) => {
    const tx = db.transaction(['items', 'files'], mode);
    const req = work(tx.objectStore('items'), tx.objectStore('files'));
    tx.oncomplete = () => resolve((req ? req.result : undefined) as T);
    tx.onerror = tx.onabort = () => reject(tx.error || new Error('The storage of the app is full.'));
  });
}

const fail = (message: string, code: string) => Object.assign(new Error(message), { code });

export const phoneKept = {
  async list(): Promise<KeptItem[]> {
    const items = await run<KeptItem[]>('readonly', (store) => store.getAll() as IDBRequest<KeptItem[]>);
    const due = items.filter((i) => i.dropAt && i.dropAt < Date.now());
    for (const item of due) await phoneKept.drop(item, true);
    return items.filter((i) => !due.includes(i));
  },
  async keep(post: RedditPost, room: number): Promise<KeptItem> {
    // Asks the system not to clear the copies when it runs low on space
    void navigator.storage?.persist?.().catch(() => false);
    const blobs: Array<{ file: KeptFile; blob: Blob }> = [];
    let left = room;
    for (const w of mediaToKeep(post)) {
      try {
        const url = await resolveDirectMediaUrl(w.url);
        if (!url || url.startsWith('/')) throw fail('The original is no longer there.', 'gone');
        const res = await fetch(url);
        if (!res.ok) throw fail(`The original answered ${res.status}.`, [403, 404, 410].includes(res.status) ? 'gone' : 'failed');
        if (Number(res.headers.get('content-length')) > left) throw fail('The space for copies is full.', 'full');
        const type = (res.headers.get('content-type') || '').split(';')[0].trim();
        if (type && !/^(video|image|audio)\/|^application\/octet-stream$/.test(type)) throw fail('That address is not media.', 'gone');
        const blob = await res.blob();
        if (blob.size === 0) throw fail('The download was empty.', 'failed');
        if (blob.size > left) throw fail('The space for copies is full.', 'full');
        left -= blob.size;
        blobs.push({ file: { name: w.name, type: type || blob.type, bytes: blob.size }, blob });
      } catch (err) {
        if (w.needed || (err as { code?: string }).code === 'full') throw err;
      }
    }
    if (blobs.length === 0) throw fail('This post has no media to copy.', 'nothing');
    const item: KeptItem = {
      id: post.fullName, post: { ...post, saved: true }, files: blobs.map((b) => b.file), bytes: room - left, at: Date.now(),
    };
    await run('readwrite', (items, files) => {
      for (const b of blobs) files.put(b.blob, `${item.id}/${b.file.name}`);
      items.put(item);
    });
    return item;
  },
  async drop(item: KeptItem, now: boolean): Promise<void> {
    await run('readwrite', (items, files) => {
      if (now) {
        for (const f of item.files) files.delete(`${item.id}/${f.name}`);
        items.delete(item.id);
      } else items.put({ ...item, dropAt: Date.now() + DROP_AFTER_MS });
    });
  },
  async stay(item: KeptItem): Promise<void> {
    const { dropAt: _gone, ...rest } = item;
    await run('readwrite', (items) => void items.put(rest));
  },
  async clear(): Promise<void> {
    await run('readwrite', (items, files) => {
      items.clear();
      files.clear();
    });
  },
  /** Addresses of the files of one item, valid until released. */
  async urls(item: KeptItem): Promise<Record<string, string>> {
    const out: Record<string, string> = {};
    for (const f of item.files) {
      const blob = await run<Blob>('readonly', (_items, files) => files.get(`${item.id}/${f.name}`) as IDBRequest<Blob>);
      if (blob) out[f.name] = URL.createObjectURL(blob);
    }
    return out;
  },
};
