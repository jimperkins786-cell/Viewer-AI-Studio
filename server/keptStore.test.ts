import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { after, describe, it } from 'node:test';
import type { RedditPost } from '../src/core/types';
import { withKept } from '../src/core/keptMedia';
import { createKeptStore } from './keptStore';

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'kept-'));
after(() => fs.rmSync(root, { recursive: true, force: true }));
const post = (id: string, more: Partial<RedditPost> = {}) =>
  ({
    id, fullName: `t3_${id}`, title: `Clip ${id}`, author: 'ann', subreddit: 'space', url: 'https://v.redd.it/x', selftext: '', saved: true,
    mediaKind: 'video', video: { mp4Url: 'https://v.redd.it/abcdefgh/DASH_720.mp4', hasAudio: true, isGif: false }, ...more,
  }) as unknown as RedditPost;
const answer = (size: number, type = 'video/mp4', status = 200) =>
  new Response(status === 200 ? new Uint8Array(size) : null, { status, headers: { 'content-type': type, 'content-length': String(size) } });
let n = 0;
const make = (fetchMedia: (url: string) => Promise<Response>, dir = path.join(root, String((n += 1)))) => ({
  dir,
  store: createKeptStore({ dir, resolve: async (u) => `https://real.example${u}`, fetchMedia }),
});

describe('copies of saved posts', () => {
  it('keeps picture and sound, and finds them again after a restart', async () => {
    const { store, dir } = make(async (u) => answer(u.includes('audio') ? 10 : 100, u.includes('audio') ? 'audio/mp4' : 'video/mp4'));
    const item = await store.keep(post('a'), 1000);
    assert.deepEqual(item.files.map((f) => [f.name, f.bytes]), [['video', 100], ['audio', 10]]);
    const again = make(async () => answer(1), dir).store;
    assert.equal(again.list().length, 1);
    assert.equal(fs.statSync(again.file('t3_a', 'video')!.path).size, 100);
    assert.equal(again.file('t3_a', '../index.json'), null);
  });
  it('is still a copy when there is no sound, but not when there is no picture', async () => {
    const quiet = make(async (u) => (u.includes('audio') ? answer(0, 'text/html', 404) : answer(100))).store;
    assert.equal((await quiet.keep(post('b'), 1000)).files.length, 1);
    const { store, dir } = make(async (u) => (u.includes('audio') ? answer(10, 'audio/mp4') : answer(0, 'text/html', 404)));
    await assert.rejects(store.keep(post('c'), 1000), { code: 'gone' });
    assert.deepEqual(fs.readdirSync(dir), []);
  });
  it('stops at the limit and leaves nothing half done', async () => {
    const { store, dir } = make(async () => answer(100));
    await store.keep(post('d', { video: { mp4Url: 'https://x.redgifs.com/1.mp4', hasAudio: true, isGif: false } }), 150);
    await assert.rejects(store.keep(post('e'), 150), { code: 'full' });
    const unknownSize = make(async () => new Response(new Uint8Array(400), { headers: { 'content-type': 'video/mp4' } }));
    await assert.rejects(unknownSize.store.keep(post('f'), 150), { code: 'full' });
    assert.deepEqual(fs.readdirSync(dir).sort(), ['index.json', 't3_d.video']);
    assert.deepEqual(fs.readdirSync(unknownSize.dir), []);
    await assert.rejects(unknownSize.store.keep(post('f'), 150), { code: 'full' }, 'room is given back after a failure');
  });
  it('refuses a web page in place of media', async () => {
    await assert.rejects(make(async () => answer(100, 'text/html')).store.keep(post('g'), 1000), { code: 'gone' });
  });
  it('lets a copy go a day after unsaving, and keeps it when saved again', async () => {
    const { store } = make(async () => answer(5));
    await store.keep(post('h'), 1000);
    store.drop('t3_h', false);
    assert.ok(store.list()[0].dropAt);
    await store.keep(post('h'), 1000);
    assert.equal(store.list()[0].dropAt, undefined);
    store.drop('t3_h', false);
    store.list()[0].dropAt = 1;
    assert.equal(store.list().length, 0);
  });
  it('clears what was half copied when Viewer was closed, and only that', async () => {
    const { store, dir } = make(async () => answer(100));
    await store.keep(post('h'), 1000);
    for (const f of ['t3_i.video.part', 'mine.part']) fs.writeFileSync(path.join(dir, f), 'x');
    const again = make(async () => answer(1), dir).store;
    assert.equal(again.list().length, 1);
    assert.deepEqual(fs.readdirSync(dir).filter((f) => f.endsWith('.part')), ['mine.part']);
    assert.ok(fs.existsSync(again.file('t3_h', 'video')!.path));
  });
  it('does not overwrite a damaged list', async () => {
    const dir = path.join(root, 'damaged');
    fs.mkdirSync(dir);
    fs.writeFileSync(path.join(dir, 'index.json'), '{oops');
    const { store } = make(async () => answer(5), dir);
    await store.keep(post('i'), 1000);
    assert.ok(fs.readdirSync(dir).some((f) => f.includes('damaged')));
  });
});

