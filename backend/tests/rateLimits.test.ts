import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

vi.hoisted(async () => { const { setAuthTestEnv } = await import('./helpers/authTestEnv'); setAuthTestEnv(); });

import express from 'express';
import jwt from 'jsonwebtoken';
import mongoose from 'mongoose';
import routes from '../src/routes.js';
import { hashPassword, signAccessToken, signRefreshToken } from '../src/security.js';
import { RATE_LIMITS, createRateLimiters, mountRateLimiters, type RateLimitValues } from '../src/rateLimits.js';
import { call, startServer, type TestServer } from './helpers/http.js';
import { query } from './helpers/query.js';

// Models are taken from Mongoose's registry (populated by routes.ts) rather than
// importing src/models.ts again: on Windows, `npm test` can resolve the same
// file under two drive-letter casings, which would compile each model twice.
const User = mongoose.model('User');
const Employee = mongoose.model('Employee');
const AuditLog = mongoose.model('AuditLog');

const PASSWORD = 'Correct-Horse-1';
let passwordHash = '';
const OFFICE_IP = '203.0.113.10';

type FakeUser = { id: string; loginId: string; role: string; status: string; passwordHash: string; employeeId?: string; mustChangePassword?: boolean };
let users: FakeUser[] = [];

function employeeUser(n: number): FakeUser {
  const employeeId = `AE${1000 + n}`;
  return { id: `65a0000000000000000${String(n).padStart(5, '0')}`.slice(-24), loginId: employeeId, employeeId, role: 'EMPLOYEE', status: 'ACTIVE', passwordHash, mustChangePassword: false };
}

function stubDirectory() {
  vi.spyOn(User, 'findOne').mockImplementation(((filter: any) => {
    const roles: string[] = filter.role?.$in ?? [filter.role];
    return query(users.find(user => user.loginId.toLowerCase() === String(filter.loginId).toLowerCase() && roles.includes(user.role) && user.status === filter.status) ?? null);
  }) as any);
  vi.spyOn(User, 'findById').mockImplementation(((id: string) => query(users.find(user => user.id === id) ?? null)) as any);
  vi.spyOn(User, 'updateOne').mockResolvedValue({} as any);
  vi.spyOn(Employee, 'findOne').mockImplementation(((filter: any) => {
    const user = users.find(item => item.employeeId === filter.employeeId);
    return query(user ? { employeeId: user.employeeId, status: 'ACTIVE', faceVerificationStatus: 'NOT_ENROLLED' } : null);
  }) as any);
}

async function startApp(limits: RateLimitValues = RATE_LIMITS) {
  const app = express();
  app.set('trust proxy', 1);
  app.use(express.json());
  mountRateLimiters(app, createRateLimiters(limits));
  app.get('/api/ping', (_req, res) => res.json({ ok: true }));
  app.use('/api', routes);
  app.use((error: any, _req: express.Request, res: express.Response, _next: express.NextFunction) => res.status(Number(error?.status) || 500).json({ error: error?.message }));
  return startServer(app);
}

const employeeLogin = (server: TestServer, loginId: string, password: string, ip = OFFICE_IP) =>
  call(server.url, '/api/auth/employee/login', { body: { loginId, password }, ip });
const adminLogin = (server: TestServer, loginId: string, password: string, ip = OFFICE_IP) =>
  call(server.url, '/api/auth/admin/login', { body: { loginId, password }, ip });
const refresh = (server: TestServer, refreshToken: string, ip = OFFICE_IP) =>
  call(server.url, '/api/auth/refresh', { body: { refreshToken }, ip });
const claimsFor = (user: FakeUser) => ({ sub: user.id, loginId: user.loginId, role: user.role as any, ...(user.employeeId ? { employeeId: user.employeeId } : {}) });

let server: TestServer;
beforeAll(async () => { passwordHash = await hashPassword(PASSWORD); });
beforeEach(() => { users = Array.from({ length: 60 }, (_, n) => employeeUser(n)); stubDirectory(); });
afterEach(async () => { await server?.close(); vi.restoreAllMocks(); });

