import { useEffect, useMemo, useState } from 'react';
import { SearchSelect } from '../SearchSelect';
import { api, type Session } from '../session';
import { businessMonth, formatDate, formatDuration, formatMonth, formatTime } from '../dates';
import { Notice, PageHeader, Shell } from '../Shell';

export default function EmployeeHistory({ session }: { session: Session }) {
  const [history, setHistory] = useState<any[]>([]);
  const [month, setMonth] = useState(businessMonth());
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  useEffect(() => { void api('/employee/attendance', {}, session).then(setHistory).catch(e => setError(e.message)).finally(() => setLoading(false)); }, []);
  const months = useMemo(() => Array.from(new Set([businessMonth(), ...history.map(record => record.date.slice(0, 7))])).sort().reverse(), [history]);
  const rows = useMemo(() => month === 'ALL' ? history : history.filter(record => record.date.startsWith(month)), [history, month]);
  const presentDays = rows.filter(record => record.punchIn).length;
  const totalMinutes = rows.reduce((sum, record) => sum + (record.totalWorkingMinutes || 0), 0);
  const missingPunchOut = rows.filter(record => record.punchIn && !record.punchOut).length;
  return <Shell title="My attendance" session={session}>
    <PageHeader eyebrow="MY ATTENDANCE" title="Attendance history" subtitle="Your punches and working hours, month by month." />
    <div className="card">
      <div className="toolbar">
        <label>Month<SearchSelect label="Month" value={month} onChange={setMonth} options={[...months.map(item => ({ value: item, label: formatMonth(item) })), { value: 'ALL', label: 'All months' }]} /></label>
      </div>
      <div className="metric-grid">
        <div><span>Days present</span><strong>{presentDays}</strong></div>
        <div><span>Total hours</span><strong>{formatDuration(totalMinutes)}</strong></div>
        <div><span>Average per day</span><strong>{presentDays ? formatDuration(totalMinutes / Math.max(1, presentDays - missingPunchOut)) : '--'}</strong></div>
        <div><span>Missing punch-out</span><strong className={missingPunchOut ? 'bad' : ''}>{missingPunchOut}</strong></div>
      </div>
      <Notice kind="error">{error}</Notice>
      <div className="table-wrap"><table className="responsive-table"><thead><tr><th>Date</th><th>Punch in</th><th>Punch out</th><th>Working time</th><th>Status</th></tr></thead><tbody>
        {loading ? <tr><td colSpan={5}>Loading…</td></tr> : rows.length ? rows.map(record => <tr key={record.date}>
          <td data-label="Date"><strong>{formatDate(record.date)}</strong></td>
          <td data-label="Punch in">{formatTime(record.punchIn?.timestamp)}</td>
          <td data-label="Punch out">{formatTime(record.punchOut?.timestamp)}</td>
          <td data-label="Working time">{record.totalWorkingMinutes ? formatDuration(record.totalWorkingMinutes) : '--'}</td>
          <td data-label="Status"><span className="tag">{(record.status || '--').replace('_', ' ')}</span></td>
        </tr>) : <tr><td colSpan={5}>No attendance records for {month === 'ALL' ? 'any month' : formatMonth(month)}.</td></tr>}
      </tbody></table></div>
    </div>
  </Shell>;
}
