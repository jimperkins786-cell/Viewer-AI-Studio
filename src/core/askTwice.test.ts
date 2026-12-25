import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { askTwice } from './askTwice';

const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

describe('askTwice', () => {
  it('asks once when the answer comes in time', async () => {
    let n = 0;
    assert.equal(await askTwice(async () => ++n, 20), 1);
    await wait(40);
    assert.equal(n, 1);
  });
  it('does not wait for a request that hangs', async () => {
    let n = 0;
    const t = Date.now();
    const out = await askTwice(() => (++n === 1 ? new Promise<string>(() => {}) : Promise.resolve('second')), 30);
    assert.equal(out, 'second');
    assert.ok(Date.now() - t < 500);
  });
  it('asks again at once when the connection drops, and fails after the second', async () => {
    let n = 0;
    assert.equal(await askTwice(async () => { if (++n === 1) throw new Error('dropped'); return n; }, 5000), 2);
    n = 0;
    await assert.rejects(askTwice(async () => { n += 1; throw new Error('gone'); }, 5000), /gone/);
    assert.equal(n, 2);
  });
  it('takes no for an answer', async () => {
    let n = 0;
    await assert.rejects(askTwice(async () => { n += 1; throw Object.assign(new Error('no'), { status: 404 }); }, 10));
    await wait(30);
    assert.equal(n, 1);
  });
  it('still accepts the first answer when the second one fails', async () => {
    let n = 0;
    assert.equal(await askTwice(async () => { if (++n === 1) { await wait(60); return 'first'; } throw new Error('x'); }, 20), 'first');
  });
});
