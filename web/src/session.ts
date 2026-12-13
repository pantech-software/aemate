// Single source of truth for the signed-in session and every authenticated
// request. Components may still pass their `session` prop to api(), but the
// token actually sent is always the latest one in storage, so long-lived
// closures (polling, intervals) can never send a stale token.

import { createServerWake, healthUrlFor } from './serverWake';

export type Session = { accessToken: string; refreshToken: string; role: 'SUPER_ADMIN' | 'ADMIN' | 'EMPLOYEE'; employeeId?: string; loginId?: string; name?: string; mustChangePassword?: boolean };

export const SESSION_STORAGE_KEY = 'ae-session';
export const SESSION_EXPIRED_EVENT = 'ae-auth-expired';
export const SESSION_REFRESHED_EVENT = 'ae-session-refreshed';
const REFRESH_LOCK = 'ae-session-refresh';
const REFRESH_TIMEOUT_MS = 20_000;
// After a temporary refresh failure, wait before calling /auth/refresh again.
const NETWORK_RETRY_DELAY_MS = 10_000;
const RATE_LIMIT_RETRY_DELAY_MS = 30_000;
const MAX_RETRY_DELAY_MS = 15 * 60_000;

function resolveApiBase() {
  const configured = import.meta.env.VITE_API_URL?.trim();
  if (configured) return configured.replace(/\/$/, '');
  if (typeof window === 'undefined' || !window.location) return 'http://localhost:5000/api';
  const host = window.location.hostname;
  const protocol = window.location.protocol === 'https:' ? 'https:' : 'http:';
  return `${protocol}//${host}:5000/api`;
}
export const API = resolveApiBase();

/** How long the last cold start took on this device, for the "Starting the server" countdown. */
export const LAST_COLD_START_KEY = 'ae-server-cold-start-ms';
/** Wakes the API after it has been asleep; see serverWake.ts. */
export const serverWake = createServerWake({
  healthUrl: healthUrlFor(API),
  onColdStart: took => { try { localStorage.setItem(LAST_COLD_START_KEY, String(Math.round(took))); } catch { /* storage unavailable */ } }
});
// An answer below 500 comes from the API itself, so the server is up. 5xx may come from the host's router
// while the server is still starting.
const noteAnswer = (response: Response) => { if (response.status < 500) serverWake.markAlive(); return response; };

/** An API error response. `code` and `body` carry structured details (e.g. distance from office). */
export class ApiError extends Error {
  constructor(message: string, readonly status: number, readonly code?: string, readonly body: any = {}) { super(message); this.name = 'ApiError'; }
}

/** The session is gone or rejected by the server; the user must sign in again. */
export class SessionExpiredError extends Error {
  constructor() { super('Session expired. Please sign in again.'); this.name = 'SessionExpiredError'; }
}
/** The session is still valid but could not be refreshed right now (429, 5xx, offline). */
export class SessionRefreshUnavailableError extends Error {
  constructor() { super('Could not refresh your session right now. Please check your connection and try again shortly.'); this.name = 'SessionRefreshUnavailableError'; }
}

// ---- storage -------------------------------------------------------------

let memorySession: Session | null = null; // fallback when localStorage is unavailable

export function parseSession(raw: string | null | undefined): Session | null {
  if (!raw) return null;
  try {
    const value = JSON.parse(raw);
    // Same acceptance rule as the previous readStoredSession, so existing
    // signed-in users are not logged out by this release.
    return value && typeof value === 'object' && typeof value.accessToken === 'string' && value.accessToken && ['SUPER_ADMIN', 'ADMIN', 'EMPLOYEE'].includes(value.role) ? value as Session : null;
  } catch { return null; }
}

export function getSession(): Session | null {
  try {
    const raw = localStorage.getItem(SESSION_STORAGE_KEY);
    const session = parseSession(raw);
    if (raw && !session) localStorage.removeItem(SESSION_STORAGE_KEY);
    return session;
  } catch { return memorySession; }
}

function emit(name: string, detail?: Session) {
  if (typeof window === 'undefined') return;
  window.dispatchEvent(detail ? new CustomEvent(name, { detail }) : new Event(name));
}

/** Persist a session (after sign-in or refresh) and notify the app. */
export function storeSession(session: Session) {
  memorySession = session;
  try { localStorage.setItem(SESSION_STORAGE_KEY, JSON.stringify(session)); } catch { /* memory fallback */ }
  emit(SESSION_REFRESHED_EVENT, session);
}

