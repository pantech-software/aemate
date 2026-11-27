import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

vi.hoisted(async () => { const { setAuthTestEnv } = await import('./helpers/authTestEnv'); setAuthTestEnv(); });

import mongoose from 'mongoose';
import app from '../src/server.js';
import { signAccessToken } from '../src/security.js';
import { businessDate } from '../src/time.js';
import { call, startServer, type TestServer } from './helpers/http.js';
import { query } from './helpers/query.js';

const User = mongoose.model('User');
const Employee = mongoose.model('Employee');
const Attendance = mongoose.model('Attendance');
const Leave = mongoose.model('Leave');
const EodReport = mongoose.model('EodReport');
const PayrollRecord = mongoose.model('PayrollRecord');
const EmployeeSalaryStructure = mongoose.model('EmployeeSalaryStructure');
const AuditLog = mongoose.model('AuditLog');

const ADMIN_ID = '65a000000000000000000001';
let server: TestServer;
let nextIp = 1;
let ip = '';
const token = () => signAccessToken({ sub: ADMIN_ID, loginId: 'admin', role: 'ADMIN', tv: 0 });
const send = (path: string, body: unknown, method = 'POST') => call(server.url, path, { body, token: token(), ip, method } as any);

beforeAll(async () => { server = await startServer(app); });
afterAll(async () => { await server.close(); });
beforeEach(() => {
  ip = `198.20.0.${nextIp++}`;
  vi.spyOn(User, 'findById').mockImplementation((() => query({ _id: ADMIN_ID, loginId: 'admin', role: 'ADMIN', status: 'ACTIVE', tokenVersion: 0 })) as any);
  vi.spyOn(AuditLog, 'create').mockResolvedValue({} as any);
});
afterEach(() => { vi.restoreAllMocks(); });

const noRecords = () => {
  for (const model of [Employee, User, Attendance, Leave, EodReport, PayrollRecord, EmployeeSalaryStructure]) vi.spyOn(model, 'exists').mockResolvedValue(null as any);
};

describe('employee IDs are never reused with someone else’s history', () => {
  it('refuses to create an employee whose ID still has attendance history', async () => {
    noRecords();
    vi.spyOn(Attendance, 'exists').mockResolvedValue({ _id: 'x' } as any);
    const create = vi.spyOn(Employee, 'create');
    const result = await send('/api/admin/employees', { employeeId: 'AE0100', name: 'New Person' });
    expect(result.status).toBe(409);
    expect(result.body.error).toMatch(/removed employee/);
    expect(create).not.toHaveBeenCalled();
  });

  it('does not leave an employee without a login if the login cannot be created', async () => {
    noRecords();
    vi.spyOn(Employee, 'create').mockResolvedValue({ _id: 'emp1', employeeId: 'AE0101' } as any);
    vi.spyOn(User, 'create').mockRejectedValue(Object.assign(new Error('dup'), { code: 11000 }));
    const cleanup = vi.spyOn(Employee, 'deleteOne').mockResolvedValue({} as any);
    const result = await send('/api/admin/employees', { employeeId: 'AE0101', name: 'New Person' });
    expect(result.status).toBe(409);
    expect(cleanup).toHaveBeenCalledWith({ _id: 'emp1' });
  });
});

describe('payroll period guard', () => {
  it('refuses to generate payroll for a month that has not finished', async () => {
    const [year, month] = businessDate().split('-').map(Number);
    const future = month === 12 ? `${year + 1}-01` : `${year}-${String(month + 1).padStart(2, '0')}`;
    const result = await send('/api/admin/payroll/generate', { period: future });
    expect(result.status).toBe(400);
    expect(result.body.error).toMatch(/future month/);
  });
});

describe('leave edits', () => {
  it('rejects an edit that would overlap another approved leave', async () => {
    vi.spyOn(Leave, 'findById').mockImplementation((() => query({ _id: '65c000000000000000000001', employeeId: 'AE0100', startDate: '2026-01-05', endDate: '2026-01-05', status: 'REJECTED' })) as any);
    vi.spyOn(Leave, 'exists').mockResolvedValue({ _id: 'other' } as any);
    const update = vi.spyOn(Leave, 'findByIdAndUpdate');
    const result = await send('/api/admin/leaves/65c000000000000000000001', { status: 'APPROVED' }, 'PATCH');
    expect(result.status).toBe(409);
    expect(update).not.toHaveBeenCalled();
  });
});
