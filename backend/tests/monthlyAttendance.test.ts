import { describe, expect, it } from 'vitest';
import { buildMonthlyAttendance, monthDates, openingFor, paidLeaveLedger } from '../src/services/monthlyAttendance.js';

describe('monthly attendance calculation', () => {
  it('uses the exact calendar month and does not count joined-before dates', () => {
    expect(monthDates('2026-02')).toHaveLength(28);
    const report = buildMonthlyAttendance({
      month: '2026-02',
      employees: [{ employeeId: 'AE100', name: 'A', department: 'Ops', joiningDate: '2026-02-10' }],
      attendance: [{ employeeId: 'AE100', date: '2026-02-10', status: 'PRESENT', totalWorkingMinutes: 480 }],
      leaves: [], holidays: []
    });
    expect(report.rows).toHaveLength(19);
    expect(report.summaries[0]).toMatchObject({ totalWorkingDays: 17, present: 1, absent: 16, weeklyOffs: 2 });
  });

  it('prioritizes approved leave and holidays over missing attendance without double counting', () => {
    const report = buildMonthlyAttendance({
      month: '2026-01',
      employees: [{ employeeId: 'AE100', name: 'A', joiningDate: '2026-01-01' }],
      attendance: [],
      leaves: [{ employeeId: 'AE100', status: 'APPROVED', leaveType: 'CASUAL', startDate: '2026-01-05', endDate: '2026-01-05' }],
      holidays: [{ status: 'ACTIVE', startDate: '2026-01-06', endDate: '2026-01-06', officeIds: [], departments: [] }]
    });
    expect(report.summaries[0]).toMatchObject({ totalWorkingDays: 26, absent: 25, onLeave: 1, holidays: 1, weeklyOffs: 4 });
    expect(report.rows.find(row => row.date === '2026-01-05').status).toBe('ON_LEAVE');
    expect(report.rows.find(row => row.date === '2026-01-06').status).toBe('HOLIDAY');
  });

  it('calculates present, late, hours, and percentage from stored rows', () => {
    const report = buildMonthlyAttendance({
      month: '2026-01', employees: [{ employeeId: 'AE100', name: 'A' }],
      attendance: [
        { employeeId: 'AE100', date: '2026-01-01', status: 'LATE', totalWorkingMinutes: 450 },
        { employeeId: 'AE100', date: '2026-01-02', status: 'PRESENT', totalWorkingMinutes: 480 }
      ], leaves: [], holidays: []
    });
    expect(report.summaries[0]).toMatchObject({ present: 2, late: 1, totalWorkingMinutes: 930, attendancePercentage: 7.41 });
  });

  it('flags incomplete attendance without turning it into absent or LOP', () => {
    const report = buildMonthlyAttendance({ month: '2026-01', employees: [{ employeeId: 'AE100', name: 'A' }], attendance: [{ employeeId: 'AE100', date: '2026-01-05', status: 'INCOMPLETE' }], leaves: [], holidays: [] });
    expect(report.summaries[0]).toMatchObject({ incompleteAttendanceDays: 1, absent: 26, lopDays: 26 });
    expect(report.rows.find(row => row.date === '2026-01-05').status).toBe('INCOMPLETE');
  });

  it('keeps 10:10 on time and marks 10:11 late', () => {
    const report = buildMonthlyAttendance({ month: '2026-01', employees: [{ employeeId: 'AE100', name: 'A' }], attendance: [{ employeeId: 'AE100', date: '2026-01-05', status: 'PRESENT', punchIn: { timestamp: '2026-01-05T04:40:00Z' }, punchOut: { timestamp: '2026-01-05T13:00:00Z' }, totalWorkingMinutes: 500 }, { employeeId: 'AE100', date: '2026-01-06', status: 'PRESENT', punchIn: { timestamp: '2026-01-06T04:41:00Z' }, punchOut: { timestamp: '2026-01-06T13:00:00Z' }, totalWorkingMinutes: 499 }], leaves: [], holidays: [] });
    expect(report.summaries[0]).toMatchObject({ lateMarks: 1, present: 2 });
  });

  it('converts exactly three late marks into one half day', () => {
    const attendance = [5, 6, 7].map(day => ({ employeeId: 'AE100', date: `2026-01-${String(day).padStart(2, '0')}`, status: 'LATE', totalWorkingMinutes: 480 }));
    const summary = buildMonthlyAttendance({ month: '2026-01', employees: [{ employeeId: 'AE100', name: 'A' }], attendance, leaves: [], holidays: [] }).summaries[0];
    expect(summary).toMatchObject({ lateMarks: 3, halfDays: 1, absent: 24, lopDays: 24.5 });
  });

  it('converts four late marks into one full absent day, not an extra half day', () => {
    const attendance = [5, 6, 7, 8].map(day => ({ employeeId: 'AE100', date: `2026-01-${String(day).padStart(2, '0')}`, status: 'LATE', totalWorkingMinutes: 480 }));
    const summary = buildMonthlyAttendance({ month: '2026-01', employees: [{ employeeId: 'AE100', name: 'A' }], attendance, leaves: [], holidays: [] }).summaries[0];
    expect(summary).toMatchObject({ lateMarks: 4, halfDays: 0, absent: 24, lopDays: 24 });
  });
});

