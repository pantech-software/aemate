import React, { useEffect, useState } from 'react';
import { api, readCached, type Session } from '../session';
import { createPollGate } from '../polling';
import { formatDate, formatMonth, formatTime } from '../dates';
import { Notice, PageHeader, Shell } from '../Shell';

// Tags for today's punch-in time (status is worked out by the server: after 10:10 late, after 10:30 half day, after 12:00 absent).
const TIME_TAG: Record<string, { label: string; tone: string; title: string }> = {
  LATE: { label: 'Late', tone: 'tag-warn', title: 'Punched in after 10:10' },
  HALF_DAY: { label: 'Half day', tone: 'tag-bad', title: 'Punched in after 10:30' },
  ABSENT: { label: 'After 12:00', tone: 'tag-bad', title: 'Punched in after 12:00: counted as absent' }
};
const TYPE_LABEL: Record<string, string> = { CASUAL: 'Casual', SICK: 'Sick', EARNED: 'Earned', OTHER: 'Other', UNPAID: 'Unpaid' };

type LeaveRow = { id: string; employeeId: string; name: string; department?: string | null; leaveType: string; startDate: string; endDate: string; days: number; usePaidLeave?: boolean; reason?: string; started?: boolean };
type Overview = {
  date: string;
  leaveRequests: { total: number; started: number; soonest: LeaveRow[] };
  onLeaveToday: LeaveRow[];
  upcomingLeave: LeaveRow[];
  holidays: Array<{ title: string; startDate: string; endDate: string }>;
  payrollReview: { records: number; periods: string[] };
  missedPunchOut: { date: string; employees: Array<{ employeeId: string; name: string }> };
};

/** "Tue, 8 Dec" */
const shortDay = (ymd: string) => new Date(`${ymd}T00:00:00Z`).toLocaleDateString('en-IN', { weekday: 'short', day: 'numeric', month: 'short', timeZone: 'UTC' });
const dayRange = (start: string, end: string) => start === end ? shortDay(start) : `${shortDay(start)} – ${shortDay(end)}`;
const plural = (count: number, word: string, many = `${word}s`) => `${count} ${count === 1 ? word : many}`;
const daysUntil = (from: string, to: string) => Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000);
// Links from here open the Leave page on its Requests tab (it otherwise reopens the tab used last).
const showRequests = () => { sessionStorage.setItem('ae-leave-tab', 'requests'); sessionStorage.setItem('ae-leave-status', 'PENDING'); };
const paidTag = (leave: LeaveRow) => leave.usePaidLeave === true ? <span className="tag tag-good">Paid leave</span> : leave.usePaidLeave === false || leave.leaveType === 'UNPAID' ? <span className="tag tag-bad">LOP</span> : null;

/** How urgent a pending request is: its dates are over, it is under way, or it starts soon. */
function timing(leave: LeaveRow, today: string) {
  if (leave.endDate < today) return <span className="tag tag-bad" title="The leave dates are over but the request was never decided">Dates passed</span>;
  if (leave.startDate < today) return <span className="tag tag-bad" title="The leave has begun but is not decided yet">In progress</span>;
  const days = daysUntil(today, leave.startDate);
  if (days === 0) return <span className="tag tag-bad">Today</span>;
  if (days <= 2) return <span className="tag tag-warn">{days === 1 ? 'Tomorrow' : 'In 2 days'}</span>;
  return null;
}

