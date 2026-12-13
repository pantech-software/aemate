import React, { useEffect, useMemo, useState } from 'react';
import { DatePicker, DateTimePicker, MonthPicker } from '../DatePicker';
import { SearchSelect, employeeOptions } from '../SearchSelect';
import { api, downloadFile, readCached, type Session } from '../session';
import { businessDate, businessMonth, formatDate, lateNote, periodRange, PERIOD_OPTIONS, type Period, formatDuration, formatMonth, formatTime, istInputToIso, isoToIstInput } from '../dates';
import { Modal, Notice, PageHeader, Shell } from '../Shell';
import { lateAbsentHint, punchedInButAbsent } from '../attendanceStatus';

// Signs that a punch's location may be faked, from the server (services/locationIntegrity.ts), for review.
const INTEGRITY_LABEL: Record<string, string> = {
  REUSED_COORDINATES: 'Exactly the same GPS point as an earlier day (real GPS always varies slightly)',
  IMPOSSIBLE_TRAVEL: 'Too far from the previous location for the time between them',
  OFF_OFFICE_NETWORK: 'Not sent from the office internet connection',
  MOCK_LOCATION: 'The phone reported a fake GPS app'
};
function IntegrityNote({ punch }: { punch: any }) {
  const flags: string[] = punch?.integrityFlags ?? [];
  if (!flags.length) return null;
  return <small className="tag tag-bad integrity-flag" title={flags.map(flag => INTEGRITY_LABEL[flag] ?? flag).join('\n')}>Check location</small>;
}

const STATUSES = [['PRESENT', 'Present'], ['LATE', 'Late'], ['HALF_DAY', 'Half day'], ['EARLY_LEAVE', 'Early leave'], ['ON_LEAVE', 'On leave'], ['ABSENT', 'Absent'], ['INCOMPLETE', 'Incomplete']];
const STATUS_LABEL: Record<string, string> = Object.fromEntries([['PRESENT', 'Present'], ['LATE', 'Late'], ['HALF_DAY', 'Half day'], ['EARLY_LEAVE', 'Early leave'], ['ON_LEAVE', 'On leave'], ['ABSENT', 'Absent'], ['INCOMPLETE', 'Incomplete'], ['HOLIDAY', 'Holiday'], ['WEEKLY_OFF', 'Weekly off']]);
const shortDate = (ymd: string) => formatDate(ymd, { weekday: false }).replace(/,? \d{4}$/, '');

const PAGE_SIZE = 40;
const WORKED = new Set(['PRESENT', 'LATE', 'HALF_DAY', 'EARLY_LEAVE']);
type Person = { employeeId: string; name: string; present: number; late: number; halfDays: number; absent: number; leave: number; incomplete: number; minutes: number; counts: Record<string, number> };

/** One line per employee for a period: totals from that employee's days. */
function byEmployee(rows: any[]): Person[] {
  const people = new Map<string, Person>();
  for (const row of rows) {
    const person: Person = people.get(row.employeeId) ?? { employeeId: row.employeeId, name: row.name, present: 0, late: 0, halfDays: 0, absent: 0, leave: 0, incomplete: 0, minutes: 0, counts: {} };
    person.counts[row.status] = (person.counts[row.status] ?? 0) + 1;
    if (WORKED.has(row.status)) person.present += row.status === 'HALF_DAY' ? 0.5 : 1;
    if (row.status === 'LATE') person.late++;
    if (row.status === 'HALF_DAY') person.halfDays++;
    if (row.status === 'ABSENT') person.absent++;
    if (row.status === 'ON_LEAVE') person.leave++;
    if (row.status === 'INCOMPLETE') person.incomplete++;
    person.minutes += Number(row.totalWorkingMinutes ?? 0);
    people.set(row.employeeId, person);
  }
  return [...people.values()].sort((a, b) => a.name.localeCompare(b.name));
}

const statusTone = (status: string) => ['PRESENT'].includes(status) ? 'tag-good' : ['ABSENT', 'INCOMPLETE'].includes(status) ? 'tag-bad' : ['LATE', 'HALF_DAY', 'EARLY_LEAVE'].includes(status) ? 'tag-warn' : '';

