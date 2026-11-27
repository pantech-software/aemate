import { readFileSync } from 'node:fs';

export type SalaryValues = {
  basicSalary: number; hra: number; otherAllowances: number; bonus: number; overtime: number; otherEarnings: number;
  pf: number; professionalTax: number; tds: number; otherDeductions: number;
  totalCalendarDays?: number; lopDays?: number;
  monthlyGrossSalary?: number; manualLopDays?: number;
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
  const grossEarnings = input.monthlyGrossSalary !== undefined ? roundMoney(Math.max(0, input.monthlyGrossSalary)) : configuredGross;
  const pf = roundMoney(input.pf); const professionalTax = roundMoney(input.professionalTax); const tds = roundMoney(input.tds); const otherDeductions = roundMoney(input.otherDeductions);
  const totalDeductions = roundMoney(pf + professionalTax + tds + otherDeductions);
  const hasAttendance = input.totalCalendarDays !== undefined || input.lopDays !== undefined;
  if (!hasAttendance) return { basicSalary, allowances, bonus, otherEarnings, grossEarnings, pf, professionalTax, tds, otherDeductions, totalDeductions, netSalary: roundMoney(grossEarnings - totalDeductions) };
  const totalCalendarDays = Math.max(1, Math.trunc(input.totalCalendarDays || 0));
  const lopDays = roundMoney(Math.max(0, input.manualLopDays ?? input.lopDays ?? 0));
  const dailySalary = roundMoney(grossEarnings / totalCalendarDays);
  const lopDeduction = roundMoney(dailySalary * lopDays);
  return { basicSalary, allowances, bonus, otherEarnings, grossEarnings, pf, professionalTax, tds, otherDeductions, totalDeductions, totalCalendarDays, lopDays, dailySalary, lopDeduction, netSalary: roundMoney(grossEarnings - totalDeductions - lopDeduction) };
}

const pdfEscape = (value: string) => value.replace(/\\/g, '\\\\').replace(/[()]/g, match => `\\${match}`).replace(/[^\x20-\x7E]/g, '');
const money = (currency: string, value: number) => `${currency} ${Number(value || 0).toFixed(2)}`;
const monthLabel = (period: string) => { const [year, month] = period.split('-'); return `${new Date(Number(year), Number(month) - 1, 1).toLocaleString('en-US', { month: 'long' })} ${year}`; };
const readAsset = (name: string) => { try { return readFileSync(new URL(`../../assets/${name}`, import.meta.url)); } catch { return readFileSync(new URL(`../../../assets/${name}`, import.meta.url)); } };