function PeopleTable({ rows, empty, showTime }: { rows: any[]; empty: string; showTime?: boolean }) {
  if (!rows.length) return <p className="muted">{empty}</p>;
  return <ul className="people-list">{rows.map(row => <li key={row.employeeId}>
    <div className="people-who"><strong>{row.name}</strong><span className="muted">{row.employeeId}{row.department ? ` · ${row.department}` : ''}</span></div>
    {showTime && TIME_TAG[row.attendance?.status] && <span className={`tag ${TIME_TAG[row.attendance.status].tone}`} title={TIME_TAG[row.attendance.status].title}>{TIME_TAG[row.attendance.status].label}</span>}
    {showTime && <div className="people-time"><strong>{formatTime(row.attendance?.punchIn?.timestamp)}</strong><span className="muted">{row.attendance?.punchOut ? `out ${formatTime(row.attendance.punchOut.timestamp)}` : 'in'}</span></div>}
    {row.leave && <span className="people-leave"><span className="tag">On leave</span><small className="muted">until {shortDay(row.leave.endDate)}</small></span>}
  </li>)}</ul>;
}

/** One line in "Needs attention": what, how many, and where to act. */
function ActionItem({ tone, title, detail, href, action, onOpen }: { tone: 'warn' | 'bad' | 'info'; title: string; detail?: React.ReactNode; href: string; action: string; onOpen?: () => void }) {
  return <li className={`action-item tone-${tone}`}>
    <span className="action-dot" aria-hidden="true" />
    <span className="action-text"><strong>{title}</strong>{detail && <small className="muted">{detail}</small>}</span>
    <a className="action-link" href={href} onClick={onOpen}>{action}<svg viewBox="0 0 24 24" aria-hidden="true"><path d="m9 6 6 6-6 6" /></svg></a>
  </li>;
}

