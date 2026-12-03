import { BUSINESS_TIMEZONE, businessDate } from '../time.js';

export type MonthlyEmployee = {
  employeeId: string;
  name: string;
  department?: string;
  joiningDate?: Date | string;
  leavingDate?: Date | string;
  officeId?: unknown;
};

export type MonthlyAttendanceInput = {
  employees: MonthlyEmployee[];
  attendance: any[];
  leaves: any[];
  holidays: any[];
  offices?: any[];
  month: string;
  /**
   * Paid leave days each employee can use this month (carried-forward balance plus this month's credit).
   * Leave days beyond it are unpaid (LOP). An employee missing from the map keeps the old rule: all
   * non-"UNPAID" leave is paid (used for months before the paid leave policy started).
   */
  paidLeaveOpening?: Map<string, number>;
  /** Last date to count (default: today). Pass the month end to include leave booked for later this month. */
  asOf?: string;
};

export type PaidLeaveMonth = { opening: number; paid: number; unpaid: number; closing: number; adjusted?: number };

const PRESENT_STATUSES = new Set(['PRESENT', 'LATE', 'EARLY_LEAVE', 'HALF_DAY']);
const WORKING_STATUSES = new Set(['PRESENT', 'LATE', 'EARLY_LEAVE', 'HALF_DAY', 'INCOMPLETE', 'ABSENT', 'ON_LEAVE']);

export function monthDates(month: string): string[] {
  const [year, monthNumber] = month.split('-').map(Number);
  const count = new Date(Date.UTC(year, monthNumber, 0)).getUTCDate();
  return Array.from({ length: count }, (_, index) => `${month}-${String(index + 1).padStart(2, '0')}`);
}

export function monthBounds(month: string) {
  if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(month)) throw new Error('Month must use YYYY-MM');
  return { start: `${month}-01`, end: monthDates(month).at(-1)! };
}

function dateOnly(value: Date | string | undefined): string | undefined {
  if (!value) return undefined;
  if (typeof value === 'string') return value.slice(0, 10);
  return value.toISOString().slice(0, 10);
}

