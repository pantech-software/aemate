import { useEffect, useMemo, useState } from 'react';
import { SearchSelect } from '../SearchSelect';
import { api, type Session } from '../session';
import { businessDate, businessMonth, formatDate, formatDuration, formatMonth, formatTime, lateNote } from '../dates';
import { Notice, PageHeader, Shell } from '../Shell';

const LABEL: Record<string, string> = { PRESENT: 'Present', LATE: 'Late', HALF_DAY: 'Half day', EARLY_LEAVE: 'Early leave', ABSENT: 'Absent', INCOMPLETE: 'No punch-out', ON_LEAVE: 'On leave', HOLIDAY: 'Holiday', WEEKLY_OFF: 'Weekly off' };
const TONE: Record<string, string> = { PRESENT: 'tag-good', LATE: 'tag-warn', HALF_DAY: 'tag-warn', EARLY_LEAVE: 'tag-warn', ABSENT: 'tag-bad', INCOMPLETE: 'tag-bad', ON_LEAVE: '', HOLIDAY: 'tag-muted', WEEKLY_OFF: 'tag-muted' };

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

export default function EmployeeHistory({ session }: { session: Session }) {
  const [month, setMonth] = useState(businessMonth());
  const [data, setData] = useState<any>(null);
  const [firstMonth, setFirstMonth] = useState(businessMonth());
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [filter, setFilter] = useState('');

  useEffect(() => {
    setLoading(true); setError('');
    void api(`/employee/attendance/month?month=${month}`, {}, session)
      .then(result => { setData(result); if (result.firstMonth) setFirstMonth(result.firstMonth); })
      .catch(e => setError(e.message)).finally(() => setLoading(false));
  }, [month]);

  const months = useMemo(() => monthsFrom(firstMonth), [firstMonth]);
  const today = businessDate();
  const summary = data?.summary;
  const rows = useMemo(() => (data?.rows ?? []).filter((row: any) => !filter || (filter === 'WORKED' ? ['PRESENT', 'LATE', 'HALF_DAY', 'EARLY_LEAVE'].includes(row.status) : row.status === filter)), [data, filter]);
  const worked = summary ? summary.present : 0;

  return <Shell title="My attendance" session={session}>
    <PageHeader eyebrow="MY ATTENDANCE" title="Attendance history" subtitle="Every day of the month: worked, absent, leave, holidays and weekly offs." />
    <div className="card">
      <div className="toolbar">
        <label>Month<SearchSelect label="Month" value={month} onChange={setMonth} options={months.map(item => ({ value: item, label: formatMonth(item) }))} /></label>
        <label>Show<SearchSelect label="Show" value={filter} onChange={setFilter} options={[{ value: '', label: 'All days' }, { value: 'WORKED', label: 'Worked days' }, { value: 'ABSENT', label: 'Absent days' }, { value: 'LATE', label: 'Late days' }, { value: 'HALF_DAY', label: 'Half days' }, { value: 'INCOMPLETE', label: 'Missing punch-out' }, { value: 'ON_LEAVE', label: 'Leave' }, { value: 'HOLIDAY', label: 'Holidays' }]} /></label>
      </div>
      <div className="metric-grid cols-4">
        <div><span>Present</span><strong className={summary?.present ? 'good' : ''}>{summary ? summary.present : '--'}</strong></div>
        <div><span>Absent</span><strong className={summary?.absent ? 'bad' : ''}>{summary ? summary.absent : '--'}</strong></div>
        <div><span>Late marks</span><strong className={summary?.late ? 'warn-text' : ''}>{summary ? summary.late : '--'}</strong>{lateNote(summary?.lateAdjustment) && <small className="bad">{lateNote(summary.lateAdjustment)}</small>}</div>
        <div><span>Half days</span><strong className={summary?.halfDayMarks ? 'warn-text' : ''}>{summary ? summary.halfDayMarks ?? 0 : '--'}</strong></div>
        <div><span>Leave</span><strong>{summary ? summary.onLeave : '--'}</strong>{summary?.unpaidLeave > 0 && <small className="muted">{summary.paidLeave} paid · {summary.unpaidLeave} LOP</small>}</div>
        <div><span>LOP days</span><strong className={summary?.lopDays ? 'bad' : ''}>{summary ? summary.lopDays : '--'}</strong></div>
        <div><span>Total hours</span><strong>{summary ? formatDuration(summary.totalWorkingMinutes) : '--'}</strong></div>
        <div><span>Avg per day</span><strong>{worked ? formatDuration(summary.totalWorkingMinutes / worked) : '--'}</strong></div>
      </div>
      <Notice kind="error">{error}</Notice>
      <div className="table-wrap"><table className="responsive-table"><thead><tr><th>Date</th><th>Punch in</th><th>Punch out</th><th>Working time</th><th>Status</th></tr></thead><tbody>
        {loading ? <tr><td colSpan={5}>Loading…</td></tr> : rows.length ? rows.map((row: any) => <tr key={row.date} className={row.status === 'ABSENT' ? 'row-absent' : ['HOLIDAY', 'WEEKLY_OFF'].includes(row.status) ? 'row-off' : ''}>
          <td data-label="Date"><strong>{formatDate(row.date)}</strong></td>
          <td data-label="Punch in">{formatTime(row.punchIn?.timestamp)}</td>
          <td data-label="Punch out">{formatTime(row.punchOut?.timestamp)}</td>
          <td data-label="Working time">{row.totalWorkingMinutes ? formatDuration(row.totalWorkingMinutes) : '--'}</td>
          <td data-label="Status" className="cell-badge"><span className={`tag ${TONE[row.status] ?? ''}`}>{row.date === today && row.punchIn && !row.punchOut ? 'Working' : row.status === 'ON_LEAVE' && row.leavePaid === false ? 'Leave (LOP)' : LABEL[row.status] ?? row.status}</span></td>
        </tr>) : <tr><td colSpan={5}>{filter ? 'No days match this filter.' : `No attendance days for ${formatMonth(month)}.`}</td></tr>}
      </tbody></table></div>
    </div>
  </Shell>;
}
