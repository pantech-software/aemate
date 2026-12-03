import React, { useEffect, useState } from 'react';
import { DatePicker, MonthPicker } from './DatePicker';
import { SearchSelect, employeeOptions } from './SearchSelect';
import { ApiError, downloadFile, type Session, readCached } from './session';
import { businessMonth, daysInMonth, formatMonth } from './dates';
import { confirmDialog, Empty, Modal, Notice, PageHeader, Shell } from './Shell';

type Props = { session: Session; onLogout: () => void; onNavigate: (page: any) => void; api: (path: string, init?: RequestInit, session?: Session) => Promise<any>; Shell?: any };

const EARNINGS = [['basicSalary', 'Basic salary'], ['hra', 'HRA'], ['otherAllowances', 'Other allowances'], ['bonus', 'Bonus'], ['overtime', 'Overtime'], ['otherEarnings', 'Other earnings']] as const;
const DEDUCTIONS = [['pf', 'PF'], ['professionalTax', 'Professional tax'], ['tds', 'TDS']] as const;
const STATUS_TAG: Record<string, string> = { GENERATED: 'tag-warn', APPROVED: '', PUBLISHED: 'tag-good' };
const STATUS_LABEL: Record<string, string> = { GENERATED: 'Needs approval', APPROVED: 'Approved', PUBLISHED: 'Published' };