describe('configured limits', () => {
  it('matches the approved values', () => {
    expect(RATE_LIMITS).toEqual({ loginAccountFailures: 10, loginIpFailures: 50, refreshPerUser: 30, passwordChangePerUser: 10, apiPerClient: 2000 });
  });
});

describe('sign-in rate limiting', () => {
  it('lets 55 employees behind one office IP sign in successfully, twice each', async () => {
    server = await startApp();
    for (let round = 0; round < 2; round++) {
      for (const user of users.slice(0, 55)) {
        const result = await employeeLogin(server, user.loginId, PASSWORD);
        expect(result.status, `${user.loginId} round ${round}`).toBe(200);
      }
    }
  }, 60_000);

  it('blocks an account after 10 failed attempts from one IP without affecting other accounts on that IP', async () => {
    server = await startApp();
    for (let attempt = 0; attempt < 10; attempt++) expect((await employeeLogin(server, 'AE1000', 'wrong')).status).toBe(401);
    const blocked = await employeeLogin(server, 'AE1000', PASSWORD);
    expect(blocked.status).toBe(429);
    expect(blocked.body.error).toMatch(/failed sign-in attempts/i);
    expect((await employeeLogin(server, 'AE1001', PASSWORD)).status).toBe(200);
    // The same account from a different network is a different bucket.
    expect((await employeeLogin(server, 'AE1000', PASSWORD, '198.51.100.7')).status).toBe(200);
  }, 30_000);

  it('treats case and whitespace variants of a login ID as the same account', async () => {
    server = await startApp();
    const variants = ['AE1000', 'ae1000', ' AE1000 ', 'Ae1000'];
    for (let attempt = 0; attempt < 10; attempt++) await employeeLogin(server, variants[attempt % variants.length], 'wrong');
    expect((await employeeLogin(server, 'ae1000', 'wrong')).status).toBe(429);
  });

  it('caps failed attempts per IP at 50 across accounts and across admin/employee routes', async () => {
    server = await startApp();
    for (let n = 0; n < 25; n++) expect((await employeeLogin(server, `NOPE${n}`, 'wrong')).status).toBe(401);
    for (let n = 0; n < 25; n++) expect((await adminLogin(server, `nobody${n}`, 'wrong')).status).toBe(401);
    expect((await employeeLogin(server, 'NOPE999', 'wrong')).status).toBe(429);
    // Another network is unaffected.
    expect((await employeeLogin(server, 'AE1002', PASSWORD, '198.51.100.8')).status).toBe(200);
  });

  it('does not count successful sign-ins towards the IP failure cap', async () => {
    server = await startApp();
    for (let n = 0; n < 49; n++) await employeeLogin(server, `NOPE${n}`, 'wrong');
    for (const user of users.slice(0, 10)) expect((await employeeLogin(server, user.loginId, PASSWORD)).status).toBe(200);
    expect((await employeeLogin(server, 'NOPE900', 'wrong')).status).toBe(401);
    expect((await employeeLogin(server, 'NOPE901', 'wrong')).status).toBe(429);
  }, 30_000);
});

