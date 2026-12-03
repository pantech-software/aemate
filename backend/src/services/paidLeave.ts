import { env } from '../config/env.js';
import { Attendance, Holiday, Leave, PaidLeaveAdjustment } from '../models.js';
import { monthBounds, openingFor, paidLeaveLedger, type MonthlyEmployee, type PaidLeaveMonth } from './monthlyAttendance.js';

export const paidLeaveStartMonth = () => env.PAID_LEAVE_START_MONTH;

/** Paid leave balances for these employees, month by month from the policy start up to endMonth. */
export async function loadPaidLeaveLedger(employees: MonthlyEmployee[], endMonth: string): Promise<Map<string, Map<string, PaidLeaveMonth>>> {
  return loadPaidLeaveLedgerFor(employees.map(employee => employee.employeeId), Promise.resolve(employees), endMonth);
}

/**
 * The same, when only the employee IDs are known yet: the balances are read while the employee records are
 * still loading (they are needed only for the joining and leaving dates).
 */
export async function loadPaidLeaveLedgerFor(ids: string[], employeesLoading: Promise<MonthlyEmployee[]>, endMonth: string): Promise<Map<string, Map<string, PaidLeaveMonth>>> {
  const startMonth = paidLeaveStartMonth();
  if (!ids.length || endMonth < startMonth) return new Map();
  const from = `${startMonth}-01`;
  const to = monthBounds(endMonth).end;
  const [employees, leaves, holidays, attendance, adjustments] = await Promise.all([
    employeesLoading,
    Leave.find({ employeeId: { $in: ids }, status: 'APPROVED', startDate: { $lte: to }, endDate: { $gte: from } }).lean(),
    Holiday.find({ status: 'ACTIVE', startDate: { $lte: to }, endDate: { $gte: from } }).lean(),
    // Only ON_LEAVE days can use the balance, so other attendance is not needed.
    Attendance.find({ employeeId: { $in: ids }, status: 'ON_LEAVE', date: { $gte: from, $lte: to } }).lean(),
    PaidLeaveAdjustment.find({ employeeId: { $in: ids }, month: { $gte: startMonth, $lte: endMonth } }).select('employeeId month days').lean()
  ]);
  if (!employees.length) return new Map();
  return paidLeaveLedger({ employees, leaves, holidays, attendance, startMonth, endMonth, adjustments });
}

/** Paid leave days each employee can use in the month, for buildMonthlyAttendance. Undefined before the policy started. */
export async function loadPaidLeaveOpening(employees: MonthlyEmployee[], month: string) {
  return openingFor(await loadPaidLeaveLedger(employees, month), month);
}

/**
 * Payroll periods whose figures change when leave or ON_LEAVE attendance changes in `periods`:
 * those periods, plus every later period once the policy applies (the balance carries forward).
 */
export function payrollPeriodFilter(periods: string[]) {
  const policyPeriods = periods.filter(period => period >= paidLeaveStartMonth()).sort();
  return policyPeriods.length ? { $or: [{ period: { $in: periods } }, { period: { $gt: policyPeriods[0] } }] } : { period: { $in: periods } };
}
