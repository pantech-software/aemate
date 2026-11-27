import { describe, expect, it } from 'vitest';
import { buildMonthlyAttendance, monthlyCsv, punchInStatus } from '../src/services/monthlyAttendance.js';
import { calculatePayroll } from '../src/services/payroll.js';
import { buildAttendanceCorrection } from '../src/services/attendanceCorrection.js';

// IST 09:55 = 04:25Z, 10:20 = 04:50Z, 11:00 = 05:30Z, 12:30 = 07:00Z
const at = (date: string, utc: string) => `${date}T${utc}:00.000Z`;

describe('payroll calculation', () => {
  it('never produces NaN when a component is missing', () => {
    const result = calculatePayroll({ basicSalary: 20000, hra: 5000 } as any);
    expect(result.netSalary).toBe(25000);
    const withDays = calculatePayroll({ basicSalary: 30000, totalCalendarDays: 30, lopDays: 2 } as any);
    expect(withDays.netSalary).toBe(28000);
    expect(Number.isNaN(withDays.otherDeductions)).toBe(false);
  });
});

describe('mid-month joining is not paid for days before joining', () => {
  it('adds pre-joining calendar days to LOP', () => {
    const report = buildMonthlyAttendance({
      month: '2026-02',
      employees: [{ employeeId: 'AE100', name: 'A', joiningDate: '2026-02-10' }],
      attendance: [], leaves: [], holidays: []
    });
    const summary = report.summaries[0];
    expect(summary.notEmployedDays).toBe(9);
    expect(summary.lopDays).toBeGreaterThanOrEqual(9);
    const pay = calculatePayroll({ basicSalary: 28000, totalCalendarDays: summary.totalCalendarDays, lopDays: 9 } as any);
    expect(pay.netSalary).toBe(19000); // 19 of 28 days
  });
});

describe('punch-in status', () => {
  it('follows the late / half-day / absent cut-offs in IST', () => {
    expect(punchInStatus(at('2026-01-05', '04:25'))).toBe('PRESENT');
    expect(punchInStatus(at('2026-01-05', '04:50'))).toBe('LATE');
    expect(punchInStatus(at('2026-01-05', '05:30'))).toBe('HALF_DAY');
    expect(punchInStatus(at('2026-01-05', '07:00'))).toBe('ABSENT');
  });
});

describe('super-admin corrections', () => {
  const employees = [{ employeeId: 'AE100', name: 'A', joiningDate: '2026-01-01' }];
  it('uses a status the super admin chose instead of recomputing it from the punch time', () => {
    const late = { employeeId: 'AE100', date: '2026-01-05', punchIn: { timestamp: at('2026-01-05', '04:50') }, punchOut: { timestamp: at('2026-01-05', '13:00') }, totalWorkingMinutes: 490 };
    const recomputed = buildMonthlyAttendance({ month: '2026-01', employees, attendance: [{ ...late, status: 'PRESENT' }], leaves: [], holidays: [] });
    expect(recomputed.rows.find(row => row.date === '2026-01-05').status).toBe('LATE');
    const corrected = buildMonthlyAttendance({ month: '2026-01', employees, attendance: [{ ...late, status: 'PRESENT', manuallyAdjusted: true, statusOverridden: true }], leaves: [], holidays: [] });
    expect(corrected.rows.find(row => row.date === '2026-01-05').status).toBe('PRESENT');
    expect(corrected.summaries[0].late).toBe(0);
  });

  it('treats a corrected ON_LEAVE day as paid leave, not absence', () => {
    const report = buildMonthlyAttendance({ month: '2026-01', employees, attendance: [{ employeeId: 'AE100', date: '2026-01-05', status: 'ON_LEAVE', manuallyAdjusted: true, statusOverridden: true }], leaves: [], holidays: [] });
    expect(report.rows.find(row => row.date === '2026-01-05').status).toBe('ON_LEAVE');
    expect(report.summaries[0].paidLeave).toBe(1);
  });

  it('only marks the status as overridden when one was chosen', () => {
    expect(buildAttendanceCorrection({ date: '2026-01-05' }, { punchInAt: at('2026-01-05', '04:50') }, 'admin').statusOverridden).toBe(false);
    expect(buildAttendanceCorrection({ date: '2026-01-05' }, { status: 'PRESENT' }, 'admin').statusOverridden).toBe(true);
  });
});

describe('attendance CSV', () => {
  it('shows punch times in IST and neutralises spreadsheet formulas', () => {
    const report = buildMonthlyAttendance({
      month: '2026-01',
      employees: [{ employeeId: 'AE100', name: '=HYPERLINK("x")', joiningDate: '2026-01-01' }],
      attendance: [{ employeeId: 'AE100', date: '2026-01-05', status: 'PRESENT', punchIn: { timestamp: at('2026-01-05', '04:25') }, punchOut: { timestamp: at('2026-01-05', '12:30') }, totalWorkingMinutes: 485 }],
      leaves: [], holidays: []
    });
    const csv = monthlyCsv(report);
    const row = csv.split('\r\n').find(line => line.startsWith('"2026-01-05"'))!;
    expect(row).toContain('9:55');
    expect(row).toContain('6:00');
    expect(row).toContain(`"'=HYPERLINK(""x"")"`);
    expect(row).not.toContain('GMT');
  });
});
