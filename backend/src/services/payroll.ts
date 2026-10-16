import { readFileSync } from 'node:fs';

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
const money = (currency: string, value: number) => `${currency} ${Number(value || 0).toFixed(2)}`;
const monthLabel = (period: string) => { const [year, month] = period.split('-'); return `${new Date(Number(year), Number(month) - 1, 1).toLocaleString('en-US', { month: 'long' })} ${year}`; };
const readAsset = (name: string) => { try { return readFileSync(new URL(`../../assets/${name}`, import.meta.url)); } catch { return readFileSync(new URL(`../../../assets/${name}`, import.meta.url)); } };

export function salarySlipPdf(data: any) {
  const currency = data.currency || 'INR'; const name = data.employeeSnapshot?.name || data.employeeId || '-';
  const period = monthLabel(data.period); const content: string[] = [];
  const headerImage = readAsset('format-header.jpg');
  const signatureImage = readAsset('format-22.jpg');
  const trademarkImage = readAsset('format-24.jpg');
  const text = (value: string, x: number, y: number, size = 10, bold = false) => content.push(`BT /${bold ? 'F2' : 'F1'} ${size} Tf ${x} ${y} Td (${pdfEscape(value)}) Tj ET`);
  const line = (x1: number, y1: number, x2: number, y2: number, width = 0.6) => content.push(`${width} w ${x1} ${y1} m ${x2} ${y2} l S`);
  const rect = (x: number, y: number, w: number, h: number, fill = false) => content.push(`${fill ? '0.93 g' : '0.25 G'} ${x} ${y} ${w} ${h} re ${fill ? 'f' : 'S'} 0 g 0 G`);
  const right = (value: string, x: number, y: number, size = 10, bold = false) => text(value, x - value.length * size * 0.48, y, size, bold);
  content.push('q 502 0 0 133 55 700 cm /Img1 Do Q');
  text(`Salary Slip (${period})`, 226, 680, 15, true); text(`Reference: ${data.salarySlipReference || '-'}`, 55, 655, 9); right(`Generated: ${new Date(data.generatedAt || Date.now()).toISOString().slice(0, 10)}`, 557, 655, 9);
  rect(55, 510, 502, 92); rect(55, 579, 502, 23, true); text('Employee Details', 264, 586, 11, true);
  const details = [['Associate Code', data.employeeId || '-'], ['Employee Name', name], ['Designation', data.employeeSnapshot?.designation || '-'], ['Department', data.employeeSnapshot?.department || '-'], ['Location', data.employeeSnapshot?.location || '-'], ['Gender', data.employeeSnapshot?.gender || '-'], ['Joining Date', data.employeeSnapshot?.joiningDate || '-'], ['Days Worked', String(data.daysWorked ?? '-')]];
  details.forEach(([label, value], index) => { const col = index % 2; const row = Math.floor(index / 2); const x = 65 + col * 250; const y = 560 - row * 22; text(label, x, y, 9); text(String(value), x + 100, y, 9, true); if (col === 0) line(55, y - 7, 557, y - 7, 0.25); });
  const earnings = [['Basic Salary', data.basicSalary], ['Allowances', data.allowances], ['Bonus', data.bonus], ['Overtime', data.salarySnapshot?.overtime ?? 0], ['Other Earnings', data.otherEarnings]];
  rect(55, 235, 502, 244); rect(55, 456, 502, 23, true); text('Earnings', 288, 463, 11, true); text('Component', 70, 445, 9, true); right('Actual', 375, 445, 9, true); right('Paid', 455, 445, 9, true); right('Arrears', 540, 445, 9, true);
  earnings.forEach(([label, value], index) => { const y = 423 - index * 29; text(String(label), 70, y, 9); right(money(currency, Number(value)), 375, y, 9); right(money(currency, Number(value)), 455, y, 9); right(money(currency, 0), 540, y, 9); line(55, y - 8, 557, y - 8, 0.25); });
  text('Gross Earnings', 70, 265, 10, true); right(money(currency, data.grossEarnings), 540, 265, 10, true);
  const deductions = [['PF', data.pf], ['Professional Tax', data.professionalTax], ['TDS', data.tds], ['Other Deductions', data.otherDeductions]];
  rect(55, 55, 502, 150); rect(55, 182, 502, 23, true); text('Deductions', 282, 189, 11, true); text('Component', 70, 171, 9, true); right('Actual', 455, 171, 9, true);
  deductions.forEach(([label, value], index) => { const y = 149 - index * 23; text(String(label), 70, y, 9); right(money(currency, Number(value)), 455, y, 9); line(55, y - 8, 557, y - 8, 0.25); });
  text('Total Deductions', 70, 63, 10, true); right(money(currency, data.totalDeductions), 455, 63, 10, true); rect(55, 18, 502, 32, true); text('NET SALARY', 70, 29, 12, true); right(money(currency, data.netSalary), 540, 29, 12, true);
  content.push('q 42 0 0 45 500 52 cm /Img2 Do Q');
  content.push('q 18 0 0 18 535 684 cm /Img3 Do Q');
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