export function salarySlipPdf(data: any) {
  const currency = data.currency || 'INR'; const name = data.employeeSnapshot?.name || data.employeeId || '-'; const period = monthLabel(data.period); const content: string[] = [];
  const headerImage = readAsset('format-header.jpg'); const signatureImage = readAsset('format-22.jpg'); const trademarkImage = readAsset('format-24.jpg');
  const text = (value: string, x: number, y: number, size = 10, bold = false) => content.push(`BT /${bold ? 'F2' : 'F1'} ${size} Tf ${x} ${y} Td (${pdfEscape(value)}) Tj ET`);
  const line = (x1: number, y1: number, x2: number, y2: number, width = 0.55) => content.push(`${width} w ${x1} ${y1} m ${x2} ${y2} l S`);
  const rect = (x: number, y: number, w: number, h: number, fill = false) => content.push(`${fill ? '0.93 g' : '0.15 G'} ${x} ${y} ${w} ${h} re ${fill ? 'f' : 'S'} 0 g 0 G`);
  const centered = (value: string, y: number, size = 10, bold = false) => text(value, 306 - value.length * size * 0.25, y, size, bold);
  const right = (value: string, x: number, y: number, size = 9, bold = false) => text(value, x - value.length * size * 0.48, y, size, bold);
  const cellText = (value: string, x: number, y: number, width: number, size = 8.5, bold = false) => text(value, x + (width - value.length * size * 0.48) / 2, y, size, bold);
  const table = (x: number, y: number, widths: number[], rowHeights: number[], values: string[][], boldRows = new Set<number>()) => {
    const total = widths.reduce((sum, width) => sum + width, 0); const height = rowHeights.reduce((sum, row) => sum + row, 0); rect(x, y, total, height);
    let yy = y + height;
    rowHeights.forEach((rowHeight, rowIndex) => { yy -= rowHeight; if (rowIndex) line(x, yy, x + total, yy); let xx = x; values[rowIndex]?.forEach((value, colIndex) => { if (colIndex) line(xx, yy, xx, yy + rowHeight); cellText(value, xx, yy + rowHeight / 2 - 3, widths[colIndex], 8.4, boldRows.has(rowIndex)); xx += widths[colIndex]; }); });
  };
  content.push('q 502 0 0 133 55 700 cm /Img1 Do Q');
  centered('Abroad Eduversity Global Group', 685, 11, true); centered(`Salary Slip ${period}`, 670, 10, true);
  const details = [['Associate Code', data.employeeId || '-', 'Employee Name', name], ['Designation', data.employeeSnapshot?.designation || '-', 'Department', data.employeeSnapshot?.department || '-'], ['Calendar Days', String(data.totalCalendarDays ?? '-'), 'Weekly Off / Holidays', `${data.weeklyOffDays ?? 0} / ${data.holidayDays ?? 0}`], ['Working / Present', `${data.workingDays ?? '-'} / ${data.presentDays ?? '-'}`, 'Paid / Unpaid Leave', `${data.paidLeaveDays ?? 0} / ${data.unpaidLeaveDays ?? 0}`], ['LOP Days', String(data.lopDays ?? data.lop ?? 0), 'Daily Salary', money(currency, data.dailySalary)], ['Bank Account No.', data.bankAccountNo || '-', 'Aadhaar No.', data.aadhaarNo || '-']];
  table(55, 523, [145, 106, 145, 106], [18, 18, 18, 18, 18, 18], details, new Set([0, 1, 2, 3, 4, 5]));
  rect(55, 649, 502, 22, true); centered('Employee Details', 656, 10, true); rect(55, 627, 502, 22, true); centered('ABROAD EDUVERSITY GLOBAL GROUP BY VEDVYOM OVERSEAS SOLUTIONS PRIVATE LIMITED', 634, 8.2, true);
  const earnings = [['Basic Salary', money(currency, data.basicSalary), money(currency, data.basicSalary), money(currency, 0)], ['HRA Allowance', money(currency, data.salarySnapshot?.hra), money(currency, data.salarySnapshot?.hra), money(currency, 0)], ['Other Allowance', money(currency, data.salarySnapshot?.otherAllowances), money(currency, data.salarySnapshot?.otherAllowances), money(currency, 0)], ['Bonus / Overtime', money(currency, Number(data.bonus || 0) + Number(data.salarySnapshot?.overtime || 0)), money(currency, Number(data.bonus || 0) + Number(data.salarySnapshot?.overtime || 0)), money(currency, 0)], ['Gross Earnings', money(currency, data.grossEarnings), money(currency, data.grossEarnings), money(currency, 0)], ['Professional Tax Deduction', money(currency, data.professionalTax), money(currency, data.professionalTax), money(currency, 0)], ['Net Salary Received', money(currency, data.netSalary), money(currency, data.netSalary), money(currency, 0)]];
  rect(55, 315, 502, 190); rect(55, 483, 502, 22, true); centered('Earnings', 490, 10, true); table(55, 315, [250, 84, 84, 84], [22, 22, 22, 22, 22, 22, 22, 22], [['Component', 'Actual', 'Paid', 'Arrears'], ...earnings], new Set([0, 5, 6, 7]));
  const deductions = [['PF', money(currency, data.pf), '', ''], ['Professional Tax', money(currency, data.professionalTax), '', ''], ['TDS', money(currency, data.tds), '', ''], ['Other Deductions', money(currency, data.otherDeductions), '', ''], ['LOP Deduction', money(currency, data.lopDeduction), '', ''], ['Total Deductions', money(currency, Number(data.totalDeductions || 0) + Number(data.lopDeduction || 0)), '', '']]; rect(55, 157, 502, 136); rect(55, 271, 502, 22, true); centered('Deductions', 278, 10, true); table(55, 157, [250, 84, 84, 84], [22, 19, 19, 19, 19, 19, 19], [['Component', 'Amount', '', ''], ...deductions], new Set([0, 1, 2, 3, 4, 5, 6]));
  rect(55, 135, 502, 32, true); text('Net Salary Credited', 70, 147, 10, true); right(money(currency, data.netSalary), 540, 147, 10, true); text('Amount in Words: ________________________________', 70, 119, 9, true); centered('This salary slip is not valid if this has no authorized signature for validation', 96, 8.5, true);
  content.push('q 48 0 0 28 282 45 cm /Img2 Do Q'); text(new Date().toLocaleDateString('en-GB'), 293, 32, 9, true); centered('Signature and Date', 18, 9, true); content.push('q 18 0 0 18 535 684 cm /Img3 Do Q');
  const stream = content.join('\n');
  const objects: Buffer[] = [
    Buffer.from(`1 0 obj<< /Type /Catalog /Pages 2 0 R >>endobj`),
    Buffer.from(`2 0 obj<< /Type /Pages /Kids [3 0 R] /Count 1 >>endobj`),
    Buffer.from(`3 0 obj<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 842] /Resources << /Font << /F1 4 0 R /F2 5 0 R >> /XObject << /Img1 7 0 R /Img2 8 0 R /Img3 9 0 R >> >> /Contents 6 0 R >>endobj`),
    Buffer.from(`4 0 obj<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>endobj`),
    Buffer.from(`5 0 obj<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold >>endobj`),
    Buffer.from(`6 0 obj<< /Length ${Buffer.byteLength(stream)} >>stream\n${stream}\nendstream endobj`),
    Buffer.concat([Buffer.from(`7 0 obj<< /Type /XObject /Subtype /Image /Width 1722 /Height 455 /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${headerImage.length} >>stream\n`), headerImage, Buffer.from('\nendstream endobj')]),
    Buffer.concat([Buffer.from(`8 0 obj<< /Type /XObject /Subtype /Image /Width 262 /Height 143 /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${signatureImage.length} >>stream\n`), signatureImage, Buffer.from('\nendstream endobj')]),
    Buffer.concat([Buffer.from(`9 0 obj<< /Type /XObject /Subtype /Image /Width 127 /Height 124 /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${trademarkImage.length} >>stream\n`), trademarkImage, Buffer.from('\nendstream endobj')])
  ];
  const parts: Buffer[] = [Buffer.from('%PDF-1.4\n')]; const offsets: number[] = [0]; let length = parts[0].length;
  for (const object of objects) { offsets.push(length); const part = Buffer.concat([object, Buffer.from('\n')]); parts.push(part); length += part.length; }
  const xref = length; let trailer = `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  for (let i = 1; i < offsets.length; i++) trailer += `${String(offsets[i]).padStart(10, '0')} 00000 n \n`;
  trailer += `trailer<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF`;
  parts.push(Buffer.from(trailer)); return Buffer.concat(parts);
}
