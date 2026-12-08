// Renders sample salary slips with the production renderer so the layout can be
// reviewed without a database. Output goes to backend/demo-output/ (git-ignored).
//
//   npm run slip:demo            -> writes the PDFs and an index.html viewer
//   npm run slip:demo -- --serve -> also serves the viewer at http://localhost:4319

import { mkdirSync, writeFileSync, readFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { join, resolve } from 'node:path';
import { salarySlipPdf } from '../src/services/salarySlip.js';

const outDir = resolve(import.meta.dirname, '..', 'demo-output');
const now = new Date('2026-12-08T07:30:00Z');

const samples: Record<string, { title: string; record: any }> = {
  'manual-gross': {
    title: 'Manual gross with LOP (November 2026 case)',
    record: {
      employeeId: 'AE0131', period: '2026-11', currency: 'INR', salarySlipReference: 'SLIP-202611-AE0131', approvedAt: now,
      employeeSnapshot: { name: 'Rupam Das', designation: 'Full Stack Developer', department: 'IT' },
      salarySnapshot: { basicSalary: 0, hra: 10000, otherAllowances: 9999, bonus: 0, overtime: 0, otherEarnings: 0, monthlyGrossSalary: 20000 },
      grossEarnings: 20000, pf: 199, professionalTax: 152, tds: 300, otherDeductions: 100, totalDeductions: 751,
      totalCalendarDays: 30, weeklyOffDays: 5, holidayDays: 0, workingDays: 25, presentDays: 19.5, paidLeaveDays: 0, unpaidLeaveDays: 0,
      lopDays: 5.5, dailySalary: 666.67, lopDeduction: 3666.69, netSalary: 15582.31
    }
  },
  'full-structure': {
    title: 'Full salary structure, no LOP',
    record: {
      employeeId: 'AE0103', period: '2026-11', currency: 'INR', salarySlipReference: 'SLIP-202611-AE0103', publishedAt: now,
      employeeSnapshot: { name: 'Rahul Modak', designation: 'Senior Counsellor', department: 'Admissions' },
      salarySnapshot: { basicSalary: 30000, hra: 12000, otherAllowances: 8000, bonus: 5000, overtime: 2500, otherEarnings: 1905 },
      grossEarnings: 59405, pf: 1800, professionalTax: 200, tds: 2500, otherDeductions: 0, totalDeductions: 4500,
      totalCalendarDays: 30, weeklyOffDays: 4, holidayDays: 1, workingDays: 25, presentDays: 23, paidLeaveDays: 2, unpaidLeaveDays: 0,
      lopDays: 0, dailySalary: 1980.17, lopDeduction: 0, netSalary: 54905, bankAccountNo: '50100234567812', aadhaarNo: '1234 5678 9012'
    }
  },
  'long-values': {
    title: 'Edge case: long names, accents, large amounts',
    record: {
      employeeId: 'AE0199', period: '2026-11', currency: 'INR', salarySlipReference: 'SLIP-202611-AE0199',
      employeeSnapshot: { name: 'Anusuya Chakraborty-Bandyopadhyay Sénéchal', designation: 'Regional Head of International Admissions and Partnerships', department: 'Business Development & Strategy' },
      salarySnapshot: { basicSalary: 600000, hra: 240000, otherAllowances: 160000, bonus: 0, overtime: 0, otherEarnings: 0, monthlyGrossSalary: 1234567.89 },
      grossEarnings: 1234567.89, pf: 21600, professionalTax: 200, tds: 310000, otherDeductions: 1250.5, totalDeductions: 333050.5,
      totalCalendarDays: 31, weeklyOffDays: 5, holidayDays: 2, workingDays: 24, presentDays: 23, paidLeaveDays: 1, unpaidLeaveDays: 1,
      lopDays: 1, dailySalary: 39824.77, lopDeduction: 39824.77, netSalary: 861692.62
    }
  }
};

mkdirSync(outDir, { recursive: true });
samples['extra-allowance'] = {
  title: 'Monthly gross + extra allowance',
  record: {
    employeeId: 'AE0134', period: '2026-11', currency: 'INR', salarySlipReference: 'SLIP-202611-AE0134', publishedAt: now,
    employeeSnapshot: { name: 'Pratishtha Ojha', designation: 'University Relations Executive', department: 'Operation' },
    salarySnapshot: { monthlyGrossSalary: 14000, extraAllowance: 2500, extraAllowanceLabel: 'Performance incentive', earningsBreakup: [
      { field: 'basicSalary', label: 'Basic Salary', percent: 80, amount: 11200 }, { field: 'hra', label: 'HRA', percent: 12, amount: 1680 }, { field: 'otherAllowances', label: 'Allowance', percent: 8, amount: 1120 }] },
    grossEarnings: 16500, otherEarnings: 2500, pf: 199, professionalTax: 200, tds: 0, otherDeductions: 0, totalDeductions: 399,
    totalCalendarDays: 30, weeklyOffDays: 5, holidayDays: 0, workingDays: 25, presentDays: 24, paidLeaveDays: 0, unpaidLeaveDays: 0,
    lopDays: 1, dailySalary: 466.67, lopDeduction: 466.67, netSalary: 15634.33
  }
};
samples['draft-preview'] = { title: 'Draft preview (not yet approved)', record: { ...samples['manual-gross'].record, approvedAt: undefined, draft: true } };
for (const [file, sample] of Object.entries(samples)) writeFileSync(join(outDir, `${file}.pdf`), salarySlipPdf(sample.record, { now, draft: Boolean(sample.record.draft) }));

const tabs = Object.entries(samples).map(([file, s], i) => `<button data-src="${file}.pdf"${i ? '' : ' class="active"'}>${s.title}</button>`).join('');
writeFileSync(join(outDir, 'index.html'), `<!DOCTYPE html>
<html lang="en"><head><meta charset="utf-8"><title>Salary slip preview</title>
<style>
  body{margin:0;font-family:system-ui,sans-serif;background:#1f2430;color:#e8ebf2;display:flex;flex-direction:column;height:100vh}
  header{padding:12px 16px;display:flex;gap:8px;flex-wrap:wrap;align-items:center;border-bottom:1px solid #333a4a}
  h1{font-size:15px;margin:0 12px 0 0}
  button{background:#2b3244;color:#e8ebf2;border:1px solid #3d4660;border-radius:6px;padding:6px 10px;cursor:pointer;font-size:13px}
  button.active{background:#5b79d9;border-color:#5b79d9}
  a{color:#9fb4ff;font-size:13px;margin-left:auto}
  iframe{flex:1;border:0;background:#525659}
</style></head><body>
<header><h1>Salary slip preview</h1>${tabs}<a id="download" href="manual-gross.pdf" download>Download PDF</a></header>
<iframe id="viewer" src="manual-gross.pdf"></iframe>
<script>
  document.querySelectorAll('button').forEach(b => b.onclick = () => {
    document.querySelectorAll('button').forEach(x => x.classList.remove('active')); b.classList.add('active');
    document.getElementById('viewer').src = b.dataset.src; document.getElementById('download').href = b.dataset.src;
  });
</script></body></html>`);

console.log(`Wrote ${Object.keys(samples).length} sample slips to ${outDir}`);

if (process.argv.includes('--serve')) {
  const port = Number(process.env.SLIP_DEMO_PORT || 4319);
  createServer((req, res) => {
    const name = (req.url || '/').split('?')[0].replace(/^\/+/, '') || 'index.html';
    if (!/^[\w-]+\.(pdf|html)$/.test(name)) { res.writeHead(404).end(); return; }
    try {
      const body = readFileSync(join(outDir, name));
      res.writeHead(200, { 'Content-Type': name.endsWith('.pdf') ? 'application/pdf' : 'text/html; charset=utf-8' }).end(body);
    } catch { res.writeHead(404).end(); }
  }).listen(port, '127.0.0.1', () => console.log(`Preview: http://localhost:${port}`));
}
