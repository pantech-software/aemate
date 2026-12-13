import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// Runs in plain Node: window, localStorage, navigator and fetch are stubbed so
// each test controls the "server" and the browser storage precisely.

type SessionModule = typeof import('./session');
type Call = { path: string; method: string; token?: string; body?: any };

// The API base depends on VITE_API_URL (a local web/.env may set it), so match
// on the path after "/api" whatever the host is. fetch is always stubbed.
const apiPath = (url: string) => { const parsed = new URL(url); return parsed.pathname.replace(/^\/api/, '') + parsed.search; };
const KEY = 'ae-session';

function memoryStorage() {
  const data = new Map<string, string>();
  return {
    getItem: (key: string) => data.has(key) ? data.get(key)! : null,
    setItem: (key: string, value: string) => { data.set(key, String(value)); },
    removeItem: (key: string) => { data.delete(key); },
    clear: () => data.clear()
  };
}

let storage: ReturnType<typeof memoryStorage>;
let win: EventTarget & { location: { hostname: string; protocol: string } };
let calls: Call[];
let handler: (call: Call) => Response | Promise<Response>;
let events: string[];

const json = (status: number, body: unknown, headers: Record<string, string> = {}) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json', ...headers } });
const session = (accessToken: string, refreshToken: string, extra: Record<string, unknown> = {}) => ({ accessToken, refreshToken, role: 'EMPLOYEE', employeeId: 'AE100', ...extra });
const stored = () => JSON.parse(storage.getItem(KEY) ?? 'null');
const refreshCalls = () => calls.filter(call => call.path === '/auth/refresh');
const deferred = <T,>() => { let resolve!: (value: T) => void; const promise = new Promise<T>(done => { resolve = done; }); return { promise, resolve }; };

// A fake API: tokens in `valid` are accepted, refresh rotates according to `rotations`.
function fakeServer(valid: Set<string>, rotations: Record<string, { accessToken: string; refreshToken: string }>) {
  return (call: Call): Response | Promise<Response> => {
    if (call.path === '/auth/refresh') {
      const next = rotations[call.body?.refreshToken];
      if (!next) return json(401, { error: 'Invalid or expired refresh token' });
      valid.add(next.accessToken);
      return json(200, { ...next, role: 'EMPLOYEE' });
    }
    if (!call.token || !valid.has(call.token)) return json(401, { error: 'Invalid or expired token' });
    if (call.path.includes('format=csv')) return new Response('date,status\n2026-11-01,PRESENT\n', { status: 200, headers: { 'content-type': 'text/csv' } });
    return json(200, { ok: true, path: call.path, token: call.token });
  };
}

async function loadModule(): Promise<SessionModule> {
  vi.resetModules();
  return import('./session');
}

beforeEach(() => {
  storage = memoryStorage();
  win = Object.assign(new EventTarget(), { location: { hostname: 'localhost', protocol: 'http:' } });
  calls = [];
  events = [];
  handler = () => json(500, { error: 'no handler' });
  vi.stubGlobal('localStorage', storage);
  vi.stubGlobal('window', win);
  vi.stubGlobal('navigator', {});
  vi.stubGlobal('fetch', vi.fn(async (url: string, init: RequestInit = {}) => {
    const headers = (init.headers ?? {}) as Record<string, string>;
    const call: Call = { path: apiPath(String(url)), method: init.method ?? 'GET', token: headers.authorization?.replace(/^Bearer /, ''), body: init.body ? JSON.parse(String(init.body)) : undefined };
    calls.push(call);
    return handler(call);
  }));
  win.addEventListener('ae-auth-expired', () => events.push('expired'));
  win.addEventListener('ae-session-refreshed', () => events.push('refreshed'));
  vi.spyOn(console, 'error').mockImplementation(() => undefined);
  vi.spyOn(console, 'warn').mockImplementation(() => undefined);
});
afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks(); });

