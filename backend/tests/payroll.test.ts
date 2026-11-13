import { describe, expect, it } from 'vitest';
import { calculatePayroll } from '../src/services/payroll.js';

describe('payroll calculation', () => {
  it('calculates configured earnings and deductions with currency precision', () => {
    expect(calculatePayroll({ basicSalary: 50000, hra: 10000, otherAllowances: 2500, bonus: 1250.456, overtime: 0, otherEarnings: 0, pf: 6000, professionalTax: 200, tds: 1000.125, otherDeductions: 0 })).toEqual({ basicSalary: 50000, allowances: 12500, bonus: 1250.46, otherEarnings: 0, grossEarnings: 63750.46, pf: 6000, professionalTax: 200, tds: 1000.13, otherDeductions: 0, totalDeductions: 7200.13, netSalary: 56550.33 });
  });

  it('uses calendar days as the divisor and applies LOP separately', () => {
    expect(calculatePayroll({ basicSalary: 30000, hra: 0, otherAllowances: 0, bonus: 0, overtime: 0, otherEarnings: 0, pf: 0, professionalTax: 0, tds: 0, otherDeductions: 0, totalCalendarDays: 31, lopDays: 2 })).toMatchObject({ grossEarnings: 30000, dailySalary: 967.74, lopDeduction: 1935.48, netSalary: 28064.52 });
    expect(calculatePayroll({ basicSalary: 30000, hra: 0, otherAllowances: 0, bonus: 0, overtime: 0, otherEarnings: 0, pf: 0, professionalTax: 0, tds: 0, otherDeductions: 0, totalCalendarDays: 28, lopDays: 2 })).toMatchObject({ dailySalary: 1071.43, lopDeduction: 2142.86 });
  });
});
