import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

vi.hoisted(async () => { const { setAuthTestEnv } = await import('./helpers/authTestEnv'); setAuthTestEnv(); });

import jwt from 'jsonwebtoken';
import mongoose from 'mongoose';
import app from '../src/server.js';
import { hashPassword, signAccessToken, signRefreshToken, verifyAccessToken, verifyRefreshToken } from '../src/security.js';
import { call, startServer, type TestServer } from './helpers/http.js';
import { query } from './helpers/query.js';

// Exercises the real application (server.ts: middleware order, limiters,
// routes, error handler) with the Mongo models stubbed out.

// Models come from Mongoose's registry (populated via server.ts) instead of a
// second import of src/models.ts; see the note in rateLimits.test.ts.
const User = mongoose.model('User');
const Employee = mongoose.model('Employee');
const AuditLog = mongoose.model('AuditLog');

const PASSWORD = 'Correct-Horse-1';
let passwordHash = '';
type FakeUser = { id: string; loginId: string; role: string; status: string; passwordHash: string; employeeId?: string; mustChangePassword?: boolean; tokenVersion?: number };
let users: FakeUser[];
let employees: Array<{ employeeId: string; status: string; faceVerificationStatus: string }>;

const ADMIN_ID = '65a000000000000000000001';
const SUPER_ID = '65a000000000000000000002';
const EMP_ID = '65a000000000000000000003';
const claimsFor = (user: FakeUser) => ({ sub: user.id, loginId: user.loginId, role: user.role as any, ...(user.employeeId ? { employeeId: user.employeeId } : {}), tv: user.tokenVersion ?? 0 });
const byId = (id: string) => users.find(user => user.id === id)!;

let server: TestServer;
let nextIp = 1;
// A fresh client IP per test keeps the app's module-level limiter state from
// leaking between tests.
let ip = '';

beforeAll(async () => { passwordHash = await hashPassword(PASSWORD); server = await startServer(app); });
afterAll(async () => { await server.close(); });
beforeEach(() => {
  ip = `198.18.0.${nextIp++}`;
  users = [
    { id: ADMIN_ID, loginId: 'admin1', role: 'ADMIN', status: 'ACTIVE', passwordHash },
    { id: SUPER_ID, loginId: 'super1', role: 'SUPER_ADMIN', status: 'ACTIVE', passwordHash },
    { id: EMP_ID, loginId: 'AE100', employeeId: 'AE100', role: 'EMPLOYEE', status: 'ACTIVE', passwordHash, mustChangePassword: true }
  ];
  employees = [{ employeeId: 'AE100', status: 'ACTIVE', faceVerificationStatus: 'NOT_ENROLLED' }];
  vi.spyOn(User, 'findOne').mockImplementation(((filter: any) => {
    const roles: string[] = filter.role?.$in ?? [filter.role];
    // Admin login matches the ID case-insensitively (collation strength 2).
    return query(users.find(user => user.loginId.toLowerCase() === String(filter.loginId).toLowerCase() && roles.includes(user.role) && user.status === filter.status) ?? null);
  }) as any);
  vi.spyOn(User, 'findById').mockImplementation(((id: string) => query(users.find(user => user.id === id) ?? null)) as any);
  vi.spyOn(User, 'updateOne').mockResolvedValue({} as any);
  vi.spyOn(Employee, 'findOne').mockImplementation(((filter: any) => query(employees.find(employee => employee.employeeId === filter.employeeId) ?? null)) as any);
  vi.spyOn(Employee, 'find').mockReturnValue({ sort: () => ({ lean: () => Promise.resolve([]) }) } as any);
  vi.spyOn(AuditLog, 'create').mockResolvedValue({} as any);
});
afterEach(() => { vi.restoreAllMocks(); });

const post = (path: string, body: unknown, token?: string) => call(server.url, path, { body, token, ip });
const get = (path: string, token?: string) => call(server.url, path, { token, ip });

