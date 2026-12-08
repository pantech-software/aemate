import { describe, expect, it } from 'vitest';
import { breakupFields, calculatePayroll, EARNINGS_SPLIT, presentDaysAfterLop, splitGross } from '../src/services/payroll.js';

describe('payroll calculation', () => {
  it('calculates configured earnings and deductions with currency precision', () => {
    expect(calculatePayroll({ basicSalary: 50000, hra: 10000, otherAllowances: 2500, bonus: 1250.456, overtime: 0, otherEarnings: 0, pf: 6000, professionalTax: 200, tds: 1000.125, otherDeductions: 0 })).toEqual({ basicSalary: 50000, allowances: 12500, bonus: 1250.46, otherEarnings: 0, grossEarnings: 63750.46, pf: 6000, professionalTax: 200, tds: 1000.13, otherDeductions: 0, totalDeductions: 7200.13, netSalary: 56550.33 });
  });

  it('uses calendar days as the divisor and applies LOP separately', () => {
    expect(calculatePayroll({ basicSalary: 30000, hra: 0, otherAllowances: 0, bonus: 0, overtime: 0, otherEarnings: 0, pf: 0, professionalTax: 0, tds: 0, otherDeductions: 0, totalCalendarDays: 31, lopDays: 2 })).toMatchObject({ grossEarnings: 30000, dailySalary: 967.74, lopDeduction: 1935.48, netSalary: 28064.52 });
    expect(calculatePayroll({ basicSalary: 30000, hra: 0, otherAllowances: 0, bonus: 0, overtime: 0, otherEarnings: 0, pf: 0, professionalTax: 0, tds: 0, otherDeductions: 0, totalCalendarDays: 28, lopDays: 2 })).toMatchObject({ dailySalary: 1071.43, lopDeduction: 2142.86 });
  });
});

describe('earnings split', () => {
  it('adds up to 100%', () => {
    expect(EARNINGS_SPLIT.reduce((sum, line) => sum + line.percent, 0)).toBe(100);
  });

  it('splits the gross 80 / 12 / 8 and always adds back to the gross exactly', () => {
    expect(splitGross(14000).map(line => line.amount)).toEqual([11200, 1680, 1120]);
    for (const gross of [14000, 33333.33, 0.01, 99999.99, 46590, 1]) {
      const total = splitGross(gross).reduce((sum, line) => Math.round((sum + line.amount) * 100) / 100, 0);
      expect(total).toBe(gross);
    }
  });

  it('mirrors the split into the stored basic and allowances fields', () => {
    expect(breakupFields(splitGross(14000))).toEqual({ basicSalary: 11200, allowances: 2800 });
  });
});

describe('present days after a LOP override', () => {
  const base = { presentDays: 19.5, baseLopDays: 5.5, workingDays: 25, paidLeaveDays: 0 };
  it('counts every LOP day removed as a day present (working days - LOP)', () => {
    expect(presentDaysAfterLop({ ...base, lopDays: 0.5 })).toBe(24.5);
    expect(presentDaysAfterLop({ ...base, lopDays: 0 })).toBe(25);
  });
  it('counts every LOP day added as a day absent', () => {
    expect(presentDaysAfterLop({ ...base, lopDays: 7.5 })).toBe(17.5);
  });
  it('keeps the attendance figure when LOP is not overridden', () => {
    expect(presentDaysAfterLop({ presentDays: 25, baseLopDays: 1, lopDays: 1, workingDays: 25 })).toBe(25); // LOP from late marks
  });
  it('stays between 0 and working days minus paid leave', () => {
    expect(presentDaysAfterLop({ ...base, paidLeaveDays: 2, lopDays: 0 })).toBe(23);
    expect(presentDaysAfterLop({ ...base, lopDays: 30 })).toBe(0);
  });
});

describe('extra allowance', () => {
  it('is added to gross and paid in full: LOP is worked out on the monthly salary only', () => {
    const result = calculatePayroll({ basicSalary: 0, hra: 0, otherAllowances: 0, bonus: 0, overtime: 0, otherEarnings: 0, pf: 199, professionalTax: 0, tds: 0, otherDeductions: 0, monthlyGrossSalary: 14000, extraAllowance: 2000, totalCalendarDays: 30, manualLopDays: 1 });
    expect(result).toMatchObject({ grossEarnings: 16000, extraAllowance: 2000, dailySalary: 466.67, lopDeduction: 466.67, netSalary: 15334.33 });
  });

  it('changes nothing when there is none', () => {
    const result = calculatePayroll({ basicSalary: 0, hra: 0, otherAllowances: 0, bonus: 0, overtime: 0, otherEarnings: 0, pf: 0, professionalTax: 0, tds: 0, otherDeductions: 0, monthlyGrossSalary: 14000, totalCalendarDays: 30, manualLopDays: 0 });
    expect(result.grossEarnings).toBe(14000);
    expect(result).not.toHaveProperty('extraAllowance');
  });
});
