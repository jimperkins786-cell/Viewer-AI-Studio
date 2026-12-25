import { isNativeCapacitor } from './apiClient';

export interface LoggedError {
  at: number;
  /** app: the page. server: the program behind it. start: it could not start. */
  from: 'app' | 'server' | 'start';
  text: string;
  /** How often the same thing happened in a row. */
  times?: number;
}

const KEY = 'viewer_error_log_v1';
/** Read by the start-up check in index.html, which runs before anything else has loaded. */
const OFF_KEY = 'viewer_error_log_off';
const MAX = 100;

/** Takes out what identifies someone or lets someone in: tokens, sign-in codes, email addresses, address details. */
export function redact(text: string): string {
  return text
    .replace(/\b(Bearer|Basic)\s+[\w.~+/=-]+/gi, '$1 …')
    .replace(/\b((?:access_|refresh_|id_)?token|code|secret|password|state|key)(["']?\s*[=:]\s*["']?)[^\s"'&,}]+/gi, '$1$2…')
    .replace(/[\w.+-]+@[\w-]+\.[\w.-]+/g, '…@…')
    .replace(/(https?:\/\/[^\s"'?#]+)[?#][^\s"')]*/gi, '$1?…')
    .replace(/\/(u|user|r)\/[\w-]+/gi, '/$1/…')
    .replace(/([A-Z]:\\Users\\)[^\\\s]+/gi, '$1…')
    .slice(0, 1200);
}

/** Things browsers report that are not faults. */
const NOISE = /ResizeObserver loop|AbortError|The play\(\) request was interrupted|signal is aborted|NotAllowedError: play\(\)/i;

export function addEntry(list: LoggedError[], entry: LoggedError): LoggedError[] {
  const last = list[list.length - 1];
  if (last && last.text === entry.text && last.from === entry.from) {
    return [...list.slice(0, -1), { ...last, at: entry.at, times: (last.times || 1) + 1 }];
  }
  return [...list, entry].slice(-MAX);
}

let enabled = true;
let installed = false;

function readOwn(): LoggedError[] {
  try {
    return JSON.parse(localStorage.getItem(KEY) || '[]') as LoggedError[];
  } catch {
    return [];
  }
}

export function logError(error: unknown, where = ''): void {
  if (!enabled) return;
  const err = error as { message?: string; stack?: string } | undefined;
  const raw = err?.stack?.includes(err.message || '\n') ? err.stack : err?.message || String(error);
  if (NOISE.test(raw)) return;
  const text = redact(`${where ? `${where}: ` : ''}${raw}`);
  try {
    localStorage.setItem(KEY, JSON.stringify(addEntry(readOwn(), { at: Date.now(), from: 'app', text })));
  } catch {
    // No room left to write it down
  }
}

export function setErrorLog(on: boolean): void {
  enabled = on;
  try {
    if (on) localStorage.removeItem(OFF_KEY);
    else {
      localStorage.setItem(OFF_KEY, '1');
      localStorage.removeItem(KEY);
    }
  } catch {
    // Stays as it was
  }
}

export function installErrorLog(): void {
  if (installed || typeof window === 'undefined') return;
  installed = true;
  enabled = localStorage.getItem(OFF_KEY) !== '1';
  window.addEventListener('error', (e) => {
    // A picture that does not load comes by here too, without a message
    if (e.message) logError(e.error || e.message);
  });
  window.addEventListener('unhandledrejection', (e) => logError(e.reason, 'Not handled'));
}

export async function readErrorLog(): Promise<LoggedError[]> {
  const own = readOwn();
  if (isNativeCapacitor()) return own.reverse();
  const server = await fetch('/api/error-log').then((r) => r.json() as Promise<{ entries?: LoggedError[] }>).catch(() => ({ entries: [] }));
  return [...own, ...(server.entries || [])].sort((a, b) => b.at - a.at).slice(0, MAX);
}

export async function clearErrorLog(): Promise<void> {
  localStorage.removeItem(KEY);
  if (!isNativeCapacitor()) await fetch('/api/error-log', { method: 'DELETE' }).catch(() => {});
}
