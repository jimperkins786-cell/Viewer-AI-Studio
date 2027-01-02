import React, { useEffect, useRef, useState } from 'react';
import {
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  ClipboardPaste,
  Cloud,
  CloudUpload,
  Copy,
  Download,
  ExternalLink,
  KeyRound,
  Laptop,
  Link2,
  LogOut,
  RefreshCw,
  ShieldCheck,
  Smartphone,
  Upload,
  UserCheck,
  Wifi,
} from 'lucide-react';
import {
  apiClient,
  isNativeCapacitor,
  type ApkBuildInfo,
  type DesktopBuildInfo,
} from '../core/apiClient';
import {
  computeDownloadChunks,
  verifyApkBinary,
  verifyWindowsExeBinary,
} from '../core/apkVerify';
import { hasCachedPairingCredential, mintCloudPairingToken } from '../core/cloudSync';
import { AppLink } from './AppLink';
import { feedPath } from '../core/appLinks';
import { describeStatus, type SyncStatus } from '../core/syncChannel';
import {
  buildDirectGoogleAuthUrl,
  buildLocalPairReturnUrl,
  CLOUD_PAIRING_PREFIX,
  decodeCloudPairingToken,
  diagnoseCloudPairingInput,
  isAllowedLocalPairReturn,
} from '../core/cloudSyncPairing';
import {
  formatLanPin,
  loadSavedLanSyncConfig,
  normalizeLanPin,
  normalizeLaptopAddress,
} from '../core/lanSync';
import { extractAuthCodeRobust, hasActionableRedirectInput } from '../core/mediaAccelerator';
import { useViewerStore } from '../store/viewerStore';
import { PWAInstallButton } from './PWAInstallButton';

