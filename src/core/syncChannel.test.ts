import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { SyncChannel, combineStatus, describeStatus, describeSyncError, IDLE_STATUS, type SyncStatus } from './syncChannel';

/** Time that only moves when told to. */
class Clock {
  t = 1_000_000;
  private jobs = new Map<number, { at: number; cb: () => void }>();
  private id = 0;
  timers = {
    now: () => this.t,
    set: (cb: () => void, ms: number) => {
      this.jobs.set(++this.id, { at: this.t + ms, cb });
      return this.id;
    },
    clear: (id: unknown) => void this.jobs.delete(id as number),
  };
  async pass(ms: number) {
    const end = this.t + ms;
    for (;;) {
      const next = [...this.jobs].filter(([, j]) => j.at <= end).sort((a, b) => a[1].at - b[1].at)[0];
      if (!next) break;
      this.jobs.delete(next[0]);
      this.t = next[1].at;
      next[1].cb();
      await settle();
    }
    this.t = end;
    await settle();
  }
}
const settle = async () => {
  for (let i = 0; i < 10; i += 1) await Promise.resolve();
};

function setup(run: () => Promise<void>, online = () => true) {
  const clock = new Clock();
  const seen: SyncStatus[] = [];
  const ch = new SyncChannel({
    run,
    urgentMs: 2000,
    backgroundMs: 90_000,
    isOnline: online,
    timers: clock.timers,
    onStatus: (s) => seen.push(s),
  });
  return { clock, ch, seen };
}

describe('sync channel', () => {
  it('bundles background changes into one delivery and lets an urgent one go first', async () => {
    let runs = 0;
    const { clock, ch } = setup(async () => void (runs += 1));
    for (let i = 0; i < 80; i += 1) {
      ch.request('background');
      await clock.pass(1000);
    }
    assert.equal(runs, 0);
    await clock.pass(10_000);
    assert.equal(runs, 1);
    ch.request('background');
    ch.request('urgent');
    assert.equal(ch.current.phase, 'waiting');
    await clock.pass(2000);
    assert.equal(runs, 2);
    await clock.pass(600_000);
    assert.equal(runs, 2);
    assert.equal(ch.current.phase, 'synced');
  });

  it('retries with growing gaps until it works, and says why', async () => {
    let fail = 3;
    const times: number[] = [];
    const { clock, ch } = setup(async () => {
      times.push(clock.t);
      if (fail-- > 0) throw Object.assign(new Error('x'), { status: 500 });
    });
    ch.request('urgent');
    await clock.pass(2000);
    assert.equal(ch.current.phase, 'failed');
    assert.match(ch.current.reason!, /500/);
    assert.ok(ch.hasPending);
    ch.request('urgent'); // more changes do not hammer a failing service
    await clock.pass(60_000);
    assert.deepEqual(times.map((t, i) => (i ? t - times[i - 1] : 0)), [0, 3000, 10_000, 30_000]);
    assert.equal(ch.current.phase, 'synced');
    assert.equal(ch.current.reason, null);
    assert.equal(ch.hasPending, false);
  });

  it('waits out a used-up quota instead of asking again on every focus', async () => {
    let runs = 0;
    const { clock, ch } = setup(async () => {
      runs += 1;
      if (runs === 1) throw Object.assign(new Error('Quota exceeded.'), { code: 'resource-exhausted' });
    });
    ch.request('urgent');
    await clock.pass(2000);
    await ch.flush();
    await ch.flush();
    assert.equal(runs, 1);
    await clock.pass(1_800_000);
    assert.equal(runs, 2);
    assert.equal(ch.current.phase, 'synced');
  });

  it('keeps changes while offline and sends them on flush', async () => {
    let online = false;
    let runs = 0;
    const { clock, ch } = setup(async () => void (runs += 1), () => online);
    ch.request('urgent');
    await clock.pass(2000);
    assert.equal(ch.current.phase, 'offline');
    assert.equal(runs, 0);
    online = true;
    await ch.flush();
    assert.equal(runs, 1);
  });

  it('delivers a change made during a delivery', async () => {
    let runs = 0;
    let release = () => {};
    const { clock, ch } = setup(() => {
      runs += 1;
      return new Promise<void>((r) => (release = r));
    });
    ch.request('urgent');
    await clock.pass(2000);
    ch.request('urgent');
    release();
    await clock.pass(0);
    assert.equal(ch.current.phase, 'waiting');
    await clock.pass(2000);
    assert.equal(runs, 2);
  });

  it('flush does nothing when nothing is waiting, stop forgets', async () => {
    let runs = 0;
    const { clock, ch } = setup(async () => void (runs += 1));
    await ch.flush();
    ch.request('urgent');
    ch.stop();
    await clock.pass(100_000);
    assert.equal(runs, 0);
    assert.equal(ch.current.phase, 'idle');
  });
});

describe('sync status in words', () => {
  it('shows the worst of several channels and the oldest sync', () => {
    const ok: SyncStatus = { phase: 'synced', lastSyncedAt: 50, reason: null, retryAt: null };
    const bad: SyncStatus = { phase: 'failed', lastSyncedAt: 20, reason: 'Nope.', retryAt: 99 };
    assert.equal(combineStatus([ok, IDLE_STATUS]).phase, 'synced');
    assert.equal(combineStatus([ok, bad]).phase, 'failed');
    assert.equal(combineStatus([ok, bad]).lastSyncedAt, 20);
    assert.match(describeStatus(bad).text, /^Nope\. Next try/);
    assert.equal(describeStatus(ok).tone, 'good');
  });

  it('never repeats what an error contained', () => {
    const p = describeSyncError(new Error('users/abc123 someone@example.com exploded'));
    assert.doesNotMatch(p.message, /abc123|example/);
    assert.equal(describeSyncError(new TypeError('Failed to fetch')).kind, 'offline');
    assert.equal(describeSyncError({ code: 'permission-denied' }).kind, 'denied');
  });
});
