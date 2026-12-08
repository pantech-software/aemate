import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

vi.hoisted(async () => { const { setAuthTestEnv } = await import('./helpers/authTestEnv'); setAuthTestEnv(); });

import mongoose from 'mongoose';
import app from '../src/server.js';
import { signAccessToken } from '../src/security.js';
import { call, startServer, type TestServer } from './helpers/http.js';
import { query } from './helpers/query.js';

const User = mongoose.model('User');
const PayrollRecord = mongoose.model('PayrollRecord');
const AuditLog = mongoose.model('AuditLog');

const ADMIN_ID = '65a000000000000000000001';
const PAYROLL_ID = '65b000000000000000000001';
let server: TestServer;
let nextIp = 1;
let ip = '';
const token = () => signAccessToken({ sub: ADMIN_ID, loginId: 'admin', role: 'ADMIN', tv: 0 });
const send = (path: string, body?: unknown, method?: string) => call(server.url, path, { body, token: token(), ip, method } as any);
const record = (status: string, extra: Record<string, unknown> = {}) => ({
  _id: PAYROLL_ID, employeeId: 'AE0131', period: '2026-11', currency: 'INR', status, salarySlipReference: 'SLIP-202611-AE0131',
  employeeSnapshot: { name: 'Rupam Das' }, grossEarnings: 20000, totalDeductions: 751, netSalary: 19249, ...extra
});
let audits: any[] = [];

beforeAll(async () => { server = await startServer(app); });
afterAll(async () => { await server.close(); });
beforeEach(() => {
  ip = `198.21.0.${nextIp++}`;
  audits = [];
  vi.spyOn(User, 'findById').mockImplementation((() => query({ _id: ADMIN_ID, loginId: 'admin', role: 'ADMIN', status: 'ACTIVE', tokenVersion: 0 })) as any);
  vi.spyOn(AuditLog, 'create').mockImplementation((async (entry: any) => { audits.push(entry); return entry; }) as any);
});
afterEach(() => { vi.restoreAllMocks(); });

describe('admin salary slip preview', () => {
  it('lets an admin view a slip that is not approved yet, marked as a draft', async () => {
    vi.spyOn(PayrollRecord, 'findById').mockImplementation((() => query(record('GENERATED'))) as any);
    const result = await send(`/api/admin/payroll/${PAYROLL_ID}/slip.pdf?inline=1`);
    expect(result.status).toBe(200);
    expect(result.headers.get('content-type')).toContain('application/pdf');
    expect(result.headers.get('content-disposition')).toBe('inline; filename="SLIP-202611-AE0131.pdf"');
    expect(result.headers.get('cache-control')).toBe('no-store');
    expect(result.body).toContain('(DRAFT)');
    expect(audits.map(entry => entry.action)).toEqual(['SALARY_SLIP_PREVIEWED']);
  });

  it('serves an approved slip as a clean download', async () => {
    vi.spyOn(PayrollRecord, 'findById').mockImplementation((() => query(record('APPROVED'))) as any);
    const result = await send(`/api/admin/payroll/${PAYROLL_ID}/slip.pdf`);
    expect(result.status).toBe(200);
    expect(result.headers.get('content-disposition')).toBe('attachment; filename="SLIP-202611-AE0131.pdf"');
    expect(result.body).not.toContain('(DRAFT)');
    expect(audits.map(entry => entry.action)).toEqual(['SALARY_SLIP_DOWNLOADED']);
  });
});

describe('unpublishing payroll', () => {
  it('moves a published slip back to approved and records who published it', async () => {
    const publishedAt = new Date('2026-12-08T07:30:00Z');
    vi.spyOn(PayrollRecord, 'findById').mockImplementation((() => query(record('PUBLISHED', { publishedAt, publishedBy: 'hr' }))) as any);
    const update = vi.spyOn(PayrollRecord, 'findOneAndUpdate').mockImplementation((() => query(record('APPROVED'))) as any);
    const result = await send(`/api/admin/payroll/${PAYROLL_ID}/unpublish`, { reason: 'Wrong LOP days' });
    expect(result.status).toBe(200);
    expect(result.body.status).toBe('APPROVED');
    // Guarded on the current status, so two admins cannot race each other.
    expect(update.mock.calls[0][0]).toEqual({ _id: PAYROLL_ID, status: 'PUBLISHED' });
    expect(update.mock.calls[0][1]).toEqual({ $set: { status: 'APPROVED' }, $unset: { publishedAt: 1, publishedBy: 1 } });
    expect(audits).toHaveLength(1);
    expect(audits[0]).toMatchObject({ action: 'PAYROLL_UNPUBLISHED', target: 'AE0131', metadata: { period: '2026-11', previousPublishedBy: 'hr', reason: 'Wrong LOP days' } });
  });

  it('refuses to unpublish a slip that is not published', async () => {
    vi.spyOn(PayrollRecord, 'findById').mockImplementation((() => query(record('APPROVED'))) as any);
    const update = vi.spyOn(PayrollRecord, 'findOneAndUpdate');
    const result = await send(`/api/admin/payroll/${PAYROLL_ID}/unpublish`, {});
    expect(result.status).toBe(409);
    expect(update).not.toHaveBeenCalled();
  });

  it('reports a conflict if the slip changed status in the meantime', async () => {
    vi.spyOn(PayrollRecord, 'findById').mockImplementation((() => query(record('PUBLISHED'))) as any);
    vi.spyOn(PayrollRecord, 'findOneAndUpdate').mockImplementation((() => query(null)) as any);
    const result = await send(`/api/admin/payroll/${PAYROLL_ID}/unpublish`, {});
    expect(result.status).toBe(409);
    expect(audits).toHaveLength(0);
  });
});