function formatBytes(bytes: number): string {
  if (!bytes || bytes <= 0) return '—';
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(0)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

const STATUS_DOT = { good: '#34D399', busy: 'var(--text-muted)', bad: '#F87171' };

/** One sentence on whether everything has arrived. */
function SyncStatusLine({ label, status }: { label: string; status: SyncStatus }) {
  const { text, tone } = describeStatus(status);
  return (
    <div className="flex items-start gap-2.5 text-xs" data-testid={`sync-status-${tone}`}>
      <span
        aria-hidden="true"
        className="w-2 h-2 rounded-full mt-1 shrink-0"
        style={{ backgroundColor: STATUS_DOT[tone] }}
      />
      <p className="leading-relaxed min-w-0" style={{ color: 'var(--text-secondary)' }}>
        <span className="font-semibold" style={{ color: 'var(--text-primary)' }}>
          {label}:
        </span>{' '}
        {text}
      </p>
    </div>
  );
}

export function AccountSyncView() {
  const {
    account,
    syncingAccount,
    hydrateAccount,
    syncAccount,
    logoutAccount,
    feeds,
    followedUsers,
    createCustomFeed,
    syncFeedToRedditMulti,
    selectFeed,
    exportBackupJson,
    importBackupJson,
    pushToast,
    cloudUser,
    cloudSyncing,
    syncStatus,
    cloudSyncError,
    cloudPairingNeeded,
    connectCloudSync,
    connectCloudSyncWithToken,
    disconnectCloudSync,
    syncCloudNow,
    syncWithLaptopLan,
    pullFromLaptopServerNow,
  } = useViewerStore();

  const isNative = isNativeCapacitor();
  const isLocalStandalone =
    typeof window !== 'undefined' &&
    !isNative &&
    (window.location.hostname === 'localhost' || window.location.hostname === '127.0.0.1');
  const pairSearchParams =
    typeof window !== 'undefined' ? new URLSearchParams(window.location.search) : null;
  const isPairRelayRequest = pairSearchParams?.get('cloudSyncPair') === '1';
  const safePairReturnOrigin = isAllowedLocalPairReturn(pairSearchParams?.get('pairReturn'));

  const [connecting, setConnecting] = useState(false);
  const [showManualSetup, setShowManualSetup] = useState(isNative || isLocalStandalone);
  const [pastedRedirectUrl, setPastedRedirectUrl] = useState('');
  const [exchanging, setExchanging] = useState(false);
  const [showCloudPairing, setShowCloudPairing] = useState(isNative || isLocalStandalone);
  const [cloudPairInput, setCloudPairInput] = useState('');
  const [directGoogleAuthUrl, setDirectGoogleAuthUrl] = useState(() => buildDirectGoogleAuthUrl());
  const savedLanInit = useRef(loadSavedLanSyncConfig());
  const [lanAddress, setLanAddress] = useState(savedLanInit.current?.address || '');
  const [lanPin, setLanPin] = useState(savedLanInit.current?.pin || '');
  const [lanSyncing, setLanSyncing] = useState(false);
  const [lanError, setLanError] = useState<string | null>(null);
  const [lanLastSyncedAt, setLanLastSyncedAt] = useState<number | null>(
    savedLanInit.current?.lastSyncedAt || null,
  );
  const [laptopLanInfo, setLaptopLanInfo] = useState<{
    addresses: string[];
    pin: string;
    port: number;
    lastPhoneSyncAt: number | null;
  } | null>(null);
  const [rotatingLanPin, setRotatingLanPin] = useState(false);
  const [copiedLanField, setCopiedLanField] = useState<'addr' | 'pin' | null>(null);
  const lastSeenPhoneSyncRef = useRef<number | null>(null);
  const [mintingPairToken, setMintingPairToken] = useState(false);
  const [generatedPairToken, setGeneratedPairToken] = useState<string | null>(null);
  const [copiedPairToken, setCopiedPairToken] = useState(false);
  const [publicUser, setPublicUser] = useState('');
  const [importingPublic, setImportingPublic] = useState(false);
  const [bulkInput, setBulkInput] = useState('');
  const [bulkName, setBulkName] = useState('');
  const [copiedCallback, setCopiedCallback] = useState(false);
  const [copiedSha, setCopiedSha] = useState(false);
  const [copiedExeSha, setCopiedExeSha] = useState(false);
  const [apkInfo, setApkInfo] = useState<ApkBuildInfo | null>(null);
  const [desktopInfo, setDesktopInfo] = useState<DesktopBuildInfo | null>(null);
  const [exeDownloading, setExeDownloading] = useState(false);
  const [exeDownloadProgress, setExeDownloadProgress] = useState<number | null>(null);
  const [exeDownloadError, setExeDownloadError] = useState<string | null>(null);
  const [exeDownloadSuccess, setExeDownloadSuccess] = useState(false);
  const [apkDownloading, setApkDownloading] = useState(false);
  const [apkDownloadProgress, setApkDownloadProgress] = useState<number | null>(null);
  const [apkDownloadError, setApkDownloadError] = useState<string | null>(null);
  const [apkDownloadSuccess, setApkDownloadSuccess] = useState(false);
  const awaitingCloudPairReturnRef = useRef(false);
  const cloudPairInputRef = useRef<HTMLInputElement | null>(null);
  const cloudPairDiagnosis = diagnoseCloudPairingInput(cloudPairInput);

  useEffect(() => {
    if (cloudPairingNeeded) {
      setShowCloudPairing(true);
    }
  }, [cloudPairingNeeded]);

  useEffect(() => {
    if (cloudUser) return;
    const tryDetectCloudToken = async () => {
      if (!awaitingCloudPairReturnRef.current) return;
      if (document.visibilityState === 'hidden') return;
      try {
        if (!navigator.clipboard?.readText) return;
        const text = (await navigator.clipboard.readText())?.trim();
        if (text && decodeCloudPairingToken(text)) {
          awaitingCloudPairReturnRef.current = false;
          setCloudPairInput(text);
          setShowCloudPairing(true);
          pushToast({
            message: 'Google sign-in link detected from clipboard — tap Link Device.',
            tone: 'info',
          });
        }
      } catch {
        // clipboard permission denied; user can tap Paste
      }
    };
    const onVis = () => {
      void tryDetectCloudToken();
    };
    window.addEventListener('focus', onVis);
    document.addEventListener('visibilitychange', onVis);
    return () => {
      window.removeEventListener('focus', onVis);
      document.removeEventListener('visibilitychange', onVis);
    };
  }, [cloudUser, pushToast]);

  useEffect(() => {
    if (isNative) return;
    let active = true;
    const fetchLanInfo = async () => {
      try {
        const res = await fetch('/api/lan-sync/info', { cache: 'no-store' });
        if (!res.ok) return;
        const data = (await res.json()) as {
          available?: boolean;
          addresses?: string[];
          pin?: string;
          port?: number;
          lastPhoneSyncAt?: number | null;
        };
        if (!active || !data?.pin) return;
        setLaptopLanInfo({
          addresses: Array.isArray(data.addresses) ? data.addresses : [],
          pin: data.pin,
          port: Number(data.port) || 3000,
          lastPhoneSyncAt: typeof data.lastPhoneSyncAt === 'number' ? data.lastPhoneSyncAt : null,
        });
        if (
          typeof data.lastPhoneSyncAt === 'number' &&
          data.lastPhoneSyncAt !== lastSeenPhoneSyncRef.current
        ) {
          const hadPrevious = lastSeenPhoneSyncRef.current !== null;
          lastSeenPhoneSyncRef.current = data.lastPhoneSyncAt;
          if (hadPrevious) {
            void pullFromLaptopServerNow();
            pushToast({ message: 'Synced latest changes from your phone.', tone: 'success' });
          }
        }
      } catch {
        // ignore if server info is unavailable
      }
    };
    void fetchLanInfo();
    const intervalId = isLocalStandalone ? window.setInterval(fetchLanInfo, 6000) : null;
    return () => {
      active = false;
      if (intervalId !== null) window.clearInterval(intervalId);
    };
  }, [isNative, isLocalStandalone, pullFromLaptopServerNow, pushToast]);

  const handleRotateLanPin = async () => {
    if (rotatingLanPin) return;
    setRotatingLanPin(true);
    try {
      const res = await fetch('/api/lan-sync/rotate-pin', { method: 'POST' });
      if (!res.ok) throw new Error('Could not generate a new PIN.');
      const data = (await res.json()) as { pin?: string };
      if (data.pin) {
        setLaptopLanInfo((prev) => (prev ? { ...prev, pin: data.pin! } : prev));
        pushToast({ message: 'Generated a new 6-digit Wi-Fi Sync PIN.', tone: 'info' });
      }
    } catch {
      pushToast({ message: 'Could not rotate Sync PIN.', tone: 'error' });
    } finally {
      setRotatingLanPin(false);
    }
  };

  const handleSyncWithLaptopLan = async (e: React.FormEvent) => {
    e.preventDefault();
    if (lanSyncing) return;
    setLanSyncing(true);
    setLanError(null);
    const res = await syncWithLaptopLan(lanAddress, lanPin);
    setLanSyncing(false);
    if (res.ok) {
      const normalized = normalizeLaptopAddress(lanAddress);
      if (normalized) setLanAddress(normalized.display);
      const cleanPin = normalizeLanPin(lanPin);
      if (cleanPin) setLanPin(cleanPin);
      setLanLastSyncedAt(res.syncedAt || Date.now());
      setLanError(null);
    } else {
      setLanError(res.error || 'Could not sync with laptop.');
    }
  };

  const handleStartDirectGoogleAuth = () => {
    awaitingCloudPairReturnRef.current = true;
    setShowCloudPairing(true);
    window.setTimeout(() => {
      setDirectGoogleAuthUrl(buildDirectGoogleAuthUrl());
    }, 300);
  };

  const handleMintPairToken = async (autoRedirectToLocal = false) => {
    setMintingPairToken(true);
    try {
      const token = await mintCloudPairingToken(false);
      setGeneratedPairToken(token);
      if (autoRedirectToLocal && safePairReturnOrigin) {
        const dest = buildLocalPairReturnUrl(safePairReturnOrigin, token);
        if (dest) {
          window.location.href = dest;
          return;
        }
      }
      try {
        await navigator.clipboard?.writeText(token);
        setCopiedPairToken(true);
        window.setTimeout(() => setCopiedPairToken(false), 2500);
        pushToast({
          message: 'Pairing token ready & copied — paste it in your Windows or Android app.',
          tone: 'success',
        });
      } catch {
        pushToast({ message: 'Pairing token generated — tap Copy below.', tone: 'success' });
      }
    } catch (err) {
      pushToast({
        message: err instanceof Error ? err.message : 'Could not generate pairing token.',
        tone: 'error',
      });
    } finally {
      setMintingPairToken(false);
    }
  };

  const handlePasteCloudPairToken = async () => {
    try {
      if (!navigator.clipboard?.readText) {
        pushToast({ message: 'Long-press the token box to paste.', tone: 'info' });
        return;
      }
      const clip = (await navigator.clipboard.readText())?.trim() || '';
      if (clip) {
        setCloudPairInput(clip);
      } else {
        pushToast({ message: 'Clipboard is empty.', tone: 'info' });
      }
    } catch {
      pushToast({ message: 'Long-press the token box to paste.', tone: 'info' });
    }
  };

  const handleSubmitCloudPairToken = async (e: React.FormEvent) => {
    e.preventDefault();
    const raw = (cloudPairInputRef.current?.value ?? cloudPairInput).trim();
    if (!raw) return;
    if (raw !== cloudPairInput) setCloudPairInput(raw);
    const diag = diagnoseCloudPairingInput(raw);
    if (!diag.valid) {
      pushToast({
        message: diag.hint || 'Invalid pairing token. Copy the viewer-sync:… token after signing in.',
        tone: 'error',
      });
      return;
    }
    const ok = await connectCloudSyncWithToken(raw);
    if (ok) {
      setCloudPairInput('');
      setShowCloudPairing(false);
    }
  };

  useEffect(() => {
    if (isNative) return;
    let active = true;
    apiClient
      .getApkInfo()
      .then((info) => {
        if (active) setApkInfo(info);
      })
      .catch(() => {
        if (active) setApkInfo(null);
      });
    apiClient
      .getDesktopInfo()
      .then((info) => {
        if (active) setDesktopInfo(info);
      })
      .catch(() => {
        if (active) setDesktopInfo(null);
      });
    return () => {
      active = false;
    };
  }, [isNative]);

  const popupRef = useRef<Window | null>(null);
  const pollRef = useRef<number | null>(null);
  const handledAuthRef = useRef(false);
  const redirectInputRef = useRef<HTMLInputElement | null>(null);
  const awaitingAuthReturnRef = useRef(false);

  const stopPolling = () => {
    if (pollRef.current !== null) {
      window.clearInterval(pollRef.current);
      pollRef.current = null;
    }
  };

  useEffect(() => {
    const completeAuthSuccess = () => {
      if (handledAuthRef.current) return;
      handledAuthRef.current = true;
      stopPolling();
      popupRef.current = null;
      setConnecting(false);
      syncAccount(true);
      pushToast({ message: 'Signed in to Reddit. Two-way sync is active.', tone: 'success' });
    };

    const completeAuthError = (errorMsg?: string) => {
      if (handledAuthRef.current) return;
      handledAuthRef.current = true;
      stopPolling();
      popupRef.current = null;
      setConnecting(false);
      pushToast({ message: errorMsg || 'Reddit sign-in failed.', tone: 'error' });
    };

    const onMessage = (event: MessageEvent) => {
      // Strict same-origin validation
      if (event.origin !== window.location.origin) return;
      if (event.data?.type === 'OAUTH_AUTH_SUCCESS') {
        completeAuthSuccess();
      } else if (event.data?.type === 'OAUTH_AUTH_ERROR') {
        completeAuthError(event.data.error);
      }
    };

    window.addEventListener('message', onMessage);

    // BroadcastChannel fallback survives COOP/cross-origin opener detachment reliably
    let channel: BroadcastChannel | null = null;
    try {
      if (typeof BroadcastChannel !== 'undefined') {
        channel = new BroadcastChannel('viewer_oauth_channel');
        channel.onmessage = (event: MessageEvent) => {
          if (event.data?.type === 'OAUTH_AUTH_SUCCESS') {
            completeAuthSuccess();
          } else if (event.data?.type === 'OAUTH_AUTH_ERROR') {
            completeAuthError(event.data.error);
          }
        };
      }
    } catch {
      channel = null;
    }

    return () => {
      window.removeEventListener('message', onMessage);
      if (channel) {
        try {
          channel.close();
        } catch {
          // ignore
        }
      }
      stopPolling();
    };
  }, [syncAccount, pushToast]);

  const handleWebPopupLogin = async () => {
    handledAuthRef.current = false;
    setConnecting(true);
    try {
      const { url } = await apiClient.getAuthUrl('web');
      const popup = window.open(url, 'viewer_reddit_oauth', 'width=600,height=720');
      if (!popup) {
        setConnecting(false);
        pushToast({ message: 'Please allow popups for this site to sign in with Reddit.', tone: 'error' });
        return;
      }
      popupRef.current = popup;
      stopPolling();
      pollRef.current = window.setInterval(async () => {
        if (!popup.closed) return;
        stopPolling();
        popupRef.current = null;
        if (!handledAuthRef.current) {
          setConnecting(false);
          await syncAccount(true);
        }
      }, 500);
    } catch (err) {
      setConnecting(false);
      pushToast({
        message: err instanceof Error ? err.message : 'Unable to start Reddit OAuth.',
        tone: 'error',
      });
    }
  };

  // When returning from Reddit browser auth on Android, automatically inspect clipboard for the 127.0.0.1 redirect URL
  useEffect(() => {
    if (account.connected) return;
    const tryAutoDetectClipboard = async () => {
      if (!awaitingAuthReturnRef.current) return;
      if (document.visibilityState === 'hidden') return;
      try {
        if (!navigator.clipboard?.readText) return;
        const text = (await navigator.clipboard.readText())?.trim();
        if (text && /127\.0\.0\.1|code=/i.test(text) && extractAuthCodeRobust(text)) {
          awaitingAuthReturnRef.current = false;
          setPastedRedirectUrl(text);
          pushToast({
            message: 'Redirect URL detected from clipboard — tap Complete Sign-In.',
            tone: 'info',
          });
        }
      } catch {
        // Clipboard permission denied — user can tap the 1-tap Paste button
      }
    };
    const onVis = () => {
      void tryAutoDetectClipboard();
    };
    window.addEventListener('focus', onVis);
    document.addEventListener('visibilitychange', onVis);
    return () => {
      window.removeEventListener('focus', onVis);
      document.removeEventListener('visibilitychange', onVis);
    };
  }, [account.connected, pushToast]);

  const handleOpenInstalledAuth = async () => {
    try {
      awaitingAuthReturnRef.current = true;
      const { url } = await apiClient.getAuthUrl('installed');
      window.open(url, 'viewer_reddit_installed', 'width=600,height=720');
    } catch {
      pushToast({ message: 'Could not generate authorize URL.', tone: 'error' });
    }
  };

  const syncInputValueFromDom = (val?: string) => {
    const next = typeof val === 'string' ? val : redirectInputRef.current?.value || '';
    setPastedRedirectUrl(next);
  };

  const handlePasteFromClipboard = async () => {
    try {
      if (!navigator.clipboard?.readText) {
        redirectInputRef.current?.focus();
        pushToast({ message: 'Long-press the text box to paste.', tone: 'info' });
        return;
      }
      const clip = (await navigator.clipboard.readText()) || '';
      if (clip.trim()) {
        setPastedRedirectUrl(clip.trim());
      } else {
        pushToast({ message: 'Clipboard is empty.', tone: 'info' });
      }
    } catch {
      redirectInputRef.current?.focus();
      pushToast({ message: 'Long-press the text box to paste.', tone: 'info' });
    }
  };

  const handleExchangeCode = async (e: React.FormEvent) => {
    e.preventDefault();
    const raw = (pastedRedirectUrl || redirectInputRef.current?.value || '').trim();
    if (!hasActionableRedirectInput(raw)) return;
    setExchanging(true);
    try {
      const res = await apiClient.exchangeInstalledCode(raw, 'http://127.0.0.1');
      awaitingAuthReturnRef.current = false;
      setPastedRedirectUrl('');
      if (redirectInputRef.current) redirectInputRef.current.value = '';
      if (res.account && res.account.connected) {
        // Hydrate immediately from the fast first-page exchange response (remaining subs continue loading in background!)
        hydrateAccount(res.account);
      } else {
        await syncAccount(true);
      }
      pushToast({ message: 'Signed in to Reddit. Two-way sync is active.', tone: 'success' });
    } catch (err) {
      pushToast({
        message: err instanceof Error ? err.message : 'Invalid authorization code or URL.',
        tone: 'error',
      });
    } finally {
      setExchanging(false);
    }
  };

  const handlePublicProfileImport = async (e: React.FormEvent) => {
    e.preventDefault();
    const u = publicUser.trim().replace(/^\/?u\//i, '');
    if (!u) return;
    setImportingPublic(true);
    try {
      const res = await apiClient.importPublicProfile(u);
      if (res.inferredSubs.length > 0) {
        const created = createCustomFeed(
          `u/${res.username} active`,
          res.inferredSubs.slice(0, 40),
          `Imported from public activity of u/${res.username}`,
        );
        selectFeed(created.id);
        pushToast({
          message: `Imported ${res.inferredSubs.length} subreddits from u/${res.username}.`,
          tone: 'success',
        });
      } else {
        pushToast({ message: `No public subreddit activity found for u/${u}.`, tone: 'info' });
      }
    } catch (err) {
      pushToast({
        message: err instanceof Error ? err.message : 'Public import failed.',
        tone: 'error',
      });
    } finally {
      setImportingPublic(false);
    }
  };

  const handleBulkImport = (e: React.FormEvent) => {
    e.preventDefault();
    const raw = bulkInput.trim();
    if (!raw) return;
    const stripped = raw.replace(/^https?:\/\/(?:www\.|old\.)?reddit\.com\/r\//i, '');
    const subs = stripped
      .split(/[\s,+/\n]+/)
      .map((s) => s.replace(/^r\//i, '').trim())
      .filter((s) => /^[a-zA-Z0-9_]{2,30}$/.test(s));
    if (subs.length === 0) {
      pushToast({ message: 'No valid subreddit names detected.', tone: 'error' });
      return;
    }
    const created = createCustomFeed(bulkName.trim() || `Imported (${subs.length})`, subs);
    setBulkInput('');
    setBulkName('');
    selectFeed(created.id);
    pushToast({ message: `Created feed "${created.name}" with ${subs.length} subs.`, tone: 'success' });
  };

  const handleDownloadBackup = () => {
    const json = exportBackupJson();
    const blob = new Blob([json], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `viewer-backup-${new Date().toISOString().slice(0, 10)}.json`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const handleDownloadApk = async () => {
    if (!apkInfo?.available || apkDownloading) return;
    setApkDownloading(true);
    setApkDownloadError(null);
    setApkDownloadSuccess(false);
    setApkDownloadProgress(0);

    try {
      const resp = await fetch('/api/apk/download', {
        credentials: 'include',
        cache: 'no-store',
      });
      if (!resp.ok) {
        throw new Error(`Server returned HTTP ${resp.status} while downloading APK.`);
      }
      const contentType = (resp.headers.get('content-type') || '').toLowerCase();
      if (contentType.includes('text/html')) {
        throw new Error(
          'Received a sign-in redirect instead of the APK. Reload this page directly in Chrome and try again.',
        );
      }

      const total = Number(resp.headers.get('content-length')) || apkInfo.sizeBytes || 0;
      let bytes: Uint8Array;

      if (resp.body && typeof resp.body.getReader === 'function') {
        const reader = resp.body.getReader();
        const chunks: Uint8Array[] = [];
        let received = 0;
        while (true) {
          const { done, value } = await reader.read();
          if (done) break;
          if (value) {
            chunks.push(value);
            received += value.byteLength;
            if (total > 0) {
              setApkDownloadProgress(Math.min(99, Math.round((received / total) * 100)));
            }
          }
        }
        bytes = new Uint8Array(received);
        let offset = 0;
        for (const chunk of chunks) {
          bytes.set(chunk, offset);
          offset += chunk.byteLength;
        }
      } else {
        bytes = new Uint8Array(await resp.arrayBuffer());
      }

      const check = await verifyApkBinary(bytes, apkInfo.sizeBytes, apkInfo.sha256);
      if (!check.valid) {
        throw new Error(check.reason || 'Downloaded APK failed integrity verification.');
      }

      setApkDownloadProgress(100);
      const copy = new Uint8Array(bytes.byteLength);
      copy.set(bytes);
      const blob = new Blob([copy.buffer], {
        type: 'application/vnd.android.package-archive',
      });
      const blobUrl = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = blobUrl;
      link.download = apkInfo.filename || 'Viewer-Android.apk';
      link.rel = 'noopener';
      document.body.appendChild(link);
      link.click();
      document.body.removeChild(link);
      window.setTimeout(() => URL.revokeObjectURL(blobUrl), 60_000);

      setApkDownloadSuccess(true);
      pushToast({
        message: `Verified ${apkInfo.filename} (${formatBytes(bytes.byteLength)}) saved to Downloads.`,
        tone: 'success',
      });
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Failed to download APK.';
      setApkDownloadError(message);
      pushToast({ message, tone: 'error' });
    } finally {
      setApkDownloading(false);
    }
  };

  const handleDownloadDesktopExe = async () => {
    if (!desktopInfo?.available || exeDownloading) return;
    setExeDownloading(true);
    setExeDownloadError(null);
    setExeDownloadSuccess(false);
    setExeDownloadProgress(0);

    try {
      let info = desktopInfo;
      if (!info.sizeBytes || !info.sha256) {
        const prepResp = await fetch('/api/desktop/prepare', {
          method: 'POST',
          credentials: 'include',
          cache: 'no-store',
          headers: { 'Content-Type': 'application/json' },
          body: '{}',
        });
        if (!prepResp.ok) {
          throw new Error(`Could not prepare Windows launcher (HTTP ${prepResp.status}).`);
        }
        info = (await prepResp.json()) as DesktopBuildInfo;
        setDesktopInfo(info);
      }

      if (!info.sizeBytes || info.sizeBytes < 1024 * 1024) {
        throw new Error('Windows launcher metadata is invalid. Please reload and try again.');
      }

      const CHUNK_SIZE = 4 * 1024 * 1024;
      const chunks = computeDownloadChunks(info.sizeBytes, CHUNK_SIZE);
      const assembled = new Uint8Array(info.sizeBytes);
      let receivedBytes = 0;
      let nextIdx = 0;

      const fetchChunkWithRetry = async (offset: number, length: number): Promise<Uint8Array> => {
        let lastErr: Error | null = null;
        for (let attempt = 0; attempt < 3; attempt += 1) {
          try {
            const resp = await fetch(
              `/api/desktop/chunk?offset=${offset}&length=${length}`,
              { credentials: 'include', cache: 'no-store' },
            );
            if (!resp.ok) {
              throw new Error(`Chunk failed (HTTP ${resp.status})`);
            }
            const ct = (resp.headers.get('content-type') || '').toLowerCase();
            if (ct.includes('text/html')) {
              throw new Error(
                'Received a sign-in redirect instead of binary data. Open the preview directly in a full browser tab and try again.',
              );
            }
            const buf = new Uint8Array(await resp.arrayBuffer());
            if (buf.byteLength !== length) {
              throw new Error(`Short chunk (${buf.byteLength} of ${length} bytes)`);
            }
            return buf;
          } catch (err) {
            lastErr = err instanceof Error ? err : new Error('Chunk download failed');
            if (lastErr.message.includes('sign-in redirect')) throw lastErr;
            await new Promise((r) => window.setTimeout(r, 400 * (attempt + 1)));
          }
        }
        throw lastErr || new Error('Chunk download failed.');
      };

      const workerCount = Math.min(4, chunks.length);
      const workers = Array.from({ length: workerCount }, async () => {
        while (nextIdx < chunks.length) {
          const i = nextIdx;
          nextIdx += 1;
          const { offset, length } = chunks[i];
          const data = await fetchChunkWithRetry(offset, length);
          assembled.set(data, offset);
          receivedBytes += data.byteLength;
          setExeDownloadProgress(Math.min(99, Math.round((receivedBytes / info.sizeBytes) * 100)));
        }
      });
      await Promise.all(workers);

      const check = await verifyWindowsExeBinary(assembled, info.sizeBytes, info.sha256);
      if (!check.valid) {
        throw new Error(check.reason || 'Downloaded .exe failed integrity verification.');
      }

      setExeDownloadProgress(100);
      const blob = new Blob([assembled.buffer], { type: 'application/octet-stream' });
      const blobUrl = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = blobUrl;
      link.download = info.filename || 'Viewer-Windows.exe';
      link.rel = 'noopener';
      document.body.appendChild(link);
      link.click();
      document.body.removeChild(link);
      window.setTimeout(() => URL.revokeObjectURL(blobUrl), 60_000);

      setExeDownloadSuccess(true);
      pushToast({
        message: `Verified ${info.filename} (${formatBytes(assembled.byteLength)}) saved to Downloads.`,
        tone: 'success',
      });
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Failed to download Windows launcher.';
      setExeDownloadError(message);
      pushToast({ message, tone: 'error' });
    } finally {
      setExeDownloading(false);
    }
  };

  const handleUploadBackup = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    file.text().then((txt) => importBackupJson(txt));
    e.target.value = '';
  };

  const callbackUrl =
    typeof window !== 'undefined' ? `${window.location.origin}/auth/callback` : '';

  const totalFollowedCount = new Set([
    ...followedUsers.map((u) => u.toLowerCase()),
    ...(account.followedUsers || []).map((u) => u.toLowerCase()),
  ]).size;

  return (
    <div className="max-w-[920px] mx-auto px-4 md:px-6 py-6 space-y-6">
      <div>
        <h2 className="font-display text-xl font-bold" style={{ color: 'var(--text-primary)' }}>
          Reddit Account & Sync
        </h2>
        <p className="text-xs mt-1" style={{ color: 'var(--text-muted)' }}>
          Sign in once for automatic, real-time two-way sync with Reddit — votes, saves, hidden posts, subscriptions,
          followed users, and multireddits stay in lockstep automatically.
        </p>
      </div>

      {/* 1. Reddit Account Connection Panel (Primary) */}
      <section
        data-testid="account-connection-panel"
        className="p-5 rounded-2xl border space-y-4"
        style={{ backgroundColor: 'var(--bg-surface)', borderColor: 'var(--border-strong)' }}
      >
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-3 min-w-0">
            <div
              className="w-11 h-11 rounded-xl flex items-center justify-center shrink-0"
              style={{ backgroundColor: 'var(--accent-soft)', color: 'var(--accent)' }}
            >
              <UserCheck className="w-5 h-5" />
            </div>
            <div className="min-w-0">
              <h3 className="font-display text-base font-bold truncate" style={{ color: 'var(--text-primary)' }}>
                {account.connected && account.username
                  ? `u/${account.username}`
                  : 'Sign in with Reddit'}
              </h3>
              <p className="text-xs" style={{ color: 'var(--text-muted)' }}>
                {account.connected
                  ? `${account.subscribedSubs.length} subscriptions · ${totalFollowedCount} following · ${account.multireddits.length} multireddits`
                  : 'Connect your Reddit account to unlock your Home feed, Saved library, and automatic two-way sync.'}
              </p>
            </div>
          </div>

          {account.connected ? (
            <div className="flex items-center gap-2 shrink-0">
              <button
                type="button"
                onClick={() => syncAccount(true)}
                disabled={syncingAccount}
                data-testid="account-refresh-btn"
                className="px-3 py-2 rounded-lg border text-xs font-medium flex items-center gap-1.5 hover:bg-[var(--bg-hover)] disabled:opacity-60"
                style={{ borderColor: 'var(--border-strong)', color: 'var(--text-primary)' }}
              >
                <RefreshCw className={`w-3.5 h-3.5 ${syncingAccount ? 'animate-spin' : ''}`} />
                <span>{syncingAccount ? 'Refreshing…' : 'Refresh'}</span>
              </button>
              <button
                type="button"
                onClick={logoutAccount}
                data-testid="account-signout-btn"
                className="px-3 py-2 rounded-lg border text-xs font-medium flex items-center gap-1.5 text-red-400 hover:bg-[var(--bg-hover)]"
                style={{ borderColor: 'var(--border-subtle)' }}
              >
                <LogOut className="w-3.5 h-3.5" />
                <span>Sign Out</span>
              </button>
            </div>
          ) : !isNative ? (
            <button
              type="button"
              onClick={handleWebPopupLogin}
              disabled={connecting}
              data-testid="account-signin-btn"
              className="px-4 py-2.5 rounded-xl text-xs font-semibold flex items-center gap-2 shrink-0 transition-opacity hover:opacity-90 disabled:opacity-60"
              style={{ backgroundColor: 'var(--accent)', color: 'var(--accent-fg)' }}
            >
              {connecting ? <RefreshCw className="w-4 h-4 animate-spin" /> : <ExternalLink className="w-4 h-4" />}
              <span>{connecting ? 'Completing sign-in…' : 'Sign in with Reddit'}</span>
            </button>
          ) : null}
        </div>

        {/* Automatic Two-Way Sync & Stats Safety Notice */}
        <div
          className="p-3.5 rounded-xl border flex items-start gap-2.5 text-xs"
          style={{
            backgroundColor: 'var(--bg-elevated)',
            borderColor: 'var(--border-subtle)',
            color: 'var(--text-secondary)',
          }}
        >
          <ShieldCheck className="w-4 h-4 shrink-0 mt-0.5" style={{ color: 'var(--accent)' }} />
          <div className="space-y-1">
            {account.connected ? (
              <p className="leading-relaxed">
                <strong style={{ color: 'var(--text-primary)' }}>Automatic two-way sync is on.</strong> Upvotes,
                downvotes, saves, hidden posts, subreddit joins, user follows, and multireddit edits update Reddit
                immediately — no manual push or pull needed.
              </p>
            ) : (
              <p className="leading-relaxed">
                <strong style={{ color: 'var(--text-primary)' }}>Permanent session, zero friction.</strong> Once
                signed in, tokens refresh silently in the background and every action syncs both ways automatically.
              </p>
            )}
            <p className="text-[11px]" style={{ color: 'var(--text-muted)' }}>
              Your Activity Stats are stored independently in local storage, IndexedDB, and rolling backups — signing
              out, switching accounts, or network drops will never reset your history.
            </p>
          </div>
        </div>

        {/* Collapsible Redirect / Installed App Fallback when signed out */}
        {!account.connected && (
          <div className="pt-1">
            {!isNative && (
              <button
                type="button"
                onClick={() => setShowManualSetup((v) => !v)}
                data-testid="toggle-manual-auth-btn"
                className="text-xs font-medium flex items-center gap-1.5 hover:underline"
                style={{ color: 'var(--text-muted)' }}
              >
                {showManualSetup ? <ChevronDown className="w-3.5 h-3.5" /> : <ChevronRight className="w-3.5 h-3.5" />}
                <span>Callback URL & manual code option (for custom Reddit apps)</span>
              </button>
            )}

            {(showManualSetup || isNative) && (
              <div
                className="mt-3 p-4 rounded-xl border space-y-3"
                style={{ backgroundColor: 'var(--bg-elevated)', borderColor: 'var(--border-subtle)' }}
              >
                {!isNative && (
                  <div className="space-y-1.5">
                    <p className="text-xs leading-relaxed" style={{ color: 'var(--text-secondary)' }}>
                      For instant 1-click popup sign-in, register this redirect URI in{' '}
                      <a
                        href="https://www.reddit.com/prefs/apps"
                        target="_blank"
                        rel="noopener noreferrer"
                        className="underline"
                        style={{ color: 'var(--accent)' }}
                      >
                        reddit.com/prefs/apps
                      </a>
                      :
                    </p>
                    <div
                      className="px-3 py-2 rounded-lg border flex items-center justify-between gap-2 text-xs font-mono-tabular"
                      style={{
                        backgroundColor: 'var(--bg-surface)',
                        borderColor: 'var(--border-subtle)',
                        color: 'var(--text-primary)',
                      }}
                    >
                      <span className="truncate">{callbackUrl}</span>
                      <button
                        type="button"
                        onClick={() => {
                          navigator.clipboard?.writeText(callbackUrl);
                          setCopiedCallback(true);
                          window.setTimeout(() => setCopiedCallback(false), 1800);
                        }}
                        className="px-2 py-1 rounded hover:bg-[var(--bg-hover)] flex items-center gap-1 shrink-0"
                        style={{ color: 'var(--accent)' }}
                      >
                        {copiedCallback ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
                        <span>{copiedCallback ? 'Copied' : 'Copy'}</span>
                      </button>
                    </div>
                  </div>
                )}

                <div
                  className={!isNative ? 'pt-3 border-t space-y-2.5' : 'space-y-2.5'}
                  style={{ borderColor: 'var(--border-subtle)' }}
                >
                  <p className="text-xs leading-relaxed" style={{ color: 'var(--text-secondary)' }}>
                    {isNative
                      ? 'Tap Authorize on Reddit, approve access, then paste the redirected http://127.0.0.1 URL below:'
                      : 'Or sign in using an Installed App registered with http://127.0.0.1 without editing Reddit settings:'}
                  </p>
                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      onClick={handleOpenInstalledAuth}
                      className="px-3.5 py-2 rounded-lg text-xs font-semibold flex items-center gap-1.5"
                      style={{ backgroundColor: 'var(--accent)', color: 'var(--accent-fg)' }}
                    >
                      <ExternalLink className="w-3.5 h-3.5" />
                      <span>1. Authorize on Reddit</span>
                    </button>
                  </div>
                  <form onSubmit={handleExchangeCode} className="flex flex-col sm:flex-row gap-2">
                    <div className="flex-1 flex items-center gap-1.5">
                      <input
                        ref={redirectInputRef}
                        type="text"
                        inputMode="url"
                        autoComplete="off"
                        autoCorrect="off"
                        autoCapitalize="none"
                        spellCheck={false}
                        value={pastedRedirectUrl}
                        onChange={(e) => syncInputValueFromDom(e.target.value)}
                        onInput={(e) => syncInputValueFromDom((e.target as HTMLInputElement).value)}
                        onPaste={(e) => {
                          const pasted = e.clipboardData?.getData('text');
                          if (pasted) {
                            e.preventDefault();
                            setPastedRedirectUrl(pasted.trim());
                          } else {
                            window.setTimeout(() => syncInputValueFromDom(), 0);
                          }
                        }}
                        onCompositionEnd={(e) => syncInputValueFromDom(e.currentTarget.value)}
                        onBlur={(e) => syncInputValueFromDom(e.currentTarget.value)}
                        placeholder="2. Paste the http://127.0.0.1/?state=...&code=... URL here"
                        aria-label="Paste Reddit redirect URL or code"
                        data-testid="account-redirect-url-input"
                        className="flex-1 min-w-0 px-3 py-2 text-xs rounded-lg border bg-transparent font-mono-tabular"
                        style={{ borderColor: 'var(--border-strong)', color: 'var(--text-primary)' }}
                      />
                      <button
                        type="button"
                        onClick={handlePasteFromClipboard}
                        data-testid="account-paste-url-btn"
                        title="Paste URL from clipboard"
                        className="px-2.5 py-2 rounded-lg border text-xs font-medium flex items-center gap-1 shrink-0 hover:bg-[var(--bg-hover)]"
                        style={{ borderColor: 'var(--border-strong)', color: 'var(--text-primary)' }}
                      >
                        <ClipboardPaste className="w-3.5 h-3.5" />
                        <span>Paste</span>
                      </button>
                    </div>
                    <button
                      type="submit"
                      data-testid="account-complete-signin-btn"
                      disabled={
                        exchanging ||
                        (!hasActionableRedirectInput(pastedRedirectUrl) &&
                          !hasActionableRedirectInput(redirectInputRef.current?.value || ''))
                      }
                      className="px-4 py-2 rounded-lg text-xs font-semibold disabled:opacity-40 whitespace-nowrap"
                      style={{ backgroundColor: 'var(--accent)', color: 'var(--accent-fg)' }}
                    >
                      {exchanging ? 'Signing in…' : 'Complete Sign-In'}
                    </button>
                  </form>
                </div>
              </div>
            )}
          </div>
        )}
      </section>

      {/* 1b. Cross-Device Cloud Sync (Laptop <-> Android) */}
      <section
        data-testid="cloud-sync-panel"
        className="p-5 rounded-2xl border space-y-3.5"
        style={{ backgroundColor: 'var(--bg-surface)', borderColor: 'var(--border-strong)' }}
      >
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-3 min-w-0">
            <div
              className="w-11 h-11 rounded-xl flex items-center justify-center shrink-0"
              style={{ backgroundColor: 'var(--accent-soft)', color: 'var(--accent)' }}
            >
              <Cloud className="w-5 h-5" />
            </div>
            <div className="min-w-0">
              <h3 className="font-display text-base font-bold truncate" style={{ color: 'var(--text-primary)' }}>
                {cloudUser
                  ? `Cloud Sync Active · ${cloudUser.email || cloudUser.displayName}`
                  : 'Sync laptop and phone'}
              </h3>
              <p className="text-xs" style={{ color: 'var(--text-muted)' }}>
                {cloudUser
                  ? 'Feeds, folders, follows, mutes, tags, read posts, settings and stats are shared between your devices.'
                  : 'Sign in with Google on both your laptop and phone so custom feeds, weights, read posts, settings, and stats sync automatically.'}
              </p>
            </div>
          </div>

          {cloudUser ? (
            <div className="flex flex-wrap items-center gap-2 shrink-0">
              {((!isNative && !isLocalStandalone) || hasCachedPairingCredential()) && (
                <button
                  type="button"
                  onClick={() => void handleMintPairToken(Boolean(safePairReturnOrigin))}
                  disabled={mintingPairToken}
                  data-testid="cloud-sync-pair-device-btn"
                  className="px-3 py-2 rounded-lg text-xs font-semibold flex items-center gap-1.5 transition-opacity hover:opacity-90 disabled:opacity-60"
                  style={{ backgroundColor: 'var(--accent)', color: 'var(--accent-fg)' }}
                >
                  {mintingPairToken ? (
                    <RefreshCw className="w-3.5 h-3.5 animate-spin" />
                  ) : (
                    <Link2 className="w-3.5 h-3.5" />
                  )}
                  <span>
                    {safePairReturnOrigin
                      ? 'Authorize & Link Local App'
                      : mintingPairToken
                        ? 'Generating…'
                        : isNative
                          ? 'Copy Token for Laptop'
                          : 'Link Phone / Laptop'}
                  </span>
                </button>
              )}
              <button
                type="button"
                onClick={() => syncCloudNow()}
                disabled={cloudSyncing}
                data-testid="cloud-sync-now-btn"
                className="px-3 py-2 rounded-lg border text-xs font-medium flex items-center gap-1.5 hover:bg-[var(--bg-hover)] disabled:opacity-60"
                style={{ borderColor: 'var(--border-strong)', color: 'var(--text-primary)' }}
              >
                <RefreshCw className={`w-3.5 h-3.5 ${cloudSyncing ? 'animate-spin' : ''}`} />
                <span>{cloudSyncing ? 'Syncing…' : 'Sync Now'}</span>
              </button>
              <button
                type="button"
                onClick={() => disconnectCloudSync()}
                data-testid="cloud-sync-signout-btn"
                className="px-3 py-2 rounded-lg border text-xs font-medium flex items-center gap-1.5 text-red-400 hover:bg-[var(--bg-hover)]"
                style={{ borderColor: 'var(--border-subtle)' }}
              >
                <LogOut className="w-3.5 h-3.5" />
                <span>Sign Out</span>
              </button>
            </div>
          ) : (
            <div className="flex flex-wrap items-center gap-2 shrink-0">
              {isNative || isLocalStandalone || cloudPairingNeeded ? (
                <a
                  href={directGoogleAuthUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  onClick={handleStartDirectGoogleAuth}
                  data-testid="cloud-sync-google-direct-btn"
                  className="px-4 py-2.5 rounded-xl text-xs font-semibold flex items-center gap-2 shrink-0 transition-opacity hover:opacity-90"
                  style={{ backgroundColor: 'var(--accent)', color: 'var(--accent-fg)' }}
                >
                  <ExternalLink className="w-4 h-4" />
                  <span>1. Sign in with Google</span>
                </a>
              ) : isPairRelayRequest && safePairReturnOrigin ? (
                <button
                  type="button"
                  onClick={() => void handleMintPairToken(true)}
                  disabled={mintingPairToken || cloudSyncing}
                  data-testid="cloud-sync-authorize-local-btn"
                  className="px-4 py-2.5 rounded-xl text-xs font-semibold flex items-center gap-2 shrink-0 transition-opacity hover:opacity-90 disabled:opacity-60"
                  style={{ backgroundColor: 'var(--accent)', color: 'var(--accent-fg)' }}
                >
                  {mintingPairToken ? (
                    <RefreshCw className="w-4 h-4 animate-spin" />
                  ) : (
                    <Link2 className="w-4 h-4" />
                  )}
                  <span>Sign in with Google & Link Windows App</span>
                </button>
              ) : (
                <button
                  type="button"
                  onClick={() => connectCloudSync()}
                  disabled={cloudSyncing}
                  data-testid="cloud-sync-signin-btn"
                  className="px-4 py-2.5 rounded-xl text-xs font-semibold flex items-center gap-2 shrink-0 transition-opacity hover:opacity-90 disabled:opacity-60"
                  style={{ backgroundColor: 'var(--accent)', color: 'var(--accent-fg)' }}
                >
                  {cloudSyncing ? (
                    <RefreshCw className="w-4 h-4 animate-spin" />
                  ) : (
                    <Cloud className="w-4 h-4" />
                  )}
                  <span>{cloudSyncing ? 'Connecting…' : 'Sign in with Google to Sync'}</span>
                </button>
              )}
            </div>
          )}
        </div>

        <div className="space-y-2" data-testid="sync-status" aria-live="polite">
          {cloudUser && <SyncStatusLine label="Between your devices" status={syncStatus.cloud} />}
          {!isNative && <SyncStatusLine label="On this computer" status={syncStatus.local} />}
          <p className="text-[11px] leading-relaxed" style={{ color: 'var(--text-muted)' }}>
            Text size, layout, sound, video quality and NSFW blur are set separately on each device.
          </p>
        </div>

        {/* Instant Direct Wi-Fi Sync (Laptop <-> Android on same Wi-Fi — zero Google error pages) */}
        <div
          data-testid="lan-sync-panel"
          className="p-4 rounded-xl border space-y-3 text-xs"
          style={{
            backgroundColor: 'var(--bg-elevated)',
            borderColor: 'var(--border-strong)',
            color: 'var(--text-secondary)',
          }}
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2 font-semibold" style={{ color: 'var(--text-primary)' }}>
              <Wifi className="w-4 h-4" style={{ color: '#34D399' }} />
              <span>Instant Wi-Fi Sync (Same Network · No Google Required)</span>
            </div>
            {!isNative && laptopLanInfo && (
              <button
                type="button"
                onClick={() => void handleRotateLanPin()}
                disabled={rotatingLanPin}
                data-testid="lan-sync-rotate-pin-btn"
                className="px-2.5 py-1 rounded-lg border text-[11px] font-medium flex items-center gap-1 hover:bg-[var(--bg-hover)] disabled:opacity-50"
                style={{ borderColor: 'var(--border-strong)', color: 'var(--text-primary)' }}
              >
                <RefreshCw className={`w-3 h-3 ${rotatingLanPin ? 'animate-spin' : ''}`} />
                <span>New PIN</span>
              </button>
            )}
          </div>

          {isNative ? (
            <form onSubmit={handleSyncWithLaptopLan} className="space-y-2.5">
              <p className="leading-relaxed">
                Open Viewer on your laptop (Windows EXE) on the same Wi-Fi, enter the{' '}
                <strong style={{ color: 'var(--text-primary)' }}>Laptop Address</strong> and{' '}
                <strong style={{ color: 'var(--text-primary)' }}>6-digit PIN</strong> shown there, then tap{' '}
                <strong style={{ color: 'var(--text-primary)' }}>Sync with Laptop</strong>.
              </p>
              <div className="grid grid-cols-1 sm:grid-cols-12 gap-2">
                <input
                  type="text"
                  inputMode="url"
                  autoComplete="off"
                  autoCorrect="off"
                  autoCapitalize="none"
                  spellCheck={false}
                  value={lanAddress}
                  onChange={(e) => setLanAddress(e.target.value)}
                  placeholder="Laptop Wi-Fi address (e.g. 192.168.1.42:3000)"
                  aria-label="Laptop Wi-Fi address"
                  data-testid="lan-sync-address-input"
                  className="sm:col-span-6 px-3 py-2 text-xs rounded-lg border bg-transparent font-mono-tabular"
                  style={{ borderColor: 'var(--border-strong)', color: 'var(--text-primary)' }}
                />
                <input
                  type="text"
                  inputMode="numeric"
                  autoComplete="off"
                  value={lanPin}
                  onChange={(e) => setLanPin(e.target.value)}
                  placeholder="6-digit PIN"
                  aria-label="6-digit Sync PIN"
                  data-testid="lan-sync-pin-input"
                  className="sm:col-span-3 px-3 py-2 text-xs rounded-lg border bg-transparent font-mono-tabular tracking-wider"
                  style={{ borderColor: 'var(--border-strong)', color: 'var(--text-primary)' }}
                />
                <button
                  type="submit"
                  disabled={lanSyncing || !lanAddress.trim() || !lanPin.trim()}
                  data-testid="lan-sync-now-btn"
                  className="sm:col-span-3 px-4 py-2 rounded-lg text-xs font-semibold flex items-center justify-center gap-1.5 disabled:opacity-40 whitespace-nowrap"
                  style={{ backgroundColor: 'var(--accent)', color: 'var(--accent-fg)' }}
                >
                  <RefreshCw className={`w-3.5 h-3.5 ${lanSyncing ? 'animate-spin' : ''}`} />
                  <span>{lanSyncing ? 'Syncing…' : 'Sync with Laptop'}</span>
                </button>
              </div>
              {lanLastSyncedAt && !lanError && (
                <p
                  data-testid="lan-sync-success"
                  className="text-[11px] font-medium flex items-center gap-1.5"
                  style={{ color: '#34D399' }}
                >
                  <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
                  <span>
                    Synced with laptop at {new Date(lanLastSyncedAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}.
                  </span>
                </p>
              )}
              {lanError && (
                <p
                  data-testid="lan-sync-error"
                  className="text-[11px] leading-relaxed"
                  style={{ color: '#FCA5A5' }}
                >
                  {lanError}
                </p>
              )}
            </form>
          ) : (
            <div className="space-y-2.5">
              <p className="leading-relaxed">
                On your Android phone (same Wi-Fi), open <strong style={{ color: 'var(--text-primary)' }}>Account &amp; Sync</strong>{' '}
                and enter this laptop address &amp; 6-digit PIN to sync feeds, weights, read posts, settings, and stats instantly:
              </p>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                <div
                  className="px-3 py-2 rounded-lg border flex items-center justify-between gap-2"
                  style={{ backgroundColor: 'var(--bg-surface)', borderColor: 'var(--border-subtle)' }}
                >
                  <div className="min-w-0">
                    <div className="text-[10px] uppercase tracking-wider" style={{ color: 'var(--text-muted)' }}>
                      Laptop Wi-Fi Address
                    </div>
                    <div
                      data-testid="lan-sync-laptop-address"
                      className="font-mono-tabular text-xs font-semibold truncate"
                      style={{ color: 'var(--text-primary)' }}
                    >
                      {laptopLanInfo?.addresses?.[0] || `localhost:${laptopLanInfo?.port || 3000}`}
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      const val = laptopLanInfo?.addresses?.[0] || `localhost:${laptopLanInfo?.port || 3000}`;
                      navigator.clipboard?.writeText(val);
                      setCopiedLanField('addr');
                      window.setTimeout(() => setCopiedLanField(null), 1800);
                    }}
                    className="px-2 py-1 rounded hover:bg-[var(--bg-hover)] flex items-center gap-1 shrink-0"
                    style={{ color: 'var(--accent)' }}
                  >
                    {copiedLanField === 'addr' ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
                    <span>{copiedLanField === 'addr' ? 'Copied' : 'Copy'}</span>
                  </button>
                </div>

                <div
                  className="px-3 py-2 rounded-lg border flex items-center justify-between gap-2"
                  style={{ backgroundColor: 'var(--bg-surface)', borderColor: 'var(--border-subtle)' }}
                >
                  <div className="min-w-0">
                    <div className="text-[10px] uppercase tracking-wider" style={{ color: 'var(--text-muted)' }}>
                      6-Digit Sync PIN
                    </div>
                    <div
                      data-testid="lan-sync-laptop-pin"
                      className="font-mono-tabular text-sm font-bold tracking-widest"
                      style={{ color: 'var(--text-primary)' }}
                    >
                      {laptopLanInfo?.pin ? formatLanPin(laptopLanInfo.pin) : '— — —'}
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      if (!laptopLanInfo?.pin) return;
                      navigator.clipboard?.writeText(laptopLanInfo.pin);
                      setCopiedLanField('pin');
                      window.setTimeout(() => setCopiedLanField(null), 1800);
                    }}
                    className="px-2 py-1 rounded hover:bg-[var(--bg-hover)] flex items-center gap-1 shrink-0"
                    style={{ color: 'var(--accent)' }}
                  >
                    {copiedLanField === 'pin' ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
                    <span>{copiedLanField === 'pin' ? 'Copied' : 'Copy'}</span>
                  </button>
                </div>
              </div>
              {laptopLanInfo && laptopLanInfo.addresses.length > 1 && (
                <p className="text-[11px]" style={{ color: 'var(--text-muted)' }}>
                  Other local addresses: <span className="font-mono-tabular">{laptopLanInfo.addresses.slice(1).join(', ')}</span>
                </p>
              )}
              {laptopLanInfo?.lastPhoneSyncAt && (
                <p className="text-[11px] font-medium flex items-center gap-1.5" style={{ color: '#34D399' }}>
                  <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
                  <span>
                    Phone synced at {new Date(laptopLanInfo.lastPhoneSyncAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}.
                  </span>
                </p>
              )}
            </div>
          )}
        </div>

        {/* Relay banner when opened from Windows EXE or Android APK to mint a pairing token */}
        {isPairRelayRequest && !isNative && !isLocalStandalone && (
          <div
            className="p-3.5 rounded-xl border space-y-2.5 text-xs"
            style={{
              backgroundColor: 'var(--bg-elevated)',
              borderColor: 'var(--accent)',
              color: 'var(--text-secondary)',
            }}
          >
            <p className="leading-relaxed" style={{ color: 'var(--text-primary)' }}>
              {safePairReturnOrigin
                ? 'Ready to link your local Windows app. Click below to sign in with Google once and return automatically.'
                : 'Ready to link your Android or Windows device. Generate a one-time pairing token below and paste it into Viewer.'}
            </p>
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() => void handleMintPairToken(Boolean(safePairReturnOrigin))}
                disabled={mintingPairToken}
                className="px-3.5 py-2 rounded-lg text-xs font-semibold flex items-center gap-1.5"
                style={{ backgroundColor: 'var(--accent)', color: 'var(--accent-fg)' }}
              >
                {mintingPairToken ? (
                  <RefreshCw className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <KeyRound className="w-3.5 h-3.5" />
                )}
                <span>
                  {safePairReturnOrigin
                    ? 'Sign in & Return to Windows App'
                    : 'Generate & Copy Pairing Token'}
                </span>
              </button>
            </div>
          </div>
        )}

        {/* Generated pairing token box */}
        {generatedPairToken && (
          <div
            data-testid="cloud-sync-generated-token-box"
            className="p-3.5 rounded-xl border space-y-2.5 text-xs"
            style={{
              backgroundColor: 'var(--bg-elevated)',
              borderColor: 'var(--border-strong)',
              color: 'var(--text-secondary)',
            }}
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="font-semibold" style={{ color: 'var(--text-primary)' }}>
                One-Time Device Pairing Token (valid ~1 hour · signs in permanently)
              </span>
              <div className="flex flex-wrap items-center gap-2">
                {!isNative && !isLocalStandalone && (
                  <a
                    href={buildLocalPairReturnUrl('http://localhost:3000', generatedPairToken) || '#'}
                    target="_blank"
                    rel="noopener noreferrer"
                    data-testid="cloud-sync-autolink-windows-btn"
                    className="px-2.5 py-1.5 rounded-lg text-xs font-semibold flex items-center gap-1"
                    style={{ backgroundColor: 'var(--accent)', color: 'var(--accent-fg)' }}
                  >
                    <Laptop className="w-3.5 h-3.5" />
                    <span>Auto-Link Windows App</span>
                  </a>
                )}
                <button
                  type="button"
                  onClick={() => {
                    navigator.clipboard?.writeText(generatedPairToken);
                    setCopiedPairToken(true);
                    window.setTimeout(() => setCopiedPairToken(false), 2000);
                  }}
                  data-testid="cloud-sync-copy-token-btn"
                  className="px-2.5 py-1.5 rounded-lg border text-xs font-medium flex items-center gap-1 hover:bg-[var(--bg-hover)]"
                  style={{ borderColor: 'var(--border-strong)', color: 'var(--text-primary)' }}
                >
                  {copiedPairToken ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
                  <span>{copiedPairToken ? 'Copied' : 'Copy Token'}</span>
                </button>
              </div>
            </div>
            <div
              className="px-3 py-2 rounded-lg border font-mono-tabular text-[11px] truncate select-all"
              style={{
                backgroundColor: 'var(--bg-surface)',
                borderColor: 'var(--border-subtle)',
                color: 'var(--text-muted)',
              }}
            >
              {generatedPairToken}
            </div>
            <p className="text-[11px]" style={{ color: 'var(--text-muted)' }}>
              Paste this token into Viewer on your other device once. After linking, Cloud Sync stays signed in
              automatically with no extra steps.
            </p>
          </div>
        )}

        {/* Direct Google Sign-In & Device Linking Panel (Android APK, Windows EXE, or fallback) */}
        {!cloudUser && (isLocalStandalone || isNative || cloudPairingNeeded) && (
          <div
            data-testid="cloud-sync-pairing-panel"
            className="p-4 rounded-xl border space-y-3 text-xs"
            style={{
              backgroundColor: 'var(--bg-elevated)',
              borderColor: cloudPairingNeeded ? 'var(--accent)' : 'var(--border-subtle)',
              color: 'var(--text-secondary)',
            }}
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2 font-semibold" style={{ color: 'var(--text-primary)' }}>
                <KeyRound className="w-4 h-4" style={{ color: 'var(--accent)' }} />
                <span>
                  {isNative
                    ? 'Sign in with Google on Android'
                    : 'Sign in with Google on Laptop'}
                </span>
              </div>
              <a
                href={directGoogleAuthUrl}
                target="_blank"
                rel="noopener noreferrer"
                onClick={handleStartDirectGoogleAuth}
                data-testid="cloud-sync-browser-relay-btn"
                className="px-3 py-1.5 rounded-lg text-xs font-semibold flex items-center gap-1.5"
                style={{ backgroundColor: 'var(--accent)', color: 'var(--accent-fg)' }}
              >
                <ExternalLink className="w-3.5 h-3.5" />
                <span>1. Open Google Sign-In</span>
              </a>
            </div>

            <ol className="space-y-1.5 leading-relaxed list-decimal list-inside">
              <li>
                Tap <strong style={{ color: 'var(--text-primary)' }}>1. Sign in with Google</strong> and pick your
                Google account in {isNative ? 'Chrome' : 'the new browser tab'}.
              </li>
              <li>
                After picking your account, <code className="font-mono-tabular">firebaseapp.com</code> will display a{' '}
                <strong style={{ color: '#FBBF24' }}>“missing initial state”</strong> message —{' '}
                <strong style={{ color: '#34D399' }}>that is normal and means sign-in succeeded!</strong>
              </li>
              <li>
                Do <strong>not</strong> copy the page text. Tap the{' '}
                <strong style={{ color: 'var(--text-primary)' }}>browser address bar at the very top</strong>, copy the
                full URL (ending in <code className="font-mono-tabular">#access_token=…&amp;id_token=…</code>), paste
                it below, and tap <strong style={{ color: 'var(--text-primary)' }}>Link Device</strong>.
              </li>
            </ol>

            <form onSubmit={handleSubmitCloudPairToken} className="space-y-2">
              <div className="flex flex-col sm:flex-row gap-2">
                <div className="flex-1 flex items-center gap-1.5">
                  <input
                    ref={cloudPairInputRef}
                    type="text"
                    autoComplete="off"
                    autoCorrect="off"
                    autoCapitalize="none"
                    spellCheck={false}
                    value={cloudPairInput}
                    onChange={(e) => setCloudPairInput(e.target.value)}
                    onInput={(e) => setCloudPairInput((e.target as HTMLInputElement).value)}
                    onPaste={(e) => {
                      const pasted = e.clipboardData?.getData('text');
                      if (pasted) {
                        window.setTimeout(() => {
                          const v = cloudPairInputRef.current?.value;
                          setCloudPairInput(typeof v === 'string' && v.length > 0 ? v : pasted);
                        }, 0);
                      }
                    }}
                    placeholder={`2. Paste the firebaseapp.com/#… URL (or ${CLOUD_PAIRING_PREFIX}… token)`}
                    aria-label="Paste Google sign-in URL or Cloud Sync pairing token"
                    data-testid="cloud-sync-token-input"
                    className="flex-1 min-w-0 px-3 py-2 text-xs rounded-lg border bg-transparent font-mono-tabular"
                    style={{ borderColor: 'var(--border-strong)', color: 'var(--text-primary)' }}
                  />
                  <button
                    type="button"
                    onClick={handlePasteCloudPairToken}
                    data-testid="cloud-sync-paste-token-btn"
                    className="px-2.5 py-2 rounded-lg border text-xs font-medium flex items-center gap-1 shrink-0 hover:bg-[var(--bg-hover)]"
                    style={{ borderColor: 'var(--border-strong)', color: 'var(--text-primary)' }}
                  >
                    <ClipboardPaste className="w-3.5 h-3.5" />
                    <span>Paste</span>
                  </button>
                </div>
                <button
                  type="submit"
                  disabled={cloudSyncing || !cloudPairInput.trim()}
                  data-testid="cloud-sync-link-device-btn"
                  className="px-4 py-2 rounded-lg text-xs font-semibold disabled:opacity-40 whitespace-nowrap"
                  style={{ backgroundColor: 'var(--accent)', color: 'var(--accent-fg)' }}
                >
                  {cloudSyncing ? 'Linking…' : 'Link Device'}
                </button>
              </div>
              {cloudPairDiagnosis.valid && (
                <p
                  data-testid="cloud-sync-token-valid"
                  className="text-[11px] font-medium flex items-center gap-1.5"
                  style={{ color: '#34D399' }}
                >
                  <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
                  <span>
                    {cloudPairDiagnosis.payload?.email
                      ? `Ready to link ${cloudPairDiagnosis.payload.email} — tap Link Device.`
                      : 'Valid Google sign-in link detected — tap Link Device.'}
                  </span>
                </p>
              )}
              {!cloudPairDiagnosis.valid && cloudPairDiagnosis.hint && (
                <p
                  data-testid="cloud-sync-token-hint"
                  className="text-[11px] leading-relaxed"
                  style={{ color: '#FBBF24' }}
                >
                  {cloudPairDiagnosis.hint}
                </p>
              )}
            </form>

            {showCloudPairing && (
              <p className="text-[11px]" style={{ color: 'var(--text-muted)' }}>
                You only need to do this once per device — after linking, feeds, weights, read posts, settings, and
                stats stay synced automatically between your laptop and phone.
              </p>
            )}
          </div>
        )}

        {cloudSyncError && cloudSyncError !== syncStatus.cloud.reason && (
          <div
            className="p-3 rounded-xl border text-xs"
            style={{
              backgroundColor: 'rgba(239, 68, 68, 0.08)',
              borderColor: 'rgba(239, 68, 68, 0.35)',
              color: '#FCA5A5',
            }}
          >
            {cloudSyncError}
          </div>
        )}
      </section>

      {/* 2. Standalone Windows EXE Launcher (Web Only) */}
      {!isNative && (
        <section
          aria-label="Download Windows Launcher"
          data-testid="windows-exe-panel"
          className="p-5 rounded-2xl border space-y-4"
          style={{ backgroundColor: 'var(--bg-surface)', borderColor: 'var(--border-subtle)' }}
        >
          <div className="flex flex-wrap items-start justify-between gap-4">
            <div className="flex items-start gap-3 min-w-0">
              <div
                className="w-11 h-11 rounded-xl flex items-center justify-center shrink-0"
                style={{ backgroundColor: 'var(--accent-soft)', color: 'var(--accent)' }}
              >
                <Laptop className="w-5 h-5" />
              </div>
              <div className="space-y-1 min-w-0">
                <h3 className="font-display text-base font-bold" style={{ color: 'var(--text-primary)' }}>
                  Viewer for Windows (One-Click .exe Launcher)
                </h3>
                <p className="text-xs leading-relaxed" style={{ color: 'var(--text-secondary)' }}>
                  Self-contained single-file Windows launcher — double-click to open Viewer right in your laptop
                  browser. No PowerShell, Node.js, or AI Studio required.
                </p>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2 shrink-0">
              {desktopInfo?.available ? (
                <button
                  type="button"
                  onClick={handleDownloadDesktopExe}
                  disabled={exeDownloading}
                  data-testid="download-windows-exe-btn"
                  className="px-4 py-2.5 rounded-xl text-xs font-semibold flex items-center gap-2 transition-opacity hover:opacity-90 disabled:opacity-70"
                  style={{ backgroundColor: 'var(--accent)', color: 'var(--accent-fg)' }}
                >
                  {exeDownloading ? (
                    <RefreshCw className="w-4 h-4 animate-spin" />
                  ) : exeDownloadSuccess ? (
                    <Check className="w-4 h-4" />
                  ) : (
                    <Download className="w-4 h-4" />
                  )}
                  <span>
                    {exeDownloading
                      ? exeDownloadProgress === 0 && !desktopInfo.sizeBytes
                        ? 'Preparing .exe…'
                        : `Downloading… ${exeDownloadProgress ?? 0}%`
                      : exeDownloadSuccess
                        ? `Verified & Downloaded (${formatBytes(desktopInfo.sizeBytes)})`
                        : desktopInfo.sizeBytes > 0
                          ? `Download .exe (${formatBytes(desktopInfo.sizeBytes)})`
                          : 'Download .exe'}
                  </span>
                </button>
              ) : (
                <span
                  className="px-3.5 py-2 rounded-xl border text-xs font-medium"
                  style={{
                    borderColor: 'var(--border-subtle)',
                    backgroundColor: 'var(--bg-elevated)',
                    color: 'var(--text-muted)',
                  }}
                >
                  Windows launcher building…
                </span>
              )}
            </div>
          </div>

          {exeDownloadError && (
            <div
              className="p-3 rounded-xl border text-xs"
              style={{
                backgroundColor: 'rgba(239, 68, 68, 0.08)',
                borderColor: 'rgba(239, 68, 68, 0.35)',
                color: '#FCA5A5',
              }}
            >
              {exeDownloadError}
            </div>
          )}

          {desktopInfo?.available && (
            <div
              className="p-3.5 rounded-xl border space-y-2.5 text-xs"
              style={{
                backgroundColor: 'var(--bg-elevated)',
                borderColor: 'var(--border-subtle)',
                color: 'var(--text-secondary)',
              }}
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex flex-wrap items-center gap-x-3 gap-y-1 font-mono-tabular text-[11px]">
                  <span style={{ color: 'var(--text-primary)' }}>v{desktopInfo.version}</span>
                  <span>Windows 10 / 11 (64-bit)</span>
                  <span>{formatBytes(desktopInfo.sizeBytes)}</span>
                  <span style={{ color: 'var(--text-primary)' }}>Standalone Single-File EXE</span>
                </div>
                {desktopInfo.sha256 && (
                  <button
                    type="button"
                    onClick={() => {
                      navigator.clipboard?.writeText(desktopInfo.sha256 || '');
                      setCopiedExeSha(true);
                      window.setTimeout(() => setCopiedExeSha(false), 1800);
                    }}
                    className="font-mono-tabular text-[11px] flex items-center gap-1 hover:underline"
                    style={{ color: 'var(--accent)' }}
                  >
                    {copiedExeSha ? <Check className="w-3 h-3" /> : <Copy className="w-3 h-3" />}
                    <span>{copiedExeSha ? 'SHA-256 Copied' : `SHA-256: ${desktopInfo.sha256.slice(0, 12)}…`}</span>
                  </button>
                )}
              </div>

              <ol
                className="pt-2 border-t space-y-1 text-[11.5px] list-decimal list-inside"
                style={{ borderColor: 'var(--border-subtle)' }}
              >
                <li>
                  Save <code className="font-mono-tabular">{desktopInfo.filename}</code> anywhere (e.g. Desktop) and
                  double-click it.
                </li>
                <li>
                  If Windows SmartScreen appears for a personal unsigned app, click{' '}
                  <strong style={{ color: 'var(--text-primary)' }}>More info → Run anyway</strong>.
                </li>
                <li>
                  Viewer opens automatically at <code className="font-mono-tabular">http://localhost:3000</code> and
                  syncs live with your Android phone via Cloud Sync.
                </li>
              </ol>
            </div>
          )}
        </section>
      )}

      {/* 3. Native Android Status or Web APK Download */}
      {isNative ? (
        <section
          className="p-4 rounded-2xl border flex items-center gap-3"
          style={{ backgroundColor: 'var(--bg-surface)', borderColor: 'var(--border-subtle)' }}
        >
          <div
            className="w-9 h-9 rounded-xl flex items-center justify-center shrink-0"
            style={{ backgroundColor: 'var(--accent-soft)', color: 'var(--accent)' }}
          >
            <Smartphone className="w-4 h-4" />
          </div>
          <div className="text-xs">
            <div className="font-semibold" style={{ color: 'var(--text-primary)' }}>
              Viewer Native Android App Active (v1.5)
            </div>
            <div style={{ color: 'var(--text-muted)' }}>
              Running standalone package <code className="font-mono-tabular">com.viewer.reddit</code> with direct
              native Reddit API access and live Cloud Sync.
            </div>
          </div>
        </section>
      ) : (
        <section
          aria-label="Download Android APK"
          data-testid="android-apk-panel"
          className="p-5 rounded-2xl border space-y-4"
          style={{ backgroundColor: 'var(--bg-surface)', borderColor: 'var(--border-subtle)' }}
        >
          <div className="flex flex-wrap items-start justify-between gap-4">
            <div className="flex items-start gap-3 min-w-0">
              <div
                className="w-11 h-11 rounded-xl flex items-center justify-center shrink-0 overflow-hidden border"
                style={{ backgroundColor: 'var(--bg-elevated)', borderColor: 'var(--border-subtle)' }}
              >
                <img
                  src="/pwa-192x192.png"
                  alt="Viewer Android app icon"
                  className="w-full h-full object-cover"
                />
              </div>
              <div className="space-y-1 min-w-0">
                <h3 className="font-display text-base font-bold" style={{ color: 'var(--text-primary)' }}>
                  Viewer for Android (Standalone APK)
                </h3>
                <p className="text-xs leading-relaxed" style={{ color: 'var(--text-secondary)' }}>
                  Signed release Android app (<code className="font-mono-tabular">com.viewer.reddit</code>) with
                  native HTTP networking, direct media resolution, and verified SHA-256 download.
                </p>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2 shrink-0">
              {apkInfo?.available ? (
                <button
                  type="button"
                  onClick={handleDownloadApk}
                  disabled={apkDownloading}
                  className="px-4 py-2.5 rounded-xl text-xs font-semibold flex items-center gap-2 transition-opacity hover:opacity-90 disabled:opacity-70"
                  style={{ backgroundColor: 'var(--accent)', color: 'var(--accent-fg)' }}
                >
                  {apkDownloading ? (
                    <RefreshCw className="w-4 h-4 animate-spin" />
                  ) : apkDownloadSuccess ? (
                    <Check className="w-4 h-4" />
                  ) : (
                    <Download className="w-4 h-4" />
                  )}
                  <span>
                    {apkDownloading
                      ? `Downloading… ${apkDownloadProgress ?? 0}%`
                      : apkDownloadSuccess
                        ? `Verified & Downloaded (${formatBytes(apkInfo.sizeBytes)})`
                        : `Download APK (${formatBytes(apkInfo.sizeBytes)})`}
                  </span>
                </button>
              ) : (
                <span
                  className="px-3.5 py-2 rounded-xl border text-xs font-medium"
                  style={{
                    borderColor: 'var(--border-subtle)',
                    backgroundColor: 'var(--bg-elevated)',
                    color: 'var(--text-muted)',
                  }}
                >
                  APK available on Android build
                </span>
              )}
              <PWAInstallButton />
            </div>
          </div>

          {apkDownloadError && (
            <div
              className="p-3 rounded-xl border text-xs"
              style={{
                backgroundColor: 'rgba(239, 68, 68, 0.08)',
                borderColor: 'rgba(239, 68, 68, 0.35)',
                color: '#FCA5A5',
              }}
            >
              {apkDownloadError}
            </div>
          )}

          {apkInfo?.available && (
            <div
              className="p-3.5 rounded-xl border space-y-2.5 text-xs"
              style={{
                backgroundColor: 'var(--bg-elevated)',
                borderColor: 'var(--border-subtle)',
                color: 'var(--text-secondary)',
              }}
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex flex-wrap items-center gap-x-3 gap-y-1 font-mono-tabular text-[11px]">
                  <span style={{ color: 'var(--text-primary)' }}>v{apkInfo.version}</span>
                  <span>Android 6.0+ (API 23+)</span>
                  <span>{formatBytes(apkInfo.sizeBytes)}</span>
                  <span className="inline-flex items-center gap-1" style={{ color: 'var(--text-primary)' }}>
                    <ShieldCheck className="w-3.5 h-3.5" style={{ color: 'var(--accent)' }} />
                    Signed APK
                  </span>
                </div>
                {apkInfo.sha256 && (
                  <button
                    type="button"
                    onClick={() => {
                      navigator.clipboard?.writeText(apkInfo.sha256 || '');
                      setCopiedSha(true);
                      window.setTimeout(() => setCopiedSha(false), 1800);
                    }}
                    className="font-mono-tabular text-[11px] flex items-center gap-1 hover:underline"
                    style={{ color: 'var(--accent)' }}
                  >
                    {copiedSha ? <Check className="w-3 h-3" /> : <Copy className="w-3 h-3" />}
                    <span>{copiedSha ? 'SHA-256 Copied' : `SHA-256: ${apkInfo.sha256.slice(0, 12)}…`}</span>
                  </button>
                )}
              </div>

              <ol
                className="pt-2 border-t space-y-1 text-[11.5px] list-decimal list-inside"
                style={{ borderColor: 'var(--border-subtle)' }}
              >
                <li>Open this page on your Android phone and tap <strong style={{ color: 'var(--text-primary)' }}>Download APK</strong>.</li>
                <li>Open <code className="font-mono-tabular">{apkInfo.filename}</code> from your browser downloads or Files app.</li>
                <li>If prompted, allow <strong style={{ color: 'var(--text-primary)' }}>Install unknown apps</strong> for your browser, then tap <strong style={{ color: 'var(--text-primary)' }}>Install</strong>.</li>
              </ol>
            </div>
          )}
        </section>
      )}

      {/* 3. Multireddits & Custom Feeds */}
      <section
        className="p-5 rounded-2xl border space-y-3"
        style={{ backgroundColor: 'var(--bg-surface)', borderColor: 'var(--border-subtle)' }}
      >
        <div>
          <h3 className="font-display text-base font-semibold" style={{ color: 'var(--text-primary)' }}>
            Multireddits & Equalized Feeds
          </h3>
          <p className="text-xs mt-0.5" style={{ color: 'var(--text-muted)' }}>
            Edits you make to Reddit multireddits sync automatically. You can also save any local Equalized Feed to
            your Reddit account.
          </p>
        </div>
        <div className="divide-y" style={{ borderColor: 'var(--border-subtle)' }}>
          {feeds.map((feed) => (
            <div key={feed.id} className="py-3 flex flex-wrap items-center justify-between gap-3">
              <div className="min-w-0">
                <div className="text-sm font-semibold" style={{ color: 'var(--text-primary)' }}>
                  {feed.name}
                </div>
                <div className="text-xs font-mono-tabular" style={{ color: 'var(--text-muted)' }}>
                  {feed.kind === 'multi' ? 'Auto-Synced Reddit Multi' : 'Local Equalized Feed'} ·{' '}
                  {feed.subreddits.length} subreddits
                </div>
              </div>
              <div className="flex items-center gap-2">
                <AppLink
                  to={feedPath(feed.id)}
                  onClick={() => selectFeed(feed.id)}
                  className="px-3 py-1.5 rounded-lg border text-xs font-medium hover:bg-[var(--bg-hover)]"
                  style={{ borderColor: 'var(--border-subtle)', color: 'var(--text-primary)' }}
                >
                  Open & Edit
                </AppLink>
                {feed.kind !== 'multi' && account.connected && (
                  <button
                    type="button"
                    onClick={() => syncFeedToRedditMulti(feed.id)}
                    className="px-3 py-1.5 rounded-lg text-xs font-medium flex items-center gap-1.5"
                    style={{ backgroundColor: 'var(--accent-soft)', color: 'var(--accent)' }}
                  >
                    <CloudUpload className="w-3.5 h-3.5" />
                    <span>Save to Reddit</span>
                  </button>
                )}
              </div>
            </div>
          ))}
        </div>
      </section>

      {/* 4. Quick Importers & JSON Backup */}
      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
        <form
          onSubmit={handlePublicProfileImport}
          className="p-4 rounded-2xl border space-y-3"
          style={{ backgroundColor: 'var(--bg-surface)', borderColor: 'var(--border-subtle)' }}
        >
          <h3 className="font-display text-sm font-semibold" style={{ color: 'var(--text-primary)' }}>
            Import from Public Username
          </h3>
          <p className="text-xs" style={{ color: 'var(--text-muted)' }}>
            Build an equalized feed from any public Reddit profile without signing in.
          </p>
          <div className="flex gap-2">
            <input
              type="text"
              value={publicUser}
              onChange={(e) => setPublicUser(e.target.value)}
              placeholder="u/username"
              aria-label="Reddit username to import"
              className="flex-1 px-3 py-2 text-xs rounded-lg border bg-transparent"
              style={{ borderColor: 'var(--border-subtle)', color: 'var(--text-primary)' }}
            />
            <button
              type="submit"
              disabled={!publicUser.trim() || importingPublic}
              className="px-3 py-2 rounded-lg text-xs font-semibold disabled:opacity-40"
              style={{ backgroundColor: 'var(--accent)', color: 'var(--accent-fg)' }}
            >
              {importingPublic ? 'Importing...' : 'Import'}
            </button>
          </div>
        </form>

        <form
          onSubmit={handleBulkImport}
          className="p-4 rounded-2xl border space-y-3"
          style={{ backgroundColor: 'var(--bg-surface)', borderColor: 'var(--border-subtle)' }}
        >
          <h3 className="font-display text-sm font-semibold" style={{ color: 'var(--text-primary)' }}>
            Bulk Subreddit / Multireddit Importer
          </h3>
          <input
            type="text"
            value={bulkName}
            onChange={(e) => setBulkName(e.target.value)}
            placeholder="Feed name"
            aria-label="Bulk feed name"
            className="w-full px-3 py-2 text-xs rounded-lg border bg-transparent"
            style={{ borderColor: 'var(--border-subtle)', color: 'var(--text-primary)' }}
          />
          <div className="flex gap-2">
            <input
              type="text"
              value={bulkInput}
              onChange={(e) => setBulkInput(e.target.value)}
              placeholder="r/analog+space+architecture or comma list"
              aria-label="Subreddit list or Reddit multi URL"
              className="flex-1 px-3 py-2 text-xs rounded-lg border bg-transparent"
              style={{ borderColor: 'var(--border-subtle)', color: 'var(--text-primary)' }}
            />
            <button
              type="submit"
              disabled={!bulkInput.trim()}
              className="px-3 py-2 rounded-lg text-xs font-semibold disabled:opacity-40"
              style={{ backgroundColor: 'var(--accent)', color: 'var(--accent-fg)' }}
            >
              Create
            </button>
          </div>
        </form>
      </div>

      {/* Backup & Restore */}
      <section
        className="p-4 rounded-2xl border flex flex-wrap items-center justify-between gap-3"
        style={{ backgroundColor: 'var(--bg-surface)', borderColor: 'var(--border-subtle)' }}
      >
        <div>
          <h3 className="font-display text-sm font-semibold" style={{ color: 'var(--text-primary)' }}>
            Portable Backup (Feeds, Weights, Preferences & Stats)
          </h3>
          <p className="text-xs mt-0.5" style={{ color: 'var(--text-muted)' }}>
            Export or restore your feeds, weights, themes, and activity stats. Importing merges stats safely without
            overwriting existing history.
          </p>
        </div>
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={handleDownloadBackup}
            className="px-3.5 py-2 rounded-lg border text-xs font-medium flex items-center gap-1.5 hover:bg-[var(--bg-hover)]"
            style={{ borderColor: 'var(--border-strong)', color: 'var(--text-primary)' }}
          >
            <Download className="w-3.5 h-3.5" />
            <span>Export JSON</span>
          </button>
          <label
            className="px-3.5 py-2 rounded-lg text-xs font-semibold flex items-center gap-1.5 cursor-pointer"
            style={{ backgroundColor: 'var(--accent)', color: 'var(--accent-fg)' }}
          >
            <Upload className="w-3.5 h-3.5" />
            <span>Import JSON</span>
            <input
              type="file"
              accept="application/json"
              onChange={handleUploadBackup}
              className="hidden"
            />
          </label>
        </div>
      </section>
    </div>
  );
}