describe('open punch on the current day', () => {
  it('treats today without a punch-out as in progress, but a past day as incomplete', async () => {
    const { businessDate } = await import('../src/time.js');
    const today = businessDate();
    const yesterday = businessDate(new Date(Date.now() - 86_400_000));
    const at = (date: string) => new Date(`${date}T04:00:00Z`); // 09:30 IST, on time
    const months = Array.from(new Set([today.slice(0, 7), yesterday.slice(0, 7)]));
    const rows = months.flatMap(month => buildMonthlyAttendance({
      month,
      employees: [{ employeeId: 'AE100', name: 'A' }],
      attendance: [{ employeeId: 'AE100', date: today, punchIn: { timestamp: at(today) } }, { employeeId: 'AE100', date: yesterday, punchIn: { timestamp: at(yesterday) } }],
      leaves: [], holidays: []
    }).rows);
    expect(rows.find(row => row.date === today)?.status).not.toBe('INCOMPLETE');
    const past = rows.find(row => row.date === yesterday)?.status;
    // Yesterday may be a Sunday/weekly off; otherwise a missing punch-out is incomplete.
    expect(['INCOMPLETE', 'WEEKLY_OFF']).toContain(past);
  });
});

describe('paid leave: 1 day per month, carried forward', () => {
  const employee = { employeeId: 'AE100', name: 'A', joiningDate: '2025-06-01' };
  const leave = (startDate: string, endDate: string, leaveType = 'CASUAL') => ({ employeeId: 'AE100', status: 'APPROVED', leaveType, startDate, endDate });

  it('pays leave up to the balance and makes the rest LOP, earliest days first', () => {
    // Mon 5 – Wed 7 Jan 2026 with 1 day available: the 5th is paid, the 6th and 7th are LOP.
    const report = buildMonthlyAttendance({ month: '2026-01', employees: [employee], attendance: [], leaves: [leave('2026-01-05', '2026-01-07')], holidays: [], paidLeaveOpening: new Map([['AE100', 1]]) });
    expect(report.summaries[0]).toMatchObject({ onLeave: 3, paidLeave: 1, unpaidLeave: 2, paidLeaveOpening: 1, paidLeaveBalance: 0 });
    expect(report.rows.filter(row => row.status === 'ON_LEAVE').map(row => row.leavePaid)).toEqual([true, false, false]);
    const withoutLeave = buildMonthlyAttendance({ month: '2026-01', employees: [employee], attendance: [], leaves: [], holidays: [], paidLeaveOpening: new Map([['AE100', 1]]) });
    expect(report.summaries[0].lopDays).toBe(withoutLeave.summaries[0].lopDays - 3 + 2);
  });

  it('keeps the old rule (all non-unpaid leave paid) when no balance is given', () => {
    const report = buildMonthlyAttendance({ month: '2026-01', employees: [employee], attendance: [], leaves: [leave('2026-01-05', '2026-01-07')], holidays: [] });
    expect(report.summaries[0]).toMatchObject({ paidLeave: 3, unpaidLeave: 0 });
    expect(report.summaries[0].paidLeaveBalance).toBeUndefined();
  });

  it('carries unused days forward and does not let UNPAID leave or holidays use the balance', () => {
    const ledger = paidLeaveLedger({
      employees: [employee], attendance: [], startMonth: '2026-01', endMonth: '2026-04',
      leaves: [leave('2026-02-02', '2026-02-02', 'UNPAID'), leave('2026-04-06', '2026-04-10')],
      holidays: [{ status: 'ACTIVE', startDate: '2026-04-08', endDate: '2026-04-08', officeIds: [], departments: [] }]
    });
    expect(ledger.get('2026-01')!.get('AE100')).toEqual({ opening: 1, paid: 0, unpaid: 0, closing: 1 });
    expect(ledger.get('2026-02')!.get('AE100')).toEqual({ opening: 2, paid: 0, unpaid: 1, closing: 2 });
    expect(ledger.get('2026-03')!.get('AE100')).toEqual({ opening: 3, paid: 0, unpaid: 0, closing: 3 });
    // 6–10 Apr is 5 days, one of them a holiday: 4 leave days, all paid from 4 available.
    expect(ledger.get('2026-04')!.get('AE100')).toEqual({ opening: 4, paid: 4, unpaid: 0, closing: 0 });
    expect(openingFor(ledger, '2026-04')!.get('AE100')).toBe(4);
  });

  it('starts earning in the joining month and counts ON_LEAVE attendance against the balance', () => {
    const ledger = paidLeaveLedger({
      employees: [{ employeeId: 'AE100', name: 'A', joiningDate: '2026-02-15' }], startMonth: '2026-01', endMonth: '2026-02', leaves: [], holidays: [],
      attendance: [{ employeeId: 'AE100', date: '2026-02-16', status: 'ON_LEAVE', manuallyAdjusted: true, statusOverridden: true }, { employeeId: 'AE100', date: '2026-02-17', status: 'ON_LEAVE', manuallyAdjusted: true, statusOverridden: true }]
    });
    expect(ledger.get('2026-01')!.has('AE100')).toBe(false);
    expect(ledger.get('2026-02')!.get('AE100')).toEqual({ opening: 1, paid: 1, unpaid: 1, closing: 0 });
  });
});

