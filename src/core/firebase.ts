import { initializeApp } from 'firebase/app';
import { getAuth, GoogleAuthProvider } from 'firebase/auth';
import { doc, getDocFromServer, initializeFirestore } from 'firebase/firestore';
import firebaseConfig from '../../firebase-applet-config.json';

// On Android Capacitor, CapacitorHttp monkey-patches window.fetch and buffers POST responses,
// which breaks Firestore WebChannel long-polling streams. Google/Firebase endpoints send full CORS
// headers for https://localhost, so route them through the unpatched WebView fetch instead.
const FIREBASE_CORS_HOST_RE =
  /(?:^|\.)(?:firestore\.googleapis\.com|identitytoolkit\.googleapis\.com|securetoken\.googleapis\.com|firebaseapp\.com|firebaseio\.com)$/i;

function installNativeFirebaseFetchBypass(): void {
  if (typeof window === 'undefined') return;
  const win = window as unknown as {
    Capacitor?: { isNativePlatform?: () => boolean };
    CapacitorWebFetch?: typeof window.fetch;
    __viewerFirebaseFetchPatched?: boolean;
  };
  if (win.__viewerFirebaseFetchPatched) return;
  if (!win.Capacitor?.isNativePlatform?.() || typeof win.CapacitorWebFetch !== 'function') return;

  const nativeFetch = win.CapacitorWebFetch.bind(window);
  const patchedFetch = window.fetch.bind(window);
  win.__viewerFirebaseFetchPatched = true;

  window.fetch = ((resource: RequestInfo | URL, init?: RequestInit) => {
    try {
      const rawUrl =
        typeof resource === 'string'
          ? resource
          : resource instanceof URL
            ? resource.toString()
            : resource?.url || '';
      if (rawUrl.startsWith('https://')) {
        const host = new URL(rawUrl).hostname;
        if (FIREBASE_CORS_HOST_RE.test(host)) {
          return nativeFetch(resource, init);
        }
      }
    } catch {
      // fall through to default fetch
    }
    return patchedFetch(resource, init);
  }) as typeof window.fetch;
}

installNativeFirebaseFetchBypass();

const app = initializeApp(firebaseConfig);
export const db = initializeFirestore(
  app,
  { experimentalAutoDetectLongPolling: true },
  firebaseConfig.firestoreDatabaseId,
);
export const auth = getAuth(app);
export const googleProvider = new GoogleAuthProvider();

export enum OperationType {
  CREATE = 'create',
  UPDATE = 'update',
  DELETE = 'delete',
  LIST = 'list',
  GET = 'get',
  WRITE = 'write',
}

/**
 * Notes what failed and passes the original error on, so the caller can tell "offline" from "refused".
 * Only the kind of failure is logged: no address, no user id, no document content.
 */
export function handleFirestoreError(
  error: unknown,
  operationType: OperationType,
  path: string | null,
): never {
  const code = (error as { code?: unknown })?.code;
  const doc = path ? path.replace(/^users\/[^/]+/, 'users/*') : 'unknown';
  console.warn(`Cloud sync: ${operationType} ${doc} failed (${typeof code === 'string' ? code : 'unknown'}).`);
  throw error instanceof Error ? error : new Error('Cloud sync failed.');
}

async function testConnection(): Promise<void> {
  if (typeof window === 'undefined') return;
  try {
    await getDocFromServer(doc(db, 'test', 'connection'));
  } catch (error) {
    if (error instanceof Error && error.message.includes('the client is offline')) {
      console.error('Please check your Firebase configuration.');
    }
  }
}

void testConnection();
