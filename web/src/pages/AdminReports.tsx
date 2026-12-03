import { useEffect, useState } from 'react';
import { SearchSelect, employeeOptions } from '../SearchSelect';
import { api, readCached, type Session } from '../session';
import { businessDate, formatMonth } from '../dates';
import { Notice, PageHeader, Shell } from '../Shell';

export default function AdminReports({ session }: { session: Session }) {
  const [employees, setEmployees] = useState<any[]>(() => readCached('/admin/employees') ?? []);
  const [employeeId, setEmployeeId] = useState<string>(() => employees[0]?.employeeId ?? '');
  const [year, setYear] = useState(businessDate().slice(0, 4));
  const yearlyPath = (id: string, forYear: string) => `/admin/reports/yearly?employeeId=${encodeURIComponent(id)}&year=${forYear}`;
  const [report, setReport] = useState<any>(() => employeeId ? readCached(yearlyPath(employeeId, year)) ?? null : null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  useEffect(() => { void api('/admin/employees', {}, session).then(rows => { setEmployees(rows); if (rows[0]) setEmployeeId(current => current || rows[0].employeeId); }).catch(e => setError(e.message)); }, []);
  useEffect(() => {
    if (!employeeId || !/^\d{4}$/.test(year)) return;
    setError('');
    const seen = readCached(yearlyPath(employeeId, year));
    if (seen !== undefined) { setReport(seen); setLoading(false); } else setLoading(true);
    void api(yearlyPath(employeeId, year), {}, session).then(setReport).catch(e => { setError(e.message); setReport(null); }).finally(() => setLoading(false));
  }, [employeeId, year]);
  const currentYear = Number(businessDate().slice(0, 4));
  const currentMonth = businessDate().slice(0, 7);
  // Months before the employee's data starts and future months are not listed or counted.
  const months = (report?.months ?? []).filter((month: any) => !month.noData && month.month <= currentMonth).slice().reverse();
  const totals = months.reduce((acc: any, month: any) => ({ present: acc.present + month.present, absent: acc.absent + (month.absent ?? 0), late: acc.late + month.late, halfDays: acc.halfDays + (month.halfDays ?? 0), lop: acc.lop + (month.lopDays ?? 0), hours: acc.hours + month.hours }), { present: 0, absent: 0, late: 0, halfDays: 0, lop: 0, hours: 0 });
  const best = Math.max(26, ...months.map((month: any) => month.present + (month.lopDays ?? 0)));
  const selected = employees.find(employee => employee.employeeId === employeeId);
  return <Shell title="Yearly report" session={session}>
    <PageHeader eyebrow="REPORTS" title="Yearly attendance" subtitle="Month-by-month totals for one employee. For daily detail and CSV export, use Attendance." />
    <div className="card">
      <div className="toolbar">
        <label className="grow">Employee<SearchSelect label="Employee" value={employeeId} onChange={setEmployeeId} placeholder="Select employee" searchPlaceholder="Search name or ID" options={employeeOptions(employees)} /></label>
        <label>Year<SearchSelect label="Year" value={year} onChange={setYear} options={Array.from({ length: 5 }, (_, index) => String(currentYear - index)).map(value => ({ value, label: value }))} /></label>
      </div>
      <Notice kind="error">{error}</Notice>
      <div className="metric-grid metric-grid-6">
        <div><span>Present</span><strong className={totals.present ? 'good' : ''}>{report ? totals.present : '--'}</strong></div>
        <div><span>Absent</span><strong className={totals.absent ? 'bad' : ''}>{report ? totals.absent : '--'}</strong></div>
        <div><span>Late marks</span><strong className={totals.late ? 'warn-text' : ''}>{report ? totals.late : '--'}</strong></div>
        <div><span>Half days</span><strong className={totals.halfDays ? 'warn-text' : ''}>{report ? totals.halfDays : '--'}</strong></div>
        <div><span>LOP days</span><strong className={totals.lop ? 'bad' : ''}>{report ? totals.lop : '--'}</strong></div>
        <div><span>Hours worked</span><strong>{report ? totals.hours : '--'}</strong></div>
      </div>
    </div>
    <div className="card">
      <div className="card-head"><h2>{selected ? `${selected.name} · ${year}` : `Months in ${year}`}</h2>{report && months.length > 0 && <span className="muted">From {formatMonth(months.at(-1).month)}</span>}</div>
      {loading ? <p className="muted">Loading…</p> : !report ? <p className="muted">Select an employee.</p> : !months.length ? <p className="muted">No attendance data for {year}{report.startMonth > `${year}-12` ? ` — records start in ${formatMonth(report.startMonth)}` : ''}.</p> : <ul className="year-list">{months.map((month: any) => {
        const empty = !month.present && !month.late && !month.halfDays && !month.lopDays && !month.hours;
        return <li key={month.month} className={empty ? 'empty-month' : ''}>
          <div className="year-month"><strong>{formatMonth(month.month)}</strong>{empty ? <span className="muted">No attendance</span> : <span className="muted">{month.hours} h worked</span>}</div>
          {!empty && <>
            <div className="year-bar" aria-hidden="true"><span className="present" style={{ width: `${(month.present / best) * 100}%` }} /><span className="lop" style={{ width: `${((month.lopDays ?? 0) / best) * 100}%` }} /></div>
            <div className="year-stats">
              <span><strong>{month.present}</strong> present</span>
              <span className={month.late ? 'warn-text' : 'muted'}><strong>{month.late}</strong> late</span>
              <span className={month.halfDays ? 'warn-text' : 'muted'}><strong>{month.halfDays ?? 0}</strong> half day{month.halfDays === 1 ? '' : 's'}</span>
              <span className={month.lopDays ? 'bad' : 'muted'}><strong>{month.lopDays ?? 0}</strong> LOP</span>
            </div>
          </>}
        </li>;
      })}</ul>}
    </div>
  </Shell>;
}