export default function AdminDashboard({ session }: { session: Session }) {
  // Seen before (this session): show it at once while the latest loads.
  const [dashboard, setDashboard] = useState<any>(() => readCached('/admin/dashboard'));
  const [overview, setOverview] = useState<Overview | null>(() => readCached<Overview>('/admin/dashboard/overview')?.leaveRequests ? readCached<Overview>('/admin/dashboard/overview')! : null);
  const [updatedAt, setUpdatedAt] = useState<Date | null>(null);
  const [error, setError] = useState('');
  const [tab, setTab] = useState<'absent' | 'present' | 'leave'>('absent');
  const [gate] = useState(() => createPollGate(async () => {
    // The overview is extra: if it fails (or the server is older), the attendance part still shows.
    const [today, extra] = await Promise.allSettled([api('/admin/dashboard', {}, session), api('/admin/dashboard/overview', {}, session)]);
    if (today.status === 'fulfilled') { setDashboard(today.value); setUpdatedAt(new Date()); setError(''); } else setError((today.reason as Error).message);
    if (extra.status === 'fulfilled' && extra.value?.leaveRequests) setOverview(extra.value);
  }, { minIntervalMs: 10_000 }));
  useEffect(() => {
    void gate.trigger({ force: true });
    const timer = window.setInterval(() => { if (document.visibilityState === 'visible') void gate.trigger(); }, 60_000);
    return () => window.clearInterval(timer);
  }, []);

  const present = dashboard?.presentEmployees ?? [];
  // People on approved leave today are not "missing": list them separately.
  const onLeave = new Map((overview?.onLeaveToday ?? []).map(leave => [leave.employeeId, leave]));
  const notPunched = (dashboard?.absentEmployees ?? []).filter((row: any) => !onLeave.has(row.employeeId));
  const leaveToday = (dashboard?.absentEmployees ?? []).filter((row: any) => onLeave.has(row.employeeId)).map((row: any) => ({ ...row, leave: onLeave.get(row.employeeId) }));
  const lateToday = present.filter((row: any) => row.attendance?.status === 'LATE').length;
  const halfDayToday = present.filter((row: any) => row.attendance?.status === 'HALF_DAY').length;
  const afterNoonToday = present.filter((row: any) => row.attendance?.status === 'ABSENT').length;
  const pending = overview?.leaveRequests;
  const missed = overview?.missedPunchOut.employees ?? [];
  const eodMissing = dashboard?.eod?.employeesMissingToday ?? 0;
  const nextHoliday = overview?.holidays[0];

  const stat = (label: string, value: React.ReactNode, tone = '', note?: React.ReactNode, href?: string, onOpen?: () => void) => {
    const body = <><span>{label}</span><strong>{value ?? '--'}</strong>{note && <small className="stat-note">{note}</small>}</>;
    return href ? <a className={`card stat stat-link ${tone}`} href={href} onClick={onOpen}>{body}</a> : <div className={`card stat ${tone}`}>{body}</div>;
  };

  const actions: React.ReactNode[] = [];
  if (pending?.total) actions.push(<ActionItem key="leave" tone={pending.started ? 'bad' : 'warn'} title={`${plural(pending.total, 'leave request')} waiting`} detail={pending.started ? `${plural(pending.started, 'request')} for dates already reached` : `Soonest from ${shortDay(pending.soonest[0]?.startDate ?? overview!.date)}`} href="#leaves" action="Review" onOpen={showRequests} />);
  if (overview?.payrollReview.records) actions.push(<ActionItem key="payroll" tone="warn" title={`${plural(overview.payrollReview.records, 'payslip')} need review`} detail={`Changed after leave or attendance edits · ${overview.payrollReview.periods.map(formatMonth).join(', ')}`} href="#payroll" action="Open" />);
  if (missed.length) actions.push(<ActionItem key="punch" tone="info" title={`${plural(missed.length, 'person', 'people')} did not punch out ${shortDay(overview!.missedPunchOut.date)}`} detail={missed.slice(0, 3).map(row => row.name).join(', ') + (missed.length > 3 ? ` and ${missed.length - 3} more` : '')} href="#attendance" action="Check" />);
  if (dashboard && eodMissing > 0) actions.push(<ActionItem key="eod" tone="info" title={`${plural(eodMissing, 'EOD report')} not in yet today`} detail={`${dashboard.eod?.employeesSubmittedToday ?? 0} of ${dashboard.totalEmployees} submitted`} href="#eod-reports" action="Open" />);

  return <Shell title="Dashboard" session={session}>
    <PageHeader eyebrow={dashboard ? formatDate(dashboard.date) : 'TODAY'} title="Today at a glance" subtitle={updatedAt ? `Updated ${formatTime(updatedAt)} · refreshes every minute` : dashboard ? 'Updating…' : 'Loading…'} actions={<button className="small" onClick={() => void gate.trigger({ force: true })}>Refresh</button>} />
    <Notice kind="error">{error}</Notice>
    <div className="stat-grid">
      {stat('Present', dashboard ? <>{dashboard.present}<small className="stat-of"> / {dashboard.totalEmployees}</small></> : undefined, 'stat-good', dashboard ? <><span className={lateToday ? 'warn-text' : ''}>{lateToday} late</span> · <span className={halfDayToday ? 'bad' : ''}>{halfDayToday} half day</span>{afterNoonToday > 0 && <> · <span className="bad">{afterNoonToday} after 12:00</span></>}</> : undefined)}
      {stat('Not punched in', dashboard ? notPunched.length : undefined, notPunched.length ? 'stat-warn' : '', leaveToday.length ? `${leaveToday.length} more on leave` : dashboard ? 'excluding leave' : undefined)}
      {stat('On leave today', overview ? overview.onLeaveToday.length : undefined, '', overview?.upcomingLeave.length ? `${overview.upcomingLeave.length} more this week` : overview ? 'none this week' : undefined)}
      {stat('Leave requests', pending ? pending.total : undefined, pending?.total ? 'stat-warn' : '', pending ? (pending.total ? 'waiting for a decision' : 'all decided') : undefined, '#leaves', showRequests)}
    </div>

    <div className="dash-grid">
      <div className="card">
        <div className="card-head"><h2>Needs attention</h2></div>
        {!overview && !dashboard ? <p className="muted">Loading…</p> : actions.length ? <ul className="action-list">{actions}</ul>
          : <div className="all-clear"><svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="9" /><path d="m8 12.5 2.6 2.6L16 9.6" /></svg><span><strong>All clear</strong><small className="muted">Nothing is waiting for you right now.</small></span></div>}
      </div>

      <div className="card">
        <div className="card-head"><h2>Leave requests</h2><a className="link" href="#leaves" onClick={showRequests}>All requests →</a></div>
        {!overview ? <p className="muted">Loading…</p> : overview.leaveRequests.soonest.length ? <ul className="dash-leaves">{overview.leaveRequests.soonest.map(leave => <li key={leave.id}>
          <div className="dash-leave-main">
            <strong>{leave.name}</strong>
            <span className="muted">{dayRange(leave.startDate, leave.endDate)} · {plural(leave.days, 'day')} · {TYPE_LABEL[leave.leaveType] ?? leave.leaveType}</span>
          </div>
          <div className="dash-leave-tags">{timing(leave, overview.date)}{paidTag(leave)}</div>
        </li>)}{overview.leaveRequests.total > overview.leaveRequests.soonest.length && <li className="dash-more"><a className="link" href="#leaves" onClick={showRequests}>{overview.leaveRequests.total - overview.leaveRequests.soonest.length} more waiting →</a></li>}</ul>
          : <p className="muted">No requests waiting.</p>}
      </div>

      <div className="card">
        <div className="card-head"><h2>Who's away</h2><a className="link" href="#leaves" onClick={() => { sessionStorage.setItem('ae-leave-tab', 'requests'); sessionStorage.setItem('ae-leave-status', 'APPROVED'); }}>Approved leave →</a></div>
        {!overview ? <p className="muted">Loading…</p> : <>
          <h3 className="dash-sub">Today</h3>
          {overview.onLeaveToday.length ? <ul className="dash-away">{overview.onLeaveToday.map(leave => <li key={leave.id}><strong>{leave.name}</strong><span className="muted">{leave.endDate === overview.date ? 'Back tomorrow' : `Until ${shortDay(leave.endDate)}`}</span></li>)}</ul> : <p className="muted dash-none">No one on leave.</p>}
          <h3 className="dash-sub">Next 7 days</h3>
          {overview.upcomingLeave.length ? <ul className="dash-away">{overview.upcomingLeave.map(leave => <li key={leave.id}><strong>{leave.name}</strong><span className="muted">{dayRange(leave.startDate, leave.endDate)}</span></li>)}</ul> : <p className="muted dash-none">No approved leave.</p>}
          {nextHoliday && <div className="dash-holiday"><span className="tag">Holiday</span><strong>{nextHoliday.title}</strong><span className="muted">{dayRange(nextHoliday.startDate, nextHoliday.endDate)}{(() => { const days = daysUntil(overview.date, nextHoliday.startDate); return days <= 0 ? ' · today' : days === 1 ? ' · tomorrow' : ` · in ${days} days`; })()}</span></div>}
        </>}
      </div>
    </div>

    <div className="card">
      <div className="card-head">
        <div className="segmented" role="tablist">
          <button role="tab" aria-selected={tab === 'absent'} className={tab === 'absent' ? 'active' : ''} onClick={() => setTab('absent')}>Not in ({notPunched.length})</button>
          <button role="tab" aria-selected={tab === 'present'} className={tab === 'present' ? 'active' : ''} onClick={() => setTab('present')}>Present ({present.length})</button>
          {leaveToday.length > 0 && <button role="tab" aria-selected={tab === 'leave'} className={tab === 'leave' ? 'active' : ''} onClick={() => setTab('leave')}>Leave ({leaveToday.length})</button>}
        </div>
        <a className="link" href="#attendance">Attendance details →</a>
      </div>
      {tab === 'present' ? <PeopleTable rows={present} empty={dashboard ? 'No one has punched in yet.' : 'Loading…'} showTime />
        : tab === 'leave' && leaveToday.length ? <PeopleTable rows={leaveToday} empty="No one on leave." />
        : <PeopleTable rows={notPunched} empty={dashboard ? 'Everyone has punched in.' : 'Loading…'} />}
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
