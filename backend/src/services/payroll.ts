export type SalaryValues = {
  basicSalary: number; hra: number; otherAllowances: number; bonus: number; overtime: number; otherEarnings: number;
  pf: number; professionalTax: number; tds: number; otherDeductions: number;
};

export const roundMoney = (value: number) => Math.round((value + Number.EPSILON) * 100) / 100;
export function calculatePayroll(input: SalaryValues) {
  const basicSalary = roundMoney(input.basicSalary);
  const allowances = roundMoney(input.hra + input.otherAllowances + input.overtime);
  const bonus = roundMoney(input.bonus);
  const otherEarnings = roundMoney(input.otherEarnings);
  const grossEarnings = roundMoney(basicSalary + allowances + bonus + otherEarnings);
  const pf = roundMoney(input.pf); const professionalTax = roundMoney(input.professionalTax); const tds = roundMoney(input.tds); const otherDeductions = roundMoney(input.otherDeductions);
  const totalDeductions = roundMoney(pf + professionalTax + tds + otherDeductions);
  return { basicSalary, allowances, bonus, otherEarnings, grossEarnings, pf, professionalTax, tds, otherDeductions, totalDeductions, netSalary: roundMoney(grossEarnings - totalDeductions) };
}

const pdfEscape = (value: string) => value.replace(/\\/g, '\\\\').replace(/[()]/g, match => `\\${match}`).replace(/[^\x20-\x7E]/g, '');
export function salarySlipPdf(data: any) {
  const lines = [
    'AE Global | Salary Slip', `Reference: ${data.salarySlipReference}`, `Period: ${data.period}`, `Generated: ${new Date(data.generatedAt || Date.now()).toISOString().slice(0, 10)}`,
    `Employee: ${data.employeeSnapshot?.name || data.employeeId} (${data.employeeId})`, `Designation: ${data.employeeSnapshot?.designation || '-'}`, `Department: ${data.employeeSnapshot?.department || '-'}`,
    `Basic salary: ${data.currency} ${data.basicSalary.toFixed(2)}`, `Allowances: ${data.currency} ${data.allowances.toFixed(2)}`, `Bonus: ${data.currency} ${data.bonus.toFixed(2)}`, `Other earnings: ${data.currency} ${data.otherEarnings.toFixed(2)}`,
    `Gross earnings: ${data.currency} ${data.grossEarnings.toFixed(2)}`, `PF: ${data.currency} ${data.pf.toFixed(2)}`, `Professional tax: ${data.currency} ${data.professionalTax.toFixed(2)}`, `TDS: ${data.currency} ${data.tds.toFixed(2)}`, `Other deductions: ${data.currency} ${data.otherDeductions.toFixed(2)}`, `Total deductions: ${data.currency} ${data.totalDeductions.toFixed(2)}`, `NET SALARY: ${data.currency} ${data.netSalary.toFixed(2)}`, 'This document is a salary slip, not proof of payment.'
  ];
  const stream = ['BT', '/F1 11 Tf', '50 790 Td', ...lines.flatMap((line, index) => [index ? '0 -24 Td' : '', `(${pdfEscape(line)}) Tj`]), 'ET'].filter(Boolean).join('\n');
  const objects = [`1 0 obj<< /Type /Catalog /Pages 2 0 R >>endobj`, `2 0 obj<< /Type /Pages /Kids [3 0 R] /Count 1 >>endobj`, `3 0 obj<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 842] /Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R >>endobj`, `4 0 obj<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>endobj`, `5 0 obj<< /Length ${Buffer.byteLength(stream)} >>stream\n${stream}\nendstream endobj`];
  let pdf = '%PDF-1.4\n'; const offsets: number[] = [0]; for (const object of objects) { offsets.push(Buffer.byteLength(pdf)); pdf += `${object}\n`; }
  const xref = Buffer.byteLength(pdf); pdf += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`; for (let i = 1; i < offsets.length; i++) pdf += `${String(offsets[i]).padStart(10, '0')} 00000 n \n`; pdf += `trailer<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF`;
  return Buffer.from(pdf, 'utf8');
}
