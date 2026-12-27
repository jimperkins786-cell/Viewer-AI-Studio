import { after, before, beforeEach, describe, it } from 'node:test';
import assert from 'node:assert/strict';

type AnyRec = Record<string, unknown>;

const storage = new Map<string, string>();
const session = new Map<string, string>();
const realFetch = globalThis.fetch;
let useViewerStore: typeof import('../store/viewerStore').useViewerStore;

let syncCalls: AnyRec[] = [];
let deleteCalls: AnyRec[] = [];
let nextSyncError: string | null = null;
let nextDeleteError: string | null = null;

const json = (v: unknown, status = 200) =>
  new Response(JSON.stringify(v), { status, headers: { 'content-type': 'application/json' } });

before(async () => {
  globalThis.fetch = (async (input: unknown, init?: { method?: string; body?: string }) => {
    const url = String(input);
    const body = init?.body ? (JSON.parse(init.body) as AnyRec) : {};
    if (url === '/api/multi/sync-to-reddit') {
      syncCalls.push(body);
      if (nextSyncError) {
        const msg = nextSyncError;
        nextSyncError = null;
        return json({ error: msg }, 403);
      }
      return json({
        ok: true,
        multireddit: {
          name: 'existing_slug',
          displayName: String(body.displayName || ''),
          path: `/${String(body.sourcePath || 'user/alice/m/existing_slug').replace(/^\/+/, '')}`,
          subreddits: (body.subreddits as string[]) || [],
          visibility: body.visibility || 'private',
          description: body.description || '',
        },
      });
    }
    if (url === '/api/multi/delete') {
      deleteCalls.push(body);
      if (nextDeleteError) {
        const msg = nextDeleteError;
        nextDeleteError = null;
        return json({ error: msg }, 500);
      }
      return json({ ok: true });
    }
    return json({ ok: true, postsBySub: {}, cursorsBySub: {}, exhaustedSubs: [], errorsBySub: {}, source: 'seed' });
  }) as unknown as typeof fetch;

  await import('./firebase');
  const w = globalThis as unknown as AnyRec;
  w.window = globalThis;
  w.document = {
    visibilityState: 'visible',
    addEventListener() {},
    removeEventListener() {},
    getElementById: () => null,
    querySelector: () => null,
    querySelectorAll: () => [],
    documentElement: {
      setAttribute() {},
      style: {} as AnyRec,
      classList: { add() {}, remove() {} },
    },
  };
  w.localStorage = {
    getItem: (k: string) => (storage.has(k) ? storage.get(k)! : null),
    setItem: (k: string, v: string) => void storage.set(k, String(v)),
    removeItem: (k: string) => void storage.delete(k),
  };
  w.sessionStorage = {
    getItem: (k: string) => (session.has(k) ? session.get(k)! : null),
    setItem: (k: string, v: string) => void session.set(k, String(v)),
    removeItem: (k: string) => void session.delete(k),
  };
  w.location = { hash: '', search: '', pathname: '/', hostname: 'localhost', origin: 'http://localhost', protocol: 'http:', href: 'http://localhost/' };
  w.addEventListener = () => {};
  w.removeEventListener = () => {};
  w.dispatchEvent = () => true;
  w.requestAnimationFrame = (cb: () => void) => setTimeout(cb, 0);
  w.CustomEvent ??= class {};
  ({ useViewerStore } = await import('../store/viewerStore'));
});

after(() => {
  globalThis.fetch = realFetch;
  setTimeout(() => process.exit(process.exitCode ?? 0), 50).unref();
});

beforeEach(() => {
  syncCalls = [];
  deleteCalls = [];
  nextSyncError = null;
  nextDeleteError = null;
  useViewerStore.getState().runWithoutUndo(() => {
    useViewerStore.setState({
      section: 'feed',
      activeSubreddit: null,
      toasts: [],
      account: {
        connected: true,
        username: 'alice',
        scope: ['identity', 'mysubreddits', 'read'],
        inboxCount: 0,
        subscribedSubs: ['analog'],
        multireddits: [
          {
            name: 'design_stuff',
            displayName: 'Design Stuff',
            path: '/user/alice/m/design_stuff',
            subreddits: ['designporn', 'typography'],
            visibility: 'private',
          },
        ],
        lastSyncedAt: Date.now(),
        authMode: 'oauth',
      },
      feeds: [
        {
          id: 'multi-user-alice-m-design-stuff',
          name: 'Design Stuff',
          kind: 'multi',
          sourcePath: 'user/alice/m/design_stuff',
          visibility: 'private',
          subreddits: ['designporn', 'typography'],
        },
        {
          id: 'custom-1',
          name: 'Local Picks',
          kind: 'custom',
          subreddits: ['earthporn', 'space'],
        },
      ],
      activeFeedId: 'multi-user-alice-m-design-stuff',
    });
  });
});