/** Merge a change into the *current* session (never into a possibly stale copy). */
export function updateSession(change: Partial<Omit<Session, 'role'>>) {
  const current = getSession();
  if (current) storeSession({ ...current, ...change });
}

/** Sign out: remove the session and notify the app (and, via storage, other tabs). */
export function clearSession() {
  memorySession = null;
  clearReadCache();
  try { localStorage.removeItem(SESSION_STORAGE_KEY); } catch { /* ignore */ }
  emit(SESSION_EXPIRED_EVENT);
}

/** Identity of the signed-in account, used to remount views when another tab switches user. */
export function sessionIdentity(session: Session | null) {
  if (!session) return 'signed-out';
  try {
    const payload = JSON.parse(atob(session.accessToken.split('.')[1].replace(/-/g, '+').replace(/_/g, '/')));
    if (typeof payload?.sub === 'string') return `${session.role}:${payload.sub}`;
  } catch { /* fall through */ }
  return `${session.role}:${session.employeeId ?? ''}`;
}

/**
 * Subscribe to session changes in this tab (sign-in, refresh, sign-out) and in
 * other tabs (via the `storage` event). Returns an unsubscribe function.
 */
export function subscribeToSession(listener: (session: Session | null) => void) {
  const onRefreshed = (event: Event) => listener((event as CustomEvent<Session>).detail ?? getSession());
  const onExpired = () => listener(null);
  const onStorage = (event: StorageEvent) => {
    if (event.key !== null && event.key !== SESSION_STORAGE_KEY) return;
    listener(parseSession(event.newValue));
  };
  window.addEventListener(SESSION_REFRESHED_EVENT, onRefreshed);
  window.addEventListener(SESSION_EXPIRED_EVENT, onExpired);
  window.addEventListener('storage', onStorage);
  return () => {
    window.removeEventListener(SESSION_REFRESHED_EVENT, onRefreshed);
    window.removeEventListener(SESSION_EXPIRED_EVENT, onExpired);
    window.removeEventListener('storage', onStorage);
  };
}

// ---- refresh -------------------------------------------------------------

let refreshInFlight: Promise<string> | null = null;
let refreshBlockedUntil = 0;

function retryDelayMs(response: Response | null) {
  if (!response || response.status !== 429) return NETWORK_RETRY_DELAY_MS;
  const header = response.headers.get('retry-after');
  const seconds = header ? Number(header) : NaN;
  return Number.isFinite(seconds) && seconds > 0 ? Math.min(seconds * 1000, MAX_RETRY_DELAY_MS) : RATE_LIMIT_RETRY_DELAY_MS;
}

// Serialize refreshes across tabs when the Web Locks API is available. Without
// it, each tab still refreshes at most once at a time and re-checks storage.
function withRefreshLock<T>(task: () => Promise<T>): Promise<T> {
  const locks: LockManager | undefined = typeof navigator !== 'undefined' ? navigator.locks : undefined;
  return typeof locks?.request === 'function' ? locks.request(REFRESH_LOCK, () => task()) as Promise<T> : task();
}

async function refreshUnderLock(failedToken: string): Promise<string> {
  const stored = getSession();
  if (!stored) { clearSession(); throw new SessionExpiredError(); }
  // Another request or tab already refreshed while we waited for the lock.
  if (stored.accessToken !== failedToken) return stored.accessToken;
  if (Date.now() < refreshBlockedUntil) throw new SessionRefreshUnavailableError();

  let response: Response | null = null;
  const controller = typeof AbortController !== 'undefined' ? new AbortController() : undefined;
  const timeout = controller ? setTimeout(() => controller.abort(), REFRESH_TIMEOUT_MS) : undefined;
  // Wait for a sleeping server first, so its start-up does not use up this request's time limit.
  await serverWake.ensureAwake();
  try {
    response = noteAnswer(await fetch(API + '/auth/refresh', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ refreshToken: stored.refreshToken }), signal: controller?.signal }));
  } catch {
    response = null;
  } finally {
    if (timeout) clearTimeout(timeout);
  }

  if (response?.ok) {
    const result = await response.json().catch(() => null);
    if (result && typeof result.accessToken === 'string' && typeof result.refreshToken === 'string') {
      // Re-read: never resurrect a session that was signed out meanwhile, and
      // never overwrite a newer session another tab stored meanwhile.
      const latest = getSession();
      if (!latest) throw new SessionExpiredError();
      if (latest.accessToken !== failedToken) return latest.accessToken;
      const next: Session = { ...latest, accessToken: result.accessToken, refreshToken: result.refreshToken };
      storeSession(next);
      refreshBlockedUntil = 0;
      return next.accessToken;
    }
  }
  // Only an explicit rejection of the refresh token ends the session.
  if (response && (response.status === 401 || response.status === 403)) {
    const latest = getSession();
    // Another tab signed in again while this refresh was running: keep that session.
    if (latest && latest.accessToken !== failedToken) return latest.accessToken;
    console.warn('[WEB_AUTH] refresh token rejected; signing out', { status: response.status });
    clearSession();
    throw new SessionExpiredError();
  }
  // 429, 5xx, timeouts, offline, malformed responses: keep the session.
  refreshBlockedUntil = Date.now() + retryDelayMs(response);
  console.warn('[WEB_AUTH] refresh temporarily unavailable; keeping session', { status: response?.status ?? 'network-error' });
  throw new SessionRefreshUnavailableError();
}

