import {
  getRedirectResult,
  GoogleAuthProvider,
  onAuthStateChanged,
  signInWithCredential,
  signInWithPopup,
  signOut,
  type Unsubscribe,
  type User,
  type UserCredential,
} from 'firebase/auth';
import {
  doc,
  getDoc,
  onSnapshot,
  runTransaction,
  serverTimestamp,
  setDoc,
} from 'firebase/firestore';
import { auth, db, googleProvider, handleFirestoreError, OperationType } from './firebase';
import {
  decodeCloudPairingToken,
  encodeCloudPairingToken,
} from './cloudSyncPairing';
import {
  cloudDocToPrefs,
  isValidFirestoreId,
  mergeCloudPrefs,
  mergeCloudStats,
  type CloudMergeResult,
} from './cloudSyncSanitizer';
import { decodeCloudStats } from './statsWire';
import type { ActivityStatsLedger } from './activityStats';
import type { PersistedPrefsPayload } from './apiClient';

export interface CloudSyncUser {
  uid: string;
  displayName: string;
  email: string;
  photoURL: string | null;
  emailVerified: boolean;
}

export const CLOUD_PAIRING_REQUIRED_CODE = 'viewer/cloud-pairing-required';

function toCloudUser(user: User | null): CloudSyncUser | null {
  if (!user) return null;
  return {
    uid: user.uid,
    displayName: (user.displayName || 'Viewer User').slice(0, 120),
    email: user.email || '',
    photoURL: user.photoURL || null,
    emailVerified: Boolean(user.emailVerified),
  };
}

const ensuredAnchors = new Set<string>();

let lastGoogleOAuthCred: {
  idToken?: string;
  accessToken?: string;
  email?: string;
  capturedAt: number;
} | null = null;

function captureOAuthCredential(res: UserCredential | null): void {
  if (!res) return;
  try {
    const cred = GoogleAuthProvider.credentialFromResult(res);
    if (cred?.idToken || cred?.accessToken) {
      lastGoogleOAuthCred = {
        idToken: cred.idToken || undefined,
        accessToken: cred.accessToken || undefined,
        email: res.user?.email || undefined,
        capturedAt: Date.now(),
      };
    }
  } catch {
    // ignore if credential extraction is unavailable
  }
}

export function isNativeWebView(): boolean {
  if (typeof window === 'undefined') return false;
  const cap = (window as unknown as { Capacitor?: { isNativePlatform?: () => boolean } }).Capacitor;
  return Boolean(cap?.isNativePlatform?.());
}

export function subscribeCloudAuth(cb: (user: CloudSyncUser | null) => void): Unsubscribe {
  void getRedirectResult(auth)
    .then(async (res) => {
      captureOAuthCredential(res);
      const user = toCloudUser(res?.user ?? null);
      if (user && user.emailVerified) {
        await ensureUserSyncAnchor(user);
      }
    })
    .catch(() => {
      // ignore absent/cancelled redirect
    });
  return onAuthStateChanged(auth, (u) => {
    cb(toCloudUser(u));
  });
}

export async function signInCloudSync(): Promise<CloudSyncUser | null> {
  if (isNativeWebView()) {
    const err = new Error('Use a Cloud Sync pairing token from Chrome to link your Android device.');
    (err as { code?: string }).code = CLOUD_PAIRING_REQUIRED_CODE;
    throw err;
  }
  try {
    const res = await signInWithPopup(auth, googleProvider);
    captureOAuthCredential(res);
    const user = toCloudUser(res.user);
    if (user && user.emailVerified) {
      await ensureUserSyncAnchor(user);
    }
    return user;
  } catch (err) {
    const code = (err as { code?: string })?.code || '';
    if (
      code === 'auth/popup-blocked' ||
      code === 'auth/operation-not-supported-in-this-environment'
    ) {
      const pairingErr = new Error('Direct browser sign-in is required on this host.');
      (pairingErr as { code?: string }).code = CLOUD_PAIRING_REQUIRED_CODE;
      throw pairingErr;
    }
    throw err;
  }
}

export function hasCachedPairingCredential(): boolean {
  const MAX_AGE_MS = 45 * 60 * 1000;
  return Boolean(
    lastGoogleOAuthCred &&
      Date.now() - lastGoogleOAuthCred.capturedAt < MAX_AGE_MS &&
      (lastGoogleOAuthCred.idToken || lastGoogleOAuthCred.accessToken),
  );
}

export async function mintCloudPairingToken(forceRefresh = false): Promise<string> {
  if (!forceRefresh && hasCachedPairingCredential() && lastGoogleOAuthCred) {
    return encodeCloudPairingToken(lastGoogleOAuthCred);
  }

  const res = await signInWithPopup(auth, googleProvider);
  captureOAuthCredential(res);
  const user = toCloudUser(res.user);
  if (user && user.emailVerified) {
    await ensureUserSyncAnchor(user);
  }
  if (!lastGoogleOAuthCred) {
    throw new Error('Google sign-in did not return a linkable token. Please try again.');
  }
  return encodeCloudPairingToken(lastGoogleOAuthCred);
}

