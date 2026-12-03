import React, { useEffect, useState } from 'react';
import { DatePicker } from './DatePicker';
import { SearchSelect } from './SearchSelect';
import { api, type Session } from './session';
import { businessDate, formatDate } from './dates';
import { confirmDialog, Notice, PageHeader, Shell } from './Shell';

type LeaveForm = { leaveType: string; startDate: string; endDate: string; reason: string };
const LEAVE_TYPES = [['CASUAL', 'Casual'], ['SICK', 'Sick'], ['EARNED', 'Earned'], ['UNPAID', 'Unpaid'], ['OTHER', 'Other']];
const statusTone: Record<string, string> = { APPROVED: 'tag-good', REJECTED: 'tag-bad', PENDING: 'tag-warn' };

export default function EmployeeLeavePage({ session }: { session: Session; onLogout?: () => void }) {
  const [leaves, setLeaves] = useState<any[]>([]);
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');
  const [loading, setLoading] = useState(true);
  const [submitting, setSubmitting] = useState(false);
  const [balance, setBalance] = useState<{ closing: number | null } | null>(null);
  const [form, setForm] = useState<LeaveForm>({ leaveType: 'CASUAL', startDate: businessDate(), endDate: businessDate(), reason: '' });

  const loadLeaves = async () => {
    setLeaves(await api('/employee/leaves', {}, session));
    api('/employee/leaves/balance', {}, session).then(setBalance).catch(() => setBalance(null));
  };
  useEffect(() => { loadLeaves().catch(cause => setError((cause as Error).message)).finally(() => setLoading(false)); }, []);

  const submitRequest = async (event: React.FormEvent) => {
    event.preventDefault(); setError(''); setMessage('');
    if (form.endDate < form.startDate) return setError('The end date must be on or after the start date.');
    setSubmitting(true);
    try {
      await api('/employee/leaves', { method: 'POST', body: JSON.stringify(form) }, session);
      setMessage('Leave request submitted. You will see the decision here once your admin reviews it.');
      setForm(current => ({ ...current, reason: '' }));
      await loadLeaves();
    } catch (cause) { setError((cause as Error).message); } finally { setSubmitting(false); }
  };
  const cancel = async (leave: any) => {
    if (!await confirmDialog({ title: 'Cancel this leave request?', message: `Your request for ${formatDate(leave.startDate, { weekday: false })}${leave.endDate !== leave.startDate ? ` – ${formatDate(leave.endDate, { weekday: false })}` : ''} will be withdrawn. You can submit a new one later.`, confirmLabel: 'Cancel request', cancelLabel: 'Keep it', danger: true })) return;
    setError(''); setMessage('');
    try { await api(`/employee/leaves/${leave._id}`, { method: 'DELETE' }, session); setMessage('Leave request cancelled.'); await loadLeaves(); } catch (cause) { setError((cause as Error).message); }
  };

  return <Shell title="My leave" session={session}>
    <PageHeader eyebrow="MY LEAVE" title="Leave requests" subtitle="Request leave and track your admin's decision." />
    <div className="card">
      <h2>Request leave</h2>
      {balance && balance.closing !== null && <p className="muted">You have <strong>{balance.closing} paid leave day{balance.closing === 1 ? '' : 's'}</strong> available. You earn 1 paid leave day a month and unused days carry forward. Leave beyond your balance is LOP (unpaid).</p>}
      <form className="form-grid" onSubmit={submitRequest}>
        <label>Leave type<SearchSelect label="Leave type" value={form.leaveType} onChange={leaveType => setForm({ ...form, leaveType })} options={LEAVE_TYPES.map(([value, label]) => ({ value, label }))} /></label>
        <label>From<DatePicker label="From" value={form.startDate} onChange={value => setForm({ ...form, startDate: value, endDate: !form.endDate || form.endDate < value ? value : form.endDate })} required /></label>
        <label>To<DatePicker label="To" value={form.endDate} min={form.startDate} rangeStart={form.startDate} onChange={value => setForm({ ...form, endDate: value })} required /></label>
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
          <td data-label="Type">{Object.fromEntries(LEAVE_TYPES)[leave.leaveType] ?? leave.leaveType} leave</td>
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