describe('refresh is isolated from sign-in', () => {
  it('still refreshes after the sign-in limit for the account and IP is exhausted', async () => {
    server = await startApp();
    for (let n = 0; n < 50; n++) await employeeLogin(server, `NOPE${n}`, 'wrong');
    expect((await employeeLogin(server, 'AE1000', PASSWORD)).status).toBe(429);
    const result = await refresh(server, signRefreshToken(claimsFor(users[0])));
    expect(result.status).toBe(200);
    expect(result.body.accessToken).toBeTruthy();
  });

  it('still signs in after the refresh limit is exhausted', async () => {
    server = await startApp();
    const token = signRefreshToken(claimsFor(users[0]));
    for (let n = 0; n < 30; n++) expect((await refresh(server, token)).status).toBe(200);
    expect((await refresh(server, token)).status).toBe(429);
    expect((await employeeLogin(server, 'AE1000', PASSWORD)).status).toBe(200);
  });

  it('keys refresh by verified user, so one user cannot exhaust another user on the same IP', async () => {
    server = await startApp();
    const tokenA = signRefreshToken(claimsFor(users[0]));
    for (let n = 0; n < 30; n++) await refresh(server, tokenA);
    const limited = await refresh(server, tokenA);
    expect(limited.status).toBe(429);
    expect(limited.body.error).toMatch(/refresh/i);
    expect((await refresh(server, signRefreshToken(claimsFor(users[1])))).status).toBe(200);
  });

  it('keys invalid refresh tokens by IP and ignores forged subjects', async () => {
    server = await startApp();
    const victim = users[2];
    const forged = jwt.sign({ ...claimsFor(victim), tokenType: 'refresh' }, 'attacker-secret-that-is-not-the-real-one-000');
    for (let n = 0; n < 30; n++) expect((await refresh(server, forged, '192.0.2.66')).status).toBe(401);
    expect((await refresh(server, forged, '192.0.2.66')).status).toBe(429);
    // The victim (same subject, different IP) is unaffected by the forged tokens.
    expect((await refresh(server, signRefreshToken(claimsFor(victim)))).status).toBe(200);
  });
});

describe('general API limiter', () => {
  const small = { ...RATE_LIMITS, apiPerClient: 5 };

  it('gives each signed-in user their own bucket on a shared IP and returns a JSON 429', async () => {
    server = await startApp(small);
    const tokenA = signAccessToken(claimsFor(users[0]));
    const tokenB = signAccessToken(claimsFor(users[1]));
    for (let n = 0; n < 5; n++) expect((await call(server.url, '/api/ping', { token: tokenA, ip: OFFICE_IP })).status).toBe(200);
    const limited = await call(server.url, '/api/ping', { token: tokenA, ip: OFFICE_IP });
    expect(limited.status).toBe(429);
    expect(limited.body).toEqual({ error: 'Too many requests. Please try again later.' });
    expect((await call(server.url, '/api/ping', { token: tokenB, ip: OFFICE_IP })).status).toBe(200);
  });

  it('keys anonymous and invalid-token requests by IP', async () => {
    server = await startApp(small);
    for (let n = 0; n < 3; n++) await call(server.url, '/api/ping', { ip: '192.0.2.1' });
    for (let n = 0; n < 2; n++) await call(server.url, '/api/ping', { ip: '192.0.2.1', token: 'not-a-jwt' });
    expect((await call(server.url, '/api/ping', { ip: '192.0.2.1' })).status).toBe(429);
    expect((await call(server.url, '/api/ping', { ip: '192.0.2.2' })).status).toBe(200);
  });

  it('does not let a refresh token select a per-user API bucket', async () => {
    server = await startApp(small);
    const refreshToken = signRefreshToken(claimsFor(users[0]));
    for (let n = 0; n < 5; n++) await call(server.url, '/api/ping', { ip: '192.0.2.3', token: refreshToken });
    expect((await call(server.url, '/api/ping', { ip: '192.0.2.3' })).status).toBe(429);
  });
});

describe('password change limiter', () => {
  it('limits password-change attempts per user', async () => {
    server = await startApp();
    vi.spyOn(AuditLog, 'create').mockResolvedValue({} as any);
    const token = signAccessToken(claimsFor(users[0]));
    for (let n = 0; n < 10; n++) {
      const result = await call(server.url, '/api/auth/change-password', { token, body: { currentPassword: 'wrong-password', newPassword: 'New-Password-123', confirmPassword: 'New-Password-123' } });
      expect(result.status).not.toBe(429);
    }
    expect((await call(server.url, '/api/auth/change-password', { token, body: { currentPassword: 'wrong-password', newPassword: 'New-Password-123', confirmPassword: 'New-Password-123' } })).status).toBe(429);
    // A different user is unaffected.
    const other = await call(server.url, '/api/auth/change-password', { token: signAccessToken(claimsFor(users[1])), body: { currentPassword: 'wrong-password', newPassword: 'New-Password-123', confirmPassword: 'New-Password-123' } });
    expect(other.status).not.toBe(429);
  });
});
