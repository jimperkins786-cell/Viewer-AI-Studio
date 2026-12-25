import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { evenedVolume, listenable, LoudnessTracker } from './evenVolume';

const run = (t: LoudnessTracker, db: number, ticks: number) => {
  for (let i = 0; i < ticks; i += 1) t.push(db);
  return t.gain;
};
const outDb = (db: number, gain: number) => db + 20 * Math.log10(gain);

describe('even volume', () => {
  it('brings loud and quiet clips to about the same level within a second', () => {
    const loud = outDb(-10, run(new LoudnessTracker(), -10, 12));
    const normal = outDb(-24, run(new LoudnessTracker(), -24, 12));
    const quiet = outDb(-32, run(new LoudnessTracker(), -32, 12));
    assert.ok(Math.abs(loud - normal) < 2, `${loud} ${normal}`);
    assert.ok(Math.abs(quiet - normal) < 3, `${quiet} ${normal}`);
  });
  it('never starts a loud clip loud', () => {
    const t = new LoudnessTracker();
    let most = -99;
    for (let i = 0; i < 20; i += 1) most = Math.max(most, outDb(-8, t.gain)), t.push(-8);
    assert.ok(most < -14, String(most));
  });
  it('turns a sudden outburst down quickly', () => {
    const t = new LoudnessTracker();
    run(t, -34, 60);
    const before = t.gain;
    run(t, -8, 4);
    assert.ok(t.gain < before / 3, `${before} -> ${t.gain}`);
  });
  it('does not turn up during a pause', () => {
    const t = new LoudnessTracker();
    run(t, -20, 40);
    const before = t.gain;
    run(t, -90, 80);
    assert.ok(Math.abs(t.gain - before) < before * 0.15);
  });
  it('starts a clip heard before at its own volume', () => {
    assert.equal(new LoudnessTracker(1.4).gain, 1.4);
  });
  it('stays within what an element accepts, and silent when muted', () => {
    assert.equal(evenedVolume(0.85, 3), 1);
    assert.equal(evenedVolume(0, 3), 0);
  });
  it('only listens where the host allows it', () => {
    for (const u of ['https://v.redd.it/a/CMAF_720.mp4', '/api/redgifs-video/abc?quality=hd', 'https://media.redgifs.com/A.mp4', 'blob:http://x/1'])
      assert.equal(listenable(u), true, u);
    for (const u of [undefined, 'https://cdn.streamable.com/x.mp4', 'https://evilredgifs.com/x', '/api/streamable-video/x'])
      assert.equal(listenable(u), false, String(u));
  });
});