describe('half day reporting', () => {
  it('reports actual half-day punches separately from the late-mark penalty', () => {
    const attendance = [
      ...[5, 6, 7].map(day => ({ employeeId: 'AE100', date: `2026-01-0${day}`, status: 'LATE', totalWorkingMinutes: 480 })),
      { employeeId: 'AE100', date: '2026-01-08', status: 'HALF_DAY', totalWorkingMinutes: 300 }
    ];
    const summary = buildMonthlyAttendance({ month: '2026-01', employees: [{ employeeId: 'AE100', name: 'A' }], attendance, leaves: [], holidays: [] }).summaries[0];
    expect(summary).toMatchObject({ lateMarks: 3, halfDayMarks: 1, lateAdjustment: 0.5, halfDays: 2 });
  });
});

describe('choosing paid leave', () => {
  it('keeps leave unpaid when the employee did not choose paid leave, and keeps the balance', () => {
    const leaves = [
      { employeeId: 'AE100', status: 'APPROVED', leaveType: 'CASUAL', usePaidLeave: false, startDate: '2026-01-05', endDate: '2026-01-05' },
      { employeeId: 'AE100', status: 'APPROVED', leaveType: 'SICK', usePaidLeave: true, startDate: '2026-01-07', endDate: '2026-01-08' }
    ];
    const report = buildMonthlyAttendance({ month: '2026-01', employees: [{ employeeId: 'AE100', name: 'A' }], attendance: [], leaves, holidays: [], paidLeaveOpening: new Map([['AE100', 1]]) });
    expect(report.summaries[0]).toMatchObject({ onLeave: 3, paidLeave: 1, unpaidLeave: 2, paidLeaveBalance: 0 });
    expect(report.rows.filter(row => row.status === 'ON_LEAVE').map(row => [row.date, row.leavePaid])).toEqual([['2026-01-05', false], ['2026-01-07', true], ['2026-01-08', false]]);
  });
});

describe('paid leave admin adjustments', () => {
  const employee = { employeeId: 'AE100', name: 'A', joiningDate: '2025-06-01' };
  const leave = (startDate: string, endDate: string) => ({ employeeId: 'AE100', status: 'APPROVED', leaveType: 'CASUAL', startDate, endDate });

  it('adds days to the month they are made for and carries them forward', () => {
    const ledger = paidLeaveLedger({ employees: [employee], attendance: [], leaves: [], holidays: [], startMonth: '2026-01', endMonth: '2026-03', adjustments: [{ employeeId: 'AE100', month: '2026-02', days: 5 }] });
    expect(ledger.get('2026-01')!.get('AE100')).toEqual({ opening: 1, paid: 0, unpaid: 0, closing: 1 });
    expect(ledger.get('2026-02')!.get('AE100')).toEqual({ opening: 7, paid: 0, unpaid: 0, closing: 7, adjusted: 5 });
    expect(ledger.get('2026-03')!.get('AE100')).toEqual({ opening: 8, paid: 0, unpaid: 0, closing: 8 });
  });

  it('removes days but never below zero, and added days pay for leave already taken that month', () => {
    const removed = paidLeaveLedger({ employees: [employee], attendance: [], leaves: [], holidays: [], startMonth: '2026-01', endMonth: '2026-01', adjustments: [{ employeeId: 'AE100', month: '2026-01', days: -3 }] });
    expect(removed.get('2026-01')!.get('AE100')).toMatchObject({ opening: 0, closing: 0, adjusted: -3 });
    const paysLeave = paidLeaveLedger({ employees: [employee], attendance: [], leaves: [leave('2026-01-05', '2026-01-07')], holidays: [], startMonth: '2026-01', endMonth: '2026-01', adjustments: [{ employeeId: 'AE100', month: '2026-01', days: 2 }, { employeeId: 'AE100', month: '2026-01', days: 0.5 }] });
    expect(paysLeave.get('2026-01')!.get('AE100')).toEqual({ opening: 3.5, paid: 3, unpaid: 0, closing: 0.5, adjusted: 2.5 });
  });
});
