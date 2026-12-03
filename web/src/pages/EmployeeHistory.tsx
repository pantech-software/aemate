import { useEffect, useMemo, useState } from 'react';
import { SearchSelect } from '../SearchSelect';
import { api, readCached, type Session } from '../session';
import { businessDate, businessMonth, formatDate, formatDuration, formatMonth, formatTime, lateNote, periodRange, PERIOD_OPTIONS, type Period } from '../dates';
import { DatePicker } from '../DatePicker';
import { Notice, PageHeader, Shell } from '../Shell';
import { StatusTag } from '../attendanceStatus';

/** All months from the first one with records up to now, newest first. */
function monthsFrom(first: string) {
  const out: string[] = [];
  let [year, month] = businessMonth().split('-').map(Number);
  while (out.length < 36) {
    const value = `${year}-${String(month).padStart(2, '0')}`;
    out.push(value);
    if (value <= first) break;
    month--; if (month === 0) { month = 12; year--; }
  }
  return out;
}

/**
 * Totals for part of a month (today, a week, a day), from the rows the server already worked out.
 * Late-mark LOP is counted per whole month, so it is left out here.
 */
function periodSummary(rows: any[]) {
  const count = (status: string) => rows.filter(row => row.status === status).length;
  const halfDayMarks = count('HALF_DAY');
  const unpaidLeave = rows.filter(row => row.status === 'ON_LEAVE' && row.leavePaid === false).length;
  const onLeave = count('ON_LEAVE');
  return {
    partial: true,
    present: count('PRESENT') + count('LATE') + count('EARLY_LEAVE') + halfDayMarks / 2,
    absent: count('ABSENT'), late: count('LATE'), halfDayMarks, onLeave, unpaidLeave, paidLeave: onLeave - unpaidLeave,
    lopDays: count('ABSENT') + halfDayMarks / 2 + unpaidLeave,
    totalWorkingMinutes: rows.reduce((sum, row) => sum + Number(row.totalWorkingMinutes ?? 0), 0)
  };
}

