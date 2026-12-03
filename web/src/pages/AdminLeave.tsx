import React, { useEffect, useRef, useState } from 'react';
import { DatePicker, MonthPicker } from '../DatePicker';
import { SearchSelect, employeeOptions } from '../SearchSelect';
import { api, readCached, type Session } from '../session';
import { businessDate, businessMonth, formatDate, formatMonth } from '../dates';
import { confirmDialog, Modal, Notice, PageHeader, Shell } from '../Shell';
import { leaveDayCount, paidLabel, PaidLeaveChoice } from '../PaidLeaveChoice';
import { PaidLeaveEditor } from './PaidLeaveEditor';

// Whether leave is paid is chosen separately (paid leave or LOP); 'Unpaid' stays only to label older leave.
const LEAVE_TYPES = [['CASUAL', 'Casual'], ['SICK', 'Sick'], ['EARNED', 'Earned'], ['OTHER', 'Other']];
const TYPE_LABELS: Record<string, string> = { ...Object.fromEntries(LEAVE_TYPES), UNPAID: 'Unpaid' };
const statusTone: Record<string, string> = { APPROVED: 'tag-good', REJECTED: 'tag-bad', PENDING: 'tag-warn' };
const dayCount = (value: number) => `${value} day${value === 1 ? '' : 's'}`;
const PAGE_SIZE = 20;
const BALANCE_PAGE = 30;
const LONG_REASON = 140;
const STATUS_TABS: Array<[string, string]> = [['PENDING', 'Pending'], ['APPROVED', 'Approved'], ['REJECTED', 'Rejected'], ['', 'All']];
const STATUS_LABEL: Record<string, string> = { PENDING: 'Pending', APPROVED: 'Approved', REJECTED: 'Rejected' };
type Paged = { rows: any[]; total: number; page: number; pages: number; counts: Record<string, number> };
type BalanceFilter = '' | 'LOP' | 'REQUESTED' | 'NONE_LEFT' | 'ADJUSTED';
const BALANCE_FILTERS: Array<[BalanceFilter, string]> = [['', 'All'], ['LOP', 'Has LOP'], ['REQUESTED', 'Requested'], ['NONE_LEFT', 'None left'], ['ADJUSTED', 'Adjusted']];
const savedTab = () => (sessionStorage.getItem('ae-leave-tab') === 'balances' ? 'balances' : 'requests') as 'requests' | 'balances';

// An older backend answers with the plain list: treat it as one page (its counts cover only what it returned).
const normalisePage = (result: any): Paged => {
  if (!Array.isArray(result)) return { rows: result?.rows ?? [], total: result?.total ?? 0, page: result?.page ?? 1, pages: result?.pages ?? 1, counts: { PENDING: 0, APPROVED: 0, REJECTED: 0, ...result?.counts } };
  const counts: Record<string, number> = { PENDING: 0, APPROVED: 0, REJECTED: 0 };
  for (const leave of result) counts[leave.status] = (counts[leave.status] ?? 0) + 1;
  return { rows: result, total: result.length, page: 1, pages: 1, counts };
};

/** A leave reason: long ones are cut to two lines with "Read more". */
function Reason({ text }: { text?: string }) {
  const [open, setOpen] = useState(false);
  if (!text?.trim()) return <p className="leave-reason muted">No reason given</p>;
  const long = text.length > LONG_REASON;
  return <div className="leave-reason-wrap">
    <p className={`leave-reason${long && !open ? ' clamped' : ''}`}>{text}</p>
    {long && <button type="button" className="link-button" onClick={() => setOpen(value => !value)} aria-expanded={open}>{open ? 'Show less' : 'Read more'}</button>}
  </div>;
}

type Balances = { month: string; policyStartMonth: string; rows: Array<{ employeeId: string; name: string; opening: number | null; paid: number | null; unpaid: number | null; closing: number | null; pendingPaid?: number; available?: number | null; adjusted?: number }> };