/** Returns a usable access token after `failedToken` got a 401. */
async function tokenAfterUnauthorized(failedToken: string): Promise<string> {
  const stored = getSession();
  if (!stored) { clearSession(); throw new SessionExpiredError(); }
  if (stored.accessToken !== failedToken) return stored.accessToken;
  if (Date.now() < refreshBlockedUntil) throw new SessionRefreshUnavailableError();
  if (!refreshInFlight) refreshInFlight = withRefreshLock(() => refreshUnderLock(failedToken)).finally(() => { refreshInFlight = null; });
  return refreshInFlight;
}

// ---- requests ------------------------------------------------------------

async function send(path: string, init: RequestInit, accessToken?: string) {
  const go = async () => noteAnswer(await fetch(API + path, { ...init, headers: { 'content-type': 'application/json', ...(accessToken ? { authorization: `Bearer ${accessToken}` } : {}), ...(init.headers || {}) } }));
  // A change (sign-in, punch, leave request, ...) is sent only once the server is awake, so it is never left
  // hanging through a cold start, and is never repeated.
  if (init.method && init.method.toUpperCase() !== 'GET') {
    await serverWake.ensureAwake();
    return go();
  }
  // Reads go straight out, so a warm server answers without an extra round trip. If one fails because the
  // server was asleep (the connection dropped while it started, or the host's router answered 502/504), wait
  // for the server to wake and ask once more: reads are safe to repeat, and an app reopened after a quiet
  // period then shows its data instead of an error.
  let first: Response | undefined;
  try {
    first = await go();
    if (first.status !== 502 && first.status !== 504) return first;
  } catch (error) {
    if (!(await serverWake.wake())) throw error;
    return go();
  }
  return (await serverWake.wake()) ? go() : first;
}

/**
 * Authenticated fetch with the latest token and a single refresh-and-retry on
 * 401. Returns the raw Response (for CSV/PDF downloads). Throws
 * SessionExpiredError when signed out and SessionRefreshUnavailableError when
 * the session could not be refreshed for a temporary reason.
 */
export async function authorizedFetch(path: string, init: RequestInit = {}): Promise<Response> {
  const session = getSession();
  if (!session) { clearSession(); throw new SessionExpiredError(); }
  let response: Response;
  try { response = await send(path, init, session.accessToken); } catch (error) { logNetworkError(path, init, error); throw backendUnavailable(); }
  if (response.status !== 401) return response;
  const token = await tokenAfterUnauthorized(session.accessToken);
  try { return await send(path, init, token); } catch (error) { logNetworkError(path, init, error); throw backendUnavailable(); }
}

const backendUnavailable = () => new Error('Cannot reach the server. Check your internet connection and try again.');
function logNetworkError(path: string, init: RequestInit, error: unknown) {
  console.error('[WEB_API_ERROR]', { url: API + path, method: init.method ?? 'GET', message: error instanceof Error ? error.message : String(error) });
}

// ---- read cache ----------------------------------------------------------
// The last answer to each GET, kept in memory for the signed-in account only, so a page opened again (or
// prefetched) can show its data at once while a fresh copy loads. Every change (any non-GET request),
// sign-out and switching account empties it. Nothing is written to disk.

