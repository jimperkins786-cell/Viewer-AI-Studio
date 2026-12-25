/**
 * Delivers one kind of data (preferences or stats, to the cloud or the local server): waits a moment to
 * bundle changes, tries again when it fails, and always knows whether something is still undelivered.
 */

export type SyncPhase = 'idle' | 'waiting' | 'syncing' | 'synced' | 'offline' | 'failed';

export interface SyncStatus {
  phase: SyncPhase;
  lastSyncedAt: number | null;
  /** Plain sentence for the user. */
  reason: string | null;
  retryAt: number | null;
}

export const IDLE_STATUS: SyncStatus = { phase: 'idle', lastSyncedAt: null, reason: null, retryAt: null };

export interface SyncProblem {
  kind: 'offline' | 'quota' | 'denied' | 'other';
  message: string;
}

export function describeSyncError(err: unknown): SyncProblem {
  const code = String((err as { code?: unknown })?.code ?? '');
  const status = Number((err as { status?: unknown })?.status ?? 0);
  const text = err instanceof Error ? err.message : String(err ?? '');
  if (/resource-exhausted|quota/i.test(`${code} ${text}`)) {
    return { kind: 'quota', message: 'The daily limit of the sync service is used up. It resets once a day.' };
  }
  if (/permission-denied|unauthenticated/.test(code)) {
    return { kind: 'denied', message: 'The sync service refused the request. Sign out and in again if this stays.' };
  }
  if (
    /unavailable|network-request-failed|deadline-exceeded/.test(code) ||
    /offline|failed to fetch|networkerror|load failed/i.test(text)
  ) {
    return { kind: 'offline', message: 'No connection. Changes are kept here and sent later.' };
  }
  if (/invalid-argument/.test(code)) {
    return { kind: 'other', message: 'The sync service could not read the data. Your changes are kept on this device.' };
  }
  if (status >= 400) return { kind: 'other', message: `The app server answered with an error (${status}).` };
  return { kind: 'other', message: 'Sync did not go through. Your changes are kept on this device.' };
}

interface Timers {
  now: () => number;
  set: (cb: () => void, ms: number) => unknown;
  clear: (id: unknown) => void;
}

export interface SyncChannelOptions {
  run: () => Promise<void>;
  /** Wait after something the user did on purpose. */
  urgentMs: number;
  /** Wait after changes that pile up while browsing. Counted from the first one, so it is also a rate limit. */
  backgroundMs: number;
  onStatus?: (status: SyncStatus) => void;
  isOnline?: () => boolean;
  timers?: Timers;
}

const BACKOFF_MS = [3_000, 10_000, 30_000, 120_000, 600_000];
const QUOTA_BACKOFF_MS = 1_800_000;

export class SyncChannel {
  private status: SyncStatus = IDLE_STATUS;
  private timer: unknown = null;
  private dueAt = 0;
  private running: Promise<void> | null = null;
  /** What is undelivered, by how soon it should go. */
  private wanted: 'urgent' | 'background' | null = null;
  private failures = 0;
  private quotaUsedUp = false;
  private stopped = false;
  private readonly timers: Timers;

  constructor(private readonly opts: SyncChannelOptions) {
    this.timers = opts.timers || {
      now: () => Date.now(),
      set: (cb, ms) => setTimeout(cb, ms),
      clear: (id) => clearTimeout(id as ReturnType<typeof setTimeout>),
    };
  }

  get current(): SyncStatus {
    return this.status;
  }

  get hasPending(): boolean {
    return this.wanted !== null;
  }

  /** Something changed and has to be delivered. */
  request(kind: 'urgent' | 'background'): void {
    this.stopped = false;
    if (this.wanted !== 'urgent') this.wanted = kind;
    if (this.running) return;
    if (this.failures > 0) return; // a retry is already planned and will carry this change too
    const now = this.timers.now();
    const wait = kind === 'urgent' ? this.opts.urgentMs : this.opts.backgroundMs;
    // An urgent change may move the delivery forward, or (typing, sliders) put a near one off a little.
    if (kind === 'urgent' ? this.dueAt === 0 || this.dueAt > now : this.dueAt === 0) this.plan(wait);
    if (this.status.phase !== 'waiting') this.report({ phase: 'waiting', reason: null, retryAt: null });
  }

  /** Delivers now if anything is waiting: the app is being hidden, or the connection is back. */
  flush(): Promise<void> {
    if (!this.wanted || this.quotaUsedUp) return this.running || Promise.resolve();
    return this.runNow();
  }

  /** Delivers now in any case. Resolves when done; the outcome is in `current`. */
  async runNow(): Promise<void> {
    if (this.running) await this.running;
    this.stopped = false;
    this.cancel();
    await this.execute();
  }

