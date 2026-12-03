import { env } from '../config/env.js';
import { Attendance, Holiday, Leave, PaidLeaveAdjustment } from '../models.js';
import { monthBounds, openingFor, paidLeaveLedger, type MonthlyEmployee, type PaidLeaveMonth } from './monthlyAttendance.js';

export const paidLeaveStartMonth = () => env.PAID_LEAVE_START_MONTH;

/** Paid leave balances for these employees, month by month from the policy start up to endMonth. */
export async function loadPaidLeaveLedger(employees: MonthlyEmployee[], endMonth: string): Promise<Map<string, Map<string, PaidLeaveMonth>>> {
  const startMonth = paidLeaveStartMonth();
  if (!employees.length || endMonth < startMonth) return new Map();
  const ids = employees.map(employee => employee.employeeId);
  const from = `${startMonth}-01`;
  const to = monthBounds(endMonth).end;
  const [leaves, holidays, attendance, adjustments] = await Promise.all([
    Leave.find({ employeeId: { $in: ids }, status: 'APPROVED', startDate: { $lte: to }, endDate: { $gte: from } }).lean(),
    Holiday.find({ status: 'ACTIVE', startDate: { $lte: to }, endDate: { $gte: from } }).lean(),
    // Only ON_LEAVE days can use the balance, so other attendance is not needed.
    Attendance.find({ employeeId: { $in: ids }, status: 'ON_LEAVE', date: { $gte: from, $lte: to } }).lean(),
    PaidLeaveAdjustment.find({ employeeId: { $in: ids }, month: { $gte: startMonth, $lte: endMonth } }).select('employeeId month days').lean()
  ]);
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