describe('multireddit and custom feed rename & delete', () => {
  it('renames a Reddit multireddit in place using existing sourcePath without creating a second one', async () => {
    const get = useViewerStore.getState;
    const ok = await get().renameFeed('multi-user-alice-m-design-stuff', 'Design Studio');
    assert.equal(ok, true);
    assert.equal(syncCalls.length, 1);
    assert.equal(syncCalls[0].sourcePath, 'user/alice/m/design_stuff');
    assert.equal(syncCalls[0].displayName, 'Design Studio');
    assert.equal(get().feeds.filter((f) => f.kind === 'multi').length, 1);
    assert.equal(get().feeds[0].name, 'Design Studio');
    assert.equal(get().account.multireddits[0].displayName, 'Design Studio');

    // Undo restores previous name on Reddit too
    await get().undo();
    assert.equal(get().feeds[0].name, 'Design Stuff');
  });

  it('rolls back rename and shows an error when Reddit refuses', async () => {
    const get = useViewerStore.getState;
    nextSyncError = 'Forbidden by Reddit';
    const ok = await get().renameFeed('multi-user-alice-m-design-stuff', 'Bad Rename');
    assert.equal(ok, false);
    assert.equal(get().feeds[0].name, 'Design Stuff');
    assert.equal(get().account.multireddits[0].displayName, 'Design Stuff');
    assert.ok(get().toasts.some((t) => t.tone === 'error' && t.message.includes('Forbidden by Reddit')));
  });

  it('deletes a Reddit multireddit, moves away from open feed, and supports undo', async () => {
    const get = useViewerStore.getState;
    const ok = await get().deleteCustomFeed('multi-user-alice-m-design-stuff');
    assert.equal(ok, true);
    assert.equal(deleteCalls.length, 1);
    assert.equal(deleteCalls[0].sourcePath, 'user/alice/m/design_stuff');
    assert.equal(get().feeds.some((f) => f.id === 'multi-user-alice-m-design-stuff'), false);
    assert.equal(get().activeFeedId, 'reddit-home');

    // Undo brings it back and re-activates it
    await get().undo();
    assert.equal(get().feeds.some((f) => f.id === 'multi-user-alice-m-design-stuff'), true);
    assert.equal(get().activeFeedId, 'multi-user-alice-m-design-stuff');
  });

  it('rolls back delete and restores activeFeedId when Reddit refuses', async () => {
    const get = useViewerStore.getState;
    nextDeleteError = 'Reddit 500';
    const ok = await get().deleteCustomFeed('multi-user-alice-m-design-stuff');
    assert.equal(ok, false);
    assert.equal(get().feeds.some((f) => f.id === 'multi-user-alice-m-design-stuff'), true);
    assert.equal(get().activeFeedId, 'multi-user-alice-m-design-stuff');
    assert.ok(get().toasts.some((t) => t.tone === 'error' && t.message.includes('Reddit 500')));
  });

  it('blocks rename/delete of synced multireddits when Reddit is disconnected, while custom feeds still work', async () => {
    const get = useViewerStore.getState;
    get().runWithoutUndo(() => {
      useViewerStore.setState({
        account: { ...get().account, connected: false, username: null, authMode: 'anonymous' },
      });
    });

    const renamedMulti = await get().renameFeed('multi-user-alice-m-design-stuff', 'Offline Rename');
    assert.equal(renamedMulti, false);
    assert.equal(get().feeds[0].name, 'Design Stuff');
    assert.equal(syncCalls.length, 0);

    const deletedMulti = await get().deleteCustomFeed('multi-user-alice-m-design-stuff');
    assert.equal(deletedMulti, false);
    assert.equal(deleteCalls.length, 0);
    assert.ok(get().toasts.some((t) => t.tone === 'error' && t.message.includes('Connect your Reddit account')));

    // Local custom feed rename & delete still work offline, with sensible fallback
    const renamedCustom = await get().renameFeed('custom-1', 'Offline Picks');
    assert.equal(renamedCustom, true);
    assert.equal(get().feeds.find((f) => f.id === 'custom-1')?.name, 'Offline Picks');

    get().runWithoutUndo(() => useViewerStore.setState({ activeFeedId: 'custom-1' }));
    const deletedCustom = await get().deleteCustomFeed('custom-1');
    assert.equal(deletedCustom, true);
    assert.equal(get().feeds.some((f) => f.id === 'custom-1'), false);
    assert.equal(get().activeFeedId, 'multi-user-alice-m-design-stuff');
  });
});