describe('single refresh for concurrent 401s', () => {
  it('refreshes exactly once and retries every request with the new token', async () => {
    const { api } = await loadModule();
    storage.setItem(KEY, JSON.stringify(session('A1', 'R1')));
    handler = fakeServer(new Set(), { R1: { accessToken: 'A2', refreshToken: 'R2' } });
    const s = session('A1', 'R1') as any;
    const results = await Promise.all([api('/employee/me', {}, s), api('/employee/attendance/today', {}, s), api('/employee/attendance', {}, s)]);
    expect(refreshCalls()).toHaveLength(1);
    expect(results.map(result => result.token)).toEqual(['A2', 'A2', 'A2']);
    expect(stored()).toMatchObject({ accessToken: 'A2', refreshToken: 'R2', role: 'EMPLOYEE', employeeId: 'AE100' });
    expect(events).toContain('refreshed');
    expect(events).not.toContain('expired');
  });

  it('does not refresh again for a 401 that arrives after the token was already rotated', async () => {
    const { api } = await loadModule();
    storage.setItem(KEY, JSON.stringify(session('A1', 'R1')));
    const server = fakeServer(new Set(), { R1: { accessToken: 'A2', refreshToken: 'R2' } });
    const slow = deferred<void>();
    handler = async call => { if (call.path === '/slow' && call.token === 'A1') { await slow.promise; } return server(call); };
    const s = session('A1', 'R1') as any;
    const slowRequest = api('/slow', {}, s);
    await api('/fast', {}, s); // triggers the one refresh
    slow.resolve(); // the slow request now gets its (late) 401 for A1
    expect((await slowRequest).token).toBe('A2');
    expect(refreshCalls()).toHaveLength(1);
  });
});

describe('latest token is always used', () => {
  it('ignores the token inside a stale session object passed by a component', async () => {
    const { api } = await loadModule();
    storage.setItem(KEY, JSON.stringify(session('A2', 'R2')));
    handler = fakeServer(new Set(['A2']), {});
    const result = await api('/employee/me', {}, session('A1-stale', 'R1-stale') as any);
    expect(result.token).toBe('A2');
    expect(calls).toHaveLength(1);
    expect(refreshCalls()).toHaveLength(0);
  });

  it('makes no request at all after sign-out, even with a stale session object', async () => {
    const { api, clearSession, SessionExpiredError } = await loadModule();
    storage.setItem(KEY, JSON.stringify(session('A1', 'R1')));
    clearSession();
    await expect(api('/employee/me', {}, session('A1', 'R1') as any)).rejects.toBeInstanceOf(SessionExpiredError);
    expect(calls).toHaveLength(0);
  });
});