export default function AdminLeave({ session }: { session: Session }) {
  const [tab, setTabState] = useState(savedTab);
  const setTab = (next: 'requests' | 'balances') => { sessionStorage.setItem('ae-leave-tab', next); setTabState(next); window.scrollTo({ top: 0 }); };
  const [leaves, setLeaves] = useState<any[]>([]);
  const [paging, setPaging] = useState<{ page: number; pages: number; total: number }>({ page: 1, pages: 1, total: 0 });
  const [counts, setCounts] = useState<Record<string, number>>({ PENDING: 0, APPROVED: 0, REJECTED: 0 });
  const [loadingMore, setLoadingMore] = useState(false);
  const [balanceFilter, setBalanceFilter] = useState<BalanceFilter>('');
  const [balanceShown, setBalanceShown] = useState(BALANCE_PAGE);
  const loadToken = useRef(0);
  const [employees, setEmployees] = useState<any[]>(() => (readCached<any[]>('/admin/employees') ?? []).filter(row => row.status === 'ACTIVE'));
  const [search, setSearch] = useState('');
  // A link from the dashboard can ask for a status (read once, then forgotten).
  const [status, setStatus] = useState(() => { const asked = sessionStorage.getItem('ae-leave-status'); return asked === 'APPROVED' || asked === 'REJECTED' || asked === '' ? asked : 'PENDING'; });
  useEffect(() => { sessionStorage.removeItem('ae-leave-status'); }, []);
  const [loading, setLoading] = useState(true);
  const [busyAction, setBusyAction] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);
  const [form, setForm] = useState({ employeeId: '', leaveType: 'CASUAL', startDate: businessDate(), endDate: businessDate(), reason: '', status: 'APPROVED', usePaidLeave: false });
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');
  const [balanceMonth, setBalanceMonth] = useState(businessMonth());
  const [balances, setBalances] = useState<Balances | null>(null);
  const [balanceSearch, setBalanceSearch] = useState('');
  const [editingBalance, setEditingBalance] = useState<Balances['rows'][number] | null>(null);
  const [formBalance, setFormBalance] = useState<Balances['rows'][number] | null | undefined>(null);

  // One page of requests at a time; "Show more" adds the next page. An answer is used only if it is still the latest request.
  const pagePath = (page: number) => {
    const params = new URLSearchParams({ page: String(page), limit: String(PAGE_SIZE) });
    if (search.trim()) params.set('search', search.trim());
    if (status) params.set('status', status);
    return `/admin/leaves?${params}`;
  };
  const fetchPage = (page: number) => api(pagePath(page), {}, session).then(normalisePage);
  const load = async () => {
    const token = ++loadToken.current;
    // Seen this list before (this session): show it at once while the latest loads.
    const seen = readCached(pagePath(1));
    if (seen !== undefined) { const result = normalisePage(seen); setLeaves(result.rows); setPaging(result); setCounts(result.counts); setLoading(false); }
    else setLoading(true);
    try {
      const result = await fetchPage(1);
      if (token !== loadToken.current) return;
      setLeaves(result.rows); setPaging(result); setCounts(result.counts);
    } catch (e) { if (token === loadToken.current) setError((e as Error).message); } finally { if (token === loadToken.current) setLoading(false); }
  };
  const loadMore = async () => {
    const token = loadToken.current;
    setLoadingMore(true);
    try {
      const result = await fetchPage(paging.page + 1);
      if (token !== loadToken.current) return;
      setLeaves(current => [...current, ...result.rows.filter(row => !current.some(item => item._id === row._id))]); setPaging(result); setCounts(result.counts);
    } catch (e) { setError((e as Error).message); } finally { setLoadingMore(false); }
  };
  const loadBalances = async () => { const seen = readCached(`/admin/leaves/balances?month=${balanceMonth}`); if (seen !== undefined) setBalances(seen); try { setBalances(await api(`/admin/leaves/balances?month=${balanceMonth}`, {}, session)); } catch (e) { setError(`Paid leave balances could not be loaded: ${(e as Error).message}`); } };
  useEffect(() => { void load(); }, [status]);
  // Search as you type, after a short pause.
  const firstSearch = useRef(true);
  useEffect(() => { if (firstSearch.current) { firstSearch.current = false; return; } const timer = window.setTimeout(() => void load(), 350); return () => window.clearTimeout(timer); }, [search]);
  useEffect(() => { setBalanceShown(BALANCE_PAGE); }, [balanceMonth, balanceSearch, balanceFilter]);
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
    <div className="leave-tabs" role="tablist" aria-label="Leave">
      <button type="button" role="tab" aria-selected={tab === 'requests'} className={tab === 'requests' ? 'active' : ''} onClick={() => setTab('requests')}>Requests{counts.PENDING > 0 && <span className="tab-count" aria-label={`${counts.PENDING} pending`}>{counts.PENDING}</span>}</button>
      <button type="button" role="tab" aria-selected={tab === 'balances'} className={tab === 'balances' ? 'active' : ''} onClick={() => setTab('balances')}>Paid leave balance</button>
    </div>
    {tab === 'requests' ? <div className="card">
      <div className="leave-filters">
        <div className="segmented status-tabs">{STATUS_TABS.map(([value, label]) => {
          const count = value ? counts[value] : counts.PENDING + counts.APPROVED + counts.REJECTED;
          return <button type="button" key={label} className={status === value ? 'active' : ''} onClick={() => setStatus(value)}>{label}<span className="seg-count">{count}</span></button>;
        })}</div>
        <input type="search" className="leave-search" value={search} onChange={event => setSearch(event.target.value)} placeholder="Search employee name or ID" aria-label="Search employee" />
      </div>
      {loading ? <p className="muted">Loading…</p> : leaves.length ? <>
        <p className="muted list-count">{paging.total} {status ? STATUS_LABEL[status].toLowerCase() : ''} request{paging.total === 1 ? '' : 's'}{search.trim() ? ` for "${search.trim()}"` : ''}{status === 'PENDING' ? ' · soonest first' : ''}</p>
        <ul className="leave-list">{leaves.map(leave => <li key={leave._id} className={`leave-item status-${String(leave.status).toLowerCase()}`}>
          <div className="leave-item-head">
            <div className="leave-who"><strong>{leave.employeeName}</strong><small className="muted">{leave.employeeId}</small></div>
            <span className={`tag ${statusTone[leave.status] ?? ''}`}>{STATUS_LABEL[leave.status] ?? leave.status}</span>
          </div>
          <div className="leave-facts">
            <span className="leave-dates">{formatDate(leave.startDate, { weekday: false })}{leave.endDate !== leave.startDate ? ` – ${formatDate(leave.endDate, { weekday: false })}` : ''}</span>
            <span>{dayCount(leave.days)}</span>
            <span>{TYPE_LABELS[leave.leaveType] ?? leave.leaveType} leave{paidLabel(leave) && <> {paidLabel(leave)}</>}</span>
          </div>
          <Reason text={leave.reason} />
          <div className="row-actions">
            {leave.status === 'PENDING' && <><button className="small primary" disabled={!!busyAction} onClick={() => void decide(leave, 'APPROVED')}>{busyAction === `${leave._id}:APPROVED` ? 'Approving…' : 'Approve'}</button><button className="small" disabled={!!busyAction} onClick={() => void decide(leave, 'REJECTED')}>{busyAction === `${leave._id}:REJECTED` ? 'Rejecting…' : 'Reject'}</button></>}
            <button className="small danger ghost-danger" disabled={!!busyAction} onClick={() => remove(leave)}>Delete</button>
          </div>
        </li>)}</ul>
        {paging.page < paging.pages && <div className="show-more"><button type="button" disabled={loadingMore} onClick={() => void loadMore()}>{loadingMore ? 'Loading…' : `Show ${Math.min(PAGE_SIZE, paging.total - leaves.length)} more`}</button><small className="muted">Showing {leaves.length} of {paging.total}</small></div>}
      </> : <div className="empty-state"><strong>{search.trim() ? `No requests for "${search.trim()}"` : status === 'PENDING' ? 'No pending requests' : 'No leave records'}</strong><span className="muted">{status === 'PENDING' && !search.trim() ? 'New requests from employees will show here.' : 'Try another status or search.'}</span></div>}
    </div>
    : <div className="card">
      <div className="balance-head">
        <p className="muted balance-policy">1 paid day earned each month · unused days carry forward · extra leave is LOP</p>
        <label>Month<MonthPicker label="Month" value={balanceMonth} onChange={setBalanceMonth} /></label>
        <label className="balance-search">Search<input type="search" value={balanceSearch} onChange={event => setBalanceSearch(event.target.value)} placeholder="Name or ID" /></label>
      </div>
      {!balances ? <p className="muted">Loading…</p>
        : balances.month < balances.policyStartMonth ? <p className="muted">The paid leave limit starts in {formatMonth(balances.policyStartMonth)}. Before that, all leave except "Unpaid" was paid.</p>
        : (() => {
          const query = balanceSearch.trim().toLowerCase();
          const matches = (row: Balances['rows'][number], filter: BalanceFilter) => filter === 'LOP' ? !!row.unpaid : filter === 'REQUESTED' ? !!row.pendingPaid : filter === 'NONE_LEFT' ? row.closing === 0 : filter === 'ADJUSTED' ? !!row.adjusted : true;
          const searched = balances.rows.filter(row => !query || `${row.employeeId} ${row.name}`.toLowerCase().includes(query));
          const shown = searched.filter(row => matches(row, balanceFilter));
          return <>
            <div className="chip-row" role="group" aria-label="Show">{BALANCE_FILTERS.map(([value, label]) => {
              const count = searched.filter(row => matches(row, value)).length;
              return (value === '' || count > 0 || balanceFilter === value) && <button type="button" key={label} className={`chip${balanceFilter === value ? ' active' : ''}`} aria-pressed={balanceFilter === value} onClick={() => setBalanceFilter(value)}>{label} <span>{count}</span></button>;
            })}</div>
            {shown.length ? <><ul className="balance-list">{shown.slice(0, balanceShown).map(row => <li key={row.employeeId}>
              <div className="balance-who"><strong>{row.name}</strong><span className="muted">{row.employeeId}{row.opening !== null ? ` · ${dayCount(row.opening)} available` : ''}</span></div>
              <div className="balance-tags">
                {!!row.paid && <span className="tag tag-good">{row.paid} taken</span>}
                {!!row.unpaid && <span className="tag tag-bad">{row.unpaid} LOP</span>}
                {!!row.pendingPaid && <span className="tag tag-warn">{row.pendingPaid} requested</span>}
                {!!row.adjusted && <span className="tag" title="Changed by an admin this month">{row.adjusted > 0 ? '+' : ''}{row.adjusted} adjusted</span>}
              </div>
              <div className="balance-left"><strong className={row.closing === 0 ? 'muted' : ''}>{row.closing ?? '--'}</strong><span className="muted">left</span></div>
              {row.closing !== null && balances.month <= businessMonth() && <button type="button" className="small ghost balance-edit" onClick={() => setEditingBalance(row)} aria-label={`Edit paid leave for ${row.name}`}>Edit</button>}
            </li>)}</ul>
            {shown.length > balanceShown && <div className="show-more"><button type="button" onClick={() => setBalanceShown(value => value + BALANCE_PAGE)}>Show {Math.min(BALANCE_PAGE, shown.length - balanceShown)} more</button><small className="muted">Showing {balanceShown} of {shown.length}</small></div>}
            </> : <p className="muted">{query ? `No employees match "${balanceSearch.trim()}".` : 'No employees in this group.'}</p>}
          </>;
        })()}
    </div>}
    {editingBalance && balances && <PaidLeaveEditor session={session} row={editingBalance} month={balances.month} onClose={() => setEditingBalance(null)} onSaved={text => { setEditingBalance(null); setMessage(text); void loadBalances(); }} />}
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
