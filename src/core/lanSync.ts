export interface SavedLanSyncConfig {
  address: string;
  pin: string;
  lastSyncedAt?: number;
}

const LAN_SYNC_STORAGE_KEY = 'viewer_lan_sync_config_v1';

function isPrivateIpv4(host: string): boolean {
  const m = host.match(/^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/);
  if (!m) return false;
  const [a, b, c, d] = [Number(m[1]), Number(m[2]), Number(m[3]), Number(m[4])];
  if ([a, b, c, d].some((n) => !Number.isInteger(n) || n < 0 || n > 255)) return false;
  if (a === 192 && b === 168) return true;
  if (a === 10) return true;
  if (a === 172 && b >= 16 && b <= 31) return true;
  if (a === 127) return true;
  return false;
}

function isLocalHostname(host: string): boolean {
  const lower = host.toLowerCase();
  if (lower === 'localhost') return true;
  if (/^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.local$/i.test(lower)) return true;
  return false;
}

/**
 * Validates and normalizes a laptop LAN address (e.g. "192.168.1.42", "192.168.1.42:3000",
 * "http://192.168.1.42:3000/"). Restricts strictly to private LAN IPs or .local hostnames
 * so credentials/prefs are never sent over cleartext HTTP to public internet hosts.
 */
export function normalizeLaptopAddress(raw: string): { origin: string; display: string } | null {
  const trimmed = String(raw || '').trim();
  if (!trimmed || trimmed.length > 200) return null;
  const withScheme = /^https?:\/\//i.test(trimmed) ? trimmed : `http://${trimmed}`;
  let parsed: URL;
  try {
    parsed = new URL(withScheme);
  } catch {
    return null;
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return null;
  const host = parsed.hostname;
  if (!isPrivateIpv4(host) && !isLocalHostname(host)) return null;

  const explicitPortMatch = withScheme.match(/^https?:\/\/[^/?#]+:(\d+)(?:[/?#]|$)/i);
  const port = explicitPortMatch
    ? Number(explicitPortMatch[1])
    : parsed.port
      ? Number(parsed.port)
      : 3000;
  if (!Number.isInteger(port) || port < 1024 || port > 65535) return null;

  const protocol = parsed.protocol;
  const display = `${host}:${port}`;
  return { origin: `${protocol}//${display}`, display };
}

export function normalizeLanPin(raw: string): string | null {
  const digits = String(raw || '').replace(/[\s-]+/g, '').trim();
  return /^\d{6}$/.test(digits) ? digits : null;
}

export function formatLanPin(pin: string): string {
  const clean = normalizeLanPin(pin);
  if (!clean) return pin;
  return `${clean.slice(0, 3)} ${clean.slice(3)}`;
}

export function loadSavedLanSyncConfig(): SavedLanSyncConfig | null {
  try {
    if (typeof localStorage === 'undefined') return null;
    const raw = localStorage.getItem(LAN_SYNC_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<SavedLanSyncConfig>;
    const addr = parsed?.address ? normalizeLaptopAddress(parsed.address) : null;
    const pin = parsed?.pin ? normalizeLanPin(parsed.pin) : null;
    if (!addr || !pin) return null;
    return {
      address: addr.display,
      pin,
      ...(typeof parsed.lastSyncedAt === 'number' ? { lastSyncedAt: parsed.lastSyncedAt } : {}),
    };
  } catch {
    return null;
  }
}

export function saveLanSyncConfig(config: SavedLanSyncConfig): void {
  try {
    if (typeof localStorage === 'undefined') return;
    localStorage.setItem(LAN_SYNC_STORAGE_KEY, JSON.stringify(config));
  } catch {
    // ignore storage quota failures
  }
}

export function clearLanSyncConfig(): void {
  try {
    if (typeof localStorage === 'undefined') return;
    localStorage.removeItem(LAN_SYNC_STORAGE_KEY);
  } catch {
    // ignore
  }
}
