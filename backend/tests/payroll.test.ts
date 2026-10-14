import { describe, expect, it } from 'vitest';
import { calculatePayroll } from '../src/services/payroll.js';

describe('payroll calculation', () => {
  it('calculates configured earnings and deductions with currency precision', () => {
    expect(calculatePayroll({ basicSalary: 50000, hra: 10000, otherAllowances: 2500, bonus: 1250.456, overtime: 0, otherEarnings: 0, pf: 6000, professionalTax: 200, tds: 1000.125, otherDeductions: 0 })).toEqual({ basicSalary: 50000, allowances: 12500, bonus: 1250.46, otherEarnings: 0, grossEarnings: 63750.46, pf: 6000, professionalTax: 200, tds: 1000.13, otherDeductions: 0, totalDeductions: 7200.13, netSalary: 56550.33 });
  });
});
