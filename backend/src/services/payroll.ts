export type SalaryValues = {
  basicSalary: number; hra: number; otherAllowances: number; bonus: number; overtime: number; otherEarnings: number;
  pf: number; professionalTax: number; tds: number; otherDeductions: number;
  totalCalendarDays?: number; lopDays?: number;
  monthlyGrossSalary?: number; manualLopDays?: number;
  /** One-off extra payment for the month: added to gross earnings, paid in full (LOP does not reduce it). */
  extraAllowance?: number;
};

export const roundMoney = (value: number) => Math.round((value + Number.EPSILON) * 100) / 100;
export function calculatePayroll(raw: SalaryValues) {
  // Missing components count as zero (never NaN).
  const num = (value: unknown) => { const n = Number(value ?? 0); return Number.isFinite(n) ? n : 0; };
  const input = { ...raw, basicSalary: num(raw.basicSalary), hra: num(raw.hra), otherAllowances: num(raw.otherAllowances), bonus: num(raw.bonus), overtime: num(raw.overtime), otherEarnings: num(raw.otherEarnings), pf: num(raw.pf), professionalTax: num(raw.professionalTax), tds: num(raw.tds), otherDeductions: num(raw.otherDeductions) };
  const basicSalary = roundMoney(input.basicSalary);
  const allowances = roundMoney(input.hra + input.otherAllowances + input.overtime);
  const bonus = roundMoney(input.bonus);
  const otherEarnings = roundMoney(input.otherEarnings);
  const configuredGross = roundMoney(basicSalary + allowances + bonus + otherEarnings);
  const baseGross = input.monthlyGrossSalary !== undefined ? roundMoney(Math.max(0, input.monthlyGrossSalary)) : configuredGross;
  const extraAllowance = roundMoney(Math.max(0, num(raw.extraAllowance)));
  const grossEarnings = roundMoney(baseGross + extraAllowance);
  const extra = extraAllowance ? { extraAllowance } : {};
  const pf = roundMoney(input.pf); const professionalTax = roundMoney(input.professionalTax); const tds = roundMoney(input.tds); const otherDeductions = roundMoney(input.otherDeductions);
  const totalDeductions = roundMoney(pf + professionalTax + tds + otherDeductions);
  const hasAttendance = input.totalCalendarDays !== undefined || input.lopDays !== undefined;
  if (!hasAttendance) return { basicSalary, allowances, bonus, otherEarnings, grossEarnings, ...extra, pf, professionalTax, tds, otherDeductions, totalDeductions, netSalary: roundMoney(grossEarnings - totalDeductions) };
  const totalCalendarDays = Math.max(1, Math.trunc(input.totalCalendarDays || 0));
  const lopDays = roundMoney(Math.max(0, input.manualLopDays ?? input.lopDays ?? 0));
  // The day rate comes from the monthly salary only: an extra allowance is not pro-rated.
  const dailySalary = roundMoney(baseGross / totalCalendarDays);
  const lopDeduction = roundMoney(dailySalary * lopDays);
  return { basicSalary, allowances, bonus, otherEarnings, grossEarnings, ...extra, pf, professionalTax, tds, otherDeductions, totalDeductions, totalCalendarDays, lopDays, dailySalary, lopDeduction, netSalary: roundMoney(grossEarnings - totalDeductions - lopDeduction) };
}

/**
 * How the monthly gross salary is broken up on the salary slip.
 * The percentages must add up to 100. Change them here only: the split used is
 * stored on each payroll record when it is generated, so changing it later does
 * not alter slips that already exist.
 */
export const EARNINGS_SPLIT = [
  { field: 'basicSalary', label: 'Basic Salary', percent: 80 },
  { field: 'hra', label: 'HRA', percent: 12 },
  { field: 'otherAllowances', label: 'Allowance', percent: 8 }
] as const;

export type EarningsBreakup = { field: string; label: string; percent: number; amount: number }[];

/**
 * Split a gross amount by EARNINGS_SPLIT. Each line is rounded to paise and the
 * last line takes the rounding remainder, so the lines always add up to the gross exactly.
 */
export function splitGross(gross: number, split: readonly { field: string; label: string; percent: number }[] = EARNINGS_SPLIT): EarningsBreakup {
  const total = roundMoney(Math.max(0, Number(gross) || 0));
  let allocated = 0;
  return split.map((line, index) => {
    const amount = index === split.length - 1 ? roundMoney(total - allocated) : roundMoney((total * line.percent) / 100);
    allocated = roundMoney(allocated + amount);
    return { field: line.field, label: line.label, percent: line.percent, amount };
  });
}

/** Record fields that mirror the breakup, so stored payroll data matches the slip. */
export function breakupFields(breakup: EarningsBreakup) {
  const amount = (field: string) => breakup.find(line => line.field === field)?.amount ?? 0;
  return { basicSalary: amount('basicSalary'), allowances: roundMoney(amount('hra') + amount('otherAllowances')) };
}

/**
 * Present days to show once LOP has been set by hand.
 *
 * Every LOP day removed is a day counted as present, and every LOP day added is
 * one fewer, so Present + Paid leave + LOP stays in line with Working days.
 * Starts from the present days that matched `baseLopDays`, and never goes below
 * 0 or above working days minus paid leave. Without an override it returns the
 * attendance figure unchanged (late-mark LOP does not reduce days present).
 */
export function presentDaysAfterLop(input: { presentDays: number; baseLopDays: number; lopDays: number; workingDays: number; paidLeaveDays?: number }) {
  const present = Number(input.presentDays) || 0;
  const base = Number(input.baseLopDays) || 0;
  const lop = Number(input.lopDays) || 0;
  if (lop === base) return present;
  const ceiling = Math.max(0, (Number(input.workingDays) || 0) - (Number(input.paidLeaveDays) || 0));
  return Math.min(ceiling, Math.max(0, roundMoney(present + base - lop)));
}
