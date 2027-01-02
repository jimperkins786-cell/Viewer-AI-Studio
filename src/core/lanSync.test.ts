import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { formatLanPin, normalizeLanPin, normalizeLaptopAddress } from './lanSync';

describe('lanSync helpers', () => {
  it('normalizes private LAN IPv4 addresses with default port 3000', () => {
    assert.deepEqual(normalizeLaptopAddress('192.168.1.42'), {
      origin: 'http://192.168.1.42:3000',
      display: '192.168.1.42:3000',
    });
    assert.deepEqual(normalizeLaptopAddress('http://10.0.0.15:3005/'), {
      origin: 'http://10.0.0.15:3005',
      display: '10.0.0.15:3005',
    });
    assert.deepEqual(normalizeLaptopAddress('172.16.4.8:3000'), {
      origin: 'http://172.16.4.8:3000',
      display: '172.16.4.8:3000',
    });
    assert.deepEqual(normalizeLaptopAddress('my-laptop.local:3000'), {
      origin: 'http://my-laptop.local:3000',
      display: 'my-laptop.local:3000',
    });
  });

  it('rejects public internet hosts and invalid ports', () => {
    assert.equal(normalizeLaptopAddress('https://evil.example.com:3000'), null);
    assert.equal(normalizeLaptopAddress('8.8.8.8:3000'), null);
    assert.equal(normalizeLaptopAddress('172.32.0.1:3000'), null);
    assert.equal(normalizeLaptopAddress('192.168.1.42:80'), null);
    assert.equal(normalizeLaptopAddress('not a url'), null);
  });

  it('normalizes and formats 6-digit pairing PINs', () => {
    assert.equal(normalizeLanPin('482 917'), '482917');
    assert.equal(normalizeLanPin('482-917'), '482917');
    assert.equal(normalizeLanPin('48291'), null);
    assert.equal(normalizeLanPin('abcdef'), null);
    assert.equal(formatLanPin('482917'), '482 917');
  });
});