describe('correcting LOP days', () => {
  const editable = (extra: Record<string, unknown> = {}) => {
    const doc: any = {
      ...record('APPROVED', { totalCalendarDays: 30, workingDays: 25, presentDays: 19.5, paidLeaveDays: 0, lopDays: 5.5, pf: 0, professionalTax: 199, tds: 0, otherDeductions: 234, salarySnapshot: { monthlyGrossSalary: 14000, pf: 500, professionalTax: 999, tds: 0, otherDeductions: 0, hra: 10000 } }),
      id: PAYROLL_ID, ...extra
    };
    doc.save = vi.fn(async () => doc);
    vi.spyOn(PayrollRecord, 'findById').mockResolvedValue(doc);
    return doc;
  };

  it('recalculates the slip with the corrected LOP and records the change', async () => {
    const doc = editable();
    const result = await send(`/api/admin/payroll/${PAYROLL_ID}`, { lopDays: 1.5, lopReason: 'Joined on 5 Nov' }, 'PATCH');
    expect(result.status).toBe(200);
    expect(doc.lopDays).toBe(1.5);
    expect(doc.lopDeduction).toBe(700.01); // 14000 / 30 = 466.67 per day
    expect(doc.presentDays).toBe(23.5); // 4 LOP days removed = 4 more days present
    expect(doc.salarySnapshot).toMatchObject({ manualLopDays: 1.5, lopAdjustmentReason: 'Joined on 5 Nov' });
    expect(doc.status).toBe('GENERATED'); // an approved slip goes back for approval
    expect(doc.salarySnapshot.earningsBreakup.map((line: any) => [line.label, line.percent, line.amount])).toEqual([['Basic Salary', 80, 11200], ['HRA', 12, 1680], ['Allowance', 8, 1120]]);
    expect([doc.basicSalary, doc.allowances]).toEqual([11200, 2800]);
    expect(audits[0]).toMatchObject({ action: 'PAYROLL_UPDATED', metadata: { lopChange: { from: 5.5, to: 1.5, reason: 'Joined on 5 Nov' } } });
  });

  it('rejects LOP that is not in half days or exceeds the month', async () => {
    editable();
    expect((await send(`/api/admin/payroll/${PAYROLL_ID}`, { lopDays: 1.3 }, 'PATCH')).status).toBe(400);
    expect((await send(`/api/admin/payroll/${PAYROLL_ID}`, { lopDays: 31 }, 'PATCH')).status).toBe(400);
  });

  it('keeps the existing LOP when only other fields change', async () => {
    const doc = editable();
    const result = await send(`/api/admin/payroll/${PAYROLL_ID}`, { tds: 100 }, 'PATCH');
    expect(result.status).toBe(200);
    expect(doc.lopDays).toBe(5.5);
    expect(doc.presentDays).toBe(19.5);
    expect(audits[0].metadata.lopChange).toBeUndefined();
  });
});

describe('salary settings by monthly gross', () => {
  const Employee = mongoose.model('Employee');
  const EmployeeSalaryStructure = mongoose.model('EmployeeSalaryStructure');

  it('stores the gross split as Basic 80%, HRA 12% and Allowance 8%', async () => {
    vi.spyOn(Employee, 'findOne').mockImplementation((() => query({ employeeId: 'AE0131', status: 'ACTIVE' })) as any);
    const create = vi.spyOn(EmployeeSalaryStructure, 'create').mockImplementation((async (doc: any) => ({ ...doc, id: 's1' })) as any);
    const result = await send('/api/admin/payroll/salary-structures', { employeeId: 'AE0131', effectiveFrom: '2026-11-01', monthlyGrossSalary: 14000, professionalTax: 199 });
    expect(result.status).toBe(201);
    expect(create.mock.calls[0][0]).toMatchObject({ basicSalary: 11200, hra: 1680, otherAllowances: 1120, bonus: 0, overtime: 0, otherEarnings: 0, professionalTax: 199 });
    expect(create.mock.calls[0][0]).not.toHaveProperty('monthlyGrossSalary');
  });

  it('requires a gross (or a basic salary) to be entered', async () => {
    const create = vi.spyOn(EmployeeSalaryStructure, 'create');
    const result = await send('/api/admin/payroll/salary-structures', { employeeId: 'AE0131', effectiveFrom: '2026-11-01' });
    expect(result.status).toBe(400);
    expect(create).not.toHaveBeenCalled();
  });

  it('tells the admin screens how the gross is split', async () => {
    const result = await send('/api/admin/payroll/config');
    expect(result.body.earningsSplit.map((line: any) => line.percent)).toEqual([80, 12, 8]);
  });
});

