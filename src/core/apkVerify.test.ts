import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import {
  computeDownloadChunks,
  hasApkZipMagic,
  hasWindowsPeMagic,
  verifyApkBinary,
  verifyWindowsExeBinary,
} from './apkVerify';

test('hasApkZipMagic accepts PK\\x03\\x04 and rejects HTML documents', () => {
  assert.equal(hasApkZipMagic(new Uint8Array([0x50, 0x4b, 0x03, 0x04, 0x14])), true);
  assert.equal(hasApkZipMagic(new TextEncoder().encode('<!DOCTYPE html><html>')), false);
});

test('verifyApkBinary rejects small HTML redirects and mismatched sizes', async () => {
  const html = new TextEncoder().encode('<!DOCTYPE html><html><body>cookie check</body></html>');
  const htmlRes = await verifyApkBinary(html, 5_000_000, null);
  assert.equal(htmlRes.valid, false);

  const fakeApk = new Uint8Array(70_000);
  fakeApk.set([0x50, 0x4b, 0x03, 0x04], 0);
  const sizeMismatch = await verifyApkBinary(fakeApk, 80_000, null);
  assert.equal(sizeMismatch.valid, false);
});

test('verifyApkBinary validates matching APK size and SHA-256 checksum', async () => {
  const fakeApk = new Uint8Array(70_000);
  fakeApk.set([0x50, 0x4b, 0x03, 0x04], 0);
  for (let i = 4; i < fakeApk.length; i += 1) fakeApk[i] = i & 0xff;

  const expectedSha = crypto.createHash('sha256').update(fakeApk).digest('hex');
  const ok = await verifyApkBinary(fakeApk, fakeApk.byteLength, expectedSha);
  assert.equal(ok.valid, true);
  assert.equal(ok.computedSha256, expectedSha);

  const badSha = await verifyApkBinary(fakeApk, fakeApk.byteLength, '0'.repeat(64));
  assert.equal(badSha.valid, false);
});

test('computeDownloadChunks covers exact byte ranges without gaps or overlap', () => {
  const chunks = computeDownloadChunks(10_500_000, 4 * 1024 * 1024);
  assert.equal(chunks.length, 3);
  assert.deepEqual(chunks[0], { offset: 0, length: 4 * 1024 * 1024 });
  assert.deepEqual(chunks[1], { offset: 4 * 1024 * 1024, length: 4 * 1024 * 1024 });
  assert.equal(chunks[2].offset, 8 * 1024 * 1024);
  const total = chunks.reduce((sum, c) => sum + c.length, 0);
  assert.equal(total, 10_500_000);
});

test('hasWindowsPeMagic & verifyWindowsExeBinary validate MZ+PE header, size, and SHA-256', async () => {
  const html = new TextEncoder().encode('<!DOCTYPE html><html><body>10KB error</body></html>');
  assert.equal(hasWindowsPeMagic(html), false);
  const htmlRes = await verifyWindowsExeBinary(html, 114_000_000, null);
  assert.equal(htmlRes.valid, false);

  const fakeExe = new Uint8Array(1_100_000);
  fakeExe[0] = 0x4d; // 'M'
  fakeExe[1] = 0x5a; // 'Z'
  fakeExe[0x3c] = 0x80; // PE offset = 0x80
  fakeExe.set([0x50, 0x45, 0x00, 0x00], 0x80); // 'PE\0\0'
  assert.equal(hasWindowsPeMagic(fakeExe), true);

  const sha = crypto.createHash('sha256').update(fakeExe).digest('hex');
  const ok = await verifyWindowsExeBinary(fakeExe, fakeExe.byteLength, sha);
  assert.equal(ok.valid, true);
  assert.equal(ok.computedSha256, sha);

  const bad = await verifyWindowsExeBinary(fakeExe, fakeExe.byteLength, 'f'.repeat(64));
  assert.equal(bad.valid, false);
});
