import React, { useEffect, useState } from 'react';
import { DatePicker, MonthPicker } from '../DatePicker';
import { SearchSelect, employeeOptions } from '../SearchSelect';
import { api, type Session } from '../session';
import { businessDate, businessMonth, formatDate, formatMonth } from '../dates';
import { confirmDialog, Modal, Notice, PageHeader, Shell } from '../Shell';
import { leaveDayCount, paidLabel, PaidLeaveChoice } from '../PaidLeaveChoice';

// Whether leave is paid is chosen separately (paid leave or LOP); 'Unpaid' stays only to label older leave.
const LEAVE_TYPES = [['CASUAL', 'Casual'], ['SICK', 'Sick'], ['EARNED', 'Earned'], ['OTHER', 'Other']];
const TYPE_LABELS: Record<string, string> = { ...Object.fromEntries(LEAVE_TYPES), UNPAID: 'Unpaid' };
const statusTone: Record<string, string> = { APPROVED: 'tag-good', REJECTED: 'tag-bad', PENDING: 'tag-warn' };
const dayCount = (value: number) => `${value} day${value === 1 ? '' : 's'}`;
type Balances = { month: string; policyStartMonth: string; rows: Array<{ employeeId: string; name: string; opening: number | null; paid: number | null; unpaid: number | null; closing: number | null; pendingPaid?: number; available?: number | null }> };

