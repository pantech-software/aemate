import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

vi.hoisted(async () => { const { setAuthTestEnv } = await import('./helpers/authTestEnv'); setAuthTestEnv(); });

// The attendance summary is stubbed: these tests are about what payroll does with it.
const summary = vi.hoisted(() => ({ current: {} as any }));
vi.mock('../src/services/monthlyAttendance.js', async importOriginal => ({
  ...(await importOriginal<any>()),
  buildMonthlyAttendance: () => ({ summaries: [summary.current] })
}));
vi.mock('../src/services/paidLeave.js', async importOriginal => ({
  ...(await importOriginal<any>()),
  loadPaidLeaveOpening: async () => undefined
}));

import mongoose from 'mongoose';
import app from '../src/server.js';
import { signAccessToken } from '../src/security.js';
import { call, startServer, type TestServer } from './helpers/http.js';
import { query } from './helpers/query.js';

const User = mongoose.model('User');
const Employee = mongoose.model('Employee');
const EmployeeSalaryStructure = mongoose.model('EmployeeSalaryStructure');
const PayrollRecord = mongoose.model('PayrollRecord');
const AuditLog = mongoose.model('AuditLog');

const ADMIN_ID = '65a000000000000000000001';
let server: TestServer;
let nextIp = 1;
let ip = '';
let audits: any[] = [];
const token = () => signAccessToken({ sub: ADMIN_ID, loginId: 'admin', role: 'ADMIN', tv: 0 });
const generate = (body: Record<string, unknown>) => call(server.url, '/api/admin/payroll/generate-manual', { body: { period: '2026-11', employeeId: 'AE0101', monthlyGrossSalary: 30000, lopDays: 23, ...body }, token: token(), ip } as any);

beforeAll(async () => { server = await startServer(app); });
afterAll(async () => { await server.close(); });
beforeEach(() => {
  ip = `198.22.0.${nextIp++}`;
  audits = [];
  // Manjeet's November: 25 working days, nothing present, 23 LOP, 2 days punched in without punching out.
  summary.current = { totalCalendarDays: 30, weeklyOffs: 5, totalWorkingDays: 25, presentDays: 0, absent: 23, halfDays: 0, paidLeaveDays: 0, unpaidLeaveDays: 0, holidays: 0, incompleteAttendanceDays: 2, lopDays: 23 };
  vi.spyOn(User, 'findById').mockImplementation((() => query({ _id: ADMIN_ID, loginId: 'admin', role: 'ADMIN', status: 'ACTIVE', tokenVersion: 0 })) as any);
  vi.spyOn(AuditLog, 'create').mockImplementation((async (entry: any) => { audits.push(entry); return entry; }) as any);
  vi.spyOn(Employee, 'findOne').mockImplementation((() => query({ employeeId: 'AE0101', name: 'Manjeet Sharma', status: 'ACTIVE' })) as any);
  // No salary settings exist: payroll must not need them.
  vi.spyOn(EmployeeSalaryStructure, 'findOne').mockImplementation((() => query(null)) as any);
  for (const name of ['Attendance', 'Leave', 'Holiday', 'Office']) vi.spyOn(mongoose.model(name), 'find').mockImplementation((() => query([])) as any);
  vi.spyOn(PayrollRecord, 'findOne').mockImplementation((() => query(null)) as any);
});
afterEach(() => { vi.restoreAllMocks(); });

describe('generating payroll with days missing a punch-out', () => {
  it('asks for confirmation first, and creates nothing', async () => {
    const create = vi.spyOn(PayrollRecord, 'create');
    const result = await generate({});
    expect(result.status).toBe(400);
    expect(result.body).toMatchObject({ code: 'INCOMPLETE_ATTENDANCE', incompleteAttendanceDays: 2 });
    expect(create).not.toHaveBeenCalled();
  });

  it('generates once confirmed, counting those days as present and recording the confirmation', async () => {
    const create = vi.spyOn(PayrollRecord, 'create').mockImplementation((async (doc: any) => ({ ...doc, id: 'p1' })) as any);
    const result = await generate({ acknowledgeIncompleteAttendance: true });
    expect(result.status).toBe(201);
    expect(create.mock.calls[0][0]).toMatchObject({ presentDays: 2, lopDays: 23, incompleteAttendanceDays: 2 });
    expect(audits.find(entry => entry.action === 'PAYROLL_GENERATED_MANUAL').metadata).toMatchObject({ incompleteAttendanceAcknowledged: 2 });
  });

  it('makes those days unpaid when the admin adds them to LOP', async () => {
    const create = vi.spyOn(PayrollRecord, 'create').mockImplementation((async (doc: any) => ({ ...doc, id: 'p1' })) as any);
    const result = await generate({ acknowledgeIncompleteAttendance: true, lopDays: 25 });
    expect(result.status).toBe(201);
    expect(create.mock.calls[0][0]).toMatchObject({ presentDays: 0, lopDays: 25, lopDeduction: 25000 });
  });
});

describe('generating payroll without salary settings, with an extra allowance', () => {
  beforeEach(() => { summary.current = { ...summary.current, presentDays: 24, absent: 1, incompleteAttendanceDays: 0, lopDays: 1 }; });

  it('stores everything the slip needs on the payroll record itself', async () => {
    const create = vi.spyOn(PayrollRecord, 'create').mockImplementation((async (doc: any) => ({ ...doc, id: 'p1' })) as any);
    const result = await generate({ monthlyGrossSalary: 14000, lopDays: 1, pf: 199, professionalTax: 200, extraAllowance: 2000, extraAllowanceLabel: 'Performance incentive' });
    expect(result.status).toBe(201);
    const doc = create.mock.calls[0][0] as any;
    expect(doc).toMatchObject({ currency: 'INR', grossEarnings: 16000, otherEarnings: 2000, basicSalary: 11200, allowances: 2800, dailySalary: 466.67, lopDeduction: 466.67, totalDeductions: 399, netSalary: 15134.33 });
    expect(doc.salarySnapshot).toMatchObject({ monthlyGrossSalary: 14000, extraAllowance: 2000, extraAllowanceLabel: 'Performance incentive', pf: 199, professionalTax: 200, tds: 0, otherDeductions: 0 });
    expect(doc.salarySnapshot).not.toHaveProperty('hra');
    expect(audits.find(entry => entry.action === 'PAYROLL_GENERATED_MANUAL').metadata.extraAllowance).toEqual({ amount: 2000, label: 'Performance incentive' });
  });

  it('labels an extra allowance "Extra Allowance" when no description is given', async () => {
    const create = vi.spyOn(PayrollRecord, 'create').mockImplementation((async (doc: any) => ({ ...doc, id: 'p1' })) as any);
    await generate({ monthlyGrossSalary: 14000, lopDays: 1, extraAllowance: 500 });
    expect((create.mock.calls[0][0] as any).salarySnapshot.extraAllowanceLabel).toBe('Extra Allowance');
  });
});
