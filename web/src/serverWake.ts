// Waking the API server after a quiet period.
//
// The API host puts the server to sleep after 15 minutes without traffic (Render's free plan); the next
// request then waits 30-60 s while it starts. This module makes that wait as short and as visible as possible:
//  - It starts waking the server the moment the app opens or comes back to the foreground, so the start-up
//    overlaps with the person typing their password or the phone finding its GPS position.
//  - Changes (sign-in, punch, leave, ...) wait for the server to answer /health before they are sent, instead
//    of hanging on a request a phone network may drop halfway, leaving it unclear whether a punch was saved.
//  - It publishes a state the app shows as a "starting the server" notice.
// It never throws: if the server cannot be reached, the request itself goes ahead and reports the error.

export type WakeState = 'idle' | 'waking' | 'ready' | 'unreachable';
export type WakeSnapshot = { state: WakeState; since: number };

type Options = {
  healthUrl: string;
  fetchImpl?: typeof fetch;
  now?: () => number;
  sleep?: (ms: number) => Promise<void>;
  isOnline?: () => boolean;
  /** Called with how long a real cold start took, so the next countdown can use it. */
  onColdStart?: (tookMs: number) => void;
};

/** A server that answered within this time is certainly awake (the host's idle limit is 15 minutes). */
export const FRESH_FOR_MS = 10 * 60_000;
/** Give up waking after this long; a cold start normally takes 30-60 s. */
export const WAKE_LIMIT_MS = 90_000;
/** One /health request may itself be held by the host for the whole start-up. */
const ATTEMPT_TIMEOUT_MS = 65_000;
/** After giving up, let requests through at once (and fail fast) for this long before trying again. */
const UNREACHABLE_COOLDOWN_MS = 30_000;
/** A wake that took at least this long was a real start-up, not just a slow network. */
const COLD_START_MIN_MS = 5_000;

/** The /health address for an API base such as https://api.example.com/api. */
export function healthUrlFor(apiBase: string, fallbackOrigin = typeof window !== 'undefined' ? window.location.origin : 'http://localhost') {
  try {
    const url = new URL(apiBase, fallbackOrigin);
    return new URL('/health', url.origin).toString();
  } catch { return ''; }
}

export function createServerWake({ healthUrl, fetchImpl, now = Date.now, sleep, isOnline, onColdStart }: Options) {
  const doFetch: typeof fetch = fetchImpl ?? ((input, init) => fetch(input, init));
  const pause = sleep ?? ((ms: number) => new Promise<void>(resolve => setTimeout(resolve, ms)));
  const online = isOnline ?? (() => typeof navigator === 'undefined' || navigator.onLine !== false);
  let snapshot: WakeSnapshot = { state: 'idle', since: now() };
  let lastContact = 0;
  let inFlight: Promise<boolean> | null = null;
  const listeners = new Set<() => void>();

  const set = (state: WakeState) => {
    if (snapshot.state === state) return;
    snapshot = { state, since: now() };
    for (const listener of listeners) listener();
  };

  async function attempt(): Promise<'up' | 'starting' | 'failed'> {
    const controller = typeof AbortController !== 'undefined' ? new AbortController() : undefined;
    const timer = controller ? setTimeout(() => controller.abort(), ATTEMPT_TIMEOUT_MS) : undefined;
    try {
      const response = await doFetch(healthUrl, { cache: 'no-store', signal: controller?.signal });
      // Any answer below 500 comes from the API process itself, so it is running (a 404 from a wrong address
      // must not hold every change for the full limit). 5xx: the host's router, or the API still starting.
      return response.status < 500 ? 'up' : 'starting';
    } catch { return 'failed'; } finally { if (timer) clearTimeout(timer); }
  }

  async function run(): Promise<boolean> {
    const started = now();
    set('waking');
    for (let round = 1; ; round++) {
      const result = await attempt();
      if (result === 'up') {
        const took = now() - started;
        if (took >= COLD_START_MIN_MS) onColdStart?.(took);
        markAlive();
        return true;
      }
      if (lastContact > started) return true; // an API request got through meanwhile
      if (!online() || now() - started >= WAKE_LIMIT_MS) { set('unreachable'); return false; }
      await pause(Math.min(round * 1000, 5000));
    }
  }

  /** Starts waking the server (or joins a wake already under way). Resolves true once it answers. */
  function wake(): Promise<boolean> {
    if (!healthUrl) return Promise.resolve(true);
    if (!inFlight) inFlight = run().finally(() => { inFlight = null; });
    return inFlight;
  }

  const isFresh = () => now() - lastContact < FRESH_FOR_MS;
  const coolingDown = () => snapshot.state === 'unreachable' && now() - snapshot.since < UNREACHABLE_COOLDOWN_MS;

  /** Starts a wake in the background when the server has not been heard from recently. */
  function wakeIfStale() {
    if (!isFresh() && !coolingDown() && online()) void wake();
  }

  /** Waits until the server is awake before a change is sent. Never throws, and is instant when it is fresh. */
  async function ensureAwake(): Promise<void> {
    if (isFresh() || coolingDown() || !online()) return;
    await wake();
  }

  /** Any answer from the API (other than "still starting") shows the server is up. */
  function markAlive() {
    lastContact = now();
    set('ready');
  }

  return {
    wake,
    wakeIfStale,
    ensureAwake,
    markAlive,
    getSnapshot: () => snapshot,
    subscribe(listener: () => void) { listeners.add(listener); return () => { listeners.delete(listener); }; }
  };
}

export type ServerWake = ReturnType<typeof createServerWake>;

// ---- countdown --------------------------------------------------------------

/** Expected start-up time when this device has not seen one yet (Render free plan: usually 30-60 s). */
export const DEFAULT_STARTUP_MS = 50_000;

/** Expected start-up time: the last one this device measured, with a little headroom, kept within sane bounds. */
export function startupEstimateMs(lastColdStartMs: number | null | undefined) {
  const last = Number(lastColdStartMs);
  if (!Number.isFinite(last) || last <= 0) return DEFAULT_STARTUP_MS;
  return Math.min(90_000, Math.max(20_000, Math.round(last * 1.15)));
}

/** Where the countdown is: seconds left (never below 1 while counting), how far along, and whether it overran. */
export function startupCountdown(elapsedMs: number, estimateMs: number) {
  const remainingMs = estimateMs - Math.max(0, elapsedMs);
  if (remainingMs <= 0) return { secondsLeft: 0, progress: 0.95, overdue: true };
  return { secondsLeft: Math.max(1, Math.ceil(remainingMs / 1000)), progress: Math.min(0.95, Math.max(0.02, elapsedMs / estimateMs)), overdue: false };
}
