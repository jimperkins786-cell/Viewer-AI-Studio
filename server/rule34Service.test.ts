import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRule34Service, RULE34_KEY_FILENAME, scrubRule34Secrets } from './rule34Service';

const NOW_MS = 1_750_000_000_000;
const OLD_CHANGE = Math.floor(NOW_MS / 1000) - 10 * 86400;

function makeTempDir(): string {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'viewer-r34-test-'));
}

describe('rule34Service — server-only credentials, rate limiting, caching, and backoff', () => {
  it('never leaks api_key or user_id in status or error messages', async () => {
    const dir = makeTempDir();
    const secretUser = '987654321';
    const secretKey = 'super_secret_api_key_xyz999';
    fs.writeFileSync(
      path.join(dir, RULE34_KEY_FILENAME),
      JSON.stringify({ user_id: secretUser, api_key: secretKey }),
      'utf8',
    );

    const svc = createRule34Service({
      dataDir: dir,
      env: {},
      now: () => NOW_MS,
      sleep: async () => {},
      fetchImpl: (async (url: string | URL) => {
        throw new Error(`network failure for ${String(url)}`);
      }) as typeof fetch,
    });

    const status = svc.getStatus();
    assert.equal(status.configured, true);
    assert.equal(JSON.stringify(status).includes(secretKey), false);
    assert.equal(JSON.stringify(status).includes(secretUser), false);

    const res = await svc.searchPosts({ tags: ['paizuri'] });
    assert.ok(res.error);
    assert.equal(res.error.includes(secretKey), false);
    assert.equal(res.error.includes(secretUser), false);
    assert.equal(scrubRule34Secrets(`https://api.rule34.xxx/?api_key=${secretKey}&user_id=${secretUser}`).includes(secretKey), false);

    fs.rmSync(dir, { recursive: true, force: true });
  });

  it('returns clear unconfigured error when key is missing', async () => {
    const dir = makeTempDir();
    const svc = createRule34Service({ dataDir: dir, env: {}, now: () => NOW_MS });
    assert.equal(svc.getStatus().configured, false);
    const res = await svc.searchPosts({ tags: ['paizuri'] });
    assert.equal(res.items.length, 0);
    assert.match(res.error || '', /rule34-key\.json/i);
    fs.rmSync(dir, { recursive: true, force: true });
  });

  it('enforces <= 1 req/s rate limit, caches identical queries, and backs off on HTTP 200 error bodies or 429', async () => {
    let clock = NOW_MS;
    const sleeps: number[] = [];
    let fetchCalls = 0;

    const svc = createRule34Service({
      dataDir: makeTempDir(),
      env: { RULE34_USER_ID: '100', RULE34_API_KEY: 'key123' },
      now: () => clock,
      sleep: async (ms) => {
        sleeps.push(ms);
        clock += ms;
      },
      fetchImpl: (async (url: string | URL) => {
        fetchCalls += 1;
        const u = String(url);
        if (u.includes('trigger_429')) {
          return new Response('Too many requests', { status: 429, headers: { 'retry-after': '30' } });
        }
        return new Response(
          JSON.stringify([
            {
              id: 500,
              score: 40,
              change: OLD_CHANGE,
              file_url: 'https://api-cdn.rule34.xxx/images/1/a.jpg',
              tags: '1girl paizuri',
            },
          ]),
          { status: 200 },
        );
      }) as typeof fetch,
    });

    const first = await svc.searchPosts({ tags: ['paizuri'] });
    assert.equal(first.items.length, 1);
    assert.equal(fetchCalls, 1);

    // Same query hits cache -> no second fetch
    const cached = await svc.searchPosts({ tags: ['paizuri'] });
    assert.equal(cached.items.length, 1);
    assert.equal(fetchCalls, 1);

    // Different query immediately after -> sleeps to preserve >= 1100ms spacing
    const second = await svc.searchPosts({ tags: ['cowgirl'] });
    assert.equal(second.items.length, 1);
    assert.equal(fetchCalls, 2);
    assert.ok(sleeps.length >= 1 && sleeps[0] >= 1100);

    // 429 triggers backoff so the next query does not even hit upstream
    const throttled = await svc.searchPosts({ tags: ['trigger_429'] });
    assert.ok(throttled.error);
    assert.equal(fetchCalls, 3);
    assert.ok(svc.getStatus().backoffSec > 0);

    const duringBackoff = await svc.searchPosts({ tags: ['lingerie'] });
    assert.ok(duringBackoff.error?.includes('backing off'));
    assert.equal(fetchCalls, 3);
  });

  it('queries fetchTagCounts using single-tag `name=` parameter and caches per tag', async () => {
    let clock = NOW_MS;
    const seenUrls: string[] = [];
    const svc = createRule34Service({
      dataDir: makeTempDir(),
      env: { RULE34_USER_ID: '100', RULE34_API_KEY: 'key123' },
      now: () => clock,
      sleep: async (ms) => {
        clock += ms;
      },
      fetchImpl: (async (url: string | URL) => {
        const u = String(url);
        seenUrls.push(u);
        const parsed = new URL(u);
        const name = parsed.searchParams.get('name');
        assert.ok(name, 'expected single-tag `name` query param');
        assert.equal(parsed.searchParams.get('names'), null);
        return new Response(
          `<tags><tag type="0" count="12345" name="${name}" ambiguous="false" id="1"/></tags>`,
          { status: 200 },
        );
      }) as typeof fetch,
    });

    const res1 = await svc.fetchTagCounts(['paizuri', 'guro']);
    assert.equal(res1.tags.length, 2);
    assert.equal(res1.tags[0].name, 'paizuri');
    assert.equal(res1.tags[0].count, 12345);
    assert.equal(seenUrls.length, 2);

    // Second call hits per-tag cache -> zero additional fetches
    const res2 = await svc.fetchTagCounts(['paizuri']);
    assert.equal(res2.tags.length, 1);
    assert.equal(seenUrls.length, 2);
  });
});