const READ_CACHE_MAX_AGE_MS = 10 * 60_000;
const readCache = new Map<string, { at: number; value: any }>();
const readsInFlight = new Map<string, Promise<any>>();
let readCacheOwner = '';

export function clearReadCache() { readCache.clear(); readsInFlight.clear(); }

function ownCache() {
  const owner = sessionIdentity(getSession());
  if (owner !== readCacheOwner) { clearReadCache(); readCacheOwner = owner; }
}

/** The last answer to this GET for the signed-in account, if it is recent; for showing a page at once. */
export function readCached<T = any>(path: string, maxAgeMs = READ_CACHE_MAX_AGE_MS): T | undefined {
  ownCache();
  const entry = readCache.get(path);
  return entry && Date.now() - entry.at <= maxAgeMs ? entry.value as T : undefined;
}

/** Loads these GETs quietly in the background so the pages that use them open with their data. */
export function prefetch(paths: string[], session: Session) {
  for (const path of paths) if (readCached(path, 60_000) === undefined) void api(path, {}, session).catch(() => undefined);
}

/**
 * JSON API helper. Pass a session (any copy; only its presence matters) for
 * authenticated calls; omit it for sign-in requests.
 */
export async function api(path: string, init: RequestInit = {}, session?: Session): Promise<any> {
  const isRead = !!session && (!init.method || init.method.toUpperCase() === 'GET') && init.body === undefined;
  if (!session) return request(path, init);
  ownCache();
  if (!isRead) {
    try { return await request(path, init, session); }
    finally { clearReadCache(); } // something changed: no page may show older data than this
  }
  // The same GET already on its way (two parts of the screen asking at once): share it.
  const pending = readsInFlight.get(path);
  if (pending) return pending;
  const owner = readCacheOwner;
  const read = request(path, init, session).then(value => {
    if (readsInFlight.get(path) === read && owner === readCacheOwner) readCache.set(path, { at: Date.now(), value });
    return value;
  }).finally(() => { if (readsInFlight.get(path) === read) readsInFlight.delete(path); });
  readsInFlight.set(path, read);
  return read;
}

async function request(path: string, init: RequestInit, session?: Session): Promise<any> {
  let response: Response;
  if (session) response = await authorizedFetch(path, init);
  else {
    try { response = await send(path, init); } catch (error) { logNetworkError(path, init, error); throw backendUnavailable(); }
  }
  return readJson(path, init, response);
}

async function readJson(path: string, init: RequestInit, response: Response): Promise<any> {
  const body = await response.json().catch(() => ({}));
  if (!response.ok) {
    console.error('[WEB_API_ERROR]', { url: API + path, method: init.method ?? 'GET', status: response.status, error: body.error, requestId: body.requestId });
    if (response.status === 429) {
      const retryAfter = response.headers.get('retry-after');
      const seconds = retryAfter ? Number(retryAfter) : NaN;
      const wait = Number.isFinite(seconds) ? ` Try again in ${Math.max(1, Math.ceil(seconds / 60))} minute${Math.ceil(seconds / 60) === 1 ? '' : 's'}.` : ' Please try again later.';
      const message = body.error || 'Too many requests.';
      throw new ApiError(message.endsWith('Please try again later.') ? message : message + wait, 429, body.code, body);
    }
    throw new ApiError(body.error || `Request failed (${response.status})`, response.status, body.code, body);
  }
  return body;
}

/**
 * Upload a file as the raw request body (not JSON), with optional metadata headers (values are URI-encoded,
 * so any name survives). Returns the JSON answer; errors are reported like api().
 */
export async function uploadFile(path: string, file: Blob, contentType: string, headers: Record<string, string> = {}): Promise<any> {
  const init: RequestInit = { method: 'POST', body: file, headers: { 'content-type': contentType, ...Object.fromEntries(Object.entries(headers).map(([key, value]) => [key, encodeURIComponent(value)])) } };
  try { return await readJson(path, init, await authorizedFetch(path, init)); }
  finally { clearReadCache(); } // something changed: no page may show older data than this
}

/** Download an authenticated file (CSV export, salary slip PDF) and hand it to the user. */
export async function downloadFile(path: string, filename: string) {
  const response = await authorizedFetch(path);
  if (!response.ok) {
    const body = await response.json().catch(() => ({}));
    throw new ApiError(body.error || `Download failed (${response.status})`, response.status, body.code, body);
  }
  const { saveBlob } = await import('./download');
  await saveBlob(await response.blob(), filename);
}
