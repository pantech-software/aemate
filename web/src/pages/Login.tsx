import React, { useState } from 'react';
import { api, storeSession, type Session } from '../session';
import { Notice, PasswordInput } from '../Shell';
import { Logo } from '../Logo';
import { ThemeSwitch } from '../ThemeSwitch';
import { useServerStarting } from '../ServerWakeNotice';

const normalizeEmployeeId = (value: string) => value.normalize('NFKC').replace(/[​-‍﻿]/g, '').trim().toUpperCase();

export default function Login() {
  const [employee, setEmployee] = useState(true);
  const [loginId, setLoginId] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const serverStarting = useServerStarting();
  const switchTo = (isEmployee: boolean) => { setEmployee(isEmployee); setPassword(''); setError(''); };
  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    if (busy) return;
    setError('');
    if (employee && !/^[A-Z]{2,10}[0-9]{1,10}$/.test(normalizeEmployeeId(loginId))) {
      return setError('Enter your Employee ID, for example AE0101. Admins: use the Admin tab.');
    }
    setBusy(true);
    try {
      const id = employee ? normalizeEmployeeId(loginId) : loginId.trim();
      const result = await api(employee ? '/auth/employee/login' : '/auth/admin/login', { method: 'POST', body: JSON.stringify({ loginId: id, password }) });
      const session: Session = { accessToken: result.accessToken, refreshToken: result.refreshToken, role: result.role ?? (employee ? 'EMPLOYEE' : 'ADMIN'), employeeId: result.employeeId ?? (employee ? id : undefined), loginId: result.loginId ?? id, name: result.name, mustChangePassword: false };
      // Always land on the dashboard (a previous user's page may still be in the URL).
      window.location.hash = 'dashboard';
      storeSession(session);
    } catch (e) { setError((e as Error).message); } finally { setBusy(false); }
  };
  return <div className="auth">
    <div className="auth-theme"><ThemeSwitch /></div>
    <div className="auth-panel">
      <div className="brand brand-large"><Logo size={56} large /></div>
      <form className="card auth-card" onSubmit={submit} noValidate={false}>
        <h1>Sign in</h1>
        <div className="switch" role="tablist" aria-label="Account type">
          <button type="button" role="tab" aria-selected={employee} className={employee ? 'active' : ''} onClick={() => switchTo(true)}>Employee</button>
          <button type="button" role="tab" aria-selected={!employee} className={!employee ? 'active' : ''} onClick={() => switchTo(false)}>Admin</button>
        </div>
        <label>{employee ? 'Employee ID' : 'Admin ID'}
          <input value={loginId} onChange={event => setLoginId(event.target.value)} placeholder={employee ? 'e.g. AE0101' : 'Admin ID'} autoCapitalize={employee ? 'characters' : 'none'} autoCorrect="off" spellCheck={false} autoComplete="username" inputMode={employee ? 'text' : undefined} required />
        </label>
        <label>Password<PasswordInput value={password} onChange={setPassword} /></label>
        {employee && <p className="hint">First time signing in? Your password is your Employee ID.</p>}
        <Notice kind="error">{error}</Notice>
        <button className="primary block" type="submit" disabled={busy}>{busy ? (serverStarting ? 'Starting the server…' : 'Signing in…') : 'Sign in'}</button>
      </form>
      <p className="hint center">Forgot your password? Ask your admin to reset it.</p>
    </div>
  </div>;
}
