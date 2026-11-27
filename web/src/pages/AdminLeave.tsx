import React, { useEffect, useState } from 'react';
import { DatePicker } from '../DatePicker';
import { SearchSelect, employeeOptions } from '../SearchSelect';
import { api, type Session } from '../session';
import { businessDate, formatDate } from '../dates';
import { Modal, Notice, PageHeader, Shell } from '../Shell';

const LEAVE_TYPES = [['CASUAL', 'Casual'], ['SICK', 'Sick'], ['EARNED', 'Earned'], ['UNPAID', 'Unpaid'], ['OTHER', 'Other']];
const statusTone: Record<string, string> = { APPROVED: 'tag-good', REJECTED: 'tag-bad', PENDING: 'tag-warn' };

export default function AdminLeave({ session }: { session: Session }) {
  const [leaves, setLeaves] = useState<any[]>([]);
  const [employees, setEmployees] = useState<any[]>([]);
  const [search, setSearch] = useState('');
  const [status, setStatus] = useState('PENDING');
  const [loading, setLoading] = useState(true);
  const [busyAction, setBusyAction] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);
  const [form, setForm] = useState({ employeeId: '', leaveType: 'CASUAL', startDate: businessDate(), endDate: businessDate(), reason: '', status: 'APPROVED' });
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');

  const load = async () => {
    setLoading(true);
    const params = new URLSearchParams();
    if (search.trim()) params.set('search', search.trim());
    if (status) params.set('status', status);
    try { setLeaves(await api(`/admin/leaves?${params}`, {}, session)); } catch (e) { setError((e as Error).message); } finally { setLoading(false); }
  };
  useEffect(() => { void load(); }, [status]);
  useEffect(() => { void api('/admin/employees', {}, session).then(rows => setEmployees(rows.filter((row: any) => row.status === 'ACTIVE'))).catch(e => setError(`Employees could not be loaded: ${e.message}`)); }, []);

  const act = async (id: string, task: () => Promise<void>) => { setBusyAction(id); setMessage(''); setError(''); try { await task(); await load(); } catch (e) { setError((e as Error).message); } finally { setBusyAction(null); } };
  const decide = (leave: any, next: 'APPROVED' | 'REJECTED') => act(`${leave._id}:${next}`, async () => { await api(`/admin/leaves/${leave._id}`, { method: 'PATCH', body: JSON.stringify({ status: next }) }, session); setMessage(`Leave for ${leave.employeeName} ${next === 'APPROVED' ? 'approved' : 'rejected'}.`); });
  const remove = (leave: any) => { if (window.confirm(`Delete this leave record for ${leave.employeeName}?`)) void act(`${leave._id}:delete`, async () => { await api(`/admin/leaves/${leave._id}`, { method: 'DELETE' }, session); setMessage('Leave record deleted.'); }); };
  const create = (event: React.FormEvent) => { event.preventDefault(); void act('create', async () => {
    if (form.endDate < form.startDate) throw new Error('The end date must be on or after the start date.');
    await api('/admin/leaves', { method: 'POST', body: JSON.stringify(form) }, session);
    setCreating(false); setForm({ ...form, employeeId: '', reason: '' }); setMessage('Leave recorded.');
  }); };

  return <Shell title="Leave" session={session}>
    <PageHeader eyebrow="ADMINISTRATION" title="Leave" subtitle="Review requests and record leave for employees." actions={<button className="primary" onClick={() => { setError(''); setCreating(true); }}>Record leave</button>} />
    <Notice kind="success" onClose={() => setMessage('')}>{message}</Notice>
    <Notice kind="error" onClose={() => setError('')}>{error}</Notice>
    <div className="card">
      <form className="toolbar" onSubmit={event => { event.preventDefault(); void load(); }}>
        <div className="segmented">{[['PENDING', 'Pending'], ['APPROVED', 'Approved'], ['REJECTED', 'Rejected'], ['', 'All']].map(([value, label]) => <button type="button" key={label} className={status === value ? 'active' : ''} onClick={() => setStatus(value)}>{label}</button>)}</div>
        <label className="grow">Search<input type="search" value={search} onChange={event => setSearch(event.target.value)} placeholder="Employee ID or name" /></label>
        <div className="toolbar-buttons"><button type="submit" className="small">Search</button></div>
      </form>
      <div className="table-wrap"><table className="responsive-table"><thead><tr><th>Employee</th><th>Type</th><th>Dates</th><th>Days</th><th>Reason</th><th>Status</th><th>Actions</th></tr></thead><tbody>
        {loading ? <tr><td colSpan={7}>Loading…</td></tr> : leaves.length ? leaves.map(leave => <tr key={leave._id}>
          <td data-label="Employee"><strong>{leave.employeeName}</strong><br /><small className="muted">{leave.employeeId}</small></td>
          <td data-label="Type">{leave.leaveType}</td>
          <td data-label="Dates">{formatDate(leave.startDate, { weekday: false })}{leave.endDate !== leave.startDate ? ` – ${formatDate(leave.endDate, { weekday: false })}` : ''}</td>
          <td data-label="Days">{leave.days}</td>
          <td data-label="Reason">{leave.reason || '--'}</td>
          <td data-label="Status"><span className={`tag ${statusTone[leave.status] ?? ''}`}>{leave.status}</span></td>
          <td data-label="Actions"><div className="row-actions">
            {leave.status === 'PENDING' && <><button className="small primary" disabled={!!busyAction} onClick={() => void decide(leave, 'APPROVED')}>{busyAction === `${leave._id}:APPROVED` ? 'Approving…' : 'Approve'}</button><button className="small" disabled={!!busyAction} onClick={() => void decide(leave, 'REJECTED')}>{busyAction === `${leave._id}:REJECTED` ? 'Rejecting…' : 'Reject'}</button></>}
            <button className="small danger" disabled={!!busyAction} onClick={() => remove(leave)}>Delete</button>
          </div></td>
        </tr>) : <tr><td colSpan={7}>No leave records{status ? ` with status ${status.toLowerCase()}` : ''}.</td></tr>}
      </tbody></table></div>
    </div>
    {creating && <Modal title="Record leave" eyebrow="LEAVE" onClose={() => setCreating(false)}>
      <form className="form-grid" onSubmit={create}>
        <label className="span-all">Employee<SearchSelect label="Employee" value={form.employeeId} onChange={employeeId => setForm({ ...form, employeeId })} placeholder="Select employee" searchPlaceholder="Search name or ID" options={employeeOptions(employees)} required /></label>
        <label>Leave type<SearchSelect label="Leave type" value={form.leaveType} onChange={leaveType => setForm({ ...form, leaveType })} options={LEAVE_TYPES.map(([value, label]) => ({ value, label }))} /></label>
        <label>Status<SearchSelect label="Status" value={form.status} onChange={status => setForm({ ...form, status })} options={[{ value: 'APPROVED', label: 'Approved' }, { value: 'PENDING', label: 'Pending' }]} /></label>
        <label>From<DatePicker label="From" value={form.startDate} onChange={value => setForm({ ...form, startDate: value, endDate: !form.endDate || form.endDate < value ? value : form.endDate })} required /></label>
        <label>To<DatePicker label="To" value={form.endDate} min={form.startDate} rangeStart={form.startDate} onChange={value => setForm({ ...form, endDate: value })} required /></label>
        <label className="span-all">Reason<input value={form.reason} onChange={event => setForm({ ...form, reason: event.target.value })} placeholder="Optional" /></label>
        <Notice kind="error">{error}</Notice>
        <div className="form-actions span-all"><button type="button" onClick={() => setCreating(false)}>Cancel</button><button className="primary" type="submit" disabled={busyAction === 'create'}>{busyAction === 'create' ? 'Saving…' : 'Save leave'}</button></div>
      </form>
    </Modal>}
  </Shell>;
}