describe('admin and super-admin sign-in', () => {
  it('signs in an admin and returns access and refresh tokens with the role', async () => {
    const result = await post('/api/auth/admin/login', { loginId: 'admin1', password: PASSWORD });
    expect(result.status).toBe(200);
    expect(result.body).toMatchObject({ role: 'ADMIN', mustChangePassword: false });
    expect(verifyAccessToken(result.body.accessToken)).toMatchObject({ sub: ADMIN_ID, role: 'ADMIN', tokenType: 'access' });
    expect(verifyRefreshToken(result.body.refreshToken)).toMatchObject({ sub: ADMIN_ID, role: 'ADMIN', tokenType: 'refresh' });
  });

  it('signs in a super admin with the SUPER_ADMIN role', async () => {
    const result = await post('/api/auth/admin/login', { loginId: 'super1', password: PASSWORD });
    expect(result.status).toBe(200);
    expect(result.body.role).toBe('SUPER_ADMIN');
  });

  it('rejects a wrong admin password or unknown admin with 401', async () => {
    expect((await post('/api/auth/admin/login', { loginId: 'admin1', password: 'wrong' })).status).toBe(401);
    expect((await post('/api/auth/admin/login', { loginId: 'nobody', password: PASSWORD })).status).toBe(401);
  });

  it('does not let an employee account sign in through the admin route', async () => {
    expect((await post('/api/auth/admin/login', { loginId: 'AE100', password: PASSWORD })).status).toBe(401);
  });
});

describe('employee sign-in', () => {
  it('signs in an employee without forcing a password change and reports face status', async () => {
    const result = await post('/api/auth/employee/login', { loginId: 'ae100', password: PASSWORD });
    expect(result.status).toBe(200);
    // Users keep their password; sign-in never forces a change.
    expect(result.body).toMatchObject({ mustChangePassword: false, faceVerificationStatus: 'NOT_ENROLLED' });
    expect(verifyAccessToken(result.body.accessToken)).toMatchObject({ sub: EMP_ID, role: 'EMPLOYEE', employeeId: 'AE100' });
  });

  it('rejects a wrong password, an inactive employee, or a disabled login with 401', async () => {
    expect((await post('/api/auth/employee/login', { loginId: 'AE100', password: 'wrong' })).status).toBe(401);
    employees[0].status = 'INACTIVE';
    expect((await post('/api/auth/employee/login', { loginId: 'AE100', password: PASSWORD })).status).toBe(401);
    employees[0].status = 'ACTIVE';
    byId(EMP_ID).status = 'DISABLED';
    expect((await post('/api/auth/employee/login', { loginId: 'AE100', password: PASSWORD })).status).toBe(401);
  });
});

