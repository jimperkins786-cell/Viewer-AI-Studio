import fs from 'node:fs';
import path from 'node:path';
import { Readable, Transform } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import type { ReadableStream as NodeWebReadableStream } from 'node:stream/web';
import {
  DROP_AFTER_MS, KEPT_ID, KEPT_NAME, mediaToKeep, type KeptFile, type KeptItem,
} from '../src/core/keptMedia';
import type { RedditPost } from '../src/core/types';

export class KeptError extends Error {
  constructor(message: string, readonly code: 'full' | 'gone' | 'nothing' | 'failed') {
    super(message);
  }
}

interface Deps {
  dir: string;
  /** Turns an address of the app (/api/redgifs-video/…) into the real one. */
  resolve: (url: string) => Promise<string | null>;
  /** Fetches from an allowed media host only. */
  fetchMedia: (url: string) => Promise<Response>;
}

/** Copies of saved posts, kept as plain files in one folder with a list next to them. */
export function createKeptStore({ dir, resolve, fetchMedia }: Deps) {
  const listFile = path.join(dir, 'index.json');
  let items: Map<string, KeptItem> | null = null;
  const busy = new Map<string, Promise<KeptItem>>();
  /** Bytes being written right now, so two copies at once cannot pass the limit together. */
  let incoming = 0;

  const fileOf = (id: string, name: string) => path.join(dir, `${id}.${name}`);
  const save = () => {
    fs.mkdirSync(dir, { recursive: true });
    const tmp = `${listFile}.${process.pid}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify([...load().values()]), 'utf8');
    fs.renameSync(tmp, listFile);
  };
  const load = (): Map<string, KeptItem> => {
    if (items) return items;
    items = new Map();
    // Left behind when Viewer was closed while it was copying. Those copies start again
    for (const name of fs.existsSync(dir) ? fs.readdirSync(dir) : []) {
      if (/^t3_[a-z0-9]+\.\w+\.part$/i.test(name)) fs.rmSync(path.join(dir, name), { force: true });
    }
    if (!fs.existsSync(listFile)) return items;
    try {
      for (const item of JSON.parse(fs.readFileSync(listFile, 'utf8')) as KeptItem[]) {
        if (KEPT_ID.test(item?.id) && item.files?.every((f) => KEPT_NAME.test(f.name))) items.set(item.id, item);
      }
    } catch {
      // Set aside, not overwritten: the copies are still in the folder
      fs.renameSync(listFile, `${listFile}.damaged-${Date.now()}`);
    }
    return items;
  };
  const erase = (item: KeptItem) => {
    for (const f of item.files) fs.rmSync(fileOf(item.id, f.name), { force: true });
    load().delete(item.id);
  };
  const used = () => [...load().values()].reduce((n, i) => n + i.bytes, 0);

  const copy = async (id: string, name: string, url: string, room: () => number): Promise<KeptFile> => {
    const real = url.startsWith('/') ? await resolve(url) : url;
    if (!real) throw new KeptError('The original is no longer there.', 'gone');
    const res = await fetchMedia(real);
    if (!res.ok || !res.body) {
      throw new KeptError(`The original answered ${res.status}.`, [403, 404, 410].includes(res.status) ? 'gone' : 'failed');
    }
    const type = (res.headers.get('content-type') || '').split(';')[0].trim();
    if (!/^(video|image|audio)\/|^application\/octet-stream$/.test(type)) throw new KeptError('That address is not media.', 'gone');
    const expected = Number(res.headers.get('content-length')) || 0;
    if (expected > room()) throw new KeptError('The space for copies is full.', 'full');
    const target = fileOf(id, name);
    const part = `${target}.part`;
    let bytes = 0;
    try {
      await pipeline(
        Readable.fromWeb(res.body as unknown as NodeWebReadableStream),
        new Transform({
          transform(chunk: Buffer, _enc, done) {
            if (chunk.length > room()) return done(new KeptError('The space for copies is full.', 'full'));
            bytes += chunk.length;
            incoming += chunk.length;
            done(null, chunk);
          },
        }),
        fs.createWriteStream(part),
      );
      if (bytes === 0 || (expected && bytes !== expected && !res.headers.get('content-encoding'))) {
        throw new KeptError('The download stopped halfway.', 'failed');
      }
      fs.renameSync(part, target);
    } catch (err) {
      incoming -= bytes;
      fs.rmSync(part, { force: true });
      throw err;
    }
    return { name, type: type === 'application/octet-stream' ? (name === 'video' ? 'video/mp4' : 'image/jpeg') : type, bytes };
  };

  const keep = (post: RedditPost, limit: number): Promise<KeptItem> => {
    const id = post.fullName;
    const known = load().get(id);
    if (known) {
      if (known.dropAt) {
        delete known.dropAt;
        save();
      }
      return Promise.resolve(known);
    }
    const running = busy.get(id);
    if (running) return running;
    const wanted = mediaToKeep(post);
    if (wanted.length === 0) return Promise.reject(new KeptError('This post has no media to copy.', 'nothing'));
    fs.mkdirSync(dir, { recursive: true });
    const room = () => limit - used() - incoming;
    const run = (async () => {
      const files: KeptFile[] = [];
      try {
        for (const w of wanted) {
          try {
            files.push(await copy(id, w.name, w.url, room));
          } catch (err) {
            if (w.needed || (err instanceof KeptError && err.code === 'full')) throw err;
          }
        }
        const item: KeptItem = { id, post: { ...post, saved: true }, files, bytes: files.reduce((n, f) => n + f.bytes, 0), at: Date.now() };
        load().set(id, item);
        save();
        return item;
      } catch (err) {
        for (const f of files) fs.rmSync(fileOf(id, f.name), { force: true });
        throw err;
      } finally {
        incoming -= files.reduce((n, f) => n + f.bytes, 0);
        busy.delete(id);
      }
    })();
    busy.set(id, run);
    return run;
  };

  return {
    list: (): KeptItem[] => {
      const due = [...load().values()].filter((i) => i.dropAt && i.dropAt < Date.now());
      if (due.length > 0) {
        due.forEach(erase);
        save();
      }
      return [...load().values()];
    },
    keep,
    /** Marks a copy for removal, or removes it at once. */
    drop: (id: string, now: boolean) => {
      const item = load().get(id);
      if (!item) return;
      if (now) erase(item);
      else item.dropAt = Date.now() + DROP_AFTER_MS;
      save();
    },
    clear: () => {
      [...load().values()].forEach(erase);
      save();
    },
    file: (id: string, name: string): { path: string; type: string } | null => {
      const f = load().get(id)?.files.find((x) => x.name === name);
      return f ? { path: fileOf(id, name), type: f.type } : null;
    },
  };
}

export const DEFAULT_WINDOWS_KEPT_DIR = 'C:\\Users\\bleng\\Documents\\PowerShell\\Modules\\Viewer Saved';

export function resolveDefaultKeptDir(
  dataDir: string,
  platform: NodeJS.Platform = process.platform,
  envDir?: string,
): string {
  const override = envDir?.trim();
  if (override) return path.resolve(override);
  if (platform === 'win32') return DEFAULT_WINDOWS_KEPT_DIR;
  return path.join(path.resolve(dataDir), 'kept');
}

interface KeptLocationConfig {
  dir?: string;
}

export interface KeptManagerDeps {
  configDir: string;
  defaultDir: string;
  resolve: (url: string) => Promise<string | null>;
  fetchMedia: (url: string) => Promise<Response>;
}

export function createKeptManager({ configDir, defaultDir, resolve, fetchMedia }: KeptManagerDeps) {
  const configFile = path.join(path.resolve(configDir), 'kept-location.json');

  const readSavedDir = (): string | null => {
    try {
      if (!fs.existsSync(configFile)) return null;
      const parsed = JSON.parse(fs.readFileSync(configFile, 'utf8')) as KeptLocationConfig;
      const cleaned = typeof parsed?.dir === 'string' ? parsed.dir.trim() : '';
      return cleaned || null;
    } catch {
      return null;
    }
  };

  const writeSavedDir = (dir: string | null) => {
    fs.mkdirSync(path.dirname(configFile), { recursive: true });
    if (!dir) {
      fs.rmSync(configFile, { force: true });
      return;
    }
    const tmp = `${configFile}.${process.pid}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify({ dir }, null, 2), 'utf8');
    fs.renameSync(tmp, configFile);
  };

  let customDir = readSavedDir();
  let currentDir = customDir || defaultDir;
  let store = createKeptStore({ dir: currentDir, resolve, fetchMedia });

  const copyDirContents = (fromDir: string, toDir: string): number => {
    if (!fs.existsSync(fromDir) || path.resolve(fromDir) === path.resolve(toDir)) return 0;
    fs.mkdirSync(toDir, { recursive: true });
    let moved = 0;
    const fromIndexPath = path.join(fromDir, 'index.json');
    const toIndexPath = path.join(toDir, 'index.json');
    const existingTargetItems = new Map<string, KeptItem>();
    if (fs.existsSync(toIndexPath)) {
      try {
        for (const item of JSON.parse(fs.readFileSync(toIndexPath, 'utf8')) as KeptItem[]) {
          if (KEPT_ID.test(item?.id)) existingTargetItems.set(item.id, item);
        }
      } catch {
        // ignore damaged target index
      }
    }
    const sourceItems: KeptItem[] = [];
    if (fs.existsSync(fromIndexPath)) {
      try {
        for (const item of JSON.parse(fs.readFileSync(fromIndexPath, 'utf8')) as KeptItem[]) {
          if (KEPT_ID.test(item?.id)) sourceItems.push(item);
        }
      } catch {
        // ignore
      }
    }
    for (const item of sourceItems) {
      for (const f of item.files) {
        if (!KEPT_NAME.test(f.name)) continue;
        const src = path.join(fromDir, `${item.id}.${f.name}`);
        const dst = path.join(toDir, `${item.id}.${f.name}`);
        if (fs.existsSync(src) && !fs.existsSync(dst)) {
          try {
            fs.renameSync(src, dst);
          } catch {
            fs.copyFileSync(src, dst);
            fs.rmSync(src, { force: true });
          }
        }
      }
      existingTargetItems.set(item.id, item);
      moved += 1;
    }
    if (moved > 0) {
      const tmp = `${toIndexPath}.${process.pid}.tmp`;
      fs.writeFileSync(tmp, JSON.stringify([...existingTargetItems.values()]), 'utf8');
      fs.renameSync(tmp, toIndexPath);
      fs.rmSync(fromIndexPath, { force: true });
    }
    return moved;
  };

  return {
    getStore: () => store,
    getDir: () => currentDir,
    getDefaultDir: () => defaultDir,
    isCustom: () => Boolean(customDir),
    setDir: (nextRaw: string | null, moveExisting = false): { dir: string; moved: number; isCustom: boolean } => {
      const trimmed = typeof nextRaw === 'string' ? nextRaw.trim() : '';
      const useDefault = !trimmed || trimmed === defaultDir;
      const target = useDefault ? defaultDir : path.resolve(trimmed);
      if (target.includes('\0')) throw new Error('Invalid folder path.');
      fs.mkdirSync(target, { recursive: true });
      const prevDir = currentDir;
      const moved = moveExisting && prevDir !== target ? copyDirContents(prevDir, target) : 0;
      customDir = useDefault ? null : target;
      currentDir = target;
      writeSavedDir(customDir);
      store = createKeptStore({ dir: currentDir, resolve, fetchMedia });
      return { dir: currentDir, moved, isCustom: Boolean(customDir) };
    },
  };
}
