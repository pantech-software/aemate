import React, { useEffect, useState } from 'react';
import { api, type Session } from '../session';
import { createPollGate } from '../polling';
import { formatDate, formatTime } from '../dates';
import { Notice, PageHeader, Shell } from '../Shell';

function PeopleTable({ rows, empty, showTime }: { rows: any[]; empty: string; showTime?: boolean }) {
  if (!rows.length) return <p className="muted">{empty}</p>;
  return <ul className="people-list">{rows.map(row => <li key={row.employeeId}>
    <div className="people-who"><strong>{row.name}</strong><span className="muted">{row.employeeId}{row.department ? ` · ${row.department}` : ''}</span></div>
    {showTime && ['LATE', 'HALF_DAY'].includes(row.attendance?.status) && <span className={`tag ${row.attendance.status === 'HALF_DAY' ? 'tag-bad' : 'tag-warn'}`}>{row.attendance.status === 'HALF_DAY' ? 'Half day' : 'Late'}</span>}
    {showTime && <div className="people-time"><strong>{formatTime(row.attendance?.punchIn?.timestamp)}</strong><span className="muted">{row.attendance?.punchOut ? `out ${formatTime(row.attendance.punchOut.timestamp)}` : 'in'}</span></div>}
  </li>)}</ul>;
}

export default function AdminDashboard({ session }: { session: Session }) {
  const [dashboard, setDashboard] = useState<any>();
  const [updatedAt, setUpdatedAt] = useState<Date | null>(null);
  const [error, setError] = useState('');
  const [tab, setTab] = useState<'absent' | 'present'>('absent');
  const [gate] = useState(() => createPollGate(async () => {
    try { setDashboard(await api('/admin/dashboard', {}, session)); setUpdatedAt(new Date()); setError(''); } catch (e) { setError((e as Error).message); }
  }, { minIntervalMs: 10_000 }));
  useEffect(() => {
    void gate.trigger({ force: true });
    const timer = window.setInterval(() => { if (document.visibilityState === 'visible') void gate.trigger(); }, 60_000);
    return () => window.clearInterval(timer);
  }, []);
  const present = dashboard?.presentEmployees ?? [];
  const absent = dashboard?.absentEmployees ?? [];
  const lateToday = present.filter((row: any) => row.attendance?.status === 'LATE').length;
  const halfDayToday = present.filter((row: any) => row.attendance?.status === 'HALF_DAY').length;
  const stat = (label: string, value: React.ReactNode, tone = '', note?: React.ReactNode) => <div className={`card stat ${tone}`}><span>{label}</span><strong>{value ?? '--'}</strong>{note && <small className="stat-note">{note}</small>}</div>;
  return <Shell title="Dashboard" session={session}>
    <PageHeader eyebrow={dashboard ? formatDate(dashboard.date) : 'TODAY'} title="Today at a glance" subtitle={updatedAt ? `Updated ${formatTime(updatedAt)} · refreshes every minute` : 'Loading…'} actions={<button className="small" onClick={() => void gate.trigger({ force: true })}>Refresh</button>} />
    <Notice kind="error">{error}</Notice>
    <div className="stat-grid">
      {stat('Active employees', dashboard?.totalEmployees)}
      {stat('Present', dashboard?.present, 'stat-good', dashboard ? <><span className={lateToday ? 'warn-text' : ''}>{lateToday} late</span> · <span className={halfDayToday ? 'bad' : ''}>{halfDayToday} half day</span></> : undefined)}
      {stat('Not punched in', dashboard?.notYetPunched, 'stat-warn')}
      {stat('EOD reports today', dashboard ? `${dashboard.eod?.employeesSubmittedToday ?? 0} / ${dashboard.totalEmployees}` : undefined)}
    </div>
    <div className="card">
      <div className="card-head">
        <div className="segmented" role="tablist">
          <button role="tab" aria-selected={tab === 'absent'} className={tab === 'absent' ? 'active' : ''} onClick={() => setTab('absent')}>Not punched in ({absent.length})</button>
          <button role="tab" aria-selected={tab === 'present'} className={tab === 'present' ? 'active' : ''} onClick={() => setTab('present')}>Present ({present.length})</button>
        </div>
        <a className="link" href="#attendance">Attendance details →</a>
      </div>
      {tab === 'absent' ? <PeopleTable rows={absent} empty={dashboard ? 'Everyone has punched in.' : 'Loading…'} /> : <PeopleTable rows={present} empty={dashboard ? 'No one has punched in yet.' : 'Loading…'} showTime />}
    </div>
    <div className="card">
      <div className="card-head"><h2>EOD reports</h2><a className="link" href="#eod-reports">Open reports →</a></div>
      <div className="metric-grid">
        <div><span>Submitted today</span><strong>{dashboard?.eod?.reportsToday ?? '--'}</strong></div>
        <div><span>Employees missing today</span><strong>{dashboard?.eod?.employeesMissingToday ?? '--'}</strong></div>
        <div><span>Submitted this month</span><strong>{dashboard?.eod?.reportsThisMonth ?? '--'}</strong></div>
      </div>
    </div>
  </Shell>;
}
