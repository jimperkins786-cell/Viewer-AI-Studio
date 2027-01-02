import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  buildDirectGoogleAuthUrl,
  buildLocalPairReturnUrl,
  CLOUD_PAIRING_PREFIX,
  decodeCloudPairingToken,
  diagnoseCloudPairingInput,
  encodeCloudPairingToken,
  FIREBASE_AUTH_HANDLER_URL,
  GOOGLE_OAUTH_CLIENT_ID,
  isAllowedLocalPairReturn,
  isUnauthorizedDomainError,
} from './cloudSyncPairing';

function makeFakeJwt(payloadObj: Record<string, unknown>): string {
  const b64 = (obj: unknown) =>
    Buffer.from(JSON.stringify(obj))
      .toString('base64')
      .replace(/\+/g, '-')
      .replace(/\//g, '_')
      .replace(/=+$/g, '');
  return `${b64({ alg: 'RS256', typ: 'JWT' })}.${b64(payloadObj)}.fake_signature_1234567890`;
}

describe('cloudSyncPairing', () => {
  it('builds a direct Google OAuth URL using the permanent Firebase auth handler (never temporary preview URLs)', () => {
    const raw = buildDirectGoogleAuthUrl('nonce_abc_123');
    const url = new URL(raw);
    assert.equal(url.origin, 'https://accounts.google.com');
    assert.equal(url.pathname, '/o/oauth2/auth');
    assert.equal(url.searchParams.get('client_id'), GOOGLE_OAUTH_CLIENT_ID);
    assert.equal(url.searchParams.get('redirect_uri'), FIREBASE_AUTH_HANDLER_URL);
    assert.equal(url.searchParams.get('response_type'), 'id_token token');
    assert.equal(url.searchParams.get('nonce'), 'nonce_abc_123');
    assert.ok(url.searchParams.get('scope')?.includes('openid'));
    assert.ok(url.searchParams.get('scope')?.includes('email'));
    assert.ok(!raw.includes('ais-pre-'));
    assert.ok(!raw.includes('ais-dev-'));
  });

  it('parses a full firebaseapp.com/__/auth/handler#access_token=...&id_token=... redirect URL and extracts email', () => {
    const jwt = makeFakeJwt({ sub: '12345', email: 'alice@gmail.com', email_verified: true });
    const redirectUrl = `${FIREBASE_AUTH_HANDLER_URL}#access_token=ya29.a0AfH6SMC_example_access_token_12345&token_type=Bearer&expires_in=3599&scope=email%20profile%20openid&id_token=${jwt}&authuser=0&prompt=none`;

    const decoded = decodeCloudPairingToken(redirectUrl);
    assert.ok(decoded);
    assert.equal(decoded.idToken, jwt);
    assert.equal(decoded.accessToken, 'ya29.a0AfH6SMC_example_access_token_12345');
    assert.equal(decoded.email, 'alice@gmail.com');

    const diag = diagnoseCloudPairingInput(redirectUrl);
    assert.equal(diag.valid, true);
    assert.equal(diag.hint, null);
    assert.equal(diag.payload?.email, 'alice@gmail.com');
  });

  it('parses a bare Google JWT id_token pasted directly', () => {
    const jwt = makeFakeJwt({ sub: '999', email: 'bob@gmail.com' });
    const decoded = decodeCloudPairingToken(`  "${jwt}"  `);
    assert.ok(decoded);
    assert.equal(decoded.idToken, jwt);
    assert.equal(decoded.email, 'bob@gmail.com');
  });

  it('gives actionable hints for incomplete Google sign-in URLs', () => {
    const startPage = diagnoseCloudPairingInput(buildDirectGoogleAuthUrl('n1'));
    assert.equal(startPage.valid, false);
    assert.ok(startPage.hint?.includes('Pick your Google account'));

    const missingHash = diagnoseCloudPairingInput(FIREBASE_AUTH_HANDLER_URL);
    assert.equal(missingHash.valid, false);
    assert.ok(missingHash.hint?.includes('#id_token='));

    const pageText = diagnoseCloudPairingInput(
      'Unable to process request due to missing initial state. This may happen if browser sessionStorage is inaccessible or accidentally cleared.',
    );
    assert.equal(pageText.valid, false);
    assert.ok(pageText.hint?.includes('address bar'));
  });

  it('round-trips a pairing token with idToken and accessToken', () => {
    const jwt = makeFakeJwt({ sub: '12345', email: 'user@example.com' });
    const token = encodeCloudPairingToken({
      idToken: jwt,
      accessToken: 'ya29.a0AfH6SMC_example_access_token_value_12345',
      email: 'user@example.com',
    });
    assert.ok(token.startsWith(CLOUD_PAIRING_PREFIX));

    const decoded = decodeCloudPairingToken(token);
    assert.ok(decoded);
    assert.equal(decoded.v, 1);
    assert.equal(decoded.email, 'user@example.com');
    assert.equal(decoded.idToken, jwt);
    assert.ok(decoded.accessToken?.startsWith('ya29.'));
  });

  it('extracts pairing token from a full localhost hash URL', () => {
    const jwt = makeFakeJwt({ sub: '999' });
    const token = encodeCloudPairingToken({ idToken: jwt });
    const url = buildLocalPairReturnUrl('http://localhost:3000', token);
    assert.ok(url?.startsWith('http://localhost:3000/#cloud_sync_pair='));

    const decoded = decodeCloudPairingToken(url!);
    assert.ok(decoded);
    assert.equal(decoded.idToken, jwt);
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

  it('detects Firebase unauthorized-domain errors reliably', () => {
    assert.equal(isUnauthorizedDomainError({ code: 'auth/unauthorized-domain' }), true);
    assert.equal(
      isUnauthorizedDomainError(new Error('Firebase: Error (auth/unauthorized-domain).')),
      true,
    );
    assert.equal(isUnauthorizedDomainError(new Error('Popup closed by user')), false);
  });

  it('decodes noisy pasted links with quotes, whitespace, double-encoding, and trailing #_', () => {
    const jwt = makeFakeJwt({ sub: '123', email: 'desktop@example.com' });
    const token = encodeCloudPairingToken({ idToken: jwt, email: 'desktop@example.com' });
    const doubleEncoded = `  "http://localhost:3000/#cloud_sync_pair=${encodeURIComponent(encodeURIComponent(token))}#_"  `;
    const decoded = decodeCloudPairingToken(doubleEncoded);
    assert.ok(decoded);
    assert.equal(decoded.email, 'desktop@example.com');

    const wrappedMessage = `Here is your link:\n${token}\n`;
    assert.ok(decodeCloudPairingToken(wrappedMessage));

    const validDiag = diagnoseCloudPairingInput(doubleEncoded);
    assert.equal(validDiag.valid, true);
    assert.equal(validDiag.hint, null);
  });
});
