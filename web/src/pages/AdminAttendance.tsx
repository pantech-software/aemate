import React, { useEffect, useMemo, useState } from 'react';
import { DatePicker, DateTimePicker, MonthPicker } from '../DatePicker';
import { SearchSelect, employeeOptions } from '../SearchSelect';
import { api, downloadFile, type Session } from '../session';
import { businessDate, businessMonth, formatDate, lateNote, periodRange, PERIOD_OPTIONS, type Period, formatDuration, formatMonth, formatTime, istInputToIso, isoToIstInput } from '../dates';
import { Modal, Notice, PageHeader, Shell } from '../Shell';

const STATUSES = [['PRESENT', 'Present'], ['LATE', 'Late'], ['HALF_DAY', 'Half day'], ['EARLY_LEAVE', 'Early leave'], ['ON_LEAVE', 'On leave'], ['ABSENT', 'Absent'], ['INCOMPLETE', 'Incomplete']];
const shortDate = (ymd: string) => formatDate(ymd, { weekday: false }).replace(/,? \d{4}$/, '');

const statusTone = (status: string) => ['PRESENT'].includes(status) ? 'tag-good' : ['ABSENT', 'INCOMPLETE'].includes(status) ? 'tag-bad' : ['LATE', 'HALF_DAY', 'EARLY_LEAVE'].includes(status) ? 'tag-warn' : '';