describe('only an explicit refresh rejection signs the user out', () => {
  it.each([401, 403])('signs out when /auth/refresh returns %i', async status => {
    const { api } = await loadModule();
    storage.setItem(KEY, JSON.stringify(session('A1', 'R1')));
    handler = call => call.path === '/auth/refresh' ? json(status, { error: 'Invalid or expired refresh token' }) : json(401, { error: 'Invalid or expired token' });
    await expect(api('/employee/me', {}, session('A1', 'R1') as any)).rejects.toThrow('Session expired. Please sign in again.');
    expect(storage.getItem(KEY)).toBeNull();
    expect(events).toContain('expired');
  });

  it.each([
    ['429 rate limit', () => json(429, { error: 'Too many session refresh requests. Please try again later.' }, { 'retry-after': '60' })],
    ['500 server error', () => json(500, { error: 'Internal server error' })],
    ['502 bad gateway (cold start)', () => new Response('<html>Bad gateway</html>', { status: 502 })],
    ['503 unavailable', () => json(503, {})],
    ['network failure', () => { throw new TypeError('Failed to fetch'); }],
    ['malformed 200 body', () => new Response('not json', { status: 200 })]
  ])('keeps the session on %s', async (_label, refreshResponse) => {
    const { api, SessionRefreshUnavailableError } = await loadModule();
    storage.setItem(KEY, JSON.stringify(session('A1', 'R1')));
    handler = call => call.path === '/auth/refresh' ? refreshResponse() : json(401, { error: 'Invalid or expired token' });
    const error = await api('/employee/me', {}, session('A1', 'R1') as any).catch(cause => cause);
    expect(error).toBeInstanceOf(SessionRefreshUnavailableError);
    expect(stored()).toMatchObject({ accessToken: 'A1', refreshToken: 'R1' });
    expect(events).not.toContain('expired');
  });

  it('backs off after a temporary failure (honouring Retry-After) and then recovers', async () => {
    let now = 1_000_000;
    vi.spyOn(Date, 'now').mockImplementation(() => now);
    const { api } = await loadModule();
    storage.setItem(KEY, JSON.stringify(session('A1', 'R1')));
    let refreshAvailable = false;
    const server = fakeServer(new Set(), { R1: { accessToken: 'A2', refreshToken: 'R2' } });
    handler = call => call.path === '/auth/refresh' && !refreshAvailable ? json(429, { error: 'Too many session refresh requests. Please try again later.' }, { 'retry-after': '60' }) : server(call);
    const s = session('A1', 'R1') as any;
    await expect(api('/a', {}, s)).rejects.toThrow(/refresh your session/);
    await expect(api('/b', {}, s)).rejects.toThrow(/refresh your session/);
    now += 30_000;
    await expect(api('/c', {}, s)).rejects.toThrow(/refresh your session/);
    expect(refreshCalls()).toHaveLength(1); // no hammering during the back-off
    now += 31_000;
    refreshAvailable = true;
    expect((await api('/d', {}, s)).token).toBe('A2');
    expect(refreshCalls()).toHaveLength(2);
    expect(events).not.toContain('expired');
  });

  it('does not sign out when the retried request still returns 401', async () => {
    const { api } = await loadModule();
    storage.setItem(KEY, JSON.stringify(session('A1', 'R1')));
    handler = call => call.path === '/auth/refresh' ? json(200, { accessToken: 'A2', refreshToken: 'R2' }) : json(401, { error: 'Invalid or expired token' });
    await expect(api('/employee/me', {}, session('A1', 'R1') as any)).rejects.toThrow('Invalid or expired token');
    expect(stored().accessToken).toBe('A2');
    expect(events).not.toContain('expired');
  });
});