describe('publishing and the employee notification', () => {
  const publishable = (extra: Record<string, unknown> = {}) => {
    const doc: any = { ...record('APPROVED'), id: PAYROLL_ID, ...extra };
    doc.save = vi.fn(async () => doc);
    vi.spyOn(PayrollRecord, 'findById').mockResolvedValue(doc);
    return doc;
  };

  it('marks the slip as notified and unseen when it is published', async () => {
    const doc = publishable({ employeeSeenAt: new Date('2026-12-01') });
    const devices = vi.spyOn(mongoose.model('PushDevice'), 'find').mockImplementation((() => query([])) as any);
    const result = await send(`/api/admin/payroll/${PAYROLL_ID}/publish`, {});
    expect(result.status).toBe(200);
    expect(doc.status).toBe('PUBLISHED');
    expect(doc.employeeNotifiedAt).toBeInstanceOf(Date);
    expect(doc.employeeSeenAt).toBeUndefined();
    await vi.waitFor(() => expect(devices).toHaveBeenCalledWith({ employeeId: { $in: ['AE0131'] } }));
    await vi.waitFor(() => expect(audits.map(entry => entry.action)).toContain('SALARY_SLIP_PUSHED'));
  });

  it('lets an employee clear only their own published slips from the bell', async () => {
    const update = vi.spyOn(PayrollRecord, 'updateMany').mockResolvedValue({ modifiedCount: 1 } as any);
    vi.spyOn(User, 'findById').mockImplementation((() => query({ _id: ADMIN_ID, loginId: 'ae0131', role: 'EMPLOYEE', employeeId: 'AE0131', status: 'ACTIVE', tokenVersion: 0 })) as any);
    const employeeToken = signAccessToken({ sub: ADMIN_ID, loginId: 'ae0131', role: 'EMPLOYEE', employeeId: 'AE0131', tv: 0 } as any);
    const result = await call(server.url, '/api/employee/payroll/seen', { method: 'PATCH', body: { payrollIds: [PAYROLL_ID] }, token: employeeToken, ip } as any);
    expect(result.status).toBe(200);
    expect(update.mock.calls[0][0]).toMatchObject({ employeeId: 'AE0131', status: 'PUBLISHED', _id: { $in: [PAYROLL_ID] } });
  });
});

describe('editing a slip entered as a monthly gross', () => {
  const editable = () => {
    const doc: any = { ...record('GENERATED', { totalCalendarDays: 30, workingDays: 25, presentDays: 24, paidLeaveDays: 0, lopDays: 1, pf: 199, professionalTax: 200, tds: 0, otherDeductions: 0, salarySnapshot: { monthlyGrossSalary: 14000, pf: 999, professionalTax: 999 } }), id: PAYROLL_ID };
    doc.save = vi.fn(async () => doc);
    vi.spyOn(PayrollRecord, 'findById').mockResolvedValue(doc);
    return doc;
  };

  it('keeps the deductions on the slip, not stale values from salary settings', async () => {
    const doc = editable();
    expect((await send(`/api/admin/payroll/${PAYROLL_ID}`, { lopDays: 0 }, 'PATCH')).status).toBe(200);
    expect(doc.totalDeductions).toBe(399);
    expect(doc.netSalary).toBe(13601);
  });

  it('adds, relabels and removes an extra allowance', async () => {
    const doc = editable();
    await send(`/api/admin/payroll/${PAYROLL_ID}`, { extraAllowance: 3000, extraAllowanceLabel: 'Festival bonus' }, 'PATCH');
    expect(doc).toMatchObject({ grossEarnings: 17000, otherEarnings: 3000, dailySalary: 466.67, netSalary: 17000 - 399 - 466.67 });
    expect(doc.salarySnapshot).toMatchObject({ extraAllowance: 3000, extraAllowanceLabel: 'Festival bonus' });
    await send(`/api/admin/payroll/${PAYROLL_ID}`, { extraAllowance: 0 }, 'PATCH');
    expect(doc).toMatchObject({ grossEarnings: 14000, otherEarnings: 0 });
  });
});
