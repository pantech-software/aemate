import React, { useEffect, useMemo, useState } from 'react';
import { DatePicker, DateTimePicker, MonthPicker } from '../DatePicker';
import { SearchSelect, employeeOptions } from '../SearchSelect';
import { api, downloadFile, type Session } from '../session';
import { businessDate, businessMonth, daysInMonth, formatDate, formatDuration, formatMonth, formatTime, istInputToIso, isoToIstInput } from '../dates';
import { Modal, Notice, PageHeader, Shell } from '../Shell';

const STATUSES = [['PRESENT', 'Present'], ['LATE', 'Late'], ['HALF_DAY', 'Half day'], ['EARLY_LEAVE', 'Early leave'], ['ON_LEAVE', 'On leave'], ['ABSENT', 'Absent'], ['INCOMPLETE', 'Incomplete']];
const statusTone = (status: string) => ['PRESENT'].includes(status) ? 'tag-good' : ['ABSENT', 'INCOMPLETE'].includes(status) ? 'tag-bad' : ['LATE', 'HALF_DAY', 'EARLY_LEAVE'].includes(status) ? 'tag-warn' : '';

export default function AdminAttendance({ session }: { session: Session }) {
  const [month, setMonth] = useState(businessMonth());
  const [day, setDay] = useState(businessDate());
  const [employeeId, setEmployeeId] = useState('ALL');
  const [employees, setEmployees] = useState<any[]>([]);
  const [statusFilter, setStatusFilter] = useState('');
  const [report, setReport] = useState<any>();
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');
  const [editing, setEditing] = useState<any>(null);
  const [saving, setSaving] = useState(false);
  const isSuperAdmin = session.role === 'SUPER_ADMIN';

  const load = async () => {
    if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(month)) return;
    setLoading(true); setError('');
    try { setReport(await api(`/admin/reports/monthly?employeeId=${encodeURIComponent(employeeId)}&month=${month}${day ? `&date=${day}` : ''}`, {}, session)); }
    catch (e) { setError((e as Error).message); setReport(undefined); }
    finally { setLoading(false); }
  };
  useEffect(() => { void api('/admin/employees', {}, session).then(rows => setEmployees(rows.filter((row: any) => row.status === 'ACTIVE'))).catch(e => setError(e.message)); }, []);
  useEffect(() => { void load(); }, [employeeId, month, day]);

  const rows = useMemo(() => (report?.rows ?? []).filter((row: any) => !statusFilter || row.status === statusFilter), [report, statusFilter]);
  const exportCsv = async () => {
    setError('');
    try { await downloadFile(`/admin/reports/monthly?employeeId=${encodeURIComponent(employeeId)}&month=${month}&format=csv`, `attendance-${month}-${employeeId.toLowerCase()}.csv`); }
    catch (e) { setError((e as Error).message); }
  };
  const beginCorrection = (row: any) => { setError(''); setEditing({ originalDate: row.date, date: row.date, employeeId: row.employeeId, employeeName: row.name, punchInAt: isoToIstInput(row.punchIn?.timestamp), punchOutAt: isoToIstInput(row.punchOut?.timestamp), status: '' }); };
  // Moving the record to another day keeps the clock times and moves them to that day.
  const moveDate = (date: string) => setEditing((current: any) => ({ ...current, date, punchInAt: current.punchInAt ? `${date}T${current.punchInAt.slice(11)}` : '', punchOutAt: current.punchOutAt && current.punchOutAt.slice(0, 10) === current.date ? `${date}T${current.punchOutAt.slice(11)}` : current.punchOutAt }));
  const saveCorrection = async (event: React.FormEvent) => {
    event.preventDefault(); setError(''); setMessage(''); setSaving(true);
    try {
      const result = await api(`/super-admin/attendance/${encodeURIComponent(editing.employeeId)}/${editing.originalDate}`, { method: 'PATCH', body: JSON.stringify({ date: editing.date, punchInAt: istInputToIso(editing.punchInAt) ?? null, punchOutAt: istInputToIso(editing.punchOutAt) ?? null, ...(editing.status ? { status: editing.status } : {}) }) }, session);
      const reopened = result.reopenedPayrollPeriods?.length ? ` Payroll for ${result.reopenedPayrollPeriods.join(', ')} was reopened for review.` : '';
      setEditing(null); setMessage(`Attendance corrected for ${editing.employeeName} and recorded in the audit log.${reopened}`); await load();
    } catch (e) { setError((e as Error).message); } finally { setSaving(false); }
  };
  const summary = report?.summary;
  const counts = useMemo(() => (report?.rows ?? []).reduce((acc: Record<string, number>, row: any) => ({ ...acc, [row.status]: (acc[row.status] ?? 0) + 1 }), {}), [report]);

  return <Shell title="Attendance" session={session}>
    <PageHeader eyebrow="ATTENDANCE" title={day ? formatDate(day) : formatMonth(month)} subtitle="Punch times, location and status. Times are shown in IST." actions={<button onClick={() => void exportCsv()} disabled={loading || !report}>Export month (CSV)</button>} />
    <div className="card">
      <div className="toolbar">
        <label className="grow">Employee<SearchSelect label="Employee" value={employeeId} onChange={setEmployeeId} searchPlaceholder="Search name or ID" options={[{ value: 'ALL', label: 'All employees', hint: `${employees.length} active` }, ...employeeOptions(employees)]} /></label>
        <label>Month<MonthPicker label="Month" value={month} max={businessMonth()} onChange={value => { setMonth(value); if (day && !day.startsWith(value)) setDay(''); }} /></label>
        <label>Day<DatePicker label="Day" placeholder="Whole month" value={day} min={`${month}-01`} max={[`${month}-${String(daysInMonth(month)).padStart(2, '0')}`, businessDate()].sort()[0]} onChange={setDay} /></label>
        <label>Status<SearchSelect label="Status" value={statusFilter} onChange={setStatusFilter} options={[{ value: '', label: 'All statuses' }, ...[...STATUSES, ['HOLIDAY', 'Holiday'], ['WEEKLY_OFF', 'Weekly off']].map(([value, label]) => ({ value, label: counts[value] ? `${label} (${counts[value]})` : label }))]} /></label>
        <div className="toolbar-buttons">{day ? <button className="small" onClick={() => setDay('')}>Whole month</button> : <button className="small" onClick={() => { setMonth(businessMonth()); setDay(businessDate()); }}>Today</button>}</div>
      </div>
      {summary && !day && <div className="metric-grid">
        <div><span>Present days</span><strong>{summary.presentDays}</strong></div>
        <div><span>Absent</span><strong>{summary.absent}</strong></div>
        <div><span>Late marks</span><strong>{summary.lateMarks}</strong></div>
        <div><span>Leave</span><strong>{summary.onLeave}</strong></div>
        <div><span>LOP days</span><strong>{summary.lopDays}</strong></div>
        <div><span>Total hours</span><strong>{formatDuration(summary.totalWorkingMinutes)}</strong></div>
      </div>}
      <Notice kind="success" onClose={() => setMessage('')}>{message}</Notice>
      <Notice kind="error" onClose={() => setError('')}>{error}</Notice>
      <div className="table-wrap"><table className="responsive-table"><thead><tr><th>Date</th><th>Employee</th><th>Punch in</th><th>Punch out</th><th>Hours</th><th>Status</th>{isSuperAdmin && <th />}</tr></thead><tbody>
        {loading ? <tr><td colSpan={7}>Loading…</td></tr> : rows.length ? rows.map((row: any) => <tr key={`${row.employeeId}-${row.date}`}>
          <td data-label="Date">{formatDate(row.date)}</td>
          <td data-label="Employee"><strong>{row.name}</strong><br /><small className="muted">{row.employeeId}</small></td>
          <td data-label="Punch in">{formatTime(row.punchIn?.timestamp)}{row.punchIn && <><br /><small className="muted">{row.punchIn.locationName || 'Office'}{row.punchIn.distanceFromOffice != null ? ` · ${Math.round(row.punchIn.distanceFromOffice)} m` : ''}</small></>}</td>
          <td data-label="Punch out">{formatTime(row.punchOut?.timestamp)}{row.punchOut && <><br /><small className="muted">{row.punchOut.locationName || 'Office'}{row.punchOut.distanceFromOffice != null ? ` · ${Math.round(row.punchOut.distanceFromOffice)} m` : ''}</small></>}</td>
          <td data-label="Hours">{row.totalWorkingMinutes ? formatDuration(row.totalWorkingMinutes) : '--'}</td>
          <td data-label="Status"><span className={`tag ${statusTone(row.status)}`}>{String(row.status || '--').replace('_', ' ')}</span></td>
          {isSuperAdmin && <td data-label=""><button className="small" onClick={() => beginCorrection(row)}>Correct</button></td>}
        </tr>) : <tr><td colSpan={7}>No attendance for this selection.</td></tr>}
      </tbody></table></div>
    </div>

    {editing && <Modal title={`${editing.employeeName} · ${formatDate(editing.originalDate)}`} eyebrow="SUPER ADMIN CORRECTION" onClose={() => setEditing(null)}>
      <form className="form-grid" onSubmit={saveCorrection}>
        <p className="hint span-all">Times are in IST. Leave the status on Automatic unless you need to override it; for leave, record it under Leave instead. This writes directly to attendance and keeps a permanent before/after audit record. Approved or published payroll for the month is reopened for review.</p>
        <label>Attendance date<DatePicker label="Attendance date" value={editing.date} max={businessDate()} onChange={value => value && moveDate(value)} required /></label>
        <label>Status<SearchSelect label="Status" value={editing.status} onChange={status => setEditing({ ...editing, status })} options={[{ value: '', label: 'Automatic (from punch-in time)' }, ...STATUSES.filter(([value]) => value !== 'ON_LEAVE').map(([value, label]) => ({ value, label }))]} /></label>
        <label>Punch in<DateTimePicker label="Punch in" defaultTime="10:00" max={businessDate()} value={editing.punchInAt} onChange={value => setEditing({ ...editing, punchInAt: value })} /></label>
        <label>Punch out<DateTimePicker label="Punch out" defaultTime="18:30" min={editing.punchInAt ? editing.punchInAt.slice(0, 10) : undefined} value={editing.punchOutAt} onChange={value => setEditing({ ...editing, punchOutAt: value })} /></label>
        <Notice kind="error">{error}</Notice>
        <div className="form-actions span-all"><button type="button" onClick={() => setEditing(null)}>Cancel</button><button className="primary" type="submit" disabled={saving}>{saving ? 'Saving…' : 'Save audited correction'}</button></div>
      </form>
    </Modal>}
  </Shell>;
}