describe('multiple tabs', () => {
  function sharedLock() {
    let chain: Promise<unknown> = Promise.resolve();
    return { request: vi.fn((_name: string, callback: () => Promise<unknown>) => { const run = chain.then(() => callback()); chain = run.catch(() => undefined); return run; }) };
  }

  it('lets only one tab call /auth/refresh; the other tab reuses its result', async () => {
    const locks = sharedLock();
    vi.stubGlobal('navigator', { locks });
    const tabA = await loadModule();
    const tabB = await loadModule();
    expect(tabA).not.toBe(tabB);
    storage.setItem(KEY, JSON.stringify(session('A1', 'R1')));
    handler = fakeServer(new Set(), { R1: { accessToken: 'A2', refreshToken: 'R2' } });
    const s = session('A1', 'R1') as any;
    const [a, b] = await Promise.all([tabA.api('/employee/me', {}, s), tabB.api('/employee/me', {}, s)]);
    expect([a.token, b.token]).toEqual(['A2', 'A2']);
    expect(refreshCalls()).toHaveLength(1);
    expect(locks.request).toHaveBeenCalledWith('ae-session-refresh', expect.any(Function));
  });

  it('never overwrites a session another tab stored while a refresh was running', async () => {
    const { api } = await loadModule();
    storage.setItem(KEY, JSON.stringify(session('A1', 'R1')));
    handler = call => {
      if (call.path === '/auth/refresh') {
        storage.setItem(KEY, JSON.stringify(session('B1', 'RB1', { employeeId: 'AE200' }))); // other tab signs in as someone else
        return json(200, { accessToken: 'A2', refreshToken: 'R2' });
      }
      return call.token === 'B1' ? json(200, { token: call.token }) : json(401, {});
    };
    expect((await api('/employee/me', {}, session('A1', 'R1') as any)).token).toBe('B1');
    expect(stored()).toMatchObject({ accessToken: 'B1', employeeId: 'AE200' });
  });

  it('does not sign out a session another tab stored while a rejected refresh was running', async () => {
    const { api } = await loadModule();
    storage.setItem(KEY, JSON.stringify(session('A1', 'R1')));
    handler = call => {
      if (call.path === '/auth/refresh') { storage.setItem(KEY, JSON.stringify(session('B1', 'RB1'))); return json(401, {}); }
      return call.token === 'B1' ? json(200, { token: call.token }) : json(401, {});
    };
    expect((await api('/employee/me', {}, session('A1', 'R1') as any)).token).toBe('B1');
    expect(events).not.toContain('expired');
  });

  it('follows sign-in, refresh and sign-out from other tabs via storage events', async () => {
    const { subscribeToSession } = await loadModule();
    const seen: Array<string | null> = [];
    const unsubscribe = subscribeToSession(value => seen.push(value?.accessToken ?? null));
    const storageEvent = (key: string | null, newValue: string | null) => win.dispatchEvent(Object.assign(new Event('storage'), { key, newValue }));
    storageEvent(KEY, JSON.stringify(session('A9', 'R9')));
    storageEvent('unrelated-key', 'x');
    storageEvent(KEY, null);
    storageEvent(null, null); // localStorage.clear() in another tab
    unsubscribe();
    storageEvent(KEY, JSON.stringify(session('A10', 'R10')));
    expect(seen).toEqual(['A9', null, null]);
  });

  it('notifies subscribers in this tab on refresh and sign-out', async () => {
    const { subscribeToSession, storeSession, clearSession } = await loadModule();
    const seen: Array<string | null> = [];
    subscribeToSession(value => seen.push(value?.accessToken ?? null));
    storeSession(session('A1', 'R1') as any);
    clearSession();
    expect(seen).toEqual(['A1', null]);
  });
});

describe('sign-in and other responses', () => {
  it('does not attempt a refresh for a failed sign-in', async () => {
    const { api } = await loadModule();
    handler = () => json(401, { error: 'Invalid employee ID or password' });
    await expect(api('/auth/employee/login', { method: 'POST', body: JSON.stringify({ loginId: 'AE100', password: 'x' }) })).rejects.toThrow('Invalid employee ID or password');
    expect(refreshCalls()).toHaveLength(0);
    expect(calls[0].token).toBeUndefined();
  });

  it('shows the Retry-After wait for a 429 and keeps the session', async () => {
    const { api } = await loadModule();
    storage.setItem(KEY, JSON.stringify(session('A1', 'R1')));
    handler = () => json(429, { error: 'Too many requests' }, { 'retry-after': '120' });
    await expect(api('/employee/me', {}, session('A1', 'R1') as any)).rejects.toThrow('Too many requests Try again in 2 minutes.');
    expect(stored().accessToken).toBe('A1');
    expect(refreshCalls()).toHaveLength(0);
    expect(events).not.toContain('expired');
  });

  it('keeps the original 429 message when it already says to try later', async () => {
    const { api } = await loadModule();
    handler = () => json(429, { error: 'Too many failed sign-in attempts. Please try again later.' }, { 'retry-after': '900' });
    await expect(api('/auth/admin/login', { method: 'POST', body: '{}' })).rejects.toThrow('Too many failed sign-in attempts. Please try again later.');
  });
});

