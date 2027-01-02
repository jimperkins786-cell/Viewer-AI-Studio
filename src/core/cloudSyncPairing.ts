import firebaseConfig from '../../firebase-applet-config.json';

export interface CloudPairingPayload {
  v: 1;
  idToken?: string;
  accessToken?: string;
  email?: string;
  issuedAt: number;
}

export const CLOUD_PAIRING_PREFIX = 'viewer-sync:';
export const CLOUD_PAIRING_HASH_KEY = 'cloud_sync_pair';
export const FIREBASE_AUTH_HANDLER_URL = `https://${firebaseConfig.authDomain}/__/auth/handler`;
export const GOOGLE_OAUTH_CLIENT_ID = firebaseConfig.oAuthClientId;

function randomNonce(): string {
  try {
    if (typeof crypto !== 'undefined' && typeof crypto.getRandomValues === 'function') {
      const bytes = new Uint8Array(16);
      crypto.getRandomValues(bytes);
      return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
    }
  } catch {
    // fallback below
  }
  return `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 12)}`;
}

/**
 * Direct Google Sign-In URL using the Firebase project's own permanent OAuth client and
 * Firebase auth handler redirect URI. Works from Android APK, Windows EXE, and any web host
 * without depending on temporary AI Studio preview URLs or Firebase authorizedDomains popups.
 */
export function buildDirectGoogleAuthUrl(nonce = randomNonce()): string {
  const url = new URL('https://accounts.google.com/o/oauth2/auth');
  url.searchParams.set('client_id', GOOGLE_OAUTH_CLIENT_ID);
  url.searchParams.set('redirect_uri', FIREBASE_AUTH_HANDLER_URL);
  url.searchParams.set('response_type', 'id_token token');
  url.searchParams.set('scope', 'openid email profile');
  url.searchParams.set('nonce', nonce);
  url.searchParams.set('prompt', 'select_account');
  return url.toString();
}

function toBase64Url(str: string): string {
  const bytes = new TextEncoder().encode(str);
  let binary = '';
  for (let i = 0; i < bytes.length; i += 1) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
}

function fromBase64Url(b64: string): string {
  const padded = b64.replace(/-/g, '+').replace(/_/g, '/') + '='.repeat((4 - (b64.length % 4)) % 4);
  const binary = atob(padded);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) {
    bytes[i] = binary.charCodeAt(i);
  }
  return new TextDecoder().decode(bytes);
}

function extractJwtEmail(jwt: string): string | undefined {
  const parts = jwt.split('.');
  if (parts.length !== 3) return undefined;
  try {
    const payload = JSON.parse(fromBase64Url(parts[1])) as { email?: unknown };
    if (typeof payload?.email === 'string' && payload.email.includes('@')) {
      return payload.email.slice(0, 120);
    }
  } catch {
    // ignore malformed JWT payload
  }
  return undefined;
}

function looksLikeJwt(value: string): boolean {
  return /^eyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}$/.test(value);
}

export function encodeCloudPairingToken(input: {
  idToken?: string | null;
  accessToken?: string | null;
  email?: string | null;
}): string {
  const idToken = typeof input.idToken === 'string' ? input.idToken.trim() : '';
  const accessToken = typeof input.accessToken === 'string' ? input.accessToken.trim() : '';
  if (!idToken && !accessToken) {
    throw new Error('Google sign-in did not return an OAuth token.');
  }
  const email = input.email || (idToken ? extractJwtEmail(idToken) : undefined);
  const payload: CloudPairingPayload = {
    v: 1,
    ...(idToken ? { idToken } : {}),
    ...(accessToken ? { accessToken } : {}),
    ...(email ? { email: email.slice(0, 120) } : {}),
    issuedAt: Date.now(),
  };
  return `${CLOUD_PAIRING_PREFIX}${toBase64Url(JSON.stringify(payload))}`;
}

function safeDecode(value: string): string {
  let out = value;
  for (let i = 0; i < 3; i += 1) {
    if (!/%[0-9A-Fa-f]{2}/.test(out)) break;
    try {
      const next = decodeURIComponent(out);
      if (next === out) break;
      out = next;
    } catch {
      break;
    }
  }
  return out;
}