describe('token refresh', () => {
  it('issues new tokens that preserve role and employee ID', async () => {
    const result = await post('/api/auth/refresh', { refreshToken: signRefreshToken(claimsFor(byId(EMP_ID))) });
    expect(result.status).toBe(200);
    expect(result.body.role).toBe('EMPLOYEE');
    expect(verifyAccessToken(result.body.accessToken)).toMatchObject({ sub: EMP_ID, role: 'EMPLOYEE', employeeId: 'AE100', tokenType: 'access' });
    expect(verifyRefreshToken(result.body.refreshToken)).toMatchObject({ sub: EMP_ID, tokenType: 'refresh' });
  });

  it('refreshes admin and super-admin sessions with their current role', async () => {
    expect((await post('/api/auth/refresh', { refreshToken: signRefreshToken(claimsFor(byId(ADMIN_ID))) })).body.role).toBe('ADMIN');
    expect((await post('/api/auth/refresh', { refreshToken: signRefreshToken(claimsFor(byId(SUPER_ID))) })).body.role).toBe('SUPER_ADMIN');
  });

  it.each([
    ['missing', undefined],
    ['empty', ''],
    ['garbage', 'not-a-jwt'],
    ['expired', jwt.sign({ sub: EMP_ID, loginId: 'AE100', role: 'EMPLOYEE', tokenType: 'refresh', exp: Math.floor(Date.now() / 1000) - 60 }, 'test-refresh-secret-0123456789abcdef012345678')],
    ['signed with another secret', jwt.sign({ sub: EMP_ID, loginId: 'AE100', role: 'EMPLOYEE', tokenType: 'refresh' }, 'some-other-secret-0123456789abcdef0123456789')],
    ['an access token', signAccessToken({ sub: EMP_ID, loginId: 'AE100', role: 'EMPLOYEE' })],
    ['refresh-signed but typed as access', jwt.sign({ sub: EMP_ID, loginId: 'AE100', role: 'EMPLOYEE', tokenType: 'access' }, 'test-refresh-secret-0123456789abcdef012345678')]
  ])('rejects a %s refresh token with 401', async (_label, refreshToken) => {
    const result = await post('/api/auth/refresh', refreshToken === undefined ? {} : { refreshToken });
    expect(result.status).toBe(401);
    expect(result.body.error).toBe('Invalid or expired refresh token');
  });

  it('rejects refresh for a disabled or deleted account with 401', async () => {
    const token = signRefreshToken(claimsFor(byId(EMP_ID)));
    byId(EMP_ID).status = 'DISABLED';
    expect((await post('/api/auth/refresh', { refreshToken: token })).status).toBe(401);
    users = users.filter(user => user.id !== EMP_ID);
    expect((await post('/api/auth/refresh', { refreshToken: token })).status).toBe(401);
  });

  it('returns 5xx (not 401) when the database fails, so clients keep the session', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    vi.mocked(User.findById).mockImplementationOnce((() => query(Promise.reject(new Error('connection refused')))) as any);
    const result = await post('/api/auth/refresh', { refreshToken: signRefreshToken(claimsFor(byId(EMP_ID))) });
    expect(result.status).toBe(500);
    expect(result.body.error).toBe('Internal server error');
  });
});

describe('access-token authentication and roles', () => {
  it('rejects requests without a token, with a refresh token, or with an expired token', async () => {
    expect((await get('/api/admin/employees')).status).toBe(401);
    expect((await get('/api/admin/employees', signRefreshToken(claimsFor(byId(ADMIN_ID))))).status).toBe(401);
    const expired = jwt.sign({ ...claimsFor(byId(ADMIN_ID)), tokenType: 'access', exp: Math.floor(Date.now() / 1000) - 60 }, 'test-access-secret-0123456789abcdef0123456789');
    expect((await get('/api/admin/employees', expired)).status).toBe(401);
  });

  it('keeps role-based permissions: admin and super admin allowed, employee forbidden', async () => {
    expect((await get('/api/admin/employees', signAccessToken(claimsFor(byId(ADMIN_ID))))).status).toBe(200);
    expect((await get('/api/admin/employees', signAccessToken(claimsFor(byId(SUPER_ID))))).status).toBe(200);
    expect((await get('/api/admin/employees', signAccessToken(claimsFor(byId(EMP_ID))))).status).toBe(403);
  });

  it('reserves super-admin routes for super admins', async () => {
    const result = await call(server.url, '/api/super-admin/attendance/AE100/2026-01-05', { method: 'PATCH', body: { status: 'PRESENT' }, token: signAccessToken(claimsFor(byId(ADMIN_ID))), ip });
    expect(result.status).toBe(403);
  });

  it('a token obtained through refresh works on protected routes', async () => {
    const refreshed = await post('/api/auth/refresh', { refreshToken: signRefreshToken(claimsFor(byId(ADMIN_ID))) });
    expect((await get('/api/admin/employees', refreshed.body.accessToken)).status).toBe(200);
  });
});