export default function AdminAttendance({ session }: { session: Session }) {
  const [period, setPeriod] = useState<Period>('month');
  const [pickedDay, setPickedDay] = useState(businessDate());
  const [pickedMonth, setPickedMonth] = useState(businessMonth());
  const range = useMemo(() => periodRange(period, pickedDay, pickedMonth), [period, pickedDay, pickedMonth]);
  const [employeeId, setEmployeeId] = useState('ALL');
  const [employees, setEmployees] = useState<any[]>(() => (readCached<any[]>('/admin/employees') ?? []).filter(row => row.status === 'ACTIVE'));
  const [statusFilter, setStatusFilter] = useState('');
  const [report, setReport] = useState<any>();
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');
  const [editing, setEditing] = useState<any>(null);
  const [saving, setSaving] = useState(false);
  const isSuperAdmin = session.role === 'SUPER_ADMIN';
  // All employees over several days: one line per person (default), or every day with paging.
  const [view, setView] = useState<'people' | 'days'>('people');
  const [peopleSearch, setPeopleSearch] = useState('');
  const [shown, setShown] = useState(PAGE_SIZE);

  const load = async () => {
    setError('');
    // A week can span two months: load each month and keep the dates in the range.
    const paths = range.months.map(month => `/admin/reports/monthly?employeeId=${encodeURIComponent(employeeId)}&month=${month}${range.singleDay ? `&date=${range.from}` : ''}`);
    const show = (parts: any[]) => {
      const rows = parts.flatMap((part: any) => part.rows ?? []).filter((row: any) => row.date >= range.from && row.date <= range.to).sort((a: any, b: any) => b.date.localeCompare(a.date) || a.employeeId.localeCompare(b.employeeId));
      setReport({ rows, summary: range.wholeMonth ? parts[0]?.summary : null });
    };
    // Seen before (this session): show it at once while the latest loads.
    const seen = paths.map(path => readCached(path));
    if (seen.every(part => part !== undefined)) { show(seen); setLoading(false); } else setLoading(true);
    try {
      show(await Promise.all(paths.map(path => api(path, {}, session))));
    }
    catch (e) { setError((e as Error).message); setReport(undefined); }
    finally { setLoading(false); }
  };
  useEffect(() => { void api('/admin/employees', {}, session).then(rows => setEmployees(rows.filter((row: any) => row.status === 'ACTIVE'))).catch(e => setError(e.message)); }, []);
  useEffect(() => { void load(); }, [employeeId, range.from, range.to]);

  const rows = useMemo(() => (report?.rows ?? []).filter((row: any) => !statusFilter || row.status === statusFilter), [report, statusFilter]);
  useEffect(() => { setShown(PAGE_SIZE); }, [report, statusFilter, view]);
  const peopleMode = employeeId === 'ALL' && !range.singleDay && view === 'people';
  const people = useMemo(() => {
    const query = peopleSearch.trim().toLowerCase();
    const list = byEmployee(report?.rows ?? []).filter(person => !query || `${person.name} ${person.employeeId}`.toLowerCase().includes(query));
    // With a status chosen: only people with such days, most first.
    return statusFilter ? list.filter(person => person.counts[statusFilter]).sort((a, b) => (b.counts[statusFilter] ?? 0) - (a.counts[statusFilter] ?? 0) || a.name.localeCompare(b.name)) : list;
  }, [report, peopleSearch, statusFilter]);
  const openPerson = (person: Person) => { setEmployeeId(person.employeeId); setPeopleSearch(''); window.scrollTo({ top: 0, behavior: 'smooth' }); };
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
      {employeeId !== 'ALL' && <button type="button" className="link-button back-link" onClick={() => setEmployeeId('ALL')}>← All employees</button>}
      {employeeId === 'ALL' && !range.singleDay && <div className="view-switch">
        <div className="segmented" role="tablist" aria-label="Show">
          <button type="button" role="tab" aria-selected={view === 'people'} className={view === 'people' ? 'active' : ''} onClick={() => setView('people')}>By employee</button>
          <button type="button" role="tab" aria-selected={view === 'days'} className={view === 'days' ? 'active' : ''} onClick={() => setView('days')}>By day</button>
        </div>
        {view === 'people' && <input type="search" className="people-search" value={peopleSearch} onChange={event => setPeopleSearch(event.target.value)} placeholder="Find employee" aria-label="Find employee" />}
      </div>}
      {peopleMode ? (loading ? <p className="muted">Loading…</p> : people.length ? <>
        <p className="muted list-count">{people.length} employee{people.length === 1 ? '' : 's'}{statusFilter ? ` with ${STATUS_LABEL[statusFilter]?.toLowerCase() ?? statusFilter} days` : ''} · tap a name to see each day</p>
        <ul className="att-people">{people.map(person => <li key={person.employeeId}>
          <button type="button" onClick={() => openPerson(person)}>
            <span className="att-person"><strong>{person.name}</strong><small className="muted">{person.employeeId}</small></span>
            <span className="att-figures">
              <span className="good"><b>{person.present}</b> present</span>
              {person.late > 0 && <span className="warn-text"><b>{person.late}</b> late</span>}
              {person.halfDays > 0 && <span className="warn-text"><b>{person.halfDays}</b> half</span>}
              {person.absent > 0 && <span className="bad"><b>{person.absent}</b> absent</span>}
              {person.leave > 0 && <span><b>{person.leave}</b> leave</span>}
              {person.incomplete > 0 && <span className="bad"><b>{person.incomplete}</b> no punch-out</span>}
            </span>
            <span className="att-hours"><strong>{formatDuration(person.minutes)}</strong><small className="muted">hours</small></span>
            <svg className="att-chevron" viewBox="0 0 24 24" aria-hidden="true"><path d="m9 6 6 6-6 6" /></svg>
          </button>
        </li>)}</ul>
      </> : <p className="muted">{peopleSearch ? `No employee matches "${peopleSearch.trim()}".` : 'No attendance for this selection.'}</p>)
      : <>
      <div className="table-wrap"><table className="responsive-table attendance-table"><thead><tr><th>{oneEmployee ? 'Date' : 'Employee'}</th><th>Punch in</th><th>Punch out</th><th>Hours</th><th>Status</th>{isSuperAdmin && <th />}</tr></thead><tbody>
        {loading ? <tr><td colSpan={6}>Loading…</td></tr> : rows.length ? rows.slice(0, shown).map((row: any) => <tr key={`${row.employeeId}-${row.date}`} className={row.status === 'ABSENT' ? 'row-absent' : ['HOLIDAY', 'WEEKLY_OFF'].includes(row.status) ? 'row-off' : ''}>
          {/* One employee: each card is a day. Everyone: each card is a person (with the date when several days are shown). */}
          <td data-label={oneEmployee ? 'Date' : 'Employee'}>{oneEmployee ? <strong>{formatDate(row.date)}</strong> : <><strong>{row.name}</strong><br /><small className="muted">{range.singleDay ? row.employeeId : `${formatDate(row.date)} · ${row.employeeId}`}</small></>}</td>
          <td data-label="Punch in"><span className={['LATE', 'HALF_DAY'].includes(row.status) ? 'warn-text' : ''}>{formatTime(row.punchIn?.timestamp)}</span>{row.punchIn && <small className="muted place">{row.punchIn.locationName || 'Office'}{row.punchIn.distanceFromOffice != null ? ` · ${Math.round(row.punchIn.distanceFromOffice)} m` : ''}</small>}<IntegrityNote punch={row.punchIn} /></td>
          <td data-label="Punch out">{formatTime(row.punchOut?.timestamp)}{row.punchOut && <small className="muted place">{row.punchOut.locationName || 'Office'}{row.punchOut.distanceFromOffice != null ? ` · ${Math.round(row.punchOut.distanceFromOffice)} m` : ''}</small>}<IntegrityNote punch={row.punchOut} /></td>
          <td data-label="Hours">{row.totalWorkingMinutes ? <strong>{formatDuration(row.totalWorkingMinutes)}</strong> : '--'}</td>
          <td data-label="Status" className="cell-badge"><span className={`tag ${statusTone(row.status)}`} title={lateAbsentHint(row)}>{punchedInButAbsent(row) ? 'ABSENT · LATE PUNCH' : String(row.status || '--').replace('_', ' ')}</span></td>
          {isSuperAdmin && <td data-label="" className="cell-correct"><button className="small ghost" onClick={() => beginCorrection(row)}>Correct</button></td>}
        </tr>) : <tr><td colSpan={6}>No attendance for this selection.</td></tr>}
      </tbody></table></div>
      {!loading && rows.length > shown && <div className="show-more"><button type="button" onClick={() => setShown(value => value + PAGE_SIZE)}>Show {Math.min(PAGE_SIZE, rows.length - shown)} more</button><small className="muted">Showing {shown} of {rows.length}</small></div>}
      </>}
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