describe('downloads (CSV export, salary slip) use the same mechanism', () => {
  it('authorizedFetch refreshes on 401 and returns the raw response', async () => {
    const { authorizedFetch } = await loadModule();
    storage.setItem(KEY, JSON.stringify(session('A1', 'R1', { role: 'ADMIN', employeeId: undefined })));
    handler = fakeServer(new Set(), { R1: { accessToken: 'A2', refreshToken: 'R2' } });
    const response = await authorizedFetch('/admin/reports/monthly?employeeId=AE100&month=2026-11&format=csv');
    expect(response.status).toBe(200);
    expect(await response.text()).toContain('2026-11-01,PRESENT');
    expect(calls.map(call => [call.path.split('?')[0], call.token])).toEqual([['/admin/reports/monthly', 'A1'], ['/auth/refresh', undefined], ['/admin/reports/monthly', 'A2']]);
  });
});

describe('session storage helpers', () => {
  it('updateSession merges into the current stored session, not a stale copy', async () => {
    const { updateSession } = await loadModule();
    storage.setItem(KEY, JSON.stringify(session('A5', 'R5', { mustChangePassword: true })));
    updateSession({ mustChangePassword: false });
    expect(stored()).toMatchObject({ accessToken: 'A5', refreshToken: 'R5', mustChangePassword: false });
  });

  it('accepts sessions stored by the previous release and rejects invalid ones', async () => {
    const { parseSession, getSession } = await loadModule();
    expect(parseSession(JSON.stringify({ accessToken: 'A', role: 'ADMIN' }))).toMatchObject({ accessToken: 'A' });
    expect(parseSession(JSON.stringify({ accessToken: 'A', refreshToken: 'R', role: 'HACKER' }))).toBeNull();
    expect(parseSession('{not json')).toBeNull();
    storage.setItem(KEY, '{broken');
    expect(getSession()).toBeNull();
    expect(storage.getItem(KEY)).toBeNull();
  });

  it('derives a stable identity from the token subject, unchanged by refresh', async () => {
    const { sessionIdentity } = await loadModule();
    const jwtWithSub = (sub: string, nonce: string) => `h.${btoa(JSON.stringify({ sub, nonce })).replace(/=+$/, '')}.s`;
    const before = sessionIdentity(session(jwtWithSub('u1', 'a'), 'R1') as any);
    expect(sessionIdentity(session(jwtWithSub('u1', 'b'), 'R2') as any)).toBe(before);
    expect(sessionIdentity(session(jwtWithSub('u2', 'a'), 'R1') as any)).not.toBe(before);
    expect(sessionIdentity(null)).toBe('signed-out');
  });
});