function between(date: string, start: string, end: string) { return date >= start && date <= end; }
function overlaps(date: string, leave: any) { return date >= leave.startDate && date <= leave.endDate; }
function weekend(date: string) { return new Date(`${date}T00:00:00Z`).getUTCDay() === 0; }
function holidayApplies(holiday: any, employee: MonthlyEmployee) {
  const offices = (holiday.officeIds ?? []).map((id: unknown) => String(id));
  return (!offices.length || offices.includes(String(employee.officeId))) && (!holiday.departments?.length || holiday.departments.includes(employee.department));
}
function punchMinutes(value: any) { if (!value?.timestamp) return undefined; const parts = new Intl.DateTimeFormat('en-US', { timeZone: BUSINESS_TIMEZONE, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).formatToParts(new Date(value.timestamp)); const hour = Number(parts.find(part => part.type === 'hour')?.value); const minute = Number(parts.find(part => part.type === 'minute')?.value); return Number.isFinite(hour) && Number.isFinite(minute) ? hour * 60 + minute : undefined; }

/** Status implied by the punch-in time (IST): after 10:10 late, after 10:30 half day, after 12:00 absent. */
export function punchInStatus(timestamp: Date | string) {
  const minutes = punchMinutes({ timestamp });
  if (minutes === undefined) return 'PRESENT';
  return minutes > 720 ? 'ABSENT' : minutes > 630 ? 'HALF_DAY' : minutes > 610 ? 'LATE' : 'PRESENT';
}

function locationName(entry: any, offices: Map<string, string>) {
  return entry ? { ...entry, locationName: entry.locationName || entry.locationLabel || offices.get(String(entry.officeId)) || 'Office location' } : null;
}

export function buildMonthlyAttendance(input: MonthlyAttendanceInput) {
  const { start, end } = monthBounds(input.month);
  const dates = monthDates(input.month);
  const offices = new Map((input.offices ?? []).map(office => [String(office._id), office.locationLabel || office.name]));
  const attendanceByEmployee = new Map<string, Map<string, any>>();
  for (const row of input.attendance) {
    if (!attendanceByEmployee.has(row.employeeId)) attendanceByEmployee.set(row.employeeId, new Map());
    attendanceByEmployee.get(row.employeeId)!.set(row.date, row);
  }

  const summaries: any[] = [];
  const rows: any[] = [];
  for (const employee of input.employees) {
    const joined = dateOnly(employee.joiningDate);
    const left = dateOnly(employee.leavingDate);
    const employeeStart = joined && joined > start ? joined : start;
    const employeeEnd = left && left < end ? left : end;
    const employeeAttendance = attendanceByEmployee.get(employee.employeeId) ?? new Map();
    const employeeLeaves = input.leaves.filter(leave => leave.employeeId === employee.employeeId && leave.status === 'APPROVED');
    let totalWorkingDays = 0, present = 0, halfDays = 0, absent = 0, incompleteAttendance = 0, paidLeave = 0, unpaidLeave = 0, onLeave = 0, holidays = 0, weeklyOffs = 0, late = 0, compensatedLateMinutes = 0, uncompensatedLateMinutes = 0, totalWorkingMinutes = 0, lopDays = 0, notEmployedDays = 0;
    const paidLeaveOpening = input.paidLeaveOpening?.get(employee.employeeId);
    let paidLeaveCredits = paidLeaveOpening;
    const today = businessDate();
    const through = input.asOf ?? today;

    for (const date of dates) {
      // Days before joining / after leaving are not paid: they reduce the calendar-day salary.
      if (date < employeeStart || date > employeeEnd) { notEmployedDays++; lopDays++; continue; }
      if (date > through) continue;
      const attendance = employeeAttendance.get(date);
      const holiday = input.holidays.find(item => item.status === 'ACTIVE' && between(date, item.startDate, item.endDate) && holidayApplies(item, employee));
      const leave = employeeLeaves.find(item => overlaps(date, item));
      // Today is not over: with no punch yet it is not an absence.
      if (date === today && !attendance && !holiday && !leave && !weekend(date)) continue;
      let status = attendance?.status;
      let leavePaid: boolean | undefined;
      const punchInMinutes = punchMinutes(attendance?.punchIn);
      // Today's open punch is a working day in progress, not missing data.
      // A super admin's corrected status is final; otherwise status is derived from the punch time.
      const correctedStatus = attendance?.manuallyAdjusted && attendance?.statusOverridden && attendance?.status ? attendance.status : undefined;
      if (correctedStatus) { status = correctedStatus; if (status === 'LATE') late++; }
      else if (punchInMinutes !== undefined) { if (!attendance?.punchOut && date !== today) status = 'INCOMPLETE'; else if (punchInMinutes > 720) status = 'ABSENT'; else if (punchInMinutes > 630) status = 'HALF_DAY'; else if (punchInMinutes > 610) { status = 'LATE'; late++; const missed = punchInMinutes - 610; const worked = Number(attendance?.totalWorkingMinutes ?? 0); compensatedLateMinutes += Math.min(missed, Math.max(0, worked - 480)); uncompensatedLateMinutes += Math.max(0, missed - Math.max(0, worked - 480)); } else status = 'PRESENT'; }
      if (holiday) { status = 'HOLIDAY'; holidays++; }
      else if (weekend(date)) { status = 'WEEKLY_OFF'; weeklyOffs++; }
      else if (leave || status === 'ON_LEAVE') {
        // Days are visited in date order, so the earliest leave days use the paid balance first.
        status = 'ON_LEAVE'; onLeave++;
        // Paid only if the leave uses paid leave (unset on older leave, which used the balance automatically)
        // and, under the paid leave policy, a paid day is still left this month.
        const wantsPaid = !leave || (leave.leaveType !== 'UNPAID' && leave.usePaidLeave !== false);
        const paid = wantsPaid && (paidLeaveCredits === undefined || paidLeaveCredits > 0);
        if (paid) { paidLeave++; if (paidLeaveCredits !== undefined) paidLeaveCredits--; } else { unpaidLeave++; lopDays++; }
        leavePaid = paid;
      }
      else if (!status) { status = 'ABSENT'; absent++; lopDays++; }
      else if (status === 'INCOMPLETE') { incompleteAttendance++; }
      else if (!WORKING_STATUSES.has(status) || status === 'ABSENT') { status = 'ABSENT'; absent++; lopDays++; }
      else if (status === 'HALF_DAY') { present += 0.5; halfDays++; lopDays += 0.5; }
      else if (PRESENT_STATUSES.has(status)) present++;

      if (!holiday && !weekend(date)) totalWorkingDays++;
      if (!correctedStatus && attendance?.status === 'LATE' && punchInMinutes === undefined) late++;
      totalWorkingMinutes += Number(attendance?.totalWorkingMinutes ?? 0);
      rows.push({ date, day: new Date(`${date}T00:00:00Z`).toLocaleDateString('en-US', { weekday: 'short', timeZone: 'UTC' }), employeeId: employee.employeeId, name: employee.name, department: employee.department, punchIn: locationName(attendance?.punchIn, offices), punchOut: locationName(attendance?.punchOut, offices), totalWorkingMinutes: attendance?.totalWorkingMinutes ?? 0, status, ...(leavePaid === undefined ? {} : { leavePaid }) });
    }

    const lateAdjustment = late >= 4 ? 1 : late >= 3 ? 0.5 : 0;
    // Days actually marked half day (punch-in after 10:30), before late marks add their own half or full day.
    const halfDayMarks = halfDays;
    absent += lateAdjustment === 1 ? 1 : 0; halfDays += lateAdjustment === 0.5 ? 1 : 0; lopDays += lateAdjustment;
    summaries.push({ employeeId: employee.employeeId, name: employee.name, department: employee.department, totalCalendarDays: dates.length, notEmployedDays, totalWorkingDays, present, presentDays: present, halfDays, absent, incompleteAttendance, incompleteAttendanceDays: incompleteAttendance, paidLeave, paidLeaveDays: paidLeave, unpaidLeave, unpaidLeaveDays: unpaidLeave, onLeave, holidays, totalHolidays: holidays, weeklyOffs, sundays: weeklyOffs, lopDays, late, lateMarks: late, halfDayMarks, lateAdjustment, compensatedLateMinutes, uncompensatedLateMinutes, totalWorkingMinutes, attendancePercentage: totalWorkingDays ? Math.round((present / totalWorkingDays) * 10000) / 100 : 0, ...(paidLeaveOpening === undefined ? {} : { paidLeaveOpening, paidLeaveBalance: paidLeaveCredits }) });
  }
  return { month: input.month, summaries, rows };
}

export function nextMonth(month: string) {
  const [year, monthNumber] = month.split('-').map(Number);
  return monthNumber === 12 ? `${year + 1}-01` : `${year}-${String(monthNumber + 1).padStart(2, '0')}`;
}

/**
 * Paid leave balance month by month, from the month the policy started to endMonth.
 * Every month an employee is employed earns 1 paid leave day; unused days carry forward.
 * Approved leave (any type except UNPAID) and ON_LEAVE attendance use the balance, earliest first,
 * counting leave booked for later in the month. Leave beyond the balance is unpaid (LOP).
 */
export function paidLeaveLedger(input: { employees: MonthlyEmployee[]; leaves: any[]; holidays: any[]; attendance: any[]; startMonth: string; endMonth: string; adjustments?: Array<{ employeeId: string; month: string; days: number }> }) {
  const ledger = new Map<string, Map<string, PaidLeaveMonth>>();
  const balance = new Map<string, number>();
  for (let month = input.startMonth; month <= input.endMonth; month = nextMonth(month)) {
    const { start, end } = monthBounds(month);
    const employed = input.employees.filter(employee => { const joined = dateOnly(employee.joiningDate); const left = dateOnly(employee.leavingDate); return (!joined || joined <= end) && (!left || left >= start); });
    // Admin adjustments made for this month (days added or removed).
    const adjusted = new Map<string, number>();
    for (const item of input.adjustments ?? []) if (item.month === month) adjusted.set(item.employeeId, (adjusted.get(item.employeeId) ?? 0) + Number(item.days));
    const opening = new Map(employed.map(employee => [employee.employeeId, Math.max(0, (balance.get(employee.employeeId) ?? 0) + 1 + (adjusted.get(employee.employeeId) ?? 0))]));
    const report = buildMonthlyAttendance({ month, employees: employed, attendance: input.attendance.filter(row => row.date >= start && row.date <= end), leaves: input.leaves, holidays: input.holidays, paidLeaveOpening: opening, asOf: end });
    const months = new Map<string, PaidLeaveMonth>();
    for (const summary of report.summaries) {
      months.set(summary.employeeId, { opening: summary.paidLeaveOpening, paid: summary.paidLeave, unpaid: summary.unpaidLeave, closing: summary.paidLeaveBalance, ...(adjusted.get(summary.employeeId) ? { adjusted: adjusted.get(summary.employeeId) } : {}) });
      balance.set(summary.employeeId, summary.paidLeaveBalance);
    }
    ledger.set(month, months);
  }
  return ledger;
}

/** The paidLeaveOpening map for one month of a ledger. */
export const openingFor = (ledger: Map<string, Map<string, PaidLeaveMonth>>, month: string) => {
  const months = ledger.get(month);
  return months ? new Map(Array.from(months, ([employeeId, value]) => [employeeId, value.opening])) : undefined;
};

export function monthlyCsv(report: ReturnType<typeof buildMonthlyAttendance>) {
  const fields = ['Date', 'Day', 'Employee ID', 'Employee Name', 'Department', 'Punch-in', 'Punch-in Location', 'Punch-out', 'Punch-out Location', 'Total Working Hours', 'Status'];
  // Prefix values that spreadsheets would run as formulas.
  const cell = (value: unknown) => { let text = String(value ?? '--'); if (/^[=+@\t\r]|^-(?!-)/.test(text)) text = `'${text}`; return `"${text.replaceAll('"', '""')}"`; };
  const time = (value: unknown) => value ? new Intl.DateTimeFormat('en-IN', { timeZone: BUSINESS_TIMEZONE, hour: 'numeric', minute: '2-digit', hour12: true }).format(new Date(value as string)) : '--';
  const body = report.rows.map(row => [row.date, row.day, row.employeeId, row.name, row.department, time(row.punchIn?.timestamp), row.punchIn?.locationName, time(row.punchOut?.timestamp), row.punchOut?.locationName, `${Math.floor(row.totalWorkingMinutes / 60)}h ${row.totalWorkingMinutes % 60}m`, row.status].map(cell).join(','));
  return [fields.map(cell).join(','), ...body].join('\r\n');
}
