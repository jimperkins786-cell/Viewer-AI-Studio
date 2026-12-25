export interface CloudPairingPayload {
  v: 1;
  idToken?: string;
  accessToken?: string;
  email?: string;
  issuedAt: number;
}

export const CLOUD_PAIRING_PREFIX = 'viewer-sync:';
export const CLOUD_PAIRING_HASH_KEY = 'cloud_sync_pair';
export const AUTHORIZED_CLOUD_SYNC_ORIGIN =
  'https://ais-pre-la4vvjcwevehtsosmgp72f-997093753355.asia-northeast1.run.app';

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
  const payload: CloudPairingPayload = {
    v: 1,
    ...(idToken ? { idToken } : {}),
    ...(accessToken ? { accessToken } : {}),
    ...(input.email ? { email: input.email.slice(0, 120) } : {}),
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

function extractRawPairingCandidate(rawInput: string): string {
  // Strip wrapping quotes, angle brackets, zero-width chars, and whitespace/newlines inside tokens
  let text = String(rawInput || '')
    .replace(/[\u200B-\u200D\uFEFF]/g, '')
    .trim()
    .replace(/^["'`<(\[]+/, '')
    .replace(/["'`>)\]]+$/, '')
    .trim();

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
      // Stop at URL delimiters (&, #, ?) or quotes, but allow line wraps inside pure base64url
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
  const trimmed = String(rawInput || '').trim();
  if (!trimmed || trimmed.length > 16_000) return null;

  const candidate = extractRawPairingCandidate(trimmed);
  if (!candidate.startsWith(CLOUD_PAIRING_PREFIX)) return null;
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
    return {
      v: 1,
      ...(idToken ? { idToken } : {}),
      ...(accessToken ? { accessToken } : {}),
      ...(typeof parsed.email === 'string' ? { email: parsed.email.slice(0, 120) } : {}),
      issuedAt: typeof parsed.issuedAt === 'number' ? parsed.issuedAt : 0,
    };
  } catch {
    return null;
  }
}

export interface CloudPairingDiagnosis {
  valid: boolean;
  payload: CloudPairingPayload | null;
  hint: string | null;
}

export function diagnoseCloudPairingInput(rawInput: string): CloudPairingDiagnosis {
  const trimmed = String(rawInput || '').trim();
  if (!trimmed) {
    return { valid: false, payload: null, hint: null };
  }
  const payload = decodeCloudPairingToken(trimmed);
  if (payload) {
    return { valid: true, payload, hint: null };
  }
  if (/^https?:\/\//i.test(trimmed)) {
    if (trimmed.includes('cloudSyncPair=1') || !trimmed.includes(CLOUD_PAIRING_PREFIX)) {
      return {
        valid: false,
        payload: null,
        hint: 'That looks like the page link before sign-in finished. Open that link in your browser, sign in with Google, then click “Copy Pairing Token” (starts with viewer-sync:) or paste the full return link containing #cloud_sync_pair=.',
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
    hint: `Paste a pairing token starting with "${CLOUD_PAIRING_PREFIX}" or the full return link containing #${CLOUD_PAIRING_HASH_KEY}=.`,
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

export function buildAuthorizedPairingRelayUrl(returnLocalOrigin?: string | null): string {
  const url = new URL(AUTHORIZED_CLOUD_SYNC_ORIGIN);
  url.searchParams.set('cloudSyncPair', '1');
  const safeReturn = isAllowedLocalPairReturn(returnLocalOrigin);
  if (safeReturn) {
    url.searchParams.set('pairReturn', safeReturn);
  }
  return url.toString();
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
  if (!hash.includes(`${CLOUD_PAIRING_HASH_KEY}=`)) return null;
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
