import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { addEntry, redact, type LoggedError } from './errorLog';

describe('error log', () => {
  it('leaves out sign-ins, addresses and names', () => {
    const out = redact(
      'GET https://oauth.reddit.com/user/SomeOne/saved?after=t3_x&code=abc failed for me.too@example.com Authorization: Bearer eyJ.abc-1 {"refresh_token":"99-xyz"} at C:\\Users\\somebody\\file.ts /r/secretsub/hot',
    );
    for (const secret of ['SomeOne', 't3_x', 'abc', 'me.too', 'example.com', 'eyJ', '99-xyz', 'somebody', 'secretsub']) assert.ok(!out.includes(secret), `${secret} in ${out}`);
    assert.match(out, /oauth\.reddit\.com/);
  });
  it('counts repeats and keeps the last hundred', () => {
    let list: LoggedError[] = [];
    for (let i = 0; i < 3; i += 1) list = addEntry(list, { at: i, from: 'app', text: 'same' });
    assert.deepEqual(list, [{ at: 2, from: 'app', text: 'same', times: 3 }]);
    for (let i = 0; i < 150; i += 1) list = addEntry(list, { at: i, from: 'app', text: `e${i}` });
    assert.equal(list.length, 100);
    assert.equal(list[99].text, 'e149');
  });
});
