import React, { useEffect, useState } from 'react';
import { DatePicker, MonthPicker } from './DatePicker';
import { SearchSelect, employeeOptions } from './SearchSelect';
import { ApiError, authorizedFetch, downloadFile, type Session, readCached } from './session';
import { businessMonth, daysInMonth, formatMonth } from './dates';
import { confirmDialog, Empty, Modal, Notice, PageHeader, Shell } from './Shell';
import { markSalarySlipsSeen } from './NotificationBell';

type Props = { session: Session; onLogout: () => void; onNavigate: (page: any) => void; api: (path: string, init?: RequestInit, session?: Session) => Promise<any>; Shell?: any };

const EARNINGS = [['basicSalary', 'Basic salary'], ['hra', 'HRA'], ['otherAllowances', 'Other allowances'], ['bonus', 'Bonus'], ['overtime', 'Overtime'], ['otherEarnings', 'Other earnings']] as const;
const DEDUCTIONS = [['pf', 'PF'], ['professionalTax', 'Professional tax'], ['tds', 'TDS']] as const;
const STATUS_TAG: Record<string, string> = { GENERATED: 'tag-warn', APPROVED: '', PUBLISHED: 'tag-good' };
const STATUS_LABEL: Record<string, string> = { GENERATED: 'Needs approval', APPROVED: 'Approved', PUBLISHED: 'Published' };
type Transition = 'approve' | 'publish' | 'unpublish';
const TRANSITION_MESSAGE: Record<Transition, string> = {
  approve: 'Approved. Publish it to make the slip visible to the employee.',
  publish: 'Published. The employee can now download this slip.',
  unpublish: 'Unpublished. The employee can no longer see this slip. Edit it if needed, then publish it again.'
};