describe('showing a copy', () => {
  const item = { id: 't3_a', post: post('a'), files: [], bytes: 1, at: 1 };
  const urls = (name: string) => (name === 'poster' ? undefined : `/copy/${name}`);
  it('plays the copy and keeps the live score', () => {
    const v = withKept(post('a', { score: 7 }), item, urls);
    assert.equal(v.gone, false);
    assert.equal(v.post.score, 7);
    assert.equal(v.post.video?.mp4Url, '/copy/video');
    assert.deepEqual(v.post.video?.audioCandidates, ['/copy/audio']);
  });
  it('gives a deleted post its title, author and clip back', () => {
    const v = withKept(post('a', { title: '[deleted by user]', author: '[deleted]', video: undefined, mediaKind: 'self' }), item, urls);
    assert.equal(v.gone, true);
    assert.deepEqual([v.post.title, v.post.author, v.post.mediaKind], ['Clip a', 'ann', 'video']);
  });
});

describe('saved-post storage folder selection', () => {
  it('defaults to Viewer Saved on Windows and supports custom folder switching with migration', async () => {
    const { DEFAULT_WINDOWS_KEPT_DIR, createKeptManager, resolveDefaultKeptDir } = await import('./keptStore');
    assert.equal(
      resolveDefaultKeptDir('/tmp/data', 'win32'),
      'C:\\Users\\bleng\\Documents\\PowerShell\\Modules\\Viewer Saved',
    );
    assert.equal(DEFAULT_WINDOWS_KEPT_DIR, 'C:\\Users\\bleng\\Documents\\PowerShell\\Modules\\Viewer Saved');

    const cfgDir = path.join(root, 'mgr-cfg');
    const defDir = path.join(root, 'mgr-default');
    const customDir = path.join(root, 'mgr-custom');
    const mgr = createKeptManager({
      configDir: cfgDir,
      defaultDir: defDir,
      resolve: async (u) => `https://real.example${u}`,
      fetchMedia: async () => answer(64),
    });

    assert.equal(mgr.getDir(), defDir);
    assert.equal(mgr.isCustom(), false);
    await mgr.getStore().keep(post('m1'), 1000);
    assert.equal(mgr.getStore().list().length, 1);

    const movedRes = mgr.setDir(customDir, true);
    assert.equal(movedRes.dir, customDir);
    assert.equal(movedRes.moved, 1);
    assert.equal(movedRes.isCustom, true);
    assert.equal(mgr.getStore().list().length, 1);

    // Persists across restarts
    const restarted = createKeptManager({
      configDir: cfgDir,
      defaultDir: defDir,
      resolve: async (u) => `https://real.example${u}`,
      fetchMedia: async () => answer(64),
    });
    assert.equal(restarted.getDir(), customDir);
    assert.equal(restarted.isCustom(), true);
    assert.equal(restarted.getStore().list().length, 1);

    // Reset back to default
    const resetRes = restarted.setDir(null, false);
    assert.equal(resetRes.dir, defDir);
    assert.equal(resetRes.isCustom, false);
  });
});
