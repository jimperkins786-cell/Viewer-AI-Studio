import crypto from 'node:crypto';

const STATE_TTL_MS = 10 * 60 * 1000;
const MAX_PENDING_STATES = 500;

interface PendingStateEntry {
  nonceHash: string;
  redirectUri: string;
  expiresAt: number;
}

const globalStore = globalThis as typeof globalThis & {
  __viewerOAuthStates?: Map<string, PendingStateEntry>;
};

const pendingStates = (globalStore.__viewerOAuthStates ??= new Map());

export const STATE_COOKIE_NAME = 'viewer_oauth_nonce';

export function getAppUrl(): string {
  const raw = process.env['APP_URL'] || 'http://localhost:3000';
  return raw.replace(/\/+$/, '');
}

export function getExpectedOrigin(): string {
  try {
    return new URL(getAppUrl()).origin;
  } catch {
    return 'http://localhost:3000';
  }
}

export function isAllowedRequestOrigin(
  originHeader: string | undefined,
  hostHeader?: string | undefined,
): boolean {
  // Same-origin non-CORS requests (e.g. curl/native) without Origin header are permitted only when no browser cross-origin is sent
  if (!originHeader) return true;
  if (originHeader === getExpectedOrigin()) return true;
  // Permit local dev & desktop loopback origins
  if (
    originHeader === 'http://localhost:3000' ||
    originHeader === 'http://127.0.0.1:3000'
  ) {
    return true;
  }
  if (hostHeader) {
    try {
      const originHost = new URL(originHeader).host;
      if (originHost === hostHeader) return true;
    } catch {
      return false;
    }
  }
  return false;
}

export function getWebCallbackRedirectUri(): string {
  if (process.env['REDDIT_REDIRECT_URI']) {
    return process.env['REDDIT_REDIRECT_URI'].trim();
  }
  return `${getAppUrl()}/auth/callback`;
}

function sha256Hex(value: string): string {
  return crypto.createHash('sha256').update(value, 'utf8').digest('hex');
}

export function createOAuthState(redirectUri: string): { state: string; nonce: string } {
  const now = Date.now();
  for (const [key, entry] of pendingStates.entries()) {
    if (entry.expiresAt <= now) pendingStates.delete(key);
  }
  while (pendingStates.size >= MAX_PENDING_STATES) {
    const oldest = pendingStates.keys().next().value;
    if (!oldest) break;
    pendingStates.delete(oldest);
  }
  const state = `vw_${crypto.randomBytes(24).toString('hex')}`;
  const nonce = crypto.randomBytes(24).toString('hex');
  pendingStates.set(state, {
    nonceHash: sha256Hex(nonce),
    redirectUri,
    expiresAt: now + STATE_TTL_MS,
  });
  return { state, nonce };
}

export function consumeOAuthState(
  incomingState: string | undefined,
  cookieNonce: string | undefined,
): { valid: boolean; redirectUri?: string } {
  if (!incomingState || !cookieNonce) return { valid: false };
  const entry = pendingStates.get(incomingState);
  if (!entry) return { valid: false };
  pendingStates.delete(incomingState);
  if (entry.expiresAt <= Date.now()) return { valid: false };

  const expectedBuf = Buffer.from(entry.nonceHash, 'utf8');
  const actualBuf = Buffer.from(sha256Hex(cookieNonce), 'utf8');
  const valid =
    expectedBuf.length === actualBuf.length &&
    crypto.timingSafeEqual(expectedBuf, actualBuf);
  return valid ? { valid: true, redirectUri: entry.redirectUri } : { valid: false };
}

export function renderOAuthCallbackHtml(
  success: boolean,
  errorMessage?: string,
): string {
  const payload = success
    ? { type: 'OAUTH_AUTH_SUCCESS' }
    : { type: 'OAUTH_AUTH_ERROR', error: errorMessage || 'Authentication failed' };
  const safeJson = JSON.stringify(payload).replace(/</g, '\\u003c');
  const statusText = success
    ? 'Connected to Reddit. This window will close automatically.'
    : 'Sign-in could not be completed. You can close this window and try again.';

  return `<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1" />
    <title>Viewer — Reddit Sign-In</title>
    <style>
      body { font-family: system-ui, sans-serif; background: #0f1115; color: #f3f4f6; display: grid; place-items: center; min-height: 100vh; margin: 0; }
      .box { max-width: 380px; padding: 24px; border-radius: 12px; background: #161920; border: 1px solid #262b36; text-align: center; }
      p { margin: 0; font-size: 14px; line-height: 1.5; color: #cbd5e1; }
    </style>
  </head>
  <body>
    <div class="box"><p>${statusText}</p></div>
    <script>
      (function () {
        var msg = ${safeJson};
        try {
          if (typeof BroadcastChannel !== 'undefined') {
            var bc = new BroadcastChannel('viewer_oauth_channel');
            bc.postMessage(msg);
            bc.close();
          }
        } catch (e) {}
        if (window.opener) {
          window.opener.postMessage(msg, window.location.origin);
          window.close();
        } else {
          setTimeout(function () {
            window.close();
            window.location.href = '/';
          }, 250);
        }
      })();
    </script>
  </body>
</html>`;
}