/** Previous month: payroll is normally run after a month has finished. */
function lastMonth() { const [year, month] = businessMonth().split('-').map(Number); return month === 1 ? `${year - 1}-12` : `${year}-${String(month - 1).padStart(2, '0')}`; }
const money = (currency: string | undefined, value: unknown) => `${currency || 'INR'} ${Number(value || 0).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const num = (value: unknown) => { const n = Number(value); return Number.isFinite(n) && n >= 0 ? n : 0; };
const PENDING_SHOWN = 12;
type SplitLine = { field: string; label: string; percent: number };
/** Mirrors the server's split for display (the server stores the real amounts): each line rounded, the last takes the remainder. */
const splitAmounts = (gross: number, split: SplitLine[]) => {
  const total = Math.round(Math.max(0, gross) * 100) / 100;
  let allocated = 0;
  return split.map((line, index) => {
    const amount = index === split.length - 1 ? Math.round((total - allocated) * 100) / 100 : Math.round(total * line.percent) / 100;
    allocated = Math.round((allocated + amount) * 100) / 100;
    return { ...line, amount };
  });
};
function SplitPreview({ gross, split }: { gross: number; split: SplitLine[] }) {
  if (!split.length) return null;
  return <div className="pr-split" aria-label="Salary breakup">
    {splitAmounts(gross, split).map(line => <div key={line.field}><span>{line.label} <em>{line.percent}%</em></span><strong>{rupees(line.amount)}</strong></div>)}
  </div>;
}
const rupees = (value: number) => `${value < 0 ? '−' : ''}₹${Math.abs(value).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const initials = (name: unknown) => String(name || '?').trim().split(/\s+/).slice(0, 2).map(part => part[0]?.toUpperCase() ?? '').join('') || '?';
function MoneyInput({ value, onChange, required }: { value: string; onChange: (value: string) => void; required?: boolean }) {
  return <span className="pr-money"><span aria-hidden="true">₹</span><input type="number" min={0} step="0.01" inputMode="decimal" value={value} onFocus={event => event.currentTarget.select()} onChange={event => onChange(event.target.value)} required={required} /></span>;
}
/** LOP is counted in half days and cannot exceed the days in the month. */
const lopDaysProblem = (value: string, daysInPeriod: number) => {
  const n = Number(value);
  if (value.trim() === '' || !Number.isFinite(n) || n < 0) return 'Enter the LOP days (0 or more).';
  if (!Number.isInteger(n * 2)) return 'LOP days must be in steps of half a day (e.g. 2 or 2.5).';
  if (n > daysInPeriod) return `LOP days cannot be more than the ${daysInPeriod} days in the month.`;
  return '';
};
const download = (row: any, employee: boolean) => downloadFile(`/${employee ? 'employee' : 'admin'}/payroll/${row._id}/slip.pdf`, `${row.salarySlipReference || `salary-slip-${row.period}`}.pdf`);

export default function PayrollPage({ session, api, employee = false }: Props & { employee?: boolean }) {
  return employee ? <EmployeeSlips session={session} api={api} /> : <AdminPayroll session={session} api={api} />;
}

// ---- employee ----------------------------------------------------------------

function EmployeeSlips({ session, api }: { session: Session; api: Props['api'] }) {
  const [rows, setRows] = useState<any[]>(() => readCached('/employee/payroll') ?? []);
  const [loaded, setLoaded] = useState(() => readCached('/employee/payroll') !== undefined);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState('');
  useEffect(() => { void api('/employee/payroll', {}, session).then(list => {
    setRows(list ?? []);
    // Opening this page counts as seeing every slip: clear them from the notification bell.
    if ((list ?? []).some((row: any) => row.employeeNotifiedAt && !row.employeeSeenAt)) void markSalarySlipsSeen(session);
  }).catch(e => setError(e.message)).finally(() => setLoaded(true)); }, []);
  const get = async (row: any) => { setBusy(row._id); setError(''); try { await download(row, true); } catch (e) { setError(`Download failed: ${(e as Error).message}`); } finally { setBusy(''); } };

  return <Shell title="Salary slips" session={session}>
    <PageHeader eyebrow="PAYROLL" title="Salary slips" subtitle="Your published salary slips. Download any month as a PDF." />
    <Notice kind="error" onClose={() => setError('')}>{error}</Notice>
    <div className="card">
      {!loaded ? <Empty>Loading…</Empty> : rows.length ? <ul className="slip-list">{rows.map(row => <li key={row._id}>
        <div><strong>{formatMonth(row.period)}{row.employeeNotifiedAt && !row.employeeSeenAt && <span className="tag tag-good slip-new">New</span>}</strong><span className="muted">{row.presentDays ?? 0} days present{Number(row.lopDays) ? ` · ${row.lopDays} LOP day${Number(row.lopDays) === 1 ? '' : 's'}` : ''}</span></div>
        <div className="slip-amount"><span className="muted">Net pay</span><strong>{money(row.currency, row.netSalary)}</strong></div>
        <button className="small" disabled={busy === row._id} onClick={() => void get(row)}>{busy === row._id ? 'Downloading…' : 'Download PDF'}</button>
      </li>)}</ul> : <Empty>No salary slips yet. They appear here once the office publishes payroll.</Empty>}
    </div>
  </Shell>;
}

// ---- admin --------------------------------------------------------------------

function AdminPayroll({ session, api }: { session: Session; api: Props['api'] }) {
  const [period, setPeriod] = useState(lastMonth());
  const [rows, setRows] = useState<any[]>([]);
  const [employees, setEmployees] = useState<any[]>([]);
  const [loaded, setLoaded] = useState(false);
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');
  const [busyRow, setBusyRow] = useState('');
  const [editing, setEditing] = useState<any>(null);
  const [viewing, setViewing] = useState<any>(null);
  const [nextUp, setNextUp] = useState<any>(null);
  const [split, setSplit] = useState<SplitLine[]>([]);
  const [showStructure, setShowStructure] = useState(false);

  // Generate panel
  const [employeeId, setEmployeeId] = useState('');
  const [preview, setPreview] = useState<any>(null);
  const [previewing, setPreviewing] = useState(false);
  const [generating, setGenerating] = useState(false);
  const [incompleteAcknowledged, setIncompleteAcknowledged] = useState(false);
  const [manual, setManual] = useState({ gross: '', pf: '', professionalTax: '', tds: '', otherDeductions: '', lopDays: '', lopReason: '' });

  const load = async () => {
    if (!/^\d{4}-\d{2}$/.test(period)) return;
    const result = await api(`/admin/payroll?period=${period}`, {}, session);
    setRows(result.rows ?? []); setLoaded(true);
  };
  useEffect(() => { void api('/admin/payroll/config', {}, session).then(config => setSplit(config?.earningsSplit ?? [])).catch(() => { /* breakup preview is optional */ }); }, []);
  useEffect(() => { void api('/admin/employees', {}, session).then(list => setEmployees((list ?? []).filter((item: any) => item.status === 'ACTIVE' || item.leavingDate))).catch(e => setError(`Employees could not be loaded: ${e.message}`)); }, []);
  useEffect(() => {
    const cached = readCached(`/admin/payroll?period=${period}`);
    setRows(cached?.rows ?? []); setLoaded(cached !== undefined); setPreview(null);
    void load().catch(e => { setError(e.message); setLoaded(true); }); }, [period]);

  const pick = async (id: string) => {
    setEmployeeId(id); setPreview(null); setError(''); setIncompleteAcknowledged(false); if (id) setNextUp(null);
    if (!id) return;
    // A fresh payroll starts with every amount at zero; nothing is carried over from salary settings.
    setManual({ gross: '0', pf: '0', professionalTax: '0', tds: '0', otherDeductions: '0', lopDays: '', lopReason: '' });
    setPreviewing(true);
    try {
      const loaded = await api(`/admin/payroll/preview?period=${period}&employeeId=${encodeURIComponent(id)}`, {}, session);
      setPreview(loaded);
      // LOP starts at the value calculated from attendance; the admin can correct it before generating.
      setManual(current => ({ ...current, lopDays: String(num(loaded?.attendance?.lopDays)), lopReason: '' }));
    }
    catch (e) { setError(/salary configuration/i.test((e as Error).message) ? 'This employee has no salary settings yet. Use “Salary settings” (top right) to add their salary first.' : (e as Error).message); }
    finally { setPreviewing(false); }
  };

  const generate = async (event: React.FormEvent) => {
    event.preventDefault(); setError(''); setMessage('');
    if (!preview) return setError('Pick an employee to load their attendance first.');
    if (!(num(manual.gross) > 0)) return setError('Enter the monthly gross salary.');
    const lopProblem = lopDaysProblem(manual.lopDays, days);
    if (lopProblem) return setError(lopProblem);
    if (incompleteDays > 0 && !incompleteAcknowledged) return setError('Confirm the days without a punch-out before generating.');
    setGenerating(true);
    try {
      const result = await api('/admin/payroll/generate-manual', { method: 'POST', body: JSON.stringify({ period, employeeId, monthlyGrossSalary: num(manual.gross), lopDays: num(manual.lopDays), ...(lopChanged && manual.lopReason.trim() ? { lopReason: manual.lopReason.trim() } : {}), ...(incompleteDays > 0 ? { acknowledgeIncompleteAttendance: incompleteAcknowledged } : {}), pf: num(manual.pf), professionalTax: num(manual.professionalTax), tds: num(manual.tds), otherDeductions: num(manual.otherDeductions) }) }, session);
      setMessage(`Payroll generated for ${result.employeeSnapshot?.name || employeeId}. View it below, then approve and publish.`);
      setNextUp(pending.find(person => person.employeeId !== employeeId) ?? null);
      setEmployeeId(''); setPreview(null); await load();
    } catch (e) { setError((e as Error).message); } finally { setGenerating(false); }
  };

  /** Move a slip through approve / publish / unpublish. Returns the updated record, or null if nothing changed. */
  const transition = async (row: any, action: Transition, confirmReviewed = false): Promise<any | null> => {
    const name = row.employeeSnapshot?.name || row.employeeId;
    if (action === 'publish' && !confirmReviewed && !await confirmDialog({ title: 'Publish this salary slip?', message: `${name} will be able to see and download the ${formatMonth(row.period)} slip (net pay ${money(row.currency, row.netSalary)}).`, confirmLabel: 'Publish slip' })) return null;
    if (action === 'unpublish' && !await confirmDialog({ title: 'Unpublish this salary slip?', message: `${name} will no longer see the ${formatMonth(row.period)} slip. It goes back to “Approved”, so you can check or edit it and publish it again.`, confirmLabel: 'Unpublish', danger: true })) return null;
    setBusyRow(row._id); setError(''); setMessage('');
    try {
      const updated = await api(`/admin/payroll/${row._id}/${action}`, { method: 'POST', body: JSON.stringify(confirmReviewed ? { confirmReviewed: true } : {}) }, session);
      setMessage(TRANSITION_MESSAGE[action]);
      await load();
      return updated;
    } catch (e) {
      if (action === 'approve' && e instanceof ApiError && e.code === 'REVIEW_REQUIRED' && await confirmDialog({ title: 'This payroll needs review', message: e.message, confirmLabel: 'Approve anyway' })) { setBusyRow(''); return transition(row, action, true); }
      setError((e as Error).message);
      return null;
    } finally { setBusyRow(''); }
  };
  const remove = async (row: any) => {
    if (!await confirmDialog({ title: 'Delete this salary slip?', message: `The ${formatMonth(row.period)} slip for ${row.employeeSnapshot?.name || row.employeeId} will be removed.${row.status === 'PUBLISHED' ? ' The employee will no longer see it.' : ''}`, confirmLabel: 'Delete slip', danger: true })) return;
    setBusyRow(row._id); setError('');
    try { await api(`/admin/payroll/${row._id}`, { method: 'DELETE' }, session); setMessage('Salary slip deleted.'); await load(); } catch (e) { setError((e as Error).message); } finally { setBusyRow(''); }
  };
  const get = async (row: any) => { setBusyRow(row._id); try { await download(row, false); } catch (e) { setError(`Download failed: ${(e as Error).message}`); } finally { setBusyRow(''); } };

  const days = /^\d{4}-\d{2}$/.test(period) ? daysInMonth(period) : 30;
  const calculatedLop = num(preview?.attendance?.lopDays);
  const lop = num(manual.lopDays);
  const lopChanged = preview && manual.lopDays !== '' && lop !== calculatedLop;
  // Mirrors the server: with LOP overridden, each LOP day removed counts as a day present.
  const attendancePresent = num(preview?.attendance?.presentDays ?? preview?.attendance?.present);
  // Days punched in without a punch-out are paid, so the slip counts them as present (unless moved into LOP).
  const incompleteDays = num(preview?.attendance?.incompleteAttendanceDays);
  const presentWithIncomplete = attendancePresent + incompleteDays;
  const slipPresent = lopChanged ? Math.min(Math.max(0, num(preview?.attendance?.totalWorkingDays) - num(preview?.attendance?.paidLeaveDays)), Math.max(0, presentWithIncomplete + calculatedLop - lop)) : presentWithIncomplete;
  const lopDeduction = (num(manual.gross) / days) * lop;
  const net = num(manual.gross) - lopDeduction - num(manual.pf) - num(manual.professionalTax) - num(manual.tds) - num(manual.otherDeductions);
  const totals = rows.reduce((sum, row) => ({ gross: sum.gross + num(row.grossEarnings), net: sum.net + num(row.netSalary) }), { gross: 0, net: 0 });
  const done = new Set(rows.map(row => row.employeeId));
  const pending = employees.filter(person => person.status === 'ACTIVE' && !done.has(person.employeeId)).sort((a, b) => String(a.name).localeCompare(String(b.name)));
  const staffCount = Math.max(employees.filter(person => person.status === 'ACTIVE').length, done.size);
  const generatedCount = done.size;
  const selected = employees.find(person => person.employeeId === employeeId);
  const dailyRate = num(manual.gross) / days;

  return <Shell title="Payroll" session={session}>
    <PageHeader eyebrow="ADMINISTRATION" title="Payroll" subtitle="Generate each employee's salary from their attendance, then approve and publish the slips." actions={<button onClick={() => setShowStructure(true)}>Salary settings</button>} />
    <Notice kind="success" onClose={() => { setMessage(''); setNextUp(null); }} actions={nextUp ? <button className="small primary" onClick={() => { const id = nextUp.employeeId; setMessage(''); setNextUp(null); void pick(id); }}>Next: {nextUp.name}</button> : undefined}>{message}</Notice>
    <Notice kind="error" onClose={() => setError('')}>{error}</Notice>

    <div className="card pr-run">
      <div className="pr-run-head">
        <div><h2>Run payroll</h2><p className="muted">Choose an employee, check their attendance and pay, then generate the slip.</p></div>
        {staffCount > 0 && <div className="pr-progress" role="status" aria-label={`${generatedCount} of ${staffCount} payslips generated for ${formatMonth(period)}`}>
          <span><strong>{generatedCount}</strong> of {staffCount} generated</span>
          <div className="pr-progress-track"><div className="pr-progress-fill" style={{ width: `${Math.min(100, Math.round((generatedCount / staffCount) * 100))}%` }} /></div>
        </div>}
      </div>
      <div className="toolbar">
        <label>Payroll month<MonthPicker label="Payroll month" value={period} max={businessMonth()} onChange={value => value && setPeriod(value)} required /></label>
        <label className="grow">Employee<SearchSelect label="Employee" value={employeeId} onChange={value => void pick(value)} placeholder="Search or choose an employee" searchPlaceholder="Search name or ID" options={employeeOptions(employees).map(option => ({ ...option, label: done.has(option.value) ? `${option.label} · generated` : option.label }))} /></label>
      </div>

      {!employeeId && <>
        {pending.length > 0 ? <div className="pr-pending">
          <p className="pr-label">Still to generate · {pending.length}</p>
          <div className="pr-chips">
            {pending.slice(0, PENDING_SHOWN).map(person => <button type="button" className="pr-chip" key={person.employeeId} onClick={() => void pick(person.employeeId)}>
              <span className="pr-avatar" aria-hidden="true">{initials(person.name)}</span><span><strong>{person.name}</strong><small>{person.employeeId}</small></span>
            </button>)}
            {pending.length > PENDING_SHOWN && <span className="pr-more muted">+{pending.length - PENDING_SHOWN} more · use the search above</span>}
          </div>
        </div> : staffCount > 0 && loaded ? <p className="pr-all-done">✓ Payroll is generated for everyone in {formatMonth(period)}. View, approve and publish the slips below.</p> : null}
        <ol className="pr-steps">
          <li><span>1</span><div><strong>Choose an employee</strong><small>for {formatMonth(period)}</small></div></li>
          <li><span>2</span><div><strong>Check pay</strong><small>attendance, LOP and deductions</small></div></li>
          <li><span>3</span><div><strong>Generate</strong><small>then view, approve and publish below</small></div></li>
        </ol>
      </>}

      {previewing && <Empty>Loading attendance…</Empty>}
      {preview && <form className="pr-builder" onSubmit={generate}>
        <div className="pr-builder-main">
          <section className="pr-section">
            <header><h3>Attendance</h3><span className="muted">{formatMonth(period)} · {days} days</span></header>
            <div className="metric-grid">
              <div><span>Present</span><strong>{attendancePresent}</strong>{slipPresent !== attendancePresent ? <small>Slip shows {slipPresent}</small> : null}</div>
              <div><span>Working days</span><strong>{preview.attendance.totalWorkingDays ?? 0}</strong></div>
              <div><span>Paid leave</span><strong>{preview.attendance.paidLeaveDays ?? 0}</strong></div>
              <div><span>Late marks</span><strong>{preview.attendance.lateMarks ?? 0}</strong>{preview.attendance.lateAdjustment ? <small className="bad">{preview.attendance.lateAdjustment === 1 ? '= 1 day LOP' : '= ½ day LOP'}</small> : null}</div>
              <div><span>Half days</span><strong>{preview.attendance.halfDayMarks ?? 0}</strong></div>
              <div><span>LOP days</span><strong className={calculatedLop ? 'bad' : ''}>{calculatedLop}</strong>{lopChanged ? <small>Using {lop}</small> : null}</div>
            </div>
            {incompleteDays > 0 && <div className="pr-incomplete" role="group" aria-label="Days without a punch-out">
              <Notice kind="warning" title={`${incompleteDays} day${incompleteDays === 1 ? '' : 's'} not punched out`}>
                The employee punched in but did not punch out on {incompleteDays === 1 ? 'this day' : 'these days'}. They are paid and counted as present on the slip. If the employee did not work {incompleteDays === 1 ? 'it' : 'them'}, add {incompleteDays === 1 ? 'it' : 'them'} to LOP; to fix the record itself, correct it in Attendance.
              </Notice>
              <div className="pr-incomplete-actions">
                {lop >= calculatedLop + incompleteDays
                  ? <button type="button" className="small" onClick={() => setManual({ ...manual, lopDays: String(Math.max(0, lop - incompleteDays)) })}>Undo: remove from LOP</button>
                  : <button type="button" className="small" onClick={() => setManual({ ...manual, lopDays: String(lop + incompleteDays) })}>Add {incompleteDays} day{incompleteDays === 1 ? '' : 's'} to LOP</button>}
                <label className="pr-check"><input type="checkbox" checked={incompleteAcknowledged} onChange={event => setIncompleteAcknowledged(event.target.checked)} /> I have checked {incompleteDays === 1 ? 'this day' : 'these days'}. Generate the slip anyway.</label>
              </div>
            </div>}
            {Number(preview.attendance.notEmployedDays) > 0 && <Notice kind="info">{preview.attendance.notEmployedDays} day(s) fall before the joining date or after the leaving date and are not paid.</Notice>}
          </section>

          <section className="pr-section">
            <header><h3>Salary</h3><span className="muted">Enter this month’s gross salary</span></header>
            <label>Monthly gross salary<MoneyInput value={manual.gross} onChange={value => setManual({ ...manual, gross: value })} required /></label>
            <SplitPreview gross={num(manual.gross)} split={preview.earningsSplit ?? split} />
          </section>

          <section className="pr-section">
            <header><h3>Loss of pay</h3><span className="muted">{rupees(dailyRate)} per day (gross ÷ {days})</span></header>
            <div className="pr-lop">
              <label>LOP days<input type="number" min={0} max={days} step="0.5" inputMode="decimal" value={manual.lopDays} onChange={event => setManual({ ...manual, lopDays: event.target.value })} required />
                <small className="hint">{lopChanged ? <>Attendance says {calculatedLop}. <button type="button" className="link-button" onClick={() => setManual({ ...manual, lopDays: String(calculatedLop), lopReason: '' })}>Use attendance value</button></> : 'From attendance. Change it if it is wrong.'}</small>
              </label>
              <div className="pr-lop-result"><span>LOP deduction</span><strong>− {rupees(lopDeduction)}</strong><small className="muted">{lop} × {rupees(dailyRate)}</small></div>
            </div>
            {lopChanged && <label>Reason for changing LOP <small className="muted">(optional, kept in the audit log)</small><input type="text" maxLength={300} placeholder="e.g. Joined on 6 Nov; days before joining are not LOP" value={manual.lopReason} onChange={event => setManual({ ...manual, lopReason: event.target.value })} /></label>}
          </section>

          <section className="pr-section">
            <header><h3>Deductions</h3></header>
            <div className="form-grid">
              {DEDUCTIONS.map(([field, label]) => <label key={field}>{label}<MoneyInput value={(manual as any)[field]} onChange={value => setManual({ ...manual, [field]: value })} /></label>)}
              <label>Other deductions<MoneyInput value={manual.otherDeductions} onChange={value => setManual({ ...manual, otherDeductions: value })} /></label>
            </div>
          </section>
        </div>

        <aside className="pr-panel" aria-label="Pay summary">
          <div className="pr-who">
            <span className="pr-avatar large" aria-hidden="true">{initials(selected?.name || preview.employee?.name)}</span>
            <div><strong>{selected?.name || preview.employee?.name || employeeId}</strong><small className="muted">{[employeeId, selected?.designation, selected?.department].filter(Boolean).join(' · ')}</small></div>
          </div>
          <dl className="pr-lines">
            <div><dt>Gross salary</dt><dd>{rupees(num(manual.gross))}</dd></div>
            {splitAmounts(num(manual.gross), preview.earningsSplit ?? split).map(line => <div key={line.field} className="pr-subline"><dt>{line.label} · {line.percent}%</dt><dd>{rupees(line.amount)}</dd></div>)}
            <div><dt>Loss of pay · {lop} d</dt><dd className="minus">− {rupees(lopDeduction)}</dd></div>
            {DEDUCTIONS.map(([field, label]) => <div key={field}><dt>{label}</dt><dd className="minus">− {rupees(num((manual as any)[field]))}</dd></div>)}
            <div><dt>Other deductions</dt><dd className="minus">− {rupees(num(manual.otherDeductions))}</dd></div>
          </dl>
          <div className="pr-net"><span>Net pay</span><strong className={net < 0 ? 'bad' : ''}>{rupees(net)}</strong></div>
          {net < 0 && <p className="bad pr-note">Deductions are more than the gross salary.</p>}
          {done.has(employeeId) && <p className="hint pr-note">A slip already exists for this month. Generating again replaces it (only while it still needs approval).</p>}
          <button className="primary block" type="submit" disabled={generating || (incompleteDays > 0 && !incompleteAcknowledged) || net < 0}>{generating ? 'Generating…' : done.has(employeeId) ? 'Regenerate payroll' : 'Generate payroll'}</button>
          <button type="button" className="ghost block" onClick={() => { setEmployeeId(''); setPreview(null); }}>Cancel</button>
        </aside>
      </form>}
    </div>

    <div className="card">
      <div className="card-head"><h2>{formatMonth(period)}</h2>{rows.length > 0 && <span className="muted">{rows.length} slip{rows.length === 1 ? '' : 's'} · gross {money('INR', totals.gross)} · net {money('INR', totals.net)}</span>}</div>
      {!loaded ? <Empty>Loading…</Empty> : rows.length ? <div className="table-wrap"><table className="responsive-table"><thead><tr><th>Employee</th><th>Attendance</th><th>Gross</th><th>LOP</th><th>Deductions</th><th>Net pay</th><th>Status</th><th /></tr></thead><tbody>{rows.map(row => <tr key={row._id}>
        <td data-label="Employee"><strong>{row.employeeSnapshot?.name || row.employeeId}</strong><br /><small className="muted">{row.employeeId}</small>{row.reviewRequired && <small className="bad"> · Needs review</small>}</td>
        <td data-label="Attendance">{row.presentDays ?? 0} / {row.workingDays ?? 0} days</td>
        <td data-label="Gross">{money(row.currency, row.grossEarnings)}</td>
        <td data-label="LOP">{num(row.lopDays)} d · {money(row.currency, row.lopDeduction)}</td>
        <td data-label="Deductions">{money(row.currency, row.totalDeductions)}</td>
        <td data-label="Net pay"><strong>{money(row.currency, row.netSalary)}</strong></td>
        <td data-label="Status" className="cell-badge"><span className={`tag ${STATUS_TAG[row.status] ?? ''}`}>{STATUS_LABEL[row.status] ?? row.status}</span></td>
        <td data-label=""><span className="row-actions">
          {row.status === 'GENERATED' && <button className="small primary" disabled={busyRow === row._id} onClick={() => void transition(row, 'approve')}>Approve</button>}
          {row.status === 'APPROVED' && <button className="small primary" disabled={busyRow === row._id} onClick={() => void transition(row, 'publish')}>Publish</button>}
          <button className="small" disabled={busyRow === row._id} onClick={() => setViewing(row)}>View</button>
          {row.status !== 'GENERATED' && <button className="small" disabled={busyRow === row._id} onClick={() => void get(row)}>PDF</button>}
          {row.status === 'PUBLISHED' && <button className="small" disabled={busyRow === row._id} onClick={() => void transition(row, 'unpublish')}>Unpublish</button>}
          <button className="small" disabled={busyRow === row._id} onClick={() => setEditing(row)}>Edit</button>
          <button className="small danger" disabled={busyRow === row._id} onClick={() => void remove(row)}>Delete</button>
        </span></td>
      </tr>)}</tbody></table></div> : <Empty>No payroll for {formatMonth(period)} yet. Choose an employee above to generate it.</Empty>}
    </div>

    {viewing && <SlipPreview row={viewing} busy={busyRow === viewing._id} onClose={() => setViewing(null)} onDownload={() => get(viewing)}
      onEdit={() => { setEditing(viewing); setViewing(null); }}
      onTransition={async action => { const updated = await transition(viewing, action); if (updated) setViewing(updated); }} />}
    {editing && <EditSlip row={editing} session={session} api={api} onClose={() => setEditing(null)} onSaved={async text => { setEditing(null); setMessage(text); await load(); }} />}
    {showStructure && <SalaryStructure split={split} employees={employees} session={session} api={api} onClose={() => setShowStructure(false)} onSaved={text => { setShowStructure(false); setMessage(text); }} />}
  </Shell>;
}

/**
 * Shows the exact PDF the employee will get, so a slip can be checked before it
 * is approved or published. Slips that are not approved yet render with a
 * DRAFT watermark and no signature.
 */
function SlipPreview({ row, busy, onClose, onDownload, onEdit, onTransition }: { row: any; busy: boolean; onClose: () => void; onDownload: () => Promise<void>; onEdit: () => void; onTransition: (action: Transition) => Promise<void> }) {
  const [url, setUrl] = useState('');
  const [error, setError] = useState('');
  // Mobile Chrome and some in-app browsers cannot draw a PDF inside the page; offer to open it instead.
  const inlineViewer = typeof navigator === 'undefined' || (navigator as any).pdfViewerEnabled !== false;
  useEffect(() => {
    let objectUrl = ''; let cancelled = false;
    setUrl(''); setError('');
    (async () => {
      const response = await authorizedFetch(`/admin/payroll/${row._id}/slip.pdf?inline=1`);
      if (!response.ok) { const body = await response.json().catch(() => ({})); throw new Error(body.error || `Could not load the slip (${response.status})`); }
      const blob = await response.blob();
      if (cancelled) return;
      objectUrl = URL.createObjectURL(new Blob([blob], { type: 'application/pdf' }));
      setUrl(objectUrl);
    })().catch(e => { if (!cancelled) setError((e as Error).message); });
    return () => { cancelled = true; if (objectUrl) URL.revokeObjectURL(objectUrl); };
    // Reload when the status changes: an approved slip no longer carries the draft watermark.
  }, [row._id, row.status]);

  const name = row.employeeSnapshot?.name || row.employeeId;
  return <Modal wide eyebrow={`${formatMonth(row.period)} · ${row.employeeId}`} title={`Salary slip — ${name}`} onClose={onClose}>
    <div className="slip-preview-summary">
      <span className={`tag ${STATUS_TAG[row.status] ?? ''}`}>{STATUS_LABEL[row.status] ?? row.status}</span>
      <span>Gross <strong>{money(row.currency, row.grossEarnings)}</strong></span>
      <span>Net pay <strong>{money(row.currency, row.netSalary)}</strong></span>
    </div>
    {row.reviewRequired && <Notice kind="warning">{row.reviewReason || 'Attendance or leave changed after this payroll was generated.'} Check the figures before approving.</Notice>}
    {row.status === 'GENERATED' && <p className="hint">This is a draft preview. It is watermarked and unsigned until you approve it.</p>}
    <Notice kind="error">{error}</Notice>
    {!error && (!url ? <div className="slip-preview-frame slip-preview-empty">Loading slip…</div>
      : inlineViewer ? <iframe className="slip-preview-frame" src={`${url}#view=FitH`} title={`Salary slip for ${name}`} />
      : <div className="slip-preview-frame slip-preview-empty"><p>This browser can’t show the PDF here.</p><a className="button" href={url} target="_blank" rel="noopener">Open the slip</a></div>)}
    <div className="form-actions slip-preview-actions">
      {url && inlineViewer && <a className="button" href={url} target="_blank" rel="noopener">Open in new tab</a>}
      {row.status !== 'GENERATED' && <button type="button" disabled={busy} onClick={() => void onDownload()}>Download</button>}
      <button type="button" disabled={busy} onClick={onEdit}>Edit</button>
      {row.status === 'GENERATED' && <button className="primary" type="button" disabled={busy || !url} onClick={() => void onTransition('approve')}>{busy ? 'Approving…' : 'Approve'}</button>}
      {row.status === 'APPROVED' && <button className="primary" type="button" disabled={busy || !url} onClick={() => void onTransition('publish')}>{busy ? 'Publishing…' : 'Publish to employee'}</button>}
      {row.status === 'PUBLISHED' && <button className="danger" type="button" disabled={busy} onClick={() => void onTransition('unpublish')}>{busy ? 'Unpublishing…' : 'Unpublish'}</button>}
    </div>
  </Modal>;
}

function EditSlip({ row, session, api, onClose, onSaved }: { row: any; session: Session; api: Props['api']; onClose: () => void; onSaved: (message: string) => Promise<void> }) {
  const manualGross = row.salarySnapshot?.monthlyGrossSalary !== undefined && row.salarySnapshot?.monthlyGrossSalary !== null;
  const [values, setValues] = useState<Record<string, string>>(() => ({
    monthlyGrossSalary: String(num(manualGross ? row.salarySnapshot.monthlyGrossSalary : row.grossEarnings)),
    ...Object.fromEntries(DEDUCTIONS.map(([field]) => [field, String(num(row[field] ?? row.salarySnapshot?.[field]))])),
    otherDeductions: String(num(row.otherDeductions)),
    lopDays: String(num(row.lopDays))
  }));
  const [lopReason, setLopReason] = useState('');
  const calculatedLop = row.attendanceSnapshot?.calculatedLopDays;
  const lopChanged = num(values.lopDays) !== num(row.lopDays);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const save = async (event: React.FormEvent) => {
    event.preventDefault(); setError('');
    if (!(num(values.monthlyGrossSalary) > 0)) return setError('Gross salary must be more than 0.');
    const lopProblem = lopDaysProblem(values.lopDays, num(row.totalCalendarDays) || daysInMonth(row.period));
    if (lopProblem) return setError(lopProblem);
    setSaving(true);
    try {
      const body: Record<string, unknown> = Object.fromEntries(Object.entries(values).map(([key, value]) => [key, num(value)]));
      if (lopChanged && lopReason.trim()) body.lopReason = lopReason.trim();
      await api(`/admin/payroll/${row._id}`, { method: 'PATCH', body: JSON.stringify(body) }, session);
      await onSaved(row.status === 'GENERATED' ? 'Salary slip updated.' : 'Salary slip updated and moved back to “Needs approval”. Approve and publish it again.');
    } catch (e) { setError((e as Error).message); setSaving(false); }
  };
  return <Modal eyebrow={`${formatMonth(row.period)} · ${row.employeeId}`} title={`Edit salary — ${row.employeeSnapshot?.name || row.employeeId}`} onClose={onClose}>
    <Notice kind="error">{error}</Notice>
    {row.status !== 'GENERATED' && <Notice kind="warning">Saving moves this slip back to “Needs approval”.</Notice>}
    <form className="form-grid" onSubmit={save}>
      <label className="span-all">Monthly gross salary<input type="number" min={0} step="0.01" inputMode="decimal" value={values.monthlyGrossSalary} onChange={event => setValues({ ...values, monthlyGrossSalary: event.target.value })} required /></label>
      {DEDUCTIONS.map(([field, label]) => <label key={field}>{label}<input type="number" min={0} step="0.01" inputMode="decimal" value={values[field]} onChange={event => setValues({ ...values, [field]: event.target.value })} /></label>)}
      <label>Other deductions<input type="number" min={0} step="0.01" inputMode="decimal" value={values.otherDeductions} onChange={event => setValues({ ...values, otherDeductions: event.target.value })} /></label>
      <label>LOP days<input type="number" min={0} step="0.5" inputMode="decimal" value={values.lopDays} onChange={event => setValues({ ...values, lopDays: event.target.value })} required />
        <small className="hint">{calculatedLop !== undefined && num(calculatedLop) !== num(values.lopDays) ? `Attendance says ${num(calculatedLop)}.` : 'In half days. Deducted at gross ÷ days in the month per day.'}</small>
      </label>
      {lopChanged && <label className="span-all">Reason for changing LOP <small className="muted">(optional, kept in the audit log)</small><input type="text" maxLength={300} value={lopReason} onChange={event => setLopReason(event.target.value)} /></label>}
      <div className="form-actions span-all"><button type="button" onClick={onClose}>Cancel</button><button className="primary" type="submit" disabled={saving}>{saving ? 'Saving…' : 'Save changes'}</button></div>
    </form>
  </Modal>;
}

function SalaryStructure({ employees, split, session, api, onClose, onSaved }: { employees: any[]; split: SplitLine[]; session: Session; api: Props['api']; onClose: () => void; onSaved: (message: string) => void }) {
  const [employeeId, setEmployeeId] = useState('');
  const [effectiveFrom, setEffectiveFrom] = useState(`${businessMonth()}-01`);
  const [gross, setGross] = useState('');
  const [values, setValues] = useState<Record<string, string>>(() => Object.fromEntries(DEDUCTIONS.map(([field]) => [field, ''])));
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const choose = async (id: string) => {
    setEmployeeId(id);
    if (!id) return;
    try {
      const latest = (await api(`/admin/payroll/salary-structures?employeeId=${encodeURIComponent(id)}`, {}, session))?.[0];
      const total = latest ? EARNINGS.reduce((sum, [field]) => sum + num(latest[field]), 0) : 0;
      setGross(total ? String(Math.round(total * 100) / 100) : '');
      setValues(Object.fromEntries(DEDUCTIONS.map(([field]) => [field, latest ? String(num(latest[field])) : ''])));
    } catch { /* start empty */ }
  };
  const save = async (event: React.FormEvent) => {
    event.preventDefault(); setError('');
    if (!employeeId) return setError('Choose an employee.');
    if (!(num(gross) > 0)) return setError('Enter the monthly gross salary.');
    setSaving(true);
    try {
      await api('/admin/payroll/salary-structures', { method: 'POST', body: JSON.stringify({ employeeId, effectiveFrom, currency: 'INR', monthlyGrossSalary: num(gross), ...Object.fromEntries(Object.entries(values).map(([key, value]) => [key, num(value)])) }) }, session);
      onSaved('Salary settings saved. They will be pre-filled when you generate payroll.');
    } catch (e) { setError((e as Error).message); setSaving(false); }
  };
  return <Modal eyebrow="PAYROLL" title="Salary settings" onClose={onClose} wide>
    <Notice kind="error">{error}</Notice>
    <form className="form-grid" onSubmit={save}>
      <label>Employee<SearchSelect label="Employee" value={employeeId} onChange={value => void choose(value)} placeholder="Choose an employee" searchPlaceholder="Search name or ID" options={employeeOptions(employees)} required /></label>
      <label>Effective from<DatePicker label="Effective from" value={effectiveFrom} onChange={setEffectiveFrom} required /></label>
      <label className="span-all">Monthly gross salary<MoneyInput value={gross} onChange={setGross} required /></label>
      <div className="span-all"><SplitPreview gross={num(gross)} split={split} />{split.length > 0 && <p className="hint">The gross is split automatically as {split.map(line => `${line.label} ${line.percent}%`).join(', ')}.</p>}</div>
      {DEDUCTIONS.map(([field, label]) => <label key={field}>{label}<MoneyInput value={values[field]} onChange={value => setValues({ ...values, [field]: value })} /></label>)}
      <p className="hint span-all">Saving creates a new version from the effective date; payroll already generated is not changed.</p>
      <div className="form-actions span-all"><button type="button" onClick={onClose}>Cancel</button><button className="primary" type="submit" disabled={saving}>{saving ? 'Saving…' : 'Save settings'}</button></div>
    </form>
  </Modal>;
}
