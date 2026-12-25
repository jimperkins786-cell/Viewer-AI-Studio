import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  buildAuthorizedPairingRelayUrl,
  buildLocalPairReturnUrl,
  CLOUD_PAIRING_PREFIX,
  decodeCloudPairingToken,
  encodeCloudPairingToken,
  isAllowedLocalPairReturn,
  isUnauthorizedDomainError,
} from './cloudSyncPairing';

describe('cloudSyncPairing', () => {
  it('round-trips a pairing token with idToken and accessToken', () => {
    const token = encodeCloudPairingToken({
      idToken: 'eyJhbGciOiJSUzI1NiIsInR5cCI6IkpXVCJ9.eyJzdWIiOiIxMjM0NSJ9.signature1234567890',
      accessToken: 'ya29.a0AfH6SMC_example_access_token_value_12345',
      email: 'user@example.com',
    });
    assert.ok(token.startsWith(CLOUD_PAIRING_PREFIX));

    const decoded = decodeCloudPairingToken(token);
    assert.ok(decoded);
    assert.equal(decoded.v, 1);
    assert.equal(decoded.email, 'user@example.com');
    assert.ok(decoded.idToken?.startsWith('eyJ'));
    assert.ok(decoded.accessToken?.startsWith('ya29.'));
  });

  it('extracts pairing token from a full localhost hash URL', () => {
    const token = encodeCloudPairingToken({
      idToken: 'eyJhbGciOiJSUzI1NiIsInR5cCI6IkpXVCJ9.eyJzdWIiOiI5OTkifQ.sig9876543210',
    });
    const url = buildLocalPairReturnUrl('http://localhost:3000', token);
    assert.ok(url?.startsWith('http://localhost:3000/#cloud_sync_pair='));

    const decoded = decodeCloudPairingToken(url!);
    assert.ok(decoded);
    assert.equal(decoded.idToken, 'eyJhbGciOiJSUzI1NiIsInR5cCI6IkpXVCJ9.eyJzdWIiOiI5OTkifQ.sig9876543210');
  });

  it('rejects malformed or empty pairing tokens', () => {
    assert.equal(decodeCloudPairingToken(''), null);
    assert.equal(decodeCloudPairingToken('not-a-token'), null);
    assert.equal(decodeCloudPairingToken('viewer-sync:%%%invalid%%%'), null);
    assert.throws(() => encodeCloudPairingToken({ idToken: '', accessToken: '' }));
  });

  it('strictly restricts local return URLs to localhost/127.0.0.1 HTTP only', () => {
    assert.equal(isAllowedLocalPairReturn('http://localhost:3000'), 'http://localhost:3000');
    assert.equal(isAllowedLocalPairReturn('http://127.0.0.1:3005/foo'), 'http://127.0.0.1:3005');
    assert.equal(isAllowedLocalPairReturn('https://evil.example.com'), null);
    assert.equal(isAllowedLocalPairReturn('http://localhost.evil.com:3000'), null);
    assert.equal(isAllowedLocalPairReturn('javascript:alert(1)'), null);
    assert.equal(buildLocalPairReturnUrl('https://evil.com', 'viewer-sync:abc'), null);
  });

  it('builds authorized relay URL with safe return origin only', () => {
    const withReturn = buildAuthorizedPairingRelayUrl('http://localhost:3000');
    assert.ok(withReturn.includes('cloudSyncPair=1'));
    assert.ok(withReturn.includes('pairReturn=http%3A%2F%2Flocalhost%3A3000'));

    const stripped = buildAuthorizedPairingRelayUrl('https://evil.example.com');
    assert.ok(stripped.includes('cloudSyncPair=1'));
    assert.ok(!stripped.includes('pairReturn='));
  });

  it('detects Firebase unauthorized-domain errors reliably', () => {
    assert.equal(isUnauthorizedDomainError({ code: 'auth/unauthorized-domain' }), true);
    assert.equal(
      isUnauthorizedDomainError(new Error('Firebase: Error (auth/unauthorized-domain).')),
      true,
    );
    assert.equal(isUnauthorizedDomainError(new Error('Popup closed by user')), false);
  });

  it('decodes noisy pasted links with quotes, whitespace, double-encoding, and trailing #_', async () => {
    const { diagnoseCloudPairingInput } = await import('./cloudSyncPairing');
    const token = encodeCloudPairingToken({
      idToken: 'eyJhbGciOiJSUzI1NiIsInR5cCI6IkpXVCJ9.eyJzdWIiOiIxMjMifQ.sig_noisy_test_12345',
      email: 'desktop@example.com',
    });
    const doubleEncoded = `  "http://localhost:3000/#cloud_sync_pair=${encodeURIComponent(encodeURIComponent(token))}#_"  `;
    const decoded = decodeCloudPairingToken(doubleEncoded);
    assert.ok(decoded);
    assert.equal(decoded.email, 'desktop@example.com');

    const wrappedMessage = `Here is your link:\n${token}\n`;
    assert.ok(decodeCloudPairingToken(wrappedMessage));

    const bareUrl = diagnoseCloudPairingInput('https://ais-pre-la4vvjcwevehtsosmgp72f-997093753355.asia-northeast1.run.app/?cloudSyncPair=1');
    assert.equal(bareUrl.valid, false);
    assert.ok(bareUrl.hint && bareUrl.hint.includes('Copy Pairing Token'));

    const validDiag = diagnoseCloudPairingInput(doubleEncoded);
    assert.equal(validDiag.valid, true);
    assert.equal(validDiag.hint, null);
  });
});
