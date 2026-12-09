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
const OfferLetter = mongoose.model('OfferLetter');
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
  for (const model of [Employee, User, Attendance, Leave, EodReport, PayrollRecord, EmployeeSalaryStructure, OfferLetter]) vi.spyOn(model, 'exists').mockResolvedValue(null as any);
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

  it('refuses to create an employee whose ID still has a removed employee’s offer letter', async () => {
    noRecords();
    vi.spyOn(OfferLetter, 'exists').mockResolvedValue({ _id: 'x' } as any);
    const create = vi.spyOn(Employee, 'create');
    const result = await send('/api/admin/employees', { employeeId: 'AE0102', name: 'New Person' });
    expect(result.status).toBe(409);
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

describe('dashboard overview', () => {
  it('lists pending requests soonest first, who is away, and what needs review', async () => {
    const today = businessDate();
    const shift = (days: number) => { const day = new Date(`${today}T00:00:00Z`); day.setUTCDate(day.getUTCDate() + days); return day.toISOString().slice(0, 10); };
    vi.spyOn(Employee, 'find').mockImplementation((() => query([{ employeeId: 'AE1', name: 'Asha', department: 'Sales' }, { employeeId: 'AE2', name: 'Bikram', department: 'IT' }])) as any);
    const leaveFind = vi.spyOn(Leave, 'find').mockImplementation(((filter: any) => query(filter.status === 'PENDING'
      ? [{ _id: 'p1', employeeId: 'AE1', employeeName: 'Asha', leaveType: 'SICK', startDate: shift(-1), endDate: today, days: 2, reason: 'Fever', status: 'PENDING' }]
      : [
        { _id: 'a1', employeeId: 'AE2', employeeName: 'Bikram', leaveType: 'CASUAL', startDate: today, endDate: shift(1), days: 2, usePaidLeave: true, status: 'APPROVED' },
        { _id: 'a2', employeeId: 'AE1', employeeName: 'Asha', leaveType: 'CASUAL', startDate: shift(3), endDate: shift(3), days: 1, status: 'APPROVED' },
        { _id: 'a3', employeeId: 'GONE', employeeName: 'Former', leaveType: 'CASUAL', startDate: today, endDate: today, days: 1, status: 'APPROVED' }
      ])) as any);
    vi.spyOn(Leave, 'countDocuments').mockImplementation(((filter: any) => Promise.resolve(filter.startDate ? 1 : 3)) as any);
    vi.spyOn(mongoose.model('Holiday'), 'find').mockImplementation((() => query([{ title: 'Christmas', startDate: '2026-12-25', endDate: '2026-12-25' }])) as any);
    vi.spyOn(PayrollRecord, 'distinct').mockResolvedValue(['2026-11'] as any);
    vi.spyOn(PayrollRecord, 'countDocuments').mockResolvedValue(4 as any);
    vi.spyOn(Attendance, 'find').mockImplementation((() => query([{ employeeId: 'AE1' }, { employeeId: 'GONE' }])) as any);

    const result = await call(server.url, '/api/admin/dashboard/overview', { token: token(), ip } as any);
    expect(result.status).toBe(200);
    expect(leaveFind.mock.calls[0][0]).toEqual({ status: 'PENDING' });
    expect(result.body.leaveRequests).toMatchObject({ total: 3, started: 1, soonest: [{ name: 'Asha', started: true, reason: 'Fever' }] });
    expect(result.body.onLeaveToday.map((row: any) => row.name)).toEqual(['Bikram']);
    expect(result.body.upcomingLeave.map((row: any) => row.name)).toEqual(['Asha']);
    expect(result.body.holidays[0].title).toBe('Christmas');
    expect(result.body.payrollReview).toEqual({ records: 4, periods: ['2026-11'] });
    expect(result.body.missedPunchOut).toEqual({ date: shift(-1), employees: [{ employeeId: 'AE1', name: 'Asha' }] });
  });

  it('is for admins only', async () => {
    const employeeToken = signAccessToken({ sub: '65a000000000000000000009', loginId: 'AE1', role: 'EMPLOYEE', employeeId: 'AE1', tv: 0 } as any);
    vi.spyOn(User, 'findById').mockImplementation((() => query({ _id: '65a000000000000000000009', loginId: 'AE1', role: 'EMPLOYEE', employeeId: 'AE1', status: 'ACTIVE', tokenVersion: 0 })) as any);
    const result = await call(server.url, '/api/admin/dashboard/overview', { token: employeeToken, ip } as any);
    expect(result.status).toBe(403);
  });
});

describe('EOD report: employees can edit a submitted report only on the day they submitted it', () => {
  const EMPLOYEE_USER = '65a000000000000000000009';
  const employeeToken = () => signAccessToken({ sub: EMPLOYEE_USER, loginId: 'AE1', role: 'EMPLOYEE', employeeId: 'AE1', tv: 0 } as any);
  const asEmployee = () => vi.spyOn(User, 'findById').mockImplementation((() => query({ _id: EMPLOYEE_USER, loginId: 'AE1', role: 'EMPLOYEE', employeeId: 'AE1', status: 'ACTIVE', tokenVersion: 0 })) as any);
  const report = (overrides: Record<string, unknown> = {}) => {
    const doc: any = { _id: 'r1', id: 'r1', employeeId: 'AE1', employeeName: 'Asha', reportDate: businessDate(), title: '', reportContent: 'Calls: 10', status: 'SUBMITTED', submittedAt: new Date(), source: 'portal', ...overrides };
    doc.save = vi.fn().mockResolvedValue(doc);
    doc.toObject = () => ({ ...doc });
    vi.spyOn(EodReport, 'findOne').mockResolvedValue(doc);
    return doc;
  };
  const patch = (body: unknown, as: 'employee' | 'admin' = 'employee') => call(server.url, '/api/eod-reports/r1', { method: 'PATCH', body, token: as === 'employee' ? employeeToken() : token(), ip } as any);
  const yesterday = () => new Date(Date.now() - 26 * 3600_000);

  it('allows a same-day edit, records when it was edited, and logs it', async () => {
    asEmployee();
    const doc = report();
    const result = await patch({ reportContent: 'Calls: 12' });
    expect(result.status).toBe(200);
    expect(doc.reportContent).toBe('Calls: 12');
    expect(doc.editedAt).toBeInstanceOf(Date);
    expect(result.body.editableToday).toBe(true);
    expect(AuditLog.create).toHaveBeenCalledWith(expect.objectContaining({ action: 'EOD_REPORT_EDITED' }));
  });

  it('refuses once the day it was submitted has passed', async () => {
    asEmployee();
    const doc = report({ submittedAt: yesterday() });
    const result = await patch({ reportContent: 'Changed later' });
    expect(result.status).toBe(403);
    expect(result.body.error).toMatch(/day it was submitted/);
    expect(doc.save).not.toHaveBeenCalled();
  });

  it('refuses reports imported from WhatsApp, a change of date, or turning it back into a draft', async () => {
    asEmployee();
    report({ source: 'whatsapp_migration' });
    expect((await patch({ reportContent: 'x' })).status).toBe(403);
    report();
    expect((await patch({ reportDate: '2026-01-01' })).body.error).toMatch(/date/);
    report();
    expect((await patch({ status: 'DRAFT' })).body.error).toMatch(/draft/);
  });

  it('still lets an admin edit an older report', async () => {
    const doc = report({ submittedAt: yesterday() });
    const result = await patch({ reportContent: 'Fixed by admin' }, 'admin');
    expect(result.status).toBe(200);
    expect(doc.editedBy).toBe('admin');
  });
});

describe('EOD report: one per day, with a clear answer when the day already has one', () => {
  const EMPLOYEE_USER = '65a000000000000000000009';
  const employeeToken = () => signAccessToken({ sub: EMPLOYEE_USER, loginId: 'AE1', role: 'EMPLOYEE', employeeId: 'AE1', tv: 0 } as any);
  const submit = (body: Record<string, unknown>) => call(server.url, '/api/employee/eod-reports', { method: 'POST', body: { reportDate: businessDate(), title: '', reportContent: 'Calls: 10', status: 'SUBMITTED', ...body }, token: employeeToken(), ip } as any);
  beforeEach(() => {
    vi.spyOn(User, 'findById').mockImplementation((() => query({ _id: EMPLOYEE_USER, loginId: 'AE1', role: 'EMPLOYEE', employeeId: 'AE1', status: 'ACTIVE', tokenVersion: 0 })) as any);
    vi.spyOn(Employee, 'findOne').mockImplementation((() => query({ employeeId: 'AE1', name: 'Asha', status: 'ACTIVE' })) as any);
  });
  const existing = (overrides: Record<string, unknown>) => {
    const doc: any = { _id: 'r9', id: 'r9', employeeId: 'AE1', employeeName: 'Asha', reportDate: businessDate(), title: '', reportContent: 'Earlier', source: 'portal', ...overrides };
    doc.save = vi.fn().mockResolvedValue(doc);
    doc.toObject = () => ({ ...doc });
    vi.spyOn(EodReport, 'findOne').mockResolvedValue(doc);
    return doc;
  };

  it('explains that the day already has a submitted report, and whether it can still be edited', async () => {
    existing({ status: 'SUBMITTED', submittedAt: new Date() });
    const create = vi.spyOn(EodReport, 'create');
    const result = await submit({});
    expect(result.status).toBe(409);
    expect(result.body).toMatchObject({ code: 'EOD_ALREADY_SUBMITTED', reportId: 'r9', editableToday: true });
    expect(result.body.error).toMatch(/already submitted a report for/);
    expect(create).not.toHaveBeenCalled();
  });

  it('continues an existing draft for that day instead of failing', async () => {
    const doc = existing({ status: 'DRAFT' });
    const result = await submit({ reportContent: 'Final text' });
    expect(result.status).toBe(200);
    expect(result.body.continuedDraft).toBe(true);
    expect(doc.reportContent).toBe('Final text');
    expect(doc.status).toBe('SUBMITTED');
    expect(doc.submittedAt).toBeInstanceOf(Date);
  });

  it('answers clearly when a double tap creates the report at the same moment', async () => {
    const findOne = vi.spyOn(EodReport, 'findOne');
    findOne.mockResolvedValueOnce(null as any);
    findOne.mockResolvedValueOnce({ _id: 'r9', reportDate: businessDate(), status: 'SUBMITTED', submittedAt: new Date(), source: 'portal' } as any);
    vi.spyOn(EodReport, 'create').mockRejectedValue(Object.assign(new Error('dup'), { code: 11000 }));
    const result = await submit({});
    expect(result.status).toBe(409);
    expect(result.body.code).toBe('EOD_ALREADY_SUBMITTED');
  });
});
