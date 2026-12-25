import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { getApps, initializeApp } from 'firebase/app';
import { doc, getFirestore, writeBatch } from 'firebase/firestore';

/** Test double for one Firestore document that refuses what the real rules and SDK would refuse. */

const rules = fs.readFileSync(path.resolve('firestore.rules'), 'utf8');

function readRules(fn: string) {
  const body = rules.slice(rules.indexOf(`function ${fn}`));
  const block = body.slice(0, body.indexOf('data.updatedAt is timestamp;'));
  const listOf = (name: string) =>
    Array.from(block.slice(block.indexOf(name)).match(/\[([^\]]*)\]/)![1].matchAll(/'([^']+)'/g), (m) => m[1]);
  const limits = Array.from(
    block.matchAll(/data\.(\w+) is (list|map) && data\.\1\.size\(\) <= (\d+)/g),
    (m) => ({ field: m[1], type: m[2], max: Number(m[3]) }),
  );
  return { only: listOf('hasOnly'), all: listOf('hasAll'), limits };
}

const RULES = { prefs: readRules('hasValidPrefsFields'), stats: readRules('hasValidStatsFields') };
assert.ok(RULES.prefs.limits.length >= 14 && RULES.stats.limits.length === 1, 'rules could not be read');

const app = getApps()[0] || initializeApp({ projectId: 'unit-test', apiKey: 'unit-test' });
const db = getFirestore(app);

export function assertAccepted(kind: 'prefs' | 'stats', fields: Record<string, unknown>): void {
  const data: Record<string, unknown> = { ...fields, createdAt: new Date(), updatedAt: new Date() };
  const rule = RULES[kind];
  for (const k of Object.keys(data)) assert.ok(rule.only.includes(k), `rules refuse field ${k}`);
  for (const k of rule.all) assert.ok(k in data, `rules require field ${k}`);
  for (const { field, type, max } of rule.limits) {
    const v = data[field];
    if (v === undefined) continue;
    assert.equal(Array.isArray(v), type === 'list', `${field} must be a ${type}`);
    const n = Object.keys(v as object).length;
    assert.ok(n <= max, `${field} has ${n} entries, the rules allow ${max}`);
  }
  assert.ok(typeof data.clientUpdatedAt === 'number' && data.clientUpdatedAt >= 0);
  // The SDK checks names, undefined values and nested arrays right here. Nothing is sent without commit().
  writeBatch(db).set(doc(db, 'users/u/sync', kind), data);
  assert.ok(Buffer.byteLength(JSON.stringify(data)) < 1_000_000, 'document too large');
  let entries = 0;
  const walk = (v: unknown): void => {
    if (Array.isArray(v)) entries += v.length;
    else if (v && typeof v === 'object' && !(v instanceof Date)) Object.values(v).forEach(walk);
    else entries += 2;
  };
  walk(data);
  assert.ok(entries <= 40_000, `${entries} index entries, Firestore allows 40000`);
}

/** Firestore returns map keys in its own order. */
function stored<T>(v: T): T {
  if (Array.isArray(v)) return v.map(stored) as unknown as T;
  if (v && typeof v === 'object') {
    return Object.fromEntries(
      Object.entries(v)
        .sort((a, b) => (a[0] < b[0] ? -1 : 1))
        .map(([k, x]) => [k, stored(x)]),
    ) as T;
  }
  return v;
}

export class FakeDoc {
  data: Record<string, unknown> | null = null;
  writes = 0;
  constructor(private readonly kind: 'prefs' | 'stats') {}

  read(): Record<string, unknown> | null {
    return this.data ? structuredClone(this.data) : null;
  }

  write(fields: object): void {
    const clean = JSON.parse(JSON.stringify(fields)) as Record<string, unknown>;
    assertAccepted(this.kind, fields as Record<string, unknown>);
    this.data = stored({ ...(this.data || {}), ...clean });
    this.writes += 1;
  }
}