  stop(): void {
    this.stopped = true;
    this.wanted = null;
    this.failures = 0;
    this.cancel();
    this.report({ ...IDLE_STATUS });
  }

  private plan(ms: number): void {
    this.cancel();
    this.dueAt = this.timers.now() + ms;
    this.timer = this.timers.set(() => {
      this.timer = null;
      this.dueAt = 0;
      void this.execute();
    }, ms);
  }

  private cancel(): void {
    if (this.timer !== null) this.timers.clear(this.timer);
    this.timer = null;
    this.dueAt = 0;
  }

  private execute(): Promise<void> {
    if (this.running) return this.running;
    this.running = this.attempt().finally(() => {
      this.running = null;
      // Changes made while the delivery was under way.
      if (this.wanted && !this.stopped && this.timer === null) {
        this.plan(this.wanted === 'urgent' ? this.opts.urgentMs : this.opts.backgroundMs);
      }
    });
    return this.running;
  }

  private async attempt(): Promise<void> {
    if (this.opts.isOnline && !this.opts.isOnline()) {
      this.wanted ??= 'background';
      this.fail({ kind: 'offline', message: 'No connection. Changes are kept here and sent later.' });
      return;
    }
    const taken = this.wanted;
    this.wanted = null;
    this.report({ phase: 'syncing', retryAt: null });
    try {
      await this.opts.run();
      if (this.stopped) return;
      this.failures = 0;
      this.quotaUsedUp = false;
      this.report({
        phase: this.wanted ? 'waiting' : 'synced',
        lastSyncedAt: this.timers.now(),
        reason: null,
        retryAt: null,
      });
    } catch (err) {
      if (this.stopped) return;
      this.wanted ??= taken ?? 'background';
      this.fail(describeSyncError(err));
    }
  }

  private fail(problem: SyncProblem): void {
    const wait =
      problem.kind === 'quota' ? QUOTA_BACKOFF_MS : BACKOFF_MS[Math.min(this.failures, BACKOFF_MS.length - 1)];
    this.failures += 1;
    this.quotaUsedUp = problem.kind === 'quota';
    this.plan(wait);
    this.report({
      phase: problem.kind === 'offline' ? 'offline' : 'failed',
      reason: problem.message,
      retryAt: this.timers.now() + wait,
    });
  }

  private report(patch: Partial<SyncStatus>): void {
    this.status = { ...this.status, ...patch };
    this.opts.onStatus?.(this.status);
  }
}

/** One line for several channels: the worst news wins. */
export function combineStatus(list: SyncStatus[]): SyncStatus {
  const rank: SyncPhase[] = ['failed', 'offline', 'syncing', 'waiting', 'synced', 'idle'];
  const active = list.filter((s) => s.phase !== 'idle');
  if (active.length === 0) return IDLE_STATUS;
  const worst = [...active].sort((a, b) => rank.indexOf(a.phase) - rank.indexOf(b.phase))[0];
  const times = active.map((s) => s.lastSyncedAt).filter((t): t is number => t !== null);
  return { ...worst, lastSyncedAt: times.length === active.length ? Math.min(...times) : null };
}

export interface SyncSentence {
  text: string;
  tone: 'good' | 'busy' | 'bad';
}

const clock = (ms: number) => new Date(ms).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });

function when(ms: number, now: number): string {
  if (now - ms < 60_000) return 'just now';
  const day = new Date(ms).toDateString() === new Date(now).toDateString();
  return day ? `at ${clock(ms)}` : `on ${new Date(ms).toLocaleDateString()} at ${clock(ms)}`;
}

/** What the account page says about a status. */
export function describeStatus(s: SyncStatus, now = Date.now()): SyncSentence {
  const last = s.lastSyncedAt ? ` Last synced ${when(s.lastSyncedAt, now)}.` : '';
  switch (s.phase) {
    case 'synced':
      return { text: `Everything is synced.${last}`, tone: 'good' };
    case 'waiting':
      return { text: `New changes will be sent shortly.${last}`, tone: 'busy' };
    case 'syncing':
      return { text: 'Syncing now.', tone: 'busy' };
    case 'offline':
      return { text: `${s.reason || 'No connection. Changes are kept here and sent later.'}${last}`, tone: 'bad' };
    case 'failed':
      return {
        text: `${s.reason || 'Sync did not go through.'}${s.retryAt ? ` Next try ${s.retryAt <= now + 60_000 ? 'in a moment' : `at ${clock(s.retryAt)}`}.` : ''}${last}`,
        tone: 'bad',
      };
    default:
      return { text: 'Not synced yet.', tone: 'busy' };
  }
}
