import React, { useEffect, useState } from 'react';
import { DatePicker } from './DatePicker';
import { SearchSelect } from './SearchSelect';
import { api, readCached, type Session } from './session';
import { businessDate, formatDate } from './dates';
import { confirmDialog, Notice, PageHeader, Shell } from './Shell';
import { leaveDayCount, paidLabel, PaidLeaveChoice } from './PaidLeaveChoice';

type LeaveForm = { leaveType: string; startDate: string; endDate: string; reason: string; usePaidLeave: boolean };
// Whether leave is paid is chosen separately (paid leave or LOP); 'Unpaid' stays only to label older leave.
const LEAVE_TYPES = [['CASUAL', 'Casual'], ['SICK', 'Sick'], ['EARNED', 'Earned'], ['OTHER', 'Other']];
const TYPE_LABELS: Record<string, string> = { ...Object.fromEntries(LEAVE_TYPES), UNPAID: 'Unpaid' };
const statusTone: Record<string, string> = { APPROVED: 'tag-good', REJECTED: 'tag-bad', PENDING: 'tag-warn' };

export default function EmployeeLeavePage({ session }: { session: Session; onLogout?: () => void }) {
  const [leaves, setLeaves] = useState<any[]>(() => readCached('/employee/leaves') ?? []);
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');
  const [loading, setLoading] = useState(() => readCached('/employee/leaves') === undefined);
  const [submitting, setSubmitting] = useState(false);
  // Paid leave still available for the month the leave starts: undefined while loading, null before the policy starts.
  const [form, setForm] = useState<LeaveForm>({ leaveType: 'CASUAL', startDate: businessDate(), endDate: businessDate(), reason: '', usePaidLeave: false });
  const month = form.startDate.slice(0, 7);
  const availableIn = (result: any) => result === undefined ? undefined : result.closing === null ? null : result.available ?? result.closing;
  const [available, setAvailable] = useState<number | null | undefined>(() => availableIn(readCached(`/employee/leaves/balance?month=${month}`)));
  const loadBalance = async () => {
    try { setAvailable(availableIn(await api(`/employee/leaves/balance?month=${month}`, {}, session))); } catch { setAvailable(null); }
  };
  useEffect(() => { setAvailable(availableIn(readCached(`/employee/leaves/balance?month=${month}`))); void loadBalance(); }, [month]);
  useEffect(() => { if (available === 0) setForm(current => current.usePaidLeave ? { ...current, usePaidLeave: false } : current); }, [available]);

  const loadLeaves = async () => {
    setLeaves(await api('/employee/leaves', {}, session));
  };
  useEffect(() => { loadLeaves().catch(cause => setError((cause as Error).message)).finally(() => setLoading(false)); }, []);

  const submitRequest = async (event: React.FormEvent) => {
    event.preventDefault(); setError(''); setMessage('');
    if (form.endDate < form.startDate) return setError('The end date must be on or after the start date.');
    setSubmitting(true);
    try {
      await api('/employee/leaves', { method: 'POST', body: JSON.stringify({ ...form, usePaidLeave: form.usePaidLeave && !!available }) }, session);
      setMessage(`Leave request submitted${form.usePaidLeave && available ? ' using paid leave' : ' as LOP'}. You will see the decision here once your admin reviews it.`);
      setForm(current => ({ ...current, reason: '', usePaidLeave: false }));
      await Promise.all([loadLeaves(), loadBalance()]);
    } catch (cause) { setError((cause as Error).message); } finally { setSubmitting(false); }
  };
  const cancel = async (leave: any) => {
    if (!await confirmDialog({ title: 'Cancel this leave request?', message: `Your request for ${formatDate(leave.startDate, { weekday: false })}${leave.endDate !== leave.startDate ? ` – ${formatDate(leave.endDate, { weekday: false })}` : ''} will be withdrawn. You can submit a new one later.`, confirmLabel: 'Cancel request', cancelLabel: 'Keep it', danger: true })) return;
    setError(''); setMessage('');
    try { await api(`/employee/leaves/${leave._id}`, { method: 'DELETE' }, session); setMessage('Leave request cancelled.'); await Promise.all([loadLeaves(), loadBalance()]); } catch (cause) { setError((cause as Error).message); }
  };

  return <Shell title="My leave" session={session}>
    <PageHeader eyebrow="MY LEAVE" title="Leave requests" subtitle="Request leave and track your admin's decision." />
    <div className="card">
      <h2>Request leave</h2>
      <form className="form-grid" onSubmit={submitRequest}>
        <label>Leave type<SearchSelect label="Leave type" value={form.leaveType} onChange={leaveType => setForm({ ...form, leaveType })} options={LEAVE_TYPES.map(([value, label]) => ({ value, label }))} /></label>
        <label>From<DatePicker label="From" value={form.startDate} onChange={value => setForm({ ...form, startDate: value, endDate: !form.endDate || form.endDate < value ? value : form.endDate })} required /></label>
        <label>To<DatePicker label="To" value={form.endDate} min={form.startDate} rangeStart={form.startDate} onChange={value => setForm({ ...form, endDate: value })} required /></label>
        <PaidLeaveChoice available={available} month={month} days={leaveDayCount(form.startDate, form.endDate)} checked={form.usePaidLeave} onChange={usePaidLeave => setForm({ ...form, usePaidLeave })} />
        <label className="span-all">Reason<textarea value={form.reason} onChange={event => setForm({ ...form, reason: event.target.value })} maxLength={500} rows={3} placeholder="Optional" /></label>
        <div className="form-actions span-all"><button className="primary" type="submit" disabled={submitting}>{submitting ? 'Submitting…' : 'Submit request'}</button></div>
      </form>
      <Notice kind="success" onClose={() => setMessage('')}>{message}</Notice>
      <Notice kind="error" onClose={() => setError('')}>{error}</Notice>
    </div>
    <div className="card">
      <h2>My requests</h2>
      <div className="table-wrap"><table className="responsive-table"><thead><tr><th>Type</th><th>Dates</th><th>Days</th><th>Status</th><th>Reason</th><th /></tr></thead><tbody>
        {loading ? <tr><td colSpan={6}>Loading…</td></tr> : leaves.length ? leaves.map(leave => <tr key={leave._id}>
          <td data-label="Type">{TYPE_LABELS[leave.leaveType] ?? leave.leaveType} leave{paidLabel(leave) && <> {paidLabel(leave)}</>}</td>
          <td data-label="Dates">{formatDate(leave.startDate, { weekday: false })}{leave.endDate !== leave.startDate ? ` – ${formatDate(leave.endDate, { weekday: false })}` : ''}</td>
          <td data-label="Days">{leave.days}</td>
          <td data-label="Status" className="cell-badge"><span className={`tag ${statusTone[leave.status] ?? ''}`}>{leave.status}</span></td>
          <td data-label="Reason" className="cell-wide">{leave.reason || '--'}</td>
          <td data-label="">{leave.status === 'PENDING' && <button className="small" onClick={() => void cancel(leave)}>Cancel</button>}</td>
        </tr>) : <tr><td colSpan={6}>No leave requests yet.</td></tr>}
      </tbody></table></div>
    </div>
  </Shell>;
}