export default function AdminAttendance({ session }: { session: Session }) {
  const [period, setPeriod] = useState<Period>('today');
  const [pickedDay, setPickedDay] = useState(businessDate());
  const [pickedMonth, setPickedMonth] = useState(businessMonth());
  const range = useMemo(() => periodRange(period, pickedDay, pickedMonth), [period, pickedDay, pickedMonth]);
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
    setLoading(true); setError('');
    try {
      // A week can span two months: load each month and keep the dates in the range.
      const parts = await Promise.all(range.months.map(month => api(`/admin/reports/monthly?employeeId=${encodeURIComponent(employeeId)}&month=${month}${range.singleDay ? `&date=${range.from}` : ''}`, {}, session)));
      const rows = parts.flatMap((part: any) => part.rows ?? []).filter((row: any) => row.date >= range.from && row.date <= range.to).sort((a: any, b: any) => b.date.localeCompare(a.date) || a.employeeId.localeCompare(b.employeeId));
      setReport({ rows, summary: range.wholeMonth ? parts[0]?.summary : null });
    }
    catch (e) { setError((e as Error).message); setReport(undefined); }
    finally { setLoading(false); }
  };
  useEffect(() => { void api('/admin/employees', {}, session).then(rows => setEmployees(rows.filter((row: any) => row.status === 'ACTIVE'))).catch(e => setError(e.message)); }, []);
  useEffect(() => { void load(); }, [employeeId, range.from, range.to]);

  const rows = useMemo(() => (report?.rows ?? []).filter((row: any) => !statusFilter || row.status === statusFilter), [report, statusFilter]);
  const exportCsv = async () => {
    setError('');
    const month = range.to.slice(0, 7);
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
      setEditing(null); setMessage(`Attendance corrected for ${editing.employeeName}.${reopened}`); await load();
    } catch (e) { setError((e as Error).message); } finally { setSaving(false); }
  };
  // Whole month for one employee: the server's figures (with LOP). Otherwise counted from the rows shown.
  const oneEmployee = employeeId !== 'ALL';
  const summary = report?.summary ?? (employeeId !== 'ALL' && !range.singleDay && report ? (report.rows as any[]).reduce((acc, row) => ({
    presentDays: acc.presentDays + (['PRESENT', 'LATE', 'EARLY_LEAVE'].includes(row.status) ? 1 : row.status === 'HALF_DAY' ? 0.5 : 0),
    absent: acc.absent + (row.status === 'ABSENT' ? 1 : 0), lateMarks: acc.lateMarks + (row.status === 'LATE' ? 1 : 0), halfDayMarks: acc.halfDayMarks + (row.status === 'HALF_DAY' ? 1 : 0),
    onLeave: acc.onLeave + (row.status === 'ON_LEAVE' ? 1 : 0), lopDays: null, totalWorkingMinutes: acc.totalWorkingMinutes + (row.totalWorkingMinutes || 0)
  }), { presentDays: 0, absent: 0, lateMarks: 0, halfDayMarks: 0, onLeave: 0, lopDays: null, totalWorkingMinutes: 0 }) : null);
  const title = range.singleDay ? formatDate(range.from) : range.wholeMonth ? formatMonth(range.from.slice(0, 7)) : `${shortDate(range.from)} – ${formatDate(range.to, { weekday: false })}`;
  const counts = useMemo(() => (report?.rows ?? []).reduce((acc: Record<string, number>, row: any) => ({ ...acc, [row.status]: (acc[row.status] ?? 0) + 1 }), {}), [report]);

  return <Shell title="Attendance" session={session}>
    <PageHeader eyebrow="ATTENDANCE" title={title} subtitle="Punch times, location and status. Times are shown in IST." actions={<button onClick={() => void exportCsv()} disabled={loading || !report}>Export {formatMonth(range.to.slice(0, 7))} (CSV)</button>} />
    <div className="card">
      <div className="toolbar">
        <label className="grow">Employee<SearchSelect label="Employee" value={employeeId} onChange={setEmployeeId} searchPlaceholder="Search name or ID" options={[{ value: 'ALL', label: 'All employees', hint: `${employees.length} active` }, ...employeeOptions(employees)]} /></label>
        <label>Period<SearchSelect label="Period" value={period} onChange={value => setPeriod(value as Period)} options={PERIOD_OPTIONS} /></label>
        {period === 'day' && <label>Day<DatePicker label="Day" value={pickedDay} max={businessDate()} onChange={value => value && setPickedDay(value)} /></label>}
        {period === 'pick-month' && <label>Month<MonthPicker label="Month" value={pickedMonth} max={businessMonth()} onChange={setPickedMonth} /></label>}
        <label>Status<SearchSelect label="Status" value={statusFilter} onChange={setStatusFilter} options={[{ value: '', label: 'All statuses' }, ...[...STATUSES, ['HOLIDAY', 'Holiday'], ['WEEKLY_OFF', 'Weekly off']].map(([value, label]) => ({ value, label: counts[value] ? `${label} (${counts[value]})` : label }))]} /></label>
      </div>
      {summary && <div className="metric-grid cols-4">
        <div><span>Present</span><strong className={summary.presentDays ? 'good' : ''}>{summary.presentDays}</strong></div>
        <div><span>Absent</span><strong className={summary.absent ? 'bad' : ''}>{summary.absent}</strong></div>
        <div><span>Late marks</span><strong className={summary.lateMarks ? 'warn-text' : ''}>{summary.lateMarks}</strong>{lateNote(summary.lateAdjustment) && <small className="bad">{lateNote(summary.lateAdjustment)}</small>}</div>
        <div><span>Half days</span><strong className={summary.halfDayMarks ? 'warn-text' : ''}>{summary.halfDayMarks ?? 0}</strong></div>
        <div><span>Leave</span><strong>{summary.onLeave}</strong></div>
        {summary.lopDays != null && <div><span>LOP days</span><strong className={summary.lopDays ? 'bad' : ''}>{summary.lopDays}</strong></div>}
        <div><span>Total hours</span><strong>{formatDuration(summary.totalWorkingMinutes)}</strong></div>
      </div>}
      <Notice kind="success" onClose={() => setMessage('')}>{message}</Notice>
      <Notice kind="error" onClose={() => setError('')}>{error}</Notice>
      <div className="table-wrap"><table className="responsive-table attendance-table"><thead><tr><th>{oneEmployee ? 'Date' : 'Employee'}</th><th>Punch in</th><th>Punch out</th><th>Hours</th><th>Status</th>{isSuperAdmin && <th />}</tr></thead><tbody>
        {loading ? <tr><td colSpan={6}>Loading…</td></tr> : rows.length ? rows.map((row: any) => <tr key={`${row.employeeId}-${row.date}`} className={row.status === 'ABSENT' ? 'row-absent' : ['HOLIDAY', 'WEEKLY_OFF'].includes(row.status) ? 'row-off' : ''}>
          {/* One employee: each card is a day. Everyone: each card is a person (with the date when several days are shown). */}
          <td data-label={oneEmployee ? 'Date' : 'Employee'}>{oneEmployee ? <strong>{formatDate(row.date)}</strong> : <><strong>{row.name}</strong><br /><small className="muted">{range.singleDay ? row.employeeId : `${formatDate(row.date)} · ${row.employeeId}`}</small></>}</td>
          <td data-label="Punch in"><span className={['LATE', 'HALF_DAY'].includes(row.status) ? 'warn-text' : ''}>{formatTime(row.punchIn?.timestamp)}</span>{row.punchIn && <small className="muted place">{row.punchIn.locationName || 'Office'}{row.punchIn.distanceFromOffice != null ? ` · ${Math.round(row.punchIn.distanceFromOffice)} m` : ''}</small>}</td>
          <td data-label="Punch out">{formatTime(row.punchOut?.timestamp)}{row.punchOut && <small className="muted place">{row.punchOut.locationName || 'Office'}{row.punchOut.distanceFromOffice != null ? ` · ${Math.round(row.punchOut.distanceFromOffice)} m` : ''}</small>}</td>
          <td data-label="Hours">{row.totalWorkingMinutes ? <strong>{formatDuration(row.totalWorkingMinutes)}</strong> : '--'}</td>
          <td data-label="Status" className="cell-badge"><span className={`tag ${statusTone(row.status)}`}>{String(row.status || '--').replace('_', ' ')}</span></td>
          {isSuperAdmin && <td data-label="" className="cell-correct"><button className="small ghost" onClick={() => beginCorrection(row)}>Correct</button></td>}
        </tr>) : <tr><td colSpan={6}>No attendance for this selection.</td></tr>}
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
        <div className="form-actions span-all"><button type="button" onClick={() => setEditing(null)}>Cancel</button><button className="primary" type="submit" disabled={saving}>{saving ? 'Saving…' : 'Save correction'}</button></div>
      </form>
    </Modal>}
  </Shell>;
}
