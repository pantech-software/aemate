import { businessDate } from '../dates';
import { DatePicker } from '../DatePicker';
import React, { useEffect, useMemo, useState } from 'react';
import { api, readCached, type Session } from '../session';
import { confirmDialog, Modal, Notice, PageHeader, PasswordInput, Shell } from '../Shell';

const blankForm = { employeeId: '', name: '', email: '', phone: '', department: '', designation: '', joiningDate: businessDate() };

export default function AdminEmployees({ session }: { session: Session }) {
  const [employees, setEmployees] = useState<any[]>(() => readCached('/admin/employees') ?? []);
  const [loading, setLoading] = useState(() => readCached('/admin/employees') === undefined);
  const [search, setSearch] = useState('');
  const [showInactive, setShowInactive] = useState(false);
  const [creating, setCreating] = useState(false);
  const [form, setForm] = useState(blankForm);
  const [editing, setEditing] = useState<any>(null);
  const [passwordFor, setPasswordFor] = useState<any>(null);
  const [temporaryPassword, setTemporaryPassword] = useState('');
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  const load = async () => setEmployees(await api('/admin/employees', {}, session));
  useEffect(() => { void load().catch(e => setError(e.message)).finally(() => setLoading(false)); }, []);
  const visible = useMemo(() => {
    const term = search.trim().toLowerCase();
    return employees.filter(employee => (showInactive || employee.status === 'ACTIVE') && (!term || `${employee.employeeId} ${employee.name} ${employee.department ?? ''} ${employee.designation ?? ''}`.toLowerCase().includes(term)));
  }, [employees, search, showInactive]);

  const run = async (task: () => Promise<void>) => { setBusy(true); setError(''); setMessage(''); try { await task(); } catch (e) { setError((e as Error).message); } finally { setBusy(false); } };
  const create = (event: React.FormEvent) => { event.preventDefault(); if (busy) return; void run(async () => {
    const result = await api('/admin/employees', { method: 'POST', body: JSON.stringify({ ...form, employeeId: form.employeeId.trim().toUpperCase(), name: form.name.trim(), joiningDate: form.joiningDate || undefined }) }, session);
    setCreating(false); setForm(blankForm);
    setMessage(`Created ${result.employee?.name ?? form.name}. Their password is their Employee ID (${result.initialPassword}).`);
    await load();
  }); };
  const save = (event: React.FormEvent) => { event.preventDefault(); void run(async () => {
    const nextId = editing.employeeId.trim().toUpperCase();
    if (nextId !== editing.originalEmployeeId && !await confirmDialog({ title: `Change ID to ${nextId}?`, message: `All of ${editing.name}'s records move from ${editing.originalEmployeeId} to ${nextId}, and they will sign in with ${nextId} from now on.`, confirmLabel: 'Change ID' })) return;
    await api(`/admin/employees/${encodeURIComponent(editing.originalEmployeeId)}`, { method: 'PATCH', body: JSON.stringify({ employeeId: nextId, name: editing.name.trim(), email: editing.email || '', phone: editing.phone || '', department: editing.department || '', designation: editing.designation || '', ...(editing.joiningDate ? { joiningDate: String(editing.joiningDate).slice(0, 10) } : {}) }) }, session);
    setEditing(null); setMessage('Employee updated.'); await load();
  }); };
  const toggleStatus = async (employee: any) => {
    const disabling = employee.status === 'ACTIVE';
    if (!await confirmDialog(disabling
      ? { title: `Disable ${employee.name}?`, message: 'They are signed out on every device straight away and can no longer sign in or punch. Their history is kept, and you can re-enable them later.', confirmLabel: 'Disable', danger: true }
      : { title: `Re-enable ${employee.name}?`, message: 'They will be able to sign in and punch again.', confirmLabel: 'Re-enable' })) return;
    void run(async () => { await api(`/admin/employees/${encodeURIComponent(employee.employeeId)}/status`, { method: 'PATCH', body: JSON.stringify({ status: disabling ? 'DISABLED' : 'ACTIVE' }) }, session); setMessage(`${employee.name} ${disabling ? 'disabled' : 're-enabled'}.`); await load(); });
  };
  const remove = async (employee: any) => {
    if (!await confirmDialog({ title: `Delete ${employee.name}?`, message: `${employee.employeeId}'s login is removed permanently. Attendance, EOD and payroll history are kept. If they have left, disabling is usually better.`, confirmLabel: 'Delete employee', danger: true })) return;
    void run(async () => { await api(`/admin/employees/${encodeURIComponent(employee.employeeId)}`, { method: 'DELETE' }, session); setMessage('Employee deleted.'); await load(); });
  };
  const resetPassword = (event: React.FormEvent) => { event.preventDefault(); void run(async () => {
    if (temporaryPassword && temporaryPassword.length < 8) throw new Error('Temporary password must be at least 8 characters, or leave it empty to use the employee ID.');
    await api(`/admin/employees/${encodeURIComponent(passwordFor.employeeId)}/reset-password`, { method: 'POST', body: JSON.stringify(temporaryPassword ? { newPassword: temporaryPassword } : {}) }, session);
    setMessage(`Password reset for ${passwordFor.name}. ${temporaryPassword ? 'Share the temporary password with them privately.' : `Their password is now their Employee ID (${passwordFor.employeeId}).`} All their devices were signed out.`);
    setPasswordFor(null); setTemporaryPassword('');
  }); };

  const field = (key: keyof typeof blankForm, label: string, props: React.InputHTMLAttributes<HTMLInputElement> = {}) => <label>{label}<input value={form[key]} onChange={event => setForm({ ...form, [key]: event.target.value })} {...props} /></label>;
  const editField = (key: string, label: string, props: React.InputHTMLAttributes<HTMLInputElement> = {}) => <label>{label}<input value={editing[key] ?? ''} onChange={event => setEditing({ ...editing, [key]: event.target.value })} {...props} /></label>;

  return <Shell title="Employees" session={session}>
    <PageHeader eyebrow="ADMINISTRATION" title="Employees" subtitle={`${employees.filter(employee => employee.status === 'ACTIVE').length} active`} actions={<button className="primary" onClick={() => { setError(''); setForm({ ...blankForm, joiningDate: businessDate() }); setCreating(true); }}>Add employee</button>} />
    <Notice kind="success" onClose={() => setMessage('')}>{message}</Notice>
    <Notice kind="error" onClose={() => setError('')}>{error}</Notice>
    <div className="card">
      <div className="toolbar">
        <label className="grow">Search<input type="search" value={search} onChange={event => setSearch(event.target.value)} placeholder="ID, name, department" /></label>
        <label className="checkbox"><input type="checkbox" checked={showInactive} onChange={event => setShowInactive(event.target.checked)} />Show disabled</label>
      </div>
      <div className="table-wrap"><table className="responsive-table"><thead><tr><th>Employee</th><th>Department</th><th>Contact</th><th>Status</th><th>Actions</th></tr></thead><tbody>
        {loading ? <tr><td colSpan={5}>Loading…</td></tr> : visible.length ? visible.map(employee => <tr key={employee.employeeId}>
          <td data-label="Employee"><strong>{employee.name}</strong><br /><small className="muted">{employee.employeeId}{employee.designation ? ` · ${employee.designation}` : ''}</small></td>
          <td data-label="Department">{employee.department || '--'}</td>
          <td data-label="Contact" className="cell-wide">{employee.email || employee.phone ? <>{employee.email}{employee.email && employee.phone ? <br /> : null}{employee.phone}</> : '--'}</td>
          <td data-label="Status" className="cell-badge"><span className={`tag ${employee.status === 'ACTIVE' ? 'tag-good' : 'tag-bad'}`}>{employee.status}</span></td>
          <td data-label="Actions"><div className="row-actions">
            <button className="small" onClick={() => setEditing({ ...employee, originalEmployeeId: employee.employeeId })}>Edit</button>
            <button className="small" onClick={() => { setError(''); setTemporaryPassword(''); setPasswordFor(employee); }} disabled={employee.status !== 'ACTIVE'} title={employee.status !== 'ACTIVE' ? 'Enable the employee first' : undefined}>Reset password</button>
            <button className="small" disabled={busy} onClick={() => toggleStatus(employee)}>{employee.status === 'ACTIVE' ? 'Disable' : 'Enable'}</button>
            <button className="small danger" disabled={busy} onClick={() => remove(employee)}>Delete</button>
          </div></td>
        </tr>) : <tr><td colSpan={5}>No employees match.</td></tr>}
      </tbody></table></div>
    </div>

    {creating && <Modal title="Add employee" eyebrow="NEW EMPLOYEE" onClose={() => setCreating(false)}>
      <form className="form-grid" onSubmit={create}>
        {field('employeeId', 'Employee ID', { placeholder: 'AE0153', required: true, autoCapitalize: 'characters' })}
        {field('name', 'Full name', { required: true, minLength: 2 })}
        {field('designation', 'Designation')}
        {field('department', 'Department')}
        {field('email', 'Email', { type: 'email' })}
        {field('phone', 'Phone', { type: 'tel' })}
        <label>Joining date<DatePicker label="Joining date" value={form.joiningDate} onChange={value => setForm({ ...form, joiningDate: value })} required /></label>
        <p className="hint span-all">Salary is calculated from the joining date. The password is the Employee ID. The employee can change it later from Change password.</p>
        <Notice kind="error">{error}</Notice>
        <div className="form-actions span-all"><button type="button" onClick={() => setCreating(false)}>Cancel</button><button className="primary" type="submit" disabled={busy}>{busy ? 'Creating…' : 'Create employee'}</button></div>
      </form>
    </Modal>}

    {editing && <Modal title={`Edit ${editing.originalEmployeeId}`} eyebrow="EMPLOYEE" onClose={() => setEditing(null)}>
      <form className="form-grid" onSubmit={save}>
        {editField('employeeId', 'Employee ID', { required: true })}
        {editField('name', 'Full name', { required: true, minLength: 2 })}
        {editField('designation', 'Designation')}
        {editField('department', 'Department')}
        {editField('email', 'Email', { type: 'email' })}
        {editField('phone', 'Phone', { type: 'tel' })}
        <label>Joining date<DatePicker label="Joining date" value={editing.joiningDate ? String(editing.joiningDate).slice(0, 10) : ''} onChange={value => setEditing({ ...editing, joiningDate: value })} /></label>
        <Notice kind="error">{error}</Notice>
        <div className="form-actions span-all"><button type="button" onClick={() => setEditing(null)}>Cancel</button><button className="primary" type="submit" disabled={busy}>{busy ? 'Saving…' : 'Save changes'}</button></div>
      </form>
    </Modal>}

    {passwordFor && <Modal title={`Reset password for ${passwordFor.name}`} eyebrow="EMPLOYEE SECURITY" onClose={() => setPasswordFor(null)}>
      <form onSubmit={resetPassword}>
        <label>Temporary password (optional)<PasswordInput value={temporaryPassword} onChange={setTemporaryPassword} autoComplete="new-password" required={false} /></label>
        <p className="hint">Leave empty to reset it to the Employee ID. The employee is signed out on all devices.</p>
        <Notice kind="error">{error}</Notice>
        <div className="form-actions"><button type="button" onClick={() => setPasswordFor(null)}>Cancel</button><button className="primary" type="submit" disabled={busy}>{busy ? 'Resetting…' : 'Reset password'}</button></div>
      </form>
    </Modal>}
  </Shell>;
}