export default function EmployeeHistory({ session }: { session: Session }) {
  const [period, setPeriod] = useState<Period>('month');
  const [pickedDay, setPickedDay] = useState(businessDate());
  const [month, setMonth] = useState(businessMonth());
  const range = useMemo(() => periodRange(period, pickedDay, month), [period, pickedDay, month]);
  const [data, setData] = useState<any>(null);
  const [firstMonth, setFirstMonth] = useState(businessMonth());
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [filter, setFilter] = useState('');
  // Paid leave the employee has built up so far (1 a month, unused days carry forward). Null before the policy starts.
  const [paidLeft, setPaidLeft] = useState<{ closing: number | null; available?: number | null } | null>(() => readCached('/employee/leaves/balance') ?? null);
  useEffect(() => { void api('/employee/leaves/balance', {}, session).then(setPaidLeft).catch(() => setPaidLeft(null)); }, []);
  const paidAvailable = paidLeft?.closing == null ? null : paidLeft.available ?? paidLeft.closing;
  const paidHeld = paidLeft?.closing != null && paidAvailable != null ? paidLeft.closing - paidAvailable : 0;

  useEffect(() => {
    setError('');
    let current = true;
    const show = (parts: any[]) => {
      const rows = parts.flatMap((part: any) => part.rows ?? []).filter((row: any) => row.date >= range.from && row.date <= range.to).sort((a: any, b: any) => b.date.localeCompare(a.date));
      setData({ rows, summary: range.wholeMonth && parts.length === 1 ? parts[0].summary : periodSummary(rows) });
      const first = parts.map((part: any) => part.firstMonth).filter(Boolean).sort()[0];
        if (first) setFirstMonth(first);
    };
    // A week can span two months: load each month and keep only the days in the period.
    const paths = range.months.map(item => `/employee/attendance/month?month=${item}`);
    // Seen before (this session, e.g. on the home page): show it at once while the latest loads.
    const seen = paths.map(path => readCached(path));
    if (seen.every(part => part !== undefined)) { show(seen); setLoading(false); } else setLoading(true);
    void Promise.all(paths.map(path => api(path, {}, session)))
      .then(parts => { if (current) show(parts); })
      .catch(e => { if (current) setError(e.message); }).finally(() => { if (current) setLoading(false); });
    return () => { current = false; };
  }, [range.from, range.to]);

  const months = useMemo(() => monthsFrom(firstMonth), [firstMonth]);
  const today = businessDate();
  const summary = data?.summary;
  const rows = useMemo(() => (data?.rows ?? []).filter((row: any) => !filter || (filter === 'WORKED' ? ['PRESENT', 'LATE', 'HALF_DAY', 'EARLY_LEAVE'].includes(row.status) : row.status === filter)), [data, filter]);

  const periodName = period === 'today' ? 'today' : period === 'week' ? 'this week' : period === 'day' ? formatDate(pickedDay) : formatMonth(month);
  return <Shell title="My attendance" session={session}>
    <PageHeader eyebrow="MY ATTENDANCE" title="Attendance history" subtitle="Your days: worked, absent, leave, holidays and weekly offs." />
    <div className="card">
      <div className="toolbar">
        <label>Period<SearchSelect label="Period" value={period} onChange={value => { setPeriod(value as Period); if (value === 'month') setMonth(businessMonth()); }} options={PERIOD_OPTIONS} /></label>
        {period === 'day' && <label>Day<DatePicker label="Day" value={pickedDay} min={`${firstMonth}-01`} max={businessDate()} onChange={value => value && setPickedDay(value)} /></label>}
        {period === 'pick-month' && <label>Month<SearchSelect label="Month" value={month} onChange={setMonth} options={months.map(item => ({ value: item, label: formatMonth(item) }))} /></label>}
        <label>Show<SearchSelect label="Show" value={filter} onChange={setFilter} options={[{ value: '', label: 'All days' }, { value: 'WORKED', label: 'Worked days' }, { value: 'ABSENT', label: 'Absent days' }, { value: 'LATE', label: 'Late days' }, { value: 'HALF_DAY', label: 'Half days' }, { value: 'INCOMPLETE', label: 'Missing punch-out' }, { value: 'ON_LEAVE', label: 'Leave' }, { value: 'HOLIDAY', label: 'Holidays' }]} /></label>
      </div>
      <div className="metric-grid cols-4">
        <div><span>Present</span><strong className={summary?.present ? 'good' : ''}>{summary ? summary.present : '--'}</strong></div>
        <div><span>Absent</span><strong className={summary?.absent ? 'bad' : ''}>{summary ? summary.absent : '--'}</strong></div>
        <div><span>Late marks</span><strong className={summary?.late ? 'warn-text' : ''}>{summary ? summary.late : '--'}</strong>{lateNote(summary?.lateAdjustment) && <small className="bad">{lateNote(summary.lateAdjustment)}</small>}{summary?.partial && summary.late > 0 && <small className="muted">3 in a month = ½ day LOP</small>}</div>
        <div><span>Half days</span><strong className={summary?.halfDayMarks ? 'warn-text' : ''}>{summary ? summary.halfDayMarks ?? 0 : '--'}</strong></div>
        <div><span>Leave</span><strong>{summary ? summary.onLeave : '--'}</strong>{summary?.unpaidLeave > 0 && <small className="muted">{summary.paidLeave} paid · {summary.unpaidLeave} LOP</small>}</div>
        <div><span>LOP days</span><strong className={summary?.lopDays ? 'bad' : ''}>{summary ? summary.lopDays : '--'}</strong></div>
        <div><span>Total hours</span><strong>{summary ? formatDuration(summary.totalWorkingMinutes) : '--'}</strong></div>
        <div><span>Paid leave left</span><strong className={paidAvailable ? 'good' : ''}>{paidAvailable ?? '--'}</strong><small className="muted">{paidAvailable == null ? 'Not started yet' : paidHeld > 0 ? `${paidHeld} in pending request${paidHeld === 1 ? '' : 's'}` : `day${paidAvailable === 1 ? '' : 's'} built up`}</small></div>
      </div>
      <Notice kind="error">{error}</Notice>
      <div className="table-wrap"><table className="responsive-table"><thead><tr><th>Date</th><th>Punch in</th><th>Punch out</th><th>Working time</th><th>Status</th></tr></thead><tbody>
        {loading ? <tr><td colSpan={5}>Loading…</td></tr> : rows.length ? rows.map((row: any) => <tr key={row.date} className={row.status === 'ABSENT' ? 'row-absent' : ['HOLIDAY', 'WEEKLY_OFF'].includes(row.status) ? 'row-off' : ''}>
          <td data-label="Date"><strong>{formatDate(row.date)}</strong></td>
          <td data-label="Punch in">{formatTime(row.punchIn?.timestamp)}</td>
          <td data-label="Punch out">{formatTime(row.punchOut?.timestamp)}</td>
          <td data-label="Working time">{row.totalWorkingMinutes ? formatDuration(row.totalWorkingMinutes) : '--'}</td>
          <td data-label="Status" className="cell-badge"><StatusTag row={row} today={today} /></td>
        </tr>) : <tr><td colSpan={5}>{filter ? 'No days match this filter.' : `No attendance days for ${periodName}.`}</td></tr>}
      </tbody></table></div>
    </div>
  </Shell>;
}
