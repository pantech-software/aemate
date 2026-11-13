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
};

const PRESENT_STATUSES = new Set(['PRESENT', 'LATE', 'EARLY_LEAVE', 'HALF_DAY']);
const WORKING_STATUSES = new Set(['PRESENT', 'LATE', 'EARLY_LEAVE', 'HALF_DAY', 'INCOMPLETE', 'ABSENT']);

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
function punchMinutes(value: any) { if (!value?.timestamp) return undefined; const parts = new Intl.DateTimeFormat('en-US', { timeZone: 'Asia/Kolkata', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).formatToParts(new Date(value.timestamp)); const hour = Number(parts.find(part => part.type === 'hour')?.value); const minute = Number(parts.find(part => part.type === 'minute')?.value); return Number.isFinite(hour) && Number.isFinite(minute) ? hour * 60 + minute : undefined; }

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
    let totalWorkingDays = 0, present = 0, halfDays = 0, absent = 0, incompleteAttendance = 0, paidLeave = 0, unpaidLeave = 0, onLeave = 0, holidays = 0, weeklyOffs = 0, late = 0, compensatedLateMinutes = 0, uncompensatedLateMinutes = 0, totalWorkingMinutes = 0, lopDays = 0;
    const today = new Date().toISOString().slice(0, 10);

    for (const date of dates) {
      if (date < employeeStart || date > employeeEnd) continue;
      if (date > today) continue;
      const attendance = employeeAttendance.get(date);
      const holiday = input.holidays.find(item => item.status === 'ACTIVE' && between(date, item.startDate, item.endDate) && holidayApplies(item, employee));
      const leave = employeeLeaves.find(item => overlaps(date, item));
      let status = attendance?.status;
      const punchInMinutes = punchMinutes(attendance?.punchIn);
      if (punchInMinutes !== undefined) { if (!attendance?.punchOut) status = 'INCOMPLETE'; else if (punchInMinutes > 720) status = 'ABSENT'; else if (punchInMinutes > 630) status = 'HALF_DAY'; else if (punchInMinutes > 610) { status = 'LATE'; late++; const missed = punchInMinutes - 610; const worked = Number(attendance?.totalWorkingMinutes ?? 0); compensatedLateMinutes += Math.min(missed, Math.max(0, worked - 480)); uncompensatedLateMinutes += Math.max(0, missed - Math.max(0, worked - 480)); } else status = 'PRESENT'; }
      if (holiday) { status = 'HOLIDAY'; holidays++; }
      else if (weekend(date)) { status = 'WEEKLY_OFF'; weeklyOffs++; }
      else if (leave) { status = 'ON_LEAVE'; onLeave++; if (leave.leaveType === 'UNPAID') { unpaidLeave++; lopDays++; } else paidLeave++; }
      else if (!status) { status = 'ABSENT'; absent++; lopDays++; }
      else if (status === 'INCOMPLETE') { incompleteAttendance++; }
      else if (!WORKING_STATUSES.has(status) || status === 'ABSENT') { status = 'ABSENT'; absent++; lopDays++; }
      else if (status === 'HALF_DAY') { present += 0.5; halfDays++; lopDays += 0.5; }
      else if (PRESENT_STATUSES.has(status)) present++;

      if (!holiday && !weekend(date)) totalWorkingDays++;
      if (attendance?.status === 'LATE' && punchInMinutes === undefined) late++;
      totalWorkingMinutes += Number(attendance?.totalWorkingMinutes ?? 0);
      rows.push({ date, day: new Date(`${date}T00:00:00Z`).toLocaleDateString('en-US', { weekday: 'short', timeZone: 'UTC' }), employeeId: employee.employeeId, name: employee.name, department: employee.department, punchIn: locationName(attendance?.punchIn, offices), punchOut: locationName(attendance?.punchOut, offices), totalWorkingMinutes: attendance?.totalWorkingMinutes ?? 0, status });
    }

    const lateAdjustment = late >= 4 ? 1 : late >= 3 ? 0.5 : 0;
    absent += lateAdjustment === 1 ? 1 : 0; halfDays += lateAdjustment === 0.5 ? 1 : 0; lopDays += lateAdjustment;
    summaries.push({ employeeId: employee.employeeId, name: employee.name, department: employee.department, totalCalendarDays: dates.length, totalWorkingDays, present, presentDays: present, halfDays, absent, incompleteAttendance, incompleteAttendanceDays: incompleteAttendance, paidLeave, paidLeaveDays: paidLeave, unpaidLeave, unpaidLeaveDays: unpaidLeave, onLeave, holidays, totalHolidays: holidays, weeklyOffs, sundays: weeklyOffs, lopDays, late, lateMarks: late, compensatedLateMinutes, uncompensatedLateMinutes, totalWorkingMinutes, attendancePercentage: totalWorkingDays ? Math.round((present / totalWorkingDays) * 10000) / 100 : 0 });
  }
  return { month: input.month, summaries, rows };
}

export function monthlyCsv(report: ReturnType<typeof buildMonthlyAttendance>) {
  const fields = ['Date', 'Day', 'Employee ID', 'Employee Name', 'Department', 'Punch-in', 'Punch-in Location', 'Punch-out', 'Punch-out Location', 'Total Working Hours', 'Status'];
  const cell = (value: unknown) => `"${String(value ?? '--').replaceAll('"', '""')}"`;
  const body = report.rows.map(row => [row.date, row.day, row.employeeId, row.name, row.department, row.punchIn?.timestamp, row.punchIn?.locationName, row.punchOut?.timestamp, row.punchOut?.locationName, `${Math.floor(row.totalWorkingMinutes / 60)}h ${row.totalWorkingMinutes % 60}m`, row.status].map(cell).join(','));
  return [fields.map(cell).join(','), ...body].join('\r\n');
}