export default function AdminLeave({ session }: { session: Session }) {
  const [leaves, setLeaves] = useState<any[]>([]);
  const [employees, setEmployees] = useState<any[]>([]);
  const [search, setSearch] = useState('');
  const [status, setStatus] = useState('PENDING');
  const [loading, setLoading] = useState(true);
  const [busyAction, setBusyAction] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);
  const [form, setForm] = useState({ employeeId: '', leaveType: 'CASUAL', startDate: businessDate(), endDate: businessDate(), reason: '', status: 'APPROVED', usePaidLeave: false });
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');
  const [balanceMonth, setBalanceMonth] = useState(businessMonth());
  const [balances, setBalances] = useState<Balances | null>(null);
  const [balanceSearch, setBalanceSearch] = useState('');
  const [formBalance, setFormBalance] = useState<Balances['rows'][number] | null | undefined>(null);

  const load = async () => {
    setLoading(true);
    const params = new URLSearchParams();
    if (search.trim()) params.set('search', search.trim());
    if (status) params.set('status', status);
    try { setLeaves(await api(`/admin/leaves?${params}`, {}, session)); } catch (e) { setError((e as Error).message); } finally { setLoading(false); }
  };
  const loadBalances = async () => { try { setBalances(await api(`/admin/leaves/balances?month=${balanceMonth}`, {}, session)); } catch (e) { setError(`Paid leave balances could not be loaded: ${(e as Error).message}`); } };
  useEffect(() => { void load(); }, [status]);
  useEffect(() => { void loadBalances(); }, [balanceMonth]);
  // Balance of the employee being given leave, in the month the leave starts.
  useEffect(() => {
    setFormBalance(null);
    if (!creating || !form.employeeId || !form.startDate) return;
    setFormBalance(undefined);
    let current = true;
    api(`/admin/leaves/balances?month=${form.startDate.slice(0, 7)}`, {}, session).then((result: Balances) => { if (current) setFormBalance(result.rows.find(row => row.employeeId === form.employeeId) ?? null); }).catch(() => { if (current) setFormBalance(null); });
    return () => { current = false; };
  }, [creating, form.employeeId, form.startDate.slice(0, 7)]);
  useEffect(() => { void api('/admin/employees', {}, session).then(rows => setEmployees(rows.filter((row: any) => row.status === 'ACTIVE'))).catch(e => setError(`Employees could not be loaded: ${e.message}`)); }, []);

  const act = async (id: string, task: () => Promise<void>) => { setBusyAction(id); setMessage(''); setError(''); try { await task(); await Promise.all([load(), loadBalances()]); } catch (e) { setError((e as Error).message); } finally { setBusyAction(null); } };
  const decide = (leave: any, next: 'APPROVED' | 'REJECTED') => act(`${leave._id}:${next}`, async () => { await api(`/admin/leaves/${leave._id}`, { method: 'PATCH', body: JSON.stringify({ status: next }) }, session); setMessage(`Leave for ${leave.employeeName} ${next === 'APPROVED' ? 'approved' : 'rejected'}.`); });
  const remove = async (leave: any) => { if (await confirmDialog({ title: 'Delete this leave?', message: `${leave.employeeName}'s ${String(leave.leaveType).toLowerCase()} leave from ${formatDate(leave.startDate, { weekday: false })}${leave.endDate !== leave.startDate ? ` to ${formatDate(leave.endDate, { weekday: false })}` : ''} will be removed.${leave.status === 'APPROVED' ? ' Payroll for that month will need to be reviewed again.' : ''}`, confirmLabel: 'Delete leave', danger: true })) void act(`${leave._id}:delete`, async () => { await api(`/admin/leaves/${leave._id}`, { method: 'DELETE' }, session); setMessage('Leave record deleted.'); }); };
  // undefined while loading, null when no limit applies (before the policy starts)
  const formAvailable = formBalance === undefined ? undefined : formBalance && formBalance.closing !== null ? formBalance.available ?? formBalance.closing : null;
  const create = (event: React.FormEvent) => { event.preventDefault(); void act('create', async () => {
    if (form.endDate < form.startDate) throw new Error('The end date must be on or after the start date.');
    const usePaidLeave = form.usePaidLeave && !!formAvailable;
    await api('/admin/leaves', { method: 'POST', body: JSON.stringify({ ...form, usePaidLeave }) }, session);
    setCreating(false); setForm({ ...form, employeeId: '', reason: '', usePaidLeave: false }); setMessage(`Leave recorded${usePaidLeave ? ' using paid leave' : ' as LOP'}.`);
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
          <td data-label="Type">{TYPE_LABELS[leave.leaveType] ?? leave.leaveType} leave{paidLabel(leave) && <> {paidLabel(leave)}</>}</td>
          <td data-label="Dates">{formatDate(leave.startDate, { weekday: false })}{leave.endDate !== leave.startDate ? ` – ${formatDate(leave.endDate, { weekday: false })}` : ''}</td>
          <td data-label="Days">{leave.days}</td>
          <td data-label="Reason" className="cell-wide">{leave.reason || '--'}</td>
          <td data-label="Status" className="cell-badge"><span className={`tag ${statusTone[leave.status] ?? ''}`}>{leave.status}</span></td>
          <td data-label="Actions"><div className="row-actions">
            {leave.status === 'PENDING' && <><button className="small primary" disabled={!!busyAction} onClick={() => void decide(leave, 'APPROVED')}>{busyAction === `${leave._id}:APPROVED` ? 'Approving…' : 'Approve'}</button><button className="small" disabled={!!busyAction} onClick={() => void decide(leave, 'REJECTED')}>{busyAction === `${leave._id}:REJECTED` ? 'Rejecting…' : 'Reject'}</button></>}
            <button className="small danger" disabled={!!busyAction} onClick={() => remove(leave)}>Delete</button>
          </div></td>
        </tr>) : <tr><td colSpan={7}>No leave records{status ? ` with status ${status.toLowerCase()}` : ''}.</td></tr>}
      </tbody></table></div>
    </div>
    <div className="card">
      <div className="balance-head">
        <div><h2>Paid leave balance</h2><p className="muted">1 paid day earned each month · unused days carry forward · extra leave is LOP</p></div>
        <label>Month<MonthPicker label="Month" value={balanceMonth} onChange={setBalanceMonth} /></label>
        <label className="balance-search">Search<input type="search" value={balanceSearch} onChange={event => setBalanceSearch(event.target.value)} placeholder="Employee name or ID" /></label>
      </div>
      {!balances ? <p className="muted">Loading…</p>
        : balances.month < balances.policyStartMonth ? <p className="muted">The paid leave limit starts in {formatMonth(balances.policyStartMonth)}. Before that, all leave except "Unpaid" was paid.</p>
        : (() => {
          const query = balanceSearch.trim().toLowerCase();
          const shown = balances.rows.filter(row => !query || `${row.employeeId} ${row.name}`.toLowerCase().includes(query));
          return shown.length ? <><p className="muted balance-count">{query ? `${shown.length} of ${balances.rows.length} employees` : `${balances.rows.length} employees`}</p><ul className="balance-list">{shown.map(row => <li key={row.employeeId}>
            <div className="balance-who"><strong>{row.name}</strong><span className="muted">{row.employeeId}{row.opening !== null ? ` · ${dayCount(row.opening)} available` : ''}</span></div>
            <div className="balance-tags">
              {!!row.paid && <span className="tag tag-good">{row.paid} taken</span>}
              {!!row.unpaid && <span className="tag tag-bad">{row.unpaid} LOP</span>}
              {!!row.pendingPaid && <span className="tag tag-warn">{row.pendingPaid} requested</span>}
            </div>
            <div className="balance-left"><strong className={row.closing === 0 ? 'muted' : ''}>{row.closing ?? '--'}</strong><span className="muted">left</span></div>
          </li>)}</ul></> : <p className="muted">No employees match "{balanceSearch.trim()}".</p>;
        })()}
    </div>
    {creating && <Modal title="Record leave" eyebrow="LEAVE" onClose={() => setCreating(false)}>
      <form className="form-grid" onSubmit={create}>
        <label className="span-all">Employee<SearchSelect label="Employee" value={form.employeeId} onChange={employeeId => setForm({ ...form, employeeId })} placeholder="Select employee" searchPlaceholder="Search name or ID" options={employeeOptions(employees)} required /></label>
        <label>Leave type<SearchSelect label="Leave type" value={form.leaveType} onChange={leaveType => setForm({ ...form, leaveType })} options={LEAVE_TYPES.map(([value, label]) => ({ value, label }))} /></label>
        <label>Status<SearchSelect label="Status" value={form.status} onChange={status => setForm({ ...form, status })} options={[{ value: 'APPROVED', label: 'Approved' }, { value: 'PENDING', label: 'Pending' }]} /></label>
        <label>From<DatePicker label="From" value={form.startDate} onChange={value => setForm({ ...form, startDate: value, endDate: !form.endDate || form.endDate < value ? value : form.endDate })} required /></label>
        <label>To<DatePicker label="To" value={form.endDate} min={form.startDate} rangeStart={form.startDate} onChange={value => setForm({ ...form, endDate: value })} required /></label>
        {form.employeeId && <PaidLeaveChoice who={formBalance?.name ?? 'This employee'} available={formAvailable} month={form.startDate.slice(0, 7)} days={leaveDayCount(form.startDate, form.endDate)} checked={form.usePaidLeave} onChange={usePaidLeave => setForm({ ...form, usePaidLeave })} />}
        <label className="span-all">Reason<input value={form.reason} onChange={event => setForm({ ...form, reason: event.target.value })} placeholder="Optional" /></label>
        <Notice kind="error">{error}</Notice>
        <div className="form-actions span-all"><button type="button" onClick={() => setCreating(false)}>Cancel</button><button className="primary" type="submit" disabled={busyAction === 'create'}>{busyAction === 'create' ? 'Saving…' : 'Save leave'}</button></div>
      </form>
    </Modal>}
  </Shell>;
}