/** Previous month: payroll is normally run after a month has finished. */
function lastMonth() { const [year, month] = businessMonth().split('-').map(Number); return month === 1 ? `${year - 1}-12` : `${year}-${String(month - 1).padStart(2, '0')}`; }
const money = (currency: string | undefined, value: unknown) => `${currency || 'INR'} ${Number(value || 0).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const num = (value: unknown) => { const n = Number(value); return Number.isFinite(n) && n >= 0 ? n : 0; };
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
  useEffect(() => { void api('/employee/payroll', {}, session).then(list => setRows(list ?? [])).catch(e => setError(e.message)).finally(() => setLoaded(true)); }, []);
  const get = async (row: any) => { setBusy(row._id); setError(''); try { await download(row, true); } catch (e) { setError(`Download failed: ${(e as Error).message}`); } finally { setBusy(''); } };

  return <Shell title="Salary slips" session={session}>
    <PageHeader eyebrow="PAYROLL" title="Salary slips" subtitle="Your published salary slips. Download any month as a PDF." />
    <Notice kind="error" onClose={() => setError('')}>{error}</Notice>
    <div className="card">
      {!loaded ? <Empty>Loading…</Empty> : rows.length ? <ul className="slip-list">{rows.map(row => <li key={row._id}>
        <div><strong>{formatMonth(row.period)}</strong><span className="muted">{row.presentDays ?? 0} days present{Number(row.lopDays) ? ` · ${row.lopDays} LOP day${Number(row.lopDays) === 1 ? '' : 's'}` : ''}</span></div>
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
  const [showStructure, setShowStructure] = useState(false);

  // Generate panel
  const [employeeId, setEmployeeId] = useState('');
  const [preview, setPreview] = useState<any>(null);
  const [previewing, setPreviewing] = useState(false);
  const [generating, setGenerating] = useState(false);
  const [manual, setManual] = useState({ gross: '', pf: '', professionalTax: '', tds: '', otherDeductions: '' });

  const load = async () => {
    if (!/^\d{4}-\d{2}$/.test(period)) return;
    const result = await api(`/admin/payroll?period=${period}`, {}, session);
    setRows(result.rows ?? []); setLoaded(true);
  };
  useEffect(() => { void api('/admin/employees', {}, session).then(list => setEmployees((list ?? []).filter((item: any) => item.status === 'ACTIVE' || item.leavingDate))).catch(e => setError(`Employees could not be loaded: ${e.message}`)); }, []);
  useEffect(() => {
    const cached = readCached(`/admin/payroll?period=${period}`);
    setRows(cached?.rows ?? []); setLoaded(cached !== undefined); setPreview(null);
    void load().catch(e => { setError(e.message); setLoaded(true); }); }, [period]);

  const pick = async (id: string) => {
    setEmployeeId(id); setPreview(null); setError('');
    if (!id) return;
    try {
      const latest = (await api(`/admin/payroll/salary-structures?employeeId=${encodeURIComponent(id)}`, {}, session))?.[0];
      const gross = latest ? EARNINGS.reduce((sum, [field]) => sum + num(latest[field]), 0) : 0;
      setManual({ gross: gross ? String(gross) : '', pf: String(num(latest?.pf)), professionalTax: String(num(latest?.professionalTax)), tds: String(num(latest?.tds)), otherDeductions: '0' });
    } catch { /* values can still be typed */ }
    setPreviewing(true);
    try { setPreview(await api(`/admin/payroll/preview?period=${period}&employeeId=${encodeURIComponent(id)}`, {}, session)); }
    catch (e) { setError(/salary configuration/i.test((e as Error).message) ? 'This employee has no salary settings yet. Use “Salary settings” (top right) to add their salary first.' : (e as Error).message); }
    finally { setPreviewing(false); }
  };

  const generate = async (event: React.FormEvent) => {
    event.preventDefault(); setError(''); setMessage('');
    if (!preview) return setError('Pick an employee to load their attendance first.');
    if (!(num(manual.gross) > 0)) return setError('Enter the monthly gross salary.');
    setGenerating(true);
    try {
      const result = await api('/admin/payroll/generate-manual', { method: 'POST', body: JSON.stringify({ period, employeeId, monthlyGrossSalary: num(manual.gross), lopDays: num(preview.attendance?.lopDays), pf: num(manual.pf), professionalTax: num(manual.professionalTax), tds: num(manual.tds), otherDeductions: num(manual.otherDeductions) }) }, session);
      setMessage(`Payroll generated for ${result.employeeSnapshot?.name || employeeId}. Check it below, then approve and publish.`);
      setEmployeeId(''); setPreview(null); await load();
    } catch (e) { setError((e as Error).message); } finally { setGenerating(false); }
  };

  const transition = async (row: any, action: 'approve' | 'publish', confirmReviewed = false) => {
    setBusyRow(row._id); setError(''); setMessage('');
    try {
      await api(`/admin/payroll/${row._id}/${action}`, { method: 'POST', body: JSON.stringify(confirmReviewed ? { confirmReviewed: true } : {}) }, session);
      setMessage(action === 'approve' ? 'Approved. Publish it to make the slip visible to the employee.' : 'Published. The employee can now download this slip.');
      await load();
    } catch (e) {
      if (e instanceof ApiError && e.code === 'REVIEW_REQUIRED' && await confirmDialog({ title: 'This payroll needs review', message: e.message, confirmLabel: 'Approve anyway' })) { setBusyRow(''); return transition(row, action, true); }
      setError((e as Error).message);
    } finally { setBusyRow(''); }
  };
  const remove = async (row: any) => {
    if (!await confirmDialog({ title: 'Delete this salary slip?', message: `The ${formatMonth(row.period)} slip for ${row.employeeSnapshot?.name || row.employeeId} will be removed.${row.status === 'PUBLISHED' ? ' The employee will no longer see it.' : ''}`, confirmLabel: 'Delete slip', danger: true })) return;
    setBusyRow(row._id); setError('');
    try { await api(`/admin/payroll/${row._id}`, { method: 'DELETE' }, session); setMessage('Salary slip deleted.'); await load(); } catch (e) { setError((e as Error).message); } finally { setBusyRow(''); }
  };
  const get = async (row: any) => { setBusyRow(row._id); try { await download(row, false); } catch (e) { setError(`Download failed: ${(e as Error).message}`); } finally { setBusyRow(''); } };

  const days = /^\d{4}-\d{2}$/.test(period) ? daysInMonth(period) : 30;
  const lop = num(preview?.attendance?.lopDays);
  const lopDeduction = (num(manual.gross) / days) * lop;
  const net = num(manual.gross) - lopDeduction - num(manual.pf) - num(manual.professionalTax) - num(manual.tds) - num(manual.otherDeductions);
  const totals = rows.reduce((sum, row) => ({ gross: sum.gross + num(row.grossEarnings), net: sum.net + num(row.netSalary) }), { gross: 0, net: 0 });
  const done = new Set(rows.map(row => row.employeeId));

  return <Shell title="Payroll" session={session}>
    <PageHeader eyebrow="ADMINISTRATION" title="Payroll" subtitle="Generate each employee's salary from their attendance, then approve and publish the slips." actions={<button onClick={() => setShowStructure(true)}>Salary settings</button>} />
    <Notice kind="success" onClose={() => setMessage('')}>{message}</Notice>
    <Notice kind="error" onClose={() => setError('')}>{error}</Notice>

    <div className="card">
      <div className="toolbar">
        <label>Payroll month<MonthPicker label="Payroll month" value={period} max={businessMonth()} onChange={value => value && setPeriod(value)} required /></label>
        <label className="grow">Employee<SearchSelect label="Employee" value={employeeId} onChange={value => void pick(value)} placeholder="Choose an employee" searchPlaceholder="Search name or ID" options={employeeOptions(employees).map(option => ({ ...option, label: done.has(option.value) ? `${option.label} · generated` : option.label }))} /></label>
      </div>
      {previewing && <Empty>Loading attendance…</Empty>}
      {preview && <form onSubmit={generate}>
        <h3 className="subhead">Attendance in {formatMonth(period)}</h3>
        <div className="metric-grid">
          <div><span>Present</span><strong>{preview.attendance.presentDays ?? preview.attendance.present ?? 0}</strong></div>
          <div><span>Working days</span><strong>{preview.attendance.totalWorkingDays ?? 0}</strong></div>
          <div><span>Paid leave</span><strong>{preview.attendance.paidLeaveDays ?? 0}</strong></div>
          <div><span>Late marks</span><strong>{preview.attendance.lateMarks ?? 0}</strong>{preview.attendance.lateAdjustment ? <small className="bad">{preview.attendance.lateAdjustment === 1 ? '= 1 day LOP' : '= ½ day LOP'}</small> : null}</div>
          <div><span>Half days</span><strong>{preview.attendance.halfDayMarks ?? 0}</strong></div>
          <div><span>LOP days</span><strong className={lop ? 'bad' : ''}>{lop}</strong></div>
        </div>
        {preview.requiresAttendanceReview && <Notice kind="warning">{preview.attendance.incompleteAttendanceDays} day(s) have a punch-in without a punch-out. Correct them in Attendance before generating.</Notice>}
        {Number(preview.attendance.notEmployedDays) > 0 && <Notice kind="info">{preview.attendance.notEmployedDays} day(s) fall before the joining date or after the leaving date and are not paid.</Notice>}
        <div className="form-grid">
          <label>Monthly gross salary<input type="number" min={0} step="0.01" inputMode="decimal" value={manual.gross} onChange={event => setManual({ ...manual, gross: event.target.value })} required /></label>
          {DEDUCTIONS.map(([field, label]) => <label key={field}>{label}<input type="number" min={0} step="0.01" inputMode="decimal" value={(manual as any)[field]} onChange={event => setManual({ ...manual, [field]: event.target.value })} /></label>)}
          <label>Other deductions<input type="number" min={0} step="0.01" inputMode="decimal" value={manual.otherDeductions} onChange={event => setManual({ ...manual, otherDeductions: event.target.value })} /></label>
        </div>
        <div className="pay-summary">
          <span>Gross {money('INR', manual.gross)}</span>
          <span>LOP {lop} day{lop === 1 ? '' : 's'} − {money('INR', lopDeduction)}</span>
          <span>Deductions − {money('INR', num(manual.pf) + num(manual.professionalTax) + num(manual.tds) + num(manual.otherDeductions))}</span>
          <strong className={net < 0 ? 'bad' : ''}>Net pay {money('INR', net)}</strong>
        </div>
        <div className="form-actions"><button type="button" onClick={() => { setEmployeeId(''); setPreview(null); }}>Cancel</button><button className="primary" type="submit" disabled={generating || preview.requiresAttendanceReview || net < 0}>{generating ? 'Generating…' : done.has(employeeId) ? 'Regenerate payroll' : 'Generate payroll'}</button></div>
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
          {row.status !== 'GENERATED' && <button className="small" disabled={busyRow === row._id} onClick={() => void get(row)}>PDF</button>}
          <button className="small" disabled={busyRow === row._id} onClick={() => setEditing(row)}>Edit</button>
          <button className="small danger" disabled={busyRow === row._id} onClick={() => void remove(row)}>Delete</button>
        </span></td>
      </tr>)}</tbody></table></div> : <Empty>No payroll for {formatMonth(period)} yet. Choose an employee above to generate it.</Empty>}
    </div>

    {editing && <EditSlip row={editing} session={session} api={api} onClose={() => setEditing(null)} onSaved={async text => { setEditing(null); setMessage(text); await load(); }} />}
    {showStructure && <SalaryStructure employees={employees} session={session} api={api} onClose={() => setShowStructure(false)} onSaved={text => { setShowStructure(false); setMessage(text); }} />}
  </Shell>;
}

function EditSlip({ row, session, api, onClose, onSaved }: { row: any; session: Session; api: Props['api']; onClose: () => void; onSaved: (message: string) => Promise<void> }) {
  const manualGross = row.salarySnapshot?.monthlyGrossSalary !== undefined && row.salarySnapshot?.monthlyGrossSalary !== null;
  const [values, setValues] = useState<Record<string, string>>(() => ({
    monthlyGrossSalary: String(num(manualGross ? row.salarySnapshot.monthlyGrossSalary : row.grossEarnings)),
    ...Object.fromEntries(DEDUCTIONS.map(([field]) => [field, String(num(row[field] ?? row.salarySnapshot?.[field]))])),
    otherDeductions: String(num(row.otherDeductions))
  }));
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const save = async (event: React.FormEvent) => {
    event.preventDefault(); setError('');
    if (!(num(values.monthlyGrossSalary) > 0)) return setError('Gross salary must be more than 0.');
    setSaving(true);
    try {
      await api(`/admin/payroll/${row._id}`, { method: 'PATCH', body: JSON.stringify(Object.fromEntries(Object.entries(values).map(([key, value]) => [key, num(value)]))) }, session);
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
      <p className="hint span-all">LOP days ({num(row.lopDays)}) come from attendance. To change them, correct the attendance and regenerate this month.</p>
      <div className="form-actions span-all"><button type="button" onClick={onClose}>Cancel</button><button className="primary" type="submit" disabled={saving}>{saving ? 'Saving…' : 'Save changes'}</button></div>
    </form>
  </Modal>;
}

function SalaryStructure({ employees, session, api, onClose, onSaved }: { employees: any[]; session: Session; api: Props['api']; onClose: () => void; onSaved: (message: string) => void }) {
  const [employeeId, setEmployeeId] = useState('');
  const [effectiveFrom, setEffectiveFrom] = useState(`${businessMonth()}-01`);
  const [values, setValues] = useState<Record<string, string>>(() => Object.fromEntries([...EARNINGS, ...DEDUCTIONS].map(([field]) => [field, ''])));
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const choose = async (id: string) => {
    setEmployeeId(id);
    if (!id) return;
    try { const latest = (await api(`/admin/payroll/salary-structures?employeeId=${encodeURIComponent(id)}`, {}, session))?.[0]; setValues(Object.fromEntries([...EARNINGS, ...DEDUCTIONS].map(([field]) => [field, latest ? String(num(latest[field])) : '']))); } catch { /* start empty */ }
  };
  const gross = EARNINGS.reduce((sum, [field]) => sum + num(values[field]), 0);
  const save = async (event: React.FormEvent) => {
    event.preventDefault(); setError('');
    if (!employeeId) return setError('Choose an employee.');
    if (!(num(values.basicSalary) > 0)) return setError('Enter the basic salary.');
    setSaving(true);
    try {
      await api('/admin/payroll/salary-structures', { method: 'POST', body: JSON.stringify({ employeeId, effectiveFrom, currency: 'INR', ...Object.fromEntries(Object.entries(values).map(([key, value]) => [key, num(value)])) }) }, session);
      onSaved('Salary settings saved. They will be pre-filled when you generate payroll.');
    } catch (e) { setError((e as Error).message); setSaving(false); }
  };
  return <Modal eyebrow="PAYROLL" title="Salary settings" onClose={onClose} wide>
    <Notice kind="error">{error}</Notice>
    <form className="form-grid" onSubmit={save}>
      <label>Employee<SearchSelect label="Employee" value={employeeId} onChange={value => void choose(value)} placeholder="Choose an employee" searchPlaceholder="Search name or ID" options={employeeOptions(employees)} required /></label>
      <label>Effective from<DatePicker label="Effective from" value={effectiveFrom} onChange={setEffectiveFrom} required /></label>
      {[...EARNINGS, ...DEDUCTIONS].map(([field, label]) => <label key={field}>{label}<input type="number" min={0} step="0.01" inputMode="decimal" value={values[field]} onChange={event => setValues({ ...values, [field]: event.target.value })} required={field === 'basicSalary'} /></label>)}
      <p className="hint span-all">Monthly gross: <strong>{money('INR', gross)}</strong>. Saving creates a new version from the effective date; earlier payroll is not changed.</p>
      <div className="form-actions span-all"><button type="button" onClick={onClose}>Cancel</button><button className="primary" type="submit" disabled={saving}>{saving ? 'Saving…' : 'Save settings'}</button></div>
    </form>
  </Modal>;
}