describe('read cache (pages open with their last data)', () => {
  const jwt = (sub: string) => `h.${btoa(JSON.stringify({ sub })).replace(/=+$/, '')}.s`;
  const signIn = (sub = 'u1') => { const s = session(jwt(sub), 'R1') as any; storage.setItem(KEY, JSON.stringify(s)); return s; };
  let version: number;
  beforeEach(() => { version = 1; handler = call => json(200, { path: call.path, version: call.method === 'GET' ? version : 'write' }); });

  it('keeps the last answer to each GET and still asks the server every time', async () => {
    const { api, readCached } = await loadModule();
    const s = signIn();
    expect(readCached('/employee/leaves')).toBeUndefined();
    await api('/employee/leaves', {}, s);
    expect(readCached('/employee/leaves')).toMatchObject({ version: 1 });
    version = 2;
    expect(await api('/employee/leaves', {}, s)).toMatchObject({ version: 2 });
    expect(calls.filter(call => call.path === '/employee/leaves')).toHaveLength(2);
    expect(readCached('/employee/leaves')).toMatchObject({ version: 2 });
  });

  it('shares one request when the same GET is asked for twice at once', async () => {
    const { api } = await loadModule();
    const s = signIn();
    const [a, b] = await Promise.all([api('/employee/announcements', {}, s), api('/employee/announcements', {}, s)]);
    expect(a).toBe(b);
    expect(calls.filter(call => call.path === '/employee/announcements')).toHaveLength(1);
  });

  it('forgets everything after any change, including a read that was running during it', async () => {
    const { api, readCached } = await loadModule();
    const s = signIn();
    await api('/employee/attendance/today', {}, s);
    const slow = deferred<void>();
    handler = async call => { if (call.path === '/employee/leaves') await slow.promise; return json(200, { path: call.path }); };
    const running = api('/employee/leaves', {}, s);
    await api('/employee/attendance/punch-in', { method: 'POST', body: '{}' }, s);
    expect(readCached('/employee/attendance/today')).toBeUndefined();
    slow.resolve(); await running;
    expect(readCached('/employee/leaves')).toBeUndefined();
  });

  it('forgets everything after a failed change too', async () => {
    const { api, readCached } = await loadModule();
    const s = signIn();
    await api('/employee/leaves', {}, s);
    handler = () => json(409, { error: 'conflict' });
    await expect(api('/employee/leaves', { method: 'POST', body: '{}' }, s)).rejects.toThrow('conflict');
    expect(readCached('/employee/leaves')).toBeUndefined();
  });

  it('never shows one account the data of another, and empties on sign-out', async () => {
    const { api, readCached, clearSession } = await loadModule();
    await api('/employee/me', {}, signIn('u1'));
    expect(readCached('/employee/me')).toBeDefined();
    signIn('u2'); // another account signed in (e.g. in another tab)
    expect(readCached('/employee/me')).toBeUndefined();
    await api('/employee/me', {}, signIn('u2'));
    clearSession();
    signIn('u2');
    expect(readCached('/employee/me')).toBeUndefined();
  });

  it('does not keep failed reads, and old answers expire', async () => {
    const { api, readCached } = await loadModule();
    const s = signIn();
    handler = () => json(500, { error: 'down' });
    await expect(api('/employee/leaves', {}, s)).rejects.toThrow();
    expect(readCached('/employee/leaves')).toBeUndefined();
    handler = call => json(200, { path: call.path });
    await api('/employee/leaves', {}, s);
    const now = Date.now();
    vi.spyOn(Date, 'now').mockReturnValue(now + 11 * 60_000);
    expect(readCached('/employee/leaves')).toBeUndefined();
  });
});

describe('reads after the server was asleep', () => {
  const signedIn = () => { storage.setItem(KEY, JSON.stringify(session('A1', 'R1'))); return session('A1', 'R1') as any; };

  it('asks /health only when a read fails, then repeats the read once the server is awake', async () => {
    const { api } = await loadModule();
    let dropped = false;
    handler = call => {
      if (call.path === '/health') return json(200, { status: 'ok' });
      if (!dropped) { dropped = true; throw new TypeError('Failed to fetch'); }
      return json(200, { ok: true });
    };
    await expect(api('/employee/me', {}, signedIn())).resolves.toEqual({ ok: true });
    expect(calls.map(call => call.path)).toEqual(['/employee/me', '/health', '/employee/me']);
  });

  it('repeats a read the host router answered with 502 while the server started', async () => {
    const { api } = await loadModule();
    let first = true;
    handler = call => call.path === '/health' ? json(200, {}) : first ? (first = false, json(502, {})) : json(200, { ok: true });
    await expect(api('/employee/me', {}, signedIn())).resolves.toEqual({ ok: true });
    expect(calls.map(call => call.path)).toEqual(['/employee/me', '/health', '/employee/me']);
  });

  it('a warm server answers reads with no extra request', async () => {
    const { api } = await loadModule();
    handler = () => json(200, { ok: true });
    await api('/employee/me', {}, signedIn());
    expect(calls.map(call => call.path)).toEqual(['/employee/me']);
  });

  it('never repeats a change: a dropped punch is reported, not sent twice', async () => {
    const { api } = await loadModule();
    handler = call => { if (call.path === '/health') return json(200, {}); throw new TypeError('Failed to fetch'); };
    await expect(api('/attendance/punch-in', { method: 'POST', body: '{}' }, signedIn())).rejects.toThrow('Cannot reach the server');
    expect(calls.filter(call => call.path === '/attendance/punch-in')).toHaveLength(1);
  });
});