export async function signInCloudSyncWithPairingToken(rawInput: string): Promise<CloudSyncUser> {
  const decoded = decodeCloudPairingToken(rawInput);
  if (!decoded) {
    throw new Error(
      'Invalid sign-in link or pairing token. Copy the full firebaseapp.com URL after signing in with Google (or a viewer-sync: token) and try again.',
    );
  }
  const credential = GoogleAuthProvider.credential(
    decoded.idToken ?? null,
    decoded.accessToken ?? null,
  );
  let res: UserCredential;
  try {
    res = await signInWithCredential(auth, credential);
  } catch (err) {
    const code = typeof (err as { code?: unknown })?.code === 'string' ? (err as { code: string }).code : '';
    const msg = err instanceof Error ? err.message : '';
    if (
      code === 'auth/invalid-credential' ||
      code === 'auth/user-token-expired' ||
      /INVALID_IDP_RESPONSE|Token used too late|expired/i.test(msg)
    ) {
      throw new Error(
        'That Google sign-in link has expired or is incomplete. Click "1. Sign in with Google" to get a fresh link and paste it right away.',
      );
    }
    throw err;
  }
  const user = toCloudUser(res.user);
  if (!user) {
    throw new Error('Could not complete Google Cloud Sync sign-in.');
  }
  lastGoogleOAuthCred = {
    idToken: decoded.idToken,
    accessToken: decoded.accessToken,
    email: user.email || decoded.email,
    capturedAt: Date.now(),
  };
  if (user.emailVerified) {
    await ensureUserSyncAnchor(user);
  }
  return user;
}

export async function signOutCloudSync(): Promise<void> {
  ensuredAnchors.clear();
  lastGoogleOAuthCred = null;
  await signOut(auth);
}

export async function ensureUserSyncAnchor(user: CloudSyncUser): Promise<void> {
  if (!user.emailVerified || !isValidFirestoreId(user.uid)) return;
  if (ensuredAnchors.has(user.uid)) return;
  const path = `users/${user.uid}`;
  const ref = doc(db, 'users', user.uid);
  try {
    const snap = await getDoc(ref);
    if (!snap.exists()) {
      await setDoc(ref, {
        ownerId: user.uid,
        displayName: (user.displayName || 'Viewer User').slice(0, 120),
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }
    ensuredAnchors.add(user.uid);
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

const TRANSACTION_TIMEOUT_MS = 30_000;

/**
 * Reads the stored document, merges this device's data into it and writes the result, as one
 * transaction: if another device writes in between, Firestore runs it again on the newer document.
 * Nothing is written when the stored document already has everything.
 */
async function syncDocument(
  user: CloudSyncUser,
  name: 'prefs' | 'stats',
  merge: (stored: Record<string, unknown> | null) => CloudMergeResult<object>,
): Promise<{ stored: Record<string, unknown> | null; wrote: boolean } | null> {
  if (!user.emailVerified || !isValidFirestoreId(user.uid)) return null;
  await ensureUserSyncAnchor(user);
  const ref = doc(db, 'users', user.uid, 'sync', name);
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      runTransaction(db, async (tx) => {
        const snap = await tx.get(ref);
        const stored = snap.exists() ? (snap.data() as Record<string, unknown>) : null;
        const { fields, changed } = merge(stored);
        if (!stored) {
          tx.set(ref, { ...fields, createdAt: serverTimestamp(), updatedAt: serverTimestamp() });
        } else if (changed) {
          tx.update(ref, { ...fields, updatedAt: serverTimestamp() });
        }
        return { stored, wrote: !stored || changed };
      }),
      new Promise<never>((_, reject) => {
        timer = setTimeout(
          () => reject(Object.assign(new Error('Cloud sync timed out.'), { code: 'deadline-exceeded' })),
          TRANSACTION_TIMEOUT_MS,
        );
      }),
    ]);
  } catch (error) {
    return handleFirestoreError(error, OperationType.WRITE, `users/${user.uid}/sync/${name}`);
  } finally {
    if (timer) clearTimeout(timer);
  }
}

/** Returns what other devices had stored, for this device to take in. */
export async function syncCloudPrefs(
  user: CloudSyncUser,
  getLocal: () => PersistedPrefsPayload,
): Promise<PersistedPrefsPayload | null> {
  const res = await syncDocument(user, 'prefs', (stored) => mergeCloudPrefs(stored, getLocal(), user.uid));
  return res?.stored ? cloudDocToPrefs(res.stored) : null;
}

export async function syncCloudStats(
  user: CloudSyncUser,
  getLocal: () => ActivityStatsLedger,
): Promise<ActivityStatsLedger | null> {
  const res = await syncDocument(user, 'stats', (stored) => mergeCloudStats(stored, getLocal(), user.uid));
  return res?.stored ? decodeCloudStats(res.stored) : null;
}

/**
 * Live updates for one document. Firestore ends a listener for good after an error, so `onError` is
 * where the caller plans to subscribe again.
 */
function subscribeDocument(
  user: CloudSyncUser,
  name: 'prefs' | 'stats',
  onData: (data: Record<string, unknown>) => void,
  onError: (error: unknown) => void,
): Unsubscribe {
  if (!user.emailVerified || !isValidFirestoreId(user.uid)) return () => {};
  return onSnapshot(
    doc(db, 'users', user.uid, 'sync', name),
    (snap) => {
      if (snap.exists() && !snap.metadata.hasPendingWrites) onData(snap.data() as Record<string, unknown>);
    },
    onError,
  );
}

export function subscribeCloudPrefs(
  user: CloudSyncUser,
  onRemotePrefs: (prefs: PersistedPrefsPayload) => void,
  onError: (error: unknown) => void,
): Unsubscribe {
  return subscribeDocument(user, 'prefs', (data) => onRemotePrefs(cloudDocToPrefs(data)), onError);
}

export function subscribeCloudStats(
  user: CloudSyncUser,
  onRemoteStats: (ledger: ActivityStatsLedger) => void,
  onError: (error: unknown) => void,
): Unsubscribe {
  return subscribeDocument(user, 'stats', (data) => onRemoteStats(decodeCloudStats(data)), onError);
}

export function getActiveCloudSyncUser(): CloudSyncUser | null {
  return toCloudUser(auth.currentUser);
}
