import { describe, expect, it } from 'vitest';
import { amountInWords, deductionLines, earningLines, fitText, formatAmount, maskIdentifier, monthLabel, salarySlipPdf, textWidth, toPdfText } from '../src/services/salarySlip.js';

const record = {
  employeeId: 'AE0131', period: '2026-11', currency: 'INR', salarySlipReference: 'SLIP-202611-AE0131', approvedAt: new Date('2026-12-08T07:30:00Z'),
  employeeSnapshot: { name: 'Rupam Das', designation: 'Full Stack Developer', department: 'IT' },
  salarySnapshot: { basicSalary: 0, hra: 10000, otherAllowances: 9999, monthlyGrossSalary: 20000 },
  grossEarnings: 20000, pf: 199, professionalTax: 152, tds: 300, otherDeductions: 100, totalDeductions: 751,
  totalCalendarDays: 30, weeklyOffDays: 5, holidayDays: 0, workingDays: 25, presentDays: 19.5, lopDays: 5.5, dailySalary: 666.67, lopDeduction: 3666.69, netSalary: 15582.31
};

describe('salary slip formatting', () => {
  it('writes amounts in words using the Indian numbering system', () => {
    expect(amountInWords(15582.31)).toBe('Indian Rupees Fifteen Thousand Five Hundred Eighty Two and Thirty One Paise Only');
    expect(amountInWords(1234567.89)).toBe('Indian Rupees Twelve Lakh Thirty Four Thousand Five Hundred Sixty Seven and Eighty Nine Paise Only');
    expect(amountInWords(250000000)).toBe('Indian Rupees Twenty Five Crore Only');
    expect(amountInWords(0)).toBe('Indian Rupees Zero Only');
    expect(amountInWords(100.5, 'USD')).toBe('USD One Hundred and 50/100 Only');
  });

  it('formats amounts with Indian digit grouping and labels months', () => {
    expect(formatAmount(1234567.8)).toBe('12,34,567.80');
    expect(formatAmount(undefined)).toBe('0.00');
    expect(monthLabel('2026-11')).toBe('November 2026');
  });

  it('masks identity and bank numbers to the last four characters', () => {
    expect(maskIdentifier('1234 5678 9012')).toBe('XXXXXXXX9012');
    expect(maskIdentifier('')).toBe('-');
    expect(maskIdentifier('123')).toBe('123');
  });

  it('keeps text drawable in the standard fonts and fits it to a width', () => {
    expect(toPdfText('Sénéchal – ₹ 100')).toBe('Sénéchal - Rs. 100');
    expect(toPdfText('Name 名')).toBe('Name ?');
    const fitted = fitText('A very long designation that cannot possibly fit', 80, 9, 'bold');
    expect(textWidth(fitted.text, fitted.size, 'bold')).toBeLessThanOrEqual(80);
    expect(fitted.text.endsWith('...')).toBe(true);
  });
});

describe('salary slip content', () => {
  it('breaks a manually entered gross into Basic 80%, HRA 12% and Allowance 8%', () => {
    expect(earningLines(record)).toEqual([
      { label: 'Basic Salary (80%)', amount: 16000 },
      { label: 'HRA (12%)', amount: 2400 },
      { label: 'Allowance (8%)', amount: 1600 }
    ]);
  });

  it('uses the split stored on the record, so later changes to the split do not alter old slips', () => {
    const stored = [{ field: 'basicSalary', label: 'Basic Salary', percent: 50, amount: 10000 }, { field: 'hra', label: 'HRA', percent: 50, amount: 10000 }];
    expect(earningLines({ ...record, salarySnapshot: { ...record.salarySnapshot, earningsBreakup: stored } })).toEqual([
      { label: 'Basic Salary (50%)', amount: 10000 },
      { label: 'HRA (50%)', amount: 10000 }
    ]);
  });

  it('lists an extra allowance on its own line, after the split of the monthly salary', () => {
    const withExtra = { ...record, grossEarnings: 16000, salarySnapshot: { monthlyGrossSalary: 14000, extraAllowance: 2000, extraAllowanceLabel: 'Performance incentive' } };
    expect(earningLines(withExtra)).toEqual([
      { label: 'Basic Salary (80%)', amount: 11200 },
      { label: 'HRA (12%)', amount: 1680 },
      { label: 'Allowance (8%)', amount: 1120 },
      { label: 'Performance incentive', amount: 2000 }
    ]);
    const pdf = salarySlipPdf(withExtra).toString('latin1');
    expect(pdf).toContain('(Performance incentive)');
  });

  it('still lists the components of older payroll generated from a salary structure', () => {
    const structured = { ...record, grossEarnings: 20000, salarySnapshot: { basicSalary: 12000, hra: 5000, otherAllowances: 3000 } };
    expect(earningLines(structured)).toEqual([
      { label: 'Basic Salary', amount: 12000 },
      { label: 'HRA', amount: 5000 },
      { label: 'Other Allowance', amount: 3000 }
    ]);
  });

  it('lists LOP with its day count among the deductions', () => {
    const lines = deductionLines(record);
    expect(lines.at(-1)).toEqual({ label: 'Loss of Pay (5.5 days)', amount: 3666.69 });
    expect(lines.reduce((sum, line) => sum + line.amount, 0)).toBeCloseTo(record.grossEarnings - record.netSalary, 2);
  });

  it('produces a well-formed single-page PDF with a valid cross-reference table', () => {
    const pdf = salarySlipPdf(record, { now: new Date('2026-12-08T07:30:00Z') });
    const text = pdf.toString('latin1');
    expect(text.startsWith('%PDF-1.4')).toBe(true);
    expect(text.trimEnd().endsWith('%%EOF')).toBe(true);
    expect(text).toContain('/MediaBox [0 0 595.28 841.89]');
    expect(text).toContain('(Indian Rupees Fifteen Thousand Five Hundred Eighty Two and Thirty One Paise Only)');
    const startxref = Number(/startxref\n(\d+)/.exec(text)![1]);
    expect(text.slice(startxref, startxref + 4)).toBe('xref');
    const offsets = [...text.slice(startxref).matchAll(/^(\d{10}) 00000 n $/gm)].map(match => Number(match[1]));
    offsets.forEach((offset, i) => expect(text.slice(offset, offset + `${i + 1} 0 obj`.length)).toBe(`${i + 1} 0 obj`));
  });

  it('renders records with missing fields without throwing', () => {
    expect(() => salarySlipPdf({ employeeId: 'AE0001', period: '2026-11' })).not.toThrow();
  });
});
