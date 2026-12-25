import test from 'node:test';
import assert from 'node:assert/strict';
import {
  MAX_SEARCH_HISTORY,
  addEntryToHistory,
  mergeSearchHistories,
  normalizeHistoryList,
  parseScopedSearchInput,
} from './searchHistory';

test('normalizeHistoryList upgrades legacy string history and preserves subreddit vs reddit scopes', () => {
  const entries = normalizeHistoryList(['r/comics', 'batman', 'r/Architecture']);
  assert.equal(entries.length, 3);
  assert.equal(entries[0].kind, 'sub');
  assert.equal(entries[0].scopeSub, 'comics');
  assert.equal(entries[1].kind, 'posts');
  assert.equal(entries[1].scopeSub, undefined);
  assert.equal(entries[1].query, 'batman');
  assert.equal(entries[2].scopeSub, 'architecture');
});

test('addEntryToHistory keeps distinct scopes for the same query and deduplicates identical scope+query', () => {
  let hist = addEntryToHistory([], { query: 'spider-man', kind: 'posts', timestamp: 100 });
  hist = addEntryToHistory(hist, {
    query: 'spider-man',
    kind: 'posts',
    scopeSub: 'comics',
    timestamp: 200,
  });
  assert.equal(hist.length, 2);
  assert.equal(hist[0].scopeSub, 'comics');
  assert.equal(hist[1].scopeSub, undefined);

  // Re-running global search bumps it to top without duplicating
  hist = addEntryToHistory(hist, { query: 'spider-man', kind: 'posts', timestamp: 300 });
  assert.equal(hist.length, 2);
  assert.equal(hist[0].scopeSub, undefined);
  assert.equal(hist[0].timestamp, 300);
});

test('mergeSearchHistories unions local and remote histories without dropping entries', () => {
  const local = addEntryToHistory([], { query: 'local query', kind: 'posts', timestamp: 500 });
  const remote = [
    { query: 'remote query', kind: 'posts', scopeSub: 'pics', timestamp: 400 },
    'r/space',
  ];
  const merged = mergeSearchHistories(local, remote);
  assert.equal(merged.length, 3);
  assert.equal(merged.some((e) => e.query === 'local query'), true);
  assert.equal(merged.some((e) => e.query === 'remote query' && e.scopeSub === 'pics'), true);
  assert.equal(merged.some((e) => e.scopeSub === 'space' && e.kind === 'sub'), true);
});

test('search history supports large capacity beyond legacy 60-item limit', () => {
  const bigRaw = Array.from({ length: 1200 }, (_, i) => ({
    query: `query_${i}`,
    kind: 'posts' as const,
    timestamp: 1000 + i,
  }));
  const normalized = normalizeHistoryList(bigRaw);
  assert.equal(normalized.length, 1200);
  assert.ok(MAX_SEARCH_HISTORY >= 10000);
});

test('parseScopedSearchInput extracts r/sub and subreddit:sub prefixes cleanly', () => {
  assert.deepEqual(parseScopedSearchInput('r/comics spider-man'), {
    query: 'spider-man',
    scopeSub: 'comics',
  });
  assert.deepEqual(parseScopedSearchInput('subreddit:EarthPorn milky way'), {
    query: 'milky way',
    scopeSub: 'earthporn',
  });
  assert.deepEqual(parseScopedSearchInput('just normal query'), {
    query: 'just normal query',
  });
});
