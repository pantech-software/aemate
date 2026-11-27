import { useEffect, useState } from 'react';
import { SearchSelect, employeeOptions } from '../SearchSelect';
import { api, type Session } from '../session';
import { businessDate, formatMonth } from '../dates';
import { Notice, PageHeader, Shell } from '../Shell';

export default function AdminReports({ session }: { session: Session }) {
  const [employees, setEmployees] = useState<any[]>([]);
  const [employeeId, setEmployeeId] = useState('');
  const [year, setYear] = useState(businessDate().slice(0, 4));
  const [report, setReport] = useState<any>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  useEffect(() => { void api('/admin/employees', {}, session).then(rows => { setEmployees(rows); if (rows[0]) setEmployeeId(rows[0].employeeId); }).catch(e => setError(e.message)); }, []);
  useEffect(() => {
    if (!employeeId || !/^\d{4}$/.test(year)) return;
    setLoading(true); setError('');
    void api(`/admin/reports/yearly?employeeId=${encodeURIComponent(employeeId)}&year=${year}`, {}, session).then(setReport).catch(e => { setError(e.message); setReport(null); }).finally(() => setLoading(false));
  }, [employeeId, year]);
  const currentYear = Number(businessDate().slice(0, 4));
  const totals = (report?.months ?? []).reduce((acc: any, month: any) => ({ present: acc.present + month.present, late: acc.late + month.late, hours: acc.hours + month.hours }), { present: 0, late: 0, hours: 0 });
  return <Shell title="Yearly report" session={session}>
    <PageHeader eyebrow="REPORTS" title="Yearly attendance" subtitle="Month-by-month totals for one employee. For daily detail and CSV export, use Attendance." />
    <div className="card">
      <div className="toolbar">
        <label className="grow">Employee<SearchSelect label="Employee" value={employeeId} onChange={setEmployeeId} placeholder="Select employee" searchPlaceholder="Search name or ID" options={employeeOptions(employees)} /></label>
        <label>Year<SearchSelect label="Year" value={year} onChange={setYear} options={Array.from({ length: 5 }, (_, index) => String(currentYear - index)).map(value => ({ value, label: value }))} /></label>
      </div>
      <Notice kind="error">{error}</Notice>
      <div className="metric-grid">
        <div><span>Days present</span><strong>{report ? totals.present : '--'}</strong></div>
        <div><span>Late marks</span><strong>{report ? totals.late : '--'}</strong></div>
        <div><span>Hours worked</span><strong>{report ? totals.hours : '--'}</strong></div>
      </div>
      <div className="table-wrap"><table className="responsive-table"><thead><tr><th>Month</th><th>Days present</th><th>Late</th><th>Hours</th></tr></thead><tbody>
        {loading ? <tr><td colSpan={4}>Loading…</td></tr> : report ? report.months.map((month: any) => <tr key={month.month}>
          <td data-label="Month">{formatMonth(month.month)}</td><td data-label="Days present">{month.present}</td><td data-label="Late">{month.late}</td><td data-label="Hours">{month.hours}</td>
        </tr>) : <tr><td colSpan={4}>Select an employee.</td></tr>}
      </tbody></table></div>
    </div>
  </Shell>;
}