function cleanInput(rawInput: string): string {
  return String(rawInput || '')
    .replace(/[\u200B-\u200D\uFEFF]/g, '')
    .trim()
    .replace(/^["'`<(\[]+/, '')
    .replace(/["'`>)\]]+$/, '')
    .trim();
}

function extractDirectGoogleOAuthPayload(text: string): CloudPairingPayload | null {
  const candidates = [text, safeDecode(text)];
  for (const src of candidates) {
    // Extract id_token / access_token from URL hash/query params (e.g. firebaseapp.com/__/auth/handler#access_token=...&id_token=...)
    const idMatch = src.match(/(?:^|[#?&\s])id_token=([^&#\s"'<>]+)/i);
    const accMatch = src.match(/(?:^|[#?&\s])access_token=([^&#\s"'<>]+)/i);
    const rawId = idMatch?.[1] ? safeDecode(idMatch[1]).replace(/\s+/g, '') : '';
    const rawAcc = accMatch?.[1] ? safeDecode(accMatch[1]).replace(/\s+/g, '') : '';

    const idToken =
      rawId.length >= 20 && rawId.length <= 6000 && looksLikeJwt(rawId) ? rawId : undefined;
    const accessToken =
      rawAcc.length >= 20 && rawAcc.length <= 6000 && /^[A-Za-z0-9._~+/-]+=*$/.test(rawAcc)
        ? rawAcc
        : undefined;

    if (idToken || accessToken) {
      const email = idToken ? extractJwtEmail(idToken) : undefined;
      return {
        v: 1,
        ...(idToken ? { idToken } : {}),
        ...(accessToken ? { accessToken } : {}),
        ...(email ? { email } : {}),
        issuedAt: Date.now(),
      };
    }
  }

  // Bare Google ID token (JWT) pasted directly
  const compact = text.replace(/\s+/g, '');
  if (compact.length >= 40 && compact.length <= 6000 && looksLikeJwt(compact)) {
    const email = extractJwtEmail(compact);
    return {
      v: 1,
      idToken: compact,
      ...(email ? { email } : {}),
      issuedAt: Date.now(),
    };
  }

  return null;
}

function extractRawPairingCandidate(rawInput: string): string {
  const text = cleanInput(rawInput);
  if (!text) return '';

  const decodedWhole = safeDecode(text);

  // 1. Look for explicit cloud_sync_pair= or pair= query/hash param
  const paramMatch = text.match(/(?:^|[#?&])(?:cloud_sync_pair|pair)=([^&#\s"'<>]+)/i);
  if (paramMatch?.[1]) {
    const val = safeDecode(paramMatch[1]).replace(/[\r\n\s]+/g, '').replace(/[#.,;!?]+$/, '');
    if (val.startsWith(CLOUD_PAIRING_PREFIX)) return val;
    if (/^[A-Za-z0-9_-]{20,}$/.test(val)) return `${CLOUD_PAIRING_PREFIX}${val}`;
  }

  // 2. Look for viewer-sync:<base64url> anywhere inside the text (e.g. copied message or URL)
  for (const source of [text, decodedWhole]) {
    const prefixIdx = source.indexOf(CLOUD_PAIRING_PREFIX);
    if (prefixIdx >= 0) {
      const after = source.slice(prefixIdx + CLOUD_PAIRING_PREFIX.length);
      const beforeDelim = after.split(/[&#?"'<>]/)[0] || '';
      const compact = beforeDelim.replace(/\s+/g, '');
      const tokenMatch = compact.match(/^([A-Za-z0-9_-]+)/);
      if (tokenMatch?.[1]) {
        return `${CLOUD_PAIRING_PREFIX}${tokenMatch[1]}`;
      }
    }
  }

  return text;
}

export function decodeCloudPairingToken(rawInput: string): CloudPairingPayload | null {
  const trimmed = cleanInput(rawInput);
  if (!trimmed || trimmed.length > 16_000) return null;

  // 1. Support viewer-sync:<base64url> pairing tokens & #cloud_sync_pair= URLs
  const candidate = extractRawPairingCandidate(trimmed);
  if (candidate.startsWith(CLOUD_PAIRING_PREFIX)) {
    const encoded = candidate.slice(CLOUD_PAIRING_PREFIX.length).trim();
    if (!encoded || !/^[A-Za-z0-9_-]+$/.test(encoded)) return null;

    try {
      const parsed = JSON.parse(fromBase64Url(encoded)) as Partial<CloudPairingPayload>;
      if (!parsed || parsed.v !== 1) return null;
      const idToken =
        typeof parsed.idToken === 'string' && parsed.idToken.length >= 20 && parsed.idToken.length <= 6000
          ? parsed.idToken
          : undefined;
      const accessToken =
        typeof parsed.accessToken === 'string' &&
        parsed.accessToken.length >= 20 &&
        parsed.accessToken.length <= 6000
          ? parsed.accessToken
          : undefined;
      if (!idToken && !accessToken) return null;
      const email =
        typeof parsed.email === 'string'
          ? parsed.email.slice(0, 120)
          : idToken
            ? extractJwtEmail(idToken)
            : undefined;
      return {
        v: 1,
        ...(idToken ? { idToken } : {}),
        ...(accessToken ? { accessToken } : {}),
        ...(email ? { email } : {}),
        issuedAt: typeof parsed.issuedAt === 'number' ? parsed.issuedAt : 0,
      };
    } catch {
      return null;
    }
  }

  // 2. Support direct Google OAuth redirect URLs (firebaseapp.com/__/auth/handler#access_token=...&id_token=...) and bare JWTs
  return extractDirectGoogleOAuthPayload(trimmed);
}

export interface CloudPairingDiagnosis {
  valid: boolean;
  payload: CloudPairingPayload | null;
  hint: string | null;
}

export function diagnoseCloudPairingInput(rawInput: string): CloudPairingDiagnosis {
  const trimmed = cleanInput(rawInput);
  if (!trimmed) {
    return { valid: false, payload: null, hint: null };
  }
  const payload = decodeCloudPairingToken(trimmed);
  if (payload) {
    return { valid: true, payload, hint: null };
  }
  if (/missing initial state|sessionStorage is inaccessible|IDP-Initiated SAML/i.test(trimmed)) {
    return {
      valid: false,
      payload: null,
      hint: 'You copied the page text instead of the address bar! That "missing initial state" notice on firebaseapp.com is normal — Google sign-in succeeded. Tap the address bar at the very top of your browser, copy the full https://teak-walker-05zxv.firebaseapp.com/__/auth/handler#access_token=… URL, and paste it here.',
    };
  }
  if (/^https?:\/\//i.test(trimmed)) {
    if (/accounts\.google\.com/i.test(trimmed)) {
      return {
        valid: false,
        payload: null,
        hint: 'That is the Google sign-in start page. Pick your Google account in the browser first, then copy the final firebaseapp.com address bar URL and paste it here.',
      };
    }
    if (/firebaseapp\.com\/__\/auth\/handler/i.test(trimmed)) {
      return {
        valid: false,
        payload: null,
        hint: 'That address is missing the #id_token= part at the end. Tap the full address bar in your browser, copy the entire URL, and paste it here.',
      };
    }
    if (trimmed.includes('cloudSyncPair=1') || !trimmed.includes(CLOUD_PAIRING_PREFIX)) {
      return {
        valid: false,
        payload: null,
        hint: 'That link does not contain a sign-in token. Tap “1. Sign in with Google”, pick your account, then copy the full firebaseapp.com URL from the address bar (or paste a viewer-sync: token).',
      };
    }
  }
  if (trimmed.includes(CLOUD_PAIRING_PREFIX)) {
    return {
      valid: false,
      payload: null,
      hint: 'This pairing token looks truncated or incomplete. Copy the entire viewer-sync:… token again and paste it here.',
    };
  }
  return {
    valid: false,
    payload: null,
    hint: `Paste the full firebaseapp.com/__/auth/handler#… URL from the top address bar after signing in with Google, or a "${CLOUD_PAIRING_PREFIX}…" token from your other device.`,
  };
}

export function isAllowedLocalPairReturn(rawUrl: string | null | undefined): string | null {
  if (!rawUrl) return null;
  try {
    const parsed = new URL(rawUrl);
    if (parsed.protocol !== 'http:') return null;
    if (parsed.hostname !== 'localhost' && parsed.hostname !== '127.0.0.1') return null;
    if (parsed.port) {
      const portNum = Number(parsed.port);
      if (!Number.isInteger(portNum) || portNum < 1024 || portNum > 65535) return null;
    }
    return parsed.origin;
  } catch {
    return null;
  }
}

export function buildLocalPairReturnUrl(localOrigin: string, token: string): string | null {
  const safeOrigin = isAllowedLocalPairReturn(localOrigin);
  if (!safeOrigin) return null;
  return `${safeOrigin}/#${CLOUD_PAIRING_HASH_KEY}=${encodeURIComponent(token)}`;
}

export function isUnauthorizedDomainError(err: unknown): boolean {
  if (!err) return false;
  const code = typeof (err as { code?: unknown }).code === 'string' ? (err as { code: string }).code : '';
  const msg = err instanceof Error ? err.message : String(err);
  return code === 'auth/unauthorized-domain' || msg.includes('unauthorized-domain');
}

export function consumeHashPairingToken(): string | null {
  if (typeof window === 'undefined') return null;
  const hash = window.location.hash || '';
  if (
    !hash.includes(`${CLOUD_PAIRING_HASH_KEY}=`) &&
    !hash.includes('id_token=') &&
    !hash.includes('access_token=')
  ) {
    return null;
  }
  const decoded = decodeCloudPairingToken(hash);
  try {
    window.history.replaceState(
      null,
      document.title,
      `${window.location.pathname}${window.location.search}`,
    );
  } catch {
    // ignore history errors in restricted WebViews
  }
  if (!decoded) return null;
  if (hash.includes(`${CLOUD_PAIRING_HASH_KEY}=`)) {
    const idx = hash.indexOf(`${CLOUD_PAIRING_HASH_KEY}=`);
    const slice = hash.slice(idx + CLOUD_PAIRING_HASH_KEY.length + 1);
    const amp = slice.indexOf('&');
    const rawVal = amp >= 0 ? slice.slice(0, amp) : slice;
    try {
      return decodeURIComponent(rawVal);
    } catch {
      return rawVal;
    }
  }
  return hash;
}