describe('password change', () => {
  it('changes the password with the correct current password and rejects a wrong one', async () => {
    const token = signAccessToken(claimsFor(byId(EMP_ID)));
    expect((await post('/api/auth/change-password', { currentPassword: 'wrong', newPassword: 'Another-Pass-2' }, token)).status).toBe(400);
    const ok = await post('/api/auth/change-password', { currentPassword: PASSWORD, newPassword: 'Another-Pass-2' }, token);
    expect(ok.status).toBe(200);
    expect(ok.body).toMatchObject({ ok: true, mustChangePassword: false });
    // Other devices are signed out; this device gets a session with the new token version.
    expect(User.updateOne).toHaveBeenCalledWith({ _id: EMP_ID }, expect.objectContaining({ $set: expect.objectContaining({ mustChangePassword: false }), $inc: { tokenVersion: 1 } }));
    expect(verifyAccessToken(ok.body.accessToken)).toMatchObject({ sub: EMP_ID, tv: 1 });
  });

  it('requires authentication', async () => {
    expect((await post('/api/auth/change-password', { currentPassword: PASSWORD, newPassword: 'Another-Pass-2' })).status).toBe(401);
  });
});

describe('voluntary password change rules', () => {
  it('rejects a weak new password or one equal to the login ID', async () => {
    const token = signAccessToken(claimsFor(byId(EMP_ID)));
    expect((await post('/api/auth/change-password', { currentPassword: PASSWORD, newPassword: 'short' }, token)).status).toBe(400);
    expect((await post('/api/auth/change-password', { currentPassword: PASSWORD, newPassword: 'ae100' }, token)).status).toBe(400);
  });

  it('lets an account keep its initial password and use the API', async () => {
    expect((await get('/api/auth/session', signAccessToken(claimsFor(byId(EMP_ID))))).status).toBe(200);
    byId(ADMIN_ID).passwordHash = await hashPassword('admin1');
    const result = await post('/api/auth/admin/login', { loginId: 'ADMIN1', password: 'admin1' });
    expect(result.status).toBe(200);
    expect(result.body.mustChangePassword).toBe(false);
    expect((await get('/api/admin/employees', result.body.accessToken)).status).toBe(200);
  });
});

describe('session revocation', () => {
  it('rejects access and refresh tokens issued before the token version changed', async () => {
    const access = signAccessToken(claimsFor(byId(ADMIN_ID)));
    const refresh = signRefreshToken(claimsFor(byId(ADMIN_ID)));
    byId(ADMIN_ID).tokenVersion = 1;
    expect((await get('/api/admin/employees', access)).status).toBe(401);
    expect((await post('/api/auth/refresh', { refreshToken: refresh })).status).toBe(401);
  });

  it('rejects an access token once the account is disabled', async () => {
    const access = signAccessToken(claimsFor(byId(ADMIN_ID)));
    byId(ADMIN_ID).status = 'DISABLED';
    expect((await get('/api/admin/employees', access)).status).toBe(401);
  });
});

// Argon2 verification is CPU-bound; allow headroom when test files run in parallel.
describe('limiter wiring in the real app', { timeout: 20_000 }, () => {
  it('keeps sign-in available after many refreshes and refresh available after failed sign-ins', async () => {
    const token = signRefreshToken(claimsFor(byId(ADMIN_ID)));
    for (let n = 0; n < 25; n++) expect((await post('/api/auth/refresh', { refreshToken: token })).status).toBe(200);
    expect((await post('/api/auth/admin/login', { loginId: 'admin1', password: PASSWORD })).status).toBe(200);
    for (let n = 0; n < 10; n++) await post('/api/auth/employee/login', { loginId: 'AE100', password: 'wrong' });
    expect((await post('/api/auth/employee/login', { loginId: 'AE100', password: PASSWORD })).status).toBe(429);
    expect((await post('/api/auth/refresh', { refreshToken: signRefreshToken(claimsFor(byId(EMP_ID))) })).status).toBe(200);
  });

  it('returns standard RateLimit headers on auth routes', async () => {
    const result = await post('/api/auth/refresh', { refreshToken: signRefreshToken(claimsFor(byId(SUPER_ID))) });
    expect(result.headers.get('ratelimit-policy')).toBeTruthy();
  });
});
